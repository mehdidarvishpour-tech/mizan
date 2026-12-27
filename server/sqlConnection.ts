import sql from 'mssql';
import {
  type NormalizedSqlServerConfig,
  type PublicSqlServerConfig,
  type SqlServerConfigInput,
  loadDecryptedSqlServerConfig,
  loadPublicSqlServerConfig,
  saveSqlServerConfig,
  validateSqlServerConfigInput,
} from './sqlConfigStore.ts';
import {
  type AppliedMigrationRecord,
  getLatestSchemaVersion,
  runSqlMigrations,
} from './sqlMigrations.ts';
import { AuthService, MssqlAuthRepository } from './authService.ts';
import {
  ClientRegistryService,
  MssqlClientRegistryRepository,
} from './clientRegistryService.ts';
import { MssqlSyncDataStore, SyncQueueProcessor } from './syncQueueProcessor.ts';
import {
  DocumentCommitService,
  MssqlDocumentCommitStore,
} from './documentCommitService.ts';
import {
  DocumentReversalService,
  MssqlDocumentReversalStore,
} from './documentReversalService.ts';
import {
  GovernanceService,
  MssqlGovernanceStore,
} from './governanceService.ts';
import { runMasterMigrations } from './masterRegistry.ts';
import {
  CompanyProvisioningService,
  MssqlCompanyRegistryStore,
  MssqlDatabaseProvisioner,
} from './companyProvisioningService.ts';
import {
  ExactFinancialReportsService,
  MssqlExactReportDataSource,
} from './exactFinancialReportsService.ts';
import { MoadianService, MssqlMoadianStore } from './moadianService.ts';
import { BackupDrillService, MssqlBackupDrillExecutor } from './backupDrillService.ts';

export interface DiscoveredSqlDatabase {
  name: string;
  state: string;
  isMizanDb: boolean;
}

export interface SqlDatabaseDiscoveryResult {
  ok: boolean;
  serverVersion?: string;
  edition?: string;
  canCreateDatabase?: boolean;
  databases?: DiscoveredSqlDatabase[];
  detectedMizanDatabase?: string | null;
  error?: string;
  code?: string;
}

export interface SqlConnectionTestResult {
  ok: boolean;
  serverVersion?: string;
  edition?: string;
  databaseExists?: boolean;
  canCreateDatabase?: boolean;
  databases?: DiscoveredSqlDatabase[];
  detectedMizanDatabase?: string | null;
  error?: string;
  code?: string;
}

export interface SqlServerStatusDto {
  configured: boolean;
  connected: boolean;
  config: PublicSqlServerConfig | null;
  schemaVersion: number;
  latestSchemaVersion: number;
  migrations: AppliedMigrationRecord[];
  hasAdmin: boolean;
  lastError?: string;
}

let activePool: sql.ConnectionPool | null = null;
let activeConfig: NormalizedSqlServerConfig | null = null;
let activeAuthService: AuthService | null = null;
let activeClientRegistry: ClientRegistryService | null = null;
let activeSyncProcessor: SyncQueueProcessor | null = null;
let activeDocumentCommitService: DocumentCommitService | null = null;
let activeDocumentReversalService: DocumentReversalService | null = null;
let activeGovernanceService: GovernanceService | null = null;
let activeCompanyProvisioningService: CompanyProvisioningService | null = null;
let activeExactReportsService: ExactFinancialReportsService | null = null;
let activeMoadianService: MoadianService | null = null;
let activeBackupDrillService: BackupDrillService | null = null;
let lastSchemaVersion = 0;
let lastMigrations: AppliedMigrationRecord[] = [];
let lastError: string | undefined;

