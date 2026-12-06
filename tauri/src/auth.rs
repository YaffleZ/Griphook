// PKCE loopback authentication.
//
// Preserves the core Griphook property: ZERO app registration. We use the
// Azure PowerShell public client ID + a localhost loopback redirect, so no
// redirect URI ever needs to be pre-registered anywhere.
//
// The redirect host MUST be "localhost" (http://localhost:{port}/), NOT
// "127.0.0.1": AAD's loopback port-agnostic matching only honours the host
// form the client registered with, and 1950a258 (the client Azure PowerShell /
// Connect-AzAccount use via MSAL) rejects 127.0.0.1:PORT with AADSTS50011.
// MSAL's proven form for this client is http://localhost:{random port}.
use crate::config::*;
use crate::types::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

// ---------------------------------------------------------------------------
// Crypto helpers (PKCE verifier/challenge + state)
// ---------------------------------------------------------------------------

pub fn b64url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// 48 random bytes, base64url — the PKCE code verifier.
pub fn pkce_verifier() -> String {
    let mut buf = [0u8; 48];
    rand::thread_rng().fill_bytes(&mut buf);
    b64url(&buf)
}

/// S256 challenge derived from the verifier.
pub fn pkce_challenge(verifier: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    b64url(&hasher.finalize())
}

/// 24 random bytes, base64url — the OAuth state parameter.
fn gen_state() -> String {
    let mut buf = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut buf);
    b64url(&buf)
}

/// Decode a JWT payload segment (base64url -> JSON). Never fails: returns
/// an empty object on malformed input.
pub fn decode_jwt_payload(token: &str) -> serde_json::Value {
    let Some(payload) = token.split('.').nth(1) else {
        return serde_json::json!({});
    };
    let Ok(bytes) = URL_SAFE_NO_PAD.decode(payload) else {
        return serde_json::json!({});
    };
    serde_json::from_slice(&bytes).unwrap_or_else(|_| serde_json::json!({}))
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn ms_to_iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|d| d.to_rfc3339())
        .unwrap_or_default()
}

/// True when the token is still valid with the 5-minute refresh margin.
pub fn is_fresh(expires_at: Option<i64>) -> bool {
    matches!(expires_at, Some(e) if now_ms() < e - REFRESH_MARGIN_MS)
}

// ---------------------------------------------------------------------------
// Token endpoint
// ---------------------------------------------------------------------------

