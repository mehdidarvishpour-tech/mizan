import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ExactFinancialReportsService,
  type ReportAccountCategory,
} from '../server/exactFinancialReportsService.ts';
import { SQL_MIGRATIONS } from '../server/sqlMigrations.ts';
import { SQL_COLLECTION_TABLES } from '../shared/sqlSchema.ts';
import { getCheckStatusLabel } from '../src/utils/checkLabels.ts';
import { getReportableStoreState, subtractExactMoney, sumExactMoney } from '../src/utils/reportDataFilter.ts';
import { buildVatSummaryExact } from '../src/utils/taxBooksEngine.ts';
import type { StoreState } from '../src/types/store.ts';

describe('گزارش‌گیری و رفع مشکلات معماری (Migration v7 + Balance Sheet + Filters)', () => {
  it('Migration v7 تمام ۴ جدول جدید را ایجاد می‌کند و در SQL_COLLECTION_TABLES ثبت شده‌اند', () => {
    const v7 = SQL_MIGRATIONS.find((m) => m.version === 7);
    assert.ok(v7, 'Migration v7 must exist');
    const sqlText = v7.statements.join('\n');
    assert.match(sqlText, /CREATE TABLE dbo\.pending_deletions/i);
    assert.match(sqlText, /CREATE TABLE dbo\.user_activity_logs/i);
    assert.match(sqlText, /CREATE TABLE dbo\.invoice_returns/i);
    assert.match(sqlText, /CREATE TABLE dbo\.report_templates/i);

    const keys = new Set(SQL_COLLECTION_TABLES.map((t) => t.collectionKey));
    assert.ok(keys.has('pendingDeletions'));
    assert.ok(keys.has('userActivityLogs'));
    assert.ok(keys.has('invoiceReturns'));
    assert.ok(keys.has('reportTemplates'));
  });

  it('ExactFinancialReportsService ترازنامه متوازن و طبقه‌بندی بر اساس کدینگ را محاسبه می‌کند', async () => {
    const coa = new Map<string, ReportAccountCategory>([
      ['9001', 'asset'],
      ['8001', 'equity'],
      ['7001', 'revenue'],
      ['7002', 'expense'],
    ]);
    const svc = new ExactFinancialReportsService({
      async loadJournalLines() {
        return [
          { voucherId: 'v1', voucherDate: '2026-04-01', documentStatus: 'posted', accountCode: '9001', accountName: 'صندوق سفارشی', debit: '1000000', credit: '0' },
          { voucherId: 'v1', voucherDate: '2026-04-01', documentStatus: 'posted', accountCode: '8001', accountName: 'سرمایه سفارشی', debit: '0', credit: '700000' },
          { voucherId: 'v1', voucherDate: '2026-04-01', documentStatus: 'posted', accountCode: '7001', accountName: 'درآمد فروش سفارشی', debit: '0', credit: '500000' },
          { voucherId: 'v1', voucherDate: '2026-04-01', documentStatus: 'posted', accountCode: '7002', accountName: 'هزینه سفارشی', debit: '200000', credit: '0' },
          // Draft voucher must be excluded
          { voucherId: 'v2', voucherDate: '2026-04-02', documentStatus: 'draft', accountCode: '9001', accountName: 'صندوق سفارشی', debit: '999999', credit: '0' },
        ];
      },
      async loadInvoices() {
        return [];
      },
      async loadAccountCategories() {
        return coa;
      },
    });

    const report = await svc.buildExactFinancialSummary();
    assert.equal(report.classificationSource, 'chart_of_accounts');
    assert.equal(report.excludedDraftJournalCount, 1);
    assert.equal(report.trialBalance.isBalanced, true);
    assert.equal(report.profitAndLoss.totalRevenue, '500000');
    assert.equal(report.profitAndLoss.totalExpense, '200000');
    assert.equal(report.profitAndLoss.netProfit, '300000');
    assert.equal(report.balanceSheet.totalAssets, '1000000');
    assert.equal(report.balanceSheet.totalEquity, '700000');
    assert.equal(report.balanceSheet.currentPeriodNetProfit, '300000');
    assert.equal(report.balanceSheet.totalLiabilitiesAndEquity, '1000000');
    assert.equal(report.balanceSheet.isBalanced, true);
  });

  it('getReportableStoreState رکوردهای مرحله اول حذف و اسناد مخفی را از تمام گزارش‌ها حذف می‌کند', () => {
    const fakeState = {
      invoices: [
        { id: 'inv-1', type: 'sale', totalAmount: 100 },
        { id: 'inv-2', type: 'sale', totalAmount: 500 },
      ],
      products: [{ id: 'p-1' }, { id: 'p-2' }],
      contacts: [{ id: 'c-1' }],
      checks: [{ id: 'ch-1' }],
      transactions: [{ id: 'tx-1' }],
      journalVouchers: [
        { id: 'jv-1', isHidden: false },
        { id: 'jv-2', isHidden: true },
        { id: 'jv-3', isHidden: false },
      ],
      invoiceReturns: [
        { id: 'ret-1', sourceInvoiceId: 'inv-2' },
        { id: 'ret-2', sourceInvoiceId: 'inv-1' },
      ],
      pendingDeletions: [
        { id: 'pd1', entityType: 'invoice', entityId: 'inv-2', status: 'pending_approval' },
        { id: 'pd2', entityType: 'product', entityId: 'p-2', status: 'pending_approval' },
        { id: 'pd3', entityType: 'journal_voucher', entityId: 'jv-3', status: 'pending_approval' },
        { id: 'pd4', entityType: 'contact', entityId: 'c-1', status: 'rejected' },
      ],
    } as unknown as StoreState;

    const { state: clean, stats } = getReportableStoreState(fakeState);
    assert.equal(clean.invoices.length, 1);
    assert.equal(clean.invoices[0].id, 'inv-1');
    assert.equal(clean.products.length, 1);
    assert.equal(clean.contacts.length, 1); // rejected deletion stays visible
    assert.equal(clean.journalVouchers.length, 1);
    assert.equal(clean.invoiceReturns?.length, 1);
    assert.equal(stats.hiddenInvoices, 1);
    assert.equal(stats.hiddenProducts, 1);
    assert.equal(stats.hiddenVouchers, 2);
  });

  it('توابع دقیق مالی Decimal، برچسب چک مستقل و موتور VAT بدون خطای ممیز شناور کار می‌کنند', () => {
    assert.equal(sumExactMoney([0.1, 0.2]), 0.3);
    assert.equal(subtractExactMoney(1000.3, 0.1), 1000.2);
    assert.equal(getCheckStatusLabel('received', 'in_hand'), 'نزد صندوق');
    assert.equal(getCheckStatusLabel('paid', 'cleared'), 'پاس‌شده');

    const vat = buildVatSummaryExact([
      { type: 'sale', subtotal: 1000000, discount: 100000, taxAmount: 90000 } as never,
      { type: 'purchase', subtotal: 500000, discount: 0, taxAmount: 50000 } as never,
    ]);
    assert.equal(vat.taxableSales, '900000');
    assert.equal(vat.salesVat, '90000');
    assert.equal(vat.purchaseVat, '50000');
    assert.equal(vat.netVatPayable, '40000');
  });
});
