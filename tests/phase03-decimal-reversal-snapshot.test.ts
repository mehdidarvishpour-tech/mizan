import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeExactInvoiceAmountsForCommit,
  validateCommitInput,
} from '../server/documentCommitService.ts';
import { computeExactSyncInvoiceTotals } from '../server/syncQueueProcessor.ts';
import {
  resolveAndSnapshotTaxContext,
  toIsoDateOnly,
  type TaxRuleWithCode,
} from '../server/documentSettingsSnapshot.ts';
import {
  DocumentReversalService,
  type AdjustJournalInput,
  type DocumentReversalStore,
  type ReversalActorContext,
  type ReversalOperationResult,
  type ReverseInvoiceInput,
  type ReverseJournalInput,
  canUserReverseDocument,
} from '../server/documentReversalService.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
  verifyAuditChain,
  type ChainedAuditRecord,
} from '../server/auditChainService.ts';
import {
  assertJournalBalanced,
  buildReversingJournalLines,
  validateDocumentMutation,
  validateFiscalPeriodPosting,
  type DocumentLifecycleStatus,
  type FiscalPeriodStatus,
  type JournalLineInvariantInput,
} from '../shared/accountingInvariants.ts';
import { formatOfficialDocNumber } from '../server/syncQueueProcessor.ts';
import type { PublicUserDto } from '../server/authService.ts';

const ADMIN_USER: PublicUserDto = {
  id: 'usr-admin',
  username: 'admin',
  fullName: 'مدیر مالی',
  groupId: 'grp-admin',
  groupName: 'مدیر سیستم',
  deviceMode: 'desktop',
  permissionMode: 'group',
  isAdmin: true,
  isActive: true,
  mustChangePassword: false,
  lastLoginAt: null,
  rowVersionHex: '0000000000000001',
  permissions: {},
};

const CASHIER_USER: PublicUserDto = {
  ...ADMIN_USER,
  id: 'usr-cashier',
  username: 'cashier',
  fullName: 'صندوق‌دار',
  isAdmin: false,
  permissions: { sales_view: true, sales_create: true },
};

const ACCOUNTANT_WITH_REVERSE: PublicUserDto = {
  ...ADMIN_USER,
  id: 'usr-acc',
  username: 'accountant',
  fullName: 'حسابدار ارشد',
  isAdmin: false,
  permissions: { accounting_reverse: true },
};

class InMemoryReversalStore implements DocumentReversalStore {
  jvSeq = 1002;
  invSeq = 2002;
  invVoucherSeq = 1002;
  periodStatus: FiscalPeriodStatus = 'open';
  stock = new Map<string, number>([['p1', 8]]);
  stockMovements: Array<{ type: 'in' | 'out'; qty: string; ref: string; sourceId: string }> = [
    { type: 'out', qty: '2.0000', ref: 'ح-۱۰۰۱', sourceId: 'inv-orig' },
  ];
  journals = new Map<
    string,
    {
      id: string;
      number: string;
      status: DocumentLifecycleStatus;
      reversalOfId?: string;
      adjustmentOfId?: string;
      lines: JournalLineInvariantInput[];
    }
  >();
  invoices = new Map<
    string,
    {
      id: string;
      number: string;
      type: 'sale' | 'purchase';
      status: DocumentLifecycleStatus;
      totalExact: string;
      reversalOfId?: string;
      settingsSnapshotJson?: string;
      items: Array<{ productId: string; qty: string; unitCost: string }>;
    }
  >();
  auditChain: ChainedAuditRecord[] = [];

  constructor() {
    this.journals.set('jv-orig', {
      id: 'jv-orig',
      number: 'س-۱۰۰۱',
      status: 'posted',
      lines: [
        { accountCode: '1103', accountName: 'دریافتنی تجاری', debit: '1090000', credit: '0' },
        { accountCode: '4101', accountName: 'درآمد فروش', debit: '0', credit: '1090000' },
      ],
    });
    this.invoices.set('inv-orig', {
      id: 'inv-orig',
      number: 'ف-۲۰۰۱',
      type: 'sale',
      status: 'posted',
      totalExact: '1090000',
      settingsSnapshotJson: JSON.stringify({ appliedTaxPercent: '9', taxSource: 'effective_rule' }),
      items: [{ productId: 'p1', qty: '2.0000', unitCost: '350000' }],
    });
  }