function buildMssqlConfig(cfg: NormalizedSqlServerConfig, databaseOverride?: string): sql.config {
  return {
    server: cfg.host,
    user: cfg.username,
    password: cfg.password,
    database: databaseOverride ?? cfg.database,
    port: cfg.instanceName ? undefined : cfg.port,
    connectionTimeout: 10_000,
    requestTimeout: 25_000,
    pool: {
      max: 12,
      min: 1,
      idleTimeoutMillis: 30_000,
    },
    options: {
      encrypt: cfg.encrypt,
      trustServerCertificate: cfg.trustServerCertificate,
      instanceName: cfg.instanceName,
      enableArithAbort: true,
    },
  };
}

function sanitizeSqlErrorMessage(err: unknown, password?: string): { code: string; message: string } {
  const anyErr = err as {
    code?: string;
    number?: number;
    originalError?: { code?: string; number?: number; message?: string };
    message?: string;
  };
  const code = String(
    anyErr?.code || anyErr?.originalError?.code || anyErr?.number || anyErr?.originalError?.number || 'SQL_ERROR'
  );
  let msg = String(anyErr?.originalError?.message || anyErr?.message || err || 'خطای ناشناخته SQL Server');
  if (password && password.length >= 2) {
    msg = msg.split(password).join('***');
  }
  msg = msg.replace(/[\r\n]+/g, ' ').trim().slice(0, 320);

  const lower = `${code} ${msg}`.toLowerCase();
  if (lower.includes('elogin') || lower.includes('18456') || lower.includes('login failed')) {
    return {
      code,
      message: 'نام کاربری یا رمز عبور SQL Server نادرست است یا دسترسی ورود این کاربر فعال نیست.',
    };
  }
  if (lower.includes('econnrefused')) {
    return {
      code,
      message:
        'اتصال به SQL Server رد شد. بررسی کنید سرویس SQL Server فعال باشد و پروتکل TCP/IP روی پورت تنظیم‌شده باز باشد.',
    };
  }
  if (lower.includes('einstlookup')) {
    return {
      code,
      message:
        'Instance نام‌دار پیدا نشد. سرویس SQL Server Browser را فعال کنید یا پورت TCP را مستقیم وارد نمایید.',
    };
  }
  if (lower.includes('etimedout') || lower.includes('esocket') || lower.includes('timeout')) {
    return {
      code,
      message: 'مهلت اتصال به SQL Server به پایان رسید. آدرس سرور و فایروال شبکه را بررسی کنید.',
    };
  }
  if (lower.includes('262') || lower.includes('create database permission')) {
    return {
      code,
      message: 'این کاربر SQL مجوز CREATE DATABASE ندارد. یا دیتابیس را از قبل بسازید و مجوز db_owner بدهید.',
    };
  }
  return { code, message: msg };
}

const SYSTEM_DATABASES = new Set(['master', 'model', 'msdb', 'tempdb']);

