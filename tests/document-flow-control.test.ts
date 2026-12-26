import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDocumentChains,
  filterDocumentChains,
  runDocumentDiscrepancyAudit,
} from '../src/utils/documentFlowAudit.ts';
import type { StoreState } from '../src/types/store.ts';

function createBaseFixture(): Pick<
  StoreState,
  | 'invoices'
  | 'inventoryVouchers'
  | 'stockMovements'
  | 'journalVouchers'
  | 'transactions'
  | 'products'
  | 'warehouseTransfers'
  | 'invoiceAuditLogs'
  | 'networkEvents'
> {
  return {
    products: [
      {
        id: 'p-1',
        sku: 'SKU-1',
        name: 'کالای سالم',
        category: 'عمومی',
        unit: 'عدد',
        purchasePrice: 1000,
        salePrice: 2000,
        stock: 8,
        minStock: 1,
        createdAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'p-drift',
        sku: 'SKU-DRIFT',
        name: 'کالای دارای اختلاف موجودی',
        category: 'عمومی',
        unit: 'عدد',
        purchasePrice: 500,
        salePrice: 900,
        stock: 15, // mismatch vs movement sum (10)
        minStock: 1,
        createdAt: '2026-12-01T08:00:00Z',
      },
    ],
    invoices: [
      {
        id: 'inv-ok',
        invoiceNumber: 'ف-2001',
        type: 'sale',
        date: '2026-12-20',
        contactId: 'c-1',
        contactName: 'مشتری اول',
        items: [],
        subtotal: 4000,
        discount: 0,
        taxPercent: 0,
        taxAmount: 0,
        totalAmount: 4000,
        paidAmount: 4000,
        journalVoucherId: 'jv-ok',
        journalVoucherNumber: 'س-1001',
        cashierName: 'علی رضایی',
        createdAt: '2026-12-20T10:00:00Z',
        auditHistory: [
          {
            id: 'log-1',
            invoiceId: 'inv-ok',
            invoiceNumber: 'ف-2001',
            invoiceType: 'sale',
            action: 'created',
            changedAt: '2026-12-20T10:00:00Z',
            changedBy: 'علی رضایی',
            clientId: 'pos-client-1',
            stationName: 'صندوق شماره ۱',
            summary: 'ثبت اولیه فاکتور',
            diffs: [],
          },
        ],
      },
      {
        id: 'inv-missing',
        invoiceNumber: 'ف-2002',
        type: 'sale',
        date: '2026-12-21',
        contactId: 'c-2',
        contactName: 'مشتری دوم',
        items: [],
        subtotal: 9000,
        discount: 0,
        taxPercent: 0,
        taxAmount: 0,
        totalAmount: 9000,
        paidAmount: 0,
        cashierName: 'مریم کریمی',
        createdAt: '2026-12-21T11:00:00Z',
      },
      {
        id: 'inv-mismatch',
        invoiceNumber: 'ف-2003',
        type: 'sale',
        date: '2026-12-22',
        contactId: 'c-1',
        contactName: 'مشتری اول',
        items: [],
        subtotal: 5000,
        discount: 0,
        taxPercent: 0,
        taxAmount: 0,
        totalAmount: 5000,
        paidAmount: 0,
        journalVoucherId: 'jv-mismatch',
        createdAt: '2026-12-22T12:00:00Z',
      },
      // Duplicate invoice number pair
      {
        id: 'inv-dup-a',
        invoiceNumber: 'ف-3000',
        type: 'sale',
        date: '2026-12-23',
        contactId: 'c-1',
        contactName: 'مشتری تکراری الف',
        items: [],
        subtotal: 1000,
        discount: 0,
        taxPercent: 0,
        taxAmount: 0,
        totalAmount: 1000,
        paidAmount: 0,
        journalVoucherId: 'jv-ok',
        createdAt: '2026-12-23T09:00:00Z',
      },
      {
        id: 'inv-dup-b',
        invoiceNumber: 'ف-۳۰۰۰', // Persian digits equal to 3000
        type: 'sale',
        date: '2026-12-23',
        contactId: 'c-2',
        contactName: 'مشتری تکراری ب',
        items: [],
        subtotal: 1000,
        discount: 0,
        taxPercent: 0,
        taxAmount: 0,
        totalAmount: 1000,
        paidAmount: 0,
        journalVoucherId: 'jv-ok',
        createdAt: '2026-12-23T09:30:00Z',
      },
    ],
    inventoryVouchers: [
      {
        id: 'iv-ok',
        voucherNumber: 'ح-1001',
        kind: 'issue',
        date: '2026-12-20',
        warehouseId: 'wh-1',
        warehouseName: 'انبار مرکزی',
        items: [],
        totalValue: 2000,
        valuationMethod: 'weighted_avg',
        reference: 'ف-2001',
        createdAt: '2026-12-20T10:00:00Z',
      },
    ],
    stockMovements: [
      {
        id: 'sm-open-1',
        date: '2026-12-01',
        productId: 'p-1',
        productName: 'کالای سالم',
        type: 'opening',
        quantityDelta: 10,
        unitPrice: 1000,
        note: 'اول دوره',
        createdAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'sm-sale-1',
        date: '2026-12-20',
        productId: 'p-1',
        productName: 'کالای سالم',
        type: 'sale',
        quantityDelta: -2,
        unitPrice: 2000,
        referenceNumber: 'ف-2001',
        sourceDocumentId: 'inv-ok',
        sourceDocumentType: 'invoice',
        note: 'فروش',
        createdAt: '2026-12-20T10:00:00Z',
      },
      {
        id: 'sm-drift',
        date: '2026-12-01',
        productId: 'p-drift',
        productName: 'کالای دارای اختلاف موجودی',
        type: 'opening',
        quantityDelta: 10,
        unitPrice: 500,
        note: 'اول دوره',
        createdAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'sm-mismatch-inv',
        date: '2026-12-22',
        productId: 'p-1',
        productName: 'کالای سالم',
        type: 'sale',
        quantityDelta: 0,
        unitPrice: 2000,
        sourceDocumentId: 'inv-mismatch',
        sourceDocumentType: 'invoice',
        note: 'حواله متصل',
        createdAt: '2026-12-22T12:00:00Z',
      },
    ],
    journalVouchers: [
      {
        id: 'jv-ok',
        voucherNumber: 'س-1001',
        date: '2026-12-20',
        source: 'sale_invoice',
        linkedInvoiceId: 'inv-ok',
        description: 'سند فروش ف-2001',
        lines: [
          { id: 'l1', accountCode: '1103', accountName: 'دریافتنی', description: '', debit: 4000, credit: 0 },
          { id: 'l2', accountCode: '4101', accountName: 'فروش', description: '', debit: 0, credit: 4000 },
        ],
        totalDebit: 4000,
        totalCredit: 4000,
        isBalanced: true,
        createdAt: '2026-12-20T10:00:00Z',
      },
      {
        id: 'jv-mismatch',
        voucherNumber: 'س-1002',
        date: '2026-12-22',
        source: 'sale_invoice',
        linkedInvoiceId: 'inv-mismatch',
        description: 'سند دارای اختلاف مبلغ',
        lines: [
          { id: 'l3', accountCode: '1103', accountName: 'دریافتنی', description: '', debit: 4200, credit: 0 },
          { id: 'l4', accountCode: '4101', accountName: 'فروش', description: '', debit: 0, credit: 4200 },
        ],
        totalDebit: 4200,
        totalCredit: 4200,
        isBalanced: true,
        createdAt: '2026-12-22T12:00:00Z',
      },
      {
        id: 'jv-unbal',
        voucherNumber: 'س-1003',
        date: '2026-12-22',
        source: 'manual',
        description: 'سند نامتوازن',
        lines: [
          { id: 'l5', accountCode: '1101', accountName: 'صندوق', description: '', debit: 3000, credit: 0 },
          { id: 'l6', accountCode: '4101', accountName: 'فروش', description: '', debit: 0, credit: 2500 },
        ],
        totalDebit: 3000,
        totalCredit: 2500,
        isBalanced: false,
        createdAt: '2026-12-22T13:00:00Z',
      },
    ],
    transactions: [
      {
        id: 'tx-ok',
        voucherNumber: 'در-1001',
        type: 'receipt',
        date: '2026-12-20',
        contactId: 'c-1',
        contactName: 'مشتری اول',
        amount: 4000,
        method: 'pos',
        fund: 'bank_account',
        linkedInvoiceId: 'inv-ok',
        description: 'دریافت ف-2001',
        createdAt: '2026-12-20T10:05:00Z',
      },
    ],
    warehouseTransfers: [],
    invoiceAuditLogs: [
      {
        id: 'del-log-1',
        invoiceId: 'inv-deleted-99',
        invoiceNumber: 'ف-1999',
        invoiceType: 'sale',
        action: 'deleted',
        changedAt: '2026-12-19T15:00:00Z',
        changedBy: 'مدیر فروشگاه',
        summary: 'ابطال فاکتور اشتباهی',
        diffs: [{ field: 'status', label: 'وضعیت', before: 'ثبت‌شده', after: 'ابطال‌شده' }],
      },
    ],
    networkEvents: [
      {
        id: 'ne-1',
        clientId: 'client-admin-pc',
        stationName: 'رایانه مدیریت',
        userFullName: 'مدیر فروشگاه',
        kind: 'connected',
        severity: 'ok',
        title: 'اتصال کلاینت',
        timestamp: '2026-12-19T15:01:00Z',
      },
    ],
  };
}

