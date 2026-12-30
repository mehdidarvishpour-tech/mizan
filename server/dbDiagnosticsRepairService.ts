import crypto from 'node:crypto';
import type sql from 'mssql';
import { SQL_COLLECTION_TABLES } from '../shared/sqlSchema.ts';
import {
  SQL_MIGRATIONS,
  computeMigrationChecksum,
  getLatestSchemaVersion,
  runSqlMigrations,
  seedCoreDefaultsIfEmpty,
} from './sqlMigrations.ts';
import { runMasterMigrations } from './masterRegistry.ts';
import { REQUIRED_SECURITY_TRIGGERS } from './sqlReadinessService.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
  verifyAuditChain,
  type ChainedAuditRecord,
} from './auditChainService.ts';
import { extractWindowsDriveLetter } from './sqlStoragePath.ts';
import {
  MIZAN_DB_STANDARD_VERSION,
  parseMizanDatabaseName,
} from '../shared/dbNamingStandard.ts';

export type DbCheckStatus = 'pass' | 'warn' | 'fail' | 'skipped_offline';

export type DbCheckCategory =
  | 'connection'
  | 'schema'
  | 'security'
  | 'tables'
  | 'data_integrity'
  | 'storage'
  | 'read_write';

export const ALLOWED_REPAIR_ACTION_IDS = [
  'run_pending_migrations',
  'reapply_security_triggers',
  'ensure_mirror_tables',
  'ensure_master_registry',
  'seed_core_defaults',
  'ensure_db_metadata',
  'backfill_accounts_and_categories',
  'test_write_read_cleanup',
] as const;

export type DbRepairActionId = (typeof ALLOWED_REPAIR_ACTION_IDS)[number];

const REPAIR_ACTION_SET = new Set<string>(ALLOWED_REPAIR_ACTION_IDS);

export function isValidRepairActionId(value: unknown): value is DbRepairActionId {
  return typeof value === 'string' && REPAIR_ACTION_SET.has(value);
}

export interface DbDiagnosticCheckItem {
  id: string;
  title: string;
  category: DbCheckCategory;
  status: DbCheckStatus;
  detail: string;
  impact?: string;
  canAutoRepair: boolean;
  repairActionId?: DbRepairActionId;
  repairLabel?: string;
  repairPreview?: string;
  isDestructive: false;
  manualGuidance?: string;
}

export interface DbDiagnosticsSummary {
  total: number;
  passed: number;
  warnings: number;
  failed: number;
  repairableCount: number;
}

export interface DbDiagnosticsReport {
  ok: boolean;
  connected: boolean;
  overallStatus: DbCheckStatus;
  databaseName: string | null;
  serverName: string | null;
  schemaVersion: number;
  latestSchemaVersion: number;
  storageDataFilePath: string | null;
  storageDriveLetter: string | null;
  checkedAt: string;
  summary: DbDiagnosticsSummary;
  repairableActionIds: DbRepairActionId[];
  checks: DbDiagnosticCheckItem[];
}

export interface DbRepairActionResult {
  actionId: DbRepairActionId;
  title: string;
  ok: boolean;
  message: string;
  durationMs: number;
}

export interface DbRepairBatchResponse {
  ok: boolean;
  status: number;
  error?: string;
  code?: string;
  executedAt: string;
  results: DbRepairActionResult[];
  auditLogged: boolean;
  report: DbDiagnosticsReport;
}

export const REPAIR_ACTION_METADATA: Record<
  DbRepairActionId,
  { title: string; label: string; preview: string }
> = {
  run_pending_migrations: {
    title: 'اجرای مهاجرت‌های عقب‌مانده اسکیما',
    label: 'اجرای مهاجرت تا آخرین نسخه',
    preview:
      'جداول، ستون‌ها، ایندکس‌ها و قیود جدید (تا نسخه v' +
      getLatestSchemaVersion() +
      ') به‌صورت کاملاً ایمن و بدون حذف یا تغییر داده‌های قبلی اضافه می‌شوند.',
  },
  reapply_security_triggers: {
    title: 'بازیابی و فعال‌سازی تریگرهای امنیتی و قفل دوره',
    label: 'فعال‌سازی مجدد تریگرها',
    preview:
      'هر یک از ۱۱ تریگر محافظ (۹ تریگر نسخه ۶ + ۲ تریگر قفل دوره مالی انبار و خزانه نسخه ۸) که غیرفعال یا حذف شده باشند، مجدداً ساخته یا فعال می‌شوند (بدون تغییر هیچ رکورد مالی).',
  },
  ensure_mirror_tables: {
    title: 'تکمیل جداول آینه‌ای و همگام‌سازی (dbo.mizan_*)',
    label: 'ساخت جداول آینه‌ای مفقود',
    preview:
      'تمام جداول مفقود همگام‌سازی (dbo.mizan_*)، جدول mizan_sync_meta و ایندکس‌های مربوطه ایجاد شده و داده‌های پایه نرمال‌شده تکمیل می‌شوند.',
  },
  ensure_master_registry: {
    title: 'ساخت جداول رجیستری مرکزی چندشرکتی',
    label: 'تکمیل جداول رجیستری مرکزی',
    preview:
      'جداول companies، company_databases و master_audit_logs در صورت نبود، به‌صورت کنترل‌شده ایجاد می‌شوند.',
  },
  seed_core_defaults: {
    title: 'ثبت مقادیر پایه و شمارنده‌های اسناد مفقود',
    label: 'تکمیل مقادیر پایه',
    preview:
      'تنها در صورت نبودن رکوردهای پایه (شعبه مرکزی، انبار مرکزی، گروه‌های کاربری مدیر/صندوق‌دار و شمارنده‌های سند)، آن‌ها را اضافه می‌کند و هیچ رکورد موجودی را بازنویسی نمی‌کند.',
  },
  ensure_db_metadata: {
    title: 'ایجاد یا به‌روزرسانی متادیتای استاندارد دیتابیس',
    label: 'به‌روزرسانی متادیتا',
    preview:
      'جدول dbo.mizan_db_metadata بررسی و شماره نسخه استاندارد و نسخه اسکیما به‌روزرسانی می‌شود.',
  },
  backfill_accounts_and_categories: {
    title: 'همگام‌سازی غیرمخرب کدینگ حساب‌ها و گروه کالا',
    label: 'انتقال کدینگ و گروه کالا',
    preview:
      'رکوردهای مفقود کدینگ حسابداری را از dbo.mizan_accounts به جدول رابطه‌ای dbo.accounts منتقل می‌کند، گروه‌های کالا را از dbo.products.category در dbo.product_categories می‌سازد و category_id خالی کالاها را متصل می‌کند (بدون حذف یا بازنویسی هیچ رکورد قبلی).',
  },
  test_write_read_cleanup: {
    title: 'تست زنده نوشتن، خواندن و حذف ایمن',
    label: 'اجرای تست نوشتن/خواندن',
    preview:
      'یک رکورد کاملاً ایزوله در جدول dbo.mizan_write_verify_test ثبت، بازخوانی و بلافاصله حذف می‌شود تا سلامت دسترسی نوشتن و خواندن تأیید گردد.',
  },
};

export const REQUIRED_V7_TABLES = [
  'pending_deletions',
  'user_activity_logs',
  'invoice_returns',
  'report_templates',
] as const;

export const REQUIRED_V8_TABLES = [
  'accounts',
  'product_categories',
  'warehouse_locations',
  'invoice_return_items',
  'cashier_shifts',
  'stocktaking_sessions',
  'stocktaking_lines',
  'invoice_audit_logs',
  'production_boms',
  'production_orders',
] as const;

export const REQUIRED_V8_PERIOD_LOCK_TRIGGERS = [
  'TR_inventory_vouchers_period_lock',
  'TR_treasury_transactions_period_lock',
] as const;

export const REQUIRED_V8_COLUMN_SPECS: ReadonlyArray<{ table: string; column: string }> = [
  { table: 'products', column: 'category_id' },
  { table: 'warehouses', column: 'valuation_method' },
  { table: 'branches', column: 'manager_name' },
  { table: 'contacts', column: 'detail_account_code' },
  { table: 'contacts', column: 'customer_tier' },
  { table: 'contacts', column: 'notes' },
  { table: 'financial_accounts', column: 'card_number' },
  { table: 'financial_accounts', column: 'terminal_id' },
  { table: 'financial_accounts', column: 'branch_id' },
  { table: 'financial_accounts', column: 'account_code' },
  { table: 'invoices', column: 'payment_method' },
  { table: 'invoices', column: 'financial_account_id' },
  { table: 'invoices', column: 'cashier_id' },
  { table: 'invoices', column: 'screen_mode' },
  { table: 'invoices', column: 'table_number' },
  { table: 'invoice_returns', column: 'branch_id' },
  { table: 'invoice_returns', column: 'fiscal_period_id' },
  { table: 'invoice_returns', column: 'settlement_mode' },
  { table: 'invoice_returns', column: 'refund_method' },
  { table: 'treasury_transactions', column: 'payment_method' },
  { table: 'treasury_transactions', column: 'reference_number' },
  { table: 'treasury_transactions', column: 'linked_check_id' },
  { table: 'treasury_transactions', column: 'journal_voucher_id' },
  { table: 'treasury_transactions', column: 'branch_id' },
  { table: 'treasury_transactions', column: 'fiscal_period_id' },
  { table: 'checks', column: 'sayad_id' },
  { table: 'checks', column: 'check_format' },
  { table: 'checks', column: 'digital_auth_code' },
  { table: 'checks', column: 'account_number' },
  { table: 'checks', column: 'endorsed_to' },
  { table: 'checks', column: 'financial_account_id' },
  { table: 'checks', column: 'linked_transaction_id' },
  { table: 'checks', column: 'linked_invoice_id' },
  { table: 'checks', column: 'journal_voucher_id' },
  { table: 'checks', column: 'branch_id' },
  { table: 'checks', column: 'fiscal_period_id' },
  { table: 'checks', column: 'is_opening' },
  { table: 'checks', column: 'approval_status' },
  { table: 'journal_vouchers', column: 'branch_id' },
  { table: 'journal_voucher_lines', column: 'account_id' },
  { table: 'journal_voucher_lines', column: 'contact_id' },
  { table: 'journal_voucher_lines', column: 'branch_id' },
  { table: 'journal_voucher_lines', column: 'warehouse_id' },
  { table: 'inventory_vouchers', column: 'branch_id' },
  { table: 'inventory_vouchers', column: 'fiscal_period_id' },
];

