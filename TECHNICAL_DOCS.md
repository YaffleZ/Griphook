# Griphook — Technical Documentation

## Overview

Griphook is a **Tauri 2 desktop application** for managing Azure Key Vault secrets. A Next.js 15 static export provides the UI inside the Tauri WebView; a Rust backend handles all Azure communication (OAuth, ARM discovery, Key Vault data plane). There is **no server**: the app ships as a single binary and every network call is made client-side under the signed-in user's identity.

---

## Technology Stack

| Layer | Technology |
|-------|-----------|
| Desktop shell | Tauri 2 (Rust, `custom-protocol` feature) |
| Renderer | Next.js 15 static export (`output: 'export'` → `dist/`) |
| Language | TypeScript (strict mode) + Rust (edition 2021) |
| Styling | Tailwind CSS |
| HTTP client | `reqwest` with `native-tls` (Schannel on Windows) |
| Crypto | `sha2`, `rand` — PKCE verifier/challenge and CSRF state, all in Rust |
| Icons | Lucide React |

---

## Project Structure

```
src/                              # Renderer (Next.js, static export)
├── app/
│   ├── page.tsx                  # Main page — sign-in, subscription/vault pickers, editor
│   ├── layout.tsx                # Root layout
│   └── globals.css
├── components/
│   ├── KeyVaultEditor.tsx        # Main vault UI — table/card view, toolbar, modals
│   ├── AddSecretModal.tsx
│   ├── BatchEditModal.tsx
│   ├── DeleteConfirmModal.tsx
│   ├── SecretCard.tsx
│   ├── TroubleshootingGuide.tsx
│   └── Portal.tsx
└── types/
    ├── griphook.ts               # Shared contracts (GriphookAPI, ApiResult, entities)
    └── global.d.ts               # window.griphook declaration

tauri/                            # Rust backend
├── src/
│   ├── main.rs                   # App entry, window, Tauri command handlers
│   ├── auth.rs                   # PKCE, loopback redirect server, token exchange/refresh
│   ├── keyvault.rs               # ARM discovery + Key Vault data-plane REST calls
│   ├── config.rs                 # Client ID, endpoints, scopes, API versions, limits
│   └── types.rs                  # serde structs mirroring src/types/griphook.ts
├── bridge/
│   └── griphook-bridge.js        # Injected via initialization_script → window.griphook
├── tauri.conf.json               # frontendDist: ../dist
└── Cargo.toml

dist/                             # Build output of `npm run build` (embedded by cargo)
```

---

## Architecture

```
┌────────────────────────────────────────────────────────────┐
│ Tauri window (WebView)                                     │
│  Next.js static UI ──► window.griphook (bridge, injected   │
│                         script, maps to Tauri invoke)      │
└──────────────────────────┬─────────────────────────────────┘
                           │ Tauri IPC
┌──────────────────────────▼─────────────────────────────────┐
│ Rust backend                                               │
│  auth.rs     — session state (in-memory, tokio Mutex),     │
│                PKCE, loopback callback server, refresh     │
│  keyvault.rs — ARM subscription/vault discovery,           │
│                Key Vault REST (list/get/batch/create/      │
│                update/delete)                              │
└───────┬──────────────────────────────┬─────────────────────┘
        │ HTTPS (reqwest, native TLS)  │ system browser
        ▼                              ▼
  Azure ARM + Key Vault         login.microsoftonline.com
  data plane                    (OAuth authorize page)
```

The renderer makes **no network calls of its own** and never sees raw tokens — the bridge returns identity metadata (`IdentityInfo`) and domain entities only.

---

## Authentication Flow

Griphook uses **OAuth 2.0 PKCE** with Microsoft's **Azure PowerShell public client** (`1950a258-227b-4e31-a9cf-717495945fc2`), a Microsoft-registered first-party client — no app registration or admin consent is required.

### Step-by-step

1. **PKCE generation (Rust)** — `auth::sign_in()` generates a random code verifier (base64url) and its SHA-256 challenge, plus a random `state` parameter.
2. **System browser** — the OS default browser opens `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` with the challenge, scopes, and `redirect_uri=http://localhost:{port}/`.
   - The port is ephemeral (OS-assigned, loopback); a small HTTP server on the Rust side waits for the callback (5-minute timeout, tolerating stray requests like `favicon.ico`).
   - The redirect host **must be `localhost`, not `127.0.0.1`**: AAD's loopback matching for this client rejects the `127.0.0.1` host form with `AADSTS50011`. The listener binds the loopback interface and is reached through `localhost` name resolution.
3. **Callback handling** — the server validates `code` + `state` (CSRF check) and shuts down.
4. **Token exchange (Rust)** — the code + verifier are posted to Microsoft's token endpoint (the token request repeats the same `redirect_uri`, per RFC 6749 §4.1.3). The response carries the access token, a refresh token, and the id token (user info).
5. **Session state (in memory)** — `SessionState` (user, subscriptions, tokens, expiry timestamps) lives behind a `tokio::sync::Mutex` in the Tauri state. **Nothing is persisted**: closing the app discards the session, and the next launch requires sign-in again.
6. **Key Vault requests** — every data-plane call passes the current vault access token as `Authorization: Bearer *** to the Key Vault REST API (api-version `2026-04-01`) via `reqwest`.

### Scopes and refresh

| Scope | Purpose |
|-------|---------|
| `https://management.azure.com/user_impersonation offline_access` | ARM — subscription and Key Vault discovery; enables refresh |
| `https://vault.azure.net/user_impersonation` | Key Vault data plane |

