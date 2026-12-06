// Key Vault data plane + ARM vault listing.
//
// Direct REST (reqwest), NOT the official SDK: the wire format is tiny and
// stable, and an interactive (loopback PKCE) token maps onto a Bearer header
// more directly than onto the SDK's TokenCredential abstraction.
use crate::config::*;
use crate::types::*;
use chrono::DateTime;
use std::collections::HashMap;

fn trim_slashes(url: &str) -> &str {
    url.trim_end_matches('/')
}

/// Vault name = last path segment of the vault URL.
fn vault_name(vault_url: &str) -> String {
    vault_url
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("")
        .to_string()
}

/// Wire attributes carry epoch seconds; the UI expects ISO strings.
/// Format matches JS `Date.toISOString()` exactly (UTC, millis, Z suffix),
/// which is what the UI expects.
fn epoch_secs_to_iso(secs: i64) -> String {
    DateTime::from_timestamp(secs, 0)
        .map(|d| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
        .unwrap_or_default()
}

fn json_str(v: &serde_json::Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(str::to_string)
}

fn arm_error(status: u16, body: &serde_json::Value) -> String {
    // The error message reaching the UI is the raw service message,
    // without an HTTP suffix.
    body.pointer("/error/message")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .unwrap_or_else(|| format!("ARM request failed (HTTP {status})"))
}

fn kv_error(status: u16, body: &serde_json::Value) -> String {
    body.pointer("/error/message")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .unwrap_or_else(|| format!("Key Vault request failed (HTTP {status})"))
}

// ---------------------------------------------------------------------------
// ARM: list Key Vaults per subscription
// ---------------------------------------------------------------------------

pub async fn list_key_vaults(
    subscription_ids: &[String],
    token: &str,
) -> Result<Vec<KeyVaultInfo>, String> {
    let client = reqwest::Client::new();
    let mut vaults = Vec::new();
    for sub in subscription_ids {
        let mut url = Some(format!(
            "{ARM_BASE_URL}/subscriptions/{sub}/providers/Microsoft.KeyVault/vaults?api-version={ARM_VAULTS_API_VERSION}"
        ));
        // Follow nextLink pages (the SDK's list() did this implicitly).
        while let Some(u) = url.take() {
            let resp = client
                .get(&u)
                .bearer_auth(token)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            let status = resp.status().as_u16();
            let success = resp.status().is_success();
            let body: serde_json::Value = resp
                .json()
                .await
                .map_err(|e| format!("ARM request failed (HTTP {status}): {e}"))?;
            if !success {
                return Err(arm_error(status, &body));
            }
            if let Some(arr) = body.get("value").and_then(|v| v.as_array()) {
                for v in arr {
                    let id = json_str(v, "id").unwrap_or_default();
                    // Resource group = 5th segment of the ARM resource id
                    // (/subscriptions/X/resourceGroups/Y/...).
                    let parts: Vec<&str> = id.split('/').collect();
                    vaults.push(KeyVaultInfo {
                        name: json_str(v, "name")
                            .or_else(|| parts.last().map(|s| s.to_string()))
                            .unwrap_or_default(),
                        resource_group: parts.get(4).copied().unwrap_or("").to_string(),
                        subscription: sub.clone(),
                        location: json_str(v, "location").unwrap_or_default(),
                        // The vault URL lives under properties.vaultUri in the
                        // raw ARM payload.
                        url: v
                            .pointer("/properties/vaultUri")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string(),
                        id,
                    });
                }
            }
            url = body
                .get("nextLink")
                .and_then(|v| v.as_str())
                .map(str::to_string);
        }
    }
    Ok(vaults)
}

// ---------------------------------------------------------------------------
// Data plane: secrets (list / get / batch / create / update / delete)
// ---------------------------------------------------------------------------

pub async fn list_secrets(vault_url: &str, token: &str) -> Result<Vec<SecretListItem>, String> {
    let client = reqwest::Client::new();
    let mut url = Some(format!(
        "{}/secrets?api-version={}",
        trim_slashes(vault_url),
        KV_API_VERSION
    ));
    let mut items = Vec::new();
    while let Some(u) = url.take() {
        let resp = client
            .get(&u)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let success = resp.status().is_success();
        let body: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("Key Vault request failed (HTTP {status}): {e}"))?;
        if !success {
            return Err(kv_error(status, &body));
        }
        if let Some(arr) = body.get("value").and_then(|v| v.as_array()) {
            for s in arr {
                let id = json_str(s, "id").unwrap_or_default();
                let name = id.rsplit('/').next().unwrap_or("").to_string();
                let attrs = s.get("attributes").cloned().unwrap_or_default();
                items.push(SecretListItem {
                    enabled: attrs
                        .get("enabled")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true),
                    created_on: attrs
                        .get("created")
                        .and_then(|v| v.as_i64())
                        .map(epoch_secs_to_iso),
                    updated_on: attrs
                        .get("updated")
                        .and_then(|v| v.as_i64())
                        .map(epoch_secs_to_iso),
                    expires_on: attrs
                        .get("exp")
                        .and_then(|v| v.as_i64())
                        .map(epoch_secs_to_iso),
                    content_type: json_str(s, "contentType"),
                    tags: s
                        .get("tags")
                        .and_then(|v| serde_json::from_value::<std::collections::HashMap<String, String>>(v.clone()).ok()),
                    // The list endpoint does not return a version.
                    version: None,
                    id,
                    name,
                });
            }
        }
        url = body
            .get("nextLink")
            .and_then(|v| v.as_str())
            .map(str::to_string);
    }
    Ok(items)
}