export const REQUIRED_MASTER_TABLES = [
  'companies',
  'company_databases',
  'master_audit_logs',
] as const;

export interface AppliedMigrationSnapshot {
  version: number;
  name: string;
  checksum: string;
}

export interface DbDiagnosticsProbe {
  databaseName: string | null;
  serverName: string | null;
  ping(): Promise<{ ok: boolean; latencyMs: number; serverVersion?: string }>;
  getAppliedMigrations(): Promise<AppliedMigrationSnapshot[]>;
  getCurrentSqlLogin(): Promise<string>;
  getTriggers(): Promise<Array<{ name: string; isDisabled: boolean }>>;
  getExistingTables(): Promise<string[]>;
  getCoreDefaultsStatus(): Promise<{
    hasBranch: boolean;
    hasWarehouse: boolean;
    hasAdminGroup: boolean;
    hasCounters: boolean;
  }>;
  getDbMetadataStatus(): Promise<{ exists: boolean; schemaVersion: number | null }>;
  getDataFilePath(): Promise<string | null>;
  getUnbalancedVoucherCount(): Promise<number | null>;
  getAuditRecords(): Promise<ChainedAuditRecord[]>;
  getMissingV8Columns?(): Promise<string[]>;
  getAuditRelationalStats?(): Promise<{
    accountsCount: number;
    mizanAccountsCount: number;
    categoriesCount: number;
    productsMissingCategoryId: number;
    orphanReturnsCount: number;
    orphanInvoiceFiscalPeriods: number;
    orphanJournalFiscalPeriods: number;
  }>;
}

export interface DbRepairExecutor {
  runPendingMigrations(): Promise<{ currentVersion: number; appliedCount: number }>;
  reapplySecurityTriggers(): Promise<{ restored: string[]; enabled: string[] }>;
  ensureMirrorTables(): Promise<{ tableCount: number }>;
  ensureMasterRegistry(): Promise<{ appliedCount: number }>;
  seedCoreDefaults(): Promise<{ seeded: string[] }>;
  ensureDbMetadata(schemaVersion: number): Promise<void>;
  backfillAccountsAndCategories?(): Promise<{
    accountsInserted: number;
    categoriesCreated: number;
    productsLinked: number;
  }>;
  testWriteReadCleanup(): Promise<{ latencyMs: number; testCode: string }>;
  recordRepairAudit?(entry: {
    actorUserId: string | null;
    actorName: string;
    clientId?: string;
    ipAddress?: string;
    summary: string;
    beforeJson: string;
    afterJson: string;
  }): Promise<boolean>;
}

function summarizeChecks(checks: DbDiagnosticCheckItem[]): {
  summary: DbDiagnosticsSummary;
  repairableActionIds: DbRepairActionId[];
  overallStatus: DbCheckStatus;
} {
  let passed = 0;
  let warnings = 0;
  let failed = 0;
  const repairableSet = new Set<DbRepairActionId>();

  for (const c of checks) {
    if (c.status === 'pass') passed += 1;
    else if (c.status === 'warn') warnings += 1;
    else if (c.status === 'fail') failed += 1;
    if (c.canAutoRepair && c.repairActionId && c.status !== 'pass') {
      repairableSet.add(c.repairActionId);
    }
  }

  const overallStatus: DbCheckStatus =
    checks.length > 0 && checks.every((c) => c.status === 'skipped_offline')
      ? 'skipped_offline'
      : failed > 0
        ? 'fail'
        : warnings > 0
          ? 'warn'
          : 'pass';

  return {
    summary: {
      total: checks.length,
      passed,
      warnings,
      failed,
      repairableCount: repairableSet.size,
    },
    repairableActionIds: Array.from(repairableSet),
    overallStatus,
  };
}

/**
 * Runs a comprehensive, strictly non-destructive diagnostic suite against the connected SQL Server database.
 */
