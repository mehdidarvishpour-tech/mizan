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

export async function createServerUserApi(payload: {
  username: string;
  fullName: string;
  password: string;
  phone?: string;
  groupId?: string;
  deviceMode?: 'desktop' | 'mobile';
  isAdmin?: boolean;
}): Promise<{ ok: boolean; user: ServerUserDto }> {
  return apiJson<{ ok: boolean; user: ServerUserDto }>('/api/auth/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface SqlTableCountDto {
  tableName: string;
  rowCount: number;
  selectQuery: string;
}

export function fetchSqlTableCountsApi(): Promise<{
  ok: boolean;
  database?: string;
  server?: string;
  tables: SqlTableCountDto[];
  error?: string;
}> {
  return apiJson('/api/setup/table-counts', { method: 'GET' });
}

export interface SqlWriteVerifyResultDto {
  ok: boolean;
  testCode?: string;
  record?: {
    id: string;
    testCode: string;
    note: string;
    createdBy: string | null;
    createdAt: string;
  };
  keptInTable?: boolean;
  database?: string;
  tableName?: string;
  selectQuery?: string;
  totalTestRows?: number;
  latencyMs?: number;
  error?: string;
}

export function verifySqlWriteApi(payload?: {
  keepRow?: boolean;
  note?: string;
}): Promise<SqlWriteVerifyResultDto> {
  return apiJson('/api/setup/verify-write', {
    method: 'POST',
    body: JSON.stringify(payload ?? { keepRow: true }),
  });
}

export function clearSqlVerifyTestRowsApi(): Promise<{
  ok: boolean;
  deleted: number;
  error?: string;
}> {
  return apiJson('/api/setup/verify-write', { method: 'DELETE' });
}

export function resetSelectedSqlDataApi(categories: string[]): Promise<{
  ok: boolean;
  categories: string[];
  deletedByTable: Record<string, number>;
  totalDeleted: number;
  error?: string;
}> {
  return apiJson('/api/setup/reset-data', {
    method: 'POST',
    body: JSON.stringify({ categories }),
  });
}

export function createNativeSqlBackupApi(customDirectory?: string): Promise<{
  ok: boolean;
  backupPath?: string;
  driveLetter?: string | null;
  isNonSystemDrive?: boolean;
  database?: string;
  message?: string;
  error?: string;
}> {
  return apiJson('/api/setup/backup-sql', {
    method: 'POST',
    body: JSON.stringify({ customDirectory: customDirectory || undefined }),
  });
}

export type DbCheckStatusDto = 'pass' | 'warn' | 'fail' | 'skipped_offline';

export type DbCheckCategoryDto =
  | 'connection'
  | 'schema'
  | 'security'
  | 'tables'
  | 'data_integrity'
  | 'storage'
  | 'read_write';

export type DbRepairActionIdDto =
  | 'run_pending_migrations'
  | 'reapply_security_triggers'
  | 'ensure_mirror_tables'
  | 'ensure_master_registry'
  | 'seed_core_defaults'
  | 'ensure_db_metadata'
  | 'backfill_accounts_and_categories'
  | 'test_write_read_cleanup';

export interface DbDiagnosticCheckItemDto {
  id: string;
  title: string;
  category: DbCheckCategoryDto;
  status: DbCheckStatusDto;
  detail: string;
  impact?: string;
  canAutoRepair: boolean;
  repairActionId?: DbRepairActionIdDto;
  repairLabel?: string;
  repairPreview?: string;
  isDestructive: false;
  manualGuidance?: string;
}

export interface DbDiagnosticsReportDto {
  ok: boolean;
  connected: boolean;
  overallStatus: DbCheckStatusDto;
  databaseName: string | null;
  serverName: string | null;
  schemaVersion: number;
  latestSchemaVersion: number;
  storageDataFilePath: string | null;
  storageDriveLetter: string | null;
  checkedAt: string;
  summary: {
    total: number;
    passed: number;
    warnings: number;
    failed: number;
    repairableCount: number;
  };
  repairableActionIds: DbRepairActionIdDto[];
  checks: DbDiagnosticCheckItemDto[];
  error?: string;
}

export interface DbRepairActionResultDto {
  actionId: DbRepairActionIdDto;
  title: string;
  ok: boolean;
  message: string;
  durationMs: number;
}

export interface DbRepairBatchResponseDto {
  ok: boolean;
  status: number;
  error?: string;
  code?: string;
  executedAt: string;
  results: DbRepairActionResultDto[];
  auditLogged: boolean;
  report: DbDiagnosticsReportDto;
}

export function fetchDbDiagnosticsReportApi(): Promise<DbDiagnosticsReportDto> {
  return apiJson<DbDiagnosticsReportDto>('/api/db-diagnostics/report', {
    method: 'GET',
  });
}

export function runApprovedDbRepairsApi(payload: {
  confirmed: boolean;
  actionIds: DbRepairActionIdDto[];
}): Promise<DbRepairBatchResponseDto> {
  return apiJson<DbRepairBatchResponseDto>('/api/db-diagnostics/repair', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ==================== Centralized Report Engine (PROMPT 04) ====================

export interface ServerReportMetaDto {
  id: string;
  title: string;
  description: string;
  domain: string;
  exclusionPolicy: 'EX-ACC' | 'EX-OP' | 'EX-RET' | 'EX-AUD';
  dateColumnKey?: string;
  columns: Array<{
    key: string;
    label: string;
    type: 'text' | 'number' | 'currency' | 'percent' | 'date' | 'status';
    filterable?: boolean;
    sortable?: boolean;
    summable?: boolean;
    suffix?: string;
    drillDownKey?: string;
  }>;
  kpis: Array<{
    id: string;
    label: string;
    agg: string;
    unit?: 'currency' | 'number' | 'percent';
  }>;
  isHeavy: boolean;
  maxDateSpanDays?: number;
  requiresSql: boolean;
}

export interface ServerReportExecutionPayload {
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  filterMatchMode?: 'all' | 'any';
  filters?: Array<{
    columnKey: string;
    operator: string;
    value?: string | number | null;
    valueTo?: string | number | null;
  }>;
  sorts?: Array<{
    columnKey: string;
    direction: 'asc' | 'desc';
  }>;
  pagination?: {
    page?: number;
    pageSize?: number;
  };
  params?: Record<string, string | number | boolean | null>;
}

export interface ServerReportExecutionResponseDto {
  ok: boolean;
  report?: ServerReportMetaDto;
  rows?: Array<Record<string, string | number | boolean | null | undefined>>;
  totals?: Record<string, string>;
  kpis?: Array<{ id: string; label: string; value: string; unit?: 'currency' | 'number' | 'percent' }>;
  pagination?: {
    page: number;
    pageSize: number;
    totalRows: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
  meta?: {
    generatedAt: string;
    durationMs: number;
    truncated: boolean;
    excludedCount: number;
    dateFrom: string | null;
    dateTo: string | null;
    extra?: Record<string, unknown>;
  };
  code?: string;
  error?: string;
}

export function fetchReportRegistryApi(): Promise<{ ok: boolean; total: number; reports: ServerReportMetaDto[] }> {
  return apiJson('/api/reports/engine/registry', { method: 'GET' });
}

export function executeServerReportApi(
  reportId: string,
  payload: ServerReportExecutionPayload = {}
): Promise<ServerReportExecutionResponseDto> {
  return apiJson(`/api/reports/engine/${encodeURIComponent(reportId)}/execute`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

