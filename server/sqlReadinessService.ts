import type sql from 'mssql';
import { getLatestSchemaVersion } from './sqlMigrations.ts';
import { verifyAuditChain, type ChainedAuditRecord } from './auditChainService.ts';

/**
 * Non-destructive Live SQL Server Readiness & Integration Diagnostics (Phase 07).
 *
 * Verifies every critical enterprise accounting invariant directly against SQL Server:
 * 1. Schema migration version matches latest (v6).
 * 2. Active SQL login is NOT `sa`.
 * 3. All immutability/append-only triggers exist and are enabled.
 * 4. Audit log SHA-256 hash-chain is intact.
 * 5. Master multi-company registry tables exist.
 */

export type ReadinessStatus = 'pass' | 'warn' | 'fail' | 'skipped_offline';

export interface ReadinessCheckItem {
  id: string;
  title: string;
  status: ReadinessStatus;
  detail: string;
  remediation?: string;
}

export interface SqlReadinessReport {
  ok: boolean;
  overallStatus: ReadinessStatus;
  checkedAt: string;
  checks: ReadinessCheckItem[];
}

export const REQUIRED_SECURITY_TRIGGERS = [
  'TR_audit_logs_immutable',
  'TR_stock_movements_immutable',
  'TR_invoices_no_delete',
  'TR_invoices_immutable',
  'TR_journal_vouchers_no_delete',
  'TR_journal_vouchers_immutable',
  'TR_inventory_vouchers_no_delete',
  'TR_journal_vouchers_period_lock',
  'TR_invoices_period_lock',
] as const;

export interface SqlReadinessProbe {
  getSchemaVersion(): Promise<number>;
  getCurrentSqlLogin(): Promise<string>;
  getEnabledTriggers(): Promise<string[]>;
  getMasterTables(): Promise<string[]>;
  getAuditRecords(): Promise<ChainedAuditRecord[]>;
}