  private pushAudit(ctx: ReversalActorContext, action: string, entityType: string, entityId: string, summary: string, before: unknown, after: unknown) {
    const prevHash = this.auditChain.length > 0 ? this.auditChain[this.auditChain.length - 1].entryHash : GENESIS_AUDIT_HASH;
    const rec = buildChainedAuditRecord(
      {
        actorUserId: ctx.user.id,
        clientId: ctx.clientId,
        action,
        entityType,
        entityId,
        summary,
        before,
        after,
      },
      prevHash
    );
    this.auditChain.push(rec);
    return rec;
  }

  async reverseJournalVoucherTx(
    ctx: ReversalActorContext,
    input: ReverseJournalInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult> {
    const orig = this.journals.get(input.originalVoucherId);
    if (!orig) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'سند یافت نشد.' };

    const mut = validateDocumentMutation({
      currentStatus: orig.status,
      operation: 'reverse',
      hasPrivilege,
      reason: input.reason,
    });
    if (!mut.ok) return { ok: false, status: 409, code: mut.code, error: mut.error };

    const period = validateFiscalPeriodPosting({
      periodStatus: this.periodStatus,
      hasAuthorizedOverride: Boolean(input.hasAuthorizedPeriodOverride),
      overrideAuditId: input.overrideAuditId,
    });
    if (!period.ok) return { ok: false, status: 409, code: period.code, error: period.error };

    const revLines = buildReversingJournalLines(orig.lines, orig.number);
    const bal = assertJournalBalanced(revLines);
    if (!bal.ok) return { ok: false, status: 400, code: bal.errorCode, error: bal.error };

    const newNumber = formatOfficialDocNumber('س', this.jvSeq++);
    const newId = `jv-rev-${this.jvSeq}`;
    this.journals.set(newId, {
      id: newId,
      number: newNumber,
      status: 'posted',
      reversalOfId: orig.id,
      lines: revLines,
    });
    const prevStatus = orig.status;
    orig.status = 'reversed';

    const audit = this.pushAudit(ctx, 'journal_voucher.reverse', 'journal_voucher', orig.id, `معکوس ${orig.number}`, { status: prevStatus }, { status: 'reversed', newNumber });
    return {
      ok: true,
      status: 200,
      originalId: orig.id,
      originalNumber: orig.number,
      newDocumentId: newId,
      newDocumentNumber: newNumber,
      newJournalVoucherId: newId,
      newJournalVoucherNumber: newNumber,
      totalAmountExact: bal.totalDebit,
      auditEntryHash: audit.entryHash,
    };
  }

  async adjustJournalVoucherTx(
    ctx: ReversalActorContext,
    input: AdjustJournalInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult> {
    if (!hasPrivilege) return { ok: false, status: 403, code: 'PERMISSION_DENIED', error: 'عدم دسترسی.' };
    const orig = this.journals.get(input.originalVoucherId);
    if (!orig) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'سند یافت نشد.' };

    const period = validateFiscalPeriodPosting({
      periodStatus: this.periodStatus,
      hasAuthorizedOverride: Boolean(input.hasAuthorizedPeriodOverride),
      overrideAuditId: input.overrideAuditId,
    });
    if (!period.ok) return { ok: false, status: 409, code: period.code, error: period.error };

    const bal = assertJournalBalanced(input.lines);
    if (!bal.ok) return { ok: false, status: 400, code: bal.errorCode, error: bal.error };

    const newNumber = formatOfficialDocNumber('س', this.jvSeq++);
    const newId = `jv-adj-${this.jvSeq}`;
    this.journals.set(newId, {
      id: newId,
      number: newNumber,
      status: 'posted',
      adjustmentOfId: orig.id,
      lines: input.lines,
    });
    const audit = this.pushAudit(ctx, 'journal_voucher.adjust', 'journal_voucher', orig.id, `اصلاح ${orig.number}`, { id: orig.id }, { adjustmentNumber: newNumber });
    return {
      ok: true,
      status: 200,
      originalId: orig.id,
      originalNumber: orig.number,
      newDocumentId: newId,
      newDocumentNumber: newNumber,
      newJournalVoucherId: newId,
      newJournalVoucherNumber: newNumber,
      totalAmountExact: bal.totalDebit,
      auditEntryHash: audit.entryHash,
    };
  }

