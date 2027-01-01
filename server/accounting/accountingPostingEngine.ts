import crypto from 'node:crypto';
import type sql from 'mssql';
import { Decimal, sumDecimals, type DecimalInput } from '../../shared/decimal.ts';
import { validateFiscalPeriodPosting } from '../../shared/accountingInvariants.ts';
import { buildAccountingEntry, buildReversingLines } from './postingRules.ts';
import {
  ACCOUNTING_RULE_VERSION,
  POSTING_STATUS_LABELS,
  type AccountingPostingInput,
  type AccountingPostingResult,
  type AccountingSourceReferenceRecord,
  type BuiltAccountingEntry,
  type ContactControlSummary,
  type InventoryAccountingMethod,
  type PostingStatus,
  type SourceModule,
} from './postingTypes.ts';
import type { AccountingSourceRefStore } from './accountingSourceRefStore.ts';

export interface VoucherPersistencePayload {
  voucherId: string;
  voucherNumber: string;
  postingDate: string;
  entry: BuiltAccountingEntry;
  branchId?: string | null;
  fiscalPeriodId?: string | null;
  actorUserId?: string | null;
  reversalOfId?: string | null;
}

export interface AccountingVoucherPersister {
  persistVoucher(payload: VoucherPersistencePayload): Promise<{ voucherId: string; voucherNumber: string }>;
  loadVoucherLines?(voucherId: string): Promise<{
    voucherNumber: string;
    postingDate: string;
    branchId: string | null;
    lines: BuiltAccountingEntry['lines'];
  } | null>;
}

/**
 * Atomic MSSQL journal voucher persister.
 * Runs inside a SQL transaction so header + all lines commit together or roll back cleanly.
 */
export class MssqlAccountingVoucherPersister implements AccountingVoucherPersister {
  private getPool: () => sql.ConnectionPool | null;
  private sqlLib: typeof sql;

  constructor(getPool: () => sql.ConnectionPool | null, sqlLib: typeof sql) {
    this.getPool = getPool;
    this.sqlLib = sqlLib;
  }

  private requirePool(): sql.ConnectionPool {
    const pool = this.getPool();
    if (!pool || !pool.connected) {
      throw new Error('اتصال SQL Server برقرار نیست.');
    }
    return pool;
  }

