import crypto from 'node:crypto';
import type sql from 'mssql';
import type { PublicUserDto } from './authService.ts';
import { formatOfficialDocNumber } from './syncQueueProcessor.ts';
import {
  type MizanStructuredError,
  classifyAndBuildMizanError,
} from '../shared/mizanErrors.ts';
import {
  Decimal,
  calculateExactInvoiceTotals,
  sumDecimals,
} from '../shared/decimal.ts';
import { assertJournalBalanced } from '../shared/accountingInvariants.ts';
import {
  checkFiscalPeriodInTx,
  loadActiveTaxRulesInTx,
  resolveAndSnapshotTaxContext,
  toIsoDateOnly,
} from './documentSettingsSnapshot.ts';

export type CommitDocType =
  | 'sale_invoice'
  | 'purchase_invoice'
  | 'inventory_voucher'
  | 'journal_voucher';

export type CommitStepId =
  | 'validate'
  | 'send_to_server'
  | 'allocate_number'
  | 'write_invoice'
  | 'write_inventory_voucher'
  | 'write_journal_voucher'
  | 'write_payment'
  | 'verify_sql';

export type CommitStepStatus =
  | 'pending'
  | 'in_progress'
  | 'succeeded'
  | 'failed'
  | 'rolled_back';

export interface CommitStepState {
  id: CommitStepId;
  order: number;
  label: string;
  status: CommitStepStatus;
  detail?: string;
  completedAt?: string;
}

export interface DocumentCommitInput {
  operationId: string;
  docType: CommitDocType;
  clientId?: string;
  date?: string;
  contactId?: string;
  branchId?: string;
  warehouseId?: string;
  financialAccountId?: string;
  paymentMethod?: string;
  discount?: number;
  taxPercent?: number;
  paidAmount?: number;
  notes?: string;
  items?: Array<{
    productId: string;
    quantity: number;
    unitPrice?: number;
    lineDiscount?: number;
  }>;
  journalLines?: Array<{
    accountCode: string;
    accountName: string;
    description?: string;
    debit: number;
    credit: number;
  }>;
  voucherKind?: 'receipt' | 'issue';
  /** Test-only or diagnostic fault injection is never read from HTTP body */
}

export interface VerifiedCommitSummary {
  operationId: string;
  docType: CommitDocType;
  invoiceId?: string;
  invoiceNumber?: string;
  inventoryVoucherId?: string;
  inventoryVoucherNumber?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  paymentTxId?: string;
  paymentNumber?: string;
  totalAmount: number;
  paidAmount: number;
  committedByUserId: string;
  committedByName: string;
  committedAt: string;
  verifiedFromSql: boolean;
}

export interface DocumentCommitResult {
  ok: boolean;
  operationId: string;
  status: 'committed' | 'duplicate' | 'failed';
  rolledBack: boolean;
  /** Numbers are ONLY finalized AFTER SQL Transaction Commit + post-commit read-back */
  numbersFinalized: boolean;
  steps: CommitStepState[];
  verified?: VerifiedCommitSummary;
  errorCode?: string;
  error?: string;
  structuredError?: MizanStructuredError;
}

export interface DocumentCommitStatusResult {
  found: boolean;
  operationId: string;
  status: 'committed' | 'not_found';
  result?: DocumentCommitResult;
}

export const DOCUMENT_COMMIT_STEPS_META: ReadonlyArray<{
  id: CommitStepId;
  order: number;
  label: string;
}> = [
  { id: 'validate', order: 1, label: 'اعتبارسنجی' },
  { id: 'send_to_server', order: 2, label: 'ارسال به سرور' },
  { id: 'allocate_number', order: 3, label: 'دریافت شماره سند' },
  { id: 'write_invoice', order: 4, label: 'ثبت فاکتور و اقلام' },
  { id: 'write_inventory_voucher', order: 5, label: 'صدور حواله یا رسید انبار' },
  { id: 'write_journal_voucher', order: 6, label: 'صدور سند حسابداری' },
  { id: 'write_payment', order: 7, label: 'ثبت دریافت/پرداخت' },
  { id: 'verify_sql', order: 8, label: 'تأیید ذخیره در SQL' },
];

export function createInitialCommitSteps(): CommitStepState[] {
  return DOCUMENT_COMMIT_STEPS_META.map((m) => ({
    id: m.id,
    order: m.order,
    label: m.label,
    status: 'pending',
  }));
}

export function markStep(
  steps: CommitStepState[],
  stepId: CommitStepId,
  status: CommitStepStatus,
  detail?: string
): void {
  const step = steps.find((s) => s.id === stepId);
  if (!step) return;
  step.status = status;
  if (detail !== undefined) step.detail = detail;
  if (status === 'succeeded' || status === 'failed' || status === 'rolled_back') {
    step.completedAt = new Date().toISOString();
  }
}

/**
 * When any transactional step (3..7) fails, roll back ALL previously succeeded
 * transactional steps to 'rolled_back' so the UI never misleads the user.
 */
export function markTransactionRolledBack(
  steps: CommitStepState[],
  failedStepId: CommitStepId,
  errorDetail: string
): void {
  const txStepIds: CommitStepId[] = [
    'allocate_number',
    'write_invoice',
    'write_inventory_voucher',
    'write_journal_voucher',
    'write_payment',
  ];
  let reachedFailed = false;
  for (const id of txStepIds) {
    const step = steps.find((s) => s.id === id);
    if (!step) continue;
    if (id === failedStepId) {
      markStep(steps, id, 'failed', errorDetail);
      reachedFailed = true;
    } else if (!reachedFailed && (step.status === 'succeeded' || step.status === 'in_progress')) {
      markStep(steps, id, 'rolled_back', 'به‌دلیل خطا در مرحله بعد لغو (Rollback) شد.');
    }
  }
}

export interface DocumentCommitStore {
  findVerifiedReceiptByOperationId(operationId: string): Promise<VerifiedCommitSummary | null>;
  executeAtomicCommit(
    actor: PublicUserDto,
    input: DocumentCommitInput,
    steps: CommitStepState[]
  ): Promise<DocumentCommitResult>;
}

function safeMoneyDecimal(raw: unknown): Decimal {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return Decimal.ZERO;
  }
  try {
    const d = Decimal.from(raw as string | number | bigint).round(0, 'HALF_UP');
    return d.isNegative() ? Decimal.ZERO : d;
  } catch {
    return Decimal.ZERO;
  }
}

function safeMoney(raw: unknown): number {
  return Number(safeMoneyDecimal(raw).toSQLDecimal19_0());
}

function safeQtyDecimal(raw: unknown): Decimal {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return Decimal.ZERO;
  }
  try {
    const d = Decimal.from(raw as string | number | bigint).round(4, 'HALF_UP');
    return d.isPositive() ? d : Decimal.ZERO;
  } catch {
    return Decimal.ZERO;
  }
}

function safeQty(raw: unknown): number {
  return Number(safeQtyDecimal(raw).toSQLDecimal19_4());
}

/**
 * Pure exact Decimal calculation helper for commit invoice totals (Rule 15).
 * Exposed for automated verification with zero floating-point drift.
 */
