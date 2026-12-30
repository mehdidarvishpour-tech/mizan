import sql from 'mssql';
import {
  SQL_COLLECTION_TABLES,
  SQL_SINGLETON_KEYS,
  type SqlBatchChange,
  type SqlDiagnosticError,
  getTableDefByCollection,
  isPrivateOrLocalHost,
} from '../shared/sqlSchema.ts';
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
  type StorageSelectionReason,
  SYSTEM_DRIVE_FORBIDDEN_ERROR,
  buildCreateDatabaseSql,
  buildStorageLocationMessage,
  getAppInstallDriveLetter,
  selectPreferredDataDirectory,
  validateNonSystemWindowsDirectory,
} from './sqlStoragePath.ts';
import {
  RESET_CATEGORIES,
  type ResetCategoryId,
  normalizeResetCategorySelection,
} from '../shared/resetCategories.ts';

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
let lastActiveSqlSyncAt: string | null = null;
const ensuredMirrorPools = new WeakSet<sql.ConnectionPool>();

function extractMirrorRecordCode(payload: Record<string, unknown>): string {
  const keys = [
    'code',
    'invoiceNumber',
    'voucherNumber',
    'transferNumber',
    'checkNumber',
    'serialNumber',
    'shiftNumber',
    'sku',
    'title',
  ];
  for (const k of keys) {
    if (typeof payload[k] === 'string' && payload[k]) {
      return String(payload[k]).slice(0, 120);
    }
  }
  return '';
}

const NORMALIZED_MASTER_ORDER: Record<string, number> = {
  branches: 1,
  warehouses: 2,
  contacts: 3,
  products: 4,
  financialAccounts: 5,
};