/// Fetch one secret's value. Returns (status, message) on failure so the
/// batch path can map 404 -> "Secret not found".
async fn fetch_secret_value(
    vault_url: &str,
    name: &str,
    token: &str,
) -> Result<String, (u16, String)> {
    let client = reqwest::Client::new();
    let url = format!(
        "{}/secrets/{}?api-version={}",
        trim_slashes(vault_url),
        urlencoding::encode(name),
        KV_API_VERSION
    );
    let resp = client
        .get(&url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| (0, e.to_string()))?;
    let status = resp.status().as_u16();
    let success = resp.status().is_success();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| (status, format!("Key Vault request failed (HTTP {status}): {e}")))?;
    if !success {
        return Err((status, kv_error(status, &body)));
    }
    // Some responses wrap the bundle in {"value": {...}}; handle both shapes.
    let bundle = body.get("value").filter(|v| v.is_object()).unwrap_or(&body);
    Ok(bundle
        .get("value")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string())
}

pub async fn get_secret(vault_url: &str, name: &str, token: &str) -> Result<String, String> {
    fetch_secret_value(vault_url, name, token)
        .await
        .map_err(|(_, m)| m)
}

pub async fn batch_get_secrets(
    vault_url: &str,
    names: &[String],
    token: &str,
) -> Result<Vec<BatchResultItem>, String> {
    if names.len() > BATCH_LIMIT {
        return Err(format!(
            "Can retrieve at most {BATCH_LIMIT} secrets per batch request."
        ));
    }
    // Sequential on purpose; fan-out is a P1 optimization.
    let mut out = Vec::with_capacity(names.len());
    for name in names {
        match fetch_secret_value(vault_url, name, token).await {
            Ok(value) => out.push(BatchResultItem {
                name: name.clone(),
                ok: true,
                value: Some(value),
                error: None,
            }),
            Err((status, message)) => out.push(BatchResultItem {
                name: name.clone(),
                ok: false,
                value: None,
                error: Some(if status == 404 {
                    "Secret not found".to_string()
                } else {
                    message
                }),
            }),
        }
    }
    Ok(out)
}

/// Normalize a KV secret response bundle into the wire SecretListItem the UI
/// expects: flat fields, ISO timestamps, version parsed off the id.
fn to_secret_list_item(resp: &serde_json::Value, name: &str) -> SecretListItem {
    let id = json_str(resp, "id").unwrap_or_default();
    let attrs = resp.get("attributes");
    let attr_secs = |key: &str| {
        attrs
            .and_then(|a| a.get(key))
            .and_then(|v| v.as_i64())
            .map(epoch_secs_to_iso)
    };
    let version = id
        .rsplit('/')
        .next()
        .filter(|segment| !segment.is_empty() && *segment != name)
        .map(str::to_string);
    SecretListItem {
        id,
        name: name.to_string(),
        content_type: json_str(resp, "contentType"),
        enabled: attrs
            .and_then(|a| a.get("enabled"))
            .and_then(|v| v.as_bool())
            .unwrap_or(true),
        created_on: attr_secs("created"),
        updated_on: attr_secs("updated"),
        expires_on: attr_secs("exp"),
        tags: resp
            .get("tags")
            .and_then(|t| serde_json::from_value::<HashMap<String, String>>(t.clone()).ok()),
        version,
    }
}