export async function runLiveDbDiagnostics(
  probe: DbDiagnosticsProbe | null
): Promise<DbDiagnosticsReport> {
  const checkedAt = new Date().toISOString();
  const latestSchemaVersion = getLatestSchemaVersion();

  if (!probe) {
    const checks: DbDiagnosticCheckItem[] = [
      {
        id: 'connection',
        title: 'اتصال فعال به پایگاه داده SQL Server',
        category: 'connection',
        status: 'skipped_offline',
        detail: 'در حال حاضر هیچ اتصال فعالی به SQL Server برقرار نیست.',
        impact: 'آزمایش و اصلاح خودکار دیتابیس فقط پس از برقراری اتصال فعال به SQL Server امکان‌پذیر است.',
        canAutoRepair: false,
        isDestructive: false,
        manualGuidance:
          'ابتدا از بخش «اتصال سرور / تنظیمات SQL Server» به پایگاه داده متصل شوید و سپس «اجرای تست کامل» را بزنید.',
      },
    ];
    const { summary, repairableActionIds, overallStatus } = summarizeChecks(checks);
    return {
      ok: false,
      connected: false,
      overallStatus,
      databaseName: null,
      serverName: null,
      schemaVersion: 0,
      latestSchemaVersion,
      storageDataFilePath: null,
      storageDriveLetter: null,
      checkedAt,
      summary,
      repairableActionIds,
      checks,
    };
  }

  const checks: DbDiagnosticCheckItem[] = [];
  let schemaVersion = 0;
  let storageDataFilePath: string | null = null;
  let storageDriveLetter: string | null = null;

  // 1. Live Connection & Ping
  try {
    const pingRes = await probe.ping();
    checks.push({
      id: 'connection',
      title: 'اتصال زنده و زمان پاسخ SQL Server',
      category: 'connection',
      status: pingRes.ok ? (pingRes.latencyMs > 1500 ? 'warn' : 'pass') : 'fail',
      detail: pingRes.ok
        ? `ارتباط فعال است (پاسخ در ${pingRes.latencyMs} میلی‌ثانیه${pingRes.serverVersion ? ` · نسخه ${pingRes.serverVersion}` : ''}).`
        : 'پاسخ سالم از سرور SQL دریافت نشد.',
      impact: pingRes.ok ? undefined : 'ارتباط بین برنامه و پایگاه داده ناپایدار است.',
      canAutoRepair: false,
      isDestructive: false,
      manualGuidance: pingRes.ok
        ? undefined
        : 'سرویس SQL Server، شبکه و فایروال پورت SQL را بررسی کنید.',
    });
  } catch (err) {
    checks.push({
      id: 'connection',
      title: 'اتصال زنده و زمان پاسخ SQL Server',
      category: 'connection',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'خطا در برقراری ارتباط با SQL Server.',
      canAutoRepair: false,
      isDestructive: false,
      manualGuidance: 'وضعیت سرویس SQL Server و تنظیمات اتصال را بررسی کنید.',
    });
  }

  // 2. Migrations & Checksums
  try {
    const applied = await probe.getAppliedMigrations();
    const appliedMap = new Map(applied.map((a) => [a.version, a]));
    schemaVersion = applied.reduce((max, a) => Math.max(max, a.version), 0);
    const missingVersions = SQL_MIGRATIONS.filter((m) => !appliedMap.has(m.version)).map((m) => m.version);
    const checksumMismatch: number[] = [];

    for (const def of SQL_MIGRATIONS) {
      const rec = appliedMap.get(def.version);
      if (rec && rec.checksum.trim() !== computeMigrationChecksum(def)) {
        checksumMismatch.push(def.version);
      }
    }

    checks.push({
      id: 'schema_version',
      title: 'نسخه ساختار دیتابیس و مهاجرت‌ها (Migrations)',
      category: 'schema',
      status: missingVersions.length === 0 && schemaVersion >= latestSchemaVersion ? 'pass' : 'fail',
      detail:
        missingVersions.length === 0
          ? `تمام مهاجرت‌ها تا نسخه v${schemaVersion} اجرا شده‌اند.`
          : `نسخه فعلی: v${schemaVersion} · نسخه‌های اجرا‌نشده: ${missingVersions.map((v) => `v${v}`).join('، ')}`,
      impact:
        missingVersions.length === 0
          ? undefined
          : 'برخی جداول یا قابلیت‌های جدید (مانند حذف دو‌مرحله‌ای، گزارش‌ساز SQL یا مانیتورینگ کاربران) هنوز در دیتابیس ساخته نشده‌اند.',
      canAutoRepair: missingVersions.length > 0,
      repairActionId: 'run_pending_migrations',
      repairLabel: REPAIR_ACTION_METADATA.run_pending_migrations.label,
      repairPreview: REPAIR_ACTION_METADATA.run_pending_migrations.preview,
      isDestructive: false,
    });

    if (checksumMismatch.length > 0) {
      checks.push({
        id: 'schema_checksum',
        title: 'راستی‌آزمایی امضای مهاجرت‌های قبلی (Checksum)',
        category: 'schema',
        status: 'warn',
        detail: `مغایرت Checksum در مهاجرت‌های: ${checksumMismatch.map((v) => `v${v}`).join('، ')}`,
        impact: 'احتمالاً فایل‌های مهاجرت یا رکورد جدول schema_migrations پس از اجرا تغییر کرده‌اند.',
        canAutoRepair: false,
        isDestructive: false,
        manualGuidance:
          'از نسخه پشتیبان مطمئن شوید و قبل از ارتقای بعدی، وضعیت جدول dbo.schema_migrations را با پشتیبانی فنی بررسی کنید.',
      });
    } else {
      checks.push({
        id: 'schema_checksum',
        title: 'راستی‌آزمایی امضای مهاجرت‌های قبلی (Checksum)',
        category: 'schema',
        status: 'pass',
        detail: `امضای SHA-256 تمام ${applied.length} مهاجرت ثبت‌شده با کد برنامه مطابقت دارد.`,
        canAutoRepair: false,
        isDestructive: false,
      });
    }
  } catch (err) {
    checks.push({
      id: 'schema_version',
      title: 'نسخه ساختار دیتابیس و مهاجرت‌ها (Migrations)',
      category: 'schema',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'خواندن جدول dbo.schema_migrations ناموفق بود.',
      impact: 'ساختار پایه مهاجرت‌ها در دیتابیس یافت نشد یا ناقص است.',
      canAutoRepair: true,
      repairActionId: 'run_pending_migrations',
      repairLabel: REPAIR_ACTION_METADATA.run_pending_migrations.label,
      repairPreview: REPAIR_ACTION_METADATA.run_pending_migrations.preview,
      isDestructive: false,
    });
  }

  // 3. Existing Tables (v7 tables, mirror tables, master registry)
  let existingTablesLower = new Set<string>();
  try {
    const tables = await probe.getExistingTables();
    existingTablesLower = new Set(tables.map((t) => t.toLowerCase()));

    const missingV7 = REQUIRED_V7_TABLES.filter((t) => !existingTablesLower.has(t));
    checks.push({
      id: 'v7_tables',
      title: 'جداول کنترل حذف دومرحله‌ای، مانیتورینگ، برگشت و گزارش‌ساز (v7)',
      category: 'tables',
      status: missingV7.length === 0 ? 'pass' : 'fail',
      detail:
        missingV7.length === 0
          ? `تمام ${REQUIRED_V7_TABLES.length} جدول نسخه ۷ موجود هستند.`
          : `جداول مفقود: ${missingV7.join('، ')}`,
      impact:
        missingV7.length === 0
          ? undefined
          : 'ذخیره قالب‌های گزارش‌ساز یا ثبت سوابق حذف دو‌مرحله‌ای و برگشت‌ها در SQL انجام نمی‌شود.',
      canAutoRepair: missingV7.length > 0,
      repairActionId: 'run_pending_migrations',
      repairLabel: REPAIR_ACTION_METADATA.run_pending_migrations.label,
      repairPreview: REPAIR_ACTION_METADATA.run_pending_migrations.preview,
      isDestructive: false,
    });

    const missingV8Tables = REQUIRED_V8_TABLES.filter((t) => !existingTablesLower.has(t));
    checks.push({
      id: 'v8_tables',
      title: 'جداول رابطه‌ای گزارش‌گیری (ممیزی PROMPT 02 — v8)',
      category: 'tables',
      status: missingV8Tables.length === 0 ? 'pass' : 'fail',
      detail:
        missingV8Tables.length === 0
          ? `تمام ${REQUIRED_V8_TABLES.length} جدول رابطه‌ای نسخه ۸ (کدینگ حساب‌ها، گروه کالا، لوکیشن انبار، اقلام برگشتی، شیفت، انبارگردانی، لاگ فاکتور و تولید) موجود هستند.`
          : `${missingV8Tables.length} جدول مفقود: ${missingV8Tables.join('، ')}`,
      impact:
        missingV8Tables.length === 0
          ? undefined
          : 'گزارش‌های تحلیلی و دفاتر رسمی SQL (کل/معین/تفصیلی، گروه کالا، برگشتی، شیفت و انبارگردانی) فاقد جدول رابطه‌ای مستقل هستند.',
      canAutoRepair: missingV8Tables.length > 0,
      repairActionId: 'run_pending_migrations',
      repairLabel: REPAIR_ACTION_METADATA.run_pending_migrations.label,
      repairPreview: REPAIR_ACTION_METADATA.run_pending_migrations.preview,
      isDestructive: false,
    });

    if (probe.getMissingV8Columns) {
      try {
        const missingCols = await probe.getMissingV8Columns();
        checks.push({
          id: 'v8_columns',
          title: 'ستون‌های تحلیلی خزانه، چک دیجیتال/صیاد، فاکتور و آرتیکل (v8)',
          category: 'schema',
          status: missingCols.length === 0 ? 'pass' : 'fail',
          detail:
            missingCols.length === 0
              ? `هر ${REQUIRED_V8_COLUMN_SPECS.length} ستون تکمیلی ممیزی در جداول رابطه‌ای موجود هستند.`
              : `${missingCols.length} ستون مفقود: ${missingCols.slice(0, 8).join('، ')}${missingCols.length > 8 ? ' و…' : ''}`,
          impact:
            missingCols.length === 0
              ? undefined
              : 'گزارش‌گیری تفصیلی بر اساس روش پرداخت، صیاد/چک دیجیتال، شعبه، دوره مالی و تفصیلی در ردیف سند محدود می‌شود.',
          canAutoRepair: missingCols.length > 0,
          repairActionId: 'run_pending_migrations',
          repairLabel: REPAIR_ACTION_METADATA.run_pending_migrations.label,
          repairPreview: REPAIR_ACTION_METADATA.run_pending_migrations.preview,
          isDestructive: false,
        });
      } catch (err) {
        checks.push({
          id: 'v8_columns',
          title: 'ستون‌های تحلیلی خزانه، چک دیجیتال/صیاد، فاکتور و آرتیکل (v8)',
          category: 'schema',
          status: 'warn',
          detail: err instanceof Error ? err.message : 'بررسی ستون‌های نسخه ۸ ناموفق بود.',
          canAutoRepair: true,
          repairActionId: 'run_pending_migrations',
          repairLabel: REPAIR_ACTION_METADATA.run_pending_migrations.label,
          repairPreview: REPAIR_ACTION_METADATA.run_pending_migrations.preview,
          isDestructive: false,
        });
      }
    }

    const missingMirror: string[] = [];
    if (!existingTablesLower.has('mizan_sync_meta')) missingMirror.push('mizan_sync_meta');
    for (const def of SQL_COLLECTION_TABLES) {
      if (!existingTablesLower.has(def.tableName.toLowerCase())) {
        missingMirror.push(def.tableName);
      }
    }
    checks.push({
      id: 'mirror_tables',
      title: 'جداول آینه‌ای و همگام‌سازی (dbo.mizan_*)',
      category: 'tables',
      status: missingMirror.length === 0 ? 'pass' : 'fail',
      detail:
        missingMirror.length === 0
          ? `هر ${SQL_COLLECTION_TABLES.length + 1} جدول همگام‌سازی موجود است.`
          : `${missingMirror.length} جدول مفقود است: ${missingMirror.slice(0, 6).join('، ')}${missingMirror.length > 6 ? ' و…' : ''}`,
      impact:
        missingMirror.length === 0
          ? undefined
          : 'همگام‌سازی لحظه‌ای اطلاعات بین برنامه و SQL Server ممکن است ناقص شود.',
      canAutoRepair: missingMirror.length > 0,
      repairActionId: 'ensure_mirror_tables',
      repairLabel: REPAIR_ACTION_METADATA.ensure_mirror_tables.label,
      repairPreview: REPAIR_ACTION_METADATA.ensure_mirror_tables.preview,
      isDestructive: false,
    });

    const missingMaster = REQUIRED_MASTER_TABLES.filter((t) => !existingTablesLower.has(t));
    checks.push({
      id: 'master_registry',
      title: 'جداول رجیستری مرکزی چندشرکتی',
      category: 'tables',
      status: missingMaster.length === 0 ? 'pass' : 'warn',
      detail:
        missingMaster.length === 0
          ? 'تمام جداول رجیستری مرکزی شرکت‌ها آماده هستند.'
          : `جداول ساخته‌نشده: ${missingMaster.join('، ')}`,
      impact:
        missingMaster.length === 0
          ? undefined
          : 'مدیریت چندین شرکت/دیتابیس مستقل از داخل برنامه نیاز به این جداول دارد.',
      canAutoRepair: missingMaster.length > 0,
      repairActionId: 'ensure_master_registry',
      repairLabel: REPAIR_ACTION_METADATA.ensure_master_registry.label,
      repairPreview: REPAIR_ACTION_METADATA.ensure_master_registry.preview,
      isDestructive: false,
    });
  } catch (err) {
    checks.push({
      id: 'tables_probe',
      title: 'بررسی فهرست جداول دیتابیس',
      category: 'tables',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'خطا در خواندن فهرست جداول SQL Server.',
      canAutoRepair: false,
      isDestructive: false,
    });
  }

  // 4. Security Triggers (9 triggers from Migration v6)
  try {
    const triggers = await probe.getTriggers();
    const enabledSet = new Set(triggers.filter((t) => !t.isDisabled).map((t) => t.name.toLowerCase()));
    const disabledList = REQUIRED_SECURITY_TRIGGERS.filter((name) =>
      triggers.some((t) => t.name.toLowerCase() === name.toLowerCase() && t.isDisabled)
    );
    const missingList = REQUIRED_SECURITY_TRIGGERS.filter(
      (name) => !enabledSet.has(name.toLowerCase()) && !disabledList.includes(name)
    );
    const allOk = disabledList.length === 0 && missingList.length === 0;
    const parts: string[] = [];
    if (missingList.length > 0) parts.push(`مفقود: ${missingList.join('، ')}`);
    if (disabledList.length > 0) parts.push(`غیرفعال: ${disabledList.join('، ')}`);

    checks.push({
      id: 'security_triggers',
      title: 'تریگرهای محافظ حذف و ویرایش اسناد قطعی',
      category: 'security',
      status: allOk ? 'pass' : 'fail',
      detail: allOk
        ? `هر ${REQUIRED_SECURITY_TRIGGERS.length} تریگر محافظ فعال هستند.`
        : parts.join(' | '),
      impact: allOk
        ? undefined
        : 'امکان حذف یا ویرایش مستقیم اسناد قطعی یا گزارش ممیزی در سطح دیتابیس باز خواهد ماند.',
      canAutoRepair: !allOk,
      repairActionId: 'reapply_security_triggers',
      repairLabel: REPAIR_ACTION_METADATA.reapply_security_triggers.label,
      repairPreview: REPAIR_ACTION_METADATA.reapply_security_triggers.preview,
      isDestructive: false,
    });

    const v8MissingLock = REQUIRED_V8_PERIOD_LOCK_TRIGGERS.filter(
      (name) => !enabledSet.has(name.toLowerCase())
    );
    const v8DisabledLock = REQUIRED_V8_PERIOD_LOCK_TRIGGERS.filter((name) =>
      triggers.some((t) => t.name.toLowerCase() === name.toLowerCase() && t.isDisabled)
    );
    const v8LockOk = v8MissingLock.length === 0 && v8DisabledLock.length === 0;
    checks.push({
      id: 'v8_period_lock_triggers',
      title: 'تریگرهای قفل دوره مالی انبار و خزانه‌داری (v8)',
      category: 'security',
      status: v8LockOk ? 'pass' : 'fail',
      detail: v8LockOk
        ? `هر ${REQUIRED_V8_PERIOD_LOCK_TRIGGERS.length} تریگر قفل دوره مالی انبار و خزانه‌داری فعال هستند.`
        : `تریگر مفقود یا غیرفعال: ${Array.from(new Set([...v8MissingLock, ...v8DisabledLock])).join('، ')}`,
      impact: v8LockOk
        ? undefined
        : 'امکان ثبت حواله انبار یا تراکنش خزانه در دوره مالی بسته‌شده باز می‌ماند.',
      canAutoRepair: !v8LockOk,
      repairActionId: 'reapply_security_triggers',
      repairLabel: REPAIR_ACTION_METADATA.reapply_security_triggers.label,
      repairPreview: REPAIR_ACTION_METADATA.reapply_security_triggers.preview,
      isDestructive: false,
    });
  } catch (err) {
    checks.push({
      id: 'security_triggers',
      title: 'تریگرهای محافظ حذف و ویرایش اسناد قطعی',
      category: 'security',
      status: 'warn',
      detail: err instanceof Error ? err.message : 'بررسی تریگرها ناموفق بود.',
      canAutoRepair: true,
      repairActionId: 'reapply_security_triggers',
      repairLabel: REPAIR_ACTION_METADATA.reapply_security_triggers.label,
      repairPreview: REPAIR_ACTION_METADATA.reapply_security_triggers.preview,
      isDestructive: false,
    });
  }

  // 5. Least Privilege SQL Login (no `sa`)
  try {
    const login = String((await probe.getCurrentSqlLogin()) || '').trim();
    const isSa = login.toLowerCase() === 'sa';
    checks.push({
      id: 'least_privilege_login',
      title: 'کاربر کم‌دسترس SQL (عدم استفاده از sa)',
      category: 'security',
      status: isSa ? 'warn' : 'pass',
      detail: isSa
        ? 'اتصال فعلی با کاربر پرقدرت sa برقرار است.'
        : `کاربر متصل: ${login || 'نامشخص'}`,
      impact: isSa ? 'استفاده دائمی از حساب sa ریسک امنیتی و حذف ناخواسته را افزایش می‌دهد.' : undefined,
      canAutoRepair: false,
      isDestructive: false,
      manualGuidance: isSa
        ? 'در SQL Server یک کاربر اختصاصی (مثلاً mizan_app) با دسترسی فقط روی این دیتابیس بسازید و تنظیمات اتصال را به آن تغییر دهید.'
        : undefined,
    });
  } catch (err) {
    checks.push({
      id: 'least_privilege_login',
      title: 'کاربر کم‌دسترس SQL (عدم استفاده از sa)',
      category: 'security',
      status: 'warn',
      detail: err instanceof Error ? err.message : 'خواندن نام کاربری SQL ناموفق بود.',
      canAutoRepair: false,
      isDestructive: false,
    });
  }

  // 6. Core Defaults & Counters
  try {
    const defaults = await probe.getCoreDefaultsStatus();
    const missingItems: string[] = [];
    if (!defaults.hasBranch) missingItems.push('شعبه مرکزی');
    if (!defaults.hasWarehouse) missingItems.push('انبار مرکزی');
    if (!defaults.hasAdminGroup) missingItems.push('گروه مدیر سیستم');
    if (!defaults.hasCounters) missingItems.push('شمارنده اسناد');
    checks.push({
      id: 'core_defaults',
      title: 'داده‌های پایه و شمارنده اسناد',
      category: 'data_integrity',
      status: missingItems.length === 0 ? 'pass' : 'fail',
      detail:
        missingItems.length === 0
          ? 'شعبه، انبار پیش‌فرض، گروه مدیر و شمارنده‌های اسناد موجود هستند.'
          : `موارد مفقود: ${missingItems.join('، ')}`,
      impact:
        missingItems.length === 0
          ? undefined
          : 'ممکن است ثبت فاکتور جدید یا صدور حواله و رسید با خطای ارجاع مواجه شود.',
      canAutoRepair: missingItems.length > 0,
      repairActionId: 'seed_core_defaults',
      repairLabel: REPAIR_ACTION_METADATA.seed_core_defaults.label,
      repairPreview: REPAIR_ACTION_METADATA.seed_core_defaults.preview,
      isDestructive: false,
    });
  } catch (err) {
    checks.push({
      id: 'core_defaults',
      title: 'داده‌های پایه و شمارنده اسناد',
      category: 'data_integrity',
      status: 'warn',
      detail: err instanceof Error ? err.message : 'بررسی داده‌های پایه ناموفق بود.',
      canAutoRepair: true,
      repairActionId: 'seed_core_defaults',
      repairLabel: REPAIR_ACTION_METADATA.seed_core_defaults.label,
      repairPreview: REPAIR_ACTION_METADATA.seed_core_defaults.preview,
      isDestructive: false,
    });
  }

  // 7. Database Metadata
  try {
    const meta = await probe.getDbMetadataStatus();
    const outOfSync = !meta.exists || (meta.schemaVersion ?? 0) < schemaVersion;
    checks.push({
      id: 'db_metadata',
      title: 'متادیتای استاندارد دیتابیس (mizan_db_metadata)',
      category: 'schema',
      status: outOfSync ? 'warn' : 'pass',
      detail: !meta.exists
        ? 'جدول متادیتای استاندارد دیتابیس هنوز ساخته نشده است.'
        : outOfSync
          ? `نسخه ثبت‌شده در متادیتا (v${meta.schemaVersion ?? 0}) عقب‌تر از نسخه اسکیما (v${schemaVersion}) است.`
          : `متادیتا همگام با استاندارد ${MIZAN_DB_STANDARD_VERSION} و نسخه اسکیما v${meta.schemaVersion} است.`,
      canAutoRepair: outOfSync,
      repairActionId: 'ensure_db_metadata',
      repairLabel: REPAIR_ACTION_METADATA.ensure_db_metadata.label,
      repairPreview: REPAIR_ACTION_METADATA.ensure_db_metadata.preview,
      isDestructive: false,
    });
  } catch (err) {
    checks.push({
      id: 'db_metadata',
      title: 'متادیتای استاندارد دیتابیس (mizan_db_metadata)',
      category: 'schema',
      status: 'warn',
      detail: err instanceof Error ? err.message : 'بررسی متادیتا ناموفق بود.',
      canAutoRepair: true,
      repairActionId: 'ensure_db_metadata',
      repairLabel: REPAIR_ACTION_METADATA.ensure_db_metadata.label,
      repairPreview: REPAIR_ACTION_METADATA.ensure_db_metadata.preview,
      isDestructive: false,
    });
  }

  // 8. Storage Drive Policy (Non-C:)
  try {
    storageDataFilePath = await probe.getDataFilePath();
    storageDriveLetter = extractWindowsDriveLetter(storageDataFilePath);
    const isCDrive = storageDriveLetter === 'C';
    checks.push({
      id: 'storage_drive',
      title: 'محل ذخیره فایل دیتابیس (درایو غیر از C:)',
      category: 'storage',
      status: !storageDataFilePath ? 'pass' : isCDrive ? 'warn' : 'pass',
      detail: !storageDataFilePath
        ? 'مسیر فایل در سرور غیرویندوزی یا نامشخص است.'
        : isCDrive
          ? `هشدار: فایل دیتابیس روی درایو ویندوز (C:) قرار دارد: ${storageDataFilePath}`
          : `دیتابیس با امنیت روی درایو ${storageDriveLetter}: ذخیره شده است: ${storageDataFilePath}`,
      impact: isCDrive ? 'در صورت خرابی یا نصب مجدد ویندوز، فایل‌های درایو C: در معرض خطر قرار می‌گیرند.' : undefined,
      canAutoRepair: false,
      isDestructive: false,
      manualGuidance: isCDrive
        ? 'انتقال فایل‌های .mdf/.ldf به‌صورت خودکار انجام نمی‌شود؛ پس از گرفتن نسخه پشتیبان، دیتابیس را به درایو نرم‌افزار (غیر از C:) منتقل کنید.'
        : undefined,
    });
  } catch {
    checks.push({
      id: 'storage_drive',
      title: 'محل ذخیره فایل دیتابیس (درایو غیر از C:)',
      category: 'storage',
      status: 'pass',
      detail: 'دسترسی مشاهده مسیر فیزیکی فایل‌ها برای این کاربر SQL محدود است.',
      canAutoRepair: false,
      isDestructive: false,
    });
  }

  // 9. Unbalanced Journal Vouchers in SQL
  try {
    const unbalanced = await probe.getUnbalancedVoucherCount();
    if (unbalanced !== null) {
      checks.push({
        id: 'unbalanced_vouchers',
        title: 'کنترل تراز بدهکار و بستانکار اسناد در SQL',
        category: 'data_integrity',
        status: unbalanced === 0 ? 'pass' : 'fail',
        detail:
          unbalanced === 0
            ? 'تمام اسناد حسابداری ثبت‌شده در SQL کاملاً تراز هستند.'
            : `${unbalanced} سند حسابداری نامتراز در جدول dbo.journal_vouchers یافت شد.`,
        impact:
          unbalanced === 0
            ? undefined
            : 'اسناد نامتراز گزارش ترازنامه و تراز آزمایشی را دچار اختلاف می‌کنند.',
        canAutoRepair: false,
        isDestructive: false,
        manualGuidance:
          unbalanced === 0
            ? undefined
            : 'برای حفظ اعتبار حسابداری، اسناد قطعی به‌صورت خودکار ویرایش نمی‌شوند؛ از دفتر اسناد یا بخش سند اصلاحی/معکوس بررسی کنید.',
      });
    }
  } catch {
    // skip if table missing (already reported by schema check)
  }

  // 10. Audit Hash-Chain Integrity
  try {
    const audits = await probe.getAuditRecords();
    const chain = verifyAuditChain(audits);
    checks.push({
      id: 'audit_chain',
      title: 'یکپارچگی زنجیره هش ممیزی (SHA-256)',
      category: 'security',
      status: chain.ok ? 'pass' : 'fail',
      detail: chain.ok
        ? `زنجیره ممیزی سالم است (${chain.checkedCount} رکورد بررسی شد).`
        : `گسست زنجیره در اندیس ${chain.brokenAtIndex ?? '?'} (${chain.reason || 'HASH_MISMATCH'}).`,
      impact: chain.ok ? undefined : 'نشانه دستکاری مستقیم یا حذف خارج از سیستم در گزارش‌های ممیزی است.',
      canAutoRepair: false,
      isDestructive: false,
      manualGuidance: chain.ok
        ? undefined
        : 'فوراً دسترسی SQL را محدود کرده و گزارش ممیزی را با نسخه پشتیبان قبلی مقایسه کنید.',
    });
  } catch (err) {
    checks.push({
      id: 'audit_chain',
      title: 'یکپارچگی زنجیره هش ممیزی (SHA-256)',
      category: 'security',
      status: 'warn',
      detail: err instanceof Error ? err.message : 'بررسی زنجیره ممیزی ناموفق بود.',
      canAutoRepair: false,
      isDestructive: false,
    });
  }

  // 11. Audit Relational Data Backfill & Orphan References (PROMPT 02)
  if (probe.getAuditRelationalStats) {
    try {
      const stats = await probe.getAuditRelationalStats();
      const needsAccountsBackfill = stats.mizanAccountsCount > 0 && stats.accountsCount === 0;
      const needsCategoriesBackfill = stats.productsMissingCategoryId > 0;
      const needsBackfill = needsAccountsBackfill || needsCategoriesBackfill;
      const backfillParts: string[] = [];
      if (needsAccountsBackfill) {
        backfillParts.push(`کدینگ حساب‌ها: ${stats.mizanAccountsCount} رکورد در mizan_accounts ولی ۰ رکورد در dbo.accounts`);
      }
      if (needsCategoriesBackfill) {
        backfillParts.push(`${stats.productsMissingCategoryId} کالا بدون category_id`);
      }

      checks.push({
        id: 'accounts_and_categories_backfill',
        title: 'همگام‌سازی کدینگ حساب‌ها (dbo.accounts) و گروه کالا (dbo.product_categories)',
        category: 'data_integrity',
        status: needsBackfill ? 'warn' : 'pass',
        detail: needsBackfill
          ? backfillParts.join(' | ')
          : `کدینگ رابطه‌ای (${stats.accountsCount} حساب) و دسته‌بندی کالاها (${stats.categoriesCount} گروه) همگام هستند.`,
        impact: needsBackfill
          ? 'گزارش‌های تراز آزمایشی و سودآوری دسته‌ای به جای جداول رابطه‌ای به متون/JSON تکیه خواهند کرد.'
          : undefined,
        canAutoRepair: needsBackfill,
        repairActionId: 'backfill_accounts_and_categories',
        repairLabel: REPAIR_ACTION_METADATA.backfill_accounts_and_categories.label,
        repairPreview: REPAIR_ACTION_METADATA.backfill_accounts_and_categories.preview,
        isDestructive: false,
      });

      const totalOrphans =
        stats.orphanReturnsCount +
        stats.orphanInvoiceFiscalPeriods +
        stats.orphanJournalFiscalPeriods;
      checks.push({
        id: 'relational_orphans',
        title: 'کنترل ارجاعات یتیم (برگشت از فاکتور و دوره مالی اسناد)',
        category: 'data_integrity',
        status: totalOrphans === 0 ? 'pass' : 'warn',
        detail:
          totalOrphans === 0
            ? 'هیچ ارجاع یتیمی در برگشت از فاکتورها و دوره‌های مالی اسناد و فاکتورها یافت نشد.'
            : `ارجاعات نیازمند بررسی: برگشت فاکتور=${stats.orphanReturnsCount}، دوره مالی فاکتور=${stats.orphanInvoiceFiscalPeriods}، دوره مالی سند=${stats.orphanJournalFiscalPeriods}`,
        impact:
          totalOrphans === 0
            ? undefined
            : 'در صورت وجود ارجاع یتیم، اعمال کلید خارجی (FK) روی ستون‌های قدیمی با خطا متوقف می‌شود.',
        canAutoRepair: false,
        isDestructive: false,
        manualGuidance:
          totalOrphans === 0
            ? undefined
            : 'برای حفظ تاریخچه حسابداری، ارجاعات یتیم به‌صورت خودکار حذف نمی‌شوند؛ ابتدا شناسه‌های مرجع را بررسی و تطبیق دهید.',
      });
    } catch (err) {
      checks.push({
        id: 'accounts_and_categories_backfill',
        title: 'همگام‌سازی کدینگ حساب‌ها (dbo.accounts) و گروه کالا (dbo.product_categories)',
        category: 'data_integrity',
        status: 'warn',
        detail: err instanceof Error ? err.message : 'بررسی داده‌های رابطه‌ای ناموفق بود.',
        canAutoRepair: false,
        isDestructive: false,
      });
    }
  }

  // 12. On-demand Read/Write test pointer (always offered as safe test action)
  checks.push({
    id: 'write_read_test',
    title: 'آزمون عملی نوشتن، خواندن و حذف ایمن',
    category: 'read_write',
    status: 'pass',
    detail: 'برای اطمینان کامل از مجوزهای نوشتن، خواندن و پاک‌سازی در جدول تست ایزوله قابل اجرا است.',
    canAutoRepair: true,
    repairActionId: 'test_write_read_cleanup',
    repairLabel: REPAIR_ACTION_METADATA.test_write_read_cleanup.label,
    repairPreview: REPAIR_ACTION_METADATA.test_write_read_cleanup.preview,
    isDestructive: false,
  });

  const { summary, repairableActionIds, overallStatus } = summarizeChecks(checks);

  return {
    ok: summary.failed === 0,
    connected: true,
    overallStatus,
    databaseName: probe.databaseName,
    serverName: probe.serverName,
    schemaVersion,
    latestSchemaVersion,
    storageDataFilePath,
    storageDriveLetter,
    checkedAt,
    summary,
    repairableActionIds,
    checks,
  };
}

