import crypto from 'node:crypto';
import type sql from 'mssql';
import type { PublicUserDto } from './authService.ts';
import { Decimal } from '../shared/decimal.ts';
import type { FiscalPeriodStatus } from '../shared/accountingInvariants.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
  verifyAuditChain,
  type AuditChainVerificationResult,
  type ChainedAuditRecord,
} from './auditChainService.ts';
import { toIsoDateOnly } from './documentSettingsSnapshot.ts';
import {
  buildCompanyDatabaseName,
  validateCompanyDbSpec,
} from './masterRegistry.ts';

/**
 * Enterprise Governance Service (Phase 04):
 * - Fiscal periods lifecycle (open | soft_closed | closed) with audited reopen
 * - Effective-dated tax rule versions (Rule 17 — never alters past documents)
 * - Live SHA-256 hash-chain audit log verification
 * - Multi-company independent SQL database spec preview/validation (never leaks secrets or allows sa)
 */

export interface FiscalPeriodRecord {
  id: string;
  code: string;
  title: string;
  startDate: string;
  endDate: string;
  status: FiscalPeriodStatus;
  closedBy?: string | null;
  closedAt?: string | null;
  reopenAuditId?: string | null;
  createdAt: string;
}

export interface TaxRuleVersionRecord {
  id: string;
  ruleCode: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  vatPercent: string;
  verifiedByAdmin: boolean;
  referenceNote?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

export interface AuditChainEntryDto {
  id: number;
  action: string;
  entityType: string;
  entityId: string | null;
  actorUserId: string | null;
  clientId: string | null;
  summary: string;
  beforeJson: string | null;
  afterJson: string | null;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

export interface AuditChainVerifyResponse {
  ok: boolean;
  status: number;
  verification: AuditChainVerificationResult;
  entries: AuditChainEntryDto[];
  error?: string;
}

export interface CompanyProvisionPreviewResult {
  ok: boolean;
  status: number;
  databaseName?: string;
  companyCodeNormalized?: string;
  isSandbox?: boolean;
  error?: string;
}

export interface GovernanceStore {
  listFiscalPeriods(): Promise<FiscalPeriodRecord[]>;
  createFiscalPeriodTx(
    actor: PublicUserDto,
    input: { code: string; title: string; startDate: string; endDate: string }
  ): Promise<{ ok: true; record: FiscalPeriodRecord } | { ok: false; status: number; code: string; error: string }>;
  transitionFiscalPeriodStatusTx(
    actor: PublicUserDto,
    input: { id: string; targetStatus: FiscalPeriodStatus; reason: string }
  ): Promise<{ ok: true; record: FiscalPeriodRecord; auditEntryHash: string } | { ok: false; status: number; code: string; error: string }>;
  listTaxRules(): Promise<TaxRuleVersionRecord[]>;
  createTaxRuleTx(
    actor: PublicUserDto,
    input: {
      ruleCode: string;
      effectiveFrom: string;
      effectiveTo?: string;
      vatPercent: string;
      verifiedByAdmin: boolean;
      referenceNote?: string;
    }
  ): Promise<{ ok: true; record: TaxRuleVersionRecord } | { ok: false; status: number; code: string; error: string }>;
  loadChainedAuditRecords(limit: number): Promise<Array<AuditChainEntryDto & { raw: ChainedAuditRecord }>>;
}

export class GovernanceService {
  private store: GovernanceStore;

  constructor(store: GovernanceStore) {
    this.store = store;
  }

  async getOverview(actor: PublicUserDto) {
    const [fiscalPeriods, taxRules] = await Promise.all([
      this.store.listFiscalPeriods(),
      this.store.listTaxRules(),
    ]);
    let auditSummary: AuditChainVerificationResult | null = null;
    if (actor.isAdmin) {
      const rows = await this.store.loadChainedAuditRecords(500);
      auditSummary = verifyAuditChain(rows.map((r) => r.raw));
    }
    return {
      ok: true,
      fiscalPeriods,
      taxRules,
      auditSummary,
    };
  }