/// PUT a secret (set semantics — create and update share the endpoint).
/// Body parity with the SDK's setSecret: { value, contentType, tags? }.
/// No attributes are sent — unspecified properties (e.g. enabled) keep their
/// current value server-side, exactly like the TS app.
async fn set_secret(
    vault_url: &str,
    name: &str,
    value: &str,
    content_type: Option<&str>,
    tags: Option<&serde_json::Value>,
    token: &str,
) -> Result<SecretListItem, String> {
    // TS: `contentType: contentType || 'text/plain'` — always present on the wire.
    let mut body = serde_json::json!({
        "value": value,
        "contentType": content_type.unwrap_or("text/plain"),
    });
    if let Some(t) = tags {
        body["tags"] = t.clone();
    }
    let client = reqwest::Client::new();
    let url = format!(
        "{}/secrets/{}?api-version={}",
        trim_slashes(vault_url),
        urlencoding::encode(name),
        KV_API_VERSION
    );
    let resp = client
        .put(&url)
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let success = resp.status().is_success();
    let resp_body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Key Vault request failed (HTTP {status}): {e}"))?;
    if !success {
        return Err(kv_error(status, &resp_body));
    }
    Ok(to_secret_list_item(&resp_body, name))
}

pub async fn create_secret(
    vault_url: &str,
    name: &str,
    value: &str,
    content_type: Option<&str>,
    tags: Option<&serde_json::Value>,
    token: &str,
) -> Result<SecretListItem, String> {
    set_secret(vault_url, name, value, content_type, tags, token).await
}

pub async fn update_secret(
    vault_url: &str,
    name: &str,
    value: &str,
    content_type: Option<&str>,
    token: &str,
) -> Result<SecretListItem, String> {
    set_secret(vault_url, name, value, content_type, None, token).await
}