export function computeExactInvoiceAmountsForCommit(params: {
  items: Array<{
    quantity: string | number;
    unitPrice: string | number;
    unitCost: string | number;
    lineDiscount?: string | number;
  }>;
  orderDiscount?: string | number;
  taxPercent?: string | number;
  paidAmount?: string | number;
}) {
  const safeItems = params.items.map((it) => {
    const qty = Decimal.from(it.quantity).round(4, 'HALF_UP');
    const unitPrice = Decimal.from(it.unitPrice).round(0, 'HALF_UP');
    const unitCost = Decimal.from(it.unitCost).round(0, 'HALF_UP');
    const gross = qty.mul(unitPrice).round(0, 'HALF_UP');
    const rawDisc = safeMoneyDecimal(it.lineDiscount);
    const clampedDisc = rawDisc.gt(gross) ? gross : rawDisc;
    return {
      quantity: qty.toSQLDecimal19_4(),
      unitPrice: unitPrice.toSQLDecimal19_0(),
      unitCost: unitCost.toSQLDecimal19_0(),
      lineDiscount: clampedDisc.toSQLDecimal19_0(),
      lineCostValue: qty.mul(unitCost).round(0, 'HALF_UP').toSQLDecimal19_0(),
    };
  });

  const netAfterLineDec = sumDecimals(
    safeItems.map((it) =>
      Decimal.from(it.quantity)
        .mul(it.unitPrice)
        .round(0, 'HALF_UP')
        .sub(it.lineDiscount)
    )
  );
  const rawOrderDisc = safeMoneyDecimal(params.orderDiscount);
  const orderDisc = rawOrderDisc.gt(netAfterLineDec) ? netAfterLineDec : rawOrderDisc;

  const exact = calculateExactInvoiceTotals({
    items: safeItems.map((it) => ({
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      lineDiscount: it.lineDiscount,
    })),
    orderDiscount: orderDisc.toSQLDecimal19_0(),
    taxPercent: params.taxPercent ?? '0',
    paidAmount: safeMoneyDecimal(params.paidAmount).toSQLDecimal19_0(),
    roundingMode: 'HALF_UP',
  });

  const clampedPaid = Decimal.from(exact.paidAmount).gt(exact.totalAmount)
    ? exact.totalAmount
    : exact.paidAmount;
  const totalCostValue = sumDecimals(safeItems.map((it) => it.lineCostValue)).toSQLDecimal19_0();

  return {
    ...exact,
    paidAmount: clampedPaid,
    remainingAmount: Decimal.from(exact.totalAmount).sub(clampedPaid).toSQLDecimal19_0(),
    totalCostValue,
    lineCostValues: safeItems.map((it) => it.lineCostValue),
  };
}

function buildAllCommittedStepsFromVerified(
  verified: VerifiedCommitSummary,
  duplicate: boolean
): CommitStepState[] {
  const steps = createInitialCommitSteps();
  markStep(steps, 'validate', 'succeeded', 'داده‌ها در سرور معتبر شناخته شدند.');
  markStep(
    steps,
    'send_to_server',
    'succeeded',
    duplicate ? 'این شناسه عملیات قبلاً دریافت و ثبت شده بود.' : 'درخواست توسط سرور دریافت شد.'
  );
  markStep(
    steps,
    'allocate_number',
    'succeeded',
    verified.invoiceNumber
      ? `شماره قطعی: ${verified.invoiceNumber}`
      : verified.inventoryVoucherNumber
        ? `شماره قطعی: ${verified.inventoryVoucherNumber}`
        : `شماره قطعی: ${verified.journalVoucherNumber || '—'}`
  );
  markStep(
    steps,
    'write_invoice',
    'succeeded',
    verified.invoiceNumber
      ? `فاکتور ${verified.invoiceNumber} و اقلام ثبت شد.`
      : 'موضوع این سند فاکتور نیست (بدون نیاز به ردیف فاکتور).'
  );
  markStep(
    steps,
    'write_inventory_voucher',
    'succeeded',
    verified.inventoryVoucherNumber
      ? `سند انبار ${verified.inventoryVoucherNumber} ثبت شد.`
      : 'بدون نیاز به حواله/رسید انبار.'
  );
  markStep(
    steps,
    'write_journal_voucher',
    'succeeded',
    verified.journalVoucherNumber
      ? `سند حسابداری ${verified.journalVoucherNumber} ثبت شد.`
      : 'بدون سند حسابداری.'
  );
  markStep(
    steps,
    'write_payment',
    'succeeded',
    verified.paymentNumber
      ? `تراکنش خزانه ${verified.paymentNumber} ثبت شد.`
      : 'بدون دریافت/پرداخت نقدی (نسیه / غیرنقدی).'
  );
  markStep(
    steps,
    'verify_sql',
    'succeeded',
    `رکوردها مجدداً از SQL Server خوانده و تأیید شدند (${verified.committedByName}).`
  );
  return steps;
}

export function validateCommitInput(
  raw: Partial<DocumentCommitInput>
): { ok: true; input: DocumentCommitInput } | { ok: false; code: string; error: string } {
  const operationId = String(raw.operationId || '').trim();
  if (!operationId || operationId.length < 8 || operationId.length > 120) {
    return {
      ok: false,
      code: 'INVALID_OPERATION_ID',
      error: 'شناسه یکتای ثبت سند (operationId) نامعتبر است.',
    };
  }
  const docType = String(raw.docType || '').trim() as CommitDocType;
  if (!['sale_invoice', 'purchase_invoice', 'inventory_voucher', 'journal_voucher'].includes(docType)) {
    return {
      ok: false,
      code: 'INVALID_DOC_TYPE',
      error: 'نوع سند انتخاب‌شده معتبر نیست.',
    };
  }

  if (docType === 'sale_invoice' || docType === 'purchase_invoice') {
    if (!raw.contactId || !String(raw.contactId).trim()) {
      return {
        ok: false,
        code: 'MISSING_CONTACT',
        error: 'انتخاب طرف‌حساب برای ثبت فاکتور الزامی است.',
      };
    }
    if (!Array.isArray(raw.items) || raw.items.length === 0) {
      return {
        ok: false,
        code: 'EMPTY_ITEMS',
        error: 'حداقل یک ردیف کالا باید در فاکتور وجود داشته باشد.',
      };
    }
    for (const it of raw.items) {
      if (!it.productId || safeQty(it.quantity) <= 0) {
        return {
          ok: false,
          code: 'INVALID_ITEM',
          error: 'کالا یا تعداد یکی از ردیف‌های فاکتور نامعتبر است.',
        };
      }
    }
  }

  if (docType === 'inventory_voucher') {
    if (!Array.isArray(raw.items) || raw.items.length === 0) {
      return {
        ok: false,
        code: 'EMPTY_ITEMS',
        error: 'حداقل یک کالا برای حواله/رسید انبار لازم است.',
      };
    }
  }

  if (docType === 'journal_voucher') {
    const jLines = Array.isArray(raw.journalLines) ? raw.journalLines : [];
    const balanceCheck = assertJournalBalanced(
      jLines.map((l) => ({
        accountCode: String(l.accountCode || '').trim(),
        accountName: String(l.accountName || '').trim(),
        debit: safeMoneyDecimal(l.debit),
        credit: safeMoneyDecimal(l.credit),
        description: l.description ? String(l.description) : undefined,
      }))
    );
    if (!balanceCheck.ok) {
      return {
        ok: false,
        code: balanceCheck.errorCode === 'EMPTY_JOURNAL' ? 'INVALID_JOURNAL' : balanceCheck.errorCode ?? 'UNBALANCED_JOURNAL',
        error: balanceCheck.error ?? 'سند حسابداری تراز نیست.',
      };
    }
  }

  return {
    ok: true,
    input: {
      operationId,
      docType,
      clientId: raw.clientId ? String(raw.clientId).trim().slice(0, 100) : undefined,
      date: raw.date ? String(raw.date).slice(0, 32) : undefined,
      contactId: raw.contactId ? String(raw.contactId).trim().slice(0, 64) : undefined,
      branchId: raw.branchId ? String(raw.branchId).trim().slice(0, 64) : undefined,
      warehouseId: raw.warehouseId ? String(raw.warehouseId).trim().slice(0, 64) : undefined,
      financialAccountId: raw.financialAccountId
        ? String(raw.financialAccountId).trim().slice(0, 64)
        : undefined,
      paymentMethod: raw.paymentMethod ? String(raw.paymentMethod).trim().slice(0, 32) : undefined,
      discount: safeMoney(raw.discount),
      taxPercent: Math.max(0, Math.min(100, Number(raw.taxPercent) || 0)),
      paidAmount: safeMoney(raw.paidAmount),
      notes: raw.notes ? String(raw.notes).slice(0, 600) : undefined,
      items: Array.isArray(raw.items)
        ? raw.items.map((it) => ({
            productId: String(it.productId || '').trim().slice(0, 64),
            quantity: safeQty(it.quantity),
            unitPrice: it.unitPrice !== undefined ? safeMoney(it.unitPrice) : undefined,
            lineDiscount: safeMoney(it.lineDiscount),
          }))
        : undefined,
      journalLines: Array.isArray(raw.journalLines)
        ? raw.journalLines.map((l) => ({
            accountCode: String(l.accountCode || '').trim().slice(0, 40),
            accountName: String(l.accountName || '').trim().slice(0, 160),
            description: l.description ? String(l.description).slice(0, 400) : undefined,
            debit: safeMoney(l.debit),
            credit: safeMoney(l.credit),
          }))
        : undefined,
      voucherKind: raw.voucherKind === 'issue' ? 'issue' : 'receipt',
    },
  };
}

