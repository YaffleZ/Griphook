# How to Use Griphook

Griphook is a desktop application for managing Azure Key Vault secrets. It runs as a native window on Windows, macOS, and Linux — sign in with your own Azure account, and it can only touch Key Vaults you already have access to.

## Prerequisites

**To run a pre-built binary:** nothing beyond the OS (WebView2 is pre-installed on Windows 10/11).

**To build from source:**
- Node.js 20+
- Rust (stable; on Windows the MSVC toolchain — `rustup` default host)
- An Azure account with access to at least one Key Vault

---

## Step 1 — Build

```bash
git clone https://github.com/YaffleZ/Griphook.git
cd Griphook
npm install
npm run build          # Next.js static export → dist/
cd tauri
cargo build --release  # → tauri/target/release/griphook(.exe)
```

## Step 2 — Launch

Run the binary:

```bash
./target/release/griphook        # macOS / Linux
.\target\release\griphook.exe    # Windows
```

The Griphook window opens (1440×900).

## Step 3 — Sign in with Azure

Click **Sign in with Azure**. Your system browser opens the Microsoft login page — complete it with your corporate or personal account. The app uses OAuth 2.0 PKCE against Microsoft's public client, so **no app registration or admin consent is required**. After login, the browser redirects to a local loopback address and the app picks up the session automatically.

> Tokens are kept in memory only and are never written to disk — you sign in again each time you launch the app.

## Step 4 — Select subscriptions

Griphook discovers all Azure subscriptions your account can see. Tick the subscriptions you want to load Key Vaults from, then click **Continue**.

## Step 5 — Select a Key Vault

Choose a Key Vault from the list to start managing its secrets.

---

## Managing Secrets

| Action | How |
|--------|-----|
| View a secret value | Click the eye icon on any row |
| Show / hide all values | Click **Show All Values** / **Hide All Values** in the toolbar |
| Search | Type in the search box — searches both names and loaded values |
| Add a secret | Click **Add Secret** |
| Edit a secret | Click the pencil icon on any row |
| Batch edit | Click **Batch Edit** to edit multiple secrets in one view |
| Delete secrets | Tick the checkboxes, then click **Delete** |
| Switch Key Vault | Click **← Back to Key Vaults** in the header |
| Sign out | Click **Sign Out** in the top-right corner |

---

## Corporate Networks (TLS inspection)

Griphook's Rust backend uses the operating system's TLS trust store (Schannel on Windows). If your company inspects HTTPS traffic with a self-signed CA, **install the corporate CA into the Windows certificate store** (machine or user level) and Griphook will trust it automatically — there is no app-specific certificate configuration.

---

## Updating

```bash
cd Griphook
git pull
npm install
npm run build
cd tauri
cargo build --release
```

Then relaunch the binary.

---

## Azure Permissions

Griphook uses your signed-in identity — it can only access Key Vaults you already have RBAC access to.

| Role | What it enables |
|------|----------------|
| **Key Vault Secrets User** | List and read secret values |
| **Key Vault Secrets Officer** | Create, update, and delete secrets |

Assign roles in the Azure Portal under your Key Vault → **Access control (IAM)**. Reader access on the subscription is needed for Key Vault discovery.

---

## Troubleshooting

**Sign-in never completes**
- Make sure you finished the login in the *browser* window — the app waits for the redirect there (up to 5 minutes).
- Check that nothing else is bound to the loopback port the app picked (it chooses a random free port automatically).
- Retry: click Sign Out, then Sign in again.

**No Key Vaults found after sign-in**
- Confirm your account has RBAC roles on the Key Vault
- Check the subscription selection screen — make sure the right subscriptions are ticked
- Try entering the vault URL manually if discovery fails

**`cargo build` fails on Windows**
- Install the MSVC toolchain: `rustup toolchain install stable` plus Visual Studio Build Tools with "Desktop development with C++"
- WebView2 runtime is required; it ships with Windows 10/11 and Edge

**The window opens blank**
- The frontend assets are embedded at compile time — if you changed anything under `src/`, run `npm run build` first, then rebuild the binary.