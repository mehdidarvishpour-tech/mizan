import sql from 'mssql';
import { isPrivateOrLocalHost } from '../shared/sqlSchema.ts';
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
import {
  MIZAN_DB_STANDARD_VERSION,
  type MizanDatabaseKind,
  SYSTEM_SQL_DATABASES,
  normalizeCompanyCode,
  parseFiscalYear,
  parseMizanDatabaseName,
  pickRecommendedMizanDatabase,
  sortDiscoveredDatabases,
} from '../shared/dbNamingStandard.ts';
import {
  type DatabaseStorageInfo,
  type FixedDriveInfo,
  buildCreateDatabaseSql,
  buildStorageLocationMessage,
  selectPreferredDataDirectory,
  validateCustomDataDirectory,
} from './sqlStoragePath.ts';

export interface DiscoveredSqlDatabase {
  name: string;
  state: string;
  isMizanDb: boolean;
  kind: MizanDatabaseKind;
  companyCode: string | null;
  fiscalYear: number | null;
  isSandbox: boolean;
  followsStandard: boolean;
  schemaVersion: number | null;
  displayTitle: string | null;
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
  latencyMs?: number;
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

function buildMssqlConfig(
  cfg: NormalizedSqlServerConfig,
  databaseOverride?: string,
  connectTimeoutMs = 10_000
): sql.config {
  return {
    server: cfg.host,
    user: cfg.username,
    password: cfg.password,
    database: databaseOverride ?? cfg.database,
    port: cfg.instanceName ? undefined : cfg.port,
    connectionTimeout: connectTimeoutMs,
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

export function isNetworkLevelSqlError(err: unknown): boolean {
  const anyErr = err as {
    code?: string;
    originalError?: { code?: string; message?: string };
    message?: string;
  };
  const hay = `${anyErr?.code || ''} ${anyErr?.originalError?.code || ''} ${anyErr?.originalError?.message || ''} ${anyErr?.message || ''}`.toLowerCase();
  return (
    hay.includes('etimedout') ||
    hay.includes('esocket') ||
    hay.includes('econnrefused') ||
    hay.includes('enotfound') ||
    hay.includes('ehostunreach') ||
    hay.includes('enetunreach') ||
    hay.includes('einstlookup') ||
    hay.includes('timeout') ||
    hay.includes('failed to connect')
  );
}

export function sanitizeSqlErrorMessage(
  err: unknown,
  password?: string,
  host?: string
): { code: string; message: string } {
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

  const isCloudLocalTarget =
    process.platform !== 'win32' && Boolean(host && isPrivateOrLocalHost(host));
  const cloudHint =
    'توجه: در نسخه پیش‌نمایش ابری امکان دسترسی مستقیم به SQL Server داخل کامپیوتر یا شبکه داخلی شما وجود ندارد. برای اتصال به سرور داخلی یا .\\SQLEXPRESS، برنامه را روی کامپیوتر ویندوز یا سرور شبکه خود اجرا کنید (یا از آدرس IP/دامنه عمومی سرور SQL استفاده نمایید).';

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
      message: isCloudLocalTarget
        ? cloudHint
        : 'اتصال به SQL Server رد شد. بررسی کنید سرویس SQL Server فعال باشد و پروتکل TCP/IP روی پورت تنظیم‌شده باز باشد.',
    };
  }
  if (lower.includes('einstlookup')) {
    return {
      code,
      message: isCloudLocalTarget
        ? cloudHint
        : 'Instance نام‌دار پیدا نشد. سرویس SQL Server Browser را فعال کنید یا پورت TCP (معمولاً 1433) را مستقیم وارد نمایید.',
    };
  }
  if (
    lower.includes('etimedout') ||
    lower.includes('esocket') ||
    lower.includes('timeout') ||
    lower.includes('enotfound') ||
    lower.includes('ehostunreach') ||
    lower.includes('enetunreach') ||
    lower.includes('failed to connect')
  ) {
    return {
      code,
      message: isCloudLocalTarget
        ? `مهلت اتصال به «${host}» به پایان رسید. ${cloudHint}`
        : 'مهلت اتصال به SQL Server به پایان رسید. آدرس سرور را بررسی کنید، TCP/IP را در SQL Server Configuration Manager فعال نمایید، سرویس SQL Server Browser را روشن کنید و پورت 1433 را در فایروال ویندوز باز بگذارید.',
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

export function filterUserDatabaseRows(
  rows: Array<{ name?: string; state_desc?: string }>
): Array<{ name: string; state: string }> {
  const seen = new Set<string>();
  const out: Array<{ name: string; state: string }> = [];
  for (const r of rows) {
    const name = String(r.name ?? '').trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    if (SYSTEM_SQL_DATABASES.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    out.push({ name, state: String(r.state_desc ?? 'ONLINE').trim() || 'ONLINE' });
  }
  return out;
}

function quoteSqlBracketIdentifier(name: string): string {
  return `[${name.replace(/\]/g, ']]')}]`;
}

async function ensureMizanDbMetadata(
  pool: sql.ConnectionPool,
  databaseName: string,
  schemaVersion: number,
  input?: Partial<SqlServerConfigInput>
): Promise<void> {
  const parsed = parseMizanDatabaseName(databaseName);
  const companyCode =
    (input?.companyCode ? normalizeCompanyCode(input.companyCode) : null) ||
    parsed.companyCode ||
    'MAIN';
  const fiscalYear =
    (input?.fiscalYear !== undefined ? parseFiscalYear(input.fiscalYear) : null) ??
    parsed.fiscalYear;
  const isSandbox = input?.isSandbox !== undefined ? Boolean(input.isSandbox) : parsed.isSandbox;
  const dbRole = parsed.kind === 'master' ? 'master' : 'fiscal';
  const displayTitle = String(input?.displayTitle ?? '').trim().slice(0, 160) || null;

  await pool.request().query(`
    IF OBJECT_ID(N'dbo.mizan_db_metadata', N'U') IS NULL
    CREATE TABLE dbo.mizan_db_metadata (
      id INT NOT NULL PRIMARY KEY,
      standard_version NVARCHAR(16) NOT NULL,
      db_role NVARCHAR(24) NOT NULL,
      company_code NVARCHAR(40) NULL,
      fiscal_year INT NULL,
      is_sandbox BIT NOT NULL DEFAULT 0,
      display_title NVARCHAR(160) NULL,
      schema_version INT NOT NULL DEFAULT 0,
      initialized_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
      updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
      CONSTRAINT CK_mizan_db_metadata_singleton CHECK (id = 1)
    );
  `);

  const req = pool.request();
  req.input('stdVer', sql.NVarChar(16), MIZAN_DB_STANDARD_VERSION);
  req.input('dbRole', sql.NVarChar(24), dbRole);
  req.input('companyCode', sql.NVarChar(40), companyCode);
  req.input('fiscalYear', sql.Int, fiscalYear);
  req.input('isSandbox', sql.Bit, isSandbox ? 1 : 0);
  req.input('displayTitle', sql.NVarChar(160), displayTitle);
  req.input('schemaVersion', sql.Int, schemaVersion);
  await req.query(`
    IF EXISTS (SELECT 1 FROM dbo.mizan_db_metadata WHERE id = 1)
      UPDATE dbo.mizan_db_metadata
      SET
        standard_version = @stdVer,
        db_role = @dbRole,
        company_code = COALESCE(@companyCode, company_code),
        fiscal_year = COALESCE(@fiscalYear, fiscal_year),
        is_sandbox = @isSandbox,
        display_title = COALESCE(@displayTitle, display_title),
        schema_version = @schemaVersion,
        updated_at = SYSUTCDATETIME()
      WHERE id = 1;
    ELSE
      INSERT INTO dbo.mizan_db_metadata (
        id, standard_version, db_role, company_code, fiscal_year, is_sandbox, display_title, schema_version
      ) VALUES (
        1, @stdVer, @dbRole, @companyCode, @fiscalYear, @isSandbox, @displayTitle, @schemaVersion
      );
  `);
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
    if (fallbackDbName && !SYSTEM_SQL_DATABASES.has(fallbackDbName.toLowerCase())) {
      rawRows = [{ name: fallbackDbName, state_desc: 'ONLINE' }];
    }
  }

  const userDbs = filterUserDatabaseRows(rawRows);
  const databases: DiscoveredSqlDatabase[] = [];

  for (let i = 0; i < userDbs.length; i += 1) {
    const item = userDbs[i]!;
    const parsedName = parseMizanDatabaseName(item.name);
    let isMizanDb = false;
    let companyCode = parsedName.companyCode;
    let fiscalYear = parsedName.fiscalYear;
    let isSandbox = parsedName.isSandbox;
    let followsStandard = parsedName.followsStandard;
    let schemaVersion: number | null = null;
    let displayTitle: string | null = null;

    // Probe up to first 40 databases safely using QUOTENAME to identify existing Mizan schema & metadata
    if (i < 40) {
      try {
        const probeReq = pool.request();
        probeReq.input('dbName', sql.NVarChar(128), item.name);
        const probeRes = await probeReq.query(`
          SELECT
            CASE WHEN OBJECT_ID(QUOTENAME(@dbName) + N'.dbo.mizan_db_metadata', N'U') IS NOT NULL THEN 1 ELSE 0 END AS has_meta,
            CASE
              WHEN OBJECT_ID(QUOTENAME(@dbName) + N'.dbo.schema_migrations', N'U') IS NOT NULL
                OR OBJECT_ID(QUOTENAME(@dbName) + N'.dbo.mizan_kv_store', N'U') IS NOT NULL
                OR OBJECT_ID(QUOTENAME(@dbName) + N'.dbo.users', N'U') IS NOT NULL
              THEN 1 ELSE 0
            END AS has_mizan_tables;
        `);
        const probeRow = probeRes.recordset[0] as
          | { has_meta?: number; has_mizan_tables?: number }
          | undefined;
        const hasMeta = Number(probeRow?.has_meta ?? 0) === 1;
        const hasTables = Number(probeRow?.has_mizan_tables ?? 0) === 1;
        isMizanDb = hasMeta || hasTables;

        if (hasMeta) {
          const quotedDb = quoteSqlBracketIdentifier(item.name);
          const metaRes = await pool.request().query(`
            SELECT TOP 1 company_code, fiscal_year, is_sandbox, display_title, schema_version
            FROM ${quotedDb}.dbo.mizan_db_metadata
            WHERE id = 1;
          `);
          const meta = metaRes.recordset[0] as
            | {
                company_code?: string | null;
                fiscal_year?: number | null;
                is_sandbox?: boolean | number;
                display_title?: string | null;
                schema_version?: number | null;
              }
            | undefined;
          if (meta) {
            if (meta.company_code) companyCode = String(meta.company_code).trim().toUpperCase();
            if (meta.fiscal_year !== null && meta.fiscal_year !== undefined) {
              const fy = parseFiscalYear(Number(meta.fiscal_year));
              if (fy !== null) fiscalYear = fy;
            }
            if (meta.is_sandbox !== undefined) isSandbox = Boolean(meta.is_sandbox);
            if (meta.display_title) displayTitle = String(meta.display_title).trim();
            if (meta.schema_version !== null && meta.schema_version !== undefined) {
              schemaVersion = Number(meta.schema_version);
            }
            if (parsedName.followsStandard || (companyCode && fiscalYear !== null)) {
              followsStandard = true;
            }
          }
        }
      } catch {
        // User may not have read permission on other databases on this server
        isMizanDb = false;
      }
    }

    const kind: MizanDatabaseKind =
      parsedName.kind === 'master'
        ? 'master'
        : followsStandard && fiscalYear !== null
          ? 'standard_fiscal'
          : isMizanDb || parsedName.kind === 'legacy_mizan'
            ? 'legacy_mizan'
            : 'other';

    databases.push({
      name: item.name,
      state: item.state,
      isMizanDb,
      kind,
      companyCode,
      fiscalYear,
      isSandbox,
      followsStandard,
      schemaVersion,
      displayTitle,
    });
  }

  const sorted = sortDiscoveredDatabases(databases);
  const detectedMizanDatabase = pickRecommendedMizanDatabase(sorted);

  return { databases: sorted, detectedMizanDatabase };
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
      probePool = await new sql.ConnectionPool(buildMssqlConfig(cfg, 'master', 6_000)).connect();
    } catch (firstErr) {
      if (isNetworkLevelSqlError(firstErr)) throw firstErr;
      probePool = await new sql.ConnectionPool(buildMssqlConfig(cfg, cfg.database, 6_000)).connect();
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
    const safe = sanitizeSqlErrorMessage(err, cfg.password, cfg.host);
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

  const startedAt = Date.now();
  let testPool: sql.ConnectionPool | null = null;
  try {
    // First try connecting directly to target database; fall back to master only for non-network errors
    try {
      testPool = await new sql.ConnectionPool(buildMssqlConfig(cfg, cfg.database, 6_000)).connect();
    } catch (firstErr) {
      if (isNetworkLevelSqlError(firstErr)) throw firstErr;
      testPool = await new sql.ConnectionPool(buildMssqlConfig(cfg, 'master', 6_000)).connect();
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
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, cfg.password, cfg.host);
    return {
      ok: false,
      code: safe.code,
      error: safe.message,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } finally {
    await testPool?.close().catch(() => {});
  }
}

async function probeHostDrivesAndDefaultPath(
  adminPool: sql.ConnectionPool
): Promise<{ drives: FixedDriveInfo[]; instanceDefaultDataPath: string | null }> {
  const drives: FixedDriveInfo[] = [];
  try {
    const dmRes = await adminPool.request().query(`
      SELECT fixed_drive_path, free_space_in_bytes
      FROM sys.dm_os_enumerate_fixed_drives;
    `);
    for (const r of (dmRes.recordset || []) as Array<{
      fixed_drive_path?: string;
      free_space_in_bytes?: string | number;
    }>) {
      if (!r.fixed_drive_path) continue;
      const bytes = Number(r.free_space_in_bytes ?? 0);
      drives.push({
        drive: String(r.fixed_drive_path).trim(),
        freeSpaceMb: Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes / (1024 * 1024)) : 0,
      });
    }
  } catch {
    try {
      const xpRes = await adminPool.request().query('EXEC master.dbo.xp_fixeddrives;');
      for (const r of (xpRes.recordset || []) as Array<{ drive?: string; 'MB free'?: number }>) {
        if (!r.drive) continue;
        drives.push({
          drive: `${String(r.drive).trim()}:\\`,
          freeSpaceMb: Number(r['MB free'] ?? 0) || 0,
        });
      }
    } catch {
      // Restricted user without drive enumeration permissions
    }
  }

  let instanceDefaultDataPath: string | null = null;
  try {
    const propRes = await adminPool.request().query(`
      SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(400)) AS default_data_path;
    `);
    const raw = propRes.recordset[0]?.default_data_path;
    if (raw && String(raw).trim()) {
      instanceDefaultDataPath = String(raw).trim();
    }
  } catch {
    instanceDefaultDataPath = null;
  }

  return { drives, instanceDefaultDataPath };
}

async function fetchActualDatabaseStorageInfo(
  pool: sql.ConnectionPool,
  databaseName: string,
  createdDatabase: boolean,
  fallbackReason?: 'custom' | 'non_system_drive' | 'system_drive_fallback' | 'server_default',
  plannedPaths?: { dataFilePath: string | null; logFilePath: string | null }
): Promise<DatabaseStorageInfo> {
  let dataFilePath = plannedPaths?.dataFilePath ?? null;
  let logFilePath = plannedPaths?.logFilePath ?? null;
  try {
    const req = pool.request();
    req.input('dbName', sql.NVarChar(128), databaseName);
    const res = await req.query(`
      SELECT type, physical_name
      FROM sys.master_files
      WHERE database_id = DB_ID(@dbName)
      ORDER BY type ASC, file_id ASC;
    `);
    for (const r of (res.recordset || []) as Array<{ type?: number; physical_name?: string }>) {
      if (Number(r.type) === 0 && r.physical_name && !dataFilePath) {
        dataFilePath = String(r.physical_name).trim();
      } else if (Number(r.type) === 1 && r.physical_name && !logFilePath) {
        logFilePath = String(r.physical_name).trim();
      } else if (Number(r.type) === 0 && r.physical_name) {
        dataFilePath = String(r.physical_name).trim();
      } else if (Number(r.type) === 1 && r.physical_name) {
        logFilePath = String(r.physical_name).trim();
      }
    }
  } catch {
    try {
      const localRes = await pool.request().query(`
        SELECT type, physical_name FROM sys.database_files ORDER BY type ASC, file_id ASC;
      `);
      for (const r of (localRes.recordset || []) as Array<{ type?: number; physical_name?: string }>) {
        if (Number(r.type) === 0 && r.physical_name) dataFilePath = String(r.physical_name).trim();
        if (Number(r.type) === 1 && r.physical_name) logFilePath = String(r.physical_name).trim();
      }
    } catch {
      // Keep planned paths
    }
  }

  const info = buildStorageLocationMessage(dataFilePath, createdDatabase, fallbackReason);
  return {
    ...info,
    logFilePath,
  };
}

export async function initializeSqlServerAndMigrate(
  rawInput: Partial<SqlServerConfigInput>
): Promise<
  | {
      ok: true;
      status: SqlServerStatusDto;
      createdDatabase: boolean;
      appliedMigrations: AppliedMigrationRecord[];
      storageInfo: DatabaseStorageInfo;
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

  // Validate custom storage directory upfront if provided
  let customDirectory: string | null = null;
  if (rawInput.dataDirectory && rawInput.dataDirectory.trim()) {
    const dirCheck = validateCustomDataDirectory(rawInput.dataDirectory);
    if (!dirCheck.ok) {
      return { ok: false, code: 'INVALID_DATA_DIRECTORY', error: dirCheck.error };
    }
    customDirectory = dirCheck.path;
  }

  let createdDatabase = false;
  let storageReason: 'custom' | 'non_system_drive' | 'system_drive_fallback' | 'server_default' =
    'server_default';
  let plannedPaths: { dataFilePath: string | null; logFilePath: string | null } = {
    dataFilePath: null,
    logFilePath: null,
  };
  let adminPool: sql.ConnectionPool | null = null;
  try {
    // Check/create target database via master when possible
    try {
      adminPool = await new sql.ConnectionPool(buildMssqlConfig(cfg, 'master', 6_000)).connect();
      const checkReq = adminPool.request();
      checkReq.input('dbName', sql.NVarChar(128), cfg.database);
      const existsRes = await checkReq.query('SELECT name FROM sys.databases WHERE name = @dbName;');
      if (existsRes.recordset.length === 0) {
        const { drives, instanceDefaultDataPath } = await probeHostDrivesAndDefaultPath(adminPool);
        const preferred = selectPreferredDataDirectory(drives, {
          instanceDefaultDataPath,
          customDirectory,
        });
        storageReason = preferred.reason;

        if (preferred.directory) {
          // Ensure target directory exists on SQL Server host using parameterized xp_create_subdir
          try {
            const dirReq = adminPool.request();
            dirReq.input('dirPath', sql.NVarChar(400), preferred.directory);
            await dirReq.query('EXEC master.dbo.xp_create_subdir @dirPath;');
          } catch {
            // Directory may already exist or user may lack xp_create_subdir permission
          }

          const createStmt = buildCreateDatabaseSql(cfg.database, preferred.directory);
          try {
            await adminPool.request().query(createStmt.sqlText);
            plannedPaths = {
              dataFilePath: createStmt.dataFilePath,
              logFilePath: createStmt.logFilePath,
            };
          } catch {
            // Graceful fallback to SQL Server default path if explicit path is blocked (e.g. Linux SQL host)
            await adminPool.request().query(`CREATE DATABASE [${cfg.database}];`);
            storageReason = 'server_default';
          }
        } else {
          // cfg.database strictly validated by /^[A-Za-z_][A-Za-z0-9_]{0,62}$/
          await adminPool.request().query(`CREATE DATABASE [${cfg.database}];`);
        }
        createdDatabase = true;
      }
    } catch (err) {
      if (isNetworkLevelSqlError(err)) throw err;
      // If user only has access to an existing database (no master access), proceed to target db directly
      const checkTarget = await new sql.ConnectionPool(buildMssqlConfig(cfg, cfg.database, 6_000))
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
    await ensureMizanDbMetadata(nextPool, cfg.database, migResult.currentVersion, rawInput).catch(
      () => undefined
    );
    const storageInfo = await fetchActualDatabaseStorageInfo(
      nextPool,
      cfg.database,
      createdDatabase,
      storageReason,
      plannedPaths
    );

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
      storageInfo,
      status: await getSqlServerStatus(),
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, cfg.password, cfg.host);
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
    lastError = sanitizeSqlErrorMessage(err, saved.password, saved.host).message;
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