`get_management_token()` / `get_vault_token()` return the cached token while fresh, otherwise refresh via the refresh token (rotating it when Microsoft returns a new one); tokens are refreshed 5 minutes before expiry (`REFRESH_MARGIN_MS`). A vault-token refresh failure falls back to the management token.

### ARM API versions

Discovery matches the SDK defaults the UI was originally built against: Key Vault listing `2024-11-01`, subscriptions listing `2016-06-01` (see `config.rs`).

---

## IPC Reference

The bridge (`tauri/bridge/griphook-bridge.js`) is injected with `initialization_script` and exposes `window.griphook` (typed contract in `src/types/griphook.ts`). `window.__TAURI__` is resolved lazily with retries — Windows `withGlobalTauri` has known timing quirks (tauri-apps/tauri#12990).

Every command returns an `ApiResult<T>` envelope:

```json
{ "ok": true,  "data": ... }
{ "ok": false, "error": { "message": "...", "statusCode": 403 } }
```

| Bridge method | Tauri command | Purpose |
|---------------|---------------|---------|
| `getSession()` | `auth_session` | Current session for the UI (or `null`); clears unusable state |
| `signIn()` | `auth_signin` | Full sign-in: browser → loopback → exchange; returns session |
| `signOut()` | `auth_signout` | Discard session state |
| `getIdentity()` | `auth_identity` | Signed-in user metadata (no tokens) |
| `loadKeyVaults(subscriptionIds)` | `kv_vaults` | ARM discovery of Key Vaults per subscription |
| `checkPermissions(vaultUrl)` | `kv_perms` | RBAC probe + human-readable guidance on failure |
| `listSecrets(vaultUrl)` | `kv_list` | Secret metadata (no values) |
| `getSecret(vaultUrl, name)` | `kv_get` | Single secret value |
| `batchGetSecrets(vaultUrl, names)` | `kv_batch` | Batch value loads (max 50 per call — `BATCH_LIMIT`) |
| `createSecret(vaultUrl, name, value, contentType?, tags?)` | `kv_create` | Create a secret |
| `updateSecret(vaultUrl, name, value, contentType?)` | `kv_update` | Update a secret's value |
| `deleteSecret(vaultUrl, name)` | `kv_delete` | Delete a secret |
| `openExternal(url)` | `shell_open_external` | Open links in the system browser |

---

## Key Vault Editor — UI State

`KeyVaultEditor.tsx` manages:

| State | Purpose |
|-------|---------|
| `secrets` | Secret metadata list (no values) |
| `secretValues` | Map of name → loaded value |
| `visibleSecrets` | Set of names currently shown in clear text |
| `editingSecrets` | Set of names currently being edited |
| `selectedSecrets` | Set of names checked for batch operations |
| `searchTerm` | Filters `filteredSecrets` by name and loaded value |
| `viewMode` | `'table'` or `'cards'` |

### Secret loading strategy

- **Metadata** — loaded on vault selection via `listSecrets` (fast, no values)
- **Individual values** — loaded on demand when the user clicks the eye icon
- **All values** — "Show All Values" calls `batchGetSecrets` in chunks of 10 (the backend caps a single call at 50), then adds all names to `visibleSecrets`
- **Batch edit** — loads all unloaded values before opening the modal

---

## TLS and Corporate Networks

`reqwest` is built with `native-tls`, which on Windows means **Schannel** — the OS certificate store. Corporate CA certificates installed machine- or user-wide are trusted automatically; there is no app-specific CA configuration and no Node.js/TLS-env workarounds.

---

## Security Notes

- **Tokens are in-memory only** — access/refresh tokens and the session live in process memory (`SessionState`), never on disk, never in the WebView's storage
- **The renderer never sees raw tokens** — `getIdentity()` returns metadata (name, UPN, scopes, expiry) only
- **No server-side component** — no proxy, no cached credentials, no third-party infrastructure; all calls go directly from the user's machine to Azure
- **PKCE + state validation** — verifier and CSRF state are generated in Rust and validated on callback
- **Input validation** — vault URL format and secret names are validated in the Rust backend before any request
- **Release builds are stripped** (`strip = true` in `Cargo.toml`)

---

## Build and Distribution

```bash
npm install
npm run build          # next build → dist/ (static export)
cd tauri
cargo build --release  # tauri-build embeds ../dist → target/release/griphook
```

No Tauri CLI is required: the `custom-protocol` cargo feature gives production asset semantics with a plain `cargo build`. Frontend assets are embedded at compile time, so renderer changes require `npm run build` before rebuilding the binary.

---

## Azure Permissions Required

See the RBAC role table in [README.md](README.md#azure-permissions-required). The Rust backend only ever calls the data plane (`get`/`list`/`set`/`delete` on `/secrets/*`) plus ARM `GET` for subscription/vault discovery — no role beyond what the README lists is needed.