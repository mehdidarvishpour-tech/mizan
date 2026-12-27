/**
 * Client-side API helper for Mizan SQL Server backend.
 * Holds the Bearer session token strictly in JS memory (never localStorage or IndexedDB).
 */

export interface SqlPublicConfigDto {
  server: string;
  host: string;
  instanceName?: string;
  port: number;
  database: string;
  username: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  encryptionMode: 'dpapi-localmachine' | 'dpapi-currentuser' | 'aes-256-gcm-dev';
  hasSavedPassword?: boolean;
  configPath: string;
  updatedAt: string;
}

export interface MigrationRecordDto {
  version: number;
  name: string;
  checksum: string;
  appliedAt: string;
}

export interface SqlSetupStatusDto {
  ok: boolean;
  configured: boolean;
  connected: boolean;
  config: SqlPublicConfigDto | null;
  schemaVersion: number;
  latestSchemaVersion: number;
  migrations: MigrationRecordDto[];
  hasAdmin: boolean;
  lastError?: string;
}

export interface ServerUserDto {
  id: string;
  username: string;
  fullName: string;
  email?: string;
  phone?: string;
  groupId: string;
  groupName: string;
  defaultBranchId?: string;
  deviceMode: 'desktop' | 'mobile';
  permissionMode: 'group' | 'custom';
  isAdmin: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  rowVersionHex: string;
  permissions: Record<string, boolean>;
}

export interface AuthStatusDto {
  ok: boolean;
  sqlReady: boolean;
  hasAdmin: boolean;
  authenticated: boolean;
  user: ServerUserDto | null;
}

export interface SqlSetupPayload {
  server: string;
  instanceName?: string;
  port?: number;
  database: string;
  username: string;
  password: string;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
  savePassword?: boolean;
  useSavedPassword?: boolean;
  companyCode?: string;
  fiscalYear?: number;
  isSandbox?: boolean;
  displayTitle?: string;
  dataDirectory?: string;
}

let memoryAccessToken: string | null = null;

export function setMemoryAuthToken(token: string | null): void {
  memoryAccessToken = token && token.trim() ? token.trim() : null;
}

export function getMemoryAuthToken(): string | null {
  return memoryAccessToken;
}

export function getAuthHeaders(extra?: HeadersInit): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (memoryAccessToken) {
    headers['Authorization'] = `Bearer ${memoryAccessToken}`;
  }
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((v, k) => {
        headers[k] = v;
      });
    } else if (Array.isArray(extra)) {
      for (const [k, v] of extra) headers[k] = v;
    } else {
      Object.assign(headers, extra);
    }
  }
  return headers;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: getAuthHeaders(init?.headers),
  });
  const data = (await resp.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `خطای سرور (${resp.status})`);
  }
  return data;
}

export function fetchSqlSetupStatus(): Promise<SqlSetupStatusDto> {
  return apiJson<SqlSetupStatusDto>('/api/setup/status', { method: 'GET' });
}

export interface DiscoveredSqlDatabaseDto {
  name: string;
  state: string;
  isMizanDb: boolean;
  kind?: 'standard_fiscal' | 'master' | 'legacy_mizan' | 'other';
  companyCode?: string | null;
  fiscalYear?: number | null;
  isSandbox?: boolean;
  followsStandard?: boolean;
  schemaVersion?: number | null;
  displayTitle?: string | null;
}

export interface DiscoveredSqlServerInstanceDto {
  serverAddress: string;
  host: string;
  serverName: string;
  instanceName?: string;
  port?: number;
  version?: string;
  isClustered?: boolean;
  source: 'udp_browser' | 'tcp_probe';
}

export function discoverSqlServersApi(): Promise<{
  ok: boolean;
  isCloudRuntime: boolean;
  servers: DiscoveredSqlServerInstanceDto[];
  note: string;
}> {
  return apiJson('/api/setup/discover-servers', {
    method: 'POST',
  });
}

export function discoverSqlDatabasesApi(payload: SqlSetupPayload): Promise<{
  ok: boolean;
  serverVersion?: string;
  edition?: string;
  canCreateDatabase?: boolean;
  databases?: DiscoveredSqlDatabaseDto[];
  detectedMizanDatabase?: string | null;
  error?: string;
}> {
  return apiJson('/api/setup/discover-databases', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function testSqlConnectionApi(payload: SqlSetupPayload): Promise<{
  ok: boolean;
  serverVersion?: string;
  edition?: string;
  databaseExists?: boolean;
  canCreateDatabase?: boolean;
  databases?: DiscoveredSqlDatabaseDto[];
  detectedMizanDatabase?: string | null;
  latencyMs?: number;
  error?: string;
}> {
  return apiJson('/api/setup/test-connection', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface DatabaseStorageInfoDto {
  storageDirectory: string | null;
  dataFilePath: string | null;
  logFilePath: string | null;
  driveLetter: string | null;
  isNonSystemDrive: boolean;
  message: string;
}

export function createSqlDatabaseApi(payload: SqlSetupPayload): Promise<{
  ok: boolean;
  createdDatabase: boolean;
  appliedMigrations: MigrationRecordDto[];
  storageInfo?: DatabaseStorageInfoDto;
  status: SqlSetupStatusDto;
  error?: string;
}> {
  return apiJson('/api/setup/create-database', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function initializeSqlDatabaseApi(payload: SqlSetupPayload): Promise<{
  ok: boolean;
  createdDatabase: boolean;
  appliedMigrations: MigrationRecordDto[];
  storageInfo?: DatabaseStorageInfoDto;
  status: SqlSetupStatusDto;
  error?: string;
}> {
  return apiJson('/api/setup/initialize', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function clearSavedSqlPasswordApi(): Promise<{
  ok: boolean;
  status: SqlSetupStatusDto;
}> {
  return apiJson('/api/setup/clear-saved-password', {
    method: 'POST',
  });
}

export function fetchServerAuthStatus(): Promise<AuthStatusDto> {
  return apiJson<AuthStatusDto>('/api/auth/status', { method: 'GET' });
}

export async function bootstrapFirstAdminApi(payload: {
  username: string;
  fullName: string;
  password: string;
}): Promise<{ ok: boolean; user: ServerUserDto; token: string; expiresAt: string }> {
  const res = await apiJson<{ ok: boolean; user: ServerUserDto; token: string; expiresAt: string }>(
    '/api/auth/bootstrap-admin',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  setMemoryAuthToken(res.token);
  return res;
}

export async function loginServerApi(payload: {
  username: string;
  password: string;
  stationClientId?: string;
}): Promise<{ ok: boolean; user: ServerUserDto; token: string; expiresAt: string }> {
  const res = await apiJson<{ ok: boolean; user: ServerUserDto; token: string; expiresAt: string }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  setMemoryAuthToken(res.token);
  return res;
}

export async function logoutServerApi(): Promise<void> {
  try {
    await apiJson('/api/auth/logout', { method: 'POST' });
  } finally {
    setMemoryAuthToken(null);
  }
}