  async createFiscalPeriod(
    actor: PublicUserDto,
    raw: { code?: string; title?: string; startDate?: string; endDate?: string }
  ) {
    if (!actor.isAdmin) {
      return { ok: false as const, status: 403, code: 'ADMIN_REQUIRED', error: 'تعریف دوره مالی فقط توسط مدیر سیستم مجاز است.' };
    }
    const code = String(raw.code || '').trim().toUpperCase().slice(0, 32);
    const title = String(raw.title || '').trim().slice(0, 120);
    const startDate = toIsoDateOnly(raw.startDate);
    const endDate = toIsoDateOnly(raw.endDate);
    if (!code || code.length < 2) {
      return { ok: false as const, status: 400, code: 'INVALID_CODE', error: 'کد دوره مالی باید حداقل ۲ کاراکتر باشد.' };
    }
    if (!title || title.length < 2) {
      return { ok: false as const, status: 400, code: 'INVALID_TITLE', error: 'عنوان دوره مالی الزامی است.' };
    }
    if (endDate < startDate) {
      return { ok: false as const, status: 400, code: 'INVALID_DATES', error: 'تاریخ پایان دوره نمی‌تواند قبل از تاریخ شروع باشد.' };
    }
    return this.store.createFiscalPeriodTx(actor, { code, title, startDate, endDate });
  }

  async transitionFiscalPeriodStatus(
    actor: PublicUserDto,
    raw: { id?: string; targetStatus?: string; reason?: string }
  ) {
    if (!actor.isAdmin) {
      return { ok: false as const, status: 403, code: 'ADMIN_REQUIRED', error: 'تغییر وضعیت دوره مالی فقط توسط مدیر سیستم مجاز است.' };
    }
    const id = String(raw.id || '').trim();
    const targetStatus = String(raw.targetStatus || '').trim() as FiscalPeriodStatus;
    const reason = String(raw.reason || '').trim();
    if (!id) {
      return { ok: false as const, status: 400, code: 'INVALID_ID', error: 'شناسه دوره مالی نامعتبر است.' };
    }
    if (!['open', 'soft_closed', 'closed'].includes(targetStatus)) {
      return { ok: false as const, status: 400, code: 'INVALID_STATUS', error: 'وضعیت انتخاب‌شده برای دوره مالی نامعتبر است.' };
    }
    if (reason.length < 5) {
      return { ok: false as const, status: 400, code: 'REASON_REQUIRED', error: 'ثبت علت مشخص (حداقل ۵ کاراکتر) برای تغییر وضعیت دوره مالی الزامی است.' };
    }
    return this.store.transitionFiscalPeriodStatusTx(actor, { id, targetStatus, reason });
  }

  async createTaxRule(
    actor: PublicUserDto,
    raw: {
      ruleCode?: string;
      effectiveFrom?: string;
      effectiveTo?: string;
      vatPercent?: string | number;
      verifiedByAdmin?: boolean;
      referenceNote?: string;
    }
  ) {
    if (!actor.isAdmin) {
      return { ok: false as const, status: 403, code: 'ADMIN_REQUIRED', error: 'تعریف نرخ مالیات تاریخ‌دار فقط توسط مدیر سیستم مجاز است.' };
    }
    const ruleCode = String(raw.ruleCode || '').trim().toUpperCase().slice(0, 48);
    if (!ruleCode || ruleCode.length < 2) {
      return { ok: false as const, status: 400, code: 'INVALID_RULE_CODE', error: 'کد قاعده مالیاتی الزامی است.' };
    }
    const effectiveFrom = toIsoDateOnly(raw.effectiveFrom);
    const effectiveTo = raw.effectiveTo ? toIsoDateOnly(raw.effectiveTo) : undefined;
    if (effectiveTo && effectiveTo < effectiveFrom) {
      return { ok: false as const, status: 400, code: 'INVALID_DATES', error: 'تاریخ پایان اعتبار نمی‌تواند قبل از تاریخ شروع باشد.' };
    }
    let vatPercentDec: Decimal;
    try {
      vatPercentDec = Decimal.from(raw.vatPercent ?? '0').round(2, 'HALF_UP');
    } catch {
      return { ok: false as const, status: 400, code: 'INVALID_VAT', error: 'درصد مالیات نامعتبر است.' };
    }
    if (vatPercentDec.isNegative() || vatPercentDec.gt(100)) {
      return { ok: false as const, status: 400, code: 'INVALID_VAT', error: 'درصد مالیات باید بین ۰ تا ۱۰۰ باشد.' };
    }
    return this.store.createTaxRuleTx(actor, {
      ruleCode,
      effectiveFrom,
      effectiveTo,
      vatPercent: vatPercentDec.toString(),
      verifiedByAdmin: Boolean(raw.verifiedByAdmin),
      referenceNote: raw.referenceNote ? String(raw.referenceNote).trim().slice(0, 400) : undefined,
    });
  }