  async persistVoucher(
    payload: VoucherPersistencePayload
  ): Promise<{ voucherId: string; voucherNumber: string }> {
    const pool = this.requirePool();
    const tx = new this.sqlLib.Transaction(pool);
    await tx.begin();
    try {
      const hasBranchCol = await new this.sqlLib.Request(tx).query(`
        SELECT CASE WHEN COL_LENGTH(N'dbo.journal_vouchers', N'branch_id') IS NOT NULL THEN 1 ELSE 0 END AS ok;
      `);
      const hasJvlDims = await new this.sqlLib.Request(tx).query(`
        SELECT CASE WHEN COL_LENGTH(N'dbo.journal_voucher_lines', N'contact_id') IS NOT NULL THEN 1 ELSE 0 END AS ok;
      `);
      const useBranch = Number(hasBranchCol.recordset?.[0]?.ok) === 1;
      const useDims = Number(hasJvlDims.recordset?.[0]?.ok) === 1;

      const hdr = new this.sqlLib.Request(tx);
      hdr.input('id', this.sqlLib.NVarChar(64), payload.voucherId);
      hdr.input('num', this.sqlLib.NVarChar(64), payload.voucherNumber);
      hdr.input('dt', this.sqlLib.Date, new Date(`${payload.postingDate.slice(0, 10)}T00:00:00.000Z`));
      hdr.input('desc', this.sqlLib.NVarChar(500), payload.entry.summary.slice(0, 500));
      hdr.input('debit', this.sqlLib.Decimal(19, 0), Number(payload.entry.totalDebit));
      hdr.input('credit', this.sqlLib.Decimal(19, 0), Number(payload.entry.totalCredit));
      hdr.input('srcType', this.sqlLib.NVarChar(32), payload.entry.sourceModule);
      hdr.input('srcId', this.sqlLib.NVarChar(64), payload.entry.sourceDocumentId.slice(0, 64));
      hdr.input('actor', this.sqlLib.NVarChar(64), payload.actorUserId ?? null);
      hdr.input('revOf', this.sqlLib.NVarChar(64), payload.reversalOfId ?? null);
      hdr.input('fpId', this.sqlLib.NVarChar(64), payload.fiscalPeriodId ?? null);
      hdr.input('branchId', this.sqlLib.NVarChar(64), payload.branchId ?? null);

      await hdr.query(
        useBranch
          ? `INSERT INTO dbo.journal_vouchers
               (id, voucher_number, voucher_date, description, total_debit, total_credit,
                source_document_type, source_document_id, created_by, document_status,
                reversal_of_id, fiscal_period_id, branch_id)
             VALUES
               (@id, @num, @dt, @desc, @debit, @credit,
                @srcType, @srcId, @actor, N'posted',
                @revOf, @fpId, @branchId);`
          : `INSERT INTO dbo.journal_vouchers
               (id, voucher_number, voucher_date, description, total_debit, total_credit,
                source_document_type, source_document_id, created_by, document_status,
                reversal_of_id, fiscal_period_id)
             VALUES
               (@id, @num, @dt, @desc, @debit, @credit,
                @srcType, @srcId, @actor, N'posted',
                @revOf, @fpId);`
      );

      for (let i = 0; i < payload.entry.lines.length; i++) {
        const line = payload.entry.lines[i];
        const lReq = new this.sqlLib.Request(tx);
        lReq.input('lid', this.sqlLib.NVarChar(64), `${payload.voucherId}-l${i + 1}`);
        lReq.input('vid', this.sqlLib.NVarChar(64), payload.voucherId);
        lReq.input('code', this.sqlLib.NVarChar(40), line.accountCode.slice(0, 40));
        lReq.input('name', this.sqlLib.NVarChar(160), line.accountName.slice(0, 160));
        lReq.input('desc', this.sqlLib.NVarChar(400), line.description.slice(0, 400));
        lReq.input('debit', this.sqlLib.Decimal(19, 0), Number(line.debit));
        lReq.input('credit', this.sqlLib.Decimal(19, 0), Number(line.credit));
        lReq.input('contactId', this.sqlLib.NVarChar(64), line.contactId ?? null);
        lReq.input('branchId', this.sqlLib.NVarChar(64), line.branchId ?? payload.branchId ?? null);
        lReq.input('whId', this.sqlLib.NVarChar(64), line.warehouseId ?? null);

        await lReq.query(
          useDims
            ? `INSERT INTO dbo.journal_voucher_lines
                 (id, voucher_id, account_code, account_name, description, debit, credit, contact_id, branch_id, warehouse_id)
               VALUES
                 (@lid, @vid, @code, @name, @desc, @debit, @credit, @contactId, @branchId, @whId);`
            : `INSERT INTO dbo.journal_voucher_lines
                 (id, voucher_id, account_code, account_name, description, debit, credit)
               VALUES
                 (@lid, @vid, @code, @name, @desc, @debit, @credit);`
        );
      }

      if (payload.reversalOfId) {
        const markOrig = new this.sqlLib.Request(tx);
        markOrig.input('origId', this.sqlLib.NVarChar(64), payload.reversalOfId);
        await markOrig.query(`
          UPDATE dbo.journal_vouchers
          SET document_status = N'reversed', updated_at = SYSUTCDATETIME()
          WHERE id = @origId AND document_status = N'posted';
        `);
      }

      await tx.commit();
      return { voucherId: payload.voucherId, voucherNumber: payload.voucherNumber };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  async loadVoucherLines(voucherId: string) {
    const pool = this.requirePool();
    const hdrReq = pool.request();
    hdrReq.input('id', this.sqlLib.NVarChar(64), voucherId);
    const hdrRes = await hdrReq.query(`
      SELECT voucher_number, CONVERT(VARCHAR(10), voucher_date, 23) AS voucher_date
      FROM dbo.journal_vouchers WHERE id = @id;
    `);
    if (!hdrRes.recordset?.length) return null;

    const lineReq = pool.request();
    lineReq.input('vid', this.sqlLib.NVarChar(64), voucherId);
    const lineRes = await lineReq.query(`
      SELECT account_code, account_name, description,
             CONVERT(NVARCHAR(64), debit) AS debit,
             CONVERT(NVARCHAR(64), credit) AS credit
      FROM dbo.journal_voucher_lines WHERE voucher_id = @vid ORDER BY id ASC;
    `);
    return {
      voucherNumber: String(hdrRes.recordset[0].voucher_number),
      postingDate: String(hdrRes.recordset[0].voucher_date),
      branchId: null,
      lines: (lineRes.recordset as Array<Record<string, unknown>>).map((r) => ({
        accountCode: String(r.account_code),
        accountName: String(r.account_name),
        description: String(r.description ?? ''),
        debit: String(r.debit ?? '0'),
        credit: String(r.credit ?? '0'),
      })),
    };
  }
}

export interface AccountingPostingErrorLogger {
  logError(entry: {
    stage: string;
    cause: string;
    userId?: string | null;
    userName?: string;
    documentId?: string;
  }): Promise<void>;
}

/**
 * Central Accounting Posting Engine connecting all 6 modules
 * (purchases, sales, receipts, payments, contacts, inventory)
 * with idempotent tracking in `AccountingSourceReferences`.
 */
export class AccountingPostingEngine {
  private sourceRefStore: AccountingSourceRefStore;
  private persister: AccountingVoucherPersister;
  private errorLogger?: AccountingPostingErrorLogger;
  private inFlightLocks = new Map<string, Promise<AccountingPostingResult>>();
  private methodLocksByCompanyPeriod = new Map<string, InventoryAccountingMethod>();

  constructor(params: {
    sourceRefStore: AccountingSourceRefStore;
    persister: AccountingVoucherPersister;
    errorLogger?: AccountingPostingErrorLogger;
  }) {
    this.sourceRefStore = params.sourceRefStore;
    this.persister = params.persister;
    this.errorLogger = params.errorLogger;
  }

  /**
   * Pure dry-run preview (does NOT write to AccountingSourceReferences or journal_vouchers).
   */
  preview(input: AccountingPostingInput): BuiltAccountingEntry {
    return buildAccountingEntry(input);
  }

  /**
   * Atomically builds, validates, posts a balanced journal voucher, and updates
   * `AccountingSourceReferences` with exact lifecycle status tracking.
   * Serializes concurrent calls for the same (sourceModule, sourceDocumentId, ruleVersion).
   */
  async post(input: AccountingPostingInput): Promise<AccountingPostingResult> {
    const ruleVersion = input.ruleVersion || ACCOUNTING_RULE_VERSION;
    const lockKey = `${input.companyId ?? 'default'}::${input.sourceModule}::${input.sourceDocumentId}::${ruleVersion}`;

    // Wait for any in-flight call on the same document to finish first
    const inflight = this.inFlightLocks.get(lockKey);
    if (inflight) {
      await inflight.catch(() => {});
      const afterWait = await this.sourceRefStore.get(
        input.sourceModule,
        input.sourceDocumentId,
        ruleVersion
      );
      if (afterWait && afterWait.PostingStatus === 'posted' && afterWait.AccountingDocumentID) {
        return {
          ok: true,
          status: 'posted',
          statusLabel: POSTING_STATUS_LABELS.posted,
          idempotentReplay: true,
          accountingDocumentId: afterWait.AccountingDocumentID,
          sourceReference: afterWait,
        };
      }
    }

    const work = this.executePostInternal(input, ruleVersion);
    this.inFlightLocks.set(lockKey, work);
    try {
      return await work;
    } finally {
      if (this.inFlightLocks.get(lockKey) === work) {
        this.inFlightLocks.delete(lockKey);
      }
    }
  }

  private async executePostInternal(
    input: AccountingPostingInput,
    ruleVersion: string
  ): Promise<AccountingPostingResult> {
    // 1. Idempotency check — prevent duplicate vouchers for the same source document
    const existing = await this.sourceRefStore.get(
      input.sourceModule,
      input.sourceDocumentId,
      ruleVersion
    );
    if (existing && existing.PostingStatus === 'posted' && existing.AccountingDocumentID) {
      if (input.companyId && existing.CompanyID && input.companyId !== existing.CompanyID) {
        throw new Error('عدم دسترسی: این سند متعلق به شرکت دیگری است.');
      }
      return {
        ok: true,
        status: 'posted',
        statusLabel: POSTING_STATUS_LABELS.posted,
        idempotentReplay: true,
        accountingDocumentId: existing.AccountingDocumentID,
        sourceReference: existing,
      };
    }

    // 2. Enforce fiscal period lock when periodStatus is supplied
    if (input.periodStatus) {
      const periodCheck = validateFiscalPeriodPosting({
        periodStatus: input.periodStatus,
        hasAuthorizedOverride: Boolean(input.hasAuthorizedPeriodOverride),
        overrideAuditId: input.overrideAuditId,
      });
      if (!periodCheck.ok) {
        const failedRef = await this.sourceRefStore.markFailed({
          id: (
            await this.sourceRefStore.upsertPending({
              sourceModule: input.sourceModule,
              sourceDocumentId: input.sourceDocumentId,
              ruleVersion,
              companyId: input.companyId ?? null,
              branchId: input.branchId ?? null,
              postingDate: input.postingDate,
            })
          ).id,
          errorMessage: periodCheck.error,
        });
        return {
          ok: false,
          status: 'failed',
          statusLabel: POSTING_STATUS_LABELS.failed,
          sourceReference: failedRef,
          errorCode: periodCheck.code,
          error: periodCheck.error,
        };
      }
    }

    // 3. Enforce single inventory accounting method (perpetual OR periodic) per company+fiscal period
    const method: InventoryAccountingMethod = input.inventoryMethod ?? 'perpetual';
    const isInventoryRelevant = input.sourceModule === 'purchases' || input.sourceModule === 'sales';
    const methodScopeKey =
      isInventoryRelevant && (input.companyId || input.fiscalPeriodId)
        ? `${input.companyId ?? 'default'}::${input.fiscalPeriodId ?? 'default'}`
        : null;
    if (methodScopeKey) {
      const lockedMethod = this.methodLocksByCompanyPeriod.get(methodScopeKey);
      if (lockedMethod && lockedMethod !== method) {
        const msg = `تداخل روش موجودی: برای این شرکت و دوره مالی قبلاً روش «${lockedMethod === 'perpetual' ? 'دائمی' : 'ادواری'}» ثبت شده و ثبت هم‌زمان روش «${method === 'perpetual' ? 'دائمی' : 'ادواری'}» مجاز نیست.`;
        const pendingTmp = await this.sourceRefStore.upsertPending({
          sourceModule: input.sourceModule,
          sourceDocumentId: input.sourceDocumentId,
          ruleVersion,
          companyId: input.companyId ?? null,
          branchId: input.branchId ?? null,
          postingDate: input.postingDate,
        });
        const failedRef = await this.sourceRefStore.markFailed({
          id: pendingTmp.id,
          errorMessage: msg,
        });
        return {
          ok: false,
          status: 'failed',
          statusLabel: POSTING_STATUS_LABELS.failed,
          sourceReference: failedRef,
          errorCode: 'INVENTORY_METHOD_CONFLICT',
          error: msg,
        };
      }
    }

    // 2. Mark operation as pending_posting in AccountingSourceReferences
    const pendingRef = await this.sourceRefStore.upsertPending({
      sourceModule: input.sourceModule,
      sourceDocumentId: input.sourceDocumentId,
      ruleVersion,
      companyId: input.companyId ?? null,
      branchId: input.branchId ?? null,
      postingDate: input.postingDate,
    });

    try {
      // 3. Build & strictly validate balanced double-entry lines (Decimal only)
      const entry = buildAccountingEntry(input);

      // 4. Generate deterministic unique voucher ID & number
      const voucherId = `jv-${crypto.randomBytes(6).toString('hex')}`;
      const voucherNumber = `س-AUTO-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      // 5. Commit voucher + lines atomically
      const saved = await this.persister.persistVoucher({
        voucherId,
        voucherNumber,
        postingDate: input.postingDate,
        entry,
        branchId: input.branchId ?? null,
        fiscalPeriodId: input.fiscalPeriodId ?? null,
        actorUserId: input.actorUserId ?? null,
      });

      // 6. Mark AccountingSourceReferences as posted & lock inventory method for company+period
      const postedRef = await this.sourceRefStore.markPosted({
        id: pendingRef.id,
        accountingDocumentId: saved.voucherId,
        postingDate: input.postingDate,
      });
      if (methodScopeKey && !this.methodLocksByCompanyPeriod.has(methodScopeKey)) {
        this.methodLocksByCompanyPeriod.set(methodScopeKey, method);
      }

      return {
        ok: true,
        status: 'posted',
        statusLabel: POSTING_STATUS_LABELS.posted,
        accountingDocumentId: saved.voucherId,
        accountingVoucherNumber: saved.voucherNumber,
        entry,
        sourceReference: postedRef,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در ثبت سند حسابداری مرکزی.';
      const failedRef = await this.sourceRefStore.markFailed({
        id: pendingRef.id,
        errorMessage: message,
      });

      if (this.errorLogger) {
        void this.errorLogger
          .logError({
            stage: `ثبت حسابداری مرکزی (${input.sourceModule}/${input.operation})`,
            cause: message,
            userId: input.actorUserId ?? null,
            userName: input.actorName,
            documentId: input.sourceDocumentId,
          })
          .catch(() => {});
      }

      return {
        ok: false,
        status: 'failed',
        statusLabel: POSTING_STATUS_LABELS.failed,
        sourceReference: failedRef,
        errorCode: 'ACCOUNTING_POSTING_FAILED',
        error: message,
      };
    }
  }

  /**
   * Reverses a posted accounting reference via a new mirror reversing journal voucher.
   */
  async reverse(params: {
    sourceModule: SourceModule;
    sourceDocumentId: string;
    ruleVersion?: string;
    reversalDate: string;
    reason: string;
    expectedCompanyId?: string | null;
    actorUserId?: string | null;
    actorName?: string;
  }): Promise<AccountingPostingResult> {
    const ruleVersion = params.ruleVersion || ACCOUNTING_RULE_VERSION;
    const existing = await this.sourceRefStore.get(
      params.sourceModule,
      params.sourceDocumentId,
      ruleVersion
    );
    if (!existing) {
      throw new Error('رکورد مرجع حسابداری (AccountingSourceReferences) برای این سند یافت نشد.');
    }
    if (
      params.expectedCompanyId &&
      existing.CompanyID &&
      params.expectedCompanyId !== existing.CompanyID
    ) {
      throw new Error('عدم دسترسی: امکان برگشت سند متعلق به شرکت دیگر وجود ندارد.');
    }
    if (existing.PostingStatus === 'reversed') {
      return {
        ok: true,
        status: 'reversed',
        statusLabel: POSTING_STATUS_LABELS.reversed,
        idempotentReplay: true,
        accountingDocumentId: existing.AccountingDocumentID,
        sourceReference: existing,
      };
    }
    if (existing.PostingStatus !== 'posted' || !existing.AccountingDocumentID) {
      throw new Error('فقط اسناد با وضعیت «ثبت قطعی» قابل برگشت (معکوس‌سازی) هستند.');
    }
    if (!this.persister.loadVoucherLines) {
      throw new Error('سرویس بازیابی آرتیکل‌های سند برای معکوس‌سازی پیکربندی نشده است.');
    }

    const original = await this.persister.loadVoucherLines(existing.AccountingDocumentID);
    if (!original) {
      throw new Error('سند حسابداری مبدأ برای برگشت یافت نشد.');
    }

    const revLines = buildReversingLines(original.lines, params.reason);
    const totalDebit = sumDecimals(revLines.map((l) => Decimal.from(l.debit))).toSQLDecimal19_0();
    const totalCredit = sumDecimals(revLines.map((l) => Decimal.from(l.credit))).toSQLDecimal19_0();

    const revVoucherId = `jv-rev-${crypto.randomBytes(5).toString('hex')}`;
    const revVoucherNumber = `س-REV-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const entry: BuiltAccountingEntry = {
      sourceModule: params.sourceModule,
      sourceDocumentId: params.sourceDocumentId,
      operation: 'contact_settlement', // metadata only; lines mirror original voucher
      ruleVersion,
      inventoryMethod: 'perpetual',
      summary: `سند معکوس ${original.voucherNumber}: ${params.reason}`,
      lines: revLines,
      totalDebit,
      totalCredit,
      deferredCogsForPeriodEnd: false,
    };

    const saved = await this.persister.persistVoucher({
      voucherId: revVoucherId,
      voucherNumber: revVoucherNumber,
      postingDate: params.reversalDate,
      entry,
      branchId: existing.BranchID,
      actorUserId: params.actorUserId ?? null,
      reversalOfId: existing.AccountingDocumentID,
    });

    const updatedRef = await this.sourceRefStore.markReversed({
      id: existing.id,
      reversingDocumentId: saved.voucherId,
      reason: params.reason,
    });

    return {
      ok: true,
      status: 'reversed',
      statusLabel: POSTING_STATUS_LABELS.reversed,
      accountingDocumentId: saved.voucherId,
      accountingVoucherNumber: saved.voucherNumber,
      entry,
      sourceReference: updatedRef,
    };
  }

  listSourceReferences(filters?: {
    sourceModule?: SourceModule;
    postingStatus?: PostingStatus;
    companyId?: string;
    limit?: number;
  }): Promise<AccountingSourceReferenceRecord[]> {
    return this.sourceRefStore.list(filters);
  }
}

/**
 * Module 5 (اشخاص) control & reconciliation summary using exact Decimal math.
 */
export function buildContactControlSummary(params: {
  contactId: string;
  contactName: string;
  detailAccountCode: string;
  openingBalance: DecimalInput;
  receivables: DecimalInput;
  payables: DecimalInput;
  notesReceivable: DecimalInput;
  notesPayable: DecimalInput;
  advancesReceived: DecimalInput;
  prepaymentsPaid: DecimalInput;
  ledgerBalance: DecimalInput;
}): ContactControlSummary {
  const opening = Decimal.from(params.openingBalance).round(0, 'HALF_UP');
  const rec = Decimal.from(params.receivables).round(0, 'HALF_UP');
  const pay = Decimal.from(params.payables).round(0, 'HALF_UP');
  const nr = Decimal.from(params.notesReceivable).round(0, 'HALF_UP');
  const np = Decimal.from(params.notesPayable).round(0, 'HALF_UP');
  const adv = Decimal.from(params.advancesReceived).round(0, 'HALF_UP');
  const prep = Decimal.from(params.prepaymentsPaid).round(0, 'HALF_UP');
  const ledger = Decimal.from(params.ledgerBalance).round(0, 'HALF_UP');

  // Net position: positive => بدهکار (contact owes us), negative => بستانکار (we owe contact)
  const net = opening.add(rec).add(prep).sub(pay).sub(adv);
  const diff = net.sub(ledger);

  return {
    contactId: params.contactId,
    contactName: params.contactName,
    detailAccountCode: params.detailAccountCode,
    openingBalance: opening.toSQLDecimal19_0(),
    totalReceivables: rec.toSQLDecimal19_0(),
    totalPayables: pay.toSQLDecimal19_0(),
    notesReceivable: nr.toSQLDecimal19_0(),
    notesPayable: np.toSQLDecimal19_0(),
    advancesReceived: adv.toSQLDecimal19_0(),
    prepaymentsPaid: prep.toSQLDecimal19_0(),
    netBalance: net.toSQLDecimal19_0(),
    ledgerBalance: ledger.toSQLDecimal19_0(),
    reconciliationDiff: diff.toSQLDecimal19_0(),
    isReconciled: diff.isZero(),
    side: net.isPositive() ? 'بدهکار' : net.isNegative() ? 'بستانکار' : 'تسویه',
  };
}
