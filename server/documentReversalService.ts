import crypto from 'node:crypto';
import type sql from 'mssql';
import type { PublicUserDto } from './authService.ts';
import { formatOfficialDocNumber } from './syncQueueProcessor.ts';
import { Decimal, sumDecimals, type DecimalInput } from '../shared/decimal.ts';
import {
  type DocumentLifecycleStatus,
  type FiscalPeriodStatus,
  type JournalLineInvariantInput,
  assertJournalBalanced,
  buildReversingJournalLines,
  validateDocumentMutation,
  validateFiscalPeriodPosting,
} from '../shared/accountingInvariants.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
  type ChainedAuditRecord,
} from './auditChainService.ts';
import { checkFiscalPeriodInTx, toIsoDateOnly } from './documentSettingsSnapshot.ts';

/**
 * Formal Reversing & Adjusting Voucher Service (Rules 1, 2, 5, 6, 7, 8, 10, 11, 12, 13, 17).
 *
 * Guarantees:
 * - Never physically deletes or directly mutates a posted financial document.
 * - Never reuses document numbers (always allocates a new monotonic official number).
 * - Never edits or deletes `stock_movements`; reverses stock via new append-only movements.
 * - Enforces exact Decimal balancing on every reversing and adjusting journal voucher.
 * - Appends a SHA-256 hash-chained audit record with before/after snapshots in the same transaction.
 */

export interface ReversalActorContext {
  user: PublicUserDto;
  clientId?: string;
  ipAddress?: string;
  correlationId?: string;
  companyId?: string;
  branchId?: string;
}

export interface ReverseJournalInput {
  originalVoucherId: string;
  reason: string;
  reversalDate?: string;
  hasAuthorizedPeriodOverride?: boolean;
  overrideAuditId?: string;
}

export interface AdjustJournalInput {
  originalVoucherId: string;
  reason: string;
  adjustmentDate?: string;
  lines: Array<{
    accountCode: string;
    accountName: string;
    debit: DecimalInput;
    credit: DecimalInput;
    description?: string;
  }>;
  hasAuthorizedPeriodOverride?: boolean;
  overrideAuditId?: string;
}

export interface ReverseInvoiceInput {
  originalInvoiceId: string;
  reason: string;
  reversalDate?: string;
  hasAuthorizedPeriodOverride?: boolean;
  overrideAuditId?: string;
}

export interface ReversalOperationResult {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  originalId?: string;
  originalNumber?: string;
  newDocumentId?: string;
  newDocumentNumber?: string;
  newInventoryVoucherId?: string;
  newInventoryVoucherNumber?: string;
  newJournalVoucherId?: string;
  newJournalVoucherNumber?: string;
  totalAmountExact?: string;
  auditEntryHash?: string;
}

