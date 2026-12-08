// Wire types — 1:1 with src/types/griphook.ts so the existing UI consumes
// Rust command output without adaptation.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserInfo {
    pub name: String,
    pub upn: String,
    pub object_id: String,
    pub tenant_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subscription {
    pub id: String,
    pub name: String,
    pub tenant_id: String,
    pub state: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyVaultInfo {
    pub id: String,
    pub name: String,
    pub resource_group: String,
    pub subscription: String,
    pub location: String,
    pub url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretListItem {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_type: Option<String>,
    pub enabled: bool,
    // Wire format carries epoch seconds (attributes.created/updated/exp);
    // the UI expects ISO strings.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<HashMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSession {
    pub user: UserInfo,
    pub subscriptions: Vec<Subscription>,
    pub signed_in_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub object_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tenant_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BatchResultItem {
    pub name: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Payload for `kv:get` — one secret's value. Mirrors the renderer contract
/// in src/types/griphook.ts (`getSecret` -> `ApiResult<{ value: string }>`).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SecretValue {
    pub value: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionSolution {
    pub title: String,
    pub description: String,
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub azure_portal_url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionGuidance {
    pub issue: String,
    pub description: String,
    pub key_vault_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_info: Option<UserInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub causes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub solutions: Option<Vec<PermissionSolution>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionCheckResult {
    pub key_vault: String,
    pub has_access: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guidance: Option<PermissionGuidance>,
}

// ---------------------------------------------------------------------------
// ApiResult<T> — mirrors src/types/griphook.ts:
//   { ok: true; data: T } | { ok: false; error: { message; statusCode? } }
// Every Tauri command returns this shape so the bridge needs no translation.
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_code: Option<u16>,
}

#[derive(Serialize)]
pub struct ApiSuccess<T> {
    pub ok: bool,
    pub data: T,
}

#[derive(Serialize)]
pub struct ApiFailure {
    pub ok: bool,
    pub error: ApiError,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum ApiResult<T> {
    Success(ApiSuccess<T>),
    Failure(ApiFailure),
}

impl<T> ApiResult<T> {
    pub fn ok(data: T) -> Self {
        ApiResult::Success(ApiSuccess { ok: true, data })
    }
    pub fn err(message: impl Into<String>) -> Self {
        ApiResult::Failure(ApiFailure {
            ok: false,
            error: ApiError {
                message: message.into(),
                status_code: None,
            },
        })
    }
}

// ---------------------------------------------------------------------------
// SessionState — cached auth session (produced by auth.rs).
// P0: held in memory only (Tauri managed state). DPAPI-at-rest persistence is
// a P1 item (see TAURI_MIGRATION_PLAN.md).
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct SessionState {
    pub management_token: Option<String>,
    /// Epoch millis.
    pub management_expires_at: Option<i64>,
    pub vault_token: Option<String>,
    /// Epoch millis.
    pub vault_expires_at: Option<i64>,
    pub refresh_token: Option<String>,
    pub user: Option<UserInfo>,
    pub subscriptions: Vec<Subscription>,
    /// RFC 3339 timestamp of the sign-in that produced this state.
    pub signed_in_at: Option<String>,
}