/**
 * Executes allowlisted, non-destructive repairs strictly after explicit administrator confirmation,
 * records an audit entry, and re-runs the full diagnostic suite to verify outcomes.
 */
export async function executeApprovedDbRepairs(
  probe: DbDiagnosticsProbe | null,
  executor: DbRepairExecutor | null,
  input: {
    confirmed: boolean;
    actionIds: unknown;
    actorUserId: string | null;
    actorName: string;
    clientId?: string;
    ipAddress?: string;
  }
): Promise<DbRepairBatchResponse> {
  const executedAt = new Date().toISOString();

  if (!input.confirmed) {
    const report = await runLiveDbDiagnostics(probe);
    return {
      ok: false,
      status: 400,
      code: 'CONFIRMATION_REQUIRED',
      error: 'برای اجرای هرگونه اصلاح روی دیتابیس، تأیید صریح مدیر الزامی است.',
      executedAt,
      results: [],
      auditLogged: false,
      report,
    };
  }

  if (!probe || !executor) {
    const report = await runLiveDbDiagnostics(null);
    return {
      ok: false,
      status: 503,
      code: 'SQL_UNAVAILABLE',
      error: 'اتصال فعال به SQL Server برقرار نیست.',
      executedAt,
      results: [],
      auditLogged: false,
      report,
    };
  }

  const rawActions = Array.isArray(input.actionIds) ? input.actionIds : [];
  const validActions = Array.from(new Set(rawActions.filter(isValidRepairActionId)));
  if (validActions.length === 0 || validActions.length !== new Set(rawActions).size) {
    const report = await runLiveDbDiagnostics(probe);
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REPAIR_ACTIONS',
      error: 'فهرست عملیات اصلاحی نامعتبر یا خالی است.',
      executedAt,
      results: [],
      auditLogged: false,
      report,
    };
  }

  const beforeReport = await runLiveDbDiagnostics(probe);
  const results: DbRepairActionResult[] = [];

  for (const actionId of validActions) {
    const meta = REPAIR_ACTION_METADATA[actionId];
    const started = Date.now();
    try {
      let message = 'با موفقیت انجام شد.';
      switch (actionId) {
        case 'run_pending_migrations': {
          const r = await executor.runPendingMigrations();
          message =
            r.appliedCount > 0
              ? `${r.appliedCount} مهاجرت جدید اعمال شد؛ نسخه فعلی: v${r.currentVersion}.`
              : `دیتابیس قبلاً در آخرین نسخه (v${r.currentVersion}) قرار داشت.`;
          break;
        }
        case 'reapply_security_triggers': {
          const r = await executor.reapplySecurityTriggers();
          message = `تریگرهای امنیتی بررسی شدند (بازسازی: ${r.restored.length}، فعال‌سازی: ${r.enabled.length}).`;
          break;
        }
        case 'ensure_mirror_tables': {
          const r = await executor.ensureMirrorTables();
          message = `${r.tableCount} جدول آینه‌ای همگام‌سازی بررسی و تکمیل شدند.`;
          break;
        }
        case 'ensure_master_registry': {
          const r = await executor.ensureMasterRegistry();
          message = `جداول رجیستری مرکزی بررسی و تکمیل شدند (مهاجرت‌های جدید: ${r.appliedCount}).`;
          break;
        }
        case 'seed_core_defaults': {
          const r = await executor.seedCoreDefaults();
          message =
            r.seeded.length > 0
              ? `مقادیر پایه تکمیل شدند: ${r.seeded.join('، ')}.`
              : 'تمام مقادیر پایه از قبل موجود بودند.';
          break;
        }
        case 'ensure_db_metadata': {
          await executor.ensureDbMetadata(getLatestSchemaVersion());
          message = `متادیتای استاندارد دیتابیس روی نسخه v${getLatestSchemaVersion()} همگام شد.`;
          break;
        }
        case 'backfill_accounts_and_categories': {
          if (!executor.backfillAccountsAndCategories) {
            throw new Error('عملیات همگام‌سازی کدینگ و گروه کالا در این اتصال پیاده‌سازی نشده است.');
          }
          const r = await executor.backfillAccountsAndCategories();
          message = `همگام‌سازی انجام شد (حساب‌های درج‌شده: ${r.accountsInserted}، گروه‌های کالای جدید: ${r.categoriesCreated}، کالاهای متصل‌شده: ${r.productsLinked}).`;
          break;
        }
        case 'test_write_read_cleanup': {
          const r = await executor.testWriteReadCleanup();
          message = `تست نوشتن، خواندن و حذف ایمن در ${r.latencyMs}ms موفق بود (کد: ${r.testCode}).`;
          break;
        }
      }
      results.push({
        actionId,
        title: meta.title,
        ok: true,
        message,
        durationMs: Math.max(1, Date.now() - started),
      });
    } catch (err) {
      results.push({
        actionId,
        title: meta.title,
        ok: false,
        message: err instanceof Error ? err.message : 'اجرای عملیات اصلاحی ناموفق بود.',
        durationMs: Math.max(1, Date.now() - started),
      });
    }
  }

  const afterReport = await runLiveDbDiagnostics(probe);
  let auditLogged = false;
  if (executor.recordRepairAudit) {
    try {
      auditLogged = await executor.recordRepairAudit({
        actorUserId: input.actorUserId,
        actorName: input.actorName,
        clientId: input.clientId,
        ipAddress: input.ipAddress,
        summary: `اجرای تأییدشده اصلاحات دیتابیس (${validActions.join(', ')}) توسط ${input.actorName}`,
        beforeJson: JSON.stringify({
          overallStatus: beforeReport.overallStatus,
          failed: beforeReport.summary.failed,
          warnings: beforeReport.summary.warnings,
          schemaVersion: beforeReport.schemaVersion,
        }),
        afterJson: JSON.stringify({
          overallStatus: afterReport.overallStatus,
          failed: afterReport.summary.failed,
          warnings: afterReport.summary.warnings,
          schemaVersion: afterReport.schemaVersion,
          results: results.map((r) => ({ actionId: r.actionId, ok: r.ok })),
        }),
      });
    } catch {
      auditLogged = false;
    }
  }

  const allSucceeded = results.every((r) => r.ok);
  return {
    ok: allSucceeded,
    status: allSucceeded ? 200 : 207,
    executedAt,
    results,
    auditLogged,
    report: afterReport,
  };
}