#[derive(serde::Deserialize)]
struct TokenResponse {
    access_token: Option<String>,
    id_token: Option<String>,
    expires_in: Option<i64>,
    refresh_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

async fn token_request(params: &[(&str, String)]) -> Result<TokenResponse, String> {
    let client = reqwest::Client::new();
    let resp = client
        .post(TOKEN_ENDPOINT)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .form(params)
        .send()
        .await
        .map_err(|e| format!("Token request failed: {e}"))?;
    let status = resp.status().as_u16();
    let success = resp.status().is_success();
    let data: TokenResponse = resp
        .json()
        .await
        .map_err(|e| format!("Token request failed (HTTP {status}): {e}"))?;
    if !success || data.access_token.is_none() {
        return Err(data
            .error_description
            .or(data.error)
            .unwrap_or_else(|| format!("Token request failed (HTTP {status})")));
    }
    Ok(data)
}

// ---------------------------------------------------------------------------
// Session state transitions (refresh / management token / vault token,
// including the vault->management fallback + warn log)
// ---------------------------------------------------------------------------

async fn refresh_with(state: &mut SessionState, scope: &str) -> Result<TokenResponse, String> {
    let Some(refresh_token) = state.refresh_token.clone() else {
        return Err("Session expired — please sign in again.".into());
    };
    let data = token_request(&[
        ("client_id", AZURE_CLIENT_ID.to_string()),
        ("grant_type", "refresh_token".to_string()),
        ("refresh_token", refresh_token),
        ("scope", scope.to_string()),
    ])
    .await?;

    let expires_at = now_ms() + data.expires_in.unwrap_or(3600) * 1000;
    state.management_expires_at = Some(expires_at);
    if scope == MANAGEMENT_SCOPE {
        state.management_token = data.access_token.clone();
        state.vault_token = None;
        state.vault_expires_at = None;
    } else {
        state.vault_token = data.access_token.clone();
        state.vault_expires_at = Some(expires_at);
    }
    // AAD may rotate the refresh token — keep the newest one.
    if let Some(next) = data.refresh_token.clone() {
        state.refresh_token = Some(next);
    }
    Ok(data)
}

pub async fn get_management_token(state: &mut SessionState) -> Result<String, String> {
    if is_fresh(state.management_expires_at) {
        if let Some(token) = &state.management_token {
            return Ok(token.clone());
        }
    }
    let data = refresh_with(state, MANAGEMENT_SCOPE).await?;
    Ok(data.access_token.unwrap_or_default())
}

pub async fn get_vault_token(state: &mut SessionState) -> Result<String, String> {
    if is_fresh(state.vault_expires_at) {
        if let Some(token) = &state.vault_token {
            return Ok(token.clone());
        }
    }
    match refresh_with(state, VAULT_SCOPE).await {
        Ok(data) => Ok(data.access_token.unwrap_or_default()),
        Err(e) => {
            eprintln!("Vault-scope refresh failed, falling back to management token: {e}");
            get_management_token(state).await
        }
    }
}

// ---------------------------------------------------------------------------
// Session views (the shapes the UI consumes)
// ---------------------------------------------------------------------------

/// Returns the session for the UI, or clears the state when it is unusable
/// (expired AND no refresh token).
pub fn session_view(state: &mut SessionState) -> Option<AuthSession> {
    let stale = state.user.is_none()
        || (state.refresh_token.is_none() && !is_fresh(state.management_expires_at));
    if stale {
        *state = SessionState::default();
        return None;
    }
    Some(AuthSession {
        user: state.user.clone()?,
        subscriptions: state.subscriptions.clone(),
        signed_in_at: state.signed_in_at.clone()?,
    })
}

pub fn identity_view(state: &SessionState) -> Option<IdentityInfo> {
    let user = state.user.as_ref()?;
    Some(IdentityInfo {
        name: Some(user.name.clone()),
        upn: Some(user.upn.clone()),
        object_id: Some(user.object_id.clone()),
        tenant_id: Some(user.tenant_id.clone()),
        scope: Some(MANAGEMENT_SCOPE.to_string()),
        expires_at: state.management_expires_at.map(ms_to_iso),
        client_id: Some(AZURE_CLIENT_ID.to_string()),
    })
}

// ---------------------------------------------------------------------------
// Subscription discovery (list_subscriptions — non-blocking on failure)
// ---------------------------------------------------------------------------

async fn list_subscriptions(access_token: &str) -> Result<Vec<Subscription>, String> {
    let url = format!(
        "{ARM_BASE_URL}/subscriptions?api-version={ARM_SUBSCRIPTIONS_API_VERSION}"
    );
    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .bearer_auth(access_token)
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
        let msg = body
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .unwrap_or("ARM request failed");
        return Err(format!("{msg} (HTTP {status})"));
    }
    let mut subs: Vec<Subscription> = body
        .get("value")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|s| {
                    let id = s
                        .get("subscriptionId")
                        .or_else(|| s.get("id"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    Subscription {
                        id,
                        name: s.get("displayName").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        tenant_id: s.get("tenantId").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        state: s.get("state").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    subs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(subs)
}

// ---------------------------------------------------------------------------
// Loopback redirect server (minimal hand-rolled HTTP for the PKCE callback)
// ---------------------------------------------------------------------------

/// Read one HTTP request's headers; returns the full head as a string.
fn read_request_head(stream: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 1024];
    loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 16 * 1024 {
            break;
        }
    }
    String::from_utf8(buf).ok()
}

/// Extract percent-decoded query params from a request head.
fn query_params(head: &str) -> Vec<(String, String)> {
    let Some(first_line) = head.lines().next() else {
        return Vec::new();
    };
    let Some(query) = first_line.split('?').nth(1) else {
        return Vec::new();
    };
    let query = query.split_whitespace().next().unwrap_or("");
    query
        .split('&')
        .filter(|p| !p.is_empty())
        .filter_map(|pair| {
            let (k, v) = pair.split_once('=')?;
            let k = urlencoding::decode(k).ok()?;
            let v = urlencoding::decode(v).ok()?;
            Some((k.into_owned(), v.into_owned()))
        })
        .collect()
}

fn respond(stream: &mut TcpStream, ok: bool) {
    let (heading, body) = if ok {
        (
            "Sign-in complete",
            "You can close this window and return to Griphook.",
        )
    } else {
        (
            "Sign-in failed",
            "You can close this window and return to Griphook.",
        )
    };
    let html = format!(
        "<html><body style=\"font-family:sans-serif;padding:2rem\"><h2>{heading}</h2><p>{body}</p></body></html>"
    );
    let _ = write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",
        html.len(),
        html
    );
    let _ = stream.flush();
}

// ---------------------------------------------------------------------------
// sign_in — full PKCE authorization-code flow
// ---------------------------------------------------------------------------

/// Diagnostic log: stderr + append to %TEMP%\griphook-auth.log, so the flow
/// can be debugged even when the app runs without a console window.
fn log_line(msg: &str) {
    eprintln!("[griphook-auth] {msg}");
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(std::env::temp_dir().join("griphook-auth.log"))
    {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "{secs} {msg}");
    }
}