pub async fn delete_secret(vault_url: &str, name: &str, token: &str) -> Result<(), String> {
    let client = reqwest::Client::new();
    let url = format!(
        "{}/secrets/{}?api-version={}",
        trim_slashes(vault_url),
        urlencoding::encode(name),
        KV_API_VERSION
    );
    let resp = client
        .delete(&url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let success = resp.status().is_success();
    if !success {
        let body: serde_json::Value = resp.json().await.unwrap_or_default();
        return Err(kv_error(status, &body));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Permission probe (check_permissions)
// ---------------------------------------------------------------------------

pub async fn check_permissions(
    vault_url: &str,
    token: &str,
    user: Option<&UserInfo>,
) -> PermissionCheckResult {
    let name = vault_name(vault_url);
    // Probe with a secret that almost certainly doesn't exist. A 404 means
    // the service answered (data-plane Get is granted); anything else is a
    // real permission failure.
    let probe_url = format!(
        "{}/secrets/griphook-permission-check?api-version={}",
        trim_slashes(vault_url),
        KV_API_VERSION
    );
    let client = reqwest::Client::new();
    let resp = client.get(&probe_url).bearer_auth(token).send().await;
    let (status, body) = match resp {
        Ok(r) => {
            let status = r.status().as_u16();
            let body: serde_json::Value = r.json().await.unwrap_or_default();
            (status, body)
        }
        Err(_) => (0, serde_json::Value::Null),
    };
    if status == 200 || status == 404 {
        // 200: probe secret exists (unlikely but still proves access).
        // 404: service answered, Get is granted.
        return PermissionCheckResult {
            key_vault: name,
            has_access: true,
            error_code: None,
            error_message: None,
            guidance: None,
        };
    }
    // The result errorMessage falls back to
    // `Key Vault returned HTTP {status}`, while the guidance description for
    // unexpected statuses falls back to a *different* string — both keyed off
    // whether the service body carried an error message at all.
    let body_msg = body
        .pointer("/error/message")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let message = body_msg
        .clone()
        .unwrap_or_else(|| format!("Key Vault returned HTTP {status}"));
    let (issue, description, causes, solutions) = match status {
        403 => (
            "Insufficient permissions (HTTP 403 Forbidden)".to_string(),
            format!(
                "Your account does not have data-plane access to Key Vault \"{}\". This usually means neither a Key Vault Access Policy nor Key Vault RBAC has granted you the required permissions for this signed-in identity.",
                name
            ),
            vec![
                format!(
                    "The signed-in identity{} has no Key Vault Access Policy role for this vault",
                    if user.map(|u| u.upn.is_empty()).unwrap_or(true) {
                        String::new()
                    } else {
                        format!(" ({})", user.map(|u| u.upn.clone()).unwrap_or_default())
                    }
                ),
                "Key Vault data-plane RBAC is enabled but the identity lacks a vault-data role".to_string(),
                "The identity was granted permissions in a different tenant or subscription".to_string(),
            ],
            vec![
                PermissionSolution {
                    title: "Option 1: Enable Key Vault Data Plane RBAC (Recommended)".to_string(),
                    description: "Recommended by Microsoft — modern, role-based access that works across subscriptions and supports conditional access. Available for new vaults since 2024; enable it on existing vaults from the vault settings.".to_string(),
                    action: "Azure Portal → Key Vault → Settings → \"Enable data plane RBAC\" → toggle on → Save. Then assign a data role to your user or group.".to_string(),
                    azure_portal_url: Some(format!(
                        "https://portal.azure.com/#blade/Microsoft_Azure_KeyVaultV2/VaultSettingBlade/vaultName/{}",
                        name
                    )),
                },
                PermissionSolution {
                    title: "Option 2: Assign a Key Vault Access Policy".to_string(),
                    description: "Traditional access model — assign permissions directly to a user, group, or service principal.".to_string(),
                    action: "Azure Portal → Key Vault → Access policies (secrets, keys, certificates) → Add → select your user → tick Get, List, Set, Delete → Save.".to_string(),
                    azure_portal_url: Some(format!(
                        "https://portal.azure.com/#blade/Microsoft_Azure_KeyVaultV2/SecretsBlade/vaultName/{}",
                        name
                    )),
                },
                PermissionSolution {
                    title: "Option 3: Verify the signed-in identity".to_string(),
                    description: "Permissions may be assigned to a different identity than the one you signed in with (e.g. a service principal or another account).".to_string(),
                    action: match user {
                        Some(u) => {
                            let who = if u.name.is_empty() { &u.upn } else { &u.name };
                            format!(
                                "Signed in as {who} (Object ID: {oid}). Confirm the access policy / role assignment targets this exact identity.",
                                oid = u.object_id
                            )
                        }
                        None => "Sign in again and confirm which account is used.".to_string(),
                    },
                    azure_portal_url: None,
                },
            ],
        ),
        401 => (
            "Authentication failed (HTTP 401 Unauthorized)".to_string(),
            "The Key Vault service rejected the access token. This can happen when the token was issued for the wrong scope or tenant, or the session has expired.".to_string(),
            vec![
                "Access token scope mismatch".to_string(),
                "Session expired without a refresh token".to_string(),
            ],
            vec![PermissionSolution {
                title: "Sign out and sign in again".to_string(),
                description: "This forces a fresh token from the account you want to use.".to_string(),
                action: "Griphook → Sign out → Sign in".to_string(),
                azure_portal_url: None,
            }],
        ),
        other => (
            format!("Permission check failed (HTTP {other})"),
            // The guidance description for unexpected statuses has its OWN
            // fallback string, distinct from the result errorMessage.
            body_msg.unwrap_or_else(|| {
                format!("Key Vault returned an unexpected response (HTTP {other}).")
            }),
            Vec::new(),
            vec![PermissionSolution {
                title: "Retry".to_string(),
                description: "Transient network or service errors can produce unexpected status codes.".to_string(),
                action: "Click Load Secrets again, or sign out and back in.".to_string(),
                azure_portal_url: None,
            }],
        ),
    };
    PermissionCheckResult {
        key_vault: name.clone(),
        has_access: false,
        error_code: Some(format!("HTTP_{status}")),
        error_message: Some(message),
        guidance: Some(PermissionGuidance {
            issue,
            description,
            key_vault_name: name,
            user_info: user.cloned(),
            causes: if causes.is_empty() { None } else { Some(causes) },
            solutions: Some(solutions),
        }),
    }
}