  async reverseInvoiceTx(
    ctx: ReversalActorContext,
    input: ReverseInvoiceInput,
    hasPrivilege: boolean
  ): Promise<ReversalOperationResult> {
    const orig = this.invoices.get(input.originalInvoiceId);
    if (!orig) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'فاکتور یافت نشد.' };

    const mut = validateDocumentMutation({
      currentStatus: orig.status,
      operation: 'reverse',
      hasPrivilege,
      reason: input.reason,
    });
    if (!mut.ok) return { ok: false, status: 409, code: mut.code, error: mut.error };

    const period = validateFiscalPeriodPosting({
      periodStatus: this.periodStatus,
      hasAuthorizedOverride: Boolean(input.hasAuthorizedPeriodOverride),
      overrideAuditId: input.overrideAuditId,
    });
    if (!period.ok) return { ok: false, status: 409, code: period.code, error: period.error };

    const newInvNum = formatOfficialDocNumber('ف', this.invSeq++);
    const newIvNum = formatOfficialDocNumber('ر', this.invVoucherSeq++);
    const newJvNum = formatOfficialDocNumber('س', this.jvSeq++);
    const newInvId = `inv-rev-${this.invSeq}`;
    const newJvId = `jv-rev-${this.jvSeq}`;

    this.invoices.set(newInvId, {
      id: newInvId,
      number: newInvNum,
      type: orig.type,
      status: 'posted',
      totalExact: orig.totalExact,
      reversalOfId: orig.id,
      settingsSnapshotJson: orig.settingsSnapshotJson,
      items: orig.items,
    });

    for (const it of orig.items) {
      const qtyNum = Number(it.qty);
      const cur = this.stock.get(it.productId) ?? 0;
      this.stock.set(it.productId, cur + (orig.type === 'sale' ? qtyNum : -qtyNum));
      // Append-only movement — old movement is NEVER mutated or deleted!
      this.stockMovements.push({
        type: orig.type === 'sale' ? 'in' : 'out',
        qty: it.qty,
        ref: newIvNum,
        sourceId: newInvId,
      });
    }

    const revLines = buildReversingJournalLines(
      [
        { accountCode: '1103', accountName: 'دریافتنی تجاری', debit: orig.totalExact, credit: '0' },
        { accountCode: '4101', accountName: 'درآمد فروش', debit: '0', credit: orig.totalExact },
      ],
      orig.number
    );
    this.journals.set(newJvId, {
      id: newJvId,
      number: newJvNum,
      status: 'posted',
      reversalOfId: 'jv-orig',
      lines: revLines,
    });

    const prevStatus = orig.status;
    orig.status = 'reversed';

    const audit = this.pushAudit(ctx, 'invoice.reverse', 'invoice', orig.id, `معکوس فاکتور ${orig.number}`, { status: prevStatus }, { status: 'reversed', newInvNum, newIvNum, newJvNum });
    return {
      ok: true,
      status: 200,
      originalId: orig.id,
      originalNumber: orig.number,
      newDocumentId: newInvId,
      newDocumentNumber: newInvNum,
      newInventoryVoucherNumber: newIvNum,
      newJournalVoucherId: newJvId,
      newJournalVoucherNumber: newJvNum,
      totalAmountExact: orig.totalExact,
      auditEntryHash: audit.entryHash,
    };
  }
}

