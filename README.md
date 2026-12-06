# Griphook — Azure Key Vault Secrets Editor

A secure **desktop application** for managing Azure Key Vault secrets. Built with [Tauri 2](https://tauri.app) (Rust backend) and a Next.js static-export UI. No server, no Azure app registration, no browser extension — just download, build, and sign in with your own Azure account.

*Named after the goblin vault keeper at Gringotts — your trusted guardian for Azure Key Vault secrets.*

![Griphook](https://img.shields.io/badge/Griphook-Azure%20Key%20Vault-gold)
![Tauri](https://img.shields.io/badge/Tauri-2-ffc131)
![Rust](https://img.shields.io/badge/Rust-backend-orange)
![Next.js](https://img.shields.io/badge/Next.js-15+-black)
![TypeScript](https://img.shields.io/badge/TypeScript-5+-blue)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-3+-blue)

## Quick Start

Build from source (Windows / macOS / Linux — see [INSTALL.md](INSTALL.md) for prerequisites):

```bash
git clone https://github.com/YaffleZ/Griphook.git
cd Griphook
npm install
npm run build # Next.js static export → dist/
cd tauri
cargo build --release # Rust backend, assets embedded → target/release/griphook
```

Run `griphook` (or `griphook.exe` on Windows), then sign in with your Azure account in the browser window that opens.

---

## Features

### Authentication
- OAuth 2.0 PKCE flow via Microsoft's Azure PowerShell public client — **no app registration required**
- Works with any Azure tenant (personal, work, school)
- Sign-in happens in your system browser; the app catches the redirect on a local loopback port
- Users can only access Key Vaults they already have RBAC permissions on

### Secret Management
- **Show / Hide All Values** — batch-reveal or hide all secrets at once
- **Batch Edit** — edit multiple secrets in a single modal
- **Add New Secrets** — with optional content type and tags
- **In-place Editing** — edit values directly in the table or card view
- **Secure Deletion** — confirmation dialog before any delete
- **Permission guidance** — when access is denied, Griphook explains exactly which RBAC role is missing and links to the Azure Portal

### Search & Browse
- **Search by name or value** — searches loaded secret values too
- **Table and Card views** — toggle between layouts
- **Subscription selection** — pick which subscriptions to load Key Vaults from (sorted alphabetically)
- **Multi-vault support** — browse across all your accessible Key Vaults

### Security
- **Tokens live in memory only** — never written to disk, never persisted between runs
- **PKCE generated in Rust** — no dependency on the WebView's crypto APIs
- **Renderer never sees raw tokens** — the Rust backend holds all credentials; the UI only receives identity metadata
- **System TLS trust** — uses the OS certificate store (Schannel on Windows), so corporate CA certificates work out of the box
- All operations run under the signed-in user's identity

---

## Development

### Prerequisites
- Node.js 20+
- Rust (stable, MSVC toolchain on Windows)
- WebView2 (pre-installed on Windows 10/11)
- An Azure account with access to at least one Key Vault

### Commands

| Command | What it does |
|---------|--------------|
| `npm run build` | Builds the Next.js static export into `dist/` |
| `cd tauri && cargo build --release` | Builds the desktop binary (`tauri/target/release/griphook`) |
| `cd tauri && cargo run` | Runs the app (uses the embedded `dist/` — rebuild the frontend first) |
| `npm run dev` | Browser-only UI preview at http://localhost:3000 (no Rust backend; the page will tell you to launch the desktop app) |
| `npm run typecheck` / `npm run lint` | Static checks |

The frontend is a static export loaded by the Tauri WebView — there is no API server. All Azure calls are Tauri commands implemented in `tauri/src/` and exposed to the UI through the `window.griphook` bridge (`tauri/bridge/griphook-bridge.js`). See [TECHNICAL_DOCS.md](TECHNICAL_DOCS.md) for the full architecture.

### Environment variables

None. The app uses Microsoft's public client and requires no configuration.

---

## Azure Permissions Required

Griphook uses your signed-in identity. You need the following RBAC roles on each Key Vault you want to manage:

| Role | Access |
|------|--------|
| **Key Vault Secrets User** | List and read secrets |
| **Key Vault Secrets Officer** | Full secret management (create, update, delete) |

Your account also needs **Reader** on the subscription for Key Vault discovery.

---

## Documentation

- [INSTALL.md](INSTALL.md) — Build prerequisites and step-by-step usage guide
- [TECHNICAL_DOCS.md](TECHNICAL_DOCS.md) — Architecture, auth flow, and IPC reference

---

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Commit your changes
4. Open a Pull Request

## License

MIT — see [LICENSE](LICENSE).