export class DocumentCommitService {
  private store: DocumentCommitStore;

  constructor(store: DocumentCommitStore) {
    this.store = store;
  }

  async getCommitStatus(operationId: string): Promise<DocumentCommitStatusResult> {
    const cleanId = String(operationId || '').trim();
    if (!cleanId) {
      return { found: false, operationId: cleanId, status: 'not_found' };
    }
    const verified = await this.store.findVerifiedReceiptByOperationId(cleanId);
    if (!verified) {
      return { found: false, operationId: cleanId, status: 'not_found' };
    }
    return {
      found: true,
      operationId: cleanId,
      status: 'committed',
      result: {
        ok: true,
        operationId: cleanId,
        status: 'duplicate',
        rolledBack: false,
        numbersFinalized: true,
        steps: buildAllCommittedStepsFromVerified(verified, true),
        verified,
      },
    };
  }

  async commitDocument(
    actor: PublicUserDto,
    raw: Partial<DocumentCommitInput>
  ): Promise<DocumentCommitResult> {
    const steps = createInitialCommitSteps();

    // Step 1: Validation
    const validated = validateCommitInput(raw);
    if (!validated.ok) {
      markStep(steps, 'validate', 'failed', validated.error);
      const structuredError = classifyAndBuildMizanError(validated.error, {
        stage: 'اعتبارسنجی',
        userId: actor.id,
        userName: actor.fullName,
        clientId: raw.clientId,
        documentId: raw.operationId ? String(raw.operationId) : undefined,
        operationId: raw.operationId ? String(raw.operationId) : undefined,
        errorCodeHint: validated.code,
      });
      return {
        ok: false,
        operationId: String(raw.operationId || ''),
        status: 'failed',
        rolledBack: false,
        numbersFinalized: false,
        steps,
        errorCode: validated.code,
        error: validated.error,
        structuredError,
      };
    }
    markStep(steps, 'validate', 'succeeded', 'اعتبارسنجی داده‌های سند انجام شد.');
    markStep(steps, 'send_to_server', 'succeeded', 'درخواست با موفقیت توسط سرور دریافت شد.');

    // Idempotency check BEFORE starting a new commit
    const existing = await this.store.findVerifiedReceiptByOperationId(validated.input.operationId);
    if (existing) {
      return {
        ok: true,
        operationId: validated.input.operationId,
        status: 'duplicate',
        rolledBack: false,
        numbersFinalized: true,
        steps: buildAllCommittedStepsFromVerified(existing, true),
        verified: existing,
      };
    }

    return this.store.executeAtomicCommit(actor, validated.input, steps);
  }
}

