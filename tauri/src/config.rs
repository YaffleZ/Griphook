// Constants — Azure PowerShell public-client auth + Key Vault endpoints.
// AZURE_CLIENT_ID is the Azure PowerShell public client ID: zero app
// registration is the core Griphook property (see README).

/// Azure PowerShell's public client ID — zero app registration.
pub const AZURE_CLIENT_ID: &str = "1950a258-227b-4e31-a9cf-717495945fc2";
pub const MANAGEMENT_SCOPE: &str = "https://management.azure.com/user_impersonation offline_access";
pub const VAULT_SCOPE: &str = "https://vault.azure.net/user_impersonation";
pub const TOKEN_ENDPOINT: &str =
    "https://login.microsoftonline.com/common/oauth2/v2.0/token";
pub const AUTHORIZE_ENDPOINT: &str =
    "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
pub const ARM_BASE_URL: &str = "https://management.azure.com";

/// Key Vault data-plane REST version. The installed @azure/keyvault-secrets
/// SDK (4.12.0) defaults to the date-based version "2026-04-01"
/// (dist/commonjs/api/keyVaultContext.js); the app passes no explicit
/// apiVersion, so the Rust client must use the same value.
pub const KV_API_VERSION: &str = "2026-04-01";
/// ARM Microsoft.KeyVault/vaults listing version (matches
/// @azure/arm-keyvault KeyVaultManagementClient default "2024-11-01").
pub const ARM_VAULTS_API_VERSION: &str = "2024-11-01";
/// ARM subscriptions listing version. GET /subscriptions uses "2016-06-01"
/// in @azure/arm-subscriptions (the 2021-10-01 mapper belongs to other
/// operations such as locations/tenants.
pub const ARM_SUBSCRIPTIONS_API_VERSION: &str = "2016-06-01";

/// Refresh 5 minutes before expiry.
pub const REFRESH_MARGIN_MS: i64 = 5 * 60 * 1000;

/// Sign-in loopback timeout (5 minutes).
pub const SIGNIN_TIMEOUT_SECS: u64 = 300;

/// Max secrets per batch request (Azure Key Vault service limit).
pub const BATCH_LIMIT: usize = 50;