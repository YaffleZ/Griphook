// Griphook desktop app — Tauri entry point.
//
// The renderer calls `window.griphook.*`: the bridge script is attached as a
// WebView2 *initialization script* (runs before any page script) and maps
// that surface onto the Tauri commands defined below. Every command returns
// the ApiResult envelope ({ ok, data } | { ok: false, error }) so the UI
// consumes them unmodified.
//
// tauri.conf.json intentionally leaves `app.windows` empty so this file
// builds the main window with the bridge attached. The window label must
// stay "main" — capabilities/default.json grants core:default to it.

// Release builds: no console window (GUI app only).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod config;
mod keyvault;
mod types;

use tauri::window::Color;
use tauri::webview::PageLoadEvent;
use tauri::WebviewUrl;
use tauri::WebviewWindowBuilder;
use types::{
    ApiResult, AuthSession, BatchResultItem, IdentityInfo, KeyVaultInfo, PermissionCheckResult,
    SecretListItem, SecretValue, SessionState,
};

fn main() {
    tauri::Builder::default()
        // Shared session state — in-memory auth session cache (auth.rs).
        // tokio::sync::Mutex because commands hold the guard across
        // .await (std::sync::Mutex guards would make command futures !Send).
        .manage(tokio::sync::Mutex::new(SessionState::default()))
        .invoke_handler(tauri::generate_handler![
            // auth:* — session commands
            auth_session,
            auth_signin,
            auth_signout,
            auth_identity,
            // kv:* — Key Vault commands
            kv_vaults,
            kv_perms,
            kv_list,
            kv_get,
            kv_batch,
            kv_create,
            kv_update,
            kv_delete,
            // shell:* — external links
            shell_open_external,
        ])
        .setup(|app| {
            // 1440x900, min 1024x700, title 'Griphook', backgroundColor
            // #0a0a0f, hidden until the page finished loading (ready-to-show).
            let _window = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::App("index.html".into()),
            )
            .title("Griphook")
            .inner_size(1440.0, 900.0)
            .min_inner_size(1024.0, 700.0)
            .background_color(Color(10, 10, 15, 255)) // #0a0a0f
            .visible(false)
            .initialization_script(include_str!("../bridge/griphook-bridge.js"))
            .on_page_load(|window, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    let _ = window.show();
                }
            })
            .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Griphook");
}

// ---------------------------------------------------------------------------
// auth:* — session commands (implementation in auth.rs)
// ---------------------------------------------------------------------------

/// auth:session — getSession(): current session view, or null when signed out.
#[tauri::command]
async fn auth_session(session: tauri::State<'_, tokio::sync::Mutex<SessionState>>) -> Result<ApiResult<Option<AuthSession>>, String> {
    let mut guard = session.lock().await;
    Ok(ApiResult::ok(auth::session_view(&mut guard)))
}

/// auth:signin — signIn(): interactive Azure sign-in (system browser + PKCE
/// loopback), caches the resulting state and returns the session view
/// (AuthSession — never raw tokens).
#[tauri::command]
async fn auth_signin(session: tauri::State<'_, tokio::sync::Mutex<SessionState>>) -> Result<ApiResult<AuthSession>, String> {
    match auth::sign_in().await {
        Ok(state) => {
            let mut guard = session.lock().await;
            *guard = state;
            match auth::session_view(&mut guard) {
                Some(view) => Ok(ApiResult::ok(view)),
                None => Ok(ApiResult::err("Sign-in completed but produced no session")),
            }
        }
        Err(e) => Ok(ApiResult::err(e)),
    }
}

/// auth:signout — signOut(): drop cached tokens/user/subscriptions.
/// ApiResult<()> serializes as { ok: true, data: null }.
#[tauri::command]
async fn auth_signout(session: tauri::State<'_, tokio::sync::Mutex<SessionState>>) -> Result<ApiResult<()>, String> {
    *session.lock().await = SessionState::default();
    Ok(ApiResult::ok(()))
}

/// auth:identity — getIdentity(): decoded identity claims, or null.
#[tauri::command]
async fn auth_identity(session: tauri::State<'_, tokio::sync::Mutex<SessionState>>) -> Result<ApiResult<Option<IdentityInfo>>, String> {
    let guard = session.lock().await;
    Ok(ApiResult::ok(auth::identity_view(&guard)))
}

// ---------------------------------------------------------------------------
// kv:* — Key Vault data-plane commands (implementation in keyvault.rs)
// ---------------------------------------------------------------------------

/// Acquire a fresh vault (data-plane) token, mapping errors into the envelope.
macro_rules! vault_token {
    ($session:expr) => {
        match {
            let mut guard = $session.lock().await;
            auth::get_vault_token(&mut guard).await
        } {
            Ok(t) => t,
            Err(e) => return Ok(ApiResult::err(e)),
        }
    };
}

/// Acquire a fresh management (ARM) token, mapping errors into the envelope.
macro_rules! mgmt_token {
    ($session:expr) => {
        match {
            let mut guard = $session.lock().await;
            auth::get_management_token(&mut guard).await
        } {
            Ok(t) => t,
            Err(e) => return Ok(ApiResult::err(e)),
        }
    };
}

