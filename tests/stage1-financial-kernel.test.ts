import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { Decimal, calculateExactInvoiceTotals, sumDecimals } from '../shared/decimal.ts';
import {
  assertJournalBalanced,
  authorizeCompanyBranchScope,
  buildReversingJournalLines,
  isValidIdempotencyKey,
  resolveEffectiveTaxRule,
  validateDocumentMutation,
  validateFiscalPeriodPosting,
} from '../shared/accountingInvariants.ts';

describe('Stage 1 Financial Kernel — Exact Decimal Engine (Rule 15)', () => {
  it('eliminates IEEE-754 floating-point drift (0.1 + 0.2 === 0.3 exact)', () => {
    const res = Decimal.from('0.1').add('0.2');
    assert.equal(res.eq('0.3'), true);
    assert.equal(res.toString(), '0.3');

    const taxTest = Decimal.from('1000003').percentOf('9', 0, 'HALF_UP');
    assert.equal(taxTest.toSQLDecimal19_0(), '90000');

    const huge = Decimal.from('999999999999999990').add('9');
    assert.equal(huge.toSQLDecimal19_0(), '999999999999999999');
  });

  it('supports Persian/Arabic digits, HALF_UP/HALF_EVEN rounding, and SQL DECIMAL formatting', () => {
    assert.equal(Decimal.from('۱۲۳٬۴۵۶.۷۸۵').round(2, 'HALF_UP').toString(2), '123456.79');
    assert.equal(Decimal.from('2.5').round(0, 'HALF_EVEN').toString(0), '2');
    assert.equal(Decimal.from('3.5').round(0, 'HALF_EVEN').toString(0), '4');
    assert.equal(Decimal.from('12.345').toSQLDecimal19_4(), '12.3450');
    assert.throws(() => Decimal.from('10000000000000000000').toSQLDecimal19_0());
  });

  it('allocates amounts across weights with zero rounding remainder loss', () => {
    const parts = Decimal.from('100').allocate([1, 1, 1], 0);
    assert.deepEqual(
      parts.map((p) => p.toSQLDecimal19_0()),
      ['34', '33', '33']
    );
    assert.equal(sumDecimals(parts).eq('100'), true);
  });

  it('calculates exact invoice lines, discounts, configurable tax, and remaining balance', () => {
    const result = calculateExactInvoiceTotals({
      items: [
        { quantity: '1.25', unitPrice: '40000', lineDiscount: '2000' }, // 50000 - 2000 = 48000
        { quantity: '3', unitPrice: '33333' }, // 99999
      ],
      orderDiscount: '999', // taxable = 147000
      taxPercent: '10', // tax = 14700
      paidAmount: '100000', // total = 161700, remaining = 61700
    });
    assert.equal(result.subtotal, '149999');
    assert.equal(result.lineDiscountTotal, '2000');
    assert.equal(result.taxableAmount, '147000');
    assert.equal(result.taxAmount, '14700');
    assert.equal(result.totalAmount, '161700');
    assert.equal(result.remainingAmount, '61700');
  });
});