export async function runSqlReadinessDiagnostics(
  probe: SqlReadinessProbe | null
): Promise<SqlReadinessReport> {
  const checkedAt = new Date().toISOString();
  const latestVersion = getLatestSchemaVersion();

  if (!probe) {
    return {
      ok: false,
      overallStatus: 'skipped_offline',
      checkedAt,
      checks: [
        {
          id: 'connection',
          title: 'اتصال فعال به SQL Server',
          status: 'skipped_offline',
          detail: 'سرور در حال حاضر به SQL Server متصل نیست.',
          remediation: 'از بخش تنظیمات اتصال SQL Server، سرور را متصل کرده و دوباره آزمون را اجرا کنید.',
        },
      ],
    };
  }

  const checks: ReadinessCheckItem[] = [];

  // 1. Schema Version
  try {
    const ver = await probe.getSchemaVersion();
    checks.push({
      id: 'schema_version',
      title: 'نسخه اسکیما و مهاجرت‌ها',
      status: ver >= latestVersion ? 'pass' : 'fail',
      detail: `نسخه فعلی: v${ver} · آخرین نسخه موردنیاز: v${latestVersion}`,
      remediation: ver >= latestVersion ? undefined : 'مهاجرت‌های SQL Server را مجدداً اجرا کنید تا به آخرین نسخه برسد.',
    });
  } catch (err) {
    checks.push({
      id: 'schema_version',
      title: 'نسخه اسکیما و مهاجرت‌ها',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'خواندن نسخه اسکیما ناموفق بود.',
    });
  }

  // 2. Non-sa Login
  try {
    const login = String(await probe.getCurrentSqlLogin() || '').trim();
    const isSa = login.toLowerCase() === 'sa';
    checks.push({
      id: 'least_privilege_login',
      title: 'کاربر کم‌دسترس SQL (عدم استفاده از sa)',
      status: isSa ? 'fail' : 'pass',
      detail: isSa ? 'اتصال با کاربر پرخطر sa برقرار است!' : `کاربر متصل: ${login || 'نامشخص'}`,
      remediation: isSa ? 'یک کاربر اختصاصی با دسترسی محدود برای میزان بسازید و اتصال را با آن برقرار کنید.' : undefined,
    });
  } catch (err) {
    checks.push({
      id: 'least_privilege_login',
      title: 'کاربر کم‌دسترس SQL (عدم استفاده از sa)',
      status: 'warn',
      detail: err instanceof Error ? err.message : 'بررسی نام کاربری SQL ناموفق بود.',
    });
  }

  // 3. Immutability Triggers
  try {
    const enabled = new Set((await probe.getEnabledTriggers()).map((t) => t.toLowerCase()));
    const missing = REQUIRED_SECURITY_TRIGGERS.filter((t) => !enabled.has(t.toLowerCase()));
    checks.push({
      id: 'security_triggers',
      title: 'تریگرهای بازدارنده حذف و ویرایش اسناد قطعی',
      status: missing.length === 0 ? 'pass' : 'fail',
      detail:
        missing.length === 0
          ? `تمام ${REQUIRED_SECURITY_TRIGGERS.length} تریگر امنیتی فعال هستند.`
          : `تریگرهای غیرفعال یا مفقود: ${missing.join('، ')}`,
      remediation:
        missing.length === 0
          ? undefined
          : 'مهاجرت نسخه ۶ را اجرا کنید تا تریگرهای محافظ اسناد و ممیزی فعال شوند.',
    });
  } catch (err) {
    checks.push({
      id: 'security_triggers',
      title: 'تریگرهای بازدارنده حذف و ویرایش اسناد قطعی',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'بررسی تریگرها ناموفق بود.',
    });
  }

  // 4. Master Registry Tables
  try {
    const tables = new Set((await probe.getMasterTables()).map((t) => t.toLowerCase()));
    const needed = ['companies', 'company_databases', 'master_audit_logs'];
    const missingTables = needed.filter((t) => !tables.has(t));
    checks.push({
      id: 'master_registry',
      title: 'جداول رجیستری مرکزی چندشرکتی',
      status: missingTables.length === 0 ? 'pass' : 'warn',
      detail:
        missingTables.length === 0
          ? 'جداول رجیستری مرکزی شرکت‌ها آماده هستند.'
          : `جداول تکمیل‌نشده: ${missingTables.join('، ')}`,
      remediation:
        missingTables.length === 0
          ? undefined
          : 'با اتصال مجدد به سرور، مهاجرت رجیستری مرکزی به‌صورت خودکار اجرا می‌شود.',
    });
  } catch (err) {
    checks.push({
      id: 'master_registry',
      title: 'جداول رجیستری مرکزی چندشرکتی',
      status: 'warn',
      detail: err instanceof Error ? err.message : 'بررسی جداول رجیستری ناموفق بود.',
    });
  }

  // 5. Audit Hash-Chain
  try {
    const audits = await probe.getAuditRecords();
    const res = verifyAuditChain(audits);
    checks.push({
      id: 'audit_chain',
      title: 'یکپارچگی زنجیره هش ممیزی (SHA-256)',
      status: res.ok ? 'pass' : 'fail',
      detail: res.ok
        ? `زنجیره ممیزی سالم است (${res.checkedCount} رکورد بررسی شد).`
        : `گسست در اندیس ${res.brokenAtIndex ?? '?'} (${res.reason || 'HASH_MISMATCH'})`,
      remediation: res.ok ? undefined : 'فوراً دسترسی دیتابیس را بررسی و گزارش ممیزی را با پشتیبان مقایسه کنید.',
    });
  } catch (err) {
    checks.push({
      id: 'audit_chain',
      title: 'یکپارچگی زنجیره هش ممیزی (SHA-256)',
      status: 'warn',
      detail: err instanceof Error ? err.message : 'بررسی زنجیره ممیزی ناموفق بود.',
    });
  }

  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');
  const overallStatus: ReadinessStatus = hasFail ? 'fail' : hasWarn ? 'warn' : 'pass';

  return {
    ok: !hasFail,
    overallStatus,
    checkedAt,
    checks,
  };
}

export class MssqlReadinessProbe implements SqlReadinessProbe {
  private pool: sql.ConnectionPool;

  constructor(pool: sql.ConnectionPool) {
    this.pool = pool;
  }

  async getSchemaVersion(): Promise<number> {
    const res = await this.pool.request().query(
      'SELECT ISNULL(MAX(version), 0) AS ver FROM dbo.schema_migrations;'
    );
    return Number(res.recordset[0]?.ver || 0);
  }

  async getCurrentSqlLogin(): Promise<string> {
    const res = await this.pool.request().query('SELECT SUSER_SNAME() AS loginName;');
    return String(res.recordset[0]?.loginName || '');
  }

  async getEnabledTriggers(): Promise<string[]> {
    const res = await this.pool.request().query(
      'SELECT name FROM sys.triggers WHERE is_disabled = 0;'
    );
    return res.recordset.map((r) => String(r.name));
  }

  async getMasterTables(): Promise<string[]> {
    const res = await this.pool.request().query(
      "SELECT name FROM sys.tables WHERE name IN (N'companies', N'company_databases', N'master_audit_logs');"
    );
    return res.recordset.map((r) => String(r.name));
  }

  async getAuditRecords(): Promise<ChainedAuditRecord[]> {
    const res = await this.pool.request().query(`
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
}