/// kv:vaults — listKeyVaults(subscriptionIds): ARM discovery across subs.
/// Uses the management token.
#[tauri::command]
async fn kv_vaults(
    session: tauri::State<'_, tokio::sync::Mutex<SessionState>>,
    subscription_ids: Vec<String>,
) -> Result<ApiResult<Vec<KeyVaultInfo>>, String> {
    let token = mgmt_token!(session);
    match keyvault::list_key_vaults(&subscription_ids, &token).await {
        Ok(vaults) => Ok(ApiResult::ok(vaults)),
        Err(e) => Ok(ApiResult::err(e)),
    }
}

/// kv:perms — checkPermissions(vaultUrl): data-plane access probe plus
/// remediation guidance (infallible — errors are reported inside the result).
#[tauri::command]
async fn kv_perms(
    session: tauri::State<'_, tokio::sync::Mutex<SessionState>>,
    vault_url: String,
) -> Result<ApiResult<PermissionCheckResult>, String> {
    let token = vault_token!(session);
    let user = {
        let guard = session.lock().await;
        guard.user.clone()
    };
    let result = keyvault::check_permissions(&vault_url, &token, user.as_ref()).await;
    Ok(ApiResult::ok(result))
}

/// kv:list — listSecrets(vaultUrl): names/metadata only (no values).
#[tauri::command]
async fn kv_list(
    session: tauri::State<'_, tokio::sync::Mutex<SessionState>>,
    vault_url: String,
) -> Result<ApiResult<Vec<SecretListItem>>, String> {
    let token = vault_token!(session);
    match keyvault::list_secrets(&vault_url, &token).await {
        Ok(items) => Ok(ApiResult::ok(items)),
        Err(e) => Ok(ApiResult::err(e)),
    }
}

/// kv:get — getSecret(vaultUrl, name): resolve a single secret value.
#[tauri::command]
async fn kv_get(
    session: tauri::State<'_, tokio::sync::Mutex<SessionState>>,
    vault_url: String,
    name: String,
) -> Result<ApiResult<SecretValue>, String> {
    let token = vault_token!(session);
    match keyvault::get_secret(&vault_url, &name, &token).await {
        Ok(value) => Ok(ApiResult::ok(SecretValue { value })),
        Err(e) => Ok(ApiResult::err(e)),
    }
}

/// kv:batch — batchGetSecrets(vaultUrl, names): multiple secrets in one go
/// (server-side batch limit enforced in keyvault.rs).
#[tauri::command]
async fn kv_batch(
    session: tauri::State<'_, tokio::sync::Mutex<SessionState>>,
    vault_url: String,
    names: Vec<String>,
) -> Result<ApiResult<Vec<BatchResultItem>>, String> {
    let token = vault_token!(session);
    match keyvault::batch_get_secrets(&vault_url, &names, &token).await {
        Ok(items) => Ok(ApiResult::ok(items)),
        Err(e) => Ok(ApiResult::err(e)),
    }
}

/// kv:create — createSecret(vaultUrl, name, value, contentType?, tags?):
/// create a new secret (tags arrive as a JSON object from the UI).
#[tauri::command]
async fn kv_create(
    session: tauri::State<'_, tokio::sync::Mutex<SessionState>>,
    vault_url: String,
    name: String,
    value: String,
    content_type: Option<String>,
    tags: Option<serde_json::Value>,
) -> Result<ApiResult<SecretListItem>, String> {
    let token = vault_token!(session);
    match keyvault::create_secret(
        &vault_url,
        &name,
        &value,
        content_type.as_deref(),
        tags.as_ref(),
        &token,
    )
    .await
    {
        Ok(item) => Ok(ApiResult::ok(item)),
        Err(e) => Ok(ApiResult::err(e)),
    }
}

/// kv:update — updateSecret(vaultUrl, name, value, contentType?): overwrite.
#[tauri::command]
async fn kv_update(
    session: tauri::State<'_, tokio::sync::Mutex<SessionState>>,
    vault_url: String,
    name: String,
    value: String,
    content_type: Option<String>,
) -> Result<ApiResult<SecretListItem>, String> {
    let token = vault_token!(session);
    match keyvault::update_secret(&vault_url, &name, &value, content_type.as_deref(), &token).await
    {
        Ok(item) => Ok(ApiResult::ok(item)),
        Err(e) => Ok(ApiResult::err(e)),
    }
}

/// kv:delete — deleteSecret(vaultUrl, name): remove a secret.
/// Returns null data on success (ApiResult<()>).
#[tauri::command]
async fn kv_delete(
    session: tauri::State<'_, tokio::sync::Mutex<SessionState>>,
    vault_url: String,
    name: String,
) -> Result<ApiResult<()>, String> {
    let token = vault_token!(session);
    match keyvault::delete_secret(&vault_url, &name, &token).await {
        Ok(()) => Ok(ApiResult::ok(())),
        Err(e) => Ok(ApiResult::err(e)),
    }
}

// ---------------------------------------------------------------------------
// shell:* — open external links
// ---------------------------------------------------------------------------

/// shell:open-external — open guidance/portal deep links in the default
/// browser. NOT wrapped in the ApiResult envelope — an invalid URL rejects
/// the invoke promise — so this command returns a plain Result and the bridge
/// passes it through as-is.
#[tauri::command]
fn shell_open_external(url: String) -> Result<(), String> {
    let lowered = url.to_ascii_lowercase();
    if !(lowered.starts_with("http://") || lowered.starts_with("https://")) {
        return Err("Only http(s) URLs can be opened".into());
    }
    open::that(&url).map_err(|e| format!("Failed to open URL: {e}"))
}