  async verifyAuditLogChain(actor: PublicUserDto, limit = 500): Promise<AuditChainVerifyResponse> {
    if (!actor.isAdmin) {
      return {
        ok: false,
        status: 403,
        verification: { ok: false, checkedCount: 0 },
        entries: [],
        error: 'راستی‌آزمایی زنجیره ممیزی فقط توسط مدیر سیستم مجاز است.',
      };
    }
    const bounded = Math.max(10, Math.min(2000, Number(limit) || 500));
    const rows = await this.store.loadChainedAuditRecords(bounded);
    const verification = verifyAuditChain(rows.map((r) => r.raw));
    const entries: AuditChainEntryDto[] = [...rows]
      .reverse()
      .map(({ raw: _raw, ...dto }) => dto);
    return {
      ok: true,
      status: 200,
      verification,
      entries,
    };
  }

  previewCompanyProvisioning(
    actor: PublicUserDto,
    raw: {
      companyCode?: string;
      companyName?: string;
      isSandbox?: boolean;
      serverHost?: string;
      port?: number;
      sqlUsername?: string;
      sqlPassword?: string;
      encryptTls?: boolean;
      trustServerCert?: boolean;
    }
  ): CompanyProvisionPreviewResult {
    if (!actor.isAdmin) {
      return { ok: false, status: 403, error: 'اعتبارسنجی دیتابیس شرکت‌ها فقط توسط مدیر سیستم مجاز است.' };
    }
    const isSandbox = Boolean(raw.isSandbox);
    let databaseName: string;
    try {
      databaseName = buildCompanyDatabaseName(String(raw.companyCode || ''), isSandbox);
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : 'کد شرکت نامعتبر است.',
      };
    }

    const specCheck = validateCompanyDbSpec({
      companyId: `preview-${databaseName}`,
      companyCode: String(raw.companyCode || '').trim().toUpperCase(),
      isSandbox,
      serverHost: String(raw.serverHost || '').trim(),
      port: Number(raw.port) || 1433,
      databaseName,
      sqlUsername: String(raw.sqlUsername || '').trim(),
      sqlPassword: String(raw.sqlPassword || ''),
      encryptTls: Boolean(raw.encryptTls),
      trustServerCert: raw.trustServerCert !== false,
    });
    if (!specCheck.ok) {
      return { ok: false, status: 400, error: specCheck.error };
    }