describe('فاز ۳-۱. جایگزینی محاسبات Float با هسته دقیق Decimal در ثبت سند و صف همگام‌سازی', () => {
  it('محاسبات مقادیر اعشاری حساس و مبالغ کلان بدون خطای ممیز شناور انجام می‌شود', () => {
    const commitTotals = computeExactInvoiceAmountsForCommit({
      items: [
        { quantity: '0.1', unitPrice: '1005', unitCost: '800', lineDiscount: '0' },
        { quantity: '0.2', unitPrice: '1005', unitCost: '800', lineDiscount: '0' },
        { quantity: '1.2355', unitPrice: '999999', unitCost: '700000', lineDiscount: '1000' },
      ],
      orderDiscount: '500',
      taxPercent: '10',
      paidAmount: '500000',
    });

    // 0.1*1005 = 100.5 -> HALF_UP = 101; 0.2*1005 = 201; 1.2355*999999 = 1235498.7645 -> 1235499; -1000 = 1234499
    assert.equal(commitTotals.lines[0].grossAmount, '101');
    assert.equal(commitTotals.lines[1].grossAmount, '201');
    assert.equal(commitTotals.lines[2].grossAmount, '1235499');
    assert.equal(commitTotals.lines[2].netAmount, '1234499');
    assert.equal(commitTotals.subtotal, '1235801');
    assert.equal(commitTotals.lineDiscountTotal, '1000');
    assert.equal(commitTotals.taxableAmount, '1234301');
    assert.equal(commitTotals.taxAmount, '123430');
    assert.equal(commitTotals.totalAmount, '1357731');
    assert.equal(commitTotals.paidAmount, '500000');
    assert.equal(commitTotals.remainingAmount, '857731');

    // مطابقت کامل محاسبات صف آفلاین با ثبت سند اصلی
    const syncTotals = computeExactSyncInvoiceTotals({
      items: [
        { quantity: '0.1', unitPrice: '1005', lineDiscount: '0' },
        { quantity: '0.2', unitPrice: '1005', lineDiscount: '0' },
        { quantity: '1.2355', unitPrice: '999999', lineDiscount: '1000' },
      ],
      orderDiscount: '500',
      taxPercent: '10',
      paidAmount: '500000',
    });
    assert.equal(syncTotals.totalAmount, commitTotals.totalAmount);
    assert.equal(syncTotals.taxAmount, commitTotals.taxAmount);
    assert.equal(syncTotals.remainingAmount, commitTotals.remainingAmount);
  });

  it('اعتبارسنجی ورودی سند حسابداری از قانون دقیق تراز (Rule 8) پیروی می‌کند', () => {
    const bothSides = validateCommitInput({
      operationId: 'op-both-sides-001',
      docType: 'journal_voucher',
      journalLines: [
        { accountCode: '1101', accountName: 'صندوق', debit: 1000, credit: 500 },
        { accountCode: '4101', accountName: 'فروش', debit: 0, credit: 500 },
      ],
    });
    assert.equal(bothSides.ok, false);
    if (!bothSides.ok) assert.equal(bothSides.code, 'BOTH_SIDES_NONZERO');

    const missingAcc = validateCommitInput({
      operationId: 'op-missing-acc-001',
      docType: 'journal_voucher',
      journalLines: [
        { accountCode: '', accountName: 'صندوق', debit: 1000, credit: 0 },
        { accountCode: '4101', accountName: 'فروش', debit: 0, credit: 1000 },
      ],
    });
    assert.equal(missingAcc.ok, false);
    if (!missingAcc.ok) assert.equal(missingAcc.code, 'MISSING_ACCOUNT');
  });
});

describe('فاز ۳-۲. قفل اسنپ‌شات تنظیمات و نرخ مالیات مؤثر تاریخ‌دار', () => {
  const taxRules: TaxRuleWithCode[] = [
    {
      id: 'tax-1402',
      ruleCode: 'VAT-1402',
      effectiveFrom: '2023-03-21',
      effectiveTo: '2024-03-19',
      vatPercent: '9',
      verifiedByAdmin: true,
      referenceNote: 'نرخ دوره ۱۴۰۲',
    },
    {
      id: 'tax-1403',
      ruleCode: 'VAT-1403',
      effectiveFrom: '2024-03-20',
      vatPercent: '10',
      verifiedByAdmin: true,
      referenceNote: 'نرخ دوره ۱۴۰۳ به بعد',
    },
  ];

  it('نرخ مالیات مؤثر بر اساس تاریخ سند انتخاب و در settings_snapshot_json قفل می‌شود', () => {
    const oldDoc = resolveAndSnapshotTaxContext({
      documentDateIso: '2023-10-15T12:30:00Z',
      taxRules,
      allowNegativeStock: false,
      capturedAt: '2026-12-26T00:00:00.000Z',
    });
    assert.equal(oldDoc.taxPercent.toString(), '9');
    assert.equal(oldDoc.snapshot.taxSource, 'effective_rule');
    assert.equal(oldDoc.snapshot.effectiveTaxRule?.id, 'tax-1402');

    const newDoc = resolveAndSnapshotTaxContext({
      documentDateIso: '2025-05-01',
      taxRules,
      allowNegativeStock: true,
    });
    assert.equal(newDoc.taxPercent.toString(), '10');
    assert.equal(newDoc.snapshot.effectiveTaxRule?.id, 'tax-1403');
    assert.equal(newDoc.snapshot.allowNegativeStock, true);

    // اسنپ‌شات قبلی با تغییر آرایه قوانین تغییر نمی‌کند
    const parsedOld = JSON.parse(oldDoc.snapshotJson);
    taxRules.push({
      id: 'tax-1405',
      effectiveFrom: '2026-03-21',
      vatPercent: '12',
      verifiedByAdmin: true,
    });
    assert.equal(parsedOld.appliedTaxPercent, '9');
    assert.equal(parsedOld.effectiveTaxRule.id, 'tax-1402');
  });

  it('مقدار صریح مالیات حفظ می‌شود و تاریخ‌های غیرمعتبر به ISO سالم نرمال می‌شوند', () => {
    const explicit = resolveAndSnapshotTaxContext({
      documentDateIso: '2025-05-01',
      taxRules,
      explicitTaxPercent: '0',
    });
    assert.equal(explicit.taxPercent.toString(), '0');
    assert.equal(explicit.snapshot.taxSource, 'explicit_input');
    assert.equal(explicit.snapshot.effectiveTaxRule?.id, 'tax-1403');
    assert.equal(toIsoDateOnly('2026-01-05T23:59:59Z'), '2026-01-05');
  });
});