describe('Stage 1 Domain Invariants (Rules 1,2,5,6,8,9,10,17,18)', () => {
  it('enforces exact balanced journal vouchers and produces exact reversing entries', () => {
    const bad = assertJournalBalanced([
      { accountCode: '1101', accountName: 'صندوق', debit: '100000', credit: '0' },
      { accountCode: '4101', accountName: 'فروش', debit: '0', credit: '99999' },
    ]);
    assert.equal(bad.ok, false);
    assert.equal(bad.errorCode, 'UNBALANCED_JOURNAL');
    assert.equal(bad.difference, '1');

    const lines = [
      { accountCode: '1101', accountName: 'صندوق', debit: '500000', credit: '0' },
      { accountCode: '4101', accountName: 'فروش', debit: '0', credit: '500000' },
    ];
    const good = assertJournalBalanced(lines);
    assert.equal(good.ok, true);

    const rev = buildReversingJournalLines(lines, 'JV-1405-0010');
    assert.equal(rev[0].debit, '0');
    assert.equal(rev[0].credit, '500000');
    assert.equal(rev[1].debit, '500000');
    assert.equal(rev[1].credit, '0');
    assert.equal(assertJournalBalanced(rev).ok, true);
  });

  it('blocks physical delete, direct edit, and renumbering of posted documents', () => {
    assert.equal(
      validateDocumentMutation({ currentStatus: 'posted', operation: 'physical_delete', hasPrivilege: true }).ok,
      false
    );
    assert.equal(
      validateDocumentMutation({ currentStatus: 'posted', operation: 'edit', hasPrivilege: true }).ok,
      false
    );
    assert.equal(
      validateDocumentMutation({ currentStatus: 'posted', operation: 'change_number', hasPrivilege: true }).ok,
      false
    );
    // Reversing requires privilege and clear reason
    assert.equal(
      validateDocumentMutation({ currentStatus: 'posted', operation: 'reverse', hasPrivilege: true, reason: 'کم' }).ok,
      false
    );
    assert.equal(
      validateDocumentMutation({
        currentStatus: 'posted',
        operation: 'reverse',
        hasPrivilege: true,
        reason: 'ثبت اشتباه مبلغ فاکتور توسط کاربر',
      }).ok,
      true
    );
    assert.equal(
      validateDocumentMutation({ currentStatus: 'reversed', operation: 'reverse', hasPrivilege: true, reason: 'تکرار معکوس' }).ok,
      false
    );
  });

  it('enforces closed fiscal period locks (Rule 10)', () => {
    assert.equal(validateFiscalPeriodPosting({ periodStatus: 'open', hasAuthorizedOverride: false }).ok, true);
    assert.equal(validateFiscalPeriodPosting({ periodStatus: 'soft_closed', hasAuthorizedOverride: false }).ok, false);
    assert.equal(
      validateFiscalPeriodPosting({
        periodStatus: 'soft_closed',
        hasAuthorizedOverride: true,
        overrideAuditId: 'aud-77',
      }).ok,
      true
    );
    assert.equal(
      validateFiscalPeriodPosting({
        periodStatus: 'closed',
        hasAuthorizedOverride: true,
        overrideAuditId: 'aud-77',
      }).ok,
      false
    );
  });

  it('enforces multi-company and branch tenant isolation (Rule 9)', () => {
    const ctx = {
      userId: 'u-1',
      isSuperAdmin: false,
      allowedCompanyIds: ['co-a'],
      allowedBranchesByCompany: { 'co-a': ['br-1'] },
    };
    assert.equal(authorizeCompanyBranchScope(ctx, 'co-a', 'br-1').ok, true);
    const crossBranch = authorizeCompanyBranchScope(ctx, 'co-a', 'br-2');
    assert.equal(crossBranch.ok, false);
    if (!crossBranch.ok) assert.equal(crossBranch.code, 'CROSS_BRANCH_DENIED');
    const crossCo = authorizeCompanyBranchScope(ctx, 'co-b', 'br-1');
    assert.equal(crossCo.ok, false);
    if (!crossCo.ok) assert.equal(crossCo.code, 'CROSS_COMPANY_DENIED');
  });

  it('resolves effective-dated tax rules without altering prior periods (Rule 17)', () => {
    const rules = [
      { id: 'r1', effectiveFrom: '2024-01-01', effectiveTo: '2025-12-31', vatPercent: '9', verifiedByAdmin: true },
      { id: 'r2', effectiveFrom: '2026-01-01', vatPercent: '10', verifiedByAdmin: true },
    ];
    assert.equal(resolveEffectiveTaxRule(rules, '2025-06-15')?.vatPercent, '9');
    assert.equal(resolveEffectiveTaxRule(rules, '2026-03-01')?.vatPercent, '10');
  });

  it('validates idempotency keys strictly (Rule 18)', () => {
    assert.equal(isValidIdempotencyKey('op-550e8400-e29b-41d4-a716-446655440000'), true);
    assert.equal(isValidIdempotencyKey('short'), false);
    assert.equal(isValidIdempotencyKey('bad key with spaces; DROP TABLE'), false);
  });
});
