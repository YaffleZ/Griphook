// Shared contracts between the Rust backend and the React renderer.
// The renderer only ever sees these types — never raw tokens.

export interface UserInfo {
  name: string;
  upn: string;
  objectId: string;
  tenantId: string;
}

export interface Subscription {
  id: string;
  name: string;
  tenantId: string;
  state: string;
}

export interface KeyVaultInfo {
  id: string;
  name: string;
  resourceGroup: string;
  subscription: string;
  location: string;
  url: string;
}

export interface SecretListItem {
  id: string;
  name: string;
  contentType?: string;
  enabled: boolean;
  createdOn?: string;
  updatedOn?: string;
  expiresOn?: string;
  tags?: Record<string, string>;
  version?: string;
}

export interface AuthSession {
  user: UserInfo;
  subscriptions: Subscription[];
  signedInAt: string;
}

export interface IdentityInfo {
  name?: string;
  upn?: string;
  objectId?: string;
  tenantId?: string;
  scope?: string;
  expiresAt?: string;
  clientId?: string;
}

export interface BatchResultItem {
  name: string;
  ok: boolean;
  value?: string;
  error?: string;
}

export interface PermissionSolution {
  title: string;
  description: string;
  action: string;
  azurePortalUrl?: string;
}

export interface PermissionGuidance {
  issue: string;
  description: string;
  keyVaultName: string;
  userInfo?: { name: string; upn: string; objectId: string };
  causes?: string[];
  solutions?: PermissionSolution[];
}

export interface PermissionCheckResult {
  keyVault: string;
  hasAccess: boolean;
  errorCode?: string;
  errorMessage?: string;
  guidance?: PermissionGuidance;
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string; statusCode?: number } };

// The API surface exposed on window.griphook via preload (contextBridge).
export interface GriphookAPI {
  getSession(): Promise<ApiResult<AuthSession | null>>;
  signIn(): Promise<ApiResult<AuthSession>>;
  signOut(): Promise<ApiResult<null>>;
  getIdentity(): Promise<ApiResult<IdentityInfo>>;
  loadKeyVaults(subscriptionIds: string[]): Promise<ApiResult<KeyVaultInfo[]>>;
  checkPermissions(vaultUrl: string): Promise<ApiResult<PermissionCheckResult>>;
  listSecrets(vaultUrl: string): Promise<ApiResult<SecretListItem[]>>;
  getSecret(vaultUrl: string, name: string): Promise<ApiResult<{ value: string }>>;
  batchGetSecrets(vaultUrl: string, names: string[]): Promise<ApiResult<BatchResultItem[]>>;
  createSecret(
    vaultUrl: string,
    name: string,
    value: string,
    contentType?: string,
    tags?: Record<string, string>,
  ): Promise<ApiResult<SecretListItem>>;
  updateSecret(
    vaultUrl: string,
    name: string,
    value: string,
    contentType?: string,
  ): Promise<ApiResult<SecretListItem>>;
  deleteSecret(vaultUrl: string, name: string): Promise<ApiResult<null>>;
  openExternal(url: string): Promise<void>;
}