    return {
      ok: true,
      status: 200,
      databaseName,
      companyCodeNormalized: String(raw.companyCode || '').trim().toUpperCase(),
      isSandbox,
    };
  }
}

export class MssqlGovernanceStore implements GovernanceStore {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  private async appendAuditInTx(
    tx: sql.Transaction,
    actor: PublicUserDto,
    entry: {
      action: string;
      entityType: string;
      entityId: string;
      summary: string;
      before?: unknown;
      after?: unknown;
    }
  ): Promise<string> {
    const prevRes = await new this.sqlLib.Request(tx).query(`
      SELECT TOP 1 entry_hash FROM dbo.audit_logs WITH (UPDLOCK, HOLDLOCK)
      WHERE entry_hash IS NOT NULL
      ORDER BY id DESC;
    `);
    const prevHash = prevRes.recordset[0]?.entry_hash
      ? String(prevRes.recordset[0].entry_hash).trim()
      : GENESIS_AUDIT_HASH;

    const rec = buildChainedAuditRecord(
      {
        actorUserId: actor.id,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        summary: entry.summary,
        before: entry.before,
        after: entry.after,
      },
      prevHash
    );

    const req = new this.sqlLib.Request(tx);
    req.input('actor_user_id', this.sqlLib.NVarChar(64), rec.actorUserId);
    req.input('action', this.sqlLib.NVarChar(80), rec.action);
    req.input('entity_type', this.sqlLib.NVarChar(64), rec.entityType);
    req.input('entity_id', this.sqlLib.NVarChar(128), rec.entityId);
    req.input('summary', this.sqlLib.NVarChar(500), rec.summary);
    req.input('before_json', this.sqlLib.NVarChar(this.sqlLib.MAX), rec.beforeJson);
    req.input('after_json', this.sqlLib.NVarChar(this.sqlLib.MAX), rec.afterJson);
    req.input('prev_hash', this.sqlLib.Char(64), rec.prevHash);
    req.input('entry_hash', this.sqlLib.Char(64), rec.entryHash);
    await req.query(`
      INSERT INTO dbo.audit_logs (
        actor_user_id, action, entity_type, entity_id, summary,
        before_json, after_json, prev_hash, entry_hash
      )
      VALUES (
        @actor_user_id, @action, @entity_type, @entity_id, @summary,
        @before_json, @after_json, @prev_hash, @entry_hash
      );
    `);
    return rec.entryHash;
  }