/// Runs the whole sign-in: opens the browser at the Azure authorize endpoint,
/// waits (max 5 minutes) for the loopback redirect, exchanges the code, and
/// returns the populated session state.
pub async fn sign_in() -> Result<SessionState, String> {
    let verifier = pkce_verifier();
    let challenge = pkce_challenge(&verifier);
    let state_param = gen_state();

    // Ephemeral loopback port (port 0 = OS-assigned). The
    // listener stays IPv4-only; the browser reaches it through the localhost
    // redirect below (its ::1 attempt fails fast, then falls back to 127.0.0.1).
    let listener =
        TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Could not start loopback server: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Could not start loopback server: {e}"))?
        .port();
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Could not start loopback server: {e}"))?;

    // MUST be http://localhost:{port}/ — see the header note. AAD (client
    // 1950a258) rejects the 127.0.0.1 host form with AADSTS50011; MSAL uses
    // http://localhost for this client, and both authorize + token steps
    // must send the identical value.
    let redirect_uri = format!("http://localhost:{port}/");
    let auth_url = format!(
        "{AUTHORIZE_ENDPOINT}?client_id={cid}&response_type=code&redirect_uri={ru}\
         &response_mode=query&scope={sc}&state={st}&code_challenge={cc}\
         &code_challenge_method=S256&prompt=select_account",
        cid = AZURE_CLIENT_ID,
        ru = urlencoding::encode(&redirect_uri),
        sc = urlencoding::encode(MANAGEMENT_SCOPE),
        st = state_param,
        cc = challenge,
    );
    log_line(&format!("authorize URL: {auth_url}"));
    open::that(&auth_url).map_err(|e| format!("Could not open browser: {e}"))?;

    // Wait for the redirect. Browsers may hit the port for /favicon.ico first —
    // keep accepting until a request carries `code` or `error`, or we time out.
    let deadline = Instant::now() + Duration::from_secs(SIGNIN_TIMEOUT_SECS);
    let mut code: Option<String> = None;
    while code.is_none() {
        if Instant::now() >= deadline {
            log_line("timed out waiting for the loopback redirect");
            return Err("Sign-in timed out (5 minutes). Please try again.".into());
        }
        let Ok((mut stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .ok();
        let Some(head) = read_request_head(&mut stream) else {
            continue;
        };
        let params = query_params(&head);
        log_line(&format!(
            "loopback request: {}",
            head.lines().next().unwrap_or("")
        ));
        let get = |k: &str| {
            params
                .iter()
                .find(|(pk, _)| pk == k)
                .map(|(_, v)| v.clone())
        };
        if let Some(error) = get("error") {
            let desc = get("error_description").unwrap_or(error.clone());
            log_line(&format!("redirect error from AAD: {error}: {desc}"));
            respond(&mut stream, false);
            return Err(desc);
        }
        match (get("code"), get("state")) {
            (Some(c), Some(s)) if s == state_param && !c.is_empty() => {
                code = Some(c);
                respond(&mut stream, true);
            }
            (Some(_), Some(_)) | (None, Some(_)) => {
                respond(&mut stream, false);
                return Err(
                    "Sign-in failed: unexpected redirect response (state mismatch or missing code)."
                        .into(),
                );
            }
            // No code/state (e.g. favicon.ico) — keep waiting.
            _ => {
                let _ = write!(stream, "HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
                let _ = stream.flush();
            }
        }
    }
    let code = code.unwrap();
    log_line("authorization code received; exchanging at token endpoint");

    // Exchange the code. RFC 6749 §4.1.3: the token request's redirect_uri
    // MUST match the authorize request's — send the identical value here.
    let data = token_request(&[
        ("client_id", AZURE_CLIENT_ID.to_string()),
        ("grant_type", "authorization_code".to_string()),
        ("code", code),
        ("redirect_uri", redirect_uri.clone()),
        ("code_verifier", verifier),
    ])
    .await
    .map_err(|e| {
        log_line(&format!("token exchange FAILED: {e}"));
        e
    })?;
    log_line("token exchange OK");
    let access_token = data.access_token.clone().unwrap_or_default();

    // User info from the id_token claims.
    let claims = decode_jwt_payload(data.id_token.as_deref().unwrap_or(""));
    let upn = claims
        .get("preferred_username")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let user = UserInfo {
        name: claims
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(&upn)
            .to_string(),
        upn,
        object_id: claims.get("oid").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        tenant_id: claims.get("tid").and_then(|v| v.as_str()).unwrap_or("").to_string(),
    };

    // Subscription discovery must not block sign-in.
    let subscriptions = match list_subscriptions(&access_token).await {
        Ok(subs) => subs,
        Err(e) => {
            eprintln!("Subscription discovery failed: {e}");
            Vec::new()
        }
    };

    Ok(SessionState {
        management_token: Some(access_token),
        management_expires_at: Some(now_ms() + data.expires_in.unwrap_or(3600) * 1000),
        vault_token: None,
        vault_expires_at: None,
        refresh_token: data.refresh_token,
        user: Some(user),
        subscriptions,
        signed_in_at: Some(chrono::Utc::now().to_rfc3339()),
    })
}