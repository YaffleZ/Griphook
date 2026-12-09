# How to Use Griphook

Griphook is a desktop application for managing Azure Key Vault secrets. It runs as a native window on Windows, macOS, and Linux — sign in with your own Azure account, and it can only touch Key Vaults you already have access to.

## Prerequisites

**To run a pre-built binary:** nothing beyond the OS (WebView2 is pre-installed on Windows 10/11).

**To build from source:**
- Node.js 20+
- Rust toolchain (`cargo` / `rustc`) — install once per machine, see [Installing Rust (cargo)](#installing-rust-cargo) below
- An Azure account with access to at least one Key Vault

---

## Installing Rust (cargo)

`cargo` ships with the Rust toolchain, installed through [rustup](https://rustup.rs). Do this once per machine, before the build steps below.

### macOS

1. Install the Xcode Command Line Tools (provides the linker and macOS SDK):

   ```bash
   xcode-select --install
   ```

   Skip this if it reports the tools are already installed. Full Xcode is only needed when targeting iOS — Griphook is desktop-only.

2. Run the rustup installer and accept the default options (press Enter at each prompt):

   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```

   Tauri's docs note this script is audited and does what it says — but it is always wise to review it at https://sh.rustup.rs/ before piping it to a shell.

   On Apple Silicon the default host (`aarch64-apple-darwin`) is correct — no extra steps needed.

3. Make `cargo` available in your current shell (or simply open a new terminal window):

   ```bash
   source "$HOME/.cargo/env"
   ```

4. Verify:

   ```bash
   cargo --version
   rustc --version
   ```

**Homebrew alternative:** if you have Homebrew, `brew install rust` installs `cargo` and `rustc` directly — no rustup needed. The Xcode Command Line Tools from step 1 are still required for linking. Note this installs a single toolchain without rustup's version management; rustup (the official installer above) remains the recommended route if you ever need to switch toolchains.

### Windows

1. Install the MSVC build tools — the Rust MSVC toolchain needs the C++ compiler and Windows SDK:
   - Download [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/), run the installer, tick **Desktop development with C++**, and install.
   - If `rustup-init` already ran and complained about a missing linker, install this first and retry the build.

2. Install rustup (this installs `cargo`, `rustc`, and the stable toolchain):
   - Download and run [rustup-init.exe](https://rustup.rs), and accept the default options (option 1); or
   - From PowerShell (the command Tauri's docs give):

     ```powershell
     winget install --id Rustlang.Rustup
     ```

3. Open a **new** terminal window so the updated PATH is picked up, then verify:

   ```powershell
   cargo --version
   rustc --version
   ```

   `rustc -Vv` should report `host: x86_64-pc-windows-msvc` (or `aarch64-pc-windows-msvc` on ARM). Tauri requires the MSVC toolchain to be the default host triple — if you already had Rust installed under another host (e.g. `gnu`), switch it with:

   ```powershell
   rustup default stable-msvc
   ```

   and restart the terminal (sometimes the whole system) for the change to take effect.

For the full list of platform dependencies (WebView2, Linux packages, mobile targets), see [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/).

---

## Step 1 — Build

Common to all platforms:

```bash
git clone https://github.com/YaffleZ/Griphook.git
cd Griphook
npm install
npm run build          # Next.js static export → dist/
```

**macOS** — build the packaged app and installer (the default route):

```bash
cargo install tauri-cli   # once per machine; the Tauri bundler CLI
cd tauri
cargo tauri build         # → tauri/target/release/bundle/macos/Griphook.app
                          #   tauri/target/release/bundle/dmg/Griphook_<version>_<arch>.dmg
```

**Windows / Linux** — plain cargo build:

```bash
cd tauri
cargo build --release     # binary lands in tauri/target/release/ (relative to repo root)
```

## Step 2 — Launch

**macOS** — install and launch like any other Mac app:

1. Double-click `tauri/target/release/bundle/dmg/Griphook_<version>_<arch>.dmg` (e.g. `Griphook_0.1.0_aarch64.dmg`)
2. Drag **Griphook** to **Applications**
3. Launch Griphook from Launchpad or Applications

The `.app` is also available without the installer wrapper: `tauri/target/release/bundle/macos/Griphook.app`. Unsigned local builds run without Gatekeeper prompts; if you hand the `.dmg` to someone else, they may need to right-click → **Open** on first launch.

**Windows / Linux** — run the binary (paths relative to the repo root):

```bash
tauri/target/release/griphook        # Linux
tauri\target\release\griphook.exe    # Windows (PowerShell or cmd)
```

The Griphook window opens.

> **macOS alternative (no Tauri CLI):** `cargo build --release` also works — run `tauri/target/release/griphook` from a terminal. The process is then tied to that terminal window; closing it quits Griphook.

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
cargo tauri build        # macOS — rebuild the .app/.dmg
# or
cargo build --release    # Windows / Linux — rebuild the binary
```

Then relaunch Griphook (on macOS, drag the new `.app` over the old one, or reinstall the new `.dmg`).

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

**`cargo: command not found`**
- rustup isn't installed yet, or the terminal wasn't restarted after installing. See [Installing Rust (cargo)](#installing-rust-cargo). On macOS, run `source "$HOME/.cargo/env"` first.

**`cargo build` fails on Windows**
- The MSVC toolchain is missing: install Visual Studio Build Tools with the "Desktop development with C++" workload, then run `rustup toolchain install stable` (see [Installing Rust (cargo)](#installing-rust-cargo)).
- WebView2 runtime is required; it ships with Windows 10/11 and Edge

**The window opens blank**
- The frontend assets are embedded at compile time — if you changed anything under `src/`, run `npm run build` first, then rebuild the binary.