export class MssqlDbDiagnosticsProbe implements DbDiagnosticsProbe {
  private pool: sql.ConnectionPool;
  public databaseName: string | null;
  public serverName: string | null;

  constructor(pool: sql.ConnectionPool, meta?: { databaseName?: string; serverName?: string }) {
    this.pool = pool;
    this.databaseName = meta?.databaseName ?? null;
    this.serverName = meta?.serverName ?? null;
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number; serverVersion?: string }> {
    const start = Date.now();
    const res = await this.pool.request().query(`
      SELECT 1 AS ok, CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(64)) AS ver;
    `);
    return {
      ok: Number(res.recordset[0]?.ok) === 1,
      latencyMs: Math.max(1, Date.now() - start),
      serverVersion: res.recordset[0]?.ver ? String(res.recordset[0].ver) : undefined,
    };
  }

  async getAppliedMigrations(): Promise<AppliedMigrationSnapshot[]> {
    const res = await this.pool.request().query(`
      IF OBJECT_ID(N'dbo.schema_migrations', N'U') IS NULL
        SELECT CAST(NULL AS INT) AS version, CAST(NULL AS NVARCHAR(160)) AS name, CAST(NULL AS CHAR(64)) AS checksum WHERE 1 = 0;
      ELSE
        SELECT version, name, checksum FROM dbo.schema_migrations ORDER BY version ASC;
    `);
    return res.recordset.map((r) => ({
      version: Number(r.version),
      name: String(r.name || ''),
      checksum: String(r.checksum || '').trim(),
    }));
  }