export class MssqlDocumentCommitStore implements DocumentCommitStore {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  private async allocateCounter(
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

  /**
   * Step 8 verification: Re-reads committed rows directly from SQL Server AFTER tx.commit()
   * using a fresh pool request (outside the transaction).
   */
  async findVerifiedReceiptByOperationId(
    operationId: string
  ): Promise<VerifiedCommitSummary | null> {
    const req = this.pool.request();
    req.input('op_id', this.sqlLib.NVarChar(120), operationId);
    const res = await req.query(`
      SELECT
        r.operation_id,
        r.doc_type,
        r.invoice_id,
        inv.invoice_number AS verified_invoice_number,
        r.inventory_voucher_id,
        iv.voucher_number AS verified_inv_voucher_number,
        r.journal_voucher_id,
        jv.voucher_number AS verified_journal_voucher_number,
        r.payment_tx_id,
        tt.transaction_number AS verified_payment_number,
        r.total_amount,
        r.paid_amount,
        r.committed_by_user_id,
        r.committed_by_name,
        r.committed_at
      FROM dbo.document_commit_receipts r
      LEFT JOIN dbo.invoices inv ON inv.id = r.invoice_id
      LEFT JOIN dbo.inventory_vouchers iv ON iv.id = r.inventory_voucher_id
      LEFT JOIN dbo.journal_vouchers jv ON jv.id = r.journal_voucher_id
      LEFT JOIN dbo.treasury_transactions tt ON tt.id = r.payment_tx_id
      WHERE r.operation_id = @op_id;
    `);
    if (res.recordset.length === 0) return null;
    const row = res.recordset[0] as Record<string, unknown>;
    return {
      operationId: String(row.operation_id),
      docType: String(row.doc_type) as CommitDocType,
      invoiceId: row.invoice_id ? String(row.invoice_id) : undefined,
      invoiceNumber: row.verified_invoice_number ? String(row.verified_invoice_number) : undefined,
      inventoryVoucherId: row.inventory_voucher_id ? String(row.inventory_voucher_id) : undefined,
      inventoryVoucherNumber: row.verified_inv_voucher_number
        ? String(row.verified_inv_voucher_number)
        : undefined,
      journalVoucherId: row.journal_voucher_id ? String(row.journal_voucher_id) : undefined,
      journalVoucherNumber: row.verified_journal_voucher_number
        ? String(row.verified_journal_voucher_number)
        : undefined,
      paymentTxId: row.payment_tx_id ? String(row.payment_tx_id) : undefined,
      paymentNumber: row.verified_payment_number ? String(row.verified_payment_number) : undefined,
      totalAmount: Number(row.total_amount) || 0,
      paidAmount: Number(row.paid_amount) || 0,
      committedByUserId: String(row.committed_by_user_id),
      committedByName: String(row.committed_by_name),
      committedAt:
        row.committed_at instanceof Date
          ? row.committed_at.toISOString()
          : String(row.committed_at),
      verifiedFromSql: true,
    };
  }

  private async ensureContactFromMirror(tx: sql.Transaction, contactId: string): Promise<void> {
    const chk = new this.sqlLib.Request(tx);
    chk.input('cid', this.sqlLib.NVarChar(64), contactId);
    const existsRes = await chk.query('SELECT id FROM dbo.contacts WHERE id = @cid;');
    if (existsRes.recordset.length > 0) return;

    const tblRes = await new this.sqlLib.Request(tx).query(
      "SELECT OBJECT_ID(N'dbo.mizan_contacts', N'U') AS oid;"
    );
    if (!tblRes.recordset[0]?.oid) return;

    const mReq = new this.sqlLib.Request(tx);
    mReq.input('cid', this.sqlLib.NVarChar(128), contactId);
    const mRes = await mReq.query(
      'SELECT payload FROM dbo.mizan_contacts WHERE id = @cid AND is_deleted = 0;'
    );
    const rawPayload = mRes.recordset[0]?.payload;
    if (!rawPayload) return;

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(String(rawPayload)) as Record<string, unknown>;
    } catch {
      return;
    }
    const roleRaw = String(payload.role ?? payload.contactType ?? '').trim().toLowerCase();
    const contactType =
      roleRaw === 'buyer' || roleRaw === 'customer'
        ? 'customer'
        : roleRaw === 'seller' || roleRaw === 'supplier'
          ? 'supplier'
          : roleRaw === 'staff'
            ? 'staff'
            : 'both';
    const rawCode = String(payload.code ?? '').trim().slice(0, 24) || `C-${contactId.slice(-6)}`;
    const ins = new this.sqlLib.Request(tx);
    ins.input('id', this.sqlLib.NVarChar(64), contactId.slice(0, 64));
    ins.input('code', this.sqlLib.NVarChar(32), rawCode);
    ins.input('altCode', this.sqlLib.NVarChar(32), `${rawCode.slice(0, 25)}-${contactId.slice(-4)}`);
    ins.input('fullName', this.sqlLib.NVarChar(200), String(payload.name ?? payload.fullName ?? 'طرف‌حساب').trim().slice(0, 200) || 'طرف‌حساب');
    ins.input('contactType', this.sqlLib.NVarChar(24), contactType);
    ins.input('phone', this.sqlLib.NVarChar(64), payload.phone ? String(payload.phone).trim().slice(0, 64) : null);
    ins.input('mobile', this.sqlLib.NVarChar(64), (payload.mobile ?? payload.phone) ? String(payload.mobile ?? payload.phone).trim().slice(0, 64) : null);
    ins.input('nationalId', this.sqlLib.NVarChar(32), payload.nationalId ? String(payload.nationalId).trim().slice(0, 32) : null);
    ins.input('address', this.sqlLib.NVarChar(500), payload.address ? String(payload.address).trim().slice(0, 500) : null);
    ins.input('openingBalance', this.sqlLib.Decimal(19, 0), Math.round(Number(payload.openingBalance) || 0));
    await ins.query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.contacts WHERE id = @id)
      BEGIN
        DECLARE @c NVARCHAR(32) = @code;
        IF EXISTS (SELECT 1 FROM dbo.contacts WHERE code = @c) SET @c = @altCode;
        INSERT INTO dbo.contacts (id, code, full_name, contact_type, phone, mobile, national_id, address, opening_balance, is_active)
        VALUES (@id, @c, @fullName, @contactType, @phone, @mobile, @nationalId, @address, @openingBalance, 1);
      END
    `);
  }

  private async ensureProductFromMirror(tx: sql.Transaction, productId: string): Promise<void> {
    const tblRes = await new this.sqlLib.Request(tx).query(
      "SELECT OBJECT_ID(N'dbo.mizan_products', N'U') AS oid;"
    );
    if (!tblRes.recordset[0]?.oid) return;

    const mReq = new this.sqlLib.Request(tx);
    mReq.input('pid', this.sqlLib.NVarChar(128), productId);
    const mRes = await mReq.query(
      'SELECT payload FROM dbo.mizan_products WHERE id = @pid AND is_deleted = 0;'
    );
    const rawPayload = mRes.recordset[0]?.payload;
    if (!rawPayload) return;

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(String(rawPayload)) as Record<string, unknown>;
    } catch {
      return;
    }
    const rawSku = String(payload.sku ?? '').trim().slice(0, 54) || `P-${productId.slice(-8)}`;
    const ins = new this.sqlLib.Request(tx);
    ins.input('id', this.sqlLib.NVarChar(64), productId.slice(0, 64));
    ins.input('sku', this.sqlLib.NVarChar(64), rawSku);
    ins.input('altSku', this.sqlLib.NVarChar(64), `${rawSku.slice(0, 56)}-${productId.slice(-5)}`);
    ins.input('barcode', this.sqlLib.NVarChar(64), payload.barcode ? String(payload.barcode).trim().slice(0, 64) : null);
    ins.input('name', this.sqlLib.NVarChar(220), String(payload.name ?? 'کالا').trim().slice(0, 220) || 'کالا');
    ins.input('category', this.sqlLib.NVarChar(120), String(payload.category ?? 'عمومی').trim().slice(0, 120) || 'عمومی');
    ins.input('unit', this.sqlLib.NVarChar(40), String(payload.unit ?? 'عدد').trim().slice(0, 40) || 'عدد');
    ins.input('purchasePrice', this.sqlLib.Decimal(19, 0), Math.max(0, Math.round(Number(payload.purchasePrice) || 0)));
    ins.input('salePrice', this.sqlLib.Decimal(19, 0), Math.max(0, Math.round(Number(payload.salePrice) || 0)));
    ins.input('stock', this.sqlLib.Decimal(19, 4), Number.isFinite(Number(payload.stock)) ? Number(payload.stock) : 0);
    ins.input('minStock', this.sqlLib.Decimal(19, 4), Math.max(0, Number(payload.minStock) || 0));
    ins.input('isActive', this.sqlLib.Bit, payload.isActive === false ? 0 : 1);
    await ins.query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.products WHERE id = @id)
      BEGIN
        DECLARE @s NVARCHAR(64) = @sku;
        IF EXISTS (SELECT 1 FROM dbo.products WHERE sku = @s) SET @s = @altSku;
        INSERT INTO dbo.products (id, sku, barcode, name, category, unit, purchase_price, sale_price, stock, min_stock, is_active)
        VALUES (@id, @s, @barcode, @name, @category, @unit, @purchasePrice, @salePrice, @stock, @minStock, @isActive);
      END
    `);
  }

  private async ensureDefaultWarehouseInTx(tx: sql.Transaction, preferredId?: string): Promise<string | undefined> {
    if (preferredId) {
      const chk = new this.sqlLib.Request(tx);
      chk.input('wid', this.sqlLib.NVarChar(64), preferredId);
      const r = await chk.query('SELECT id FROM dbo.warehouses WHERE id = @wid;');
      if (r.recordset.length > 0) return String(r.recordset[0].id);
    }
    const whRes = await new this.sqlLib.Request(tx).query(
      'SELECT TOP 1 id FROM dbo.warehouses WHERE is_active = 1 ORDER BY is_default DESC, id ASC'
    );
    if (whRes.recordset[0]?.id) return String(whRes.recordset[0].id);

    // Ensure at least one branch & warehouse exist when committing against a fresh DB
    const brRes = await new this.sqlLib.Request(tx).query(
      'SELECT TOP 1 id FROM dbo.branches ORDER BY is_default DESC, is_active DESC, id ASC;'
    );
    let branchId = brRes.recordset[0]?.id ? String(brRes.recordset[0].id) : 'br-main';
    if (!brRes.recordset[0]?.id) {
      const bIns = new this.sqlLib.Request(tx);
      bIns.input('id', this.sqlLib.NVarChar(64), branchId);
      await bIns.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.branches WHERE id = @id)
          INSERT INTO dbo.branches (id, code, name, is_default, is_active)
          VALUES (@id, N'BR-MAIN', N'شعبه مرکزی', 1, 1);
      `);
    }
    const wId = preferredId && preferredId.length <= 64 ? preferredId : 'wh-main';
    const wIns = new this.sqlLib.Request(tx);
    wIns.input('id', this.sqlLib.NVarChar(64), wId);
    wIns.input('bid', this.sqlLib.NVarChar(64), branchId);
    await wIns.query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.warehouses WHERE id = @id)
        INSERT INTO dbo.warehouses (id, branch_id, code, name, warehouse_type, is_default, is_active)
        VALUES (@id, @bid, N'WH-MAIN', N'انبار مرکزی', N'main', 1, 1);
    `);
    return wId;
  }

  async executeAtomicCommit(
    actor: PublicUserDto,
    input: DocumentCommitInput,
    steps: CommitStepState[]
  ): Promise<DocumentCommitResult> {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin(this.sqlLib.ISOLATION_LEVEL.READ_COMMITTED);
    let currentStep: CommitStepId = 'allocate_number';

    try {
      // Lock check inside TX against concurrent duplicate clicks with the same operationId
      const dupReq = new this.sqlLib.Request(tx);
      dupReq.input('op_id', this.sqlLib.NVarChar(120), input.operationId);
      const dupRes = await dupReq.query(`
        SELECT operation_id FROM dbo.document_commit_receipts WITH (UPDLOCK, HOLDLOCK)
        WHERE operation_id = @op_id;
      `);
      if (dupRes.recordset.length > 0) {
        await tx.commit();
        const verified = await this.findVerifiedReceiptByOperationId(input.operationId);
        if (verified) {
          return {
            ok: true,
            operationId: input.operationId,
            status: 'duplicate',
            rolledBack: false,
            numbersFinalized: true,
            steps: buildAllCommittedStepsFromVerified(verified, true),
            verified,
          };
        }
      }

      const docDateIso = toIsoDateOnly(input.date);
      const docDate = new Date(`${docDateIso}T00:00:00.000Z`);
      const periodCheck = await checkFiscalPeriodInTx(tx, this.sqlLib, docDateIso);
      if (!periodCheck.ok) {
        throw Object.assign(new Error(periodCheck.error || 'دوره مالی بسته شده است.'), {
          step: 'allocate_number' as CommitStepId,
          code: periodCheck.code || 'FISCAL_PERIOD_CLOSED',
        });
      }
      const taxRules = await loadActiveTaxRulesInTx(tx, this.sqlLib);

      let invoiceId: string | undefined;
      let invoiceNumber: string | undefined;
      let invVoucherId: string | undefined;
      let invVoucherNumber: string | undefined;
      let journalVoucherId: string | undefined;
      let journalVoucherNumber: string | undefined;
      let paymentTxId: string | undefined;
      let paymentNumber: string | undefined;
      let totalAmount = 0;
      let paidAmount = 0;
      let totalAmountExact = '0';
      let paidAmountExact = '0';

      // Resolve default warehouse (and ensure one exists if mirror DB was used first)
      const warehouseId = await this.ensureDefaultWarehouseInTx(tx, input.warehouseId);

      // ===== Case A: Sale / Purchase Invoice =====
      if (input.docType === 'sale_invoice' || input.docType === 'purchase_invoice') {
        const isSale = input.docType === 'sale_invoice';

        // Step 3: Allocate document numbers inside TX (provisional until commit!)
        currentStep = 'allocate_number';
        invoiceNumber = await this.allocateCounter(
          tx,
          isSale ? 'sale_invoice' : 'purchase_invoice',
          isSale ? 'ف' : 'خ',
          isSale ? 2001 : 1001
        );
        invVoucherNumber = await this.allocateCounter(
          tx,
          isSale ? 'inventory_voucher_out' : 'inventory_voucher_in',
          isSale ? 'ح' : 'ر',
          1001
        );
        journalVoucherNumber = await this.allocateCounter(tx, 'journal_voucher', 'س', 1001);
        markStep(
          steps,
          'allocate_number',
          'succeeded',
          `شماره موقت رزروشده تا تأیید نهایی: ${invoiceNumber}`
        );

        // Step 4: Validate stock/prices & write invoice + items
        currentStep = 'write_invoice';
        if (input.contactId) {
          await this.ensureContactFromMirror(tx, input.contactId);
        }
        const allowNegRes = await new this.sqlLib.Request(tx).query(
          "SELECT setting_value FROM dbo.app_settings WHERE setting_key = N'allowNegativeStock'"
        );
        const allowNegativeStock =
          String(allowNegRes.recordset[0]?.setting_value ?? '').toLowerCase() === 'true';

        const builtItems: Array<{
          productId: string;
          name: string;
          quantityExact: string;
          unitPriceExact: string;
          unitCostExact: string;
          lineDiscountExact: string;
          lineTotalExact: string;
          lineCostExact: string;
        }> = [];

        for (const it of input.items ?? []) {
          const prodReq = new this.sqlLib.Request(tx);
          prodReq.input('pid', this.sqlLib.NVarChar(64), it.productId);
          let prodRes = await prodReq.query(
            'SELECT id, name, stock, purchase_price, sale_price FROM dbo.products WITH (UPDLOCK, ROWLOCK) WHERE id = @pid'
          );
          if (prodRes.recordset.length === 0) {
            await this.ensureProductFromMirror(tx, it.productId);
            const retryReq = new this.sqlLib.Request(tx);
            retryReq.input('pid', this.sqlLib.NVarChar(64), it.productId);
            prodRes = await retryReq.query(
              'SELECT id, name, stock, purchase_price, sale_price FROM dbo.products WITH (UPDLOCK, ROWLOCK) WHERE id = @pid'
            );
          }
          if (prodRes.recordset.length === 0) {
            throw Object.assign(new Error(`کالا با شناسه «${it.productId}» یافت نشد.`), {
              step: 'write_invoice' as CommitStepId,
              code: 'PRODUCT_NOT_FOUND',
            });
          }
          const prod = prodRes.recordset[0] as Record<string, unknown>;
          const currentStockDec = Decimal.from(String(prod.stock ?? '0')).round(4, 'HALF_UP');
          const reqQtyDec = safeQtyDecimal(it.quantity);
          if (isSale && !allowNegativeStock && currentStockDec.lt(reqQtyDec)) {
            throw Object.assign(
              new Error(
                `موجودی کالای «${String(prod.name)}» کافی نیست (موجودی: ${currentStockDec.toString()}، درخواست: ${reqQtyDec.toString()}).`
              ),
              { step: 'write_inventory_voucher' as CommitStepId, code: 'INSUFFICIENT_STOCK' }
            );
          }
          const unitPriceDec =
            it.unitPrice !== undefined
              ? safeMoneyDecimal(it.unitPrice)
              : Decimal.from(String((isSale ? prod.sale_price : prod.purchase_price) ?? '0')).round(0, 'HALF_UP');
          const unitCostDec = Decimal.from(String(prod.purchase_price ?? '0')).round(0, 'HALF_UP');
          const grossDec = reqQtyDec.mul(unitPriceDec).round(0, 'HALF_UP');
          const rawLineDisc = safeMoneyDecimal(it.lineDiscount);
          const lineDiscDec = rawLineDisc.gt(grossDec) ? grossDec : rawLineDisc;
          const lineTotalDec = grossDec.sub(lineDiscDec);
          const lineCostDec = reqQtyDec.mul(unitCostDec).round(0, 'HALF_UP');

          builtItems.push({
            productId: String(prod.id),
            name: String(prod.name),
            quantityExact: reqQtyDec.toSQLDecimal19_4(),
            unitPriceExact: unitPriceDec.toSQLDecimal19_0(),
            unitCostExact: unitCostDec.toSQLDecimal19_0(),
            lineDiscountExact: lineDiscDec.toSQLDecimal19_0(),
            lineTotalExact: lineTotalDec.toSQLDecimal19_0(),
            lineCostExact: lineCostDec.toSQLDecimal19_0(),
          });
        }

        const taxSnapshot = resolveAndSnapshotTaxContext({
          documentDateIso: docDateIso,
          taxRules,
          explicitTaxPercent: input.taxPercent !== undefined ? input.taxPercent : null,
          allowNegativeStock,
          roundingMode: 'HALF_UP',
        });

        const exactTotals = computeExactInvoiceAmountsForCommit({
          items: builtItems.map((b) => ({
            quantity: b.quantityExact,
            unitPrice: b.unitPriceExact,
            unitCost: b.unitCostExact,
            lineDiscount: b.lineDiscountExact,
          })),
          orderDiscount: safeMoneyDecimal(input.discount).toSQLDecimal19_0(),
          taxPercent: taxSnapshot.taxPercent.toString(),
          paidAmount: safeMoneyDecimal(input.paidAmount).toSQLDecimal19_0(),
        });

        totalAmountExact = exactTotals.totalAmount;
        paidAmountExact = exactTotals.paidAmount;
        totalAmount = Number(totalAmountExact);
        paidAmount = Number(paidAmountExact);

        const subtotalExact = sumDecimals(builtItems.map((b) => b.lineTotalExact)).toSQLDecimal19_0();
        const invoiceOrderDiscExact = exactTotals.orderDiscount;
        const taxAmountExact = exactTotals.taxAmount;
        const taxPercentExact = taxSnapshot.taxPercent.toString();

        invoiceId = `inv-${crypto.randomUUID()}`;
        const invReq = new this.sqlLib.Request(tx);
        invReq.input('id', this.sqlLib.NVarChar(64), invoiceId);
        invReq.input('invoice_number', this.sqlLib.NVarChar(64), invoiceNumber);
        invReq.input('invoice_type', this.sqlLib.NVarChar(16), isSale ? 'sale' : 'purchase');
        invReq.input('invoice_date', this.sqlLib.Date, docDate);
        invReq.input('contact_id', this.sqlLib.NVarChar(64), input.contactId!);
        invReq.input('branch_id', this.sqlLib.NVarChar(64), input.branchId ?? null);
        invReq.input('warehouse_id', this.sqlLib.NVarChar(64), warehouseId ?? null);
        invReq.input('subtotal', this.sqlLib.Decimal(19, 0), subtotalExact);
        invReq.input('discount', this.sqlLib.Decimal(19, 0), invoiceOrderDiscExact);
        invReq.input('tax_percent', this.sqlLib.Decimal(5, 2), taxPercentExact);
        invReq.input('tax_amount', this.sqlLib.Decimal(19, 0), taxAmountExact);
        invReq.input('total_amount', this.sqlLib.Decimal(19, 0), totalAmountExact);
        invReq.input('paid_amount', this.sqlLib.Decimal(19, 0), paidAmountExact);
        invReq.input('notes', this.sqlLib.NVarChar(600), input.notes ?? null);
        invReq.input('fiscal_period_id', this.sqlLib.NVarChar(64), periodCheck.fiscalPeriodId ?? null);
        invReq.input('settings_snapshot_json', this.sqlLib.NVarChar(this.sqlLib.MAX), taxSnapshot.snapshotJson);
        invReq.input('correlation_id', this.sqlLib.NVarChar(120), input.operationId);
        invReq.input('client_id', this.sqlLib.NVarChar(100), input.clientId ?? null);
        invReq.input('created_by', this.sqlLib.NVarChar(64), actor.id);
        await invReq.query(`
          INSERT INTO dbo.invoices (
            id, invoice_number, invoice_type, invoice_date, contact_id, branch_id, warehouse_id,
            subtotal, discount, tax_percent, tax_amount, total_amount, paid_amount, notes,
            document_status, fiscal_period_id, settings_snapshot_json, correlation_id, client_id, created_by
          )
          VALUES (
            @id, @invoice_number, @invoice_type, @invoice_date, @contact_id, @branch_id, @warehouse_id,
            @subtotal, @discount, @tax_percent, @tax_amount, @total_amount, @paid_amount, @notes,
            N'posted', @fiscal_period_id, @settings_snapshot_json, @correlation_id, @client_id, @created_by
          );
        `);

        for (const line of builtItems) {
          const itemReq = new this.sqlLib.Request(tx);
          itemReq.input('id', this.sqlLib.NVarChar(64), `ii-${crypto.randomUUID()}`);
          itemReq.input('invoice_id', this.sqlLib.NVarChar(64), invoiceId);
          itemReq.input('product_id', this.sqlLib.NVarChar(64), line.productId);
          itemReq.input('warehouse_id', this.sqlLib.NVarChar(64), warehouseId ?? null);
          itemReq.input('quantity', this.sqlLib.Decimal(19, 4), line.quantityExact);
          itemReq.input('unit_price', this.sqlLib.Decimal(19, 0), line.unitPriceExact);
          itemReq.input('unit_cost', this.sqlLib.Decimal(19, 0), line.unitCostExact);
          itemReq.input('line_discount', this.sqlLib.Decimal(19, 0), line.lineDiscountExact);
          itemReq.input('line_total', this.sqlLib.Decimal(19, 0), line.lineTotalExact);
          await itemReq.query(`
            INSERT INTO dbo.invoice_items (
              id, invoice_id, product_id, warehouse_id, quantity, unit_price, unit_cost, line_discount, line_total
            )
            VALUES (
              @id, @invoice_id, @product_id, @warehouse_id, @quantity, @unit_price, @unit_cost, @line_discount, @line_total
            );
          `);
        }
        markStep(
          steps,
          'write_invoice',
          'succeeded',
          `${builtItems.length} ردیف در فاکتور ${invoiceNumber} ثبت شد (در انتظار Commit).`
        );

        // Step 5: Issue inventory voucher (حواله فروش / رسید خرید) + stock movement + stock update
        currentStep = 'write_inventory_voucher';
        if (!warehouseId) {
          throw Object.assign(new Error('انبار فعال برای صدور حواله/رسید یافت نشد.'), {
            step: 'write_inventory_voucher' as CommitStepId,
            code: 'WAREHOUSE_NOT_FOUND',
          });
        }
        invVoucherId = `iv-${crypto.randomUUID()}`;
        const totalCostValueExact = exactTotals.totalCostValue;
        const ivReq = new this.sqlLib.Request(tx);
        ivReq.input('id', this.sqlLib.NVarChar(64), invVoucherId);
        ivReq.input('voucher_number', this.sqlLib.NVarChar(64), invVoucherNumber);
        ivReq.input('voucher_kind', this.sqlLib.NVarChar(32), isSale ? 'sale_issue' : 'purchase_receipt');
        ivReq.input('voucher_date', this.sqlLib.Date, docDate);
        ivReq.input('warehouse_id', this.sqlLib.NVarChar(64), warehouseId);
        ivReq.input('total_value', this.sqlLib.Decimal(19, 0), totalCostValueExact);
        ivReq.input(
          'description',
          this.sqlLib.NVarChar(500),
          `${isSale ? 'حواله خروج بابت فاکتور فروش' : 'رسید ورود بابت فاکتور خرید'} ${invoiceNumber}`
        );
        ivReq.input('source_document_type', this.sqlLib.NVarChar(32), 'invoice');
        ivReq.input('source_document_id', this.sqlLib.NVarChar(64), invoiceId);
        ivReq.input('correlation_id', this.sqlLib.NVarChar(120), input.operationId);
        ivReq.input('created_by', this.sqlLib.NVarChar(64), actor.id);
        await ivReq.query(`
          INSERT INTO dbo.inventory_vouchers (
            id, voucher_number, voucher_kind, voucher_date, warehouse_id, total_value,
            description, source_document_type, source_document_id, document_status, correlation_id, created_by
          )
          VALUES (
            @id, @voucher_number, @voucher_kind, @voucher_date, @warehouse_id, @total_value,
            @description, @source_document_type, @source_document_id, N'posted', @correlation_id, @created_by
          );
        `);

        for (const line of builtItems) {
          const iviReq = new this.sqlLib.Request(tx);
          iviReq.input('id', this.sqlLib.NVarChar(64), `ivi-${crypto.randomUUID()}`);
          iviReq.input('voucher_id', this.sqlLib.NVarChar(64), invVoucherId);
          iviReq.input('product_id', this.sqlLib.NVarChar(64), line.productId);
          iviReq.input('quantity', this.sqlLib.Decimal(19, 4), line.quantityExact);
          iviReq.input('unit_cost', this.sqlLib.Decimal(19, 0), line.unitCostExact);
          iviReq.input('line_value', this.sqlLib.Decimal(19, 0), line.lineCostExact);
          await iviReq.query(`
            INSERT INTO dbo.inventory_voucher_items (id, voucher_id, product_id, quantity, unit_cost, line_value)
            VALUES (@id, @voucher_id, @product_id, @quantity, @unit_cost, @line_value);
          `);

          const deltaExact = isSale
            ? Decimal.from(line.quantityExact).neg().toSQLDecimal19_4()
            : line.quantityExact;
          const stkReq = new this.sqlLib.Request(tx);
          stkReq.input('pid', this.sqlLib.NVarChar(64), line.productId);
          stkReq.input('delta', this.sqlLib.Decimal(19, 4), deltaExact);
          await stkReq.query(
            'UPDATE dbo.products SET stock = stock + @delta, updated_at = SYSUTCDATETIME() WHERE id = @pid'
          );

          const movReq = new this.sqlLib.Request(tx);
          movReq.input('id', this.sqlLib.NVarChar(64), `sm-${crypto.randomUUID()}`);
          movReq.input('product_id', this.sqlLib.NVarChar(64), line.productId);
          movReq.input('warehouse_id', this.sqlLib.NVarChar(64), warehouseId);
          movReq.input('movement_type', this.sqlLib.NVarChar(24), isSale ? 'out' : 'in');
          movReq.input('quantity', this.sqlLib.Decimal(19, 4), line.quantityExact);
          movReq.input('unit_cost', this.sqlLib.Decimal(19, 0), line.unitCostExact);
          movReq.input('source_document_type', this.sqlLib.NVarChar(32), 'invoice');
          movReq.input('source_document_id', this.sqlLib.NVarChar(64), invoiceId);
          movReq.input('reference_number', this.sqlLib.NVarChar(64), invVoucherNumber);
          movReq.input('created_by', this.sqlLib.NVarChar(64), actor.id);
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
        markStep(
          steps,
          'write_inventory_voucher',
          'succeeded',
          `${isSale ? 'حواله انبار' : 'رسید انبار'} ${invVoucherNumber} ثبت شد.`
        );

        // Step 6: Balanced journal voucher (verified strictly by exact Decimal invariant)
        currentStep = 'write_journal_voucher';
        const jvLines = isSale
          ? [
              { accountCode: '1103', accountName: 'حساب‌های دریافتنی تجاری', debit: totalAmountExact, credit: '0' },
              { accountCode: '4101', accountName: 'درآمد فروش کالا', debit: '0', credit: totalAmountExact },
            ]
          : [
              { accountCode: '1301', accountName: 'موجودی کالا', debit: totalAmountExact, credit: '0' },
              { accountCode: '2101', accountName: 'حساب‌های پرداختنی تجاری', debit: '0', credit: totalAmountExact },
            ];
        const jvBalance = assertJournalBalanced(jvLines);
        if (!jvBalance.ok) {
          throw Object.assign(new Error(jvBalance.error || 'سند حسابداری فاکتور تراز نیست.'), {
            step: 'write_journal_voucher' as CommitStepId,
            code: jvBalance.errorCode || 'UNBALANCED_JOURNAL',
          });
        }

        journalVoucherId = `jv-${crypto.randomUUID()}`;
        const jvReq = new this.sqlLib.Request(tx);
        jvReq.input('id', this.sqlLib.NVarChar(64), journalVoucherId);
        jvReq.input('voucher_number', this.sqlLib.NVarChar(64), journalVoucherNumber);
        jvReq.input('voucher_date', this.sqlLib.Date, docDate);
        jvReq.input(
          'description',
          this.sqlLib.NVarChar(500),
          `${isSale ? 'سند فروش' : 'سند خرید'} بابت فاکتور ${invoiceNumber}`
        );
        jvReq.input('total_debit', this.sqlLib.Decimal(19, 0), jvBalance.totalDebit);
        jvReq.input('total_credit', this.sqlLib.Decimal(19, 0), jvBalance.totalCredit);
        jvReq.input('source_document_type', this.sqlLib.NVarChar(32), 'invoice');
        jvReq.input('source_document_id', this.sqlLib.NVarChar(64), invoiceId);
        jvReq.input('fiscal_period_id', this.sqlLib.NVarChar(64), periodCheck.fiscalPeriodId ?? null);
        jvReq.input('settings_snapshot_json', this.sqlLib.NVarChar(this.sqlLib.MAX), taxSnapshot.snapshotJson);
        jvReq.input('correlation_id', this.sqlLib.NVarChar(120), input.operationId);
        jvReq.input('client_id', this.sqlLib.NVarChar(100), input.clientId ?? null);
        jvReq.input('created_by', this.sqlLib.NVarChar(64), actor.id);
        await jvReq.query(`
          INSERT INTO dbo.journal_vouchers (
            id, voucher_number, voucher_date, description, total_debit, total_credit,
            source_document_type, source_document_id, document_status, fiscal_period_id,
            settings_snapshot_json, correlation_id, client_id, created_by
          )
          VALUES (
            @id, @voucher_number, @voucher_date, @description, @total_debit, @total_credit,
            @source_document_type, @source_document_id, N'posted', @fiscal_period_id,
            @settings_snapshot_json, @correlation_id, @client_id, @created_by
          );
        `);

        for (const jl of jvLines) {
          const jlReq = new this.sqlLib.Request(tx);
          jlReq.input('id', this.sqlLib.NVarChar(64), `jvl-${crypto.randomUUID()}`);
          jlReq.input('voucher_id', this.sqlLib.NVarChar(64), journalVoucherId);
          jlReq.input('account_code', this.sqlLib.NVarChar(40), jl.accountCode);
          jlReq.input('account_name', this.sqlLib.NVarChar(160), jl.accountName);
          jlReq.input('description', this.sqlLib.NVarChar(400), `فاکتور ${invoiceNumber}`);
          jlReq.input('debit', this.sqlLib.Decimal(19, 0), jl.debit);
          jlReq.input('credit', this.sqlLib.Decimal(19, 0), jl.credit);
          await jlReq.query(`
            INSERT INTO dbo.journal_voucher_lines (id, voucher_id, account_code, account_name, description, debit, credit)
            VALUES (@id, @voucher_id, @account_code, @account_name, @description, @debit, @credit);
          `);
        }
        markStep(
          steps,
          'write_journal_voucher',
          'succeeded',
          `سند حسابداری ${journalVoucherNumber} به‌صورت تراز ثبت شد.`
        );

        // Step 7: Optional receipt / payment
        currentStep = 'write_payment';
        if (Decimal.from(paidAmountExact).isPositive()) {
          paymentNumber = await this.allocateCounter(
            tx,
            isSale ? 'treasury_receipt' : 'treasury_payment',
            isSale ? 'در' : 'پر',
            1001
          );
          paymentTxId = `tt-${crypto.randomUUID()}`;
          const ttReq = new this.sqlLib.Request(tx);
          ttReq.input('id', this.sqlLib.NVarChar(64), paymentTxId);
          ttReq.input('transaction_number', this.sqlLib.NVarChar(64), paymentNumber);
          ttReq.input('tx_type', this.sqlLib.NVarChar(24), isSale ? 'receipt' : 'payment');
          ttReq.input('tx_date', this.sqlLib.Date, docDate);
          ttReq.input('amount', this.sqlLib.Decimal(19, 0), paidAmountExact);
          ttReq.input('contact_id', this.sqlLib.NVarChar(64), input.contactId!);
          ttReq.input(
            'financial_account_id',
            this.sqlLib.NVarChar(64),
            input.financialAccountId ?? null
          );
          ttReq.input('invoice_id', this.sqlLib.NVarChar(64), invoiceId);
          ttReq.input(
            'description',
            this.sqlLib.NVarChar(400),
            `${isSale ? 'دریافت بابت فاکتور فروش' : 'پرداخت بابت فاکتور خرید'} ${invoiceNumber}`
          );
          ttReq.input('created_by', this.sqlLib.NVarChar(64), actor.id);
          await ttReq.query(`
            INSERT INTO dbo.treasury_transactions (
              id, transaction_number, tx_type, tx_date, amount, contact_id,
              financial_account_id, invoice_id, description, created_by
            )
            VALUES (
              @id, @transaction_number, @tx_type, @tx_date, @amount, @contact_id,
              @financial_account_id, @invoice_id, @description, @created_by
            );
          `);

          if (input.financialAccountId) {
            const balDeltaExact = isSale
              ? paidAmountExact
              : Decimal.from(paidAmountExact).neg().toSQLDecimal19_0();
            const balReq = new this.sqlLib.Request(tx);
            balReq.input('aid', this.sqlLib.NVarChar(64), input.financialAccountId);
            balReq.input('delta', this.sqlLib.Decimal(19, 0), balDeltaExact);
            await balReq.query(
              'UPDATE dbo.financial_accounts SET current_balance = current_balance + @delta, updated_at = SYSUTCDATETIME() WHERE id = @aid'
            );
          }
          markStep(
            steps,
            'write_payment',
            'succeeded',
            `${isSale ? 'دریافت' : 'پرداخت'} ${paymentNumber} ثبت شد.`
          );
        } else {
          markStep(
            steps,
            'write_payment',
            'succeeded',
            'بدون دریافت/پرداخت نقدی (فاکتور نسیه).'
          );
        }
      } else if (input.docType === 'journal_voucher') {
        currentStep = 'allocate_number';
        journalVoucherNumber = await this.allocateCounter(tx, 'journal_voucher', 'س', 1001);
        markStep(
          steps,
          'allocate_number',
          'succeeded',
          `شماره موقت رزروشده تا تأیید نهایی: ${journalVoucherNumber}`
        );
        markStep(steps, 'write_invoice', 'succeeded', 'بدون نیاز به ثبت فاکتور.');
        markStep(steps, 'write_inventory_voucher', 'succeeded', 'بدون نیاز به حواله/رسید انبار.');

        currentStep = 'write_journal_voucher';
        const lines = (input.journalLines ?? []).map((l) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          description: l.description,
          debit: safeMoneyDecimal(l.debit).toSQLDecimal19_0(),
          credit: safeMoneyDecimal(l.credit).toSQLDecimal19_0(),
        }));
        const jvBalance = assertJournalBalanced(lines);
        if (!jvBalance.ok) {
          throw Object.assign(new Error(jvBalance.error || 'سند حسابداری تراز نیست.'), {
            step: 'write_journal_voucher' as CommitStepId,
            code: jvBalance.errorCode || 'UNBALANCED_JOURNAL',
          });
        }
        const manualTaxSnapshot = resolveAndSnapshotTaxContext({
          documentDateIso: docDateIso,
          taxRules,
          explicitTaxPercent: '0',
          roundingMode: 'HALF_UP',
        });

        totalAmountExact = jvBalance.totalDebit;
        totalAmount = Number(totalAmountExact);
        journalVoucherId = `jv-${crypto.randomUUID()}`;

        const jvReq = new this.sqlLib.Request(tx);
        jvReq.input('id', this.sqlLib.NVarChar(64), journalVoucherId);
        jvReq.input('voucher_number', this.sqlLib.NVarChar(64), journalVoucherNumber);
        jvReq.input('voucher_date', this.sqlLib.Date, docDate);
        jvReq.input('description', this.sqlLib.NVarChar(500), input.notes ?? 'سند حسابداری دستی');
        jvReq.input('total_debit', this.sqlLib.Decimal(19, 0), jvBalance.totalDebit);
        jvReq.input('total_credit', this.sqlLib.Decimal(19, 0), jvBalance.totalCredit);
        jvReq.input('source_document_type', this.sqlLib.NVarChar(32), 'manual');
        jvReq.input('source_document_id', this.sqlLib.NVarChar(64), journalVoucherId);
        jvReq.input('fiscal_period_id', this.sqlLib.NVarChar(64), periodCheck.fiscalPeriodId ?? null);
        jvReq.input('settings_snapshot_json', this.sqlLib.NVarChar(this.sqlLib.MAX), manualTaxSnapshot.snapshotJson);
        jvReq.input('correlation_id', this.sqlLib.NVarChar(120), input.operationId);
        jvReq.input('client_id', this.sqlLib.NVarChar(100), input.clientId ?? null);
        jvReq.input('created_by', this.sqlLib.NVarChar(64), actor.id);
        await jvReq.query(`
          INSERT INTO dbo.journal_vouchers (
            id, voucher_number, voucher_date, description, total_debit, total_credit,
            source_document_type, source_document_id, document_status, fiscal_period_id,
            settings_snapshot_json, correlation_id, client_id, created_by
          )
          VALUES (
            @id, @voucher_number, @voucher_date, @description, @total_debit, @total_credit,
            @source_document_type, @source_document_id, N'posted', @fiscal_period_id,
            @settings_snapshot_json, @correlation_id, @client_id, @created_by
          );
        `);

        for (const jl of lines) {
          const jlReq = new this.sqlLib.Request(tx);
          jlReq.input('id', this.sqlLib.NVarChar(64), `jvl-${crypto.randomUUID()}`);
          jlReq.input('voucher_id', this.sqlLib.NVarChar(64), journalVoucherId);
          jlReq.input('account_code', this.sqlLib.NVarChar(40), jl.accountCode);
          jlReq.input('account_name', this.sqlLib.NVarChar(160), jl.accountName);
          jlReq.input('description', this.sqlLib.NVarChar(400), jl.description ?? null);
          jlReq.input('debit', this.sqlLib.Decimal(19, 0), jl.debit);
          jlReq.input('credit', this.sqlLib.Decimal(19, 0), jl.credit);
          await jlReq.query(`
            INSERT INTO dbo.journal_voucher_lines (id, voucher_id, account_code, account_name, description, debit, credit)
            VALUES (@id, @voucher_id, @account_code, @account_name, @description, @debit, @credit);
          `);
        }
        markStep(steps, 'write_journal_voucher', 'succeeded', `سند حسابداری ${journalVoucherNumber} ثبت شد.`);
        markStep(steps, 'write_payment', 'succeeded', 'بدون تراکنش خزانه.');
      } else {
        throw Object.assign(new Error('ثبت مستقیم این نوع سند در مرحله بعد فعال می‌شود.'), {
          step: 'write_inventory_voucher' as CommitStepId,
          code: 'PENDING_STAGE',
        });
      }

      // Persist relational commit receipt inside the exact same TX
      const rcpReq = new this.sqlLib.Request(tx);
      rcpReq.input('operation_id', this.sqlLib.NVarChar(120), input.operationId);
      rcpReq.input('doc_type', this.sqlLib.NVarChar(32), input.docType);
      rcpReq.input('invoice_id', this.sqlLib.NVarChar(64), invoiceId ?? null);
      rcpReq.input('invoice_number', this.sqlLib.NVarChar(64), invoiceNumber ?? null);
      rcpReq.input('inventory_voucher_id', this.sqlLib.NVarChar(64), invVoucherId ?? null);
      rcpReq.input('inventory_voucher_number', this.sqlLib.NVarChar(64), invVoucherNumber ?? null);
      rcpReq.input('journal_voucher_id', this.sqlLib.NVarChar(64), journalVoucherId ?? null);
      rcpReq.input('journal_voucher_number', this.sqlLib.NVarChar(64), journalVoucherNumber ?? null);
      rcpReq.input('payment_tx_id', this.sqlLib.NVarChar(64), paymentTxId ?? null);
      rcpReq.input('payment_number', this.sqlLib.NVarChar(64), paymentNumber ?? null);
      rcpReq.input('total_amount', this.sqlLib.Decimal(19, 0), totalAmountExact);
      rcpReq.input('paid_amount', this.sqlLib.Decimal(19, 0), paidAmountExact);
      rcpReq.input('committed_by_user_id', this.sqlLib.NVarChar(64), actor.id);
      rcpReq.input('committed_by_name', this.sqlLib.NVarChar(160), actor.fullName);
      await rcpReq.query(`
        INSERT INTO dbo.document_commit_receipts (
          operation_id, doc_type, invoice_id, invoice_number,
          inventory_voucher_id, inventory_voucher_number,
          journal_voucher_id, journal_voucher_number,
          payment_tx_id, payment_number,
          total_amount, paid_amount,
          committed_by_user_id, committed_by_name
        )
        VALUES (
          @operation_id, @doc_type, @invoice_id, @invoice_number,
          @inventory_voucher_id, @inventory_voucher_number,
          @journal_voucher_id, @journal_voucher_number,
          @payment_tx_id, @payment_number,
          @total_amount, @paid_amount,
          @committed_by_user_id, @committed_by_name
        );
      `);

      // COMMIT the single atomic transaction!
      await tx.commit();

      // Step 8: Re-read directly from SQL Server AFTER commit to confirm durability
      const verified = await this.findVerifiedReceiptByOperationId(input.operationId);
      if (!verified) {
        markStep(
          steps,
          'verify_sql',
          'failed',
          'پس از Commit، رکورد در بازخوانی SQL یافت نشد. قبل از ارسال دوباره وضعیت را بررسی کنید.'
        );
        const structuredError = classifyAndBuildMizanError(
          'تأیید نهایی بازخوانی از SQL Server انجام نشد.',
          {
            stage: 'تأیید ذخیره در SQL',
            userId: actor.id,
            userName: actor.fullName,
            clientId: input.clientId,
            documentId: input.operationId,
            operationId: input.operationId,
            errorCodeHint: 'SQL_DISCONNECTED',
          }
        );
        return {
          ok: false,
          operationId: input.operationId,
          status: 'failed',
          rolledBack: false,
          numbersFinalized: false,
          steps,
          errorCode: 'SQL_VERIFY_FAILED',
          error: 'تأیید نهایی بازخوانی از SQL Server انجام نشد.',
          structuredError,
        };
      }

      // Now update allocate_number detail to finalized official number
      markStep(
        steps,
        'allocate_number',
        'succeeded',
        `شماره قطعی: ${verified.invoiceNumber || verified.inventoryVoucherNumber || verified.journalVoucherNumber || '—'}`
      );
      markStep(
        steps,
        'verify_sql',
        'succeeded',
        `ذخیره در SQL تأیید شد (${verified.committedByName}).`
      );

      return {
        ok: true,
        operationId: input.operationId,
        status: 'committed',
        rolledBack: false,
        numbersFinalized: true,
        steps,
        verified,
      };
    } catch (err) {
      await tx.rollback().catch(() => {
        // Ignore rollback error after original failure
      });
      const failedStep =
        (err && typeof err === 'object' && 'step' in err
          ? (err as { step?: CommitStepId }).step
          : undefined) ?? currentStep;
      const errorCode =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : 'DB_TRANSACTION_ERROR';
      const errorMsg = err instanceof Error ? err.message : 'خطای تراکنش SQL Server رخ داد.';
      markTransactionRolledBack(steps, failedStep, errorMsg);
      const stepMeta = DOCUMENT_COMMIT_STEPS_META.find((s) => s.id === failedStep);
      const structuredError = classifyAndBuildMizanError(err, {
        stage: stepMeta?.label || 'ثبت در SQL Server',
        userId: actor.id,
        userName: actor.fullName,
        clientId: input.clientId,
        documentId: input.operationId,
        operationId: input.operationId,
        errorCodeHint: errorCode,
      });
      return {
        ok: false,
        operationId: input.operationId,
        status: 'failed',
        rolledBack: true,
        numbersFinalized: false,
        steps,
        errorCode,
        error: structuredError.technicalDetail || errorMsg,
        structuredError,
      };
    }
  }
}