export interface DocumentReversalStore {
  reverseJournalVoucherTx(
    ctx: ReversalActorContext,
    input: ReverseJournalInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult>;
  adjustJournalVoucherTx(
    ctx: ReversalActorContext,
    input: AdjustJournalInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult>;
  reverseInvoiceTx(
    ctx: ReversalActorContext,
    input: ReverseInvoiceInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult>;
}

export function canUserReverseDocument(user: PublicUserDto, docKind: 'invoice' | 'journal'): boolean {
  if (user.isAdmin) return true;
  if (docKind === 'invoice') {
    return Boolean(
      user.permissions['sales_void'] ||
        user.permissions['sales_delete'] ||
        user.permissions['documents_reverse']
    );
  }
  return Boolean(
    user.permissions['accounting_reverse'] ||
      user.permissions['journal_reverse'] ||
      user.permissions['documents_reverse']
  );
}

export class DocumentReversalService {
  private store: DocumentReversalStore;

  constructor(store: DocumentReversalStore) {
    this.store = store;
  }

  async reverseJournalVoucher(
    ctx: ReversalActorContext,
    input: ReverseJournalInput
  ): Promise<ReversalOperationResult> {
    const originalId = String(input.originalVoucherId || '').trim();
    const reason = String(input.reason || '').trim();
    if (!originalId) {
      return { ok: false, status: 400, code: 'INVALID_ID', error: 'شناسه سند حسابداری نامعتبر است.' };
    }
    const hasPrivilege = canUserReverseDocument(ctx.user, 'journal');
    if (!hasPrivilege) {
      return {
        ok: false,
        status: 403,
        code: 'PERMISSION_DENIED',
        error: 'کاربر مجوز صدور سند معکوس حسابداری را ندارد.',
      };
    }
    if (reason.length < 5) {
      return {
        ok: false,
        status: 400,
        code: 'REASON_REQUIRED',
        error: 'ثبت علت مشخص (حداقل ۵ کاراکتر) برای صدور سند معکوس الزامی است.',
      };
    }
    return this.store.reverseJournalVoucherTx(
      ctx,
      { ...input, originalVoucherId: originalId, reason },
      hasPrivilege
    );
  }

  async adjustJournalVoucher(
    ctx: ReversalActorContext,
    input: AdjustJournalInput
  ): Promise<ReversalOperationResult> {
    const originalId = String(input.originalVoucherId || '').trim();
    const reason = String(input.reason || '').trim();
    if (!originalId) {
      return { ok: false, status: 400, code: 'INVALID_ID', error: 'شناسه سند مبدأ نامعتبر است.' };
    }
    const hasPrivilege = canUserReverseDocument(ctx.user, 'journal');
    if (!hasPrivilege) {
      return {
        ok: false,
        status: 403,
        code: 'PERMISSION_DENIED',
        error: 'کاربر مجوز صدور سند اصلاحی حسابداری را ندارد.',
      };
    }
    if (reason.length < 5) {
      return {
        ok: false,
        status: 400,
        code: 'REASON_REQUIRED',
        error: 'ثبت علت مشخص (حداقل ۵ کاراکتر) برای صدور سند اصلاحی الزامی است.',
      };
    }
    const balanceCheck = assertJournalBalanced(input.lines);
    if (!balanceCheck.ok) {
      return {
        ok: false,
        status: 400,
        code: balanceCheck.errorCode ?? 'UNBALANCED_JOURNAL',
        error: balanceCheck.error ?? 'سند اصلاحی تراز نیست.',
      };
    }
    return this.store.adjustJournalVoucherTx(
      ctx,
      { ...input, originalVoucherId: originalId, reason },
      hasPrivilege
    );
  }

  async reverseInvoice(
    ctx: ReversalActorContext,
    input: ReverseInvoiceInput
  ): Promise<ReversalOperationResult> {
    const originalId = String(input.originalInvoiceId || '').trim();
    const reason = String(input.reason || '').trim();
    if (!originalId) {
      return { ok: false, status: 400, code: 'INVALID_ID', error: 'شناسه فاکتور مبدأ نامعتبر است.' };
    }
    const hasPrivilege = canUserReverseDocument(ctx.user, 'invoice');
    if (!hasPrivilege) {
      return {
        ok: false,
        status: 403,
        code: 'PERMISSION_DENIED',
        error: 'کاربر مجوز ابطال/معکوس‌سازی فاکتور قطعی را ندارد.',
      };
    }
    if (reason.length < 5) {
      return {
        ok: false,
        status: 400,
        code: 'REASON_REQUIRED',
        error: 'ثبت علت مشخص (حداقل ۵ کاراکتر) برای ابطال یا معکوس‌سازی فاکتور الزامی است.',
      };
    }
    return this.store.reverseInvoiceTx(
      ctx,
      { ...input, originalInvoiceId: originalId, reason },
      hasPrivilege
    );
  }
}

export class MssqlDocumentReversalStore implements DocumentReversalStore {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  private async allocateCounterInTx(
    tx: sql.Transaction,
    counterKey: string,
    defaultPrefix: string,
    defaultStart: number
  ): Promise<string> {
    const ensureReq = new this.sqlLib.Request(tx);
    ensureReq.input('key', this.sqlLib.NVarChar(64), counterKey);
    ensureReq.input('prefix', this.sqlLib.NVarChar(16), defaultPrefix);
    ensureReq.input('start', this.sqlLib.BigInt, defaultStart);
    await ensureReq.query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.document_counters WITH (UPDLOCK, HOLDLOCK) WHERE counter_key = @key)
        INSERT INTO dbo.document_counters (counter_key, prefix, next_value)
        VALUES (@key, @prefix, @start);
    `);

    const readReq = new this.sqlLib.Request(tx);
    readReq.input('key', this.sqlLib.NVarChar(64), counterKey);
    const cur = await readReq.query(`
      SELECT prefix, next_value FROM dbo.document_counters WITH (UPDLOCK, ROWLOCK) WHERE counter_key = @key;
    `);
    const prefix = String(cur.recordset[0]?.prefix ?? defaultPrefix);
    const seq = Number(cur.recordset[0]?.next_value ?? defaultStart);

    const updReq = new this.sqlLib.Request(tx);
    updReq.input('key', this.sqlLib.NVarChar(64), counterKey);
    updReq.input('next', this.sqlLib.BigInt, seq + 1);
    await updReq.query(`
      UPDATE dbo.document_counters SET next_value = @next, updated_at = SYSUTCDATETIME() WHERE counter_key = @key;
    `);
    return formatOfficialDocNumber(prefix, seq);
  }

  private async appendChainedAuditInTx(
    tx: sql.Transaction,
    ctx: ReversalActorContext,
    entry: {
      action: string;
      entityType: string;
      entityId: string;
      summary: string;
      before?: unknown;
      after?: unknown;
    }
  ): Promise<ChainedAuditRecord> {
    const prevRes = await new this.sqlLib.Request(tx).query(`
      SELECT TOP 1 entry_hash FROM dbo.audit_logs WITH (UPDLOCK, HOLDLOCK)
      WHERE entry_hash IS NOT NULL
      ORDER BY id DESC;
    `);
    const prevHash = prevRes.recordset[0]?.entry_hash
      ? String(prevRes.recordset[0].entry_hash).trim()
      : GENESIS_AUDIT_HASH;

    const record = buildChainedAuditRecord(
      {
        companyId: ctx.companyId ?? null,
        branchId: ctx.branchId ?? null,
        actorUserId: ctx.user.id,
        clientId: ctx.clientId ?? null,
        correlationId: ctx.correlationId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        summary: entry.summary,
        ipAddress: ctx.ipAddress ?? null,
        before: entry.before,
        after: entry.after,
      },
      prevHash
    );

    const req = new this.sqlLib.Request(tx);
    req.input('actor_user_id', this.sqlLib.NVarChar(64), record.actorUserId);
    req.input('company_id', this.sqlLib.NVarChar(64), record.companyId);
    req.input('branch_id', this.sqlLib.NVarChar(64), record.branchId);
    req.input('client_id', this.sqlLib.NVarChar(100), record.clientId);
    req.input('correlation_id', this.sqlLib.NVarChar(120), record.correlationId);
    req.input('action', this.sqlLib.NVarChar(80), record.action);
    req.input('entity_type', this.sqlLib.NVarChar(64), record.entityType);
    req.input('entity_id', this.sqlLib.NVarChar(128), record.entityId);
    req.input('summary', this.sqlLib.NVarChar(500), record.summary);
    req.input('ip_address', this.sqlLib.NVarChar(64), record.ipAddress);
    req.input('before_json', this.sqlLib.NVarChar(this.sqlLib.MAX), record.beforeJson);
    req.input('after_json', this.sqlLib.NVarChar(this.sqlLib.MAX), record.afterJson);
    req.input('prev_hash', this.sqlLib.Char(64), record.prevHash);
    req.input('entry_hash', this.sqlLib.Char(64), record.entryHash);
    await req.query(`
      INSERT INTO dbo.audit_logs (
        actor_user_id, company_id, branch_id, client_id, correlation_id,
        action, entity_type, entity_id, summary, ip_address,
        before_json, after_json, prev_hash, entry_hash
      )
      VALUES (
        @actor_user_id, @company_id, @branch_id, @client_id, @correlation_id,
        @action, @entity_type, @entity_id, @summary, @ip_address,
        @before_json, @after_json, @prev_hash, @entry_hash
      );
    `);

    return record;
  }

  async reverseJournalVoucherTx(
    ctx: ReversalActorContext,
    input: ReverseJournalInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult> {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin(this.sqlLib.ISOLATION_LEVEL.READ_COMMITTED);
    try {
      const readReq = new this.sqlLib.Request(tx);
      readReq.input('id', this.sqlLib.NVarChar(64), input.originalVoucherId);
      const origRes = await readReq.query(`
        SELECT id, voucher_number, voucher_date, total_debit, total_credit,
               document_status, fiscal_period_id, settings_snapshot_json
        FROM dbo.journal_vouchers WITH (UPDLOCK, ROWLOCK)
        WHERE id = @id;
      `);
      if (origRes.recordset.length === 0) {
        await tx.rollback();
        return { ok: false, status: 404, code: 'NOT_FOUND', error: 'سند حسابداری مبدأ یافت نشد.' };
      }

      const orig = origRes.recordset[0] as Record<string, unknown>;
      const currentStatus = String(orig.document_status || 'posted') as DocumentLifecycleStatus;
      const mutCheck = validateDocumentMutation({
        currentStatus,
        operation: 'reverse',
        hasPrivilege,
        reason: input.reason,
      });
      if (!mutCheck.ok) {
        await tx.rollback();
        return { ok: false, status: mutCheck.code === 'PERMISSION_DENIED' ? 403 : 409, code: mutCheck.code, error: mutCheck.error };
      }

      const revDateIso = toIsoDateOnly(input.reversalDate);
      const periodCheck = await checkFiscalPeriodInTx(tx, this.sqlLib, revDateIso, {
        hasAuthorizedOverride: input.hasAuthorizedPeriodOverride,
        overrideAuditId: input.overrideAuditId,
      });
      if (!periodCheck.ok) {
        await tx.rollback();
        return { ok: false, status: 409, code: periodCheck.code, error: periodCheck.error };
      }

      const linesReq = new this.sqlLib.Request(tx);
      linesReq.input('vid', this.sqlLib.NVarChar(64), input.originalVoucherId);
      const linesRes = await linesReq.query(`
        SELECT account_code, account_name, description, debit, credit
        FROM dbo.journal_voucher_lines
        WHERE voucher_id = @vid;
      `);
      const originalLines: JournalLineInvariantInput[] = (
        linesRes.recordset as Array<Record<string, unknown>>
      ).map((r) => ({
        accountCode: String(r.account_code),
        accountName: String(r.account_name),
        description: r.description ? String(r.description) : undefined,
        debit: String(r.debit ?? '0'),
        credit: String(r.credit ?? '0'),
      }));

      const origNumber = String(orig.voucher_number);
      const revLines = buildReversingJournalLines(originalLines, `سند ${origNumber} — ${input.reason}`);
      const balanced = assertJournalBalanced(revLines);
      if (!balanced.ok) {
        await tx.rollback();
        return { ok: false, status: 400, code: balanced.errorCode, error: balanced.error };
      }

      const newNumber = await this.allocateCounterInTx(tx, 'journal_voucher', 'س', 1001);
      const newId = `jv-${crypto.randomUUID()}`;
      const insReq = new this.sqlLib.Request(tx);
      insReq.input('id', this.sqlLib.NVarChar(64), newId);
      insReq.input('voucher_number', this.sqlLib.NVarChar(64), newNumber);
      insReq.input('voucher_date', this.sqlLib.Date, new Date(`${revDateIso}T00:00:00.000Z`));
      insReq.input('description', this.sqlLib.NVarChar(500), `سند معکوس بابت ${origNumber}: ${input.reason}`.slice(0, 500));
      insReq.input('total_debit', this.sqlLib.Decimal(19, 0), balanced.totalDebit);
      insReq.input('total_credit', this.sqlLib.Decimal(19, 0), balanced.totalCredit);
      insReq.input('source_document_type', this.sqlLib.NVarChar(32), 'reversal');
      insReq.input('source_document_id', this.sqlLib.NVarChar(64), input.originalVoucherId);
      insReq.input('reversal_of_id', this.sqlLib.NVarChar(64), input.originalVoucherId);
      insReq.input('fiscal_period_id', this.sqlLib.NVarChar(64), periodCheck.fiscalPeriodId ?? null);
      insReq.input(
        'settings_snapshot_json',
        this.sqlLib.NVarChar(this.sqlLib.MAX),
        orig.settings_snapshot_json ? String(orig.settings_snapshot_json) : null
      );
      insReq.input('correlation_id', this.sqlLib.NVarChar(120), ctx.correlationId ?? newId);
      insReq.input('client_id', this.sqlLib.NVarChar(100), ctx.clientId ?? null);
      insReq.input('created_by', this.sqlLib.NVarChar(64), ctx.user.id);
      await insReq.query(`
        INSERT INTO dbo.journal_vouchers (
          id, voucher_number, voucher_date, description, total_debit, total_credit,
          source_document_type, source_document_id, document_status, reversal_of_id,
          fiscal_period_id, settings_snapshot_json, correlation_id, client_id, created_by
        )
        VALUES (
          @id, @voucher_number, @voucher_date, @description, @total_debit, @total_credit,
          @source_document_type, @source_document_id, N'posted', @reversal_of_id,
          @fiscal_period_id, @settings_snapshot_json, @correlation_id, @client_id, @created_by
        );
      `);

      for (const jl of revLines) {
        const jlReq = new this.sqlLib.Request(tx);
        jlReq.input('id', this.sqlLib.NVarChar(64), `jvl-${crypto.randomUUID()}`);
        jlReq.input('voucher_id', this.sqlLib.NVarChar(64), newId);
        jlReq.input('account_code', this.sqlLib.NVarChar(40), jl.accountCode);
        jlReq.input('account_name', this.sqlLib.NVarChar(160), jl.accountName);
        jlReq.input('description', this.sqlLib.NVarChar(400), (jl.description ?? '').slice(0, 400));
        jlReq.input('debit', this.sqlLib.Decimal(19, 0), Decimal.from(jl.debit).toSQLDecimal19_0());
        jlReq.input('credit', this.sqlLib.Decimal(19, 0), Decimal.from(jl.credit).toSQLDecimal19_0());
        await jlReq.query(`
          INSERT INTO dbo.journal_voucher_lines (id, voucher_id, account_code, account_name, description, debit, credit)
          VALUES (@id, @voucher_id, @account_code, @account_name, @description, @debit, @credit);
        `);
      }

      // Status-only update on original (allowed by TR_journal_vouchers_immutable)
      const markReq = new this.sqlLib.Request(tx);
      markReq.input('id', this.sqlLib.NVarChar(64), input.originalVoucherId);
      await markReq.query(`
        UPDATE dbo.journal_vouchers SET document_status = N'reversed', updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      `);

      const audit = await this.appendChainedAuditInTx(tx, ctx, {
        action: 'journal_voucher.reverse',
        entityType: 'journal_voucher',
        entityId: input.originalVoucherId,
        summary: `معکوس‌سازی سند ${origNumber} با سند جدید ${newNumber} — علت: ${input.reason}`.slice(0, 500),
        before: { id: input.originalVoucherId, voucherNumber: origNumber, documentStatus: currentStatus },
        after: {
          originalStatus: 'reversed',
          reversalVoucherId: newId,
          reversalVoucherNumber: newNumber,
          totalAmountExact: balanced.totalDebit,
          reason: input.reason,
        },
      });

      await tx.commit();
      return {
        ok: true,
        status: 200,
        originalId: input.originalVoucherId,
        originalNumber: origNumber,
        newDocumentId: newId,
        newDocumentNumber: newNumber,
        newJournalVoucherId: newId,
        newJournalVoucherNumber: newNumber,
        totalAmountExact: balanced.totalDebit,
        auditEntryHash: audit.entryHash,
      };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      return {
        ok: false,
        status: 500,
        code: 'REVERSAL_TX_FAILED',
        error: err instanceof Error ? err.message : 'خطا در صدور سند معکوس.',
      };
    }
  }

  async adjustJournalVoucherTx(
    ctx: ReversalActorContext,
    input: AdjustJournalInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult> {
    if (!hasPrivilege) {
      return { ok: false, status: 403, code: 'PERMISSION_DENIED', error: 'عدم دسترسی.' };
    }
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin(this.sqlLib.ISOLATION_LEVEL.READ_COMMITTED);
    try {
      const readReq = new this.sqlLib.Request(tx);
      readReq.input('id', this.sqlLib.NVarChar(64), input.originalVoucherId);
      const origRes = await readReq.query(`
        SELECT id, voucher_number, document_status, settings_snapshot_json
        FROM dbo.journal_vouchers WITH (UPDLOCK, ROWLOCK)
        WHERE id = @id;
      `);
      if (origRes.recordset.length === 0) {
        await tx.rollback();
        return { ok: false, status: 404, code: 'NOT_FOUND', error: 'سند حسابداری مبدأ یافت نشد.' };
      }
      const orig = origRes.recordset[0] as Record<string, unknown>;
      const origNumber = String(orig.voucher_number);

      const adjDateIso = toIsoDateOnly(input.adjustmentDate);
      const periodCheck = await checkFiscalPeriodInTx(tx, this.sqlLib, adjDateIso, {
        hasAuthorizedOverride: input.hasAuthorizedPeriodOverride,
        overrideAuditId: input.overrideAuditId,
      });
      if (!periodCheck.ok) {
        await tx.rollback();
        return { ok: false, status: 409, code: periodCheck.code, error: periodCheck.error };
      }

      const balanced = assertJournalBalanced(input.lines);
      if (!balanced.ok) {
        await tx.rollback();
        return { ok: false, status: 400, code: balanced.errorCode, error: balanced.error };
      }

      const newNumber = await this.allocateCounterInTx(tx, 'journal_voucher', 'س', 1001);
      const newId = `jv-${crypto.randomUUID()}`;
      const insReq = new this.sqlLib.Request(tx);
      insReq.input('id', this.sqlLib.NVarChar(64), newId);
      insReq.input('voucher_number', this.sqlLib.NVarChar(64), newNumber);
      insReq.input('voucher_date', this.sqlLib.Date, new Date(`${adjDateIso}T00:00:00.000Z`));
      insReq.input('description', this.sqlLib.NVarChar(500), `سند اصلاحی بابت ${origNumber}: ${input.reason}`.slice(0, 500));
      insReq.input('total_debit', this.sqlLib.Decimal(19, 0), balanced.totalDebit);
      insReq.input('total_credit', this.sqlLib.Decimal(19, 0), balanced.totalCredit);
      insReq.input('source_document_type', this.sqlLib.NVarChar(32), 'adjustment');
      insReq.input('source_document_id', this.sqlLib.NVarChar(64), input.originalVoucherId);
      insReq.input('adjustment_of_id', this.sqlLib.NVarChar(64), input.originalVoucherId);
      insReq.input('fiscal_period_id', this.sqlLib.NVarChar(64), periodCheck.fiscalPeriodId ?? null);
      insReq.input(
        'settings_snapshot_json',
        this.sqlLib.NVarChar(this.sqlLib.MAX),
        orig.settings_snapshot_json ? String(orig.settings_snapshot_json) : null
      );
      insReq.input('correlation_id', this.sqlLib.NVarChar(120), ctx.correlationId ?? newId);
      insReq.input('client_id', this.sqlLib.NVarChar(100), ctx.clientId ?? null);
      insReq.input('created_by', this.sqlLib.NVarChar(64), ctx.user.id);
      await insReq.query(`
        INSERT INTO dbo.journal_vouchers (
          id, voucher_number, voucher_date, description, total_debit, total_credit,
          source_document_type, source_document_id, document_status, adjustment_of_id,
          fiscal_period_id, settings_snapshot_json, correlation_id, client_id, created_by
        )
        VALUES (
          @id, @voucher_number, @voucher_date, @description, @total_debit, @total_credit,
          @source_document_type, @source_document_id, N'posted', @adjustment_of_id,
          @fiscal_period_id, @settings_snapshot_json, @correlation_id, @client_id, @created_by
        );
      `);

      for (const jl of input.lines) {
        const jlReq = new this.sqlLib.Request(tx);
        jlReq.input('id', this.sqlLib.NVarChar(64), `jvl-${crypto.randomUUID()}`);
        jlReq.input('voucher_id', this.sqlLib.NVarChar(64), newId);
        jlReq.input('account_code', this.sqlLib.NVarChar(40), jl.accountCode);
        jlReq.input('account_name', this.sqlLib.NVarChar(160), jl.accountName);
        jlReq.input('description', this.sqlLib.NVarChar(400), (jl.description ?? `اصلاح سند ${origNumber}`).slice(0, 400));
        jlReq.input('debit', this.sqlLib.Decimal(19, 0), Decimal.from(jl.debit).toSQLDecimal19_0());
        jlReq.input('credit', this.sqlLib.Decimal(19, 0), Decimal.from(jl.credit).toSQLDecimal19_0());
        await jlReq.query(`
          INSERT INTO dbo.journal_voucher_lines (id, voucher_id, account_code, account_name, description, debit, credit)
          VALUES (@id, @voucher_id, @account_code, @account_name, @description, @debit, @credit);
        `);
      }

      const audit = await this.appendChainedAuditInTx(tx, ctx, {
        action: 'journal_voucher.adjust',
        entityType: 'journal_voucher',
        entityId: input.originalVoucherId,
        summary: `ثبت سند اصلاحی ${newNumber} برای سند ${origNumber} — علت: ${input.reason}`.slice(0, 500),
        before: { id: input.originalVoucherId, voucherNumber: origNumber, documentStatus: String(orig.document_status) },
        after: {
          adjustmentVoucherId: newId,
          adjustmentVoucherNumber: newNumber,
          totalAmountExact: balanced.totalDebit,
          reason: input.reason,
        },
      });

      await tx.commit();
      return {
        ok: true,
        status: 200,
        originalId: input.originalVoucherId,
        originalNumber: origNumber,
        newDocumentId: newId,
        newDocumentNumber: newNumber,
        newJournalVoucherId: newId,
        newJournalVoucherNumber: newNumber,
        totalAmountExact: balanced.totalDebit,
        auditEntryHash: audit.entryHash,
      };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      return {
        ok: false,
        status: 500,
        code: 'ADJUSTMENT_TX_FAILED',
        error: err instanceof Error ? err.message : 'خطا در صدور سند اصلاحی.',
      };
    }
  }

  async reverseInvoiceTx(
    ctx: ReversalActorContext,
    input: ReverseInvoiceInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult> {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin(this.sqlLib.ISOLATION_LEVEL.READ_COMMITTED);
    try {
      const readReq = new this.sqlLib.Request(tx);
      readReq.input('id', this.sqlLib.NVarChar(64), input.originalInvoiceId);
      const origRes = await readReq.query(`
        SELECT id, invoice_number, invoice_type, invoice_date, contact_id, branch_id, warehouse_id,
               subtotal, discount, tax_percent, tax_amount, total_amount, paid_amount,
               document_status, settings_snapshot_json
        FROM dbo.invoices WITH (UPDLOCK, ROWLOCK)
        WHERE id = @id;
      `);
      if (origRes.recordset.length === 0) {
        await tx.rollback();
        return { ok: false, status: 404, code: 'NOT_FOUND', error: 'فاکتور مبدأ یافت نشد.' };
      }

      const orig = origRes.recordset[0] as Record<string, unknown>;
      const currentStatus = String(orig.document_status || 'posted') as DocumentLifecycleStatus;
      const mutCheck = validateDocumentMutation({
        currentStatus,
        operation: 'reverse',
        hasPrivilege,
        reason: input.reason,
      });
      if (!mutCheck.ok) {
        await tx.rollback();
        return { ok: false, status: mutCheck.code === 'PERMISSION_DENIED' ? 403 : 409, code: mutCheck.code, error: mutCheck.error };
      }

      const revDateIso = toIsoDateOnly(input.reversalDate);
      const periodCheck = await checkFiscalPeriodInTx(tx, this.sqlLib, revDateIso, {
        hasAuthorizedOverride: input.hasAuthorizedPeriodOverride,
        overrideAuditId: input.overrideAuditId,
      });
      if (!periodCheck.ok) {
        await tx.rollback();
        return { ok: false, status: 409, code: periodCheck.code, error: periodCheck.error };
      }

      const origNumber = String(orig.invoice_number);
      const isSale = String(orig.invoice_type) === 'sale';
      const totalExact = Decimal.from(String(orig.total_amount ?? '0')).toSQLDecimal19_0();
      const subtotalExact = Decimal.from(String(orig.subtotal ?? '0')).toSQLDecimal19_0();
      const discountExact = Decimal.from(String(orig.discount ?? '0')).toSQLDecimal19_0();
      const taxAmountExact = Decimal.from(String(orig.tax_amount ?? '0')).toSQLDecimal19_0();
      const taxPercentStr = Decimal.from(String(orig.tax_percent ?? '0')).toString();

      // Load original items
      const itemsReq = new this.sqlLib.Request(tx);
      itemsReq.input('iid', this.sqlLib.NVarChar(64), input.originalInvoiceId);
      const itemsRes = await itemsReq.query(`
        SELECT product_id, warehouse_id, quantity, unit_price, unit_cost, line_discount, line_total
        FROM dbo.invoice_items
        WHERE invoice_id = @iid;
      `);
      const origItems = itemsRes.recordset as Array<Record<string, unknown>>;

      // Allocate NEW monotonic document numbers (Rule 3: never reuse old numbers)
      const newInvNumber = await this.allocateCounterInTx(
        tx,
        isSale ? 'sale_invoice' : 'purchase_invoice',
        isSale ? 'ف' : 'خ',
        isSale ? 2001 : 1001
      );
      const newInvVoucherNumber = await this.allocateCounterInTx(
        tx,
        isSale ? 'inventory_voucher_in' : 'inventory_voucher_out',
        isSale ? 'ر' : 'ح',
        1001
      );
      const newJvNumber = await this.allocateCounterInTx(tx, 'journal_voucher', 'س', 1001);

      const newInvId = `inv-${crypto.randomUUID()}`;
      const insInv = new this.sqlLib.Request(tx);
      insInv.input('id', this.sqlLib.NVarChar(64), newInvId);
      insInv.input('invoice_number', this.sqlLib.NVarChar(64), newInvNumber);
      insInv.input('invoice_type', this.sqlLib.NVarChar(16), isSale ? 'sale' : 'purchase');
      insInv.input('invoice_date', this.sqlLib.Date, new Date(`${revDateIso}T00:00:00.000Z`));
      insInv.input('contact_id', this.sqlLib.NVarChar(64), String(orig.contact_id));
      insInv.input('branch_id', this.sqlLib.NVarChar(64), orig.branch_id ? String(orig.branch_id) : null);
      insInv.input('warehouse_id', this.sqlLib.NVarChar(64), orig.warehouse_id ? String(orig.warehouse_id) : null);
      insInv.input('subtotal', this.sqlLib.Decimal(19, 0), subtotalExact);
      insInv.input('discount', this.sqlLib.Decimal(19, 0), discountExact);
      insInv.input('tax_percent', this.sqlLib.Decimal(5, 2), taxPercentStr);
      insInv.input('tax_amount', this.sqlLib.Decimal(19, 0), taxAmountExact);
      insInv.input('total_amount', this.sqlLib.Decimal(19, 0), totalExact);
      insInv.input('paid_amount', this.sqlLib.Decimal(19, 0), '0');
      insInv.input('notes', this.sqlLib.NVarChar(600), `سند معکوس بابت فاکتور ${origNumber}: ${input.reason}`.slice(0, 600));
      insInv.input('reversal_of_id', this.sqlLib.NVarChar(64), input.originalInvoiceId);
      insInv.input('fiscal_period_id', this.sqlLib.NVarChar(64), periodCheck.fiscalPeriodId ?? null);
      insInv.input(
        'settings_snapshot_json',
        this.sqlLib.NVarChar(this.sqlLib.MAX),
        orig.settings_snapshot_json ? String(orig.settings_snapshot_json) : null
      );
      insInv.input('correlation_id', this.sqlLib.NVarChar(120), ctx.correlationId ?? newInvId);
      insInv.input('client_id', this.sqlLib.NVarChar(100), ctx.clientId ?? null);
      insInv.input('created_by', this.sqlLib.NVarChar(64), ctx.user.id);
      await insInv.query(`
        INSERT INTO dbo.invoices (
          id, invoice_number, invoice_type, invoice_date, contact_id, branch_id, warehouse_id,
          subtotal, discount, tax_percent, tax_amount, total_amount, paid_amount, notes,
          document_status, reversal_of_id, fiscal_period_id, settings_snapshot_json,
          correlation_id, client_id, created_by
        )
        VALUES (
          @id, @invoice_number, @invoice_type, @invoice_date, @contact_id, @branch_id, @warehouse_id,
          @subtotal, @discount, @tax_percent, @tax_amount, @total_amount, @paid_amount, @notes,
          N'posted', @reversal_of_id, @fiscal_period_id, @settings_snapshot_json,
          @correlation_id, @client_id, @created_by
        );
      `);

      // Build reversal inventory voucher + append-only stock movements
      let newInvVoucherId: string | undefined;
      if (orig.warehouse_id && origItems.length > 0) {
        const warehouseId = String(orig.warehouse_id);
        newInvVoucherId = `iv-${crypto.randomUUID()}`;
        const totalCostDec = sumDecimals(
          origItems.map((it) =>
            Decimal.from(String(it.quantity ?? '0')).mul(Decimal.from(String(it.unit_cost ?? '0'))).round(0, 'HALF_UP')
          )
        );
        const ivReq = new this.sqlLib.Request(tx);
        ivReq.input('id', this.sqlLib.NVarChar(64), newInvVoucherId);
        ivReq.input('voucher_number', this.sqlLib.NVarChar(64), newInvVoucherNumber);
        ivReq.input('voucher_kind', this.sqlLib.NVarChar(32), isSale ? 'sale_return_receipt' : 'purchase_return_issue');
        ivReq.input('voucher_date', this.sqlLib.Date, new Date(`${revDateIso}T00:00:00.000Z`));
        ivReq.input('warehouse_id', this.sqlLib.NVarChar(64), warehouseId);
        ivReq.input('total_value', this.sqlLib.Decimal(19, 0), totalCostDec.toSQLDecimal19_0());
        ivReq.input('description', this.sqlLib.NVarChar(500), `برگشت انبار بابت معکوس‌سازی فاکتور ${origNumber}`.slice(0, 500));
        ivReq.input('source_document_type', this.sqlLib.NVarChar(32), 'invoice_reversal');
        ivReq.input('source_document_id', this.sqlLib.NVarChar(64), newInvId);
        ivReq.input('reversal_of_id', this.sqlLib.NVarChar(64), input.originalInvoiceId);
        ivReq.input('correlation_id', this.sqlLib.NVarChar(120), ctx.correlationId ?? newInvId);
        ivReq.input('created_by', this.sqlLib.NVarChar(64), ctx.user.id);
        await ivReq.query(`
          INSERT INTO dbo.inventory_vouchers (
            id, voucher_number, voucher_kind, voucher_date, warehouse_id, total_value,
            description, source_document_type, source_document_id, document_status,
            reversal_of_id, correlation_id, created_by
          )
          VALUES (
            @id, @voucher_number, @voucher_kind, @voucher_date, @warehouse_id, @total_value,
            @description, @source_document_type, @source_document_id, N'posted',
            @reversal_of_id, @correlation_id, @created_by
          );
        `);

        for (const it of origItems) {
          const qtyDec = Decimal.from(String(it.quantity ?? '0')).round(4, 'HALF_UP');
          const costDec = Decimal.from(String(it.unit_cost ?? '0')).round(0, 'HALF_UP');
          const lineValue = qtyDec.mul(costDec).toSQLDecimal19_0();

          const iviReq = new this.sqlLib.Request(tx);
          iviReq.input('id', this.sqlLib.NVarChar(64), `ivi-${crypto.randomUUID()}`);
          iviReq.input('voucher_id', this.sqlLib.NVarChar(64), newInvVoucherId);
          iviReq.input('product_id', this.sqlLib.NVarChar(64), String(it.product_id));
          iviReq.input('quantity', this.sqlLib.Decimal(19, 4), qtyDec.toSQLDecimal19_4());
          iviReq.input('unit_cost', this.sqlLib.Decimal(19, 0), costDec.toSQLDecimal19_0());
          iviReq.input('line_value', this.sqlLib.Decimal(19, 0), lineValue);
          await iviReq.query(`
            INSERT INTO dbo.inventory_voucher_items (id, voucher_id, product_id, quantity, unit_cost, line_value)
            VALUES (@id, @voucher_id, @product_id, @quantity, @unit_cost, @line_value);
          `);

          // Sale reversal puts goods BACK IN; Purchase reversal takes goods BACK OUT
          const deltaStr = isSale ? qtyDec.toSQLDecimal19_4() : qtyDec.neg().toSQLDecimal19_4();
          const stkReq = new this.sqlLib.Request(tx);
          stkReq.input('pid', this.sqlLib.NVarChar(64), String(it.product_id));
          stkReq.input('delta', this.sqlLib.Decimal(19, 4), deltaStr);
          await stkReq.query(
            'UPDATE dbo.products SET stock = stock + @delta, updated_at = SYSUTCDATETIME() WHERE id = @pid'
          );

          const movReq = new this.sqlLib.Request(tx);
          movReq.input('id', this.sqlLib.NVarChar(64), `sm-${crypto.randomUUID()}`);
          movReq.input('product_id', this.sqlLib.NVarChar(64), String(it.product_id));
          movReq.input('warehouse_id', this.sqlLib.NVarChar(64), warehouseId);
          movReq.input('movement_type', this.sqlLib.NVarChar(24), isSale ? 'in' : 'out');
          movReq.input('quantity', this.sqlLib.Decimal(19, 4), qtyDec.toSQLDecimal19_4());
          movReq.input('unit_cost', this.sqlLib.Decimal(19, 0), costDec.toSQLDecimal19_0());
          movReq.input('source_document_type', this.sqlLib.NVarChar(32), 'invoice_reversal');
          movReq.input('source_document_id', this.sqlLib.NVarChar(64), newInvId);
          movReq.input('reference_number', this.sqlLib.NVarChar(64), newInvVoucherNumber);
          movReq.input('created_by', this.sqlLib.NVarChar(64), ctx.user.id);
          await movReq.query(`
            INSERT INTO dbo.stock_movements (
              id, product_id, warehouse_id, movement_type, quantity, unit_cost,
              source_document_type, source_document_id, reference_number, created_by
            )
            VALUES (
              @id, @product_id, @warehouse_id, @movement_type, @quantity, @unit_cost,
              @source_document_type, @source_document_id, @reference_number, @created_by
            );
          `);
        }
      }

      // Reverse journal voucher lines
      const origJvReq = new this.sqlLib.Request(tx);
      origJvReq.input('sid', this.sqlLib.NVarChar(64), input.originalInvoiceId);
      const origJvRes = await origJvReq.query(`
        SELECT TOP 1 id FROM dbo.journal_vouchers
        WHERE source_document_type = N'invoice' AND source_document_id = @sid;
      `);
      const origJvId = origJvRes.recordset[0]?.id ? String(origJvRes.recordset[0].id) : undefined;

      let revLines: JournalLineInvariantInput[];
      if (origJvId) {
        const jlReq = new this.sqlLib.Request(tx);
        jlReq.input('vid', this.sqlLib.NVarChar(64), origJvId);
        const jlRes = await jlReq.query(`
          SELECT account_code, account_name, description, debit, credit
          FROM dbo.journal_voucher_lines WHERE voucher_id = @vid;
        `);
        const origLines = (jlRes.recordset as Array<Record<string, unknown>>).map((r) => ({
          accountCode: String(r.account_code),
          accountName: String(r.account_name),
          description: r.description ? String(r.description) : undefined,
          debit: String(r.debit ?? '0'),
          credit: String(r.credit ?? '0'),
        }));
        revLines = buildReversingJournalLines(origLines, `فاکتور ${origNumber}`);
      } else {
        const baseLines: JournalLineInvariantInput[] = isSale
          ? [
              { accountCode: '1103', accountName: 'حساب‌های دریافتنی تجاری', debit: totalExact, credit: '0' },
              { accountCode: '4101', accountName: 'درآمد فروش کالا', debit: '0', credit: totalExact },
            ]
          : [
              { accountCode: '1301', accountName: 'موجودی کالا', debit: totalExact, credit: '0' },
              { accountCode: '2101', accountName: 'حساب‌های پرداختنی تجاری', debit: '0', credit: totalExact },
            ];
        revLines = buildReversingJournalLines(baseLines, `فاکتور ${origNumber}`);
      }

      const balanced = assertJournalBalanced(revLines);
      if (!balanced.ok) {
        await tx.rollback();
        return { ok: false, status: 400, code: balanced.errorCode, error: balanced.error };
      }

      const newJvId = `jv-${crypto.randomUUID()}`;
      const jvReq = new this.sqlLib.Request(tx);
      jvReq.input('id', this.sqlLib.NVarChar(64), newJvId);
      jvReq.input('voucher_number', this.sqlLib.NVarChar(64), newJvNumber);
      jvReq.input('voucher_date', this.sqlLib.Date, new Date(`${revDateIso}T00:00:00.000Z`));
      jvReq.input('description', this.sqlLib.NVarChar(500), `سند حسابداری معکوس بابت فاکتور ${origNumber}`.slice(0, 500));
      jvReq.input('total_debit', this.sqlLib.Decimal(19, 0), balanced.totalDebit);
      jvReq.input('total_credit', this.sqlLib.Decimal(19, 0), balanced.totalCredit);
      jvReq.input('source_document_type', this.sqlLib.NVarChar(32), 'invoice_reversal');
      jvReq.input('source_document_id', this.sqlLib.NVarChar(64), newInvId);
      jvReq.input('reversal_of_id', this.sqlLib.NVarChar(64), origJvId ?? null);
      jvReq.input('fiscal_period_id', this.sqlLib.NVarChar(64), periodCheck.fiscalPeriodId ?? null);
      jvReq.input(
        'settings_snapshot_json',
        this.sqlLib.NVarChar(this.sqlLib.MAX),
        orig.settings_snapshot_json ? String(orig.settings_snapshot_json) : null
      );
      jvReq.input('correlation_id', this.sqlLib.NVarChar(120), ctx.correlationId ?? newInvId);
      jvReq.input('client_id', this.sqlLib.NVarChar(100), ctx.clientId ?? null);
      jvReq.input('created_by', this.sqlLib.NVarChar(64), ctx.user.id);
      await jvReq.query(`
        INSERT INTO dbo.journal_vouchers (
          id, voucher_number, voucher_date, description, total_debit, total_credit,
          source_document_type, source_document_id, document_status, reversal_of_id,
          fiscal_period_id, settings_snapshot_json, correlation_id, client_id, created_by
        )
        VALUES (
          @id, @voucher_number, @voucher_date, @description, @total_debit, @total_credit,
          @source_document_type, @source_document_id, N'posted', @reversal_of_id,
          @fiscal_period_id, @settings_snapshot_json, @correlation_id, @client_id, @created_by
        );
      `);

      for (const jl of revLines) {
        const lReq = new this.sqlLib.Request(tx);
        lReq.input('id', this.sqlLib.NVarChar(64), `jvl-${crypto.randomUUID()}`);
        lReq.input('voucher_id', this.sqlLib.NVarChar(64), newJvId);
        lReq.input('account_code', this.sqlLib.NVarChar(40), jl.accountCode);
        lReq.input('account_name', this.sqlLib.NVarChar(160), jl.accountName);
        lReq.input('description', this.sqlLib.NVarChar(400), (jl.description ?? '').slice(0, 400));
        lReq.input('debit', this.sqlLib.Decimal(19, 0), Decimal.from(jl.debit).toSQLDecimal19_0());
        lReq.input('credit', this.sqlLib.Decimal(19, 0), Decimal.from(jl.credit).toSQLDecimal19_0());
        await lReq.query(`
          INSERT INTO dbo.journal_voucher_lines (id, voucher_id, account_code, account_name, description, debit, credit)
          VALUES (@id, @voucher_id, @account_code, @account_name, @description, @debit, @credit);
        `);
      }

      // Mark original invoice as reversed (status-only update permitted by TR_invoices_immutable)
      const markInv = new this.sqlLib.Request(tx);
      markInv.input('id', this.sqlLib.NVarChar(64), input.originalInvoiceId);
      await markInv.query(`
        UPDATE dbo.invoices SET document_status = N'reversed', updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      `);

      const audit = await this.appendChainedAuditInTx(tx, ctx, {
        action: 'invoice.reverse',
        entityType: 'invoice',
        entityId: input.originalInvoiceId,
        summary: `معکوس‌سازی فاکتور ${origNumber} با فاکتور ${newInvNumber} و سند ${newJvNumber} — علت: ${input.reason}`.slice(0, 500),
        before: { id: input.originalInvoiceId, invoiceNumber: origNumber, documentStatus: currentStatus },
        after: {
          originalStatus: 'reversed',
          reversalInvoiceId: newInvId,
          reversalInvoiceNumber: newInvNumber,
          reversalInventoryVoucherNumber: newInvVoucherNumber,
          reversalJournalVoucherNumber: newJvNumber,
          totalAmountExact: totalExact,
          reason: input.reason,
        },
      });

      await tx.commit();
      return {
        ok: true,
        status: 200,
        originalId: input.originalInvoiceId,
        originalNumber: origNumber,
        newDocumentId: newInvId,
        newDocumentNumber: newInvNumber,
        newInventoryVoucherId: newInvVoucherId,
        newInventoryVoucherNumber: newInvVoucherNumber,
        newJournalVoucherId: newJvId,
        newJournalVoucherNumber: newJvNumber,
        totalAmountExact: totalExact,
        auditEntryHash: audit.entryHash,
      };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      return {
        ok: false,
        status: 500,
        code: 'INVOICE_REVERSAL_TX_FAILED',
        error: err instanceof Error ? err.message : 'خطا در معکوس‌سازی فاکتور.',
      };
    }
  }
}

export function validateStandalonePeriodPosting(params: {
  periodStatus: FiscalPeriodStatus;
  hasAuthorizedOverride?: boolean;
  overrideAuditId?: string;
}) {
  return validateFiscalPeriodPosting({
    periodStatus: params.periodStatus,
    hasAuthorizedOverride: Boolean(params.hasAuthorizedOverride),
    overrideAuditId: params.overrideAuditId,
  });
}