  async getCurrentSqlLogin(): Promise<string> {
    const res = await this.pool.request().query('SELECT SUSER_SNAME() AS loginName;');
    return String(res.recordset[0]?.loginName || '');
  }

  async getTriggers(): Promise<Array<{ name: string; isDisabled: boolean }>> {
    const res = await this.pool.request().query('SELECT name, is_disabled FROM sys.triggers;');
    return res.recordset.map((r) => ({
      name: String(r.name || ''),
      isDisabled: Boolean(r.is_disabled),
    }));
  }

  async getExistingTables(): Promise<string[]> {
    const res = await this.pool.request().query(
      "SELECT name FROM sys.tables WHERE schema_id = SCHEMA_ID(N'dbo');"
    );
    return res.recordset.map((r) => String(r.name || ''));
  }

  async getCoreDefaultsStatus(): Promise<{
    hasBranch: boolean;
    hasWarehouse: boolean;
    hasAdminGroup: boolean;
    hasCounters: boolean;
  }> {
    const res = await this.pool.request().query(`
      SELECT
        CASE WHEN OBJECT_ID(N'dbo.branches', N'U') IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.branches WHERE is_active = 1) THEN 1 ELSE 0 END AS has_branch,
        CASE WHEN OBJECT_ID(N'dbo.warehouses', N'U') IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.warehouses WHERE is_active = 1) THEN 1 ELSE 0 END AS has_warehouse,
        CASE WHEN OBJECT_ID(N'dbo.user_groups', N'U') IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.user_groups WHERE id = N'grp-admin') THEN 1 ELSE 0 END AS has_admin_group,
        CASE WHEN OBJECT_ID(N'dbo.document_counters', N'U') IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.document_counters) THEN 1 ELSE 0 END AS has_counters;
    `);
    const row = res.recordset[0] || {};
    return {
      hasBranch: Number(row.has_branch) === 1,
      hasWarehouse: Number(row.has_warehouse) === 1,
      hasAdminGroup: Number(row.has_admin_group) === 1,
      hasCounters: Number(row.has_counters) === 1,
    };
  }

  async getDbMetadataStatus(): Promise<{ exists: boolean; schemaVersion: number | null }> {
    const res = await this.pool.request().query(`
      IF OBJECT_ID(N'dbo.mizan_db_metadata', N'U') IS NULL
        SELECT 0 AS exists_flag, CAST(NULL AS INT) AS schema_version;
      ELSE
        SELECT 1 AS exists_flag, (SELECT TOP 1 schema_version FROM dbo.mizan_db_metadata WHERE id = 1) AS schema_version;
    `);
    const row = res.recordset[0] || {};
    return {
      exists: Number(row.exists_flag) === 1,
      schemaVersion:
        row.schema_version === null || row.schema_version === undefined
          ? null
          : Number(row.schema_version),
    };
  }

  async getDataFilePath(): Promise<string | null> {
    const res = await this.pool.request().query(`
      SELECT TOP 1 physical_name FROM sys.database_files WHERE type = 0 ORDER BY file_id ASC;
    `);
    const val = res.recordset[0]?.physical_name;
    return val ? String(val) : null;
  }

  async getUnbalancedVoucherCount(): Promise<number | null> {
    const res = await this.pool.request().query(`
      IF OBJECT_ID(N'dbo.journal_vouchers', N'U') IS NULL
        SELECT CAST(NULL AS INT) AS cnt;
      ELSE
        SELECT COUNT(1) AS cnt
        FROM dbo.journal_vouchers
        WHERE ABS(ISNULL(total_debit, 0) - ISNULL(total_credit, 0)) > 0;
    `);
    const val = res.recordset[0]?.cnt;
    return val === null || val === undefined ? null : Number(val);
  }

  async getAuditRecords(): Promise<ChainedAuditRecord[]> {
    const res = await this.pool.request().query(`
      IF OBJECT_ID(N'dbo.audit_logs', N'U') IS NULL
        SELECT CAST(NULL AS NVARCHAR(64)) AS company_id WHERE 1 = 0;
      ELSE
        SELECT TOP 500
          company_id, branch_id, actor_user_id, client_id, correlation_id,
          action, entity_type, entity_id, summary, ip_address,
          before_json, after_json, prev_hash, entry_hash, created_at
        FROM dbo.audit_logs
        WHERE prev_hash IS NOT NULL AND entry_hash IS NOT NULL
        ORDER BY id ASC;
    `);
    return res.recordset.map((r) => ({
      companyId: r.company_id ? String(r.company_id) : null,
      branchId: r.branch_id ? String(r.branch_id) : null,
      actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
      clientId: r.client_id ? String(r.client_id) : null,
      correlationId: r.correlation_id ? String(r.correlation_id) : null,
      action: String(r.action || ''),
      entityType: String(r.entity_type || ''),
      entityId: r.entity_id ? String(r.entity_id) : null,
      summary: String(r.summary || ''),
      ipAddress: r.ip_address ? String(r.ip_address) : null,
      beforeJson: r.before_json ? String(r.before_json) : null,
      afterJson: r.after_json ? String(r.after_json) : null,
      prevHash: String(r.prev_hash || '').trim(),
      entryHash: String(r.entry_hash || '').trim(),
      createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : '',
    }));
  }

  async getMissingV8Columns(): Promise<string[]> {
    const res = await this.pool.request().query(`
      SELECT t.name AS table_name, c.name AS col_name
      FROM sys.tables t
      INNER JOIN sys.columns c ON c.object_id = t.object_id
      WHERE t.schema_id = SCHEMA_ID(N'dbo');
    `);
    const existing = new Set<string>();
    for (const r of res.recordset as Array<{ table_name: string; col_name: string }>) {
      existing.add(`${String(r.table_name).toLowerCase()}.${String(r.col_name).toLowerCase()}`);
    }
    const missing: string[] = [];
    for (const spec of REQUIRED_V8_COLUMN_SPECS) {
      const key = `${spec.table.toLowerCase()}.${spec.column.toLowerCase()}`;
      if (!existing.has(key)) missing.push(`${spec.table}.${spec.column}`);
    }
    return missing;
  }