describe('کنترل روند اسناد و مغایرت‌یابی', () => {
  it('زنجیره ۴ مرحله‌ای اسناد و فاکتور ابطال‌شده و اطلاعات کلاینت را درست می‌سازد', () => {
    const fixture = createBaseFixture();
    const { chains } = buildDocumentChains(fixture);

    const okChain = chains.find((c) => c.invoiceId === 'inv-ok');
    assert.ok(okChain);
    assert.equal(okChain.status, 'complete');
    assert.equal(okChain.inventoryVouchers.length, 1);
    assert.equal(okChain.stockMovements.length, 1);
    assert.equal(okChain.journalVouchers.length, 1);
    assert.equal(okChain.transactions.length, 1);
    assert.equal(okChain.history[0].stationName, 'صندوق شماره ۱');
    assert.equal(okChain.history[0].clientId, 'pos-client-1');

    const cancelled = chains.find((c) => c.invoiceId === 'inv-deleted-99');
    assert.ok(cancelled);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.isCancelled, true);
    assert.equal(cancelled.history[0].actor, 'مدیر فروشگاه');
    assert.equal(cancelled.history[0].stationName, 'رایانه مدیریت');
  });

  it('جستجو با شماره فاکتور (ارقام فارسی)، حواله، سند حسابداری، تاریخ، کاربر و وضعیت کار می‌کند', () => {
    const { chains } = buildDocumentChains(createBaseFixture());

    assert.equal(filterDocumentChains(chains, { invoiceNumber: '۲۰۰۱' }).length, 1);
    assert.equal(filterDocumentChains(chains, { voucherNumber: 'ح-۱۰۰۱' }).length, 1);
    assert.equal(filterDocumentChains(chains, { journalNumber: 'س-۱۰۰۲' }).length, 1);
    assert.equal(filterDocumentChains(chains, { userQuery: 'صندوق شماره ۱' }).length, 1);
    assert.equal(
      filterDocumentChains(chains, { dateFrom: '2026-12-21', dateTo: '2026-12-22' }).length,
      2
    );
    assert.equal(filterDocumentChains(chains, { status: 'cancelled' }).length, 1);
  });

  it('هر ۵ نوع مغایرت را با علت و راه‌حل و بدون هیچ تغییر خودکاری شناسایی می‌کند', () => {
    const fixture = createBaseFixture();
    const stockBefore = fixture.products.find((p) => p.id === 'p-drift')!.stock;
    const jvDebitBefore = fixture.journalVouchers.find((j) => j.id === 'jv-unbal')!.totalDebit;

    const report = runDocumentDiscrepancyAudit(fixture);
    assert.equal(report.autoFixedCount, 0);

    assert.ok(report.countsByKind.missing_inventory_voucher >= 1);
    assert.ok(report.countsByKind.missing_journal_voucher >= 1);
    assert.ok(report.countsByKind.unbalanced_journal >= 1);
    assert.ok(report.countsByKind.invoice_journal_mismatch >= 1);
    assert.ok(report.countsByKind.stock_movement_mismatch >= 1);
    assert.ok(report.countsByKind.duplicate_number >= 1);

    for (const d of report.discrepancies) {
      assert.ok(d.cause.length > 0);
      assert.ok(d.solution.length > 0);
      assert.equal(d.requiresAdminApproval, true);
    }

    // Read-only guarantee: nothing was mutated automatically
    assert.equal(fixture.products.find((p) => p.id === 'p-drift')!.stock, stockBefore);
    assert.equal(fixture.journalVouchers.find((j) => j.id === 'jv-unbal')!.totalDebit, jvDebitBefore);
  });
});