describe('فاز ۳-۳. سرویس رسمی سند معکوس و اصلاحی با Audit Hash-Chain و کنترل دوره مالی', () => {
  it('کاربر بدون مجوز مسدود می‌شود، علت کوتاه رد می‌شود و حسابدار مجاز سند معکوس تراز صادر می‌کند', async () => {
    const store = new InMemoryReversalStore();
    const svc = new DocumentReversalService(store);

    assert.equal(canUserReverseDocument(CASHIER_USER, 'journal'), false);
    assert.equal(canUserReverseDocument(ACCOUNTANT_WITH_REVERSE, 'journal'), true);
    assert.equal(canUserReverseDocument(ADMIN_USER, 'invoice'), true);

    const denied = await svc.reverseJournalVoucher(
      { user: CASHIER_USER },
      { originalVoucherId: 'jv-orig', reason: 'خطا در مبلغ ثبت‌شده' }
    );
    assert.equal(denied.ok, false);
    assert.equal(denied.status, 403);
    assert.equal(denied.code, 'PERMISSION_DENIED');

    const badReason = await svc.reverseJournalVoucher(
      { user: ACCOUNTANT_WITH_REVERSE },
      { originalVoucherId: 'jv-orig', reason: 'خطا' }
    );
    assert.equal(badReason.ok, false);
    assert.equal(badReason.code, 'REASON_REQUIRED');

    const ok = await svc.reverseJournalVoucher(
      { user: ACCOUNTANT_WITH_REVERSE, clientId: 'desktop-01' },
      { originalVoucherId: 'jv-orig', reason: 'اصلاح ثبت تکراری درآمد فروش' }
    );
    assert.equal(ok.ok, true);
    assert.equal(ok.originalNumber, 'س-۱۰۰۱');
    assert.notEqual(ok.newDocumentNumber, ok.originalNumber);
    assert.equal(ok.newDocumentNumber, 'س-۱۰۰۲');
    assert.equal(ok.totalAmountExact, '1090000');
    assert.ok(ok.auditEntryHash);

    // سند اصلی حذف نشده و فقط وضعیتش به reversed تغییر کرده
    assert.equal(store.journals.get('jv-orig')?.status, 'reversed');
    assert.equal(store.journals.get(ok.newDocumentId!)?.reversalOfId, 'jv-orig');

    // تلاش مجدد برای معکوس کردن سند قبلاً معکوس‌شده مسدود می‌شود
    const doubleRev = await svc.reverseJournalVoucher(
      { user: ADMIN_USER },
      { originalVoucherId: 'jv-orig', reason: 'تلاش دوم غیرمجاز روی سند' }
    );
    assert.equal(doubleRev.ok, false);
    assert.equal(doubleRev.code, 'ALREADY_REVERSED');
  });

  it('سند اصلاحی فقط در صورت تراز بودن و باز بودن دوره مالی صادر می‌شود', async () => {
    const store = new InMemoryReversalStore();
    const svc = new DocumentReversalService(store);

    const unbalanced = await svc.adjustJournalVoucher(
      { user: ADMIN_USER },
      {
        originalVoucherId: 'jv-orig',
        reason: 'اصلاح سرفصل حسابداری',
        lines: [
          { accountCode: '1103', accountName: 'دریافتنی', debit: '50000', credit: '0' },
          { accountCode: '4101', accountName: 'فروش', debit: '0', credit: '40000' },
        ],
      }
    );
    assert.equal(unbalanced.ok, false);
    assert.equal(unbalanced.code, 'UNBALANCED_JOURNAL');

    store.periodStatus = 'closed';
    const closed = await svc.adjustJournalVoucher(
      { user: ADMIN_USER },
      {
        originalVoucherId: 'jv-orig',
        reason: 'تلاش اصلاح در دوره مالی بسته',
        lines: [
          { accountCode: '1103', accountName: 'دریافتنی', debit: '50000', credit: '0' },
          { accountCode: '4101', accountName: 'فروش', debit: '0', credit: '50000' },
        ],
      }
    );
    assert.equal(closed.ok, false);
    assert.equal(closed.code, 'FISCAL_PERIOD_CLOSED');

    store.periodStatus = 'open';
    const ok = await svc.adjustJournalVoucher(
      { user: ADMIN_USER },
      {
        originalVoucherId: 'jv-orig',
        reason: 'تعدیل دقیق مبلغ فاکتور با سند اصلاحی',
        lines: [
          { accountCode: '4102', accountName: 'تخفیفات فروش', debit: '50000', credit: '0' },
          { accountCode: '1103', accountName: 'دریافتنی تجاری', debit: '0', credit: '50000' },
        ],
      }
    );
    assert.equal(ok.ok, true);
    assert.equal(store.journals.get(ok.newDocumentId!)?.adjustmentOfId, 'jv-orig');
    assert.equal(store.journals.get('jv-orig')?.status, 'posted');
  });

  it('معکوس‌سازی فاکتور فروش، گردش انبار قبلی را حفظ کرده، سند و رسید برگشت جدید می‌سازد و زنجیره هش ممیزی معتبر است', async () => {
    const store = new InMemoryReversalStore();
    const svc = new DocumentReversalService(store);

    const r1 = await svc.reverseInvoice(
      { user: ADMIN_USER, clientId: 'web-admin' },
      { originalInvoiceId: 'inv-orig', reason: 'مرجوعی کامل سفارش توسط مشتری' }
    );
    assert.equal(r1.ok, true);
    assert.equal(r1.originalNumber, 'ف-۲۰۰۱');
    assert.equal(r1.newDocumentNumber, 'ف-۲۰۰۲');
    assert.equal(r1.newInventoryVoucherNumber, 'ر-۱۰۰۲');
    assert.equal(r1.newJournalVoucherNumber, 'س-۱۰۰۲');

    // موجودی برمی‌گردد (8 -> 10) و گردش قبلی دست‌نخورده می‌ماند (1 -> 2 ردیف)
    assert.equal(store.stock.get('p1'), 10);
    assert.equal(store.stockMovements.length, 2);
    assert.equal(store.stockMovements[0].type, 'out');
    assert.equal(store.stockMovements[1].type, 'in');
    assert.equal(store.invoices.get('inv-orig')?.status, 'reversed');
    assert.equal(store.invoices.get(r1.newDocumentId!)?.reversalOfId, 'inv-orig');
    assert.equal(
      store.invoices.get(r1.newDocumentId!)?.settingsSnapshotJson,
      store.invoices.get('inv-orig')?.settingsSnapshotJson
    );

    // زنجیره هش audit معتبر است
    const r2 = await svc.adjustJournalVoucher(
      { user: ADMIN_USER },
      {
        originalVoucherId: 'jv-orig',
        reason: 'ثبت سند تکمیلی بعد از مرجوعی فاکتور',
        lines: [
          { accountCode: '1101', accountName: 'صندوق', debit: '1000', credit: '0' },
          { accountCode: '1103', accountName: 'دریافتنی', debit: '0', credit: '1000' },
        ],
      }
    );
    assert.equal(r2.ok, true);
    assert.deepEqual(verifyAuditChain(store.auditChain), { ok: true, checkedCount: 2 });
  });
});