  async getAuditRelationalStats(): Promise<{
    accountsCount: number;
    mizanAccountsCount: number;
    categoriesCount: number;
    productsMissingCategoryId: number;
    orphanReturnsCount: number;
    orphanInvoiceFiscalPeriods: number;
    orphanJournalFiscalPeriods: number;
  }> {
    const res = await this.pool.request().query(`
      SELECT
        CASE WHEN OBJECT_ID(N'dbo.accounts', N'U') IS NOT NULL
          THEN (SELECT COUNT(1) FROM dbo.accounts) ELSE 0 END AS accounts_cnt,
        CASE WHEN OBJECT_ID(N'dbo.mizan_accounts', N'U') IS NOT NULL
          THEN (SELECT COUNT(1) FROM dbo.mizan_accounts WHERE is_deleted = 0) ELSE 0 END AS mizan_accounts_cnt,
        CASE WHEN OBJECT_ID(N'dbo.product_categories', N'U') IS NOT NULL
          THEN (SELECT COUNT(1) FROM dbo.product_categories) ELSE 0 END AS categories_cnt,
        CASE WHEN OBJECT_ID(N'dbo.products', N'U') IS NOT NULL AND COL_LENGTH(N'dbo.products', N'category_id') IS NOT NULL
          THEN (SELECT COUNT(1) FROM dbo.products WHERE category_id IS NULL AND LTRIM(RTRIM(ISNULL(category, N''))) <> N'') ELSE 0 END AS prod_missing_cat,
        CASE WHEN OBJECT_ID(N'dbo.invoice_returns', N'U') IS NOT NULL AND OBJECT_ID(N'dbo.invoices', N'U') IS NOT NULL
          THEN (SELECT COUNT(1) FROM dbo.invoice_returns r WHERE NOT EXISTS (SELECT 1 FROM dbo.invoices i WHERE i.id = r.original_invoice_id)) ELSE 0 END AS orphan_returns,
        CASE WHEN OBJECT_ID(N'dbo.invoices', N'U') IS NOT NULL AND OBJECT_ID(N'dbo.fiscal_periods', N'U') IS NOT NULL AND COL_LENGTH(N'dbo.invoices', N'fiscal_period_id') IS NOT NULL
          THEN (SELECT COUNT(1) FROM dbo.invoices i WHERE i.fiscal_period_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.fiscal_periods fp WHERE fp.id = i.fiscal_period_id)) ELSE 0 END AS orphan_inv_fp,
        CASE WHEN OBJECT_ID(N'dbo.journal_vouchers', N'U') IS NOT NULL AND OBJECT_ID(N'dbo.fiscal_periods', N'U') IS NOT NULL AND COL_LENGTH(N'dbo.journal_vouchers', N'fiscal_period_id') IS NOT NULL
          THEN (SELECT COUNT(1) FROM dbo.journal_vouchers v WHERE v.fiscal_period_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.fiscal_periods fp WHERE fp.id = v.fiscal_period_id)) ELSE 0 END AS orphan_jv_fp;
    `);
    const row = res.recordset[0] || {};
    return {
      accountsCount: Number(row.accounts_cnt ?? 0),
      mizanAccountsCount: Number(row.mizan_accounts_cnt ?? 0),
      categoriesCount: Number(row.categories_cnt ?? 0),
      productsMissingCategoryId: Number(row.prod_missing_cat ?? 0),
      orphanReturnsCount: Number(row.orphan_returns ?? 0),
      orphanInvoiceFiscalPeriods: Number(row.orphan_inv_fp ?? 0),
      orphanJournalFiscalPeriods: Number(row.orphan_jv_fp ?? 0),
    };
  }
}

export class MssqlDbRepairExecutor implements DbRepairExecutor {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;
  private databaseName: string;
  private ensureMirrorTablesFn: (pool: sql.ConnectionPool) => Promise<void>;
  private verifyWriteFn: () => Promise<{ ok: boolean; latencyMs?: number; testCode?: string; error?: string }>;

  constructor(deps: {
    pool: sql.ConnectionPool;
    sqlLib: typeof sql;
    databaseName: string;
    ensureMirrorTablesFn: (pool: sql.ConnectionPool) => Promise<void>;
    verifyWriteFn: () => Promise<{ ok: boolean; latencyMs?: number; testCode?: string; error?: string }>;
  }) {
    this.pool = deps.pool;
    this.sqlLib = deps.sqlLib;
    this.databaseName = deps.databaseName;
    this.ensureMirrorTablesFn = deps.ensureMirrorTablesFn;
    this.verifyWriteFn = deps.verifyWriteFn;
  }

  async runPendingMigrations(): Promise<{ currentVersion: number; appliedCount: number }> {
    const res = await runSqlMigrations(this.pool, this.sqlLib);
    return {
      currentVersion: res.currentVersion,
      appliedCount: res.appliedNow.length,
    };
  }

  async reapplySecurityTriggers(): Promise<{ restored: string[]; enabled: string[] }> {
    const mig6 = SQL_MIGRATIONS.find((m) => m.version === 6);
    const mig8 = SQL_MIGRATIONS.find((m) => m.version === 8);
    const triggerStatements = [
      ...(mig6?.statements || []),
      ...(mig8?.statements || []),
    ].filter((s) => /CREATE TRIGGER\s+dbo\.TR_/i.test(s));
    const existingRes = await this.pool.request().query(`
      SELECT t.name, OBJECT_NAME(t.parent_id) AS table_name, t.is_disabled
      FROM sys.triggers t
      WHERE t.parent_id > 0;
    `);
    const existingMap = new Map<string, { tableName: string; isDisabled: boolean }>();
    for (const r of existingRes.recordset as Array<{ name: string; table_name: string; is_disabled: boolean }>) {
      existingMap.set(String(r.name).toLowerCase(), {
        tableName: String(r.table_name),
        isDisabled: Boolean(r.is_disabled),
      });
    }

    const restored: string[] = [];
    const enabled: string[] = [];

    for (const stmt of triggerStatements) {
      const m = stmt.match(/CREATE TRIGGER\s+dbo\.(TR_[A-Za-z0-9_]+)/i);
      const triggerName = m?.[1];
      if (!triggerName) continue;
      const existing = existingMap.get(triggerName.toLowerCase());
      if (!existing) {
        await this.pool.request().query(stmt);
        restored.push(triggerName);
      } else if (existing.isDisabled && /^[A-Za-z0-9_]+$/.test(existing.tableName)) {
        await this.pool
          .request()
          .query(`ENABLE TRIGGER dbo.[${triggerName}] ON dbo.[${existing.tableName}];`);
        enabled.push(triggerName);
      }
    }

    return { restored, enabled };
  }