  async listFiscalPeriods(): Promise<FiscalPeriodRecord[]> {
    const res = await this.pool.request().query(`
      SELECT id, code, title, start_date, end_date, status, closed_by, closed_at, reopen_audit_id, created_at
      FROM dbo.fiscal_periods
      ORDER BY start_date DESC;
    `);
    return (res.recordset as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      code: String(r.code),
      title: String(r.title),
      startDate: toIsoDateOnly(r.start_date as Date | string),
      endDate: toIsoDateOnly(r.end_date as Date | string),
      status: String(r.status) as FiscalPeriodStatus,
      closedBy: r.closed_by ? String(r.closed_by) : null,
      closedAt: r.closed_at ? new Date(r.closed_at as Date | string).toISOString() : null,
      reopenAuditId: r.reopen_audit_id ? String(r.reopen_audit_id) : null,
      createdAt: new Date(r.created_at as Date | string).toISOString(),
    }));
  }

  async createFiscalPeriodTx(
    actor: PublicUserDto,
    input: { code: string; title: string; startDate: string; endDate: string }
  ) {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin();
    try {
      const id = `fp-${crypto.randomUUID()}`;
      const req = new this.sqlLib.Request(tx);
      req.input('id', this.sqlLib.NVarChar(64), id);
      req.input('code', this.sqlLib.NVarChar(32), input.code);
      req.input('title', this.sqlLib.NVarChar(120), input.title);
      req.input('start_date', this.sqlLib.Date, new Date(`${input.startDate}T00:00:00.000Z`));
      req.input('end_date', this.sqlLib.Date, new Date(`${input.endDate}T00:00:00.000Z`));
      await req.query(`
        INSERT INTO dbo.fiscal_periods (id, code, title, start_date, end_date, status)
        VALUES (@id, @code, @title, @start_date, @end_date, N'open');
      `);
      await this.appendAuditInTx(tx, actor, {
        action: 'fiscal_period.create',
        entityType: 'fiscal_period',
        entityId: id,
        summary: `تعریف دوره مالی ${input.code} (${input.title})`,
        after: input,
      });
      await tx.commit();
      return {
        ok: true as const,
        record: {
          id,
          code: input.code,
          title: input.title,
          startDate: input.startDate,
          endDate: input.endDate,
          status: 'open' as FiscalPeriodStatus,
          createdAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      return {
        ok: false as const,
        status: 409,
        code: 'PERIOD_CREATE_FAILED',
        error: err instanceof Error ? err.message : 'ثبت دوره مالی ناموفق بود.',
      };
    }
  }

  async transitionFiscalPeriodStatusTx(
    actor: PublicUserDto,
    input: { id: string; targetStatus: FiscalPeriodStatus; reason: string }
  ) {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin();
    try {
      const readReq = new this.sqlLib.Request(tx);
      readReq.input('id', this.sqlLib.NVarChar(64), input.id);
      const curRes = await readReq.query(`
        SELECT id, code, title, start_date, end_date, status, created_at
        FROM dbo.fiscal_periods WITH (UPDLOCK, ROWLOCK)
        WHERE id = @id;
      `);
      if (curRes.recordset.length === 0) {
        await tx.rollback();
        return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'دوره مالی یافت نشد.' };
      }
      const cur = curRes.recordset[0] as Record<string, unknown>;
      const prevStatus = String(cur.status) as FiscalPeriodStatus;
      const auditHash = await this.appendAuditInTx(tx, actor, {
        action: `fiscal_period.${input.targetStatus}`,
        entityType: 'fiscal_period',
        entityId: input.id,
        summary: `تغییر وضعیت دوره ${String(cur.code)} از ${prevStatus} به ${input.targetStatus} — علت: ${input.reason}`.slice(0, 500),
        before: { status: prevStatus },
        after: { status: input.targetStatus, reason: input.reason },
      });

      const updReq = new this.sqlLib.Request(tx);
      updReq.input('id', this.sqlLib.NVarChar(64), input.id);
      updReq.input('status', this.sqlLib.NVarChar(24), input.targetStatus);
      updReq.input('closed_by', this.sqlLib.NVarChar(64), input.targetStatus === 'open' ? null : actor.id);
      updReq.input('reopen_audit_id', this.sqlLib.NVarChar(128), input.targetStatus === 'open' ? auditHash : null);
      await updReq.query(`
        UPDATE dbo.fiscal_periods
        SET status = @status,
            closed_by = @closed_by,
            closed_at = CASE WHEN @status = N'open' THEN NULL ELSE SYSUTCDATETIME() END,
            reopen_audit_id = CASE WHEN @status = N'open' THEN @reopen_audit_id ELSE reopen_audit_id END,
            updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      `);

      await tx.commit();
      return {
        ok: true as const,
        auditEntryHash: auditHash,
        record: {
          id: input.id,
          code: String(cur.code),
          title: String(cur.title),
          startDate: toIsoDateOnly(cur.start_date as Date | string),
          endDate: toIsoDateOnly(cur.end_date as Date | string),
          status: input.targetStatus,
          closedBy: input.targetStatus === 'open' ? null : actor.id,
          closedAt: input.targetStatus === 'open' ? null : new Date().toISOString(),
          reopenAuditId: input.targetStatus === 'open' ? auditHash : null,
          createdAt: new Date(cur.created_at as Date | string).toISOString(),
        },
      };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      return {
        ok: false as const,
        status: 500,
        code: 'PERIOD_UPDATE_FAILED',
        error: err instanceof Error ? err.message : 'به‌روزرسانی وضعیت دوره مالی ناموفق بود.',
      };
    }
  }

  async listTaxRules(): Promise<TaxRuleVersionRecord[]> {
    const res = await this.pool.request().query(`
      SELECT id, rule_code, effective_from, effective_to, vat_percent, verified_by_admin, reference_note, created_by, created_at
      FROM dbo.tax_rule_versions
      ORDER BY effective_from DESC;
    `);
    return (res.recordset as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      ruleCode: String(r.rule_code),
      effectiveFrom: toIsoDateOnly(r.effective_from as Date | string),
      effectiveTo: r.effective_to ? toIsoDateOnly(r.effective_to as Date | string) : null,
      vatPercent: Decimal.from(String(r.vat_percent ?? '0')).toString(),
      verifiedByAdmin: Boolean(r.verified_by_admin),
      referenceNote: r.reference_note ? String(r.reference_note) : null,
      createdBy: r.created_by ? String(r.created_by) : null,
      createdAt: new Date(r.created_at as Date | string).toISOString(),
    }));
  }

  async createTaxRuleTx(
    actor: PublicUserDto,
    input: {
      ruleCode: string;
      effectiveFrom: string;
      effectiveTo?: string;
      vatPercent: string;
      verifiedByAdmin: boolean;
      referenceNote?: string;
    }
  ) {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin();
    try {
      const id = `tax-${crypto.randomUUID()}`;
      const req = new this.sqlLib.Request(tx);
      req.input('id', this.sqlLib.NVarChar(64), id);
      req.input('rule_code', this.sqlLib.NVarChar(48), input.ruleCode);
      req.input('effective_from', this.sqlLib.Date, new Date(`${input.effectiveFrom}T00:00:00.000Z`));
      req.input(
        'effective_to',
        this.sqlLib.Date,
        input.effectiveTo ? new Date(`${input.effectiveTo}T00:00:00.000Z`) : null
      );
      req.input('vat_percent', this.sqlLib.Decimal(5, 2), input.vatPercent);
      req.input('verified_by_admin', this.sqlLib.Bit, input.verifiedByAdmin ? 1 : 0);
      req.input('reference_note', this.sqlLib.NVarChar(400), input.referenceNote ?? null);
      req.input('created_by', this.sqlLib.NVarChar(64), actor.id);
      await req.query(`
        INSERT INTO dbo.tax_rule_versions (
          id, rule_code, effective_from, effective_to, vat_percent, verified_by_admin, reference_note, created_by
        )
        VALUES (
          @id, @rule_code, @effective_from, @effective_to, @vat_percent, @verified_by_admin, @reference_note, @created_by
        );
      `);
      await this.appendAuditInTx(tx, actor, {
        action: 'tax_rule.create',
        entityType: 'tax_rule_version',
        entityId: id,
        summary: `ثبت نرخ مالیات ${input.ruleCode} (${input.vatPercent}%) از ${input.effectiveFrom}`,
        after: input,
      });
      await tx.commit();
      return {
        ok: true as const,
        record: {
          id,
          ruleCode: input.ruleCode,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo ?? null,
          vatPercent: input.vatPercent,
          verifiedByAdmin: input.verifiedByAdmin,
          referenceNote: input.referenceNote ?? null,
          createdBy: actor.id,
          createdAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      return {
        ok: false as const,
        status: 409,
        code: 'TAX_RULE_CREATE_FAILED',
        error: err instanceof Error ? err.message : 'ثبت نرخ مالیات ناموفق بود.',
      };
    }
  }

  async loadChainedAuditRecords(
    limit: number
  ): Promise<Array<AuditChainEntryDto & { raw: ChainedAuditRecord }>> {
    const req = this.pool.request();
    req.input('lim', this.sqlLib.Int, limit);
    const res = await req.query(`
      SELECT TOP (@lim)
        id, company_id, branch_id, actor_user_id, client_id, correlation_id,
        action, entity_type, entity_id, summary, ip_address,
        before_json, after_json, prev_hash, entry_hash, created_at
      FROM dbo.audit_logs
      WHERE entry_hash IS NOT NULL
      ORDER BY id ASC;
    `);
    return (res.recordset as Array<Record<string, unknown>>).map((r) => {
      const createdIso = new Date(r.created_at as Date | string).toISOString();
      const prevHash = String(r.prev_hash || '').trim();
      const entryHash = String(r.entry_hash || '').trim();
      const beforeJson = r.before_json ? String(r.before_json) : null;
      const afterJson = r.after_json ? String(r.after_json) : null;
      return {
        id: Number(r.id),
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: r.entity_id ? String(r.entity_id) : null,
        actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
        clientId: r.client_id ? String(r.client_id) : null,
        summary: String(r.summary),
        beforeJson,
        afterJson,
        prevHash,
        entryHash,
        createdAt: createdIso,
        raw: {
          companyId: r.company_id ? String(r.company_id) : null,
          branchId: r.branch_id ? String(r.branch_id) : null,
          actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
          clientId: r.client_id ? String(r.client_id) : null,
          correlationId: r.correlation_id ? String(r.correlation_id) : null,
          action: String(r.action),
          entityType: String(r.entity_type),
          entityId: r.entity_id ? String(r.entity_id) : null,
          summary: String(r.summary),
          ipAddress: r.ip_address ? String(r.ip_address) : null,
          beforeJson,
          afterJson,
          createdAt: createdIso,
          prevHash,
          entryHash,
        },
      };
    });
  }
}