export function filterUserDatabaseRows(
  rows: Array<{ name?: string; state_desc?: string }>
): Array<{ name: string; state: string }> {
  const seen = new Set<string>();
  const out: Array<{ name: string; state: string }> = [];
  for (const r of rows) {
    const name = String(r.name ?? '').trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    if (SYSTEM_DATABASES.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    out.push({ name, state: String(r.state_desc ?? 'ONLINE').trim() || 'ONLINE' });
  }
  return out;
}

async function probeDatabasesOnPool(
  pool: sql.ConnectionPool,
  fallbackDbName?: string
): Promise<{ databases: DiscoveredSqlDatabase[]; detectedMizanDatabase: string | null }> {
  let rawRows: Array<{ name?: string; state_desc?: string }> = [];
  try {
    const listRes = await pool.request().query(`
      SELECT name, state_desc
      FROM sys.databases
      WHERE database_id > 4 AND state = 0
      ORDER BY name ASC;
    `);
    rawRows = (listRes.recordset || []) as Array<{ name?: string; state_desc?: string }>;
  } catch {
    if (fallbackDbName && !SYSTEM_DATABASES.has(fallbackDbName.toLowerCase())) {
      rawRows = [{ name: fallbackDbName, state_desc: 'ONLINE' }];
    }
  }

  const userDbs = filterUserDatabaseRows(rawRows);
  const databases: DiscoveredSqlDatabase[] = [];
  let detectedMizanDatabase: string | null = null;

  for (let i = 0; i < userDbs.length; i += 1) {
    const item = userDbs[i]!;
    let isMizanDb = false;
    // Probe up to first 25 databases safely using QUOTENAME to identify existing Mizan schema
    if (i < 25) {
      try {
        const probeReq = pool.request();
        probeReq.input('dbName', sql.NVarChar(128), item.name);
        const probeRes = await probeReq.query(`
          SELECT
            CASE
              WHEN OBJECT_ID(QUOTENAME(@dbName) + N'.dbo.schema_migrations', N'U') IS NOT NULL
                OR OBJECT_ID(QUOTENAME(@dbName) + N'.dbo.mizan_kv_store', N'U') IS NOT NULL
                OR OBJECT_ID(QUOTENAME(@dbName) + N'.dbo.users', N'U') IS NOT NULL
              THEN 1 ELSE 0
            END AS is_mizan;
        `);
        isMizanDb = Number(probeRes.recordset[0]?.is_mizan ?? 0) === 1;
      } catch {
        // User may not have read permission on other databases on this server
        isMizanDb = false;
      }
    }
    if (isMizanDb && !detectedMizanDatabase) {
      detectedMizanDatabase = item.name;
    }
    databases.push({ name: item.name, state: item.state, isMizanDb });
  }

  return { databases, detectedMizanDatabase };
}

function normalizeServerKey(rawServer?: string, instanceName?: string): string {
  const s = String(rawServer ?? '').trim().toLowerCase();
  const inst = String(instanceName ?? '').trim().toLowerCase();
  if (!s) return '';
  if (inst && !s.includes('\\') && !s.includes(',')) {
    return `${s}\\${inst}`;
  }
  return s;
}

export async function resolveEffectiveSqlInput(
  rawInput: Partial<SqlServerConfigInput>,
  savedOverride?: NormalizedSqlServerConfig | null
): Promise<Partial<SqlServerConfigInput>> {
  const providedPassword = typeof rawInput.password === 'string' ? rawInput.password : '';
  if (providedPassword.length > 0 || rawInput.useSavedPassword === false) {
    return rawInput;
  }

  const saved =
    savedOverride !== undefined
      ? savedOverride
      : await loadDecryptedSqlServerConfig().catch(() => null);
  if (!saved || !saved.password) {
    return rawInput;
  }

  const incomingServer = normalizeServerKey(rawInput.server, rawInput.instanceName);
  const savedServer = normalizeServerKey(saved.server, saved.instanceName);
  const incomingUser = String(rawInput.username ?? '').trim().toLowerCase();
  const savedUser = saved.username.trim().toLowerCase();

  // Security boundary: only reuse stored password when BOTH server and username match
  if (incomingServer && incomingServer === savedServer && incomingUser && incomingUser === savedUser) {
    return {
      ...rawInput,
      password: saved.password,
    };
  }
  return rawInput;
}

export async function discoverSqlServerDatabases(
  rawInput: Partial<SqlServerConfigInput>
): Promise<SqlDatabaseDiscoveryResult> {
  const effectiveInput = await resolveEffectiveSqlInput(rawInput);
  const validated = validateSqlServerConfigInput(effectiveInput, { allowSa: true });
  if (!validated.ok) {
    return { ok: false, code: validated.code, error: validated.error };
  }
  const cfg = validated.config;

  let probePool: sql.ConnectionPool | null = null;
  try {
    try {
      probePool = await new sql.ConnectionPool(buildMssqlConfig(cfg, 'master')).connect();
    } catch {
      probePool = await new sql.ConnectionPool(buildMssqlConfig(cfg, cfg.database)).connect();
    }

    const verRes = await probePool.request().query(`
      SELECT
        CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(64)) AS product_version,
        CAST(SERVERPROPERTY('Edition') AS NVARCHAR(128)) AS edition;
    `);
    const row = verRes.recordset[0] as { product_version?: string; edition?: string } | undefined;

    let canCreateDatabase = false;
    try {
      const permRes = await probePool.request().query(`
        SELECT HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE ANY DATABASE') AS can_create;
      `);
      canCreateDatabase = Number(permRes.recordset[0]?.can_create ?? 0) === 1;
    } catch {
      canCreateDatabase = false;
    }

    const { databases, detectedMizanDatabase } = await probeDatabasesOnPool(
      probePool,
      cfg.database
    );

    return {
      ok: true,
      serverVersion: row?.product_version || 'SQL Server',
      edition: row?.edition || '',
      canCreateDatabase,
      databases,
      detectedMizanDatabase,
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, cfg.password);
    return { ok: false, code: safe.code, error: safe.message };
  } finally {
    await probePool?.close().catch(() => {});
  }
}

export async function testSqlServerConnection(
  rawInput: Partial<SqlServerConfigInput>
): Promise<SqlConnectionTestResult> {
  const effectiveInput = await resolveEffectiveSqlInput(rawInput);
  const validated = validateSqlServerConfigInput(effectiveInput, { allowSa: true });
  if (!validated.ok) {
    return { ok: false, code: validated.code, error: validated.error };
  }
  const cfg = validated.config;

  let testPool: sql.ConnectionPool | null = null;
  try {
    // First try connecting directly to target database; fall back to master if it doesn't exist yet
    try {
      testPool = await new sql.ConnectionPool(buildMssqlConfig(cfg, cfg.database)).connect();
    } catch {
      testPool = await new sql.ConnectionPool(buildMssqlConfig(cfg, 'master')).connect();
    }

    const verRes = await testPool.request().query(`
      SELECT
        CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(64)) AS product_version,
        CAST(SERVERPROPERTY('Edition') AS NVARCHAR(128)) AS edition;
    `);
    const row = verRes.recordset[0] as { product_version?: string; edition?: string } | undefined;

    const dbReq = testPool.request();
    dbReq.input('dbName', sql.NVarChar(128), cfg.database);
    const dbRes = await dbReq.query('SELECT database_id FROM sys.databases WHERE name = @dbName;');
    const databaseExists = dbRes.recordset.length > 0;

    let canCreateDatabase = false;
    try {
      const permRes = await testPool.request().query(`
        SELECT HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE ANY DATABASE') AS can_create;
      `);
      canCreateDatabase = Number(permRes.recordset[0]?.can_create ?? 0) === 1;
    } catch {
      canCreateDatabase = false;
    }

    const { databases, detectedMizanDatabase } = await probeDatabasesOnPool(
      testPool,
      databaseExists ? cfg.database : undefined
    );

    return {
      ok: true,
      serverVersion: row?.product_version || 'SQL Server',
      edition: row?.edition || '',
      databaseExists,
      canCreateDatabase,
      databases,
      detectedMizanDatabase,
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, cfg.password);
    return { ok: false, code: safe.code, error: safe.message };
  } finally {
    await testPool?.close().catch(() => {});
  }
}

export async function initializeSqlServerAndMigrate(
  rawInput: Partial<SqlServerConfigInput>
): Promise<
  | {
      ok: true;
      status: SqlServerStatusDto;
      createdDatabase: boolean;
      appliedMigrations: AppliedMigrationRecord[];
    }
  | { ok: false; code: string; error: string }
> {
  const effectiveInput = await resolveEffectiveSqlInput(rawInput);
  const validated = validateSqlServerConfigInput(effectiveInput, { allowSa: true });
  if (!validated.ok) {
    return { ok: false, code: validated.code, error: validated.error };
  }
  const cfg = validated.config;
  const shouldSavePassword = rawInput.savePassword !== false;

  let createdDatabase = false;
  let adminPool: sql.ConnectionPool | null = null;
  try {
    // Check/create target database via master when possible
    try {
      adminPool = await new sql.ConnectionPool(buildMssqlConfig(cfg, 'master')).connect();
      const checkReq = adminPool.request();
      checkReq.input('dbName', sql.NVarChar(128), cfg.database);
      const existsRes = await checkReq.query('SELECT name FROM sys.databases WHERE name = @dbName;');
      if (existsRes.recordset.length === 0) {
        // cfg.database strictly validated by /^[A-Za-z_][A-Za-z0-9_]{0,62}$/
        await adminPool.request().query(`CREATE DATABASE [${cfg.database}];`);
        createdDatabase = true;
      }
    } catch (err) {
      // If user only has access to an existing database (no master access), proceed to target db directly
      const checkTarget = await new sql.ConnectionPool(buildMssqlConfig(cfg, cfg.database))
        .connect()
        .catch(() => null);
      if (!checkTarget) {
        throw err;
      }
      await checkTarget.close().catch(() => {});
    } finally {
      await adminPool?.close().catch(() => {});
    }

    // Connect target database pool and run versioned relational migrations
    const nextPool = await new sql.ConnectionPool(buildMssqlConfig(cfg, cfg.database)).connect();
    const migResult = await runSqlMigrations(nextPool, sql);

    // Save encrypted configuration ONLY after connection + migration succeed
    await saveSqlServerConfig(cfg, { omitPassword: !shouldSavePassword });

    // Swap active pool cleanly
    const prevPool = activePool;
    activePool = nextPool;
    activeConfig = cfg;
    activeAuthService = new AuthService(new MssqlAuthRepository(nextPool, sql));
    activeClientRegistry = new ClientRegistryService(
      new MssqlClientRegistryRepository(nextPool, sql)
    );
    activeSyncProcessor = new SyncQueueProcessor(new MssqlSyncDataStore(nextPool, sql));
    activeDocumentCommitService = new DocumentCommitService(
      new MssqlDocumentCommitStore(nextPool, sql)
    );
    activeDocumentReversalService = new DocumentReversalService(
      new MssqlDocumentReversalStore(nextPool, sql)
    );
    activeGovernanceService = new GovernanceService(
      new MssqlGovernanceStore(nextPool, sql)
    );
    await runMasterMigrations(nextPool, sql).catch(() => undefined);
    activeCompanyProvisioningService = new CompanyProvisioningService({
      store: new MssqlCompanyRegistryStore(nextPool, sql),
      provisioner: new MssqlDatabaseProvisioner(sql),
    });
    activeExactReportsService = new ExactFinancialReportsService(
      new MssqlExactReportDataSource(nextPool, sql)
    );
    activeMoadianService = new MoadianService({
      store: new MssqlMoadianStore(nextPool, sql),
    });
    activeBackupDrillService = new BackupDrillService(
      new MssqlBackupDrillExecutor(nextPool, sql)
    );
    lastSchemaVersion = migResult.currentVersion;
    lastMigrations = migResult.allApplied;
    lastError = undefined;
    if (prevPool) {
      await prevPool.close().catch(() => {});
    }

    return {
      ok: true,
      createdDatabase,
      appliedMigrations: migResult.appliedNow,
      status: await getSqlServerStatus(),
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, cfg.password);
    lastError = safe.message;
    return { ok: false, code: safe.code, error: safe.message };
  }
}

export async function bootSqlServerFromSavedConfig(): Promise<void> {
  const saved = await loadDecryptedSqlServerConfig().catch((err) => {
    lastError = sanitizeSqlErrorMessage(err).message;
    return null;
  });
  if (!saved) return;

  try {
    const pool = await new sql.ConnectionPool(buildMssqlConfig(saved, saved.database)).connect();
    const migResult = await runSqlMigrations(pool, sql);
    activePool = pool;
    activeConfig = saved;
    activeAuthService = new AuthService(new MssqlAuthRepository(pool, sql));
    activeClientRegistry = new ClientRegistryService(
      new MssqlClientRegistryRepository(pool, sql)
    );
    activeSyncProcessor = new SyncQueueProcessor(new MssqlSyncDataStore(pool, sql));
    activeDocumentCommitService = new DocumentCommitService(
      new MssqlDocumentCommitStore(pool, sql)
    );
    activeDocumentReversalService = new DocumentReversalService(
      new MssqlDocumentReversalStore(pool, sql)
    );
    activeGovernanceService = new GovernanceService(
      new MssqlGovernanceStore(pool, sql)
    );
    await runMasterMigrations(pool, sql).catch(() => undefined);
    activeCompanyProvisioningService = new CompanyProvisioningService({
      store: new MssqlCompanyRegistryStore(pool, sql),
      provisioner: new MssqlDatabaseProvisioner(sql),
    });
    activeExactReportsService = new ExactFinancialReportsService(
      new MssqlExactReportDataSource(pool, sql)
    );
    activeMoadianService = new MoadianService({
      store: new MssqlMoadianStore(pool, sql),
    });
    activeBackupDrillService = new BackupDrillService(
      new MssqlBackupDrillExecutor(pool, sql)
    );
    lastSchemaVersion = migResult.currentVersion;
    lastMigrations = migResult.allApplied;
    lastError = undefined;
  } catch (err) {
    lastError = sanitizeSqlErrorMessage(err, saved.password).message;
  }
}

export function getActiveSqlPool(): sql.ConnectionPool | null {
  return activePool;
}

export function getActiveSqlConfig(): NormalizedSqlServerConfig | null {
  return activeConfig;
}

export function getActiveAuthService(): AuthService | null {
  return activeAuthService;
}

export function getActiveClientRegistry(): ClientRegistryService | null {
  return activeClientRegistry;
}

export function getActiveSyncProcessor(): SyncQueueProcessor | null {
  return activeSyncProcessor;
}

export function getActiveDocumentCommitService(): DocumentCommitService | null {
  return activeDocumentCommitService;
}

export function getActiveDocumentReversalService(): DocumentReversalService | null {
  return activeDocumentReversalService;
}

export function getActiveGovernanceService(): GovernanceService | null {
  return activeGovernanceService;
}

export function getActiveCompanyProvisioningService(): CompanyProvisioningService | null {
  return activeCompanyProvisioningService;
}

export function getActiveExactReportsService(): ExactFinancialReportsService | null {
  return activeExactReportsService;
}

export function getActiveMoadianService(): MoadianService | null {
  return activeMoadianService;
}

export function getActiveBackupDrillService(): BackupDrillService | null {
  return activeBackupDrillService;
}

export async function getSqlServerStatus(): Promise<SqlServerStatusDto> {
  const publicCfg = loadPublicSqlServerConfig();
  let hasAdmin = false;
  if (activeAuthService && activePool?.connected) {
    try {
      hasAdmin = await activeAuthService.hasAdminUser();
    } catch {
      hasAdmin = false;
    }
  }
  return {
    configured: Boolean(publicCfg),
    connected: Boolean(activePool && activePool.connected),
    config: publicCfg,
    schemaVersion: lastSchemaVersion,
    latestSchemaVersion: getLatestSchemaVersion(),
    migrations: lastMigrations,
    hasAdmin,
    lastError,
  };
}

export async function closeActiveSqlPool(): Promise<void> {
  const p = activePool;
  activePool = null;
  activeConfig = null;
  activeAuthService = null;
  activeClientRegistry = null;
  activeSyncProcessor = null;
  activeDocumentCommitService = null;
  activeDocumentReversalService = null;
  activeGovernanceService = null;
  activeCompanyProvisioningService = null;
  activeExactReportsService = null;
  activeMoadianService = null;
  activeBackupDrillService = null;
  if (p) {
    await p.close().catch(() => {});
  }
}