  async backfillAccountsAndCategories(): Promise<{
    accountsInserted: number;
    categoriesCreated: number;
    productsLinked: number;
  }> {
    let accountsInserted = 0;
    let categoriesCreated = 0;
    let productsLinked = 0;

    // 1. Ensure schema tables exist first (safe idempotent check)
    const tableCheck = await this.pool.request().query(`
      SELECT
        CASE WHEN OBJECT_ID(N'dbo.accounts', N'U') IS NOT NULL THEN 1 ELSE 0 END AS has_accounts,
        CASE WHEN OBJECT_ID(N'dbo.mizan_accounts', N'U') IS NOT NULL THEN 1 ELSE 0 END AS has_mizan_accounts,
        CASE WHEN OBJECT_ID(N'dbo.product_categories', N'U') IS NOT NULL THEN 1 ELSE 0 END AS has_categories,
        CASE WHEN OBJECT_ID(N'dbo.products', N'U') IS NOT NULL AND COL_LENGTH(N'dbo.products', N'category_id') IS NOT NULL THEN 1 ELSE 0 END AS has_prod_cat_col;
    `);
    const flags = tableCheck.recordset[0] || {};
    if (Number(flags.has_accounts) === 1 && Number(flags.has_mizan_accounts) === 1) {
      const mizanRows = await this.pool.request().query(`
        SELECT id, payload FROM dbo.mizan_accounts WHERE is_deleted = 0;
      `);
      const validLevels = new Set(['group', 'general', 'subsidiary', 'detail1', 'detail2', 'detail3']);
      const validCats = new Set(['asset', 'liability', 'equity', 'revenue', 'expense']);
      const validNatures = new Set(['debit', 'credit', 'both']);

      // Parse all nodes first; insert parents before children
      const parsed: Array<{
        id: string;
        code: string;
        name: string;
        level: string;
        category: string;
        nature: string;
        parentId: string | null;
        isSystem: boolean;
        description: string | null;
      }> = [];
      for (const row of mizanRows.recordset as Array<{ id?: string; payload?: string }>) {
        if (!row.payload) continue;
        try {
          const obj = JSON.parse(row.payload) as Record<string, unknown>;
          const id = String(obj.id || row.id || '').trim().slice(0, 64);
          const code = String(obj.code || '').trim().slice(0, 40);
          const name = String(obj.name || code).trim().slice(0, 200);
          const level = String(obj.level || 'general').trim();
          const category = String(obj.category || 'asset').trim();
          const nature = String(obj.nature || 'both').trim();
          if (!id || !code || !validLevels.has(level) || !validCats.has(category)) continue;
          parsed.push({
            id,
            code,
            name,
            level,
            category,
            nature: validNatures.has(nature) ? nature : 'both',
            parentId: obj.parentId ? String(obj.parentId).trim().slice(0, 64) : null,
            isSystem: Boolean(obj.isSystem),
            description: obj.description ? String(obj.description).trim().slice(0, 500) : null,
          });
        } catch {
          // skip malformed JSON row
        }
      }

      const idSet = new Set(parsed.map((p) => p.id));
      const levelOrder: Record<string, number> = {
        group: 1,
        general: 2,
        subsidiary: 3,
        detail1: 4,
        detail2: 5,
        detail3: 6,
      };
      parsed.sort((a, b) => (levelOrder[a.level] ?? 9) - (levelOrder[b.level] ?? 9));

      for (const acc of parsed) {
        const req = this.pool.request();
        req.input('id', this.sqlLib.NVarChar(64), acc.id);
        req.input('code', this.sqlLib.NVarChar(40), acc.code);
        req.input('name', this.sqlLib.NVarChar(200), acc.name);
        req.input('level', this.sqlLib.NVarChar(24), acc.level);
        req.input('category', this.sqlLib.NVarChar(24), acc.category);
        req.input('nature', this.sqlLib.NVarChar(16), acc.nature);
        req.input('parentId', this.sqlLib.NVarChar(64), acc.parentId && idSet.has(acc.parentId) ? acc.parentId : null);
        req.input('isSystem', this.sqlLib.Bit, acc.isSystem ? 1 : 0);
        req.input('description', this.sqlLib.NVarChar(500), acc.description);
        const ins = await req.query(`
          IF NOT EXISTS (SELECT 1 FROM dbo.accounts WHERE id = @id OR code = @code)
          BEGIN
            INSERT INTO dbo.accounts (id, code, name, level, category, nature, parent_id, is_system, is_active, description)
            VALUES (@id, @code, @name, @level, @category, @nature, @parentId, @isSystem, 1, @description);
            SELECT 1 AS inserted;
          END
          ELSE
            SELECT 0 AS inserted;
        `);
        if (Number(ins.recordset[0]?.inserted) === 1) accountsInserted += 1;
      }
    }

    // 2. Backfill dbo.product_categories from distinct dbo.products.category & link category_id
    if (Number(flags.has_categories) === 1 && Number(flags.has_prod_cat_col) === 1) {
      const catRes = await this.pool.request().query(`
        SELECT DISTINCT LTRIM(RTRIM(category)) AS cat_name
        FROM dbo.products
        WHERE LTRIM(RTRIM(ISNULL(category, N''))) <> N'';
      `);
      for (const r of catRes.recordset as Array<{ cat_name: string }>) {
        const name = String(r.cat_name || '').trim().slice(0, 160);
        if (!name) continue;
        const hash = crypto.createHash('sha1').update(name, 'utf8').digest('hex').slice(0, 12);
        const catId = `cat-${hash}`;
        const code = `CAT-${hash.slice(0, 8).toUpperCase()}`;

        const req = this.pool.request();
        req.input('id', this.sqlLib.NVarChar(64), catId);
        req.input('code', this.sqlLib.NVarChar(48), code);
        req.input('name', this.sqlLib.NVarChar(160), name);
        const ins = await req.query(`
          DECLARE @targetId NVARCHAR(64) = NULL;
          SELECT TOP 1 @targetId = id FROM dbo.product_categories WHERE name = @name;
          IF @targetId IS NULL
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM dbo.product_categories WHERE id = @id OR code = @code)
            BEGIN
              INSERT INTO dbo.product_categories (id, code, name, is_active) VALUES (@id, @code, @name, 1);
              SET @targetId = @id;
              SELECT 1 AS created, @targetId AS target_id;
            END
            ELSE
              SELECT TOP 1 0 AS created, id AS target_id FROM dbo.product_categories WHERE id = @id OR code = @code;
          END
          ELSE
            SELECT 0 AS created, @targetId AS target_id;
        `);
        if (Number(ins.recordset[0]?.created) === 1) categoriesCreated += 1;
        const resolvedId = String(ins.recordset[0]?.target_id || '').trim();
        if (resolvedId) {
          const updReq = this.pool.request();
          updReq.input('catId', this.sqlLib.NVarChar(64), resolvedId);
          updReq.input('catName', this.sqlLib.NVarChar(160), name);
          const updRes = await updReq.query(`
            UPDATE dbo.products
            SET category_id = @catId
            WHERE category_id IS NULL AND LTRIM(RTRIM(ISNULL(category, N''))) = @catName;
            SELECT @@ROWCOUNT AS affected;
          `);
          productsLinked += Number(updRes.recordset[0]?.affected ?? 0);
        }
      }
    }

    return { accountsInserted, categoriesCreated, productsLinked };
  }

  async ensureMirrorTables(): Promise<{ tableCount: number }> {
    await this.ensureMirrorTablesFn(this.pool);
    return { tableCount: SQL_COLLECTION_TABLES.length + 1 };
  }

  async ensureMasterRegistry(): Promise<{ appliedCount: number }> {
    const res = await runMasterMigrations(this.pool, this.sqlLib);
    return { appliedCount: res.appliedCount };
  }

  async seedCoreDefaults(): Promise<{ seeded: string[] }> {
    const before = await new MssqlDbDiagnosticsProbe(this.pool).getCoreDefaultsStatus();
    await seedCoreDefaultsIfEmpty(this.pool, this.sqlLib);
    const seeded: string[] = [];
    if (!before.hasBranch) seeded.push('شعبه مرکزی');
    if (!before.hasWarehouse) seeded.push('انبار مرکزی');
    if (!before.hasAdminGroup) seeded.push('گروه مدیر سیستم');
    if (!before.hasCounters) seeded.push('شمارنده اسناد');
    return { seeded };
  }

  async ensureDbMetadata(schemaVersion: number): Promise<void> {
    const parsed = parseMizanDatabaseName(this.databaseName);
    const req = this.pool.request();
    req.input('stdVer', this.sqlLib.NVarChar(16), MIZAN_DB_STANDARD_VERSION);
    req.input('dbRole', this.sqlLib.NVarChar(24), parsed.kind === 'master' ? 'master' : 'fiscal');
    req.input('companyCode', this.sqlLib.NVarChar(40), parsed.companyCode || 'MAIN');
    req.input('fiscalYear', this.sqlLib.Int, parsed.fiscalYear);
    req.input('isSandbox', this.sqlLib.Bit, parsed.isSandbox ? 1 : 0);
    req.input('schemaVersion', this.sqlLib.Int, schemaVersion);
    await req.query(`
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

      IF EXISTS (SELECT 1 FROM dbo.mizan_db_metadata WHERE id = 1)
        UPDATE dbo.mizan_db_metadata
        SET standard_version = @stdVer, schema_version = @schemaVersion, updated_at = SYSUTCDATETIME()
        WHERE id = 1;
      ELSE
        INSERT INTO dbo.mizan_db_metadata (id, standard_version, db_role, company_code, fiscal_year, is_sandbox, schema_version)
        VALUES (1, @stdVer, @dbRole, @companyCode, @fiscalYear, @isSandbox, @schemaVersion);
    `);
  }

  async testWriteReadCleanup(): Promise<{ latencyMs: number; testCode: string }> {
    const res = await this.verifyWriteFn();
    if (!res.ok) {
      throw new Error(res.error || 'تست نوشتن و خواندن در SQL Server ناموفق بود.');
    }
    return {
      latencyMs: res.latencyMs ?? 1,
      testCode: res.testCode || 'OK',
    };
  }

  async recordRepairAudit(entry: {
    actorUserId: string | null;
    actorName: string;
    clientId?: string;
    ipAddress?: string;
    summary: string;
    beforeJson: string;
    afterJson: string;
  }): Promise<boolean> {
    const existsRes = await this.pool.request().query(`
      SELECT CASE WHEN OBJECT_ID(N'dbo.audit_logs', N'U') IS NOT NULL THEN 1 ELSE 0 END AS ok;
    `);
    if (Number(existsRes.recordset[0]?.ok) !== 1) return false;

    const prevRes = await this.pool.request().query(`
      SELECT TOP 1 entry_hash
      FROM dbo.audit_logs
      WHERE entry_hash IS NOT NULL
      ORDER BY id DESC;
    `);
    const prevHash = prevRes.recordset[0]?.entry_hash
      ? String(prevRes.recordset[0].entry_hash).trim()
      : GENESIS_AUDIT_HASH;

    let beforeObj: unknown = entry.beforeJson;
    let afterObj: unknown = entry.afterJson;
    try {
      beforeObj = JSON.parse(entry.beforeJson);
    } catch {
      // keep raw string
    }
    try {
      afterObj = JSON.parse(entry.afterJson);
    } catch {
      // keep raw string
    }

    const chained = buildChainedAuditRecord(
      {
        actorUserId: entry.actorUserId,
        clientId: entry.clientId ?? null,
        correlationId: crypto.randomUUID(),
        action: 'DB_DIAGNOSTIC_REPAIR',
        entityType: 'database',
        entityId: this.databaseName,
        summary: entry.summary,
        ipAddress: entry.ipAddress ?? null,
        before: beforeObj,
        after: afterObj,
      },
      prevHash
    );

    const req = this.pool.request();
    req.input('companyId', this.sqlLib.NVarChar(64), chained.companyId);
    req.input('branchId', this.sqlLib.NVarChar(64), chained.branchId);
    req.input('actorUserId', this.sqlLib.NVarChar(64), chained.actorUserId);
    req.input('clientId', this.sqlLib.NVarChar(100), chained.clientId);
    req.input('correlationId', this.sqlLib.NVarChar(120), chained.correlationId);
    req.input('action', this.sqlLib.NVarChar(80), chained.action);
    req.input('entityType', this.sqlLib.NVarChar(64), chained.entityType);
    req.input('entityId', this.sqlLib.NVarChar(128), chained.entityId);
    req.input('summary', this.sqlLib.NVarChar(500), chained.summary);
    req.input('ipAddress', this.sqlLib.NVarChar(64), chained.ipAddress);
    req.input('beforeJson', this.sqlLib.NVarChar(this.sqlLib.MAX), chained.beforeJson);
    req.input('afterJson', this.sqlLib.NVarChar(this.sqlLib.MAX), chained.afterJson);
    req.input('prevHash', this.sqlLib.Char(64), chained.prevHash);
    req.input('entryHash', this.sqlLib.Char(64), chained.entryHash);
    req.input('createdAt', this.sqlLib.DateTime2, new Date(chained.createdAt));
    await req.query(`
      INSERT INTO dbo.audit_logs (
        company_id, branch_id, actor_user_id, client_id, correlation_id,
        action, entity_type, entity_id, summary, ip_address,
        before_json, after_json, prev_hash, entry_hash, created_at
      ) VALUES (
        @companyId, @branchId, @actorUserId, @clientId, @correlationId,
        @action, @entityType, @entityId, @summary, @ipAddress,
        @beforeJson, @afterJson, @prevHash, @entryHash, @createdAt
      );
    `);
    return true;
  }
}