function safeText(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function safeNullableText(val: unknown, maxLen: number): string | null {
  const s = safeText(val, maxLen);
  return s ? s : null;
}

function safeNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function mapContactRoleToSql(role: unknown): 'customer' | 'supplier' | 'both' | 'staff' {
  const r = String(role ?? '').trim().toLowerCase();
  if (r === 'buyer' || r === 'customer') return 'customer';
  if (r === 'seller' || r === 'supplier') return 'supplier';
  if (r === 'staff') return 'staff';
  return 'both';
}

function mapFinancialAccountTypeToSql(
  t: unknown
): 'cash' | 'pos_bank' | 'card_to_card_bank' {
  const v = String(t ?? '').trim().toLowerCase();
  if (v === 'pos_bank' || v === 'card_to_card_bank') return v;
  return 'cash';
}

async function resolveSafeBranchIdForWarehouse(
  pool: sql.ConnectionPool,
  preferredBranchId?: string | null
): Promise<string> {
  if (preferredBranchId) {
    const chk = pool.request();
    chk.input('bid', sql.NVarChar(64), preferredBranchId);
    const res = await chk.query('SELECT id FROM dbo.branches WHERE id = @bid;');
    if (res.recordset.length > 0) return String(res.recordset[0].id);
  }
  const anyRes = await pool
    .request()
    .query('SELECT TOP 1 id FROM dbo.branches ORDER BY is_default DESC, is_active DESC, id ASC;');
  if (anyRes.recordset.length > 0) return String(anyRes.recordset[0].id);

  const fallbackId = 'br-main';
  const ins = pool.request();
  ins.input('id', sql.NVarChar(64), fallbackId);
  ins.input('code', sql.NVarChar(32), 'BR-01');
  ins.input('name', sql.NVarChar(160), 'شعبه مرکزی');
  await ins.query(`
    IF NOT EXISTS (SELECT 1 FROM dbo.branches WHERE id = @id)
    BEGIN
      DECLARE @finalCode NVARCHAR(32) = @code;
      IF EXISTS (SELECT 1 FROM dbo.branches WHERE code = @finalCode)
        SET @finalCode = N'BR-' + RIGHT(@id, 6);
      INSERT INTO dbo.branches (id, code, name, is_default, is_active)
      VALUES (@id, @finalCode, @name, 1, 1);
    END
  `);
  return fallbackId;
}

async function upsertNormalizedMasterRow(
  pool: sql.ConnectionPool,
  collectionKey: string,
  recordId: string,
  payload: Record<string, unknown> | undefined,
  op: SqlBatchChange['op']
): Promise<void> {
  const id = safeText(recordId, 64);
  if (!id) return;

  if (collectionKey === 'branches') {
    if (op === 'delete') {
      const req = pool.request();
      req.input('id', sql.NVarChar(64), id);
      await req.query('UPDATE dbo.branches SET is_active = 0, updated_at = SYSUTCDATETIME() WHERE id = @id;');
      return;
    }
    if (!payload) return;
    const rawCode = safeText(payload.code, 24) || `BR-${id.slice(-6)}`;
    const req = pool.request();
    req.input('id', sql.NVarChar(64), id);
    req.input('code', sql.NVarChar(32), rawCode);
    req.input('altCode', sql.NVarChar(32), `${rawCode.slice(0, 25)}-${id.slice(-4)}`);
    req.input('name', sql.NVarChar(160), safeText(payload.name, 160) || 'شعبه');
    req.input('address', sql.NVarChar(400), safeNullableText(payload.address, 400));
    req.input('phone', sql.NVarChar(64), safeNullableText(payload.phone, 64));
    req.input('isDefault', sql.Bit, payload.isMain || payload.isDefault ? 1 : 0);
    req.input('isActive', sql.Bit, payload.isActive === false ? 0 : 1);
    await req.query(`
      IF EXISTS (SELECT 1 FROM dbo.branches WHERE id = @id)
        UPDATE dbo.branches
        SET name = @name, address = @address, phone = @phone, is_default = @isDefault, is_active = @isActive, updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      ELSE
      BEGIN
        DECLARE @c NVARCHAR(32) = @code;
        IF EXISTS (SELECT 1 FROM dbo.branches WHERE code = @c) SET @c = @altCode;
        IF NOT EXISTS (SELECT 1 FROM dbo.branches WHERE code = @c)
          INSERT INTO dbo.branches (id, code, name, address, phone, is_default, is_active)
          VALUES (@id, @c, @name, @address, @phone, @isDefault, @isActive);
      END
    `);
    return;
  }

  if (collectionKey === 'warehouses') {
    if (op === 'delete') {
      const req = pool.request();
      req.input('id', sql.NVarChar(64), id);
      await req.query('UPDATE dbo.warehouses SET is_active = 0, updated_at = SYSUTCDATETIME() WHERE id = @id;');
      return;
    }
    if (!payload) return;
    const branchId = await resolveSafeBranchIdForWarehouse(
      pool,
      safeNullableText(payload.branchId, 64)
    );
    const rawCode = safeText(payload.code, 24) || `WH-${id.slice(-6)}`;
    const req = pool.request();
    req.input('id', sql.NVarChar(64), id);
    req.input('branchId', sql.NVarChar(64), branchId);
    req.input('code', sql.NVarChar(32), rawCode);
    req.input('altCode', sql.NVarChar(32), `${rawCode.slice(0, 25)}-${id.slice(-4)}`);
    req.input('name', sql.NVarChar(160), safeText(payload.name, 160) || 'انبار');
    req.input('warehouseType', sql.NVarChar(32), safeText(payload.type, 32) || 'main');
    req.input('isDefault', sql.Bit, payload.isDefault ? 1 : 0);
    req.input('isActive', sql.Bit, payload.isActive === false ? 0 : 1);
    await req.query(`
      IF EXISTS (SELECT 1 FROM dbo.warehouses WHERE id = @id)
        UPDATE dbo.warehouses
        SET branch_id = @branchId, name = @name, warehouse_type = @warehouseType, is_default = @isDefault, is_active = @isActive, updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      ELSE
      BEGIN
        DECLARE @c NVARCHAR(32) = @code;
        IF EXISTS (SELECT 1 FROM dbo.warehouses WHERE code = @c) SET @c = @altCode;
        IF NOT EXISTS (SELECT 1 FROM dbo.warehouses WHERE code = @c)
          INSERT INTO dbo.warehouses (id, branch_id, code, name, warehouse_type, is_default, is_active)
          VALUES (@id, @branchId, @c, @name, @warehouseType, @isDefault, @isActive);
      END
    `);
    return;
  }

  if (collectionKey === 'contacts') {
    if (op === 'delete') {
      const req = pool.request();
      req.input('id', sql.NVarChar(64), id);
      await req.query('UPDATE dbo.contacts SET is_active = 0, updated_at = SYSUTCDATETIME() WHERE id = @id;');
      return;
    }
    if (!payload) return;
    const rawCode = safeText(payload.code, 24) || `C-${id.slice(-6)}`;
    const req = pool.request();
    req.input('id', sql.NVarChar(64), id);
    req.input('code', sql.NVarChar(32), rawCode);
    req.input('altCode', sql.NVarChar(32), `${rawCode.slice(0, 25)}-${id.slice(-4)}`);
    req.input('fullName', sql.NVarChar(200), safeText(payload.name ?? payload.fullName, 200) || 'طرف‌حساب');
    req.input('contactType', sql.NVarChar(24), mapContactRoleToSql(payload.role ?? payload.contactType));
    req.input('phone', sql.NVarChar(64), safeNullableText(payload.phone, 64));
    req.input('mobile', sql.NVarChar(64), safeNullableText(payload.mobile ?? payload.phone, 64));
    req.input('nationalId', sql.NVarChar(32), safeNullableText(payload.nationalId, 32));
    req.input('address', sql.NVarChar(500), safeNullableText(payload.address, 500));
    req.input('openingBalance', sql.Decimal(19, 0), Math.round(safeNum(payload.openingBalance, 0)));
    await req.query(`
      IF EXISTS (SELECT 1 FROM dbo.contacts WHERE id = @id)
        UPDATE dbo.contacts
        SET full_name = @fullName, contact_type = @contactType, phone = @phone, mobile = @mobile,
            national_id = @nationalId, address = @address, opening_balance = @openingBalance,
            is_active = 1, updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      ELSE
      BEGIN
        DECLARE @c NVARCHAR(32) = @code;
        IF EXISTS (SELECT 1 FROM dbo.contacts WHERE code = @c) SET @c = @altCode;
        IF NOT EXISTS (SELECT 1 FROM dbo.contacts WHERE code = @c)
          INSERT INTO dbo.contacts (id, code, full_name, contact_type, phone, mobile, national_id, address, opening_balance, is_active)
          VALUES (@id, @c, @fullName, @contactType, @phone, @mobile, @nationalId, @address, @openingBalance, 1);
      END
    `);
    return;
  }

  if (collectionKey === 'products') {
    if (op === 'delete') {
      const req = pool.request();
      req.input('id', sql.NVarChar(64), id);
      await req.query('UPDATE dbo.products SET is_active = 0, updated_at = SYSUTCDATETIME() WHERE id = @id;');
      return;
    }
    if (!payload) return;
    const rawSku = safeText(payload.sku, 54) || `P-${id.slice(-8)}`;
    const req = pool.request();
    req.input('id', sql.NVarChar(64), id);
    req.input('sku', sql.NVarChar(64), rawSku);
    req.input('altSku', sql.NVarChar(64), `${rawSku.slice(0, 56)}-${id.slice(-5)}`);
    req.input('barcode', sql.NVarChar(64), safeNullableText(payload.barcode, 64));
    req.input('name', sql.NVarChar(220), safeText(payload.name, 220) || 'کالا');
    req.input('category', sql.NVarChar(120), safeText(payload.category, 120) || 'عمومی');
    req.input('unit', sql.NVarChar(40), safeText(payload.unit, 40) || 'عدد');
    req.input('purchasePrice', sql.Decimal(19, 0), Math.max(0, Math.round(safeNum(payload.purchasePrice, 0))));
    req.input('salePrice', sql.Decimal(19, 0), Math.max(0, Math.round(safeNum(payload.salePrice, 0))));
    req.input('stock', sql.Decimal(19, 4), safeNum(payload.stock, 0));
    req.input('minStock', sql.Decimal(19, 4), Math.max(0, safeNum(payload.minStock, 0)));
    req.input('isActive', sql.Bit, payload.isActive === false ? 0 : 1);
    await req.query(`
      IF EXISTS (SELECT 1 FROM dbo.products WHERE id = @id)
        UPDATE dbo.products
        SET barcode = @barcode, name = @name, category = @category, unit = @unit,
            purchase_price = @purchasePrice, sale_price = @salePrice,
            stock = @stock, min_stock = @minStock, is_active = @isActive, updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      ELSE
      BEGIN
        DECLARE @s NVARCHAR(64) = @sku;
        IF EXISTS (SELECT 1 FROM dbo.products WHERE sku = @s) SET @s = @altSku;
        IF NOT EXISTS (SELECT 1 FROM dbo.products WHERE sku = @s)
          INSERT INTO dbo.products (id, sku, barcode, name, category, unit, purchase_price, sale_price, stock, min_stock, is_active)
          VALUES (@id, @s, @barcode, @name, @category, @unit, @purchasePrice, @salePrice, @stock, @minStock, @isActive);
      END
    `);
    return;
  }

  if (collectionKey === 'financialAccounts') {
    if (op === 'delete') {
      const req = pool.request();
      req.input('id', sql.NVarChar(64), id);
      await req.query('UPDATE dbo.financial_accounts SET is_active = 0, updated_at = SYSUTCDATETIME() WHERE id = @id;');
      return;
    }
    if (!payload) return;
    const rawCode = safeText(payload.code, 24) || `FA-${id.slice(-6)}`;
    const req = pool.request();
    req.input('id', sql.NVarChar(64), id);
    req.input('code', sql.NVarChar(32), rawCode);
    req.input('altCode', sql.NVarChar(32), `${rawCode.slice(0, 25)}-${id.slice(-4)}`);
    req.input('name', sql.NVarChar(160), safeText(payload.name, 160) || 'صندوق/بانک');
    req.input('accountType', sql.NVarChar(32), mapFinancialAccountTypeToSql(payload.type));
    req.input('bankName', sql.NVarChar(120), safeNullableText(payload.bankName, 120));
    req.input('accountNumber', sql.NVarChar(80), safeNullableText(payload.accountNumber, 80));
    req.input('isActive', sql.Bit, payload.isActive === false ? 0 : 1);
    await req.query(`
      IF EXISTS (SELECT 1 FROM dbo.financial_accounts WHERE id = @id)
        UPDATE dbo.financial_accounts
        SET name = @name, account_type = @accountType, bank_name = @bankName,
            account_number = @accountNumber, is_active = @isActive, updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      ELSE
      BEGIN
        DECLARE @c NVARCHAR(32) = @code;
        IF EXISTS (SELECT 1 FROM dbo.financial_accounts WHERE code = @c) SET @c = @altCode;
        IF NOT EXISTS (SELECT 1 FROM dbo.financial_accounts WHERE code = @c)
          INSERT INTO dbo.financial_accounts (id, code, name, account_type, bank_name, account_number, is_active)
          VALUES (@id, @c, @name, @accountType, @bankName, @accountNumber, @isActive);
      END
    `);
  }
}

async function backfillNormalizedMasterTables(pool: sql.ConnectionPool): Promise<void> {
  const specs: Array<{ collectionKey: string; tableName: string; targetTable: string }> = [
    { collectionKey: 'branches', tableName: 'mizan_branches', targetTable: 'branches' },
    { collectionKey: 'warehouses', tableName: 'mizan_warehouses', targetTable: 'warehouses' },
    { collectionKey: 'contacts', tableName: 'mizan_contacts', targetTable: 'contacts' },
    { collectionKey: 'products', tableName: 'mizan_products', targetTable: 'products' },
    { collectionKey: 'financialAccounts', tableName: 'mizan_financial_accounts', targetTable: 'financial_accounts' },
  ];
  for (const spec of specs) {
    try {
      const res = await pool.request().query(`
        IF OBJECT_ID(N'dbo.${spec.tableName}', N'U') IS NOT NULL
          AND OBJECT_ID(N'dbo.${spec.targetTable}', N'U') IS NOT NULL
          SELECT m.id, m.payload
          FROM [dbo].[${spec.tableName}] m
          LEFT JOIN [dbo].[${spec.targetTable}] t ON t.id = m.id
          WHERE m.is_deleted = 0 AND t.id IS NULL;
      `);
      const rows = (res.recordset || []) as Array<{ id?: string; payload?: string }>;
      for (const row of rows) {
        if (!row.id || !row.payload) continue;
        try {
          const parsed = JSON.parse(String(row.payload)) as Record<string, unknown>;
          await upsertNormalizedMasterRow(pool, spec.collectionKey, String(row.id), parsed, 'upsert');
        } catch {
          // Best-effort backfill per row
        }
      }
    } catch {
      // Best-effort backfill per table
    }
  }
}

export async function ensureMizanMirrorTables(
  pool: sql.ConnectionPool,
  options?: { force?: boolean }
): Promise<void> {
  if (!options?.force && ensuredMirrorPools.has(pool)) return;
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.mizan_sync_meta', N'U') IS NULL
    CREATE TABLE [dbo].[mizan_sync_meta] (
      [meta_key] NVARCHAR(100) NOT NULL PRIMARY KEY,
      [meta_value] NVARCHAR(MAX) NULL,
      [updated_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
  `);
  for (const def of SQL_COLLECTION_TABLES) {
    await pool.request().query(`
      IF OBJECT_ID(N'dbo.${def.tableName}', N'U') IS NULL
      CREATE TABLE [dbo].[${def.tableName}] (
        [id] NVARCHAR(128) NOT NULL PRIMARY KEY,
        [record_code] NVARCHAR(128) NULL,
        [payload] NVARCHAR(MAX) NOT NULL,
        [client_rev] BIGINT NOT NULL DEFAULT 1,
        [updated_by] NVARCHAR(128) NULL,
        [is_deleted] BIT NOT NULL DEFAULT 0,
        [created_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        [updated_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
      IF NOT EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE name = N'IX_${def.tableName}_updated'
          AND object_id = OBJECT_ID(N'dbo.${def.tableName}')
      )
      CREATE INDEX [IX_${def.tableName}_updated] ON [dbo].[${def.tableName}] ([updated_at] DESC);
    `);
  }
  await backfillNormalizedMasterTables(pool).catch(() => undefined);
  ensuredMirrorPools.add(pool);
}

export async function syncChangesToActiveSqlPool(
  changes: SqlBatchChange[]
): Promise<{
  ok: boolean;
  applied: number;
  lastSyncAt?: string;
  database?: string;
  server?: string;
  error?: string;
  diagnosis?: SqlDiagnosticError;
}> {
  if (!activePool || !activePool.connected || !activeConfig) {
    return {
      ok: false,
      applied: 0,
      error: 'اتصال فعال به SQL Server برقرار نیست.',
      diagnosis: {
        code: 'NOT_CONNECTED',
        title: 'اتصال فعال به سرور SQL وجود ندارد',
        step: 'connect_server',
        cause: 'ارتباط با SQL Server برقرار نیست.',
        solutions: ['در بخش «اتصال به دیتابیس SQL» اتصال را بررسی و ذخیره کنید.'],
      },
    };
  }

  const safeChanges = changes
    .filter((c) => c && getTableDefByCollection(c.collectionKey) && typeof c.recordId === 'string')
    .slice(0, 500);

  if (safeChanges.length === 0) {
    return {
      ok: true,
      applied: 0,
      lastSyncAt: lastActiveSqlSyncAt ?? undefined,
      database: activeConfig.database,
      server: activeConfig.server,
    };
  }

  try {
    await ensureMizanMirrorTables(activePool);
    const tx = new sql.Transaction(activePool);
    await tx.begin();
    let applied = 0;
    try {
      for (const ch of safeChanges) {
        const def = getTableDefByCollection(ch.collectionKey)!;
        const id = ch.recordId.slice(0, 120);
        const updatedBy = (ch.updatedBy || 'operator').slice(0, 120);
        const req = new sql.Request(tx);
        req.input('id', sql.NVarChar(128), id);
        req.input('updated_by', sql.NVarChar(128), updatedBy);
        if (ch.op === 'delete') {
          await req.query(
            `UPDATE [dbo].[${def.tableName}] SET is_deleted = 1, updated_by = @updated_by, updated_at = SYSUTCDATETIME() WHERE id = @id;`
          );
        } else if (ch.payload !== undefined) {
          req.input('record_code', sql.NVarChar(128), extractMirrorRecordCode(ch.payload));
          req.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(ch.payload));
          req.input('client_rev', sql.BigInt, Number(ch.clientRev) || 1);
          await req.query(`
            MERGE [dbo].[${def.tableName}] AS t
            USING (SELECT @id AS id) AS s ON (t.id = s.id)
            WHEN MATCHED THEN
              UPDATE SET record_code = @record_code, payload = @payload, client_rev = @client_rev, is_deleted = 0, updated_by = @updated_by, updated_at = SYSUTCDATETIME()
            WHEN NOT MATCHED THEN
              INSERT (id, record_code, payload, client_rev, updated_by)
              VALUES (@id, @record_code, @payload, @client_rev, @updated_by);
          `);
        }
        applied += 1;
      }

      const nowIso = new Date().toISOString();
      const metaReq = new sql.Request(tx);
      metaReq.input('metaKey', sql.NVarChar(100), 'last_sync_at');
      metaReq.input('metaValue', sql.NVarChar(sql.MAX), nowIso);
      await metaReq.query(`
        MERGE [dbo].[mizan_sync_meta] AS t
        USING (SELECT @metaKey AS meta_key) AS s ON (t.meta_key = s.meta_key)
        WHEN MATCHED THEN
          UPDATE SET meta_value = @metaValue, updated_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
          INSERT (meta_key, meta_value) VALUES (@metaKey, @metaValue);
      `);

      await tx.commit();

      // Mirror master collections into normalized relational dbo.* tables (parent-first, best-effort)
      const masterChanges = safeChanges
        .filter((c) => c.collectionKey in NORMALIZED_MASTER_ORDER)
        .sort(
          (a, b) =>
            (NORMALIZED_MASTER_ORDER[a.collectionKey] ?? 99) -
            (NORMALIZED_MASTER_ORDER[b.collectionKey] ?? 99)
        );
      for (const ch of masterChanges) {
        try {
          await upsertNormalizedMasterRow(
            activePool,
            ch.collectionKey,
            ch.recordId,
            ch.payload,
            ch.op
          );
        } catch {
          // Non-fatal: mirror row is safely persisted; DocumentCommitService also promotes lazily
        }
      }

      lastActiveSqlSyncAt = nowIso;
      return {
        ok: true,
        applied,
        lastSyncAt: nowIso,
        database: activeConfig.database,
        server: activeConfig.server,
      };
    } catch (innerErr) {
      await tx.rollback().catch(() => {});
      throw innerErr;
    }
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, activeConfig.password, activeConfig.host);
    return {
      ok: false,
      applied: 0,
      error: safe.message,
      diagnosis: {
        code: safe.code,
        title: 'خطا در ذخیره اطلاعات در SQL Server',
        step: 'verify_schema',
        cause: safe.message,
        solutions: [
          'از برقراری اتصال SQL Server و مجوز نوشتن کاربر روی جداول dbo.mizan_* مطمئن شوید.',
        ],
        rawMessage: safe.message,
      },
    };
  }
}

export async function pullSnapshotFromActiveSqlPool(): Promise<{
  ok: boolean;
  data?: Record<string, unknown>;
  rowCounts?: Record<string, number>;
  totalRecords?: number;
  lastSyncAt?: string | null;
  database?: string;
  server?: string;
  error?: string;
  diagnosis?: SqlDiagnosticError;
}> {
  if (!activePool || !activePool.connected || !activeConfig) {
    return {
      ok: false,
      error: 'اتصال فعال به SQL Server برقرار نیست.',
      diagnosis: {
        code: 'NOT_CONNECTED',
        title: 'اتصال فعال به سرور SQL وجود ندارد',
        step: 'connect_server',
        cause: 'ارتباط با SQL Server برقرار نیست.',
        solutions: ['در بخش «اتصال به دیتابیس SQL» اتصال را بررسی کنید.'],
      },
    };
  }

  try {
    await ensureMizanMirrorTables(activePool);
    const data: Record<string, unknown> = {};
    const rowCounts: Record<string, number> = {};
    let totalRecords = 0;

    for (const def of SQL_COLLECTION_TABLES) {
      const res = await activePool
        .request()
        .query(`SELECT id, payload FROM [dbo].[${def.tableName}] WHERE is_deleted = 0;`);
      const rows = (res.recordset || []) as Array<{ id: string; payload: unknown }>;
      if (SQL_SINGLETON_KEYS.has(def.collectionKey)) {
        const main = rows.find((r) => r.id === 'main');
        if (main) {
          try {
            data[def.collectionKey] =
              typeof main.payload === 'string' ? JSON.parse(main.payload) : main.payload;
            rowCounts[def.collectionKey] = 1;
            totalRecords += 1;
          } catch {
            rowCounts[def.collectionKey] = 0;
          }
        } else {
          rowCounts[def.collectionKey] = 0;
        }
      } else {
        const parsed = rows
          .map((r) => {
            try {
              return typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload;
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        data[def.collectionKey] = parsed;
        rowCounts[def.collectionKey] = parsed.length;
        totalRecords += parsed.length;
      }
    }

    let lastSyncAt: string | null = lastActiveSqlSyncAt;
    try {
      const metaRes = await activePool
        .request()
        .query(`SELECT meta_value FROM [dbo].[mizan_sync_meta] WHERE meta_key = N'last_sync_at';`);
      const val = metaRes.recordset[0]?.meta_value;
      if (typeof val === 'string' && val.trim()) {
        lastSyncAt = val.trim();
        lastActiveSqlSyncAt = lastSyncAt;
      }
    } catch {
      // ignore
    }

    return {
      ok: true,
      data,
      rowCounts,
      totalRecords,
      lastSyncAt,
      database: activeConfig.database,
      server: activeConfig.server,
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, activeConfig.password, activeConfig.host);
    return {
      ok: false,
      error: safe.message,
      diagnosis: {
        code: safe.code,
        title: 'خطا در بازیابی اطلاعات از SQL Server',
        step: 'verify_schema',
        cause: safe.message,
        solutions: ['اتصال SQL Server و سلامت جداول dbo.mizan_* را بررسی کنید.'],
        rawMessage: safe.message,
      },
    };
  }
}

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
  fallbackReason?: StorageSelectionReason,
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

  // Validate custom storage directory upfront if provided (strictly blocks C: drive)
  let customDirectory: string | null = null;
  if (rawInput.dataDirectory && rawInput.dataDirectory.trim()) {
    const dirCheck = validateNonSystemWindowsDirectory(rawInput.dataDirectory);
    if (!dirCheck.ok) {
      return { ok: false, code: 'SYSTEM_DRIVE_FORBIDDEN', error: dirCheck.error };
    }
    customDirectory = dirCheck.path;
  }

  let createdDatabase = false;
  let storageReason: StorageSelectionReason = 'server_default';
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
          appDriveLetter: getAppInstallDriveLetter(),
        });
        storageReason = preferred.reason;

        if (preferred.reason === 'blocked_system_drive') {
          return {
            ok: false,
            code: 'SYSTEM_DRIVE_FORBIDDEN',
            error: preferred.error || SYSTEM_DRIVE_FORBIDDEN_ERROR,
          };
        }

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
          await adminPool.request().query(createStmt.sqlText);
          plannedPaths = {
            dataFilePath: createStmt.dataFilePath,
            logFilePath: createStmt.logFilePath,
          };
        } else {
          // cfg.database strictly validated by /^[A-Za-z_][A-Za-z0-9_]{0,62}$/ (POSIX / non-Windows SQL host)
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
    await ensureMizanMirrorTables(nextPool).catch(() => undefined);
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
    await ensureMizanMirrorTables(pool).catch(() => undefined);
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

// ==================== Live Table Counts, Write Verification, Selective Reset & Native SQL Backup ====================

export interface SqlTableCountItem {
  tableName: string;
  rowCount: number;
  selectQuery: string;
}

const VERIFIED_TABLE_LIST: readonly string[] = [
  'invoices',
  'invoice_items',
  'journal_vouchers',
  'journal_voucher_lines',
  'treasury_transactions',
  'checks',
  'contacts',
  'products',
  'warehouse_stock',
  'inventory_vouchers',
  'inventory_voucher_items',
  'warehouse_transfers',
  'warehouse_transfer_items',
  'stock_movements',
  'financial_accounts',
  'warehouses',
  'branches',
  'users',
  'document_counters',
  'audit_logs',
  'error_logs',
  'mizan_write_verify_test',
  'mizan_invoices',
  'mizan_journal_vouchers',
  'mizan_transactions',
  'mizan_checks',
  'mizan_contacts',
  'mizan_products',
  'mizan_reminders',
  'mizan_warehouses',
  'mizan_stock_movements',
  'mizan_settings',
  'mizan_document_counters',
];

export async function getSqlTableRowCounts(): Promise<{
  ok: boolean;
  database?: string;
  server?: string;
  tables: SqlTableCountItem[];
  error?: string;
}> {
  if (!activePool || !activePool.connected || !activeConfig) {
    return {
      ok: false,
      tables: [],
      error: 'اتصال فعال به SQL Server برقرار نیست.',
    };
  }
  try {
    const res = await activePool.request().query(`
      SELECT t.name AS table_name, SUM(p.rows) AS row_count
      FROM sys.tables t
      INNER JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
      INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
      WHERE s.name = N'dbo'
      GROUP BY t.name
      ORDER BY t.name ASC;
    `);
    const map = new Map<string, number>();
    for (const r of (res.recordset || []) as Array<{ table_name?: string; row_count?: string | number }>) {
      if (!r.table_name) continue;
      map.set(String(r.table_name), Number(r.row_count ?? 0) || 0);
    }

    const tables: SqlTableCountItem[] = [];
    for (const name of VERIFIED_TABLE_LIST) {
      if (!map.has(name)) continue;
      tables.push({
        tableName: name,
        rowCount: map.get(name) ?? 0,
        selectQuery: `SELECT TOP (50) * FROM dbo.[${name}];`,
      });
    }
    return {
      ok: true,
      database: activeConfig.database,
      server: activeConfig.server,
      tables,
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, activeConfig.password, activeConfig.host);
    return { ok: false, tables: [], error: safe.message };
  }
}

export interface SqlWriteVerifyResult {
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

const VERIFY_TABLE_DDL = `
IF OBJECT_ID(N'dbo.mizan_write_verify_test', N'U') IS NULL
CREATE TABLE dbo.mizan_write_verify_test (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  test_code NVARCHAR(40) NOT NULL,
  note NVARCHAR(250) NOT NULL,
  created_by NVARCHAR(120) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);`;

export async function verifySqlDatabaseWrite(options?: {
  keepRow?: boolean;
  note?: string;
  actor?: string;
}): Promise<SqlWriteVerifyResult> {
  if (!activePool || !activePool.connected || !activeConfig) {
    return {
      ok: false,
      error: 'ابتدا اتصال به SQL Server را برقرار کنید.',
    };
  }

  const startedAt = Date.now();
  const keepRow = options?.keepRow !== false;
  const id = `verify-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const testCode = `TEST-${String(Math.floor(1000 + Math.random() * 9000))}-${String(Date.now()).slice(-4)}`;
  const note = String(options?.note || 'تست واقعی ذخیره و خواندن اطلاعات در SQL Server').trim().slice(0, 240);
  const actor = String(options?.actor || 'admin').trim().slice(0, 110);

  try {
    await activePool.request().query(VERIFY_TABLE_DDL);

    const insReq = activePool.request();
    insReq.input('id', sql.NVarChar(64), id);
    insReq.input('testCode', sql.NVarChar(40), testCode);
    insReq.input('note', sql.NVarChar(250), note);
    insReq.input('createdBy', sql.NVarChar(120), actor);
    await insReq.query(`
      INSERT INTO dbo.mizan_write_verify_test (id, test_code, note, created_by)
      VALUES (@id, @testCode, @note, @createdBy);
    `);

    const selReq = activePool.request();
    selReq.input('id', sql.NVarChar(64), id);
    const selRes = await selReq.query(`
      SELECT id, test_code, note, created_by, created_at
      FROM dbo.mizan_write_verify_test
      WHERE id = @id;
    `);
    const row = selRes.recordset[0] as
      | { id: string; test_code: string; note: string; created_by: string | null; created_at: Date | string }
      | undefined;

    if (!row) {
      return {
        ok: false,
        error: 'رکورد تستی ثبت شد اما هنگام خواندن مجدد از دیتابیس پیدا نشد.',
      };
    }

    if (!keepRow) {
      const delReq = activePool.request();
      delReq.input('id', sql.NVarChar(64), id);
      await delReq.query('DELETE FROM dbo.mizan_write_verify_test WHERE id = @id;');
    }

    const cntRes = await activePool.request().query('SELECT COUNT(1) AS cnt FROM dbo.mizan_write_verify_test;');
    const totalTestRows = Number(cntRes.recordset[0]?.cnt ?? 0) || 0;

    return {
      ok: true,
      testCode: row.test_code,
      record: {
        id: row.id,
        testCode: row.test_code,
        note: row.note,
        createdBy: row.created_by,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      },
      keptInTable: keepRow,
      database: activeConfig.database,
      tableName: 'dbo.mizan_write_verify_test',
      selectQuery: `SELECT TOP (50) * FROM dbo.mizan_write_verify_test ORDER BY created_at DESC;`,
      totalTestRows,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, activeConfig.password, activeConfig.host);
    return { ok: false, error: safe.message };
  }
}

export async function deleteSqlVerifyTestRows(): Promise<{ ok: boolean; deleted: number; error?: string }> {
  if (!activePool || !activePool.connected || !activeConfig) {
    return { ok: false, deleted: 0, error: 'اتصال فعال به SQL Server برقرار نیست.' };
  }
  try {
    const existsRes = await activePool.request().query(`
      SELECT OBJECT_ID(N'dbo.mizan_write_verify_test', N'U') AS obj_id;
    `);
    if (!existsRes.recordset[0]?.obj_id) {
      return { ok: true, deleted: 0 };
    }
    const delRes = await activePool.request().query('DELETE FROM dbo.mizan_write_verify_test;');
    const deleted = Array.isArray(delRes.rowsAffected) ? delRes.rowsAffected.reduce((a, b) => a + b, 0) : 0;
    return { ok: true, deleted };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, activeConfig.password, activeConfig.host);
    return { ok: false, deleted: 0, error: safe.message };
  }
}

// Strict whitelisted deletion order (children before parents)
const SQL_RESET_DELETE_ORDER: readonly string[] = [
  'invoice_items',
  'invoices',
  'journal_voucher_lines',
  'journal_vouchers',
  'treasury_transactions',
  'checks',
  'inventory_voucher_items',
  'inventory_vouchers',
  'warehouse_transfer_items',
  'warehouse_transfers',
  'stock_movements',
  'warehouse_stock',
  'products',
  'contacts',
  'error_logs',
  'document_counters',
];

const SQL_MIRROR_TABLES_BY_RESET_CATEGORY: Partial<Record<ResetCategoryId, readonly string[]>> = {
  invoices: ['mizan_invoices'],
  journalVouchers: ['mizan_journal_vouchers'],
  transactions: ['mizan_transactions'],
  checks: ['mizan_checks'],
  inventoryVouchers: ['mizan_inventory_vouchers'],
  warehouseTransfers: ['mizan_warehouse_transfers'],
  stockMovements: ['mizan_stock_movements'],
  stocktakingSessions: ['mizan_stocktaking_sessions'],
  cashierShifts: ['mizan_cashier_shifts'],
  productionOrders: ['mizan_production_orders'],
  productionBoms: ['mizan_production_boms'],
  wordpressOrders: ['mizan_wordpress_orders'],
  invoiceAuditLogs: ['mizan_invoice_audit_logs'],
  networkEvents: ['mizan_network_events'],
  contacts: ['mizan_contacts'],
  products: ['mizan_products'],
  financialAccounts: ['mizan_financial_accounts'],
  warehouses: ['mizan_warehouses'],
  accounts: ['mizan_accounts'],
  documentCounters: ['mizan_document_counters'],
};

const IMMUTABLE_TRIGGERS_BY_TABLE: Record<string, readonly string[]> = {
  invoices: ['TR_invoices_no_delete', 'TR_invoices_immutable'],
  journal_vouchers: ['TR_journal_vouchers_no_delete', 'TR_journal_vouchers_immutable'],
  inventory_vouchers: ['TR_inventory_vouchers_no_delete'],
  stock_movements: ['TR_stock_movements_immutable'],
};

export async function resetSelectedSqlData(
  rawCategoryIds: unknown,
  actor = 'admin'
): Promise<{
  ok: boolean;
  categories: ResetCategoryId[];
  deletedByTable: Record<string, number>;
  totalDeleted: number;
  error?: string;
}> {
  const categories = normalizeResetCategorySelection(rawCategoryIds);
  if (categories.length === 0) {
    return {
      ok: false,
      categories: [],
      deletedByTable: {},
      totalDeleted: 0,
      error: 'هیچ بخشی برای حذف انتخاب نشده است.',
    };
  }
  if (!activePool || !activePool.connected || !activeConfig) {
    return {
      ok: false,
      categories,
      deletedByTable: {},
      totalDeleted: 0,
      error: 'اتصال فعال به SQL Server برقرار نیست.',
    };
  }

  const tablesToClear = new Set<string>();
  for (const id of categories) {
    const def = RESET_CATEGORIES.find((c) => c.id === id);
    if (!def) continue;
    for (const t of def.sqlTables) tablesToClear.add(t);
  }

  const orderedTables = SQL_RESET_DELETE_ORDER.filter((t) => tablesToClear.has(t));
  const mirrorTablesToClear = new Set<string>();
  for (const id of categories) {
    const mirrorList = SQL_MIRROR_TABLES_BY_RESET_CATEGORY[id];
    if (mirrorList) {
      for (const mt of mirrorList) mirrorTablesToClear.add(mt);
    }
  }
  const orderedMirrorTables = Array.from(mirrorTablesToClear);
  if (orderedTables.length === 0 && orderedMirrorTables.length === 0) {
    return { ok: true, categories, deletedByTable: {}, totalDeleted: 0 };
  }

  const disabledTriggers: Array<{ table: string; trigger: string }> = [];
  const deletedByTable: Record<string, number> = {};
  let totalDeleted = 0;

  try {
    // Check which tables & triggers actually exist in this DB
    const tblRes = await activePool.request().query(`
      SELECT name FROM sys.tables WHERE schema_id = SCHEMA_ID(N'dbo');
    `);
    const existingTables = new Set<string>(
      ((tblRes.recordset || []) as Array<{ name?: string }>)
        .map((r) => String(r.name ?? ''))
        .filter(Boolean)
    );

    const trgRes = await activePool.request().query(`
      SELECT name FROM sys.triggers WHERE is_disabled = 0;
    `);
    const existingTriggers = new Set<string>(
      ((trgRes.recordset || []) as Array<{ name?: string }>)
        .map((r) => String(r.name ?? ''))
        .filter(Boolean)
    );

    const tx = new sql.Transaction(activePool);
    await tx.begin();
    try {
      for (const table of orderedTables) {
        if (!existingTables.has(table)) continue;
        const triggers = IMMUTABLE_TRIGGERS_BY_TABLE[table] || [];
        for (const trg of triggers) {
          if (existingTriggers.has(trg)) {
            await new sql.Request(tx).query(`DISABLE TRIGGER dbo.[${trg}] ON dbo.[${table}];`);
            disabledTriggers.push({ table, trigger: trg });
          }
        }
        const delRes = await new sql.Request(tx).query(`DELETE FROM dbo.[${table}];`);
        const count = Array.isArray(delRes.rowsAffected)
          ? delRes.rowsAffected.reduce((a, b) => a + b, 0)
          : 0;
        deletedByTable[table] = count;
        totalDeleted += count;
      }

      for (const mirrorTable of orderedMirrorTables) {
        if (!existingTables.has(mirrorTable)) continue;
        const delRes = await new sql.Request(tx).query(`DELETE FROM dbo.[${mirrorTable}];`);
        const count = Array.isArray(delRes.rowsAffected)
          ? delRes.rowsAffected.reduce((a, b) => a + b, 0)
          : 0;
        deletedByTable[mirrorTable] = count;
        totalDeleted += count;
      }

      // Re-enable all temporarily disabled immutability triggers inside the same transaction
      for (const { table, trigger } of disabledTriggers) {
        await new sql.Request(tx).query(`ENABLE TRIGGER dbo.[${trigger}] ON dbo.[${table}];`);
      }

      await tx.commit();
    } catch (innerErr) {
      await tx.rollback().catch(() => {});
      throw innerErr;
    }

    // Best-effort audit entry after commit
    if (existingTables.has('audit_logs')) {
      try {
        const logReq = activePool.request();
        logReq.input('action', sql.NVarChar(80), 'SYSTEM_SELECTIVE_RESET');
        logReq.input('entityType', sql.NVarChar(64), 'system');
        logReq.input('entityId', sql.NVarChar(128), activeConfig.database);
        logReq.input(
          'summary',
          sql.NVarChar(500),
          `خام کردن انتخابی (${categories.join(', ')}) توسط ${actor} — جمع رکوردهای حذف‌شده: ${totalDeleted}`
        );
        await logReq.query(`
          INSERT INTO dbo.audit_logs (actor_user_id, action, entity_type, entity_id, summary)
          VALUES (NULL, @action, @entityType, @entityId, @summary);
        `);
      } catch {
        // Ignore if audit log table has extra strict constraints
      }
    }

    return {
      ok: true,
      categories,
      deletedByTable,
      totalDeleted,
    };
  } catch (err) {
    // Safety net: ensure triggers are re-enabled even after unexpected failure
    for (const { table, trigger } of disabledTriggers) {
      await activePool
        .request()
        .query(`ENABLE TRIGGER dbo.[${trigger}] ON dbo.[${table}];`)
        .catch(() => {});
    }
    const safe = sanitizeSqlErrorMessage(err, activeConfig.password, activeConfig.host);
    return {
      ok: false,
      categories,
      deletedByTable,
      totalDeleted,
      error: safe.message,
    };
  }
}

export async function createNativeSqlBackup(customDirectory?: string): Promise<{
  ok: boolean;
  backupPath?: string;
  driveLetter?: string | null;
  isNonSystemDrive?: boolean;
  database?: string;
  message?: string;
  error?: string;
}> {
  if (!activePool || !activePool.connected || !activeConfig) {
    return { ok: false, error: 'اتصال فعال به SQL Server برقرار نیست.' };
  }

  let customPath: string | null = null;
  if (customDirectory && customDirectory.trim()) {
    const validated = validateNonSystemWindowsDirectory(customDirectory);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }
    customPath = validated.path;
  }

  try {
    const { drives, instanceDefaultDataPath } = await probeHostDrivesAndDefaultPath(activePool);
    const chosen = selectPreferredDataDirectory(drives, {
      folderName: 'MizanBackups',
      instanceDefaultDataPath,
      customDirectory: customPath,
      appDriveLetter: getAppInstallDriveLetter(),
    });
    if (!chosen.directory || chosen.reason === 'blocked_system_drive') {
      return { ok: false, error: chosen.error || SYSTEM_DRIVE_FORBIDDEN_ERROR };
    }
    const backupDir = chosen.directory;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeDb = activeConfig.database.replace(/[^A-Za-z0-9_]/g, '_');
    const backupPath = `${backupDir.replace(/\\+$/, '')}\\${safeDb}_${stamp}.bak`;

    try {
      const mkReq = activePool.request();
      mkReq.input('dirPath', sql.NVarChar(260), backupDir);
      await mkReq.query('EXEC master.dbo.xp_create_subdir @dirPath;');
    } catch {
      // Directory may already exist or caller lacks xp_create_subdir permission
    }

    const escapedPath = backupPath.replace(/'/g, "''");
    await activePool
      .request()
      .query(`BACKUP DATABASE [${activeConfig.database}] TO DISK = N'${escapedPath}' WITH INIT, COPY_ONLY;`);

    const msg = chosen.isNonSystemDrive
      ? `فایل پشتیبان SQL (.bak) در درایو غیر از ویندوز (${chosen.driveLetter}:) ذخیره شد: ${backupPath}`
      : `فایل پشتیبان SQL (.bak) ذخیره شد: ${backupPath}`;

    return {
      ok: true,
      backupPath,
      driveLetter: chosen.driveLetter,
      isNonSystemDrive: chosen.isNonSystemDrive,
      database: activeConfig.database,
      message: msg,
    };
  } catch (err) {
    const safe = sanitizeSqlErrorMessage(err, activeConfig.password, activeConfig.host);
    return { ok: false, error: safe.message };
  }
}
