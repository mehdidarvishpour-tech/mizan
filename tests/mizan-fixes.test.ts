import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  allocateNextDocumentNumber,
  computeInitialCounter,
  ensureDocumentCounters,
  extractTrailingDocumentSequence,
  findDuplicateDocumentNumbers,
  isMovementLinkedToDocument,
  toLatinDigits,
} from '../src/utils/documentCounters';
import { getNextTransferNumber } from '../src/utils/warehouse';
import { loadRawStoreStateSafely } from '../src/utils/storageGuard';
import { computeInvoiceDeleteStockPlan } from '../src/utils/invoiceInventory';
import type { Invoice, Product, StoreSettings } from '../src/types/store';

function makeSettings(overrides?: Partial<StoreSettings>): StoreSettings {
  return {
    storeName: 'میزان',
    salesStartNumber: 2001,
    purchaseStartNumber: 1001,
    allowNegativeStock: false,
    ...overrides,
  } as StoreSettings;
}

function makeProduct(overrides: Partial<Product> & { id: string; name: string; stock: number }): Product {
  return {
    sku: `SKU-${overrides.id}`,
    category: 'عمومی',
    unit: 'عدد',
    purchasePrice: 10000,
    salePrice: 15000,
    minStock: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeInvoice(overrides: Partial<Invoice> & { id: string; invoiceNumber: string; type: 'sale' | 'purchase' }): Invoice {
  return {
    date: '۱۴۰۵/۰۱/۱۰',
    contactId: 'c-1',
    contactName: 'مشتری آزمایشی',
    items: [],
    subtotal: 0,
    discount: 0,
    taxPercent: 0,
    taxAmount: 0,
    totalAmount: 0,
    paidAmount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('۱. شماره اسناد ماندگار و پیوند بر اساس شناسه', () => {
  it('ارقام فارسی، عربی و لاتین را تبدیل می‌کند و شماره دنباله‌ای انتهایی را می‌خواند', () => {
    assert.equal(toLatinDigits('ف-۱۴۰۵-۲۰۰۴'), 'ف-1405-2004');
    assert.equal(toLatinDigits('ر-١٠٠٣'), 'ر-1003');
    assert.equal(extractTrailingDocumentSequence('ف-۱۴۰۵-۲۰۰۴'), 2004);
    assert.equal(extractTrailingDocumentSequence('ر-١٠٠٩'), 1009);
    assert.equal(extractTrailingDocumentSequence('انت-1055'), 1055);
    assert.equal(extractTrailingDocumentSequence('بدون-شماره'), null);
  });

  it('مقدار اولیه شمارنده را برابر بیشینه موجود + ۱ و حداقل پیش‌فرض می‌گذارد', () => {
    assert.equal(computeInitialCounter([], 2001), 2001);
    assert.equal(computeInitialCounter(['ف-۲۰۰۱', 'ف-۲۰۰۹'], 2001), 2010);
    assert.equal(computeInitialCounter(['ف-۱۴۰۵-۲۰۵۰', 'ف-١۴٠٥-٢٠٤٠'], 2001), 2051);
  });

  it('شمارنده پس از حذف سند عقب نمی‌رود و برای هر نوع سند مستقل است', () => {
    const settings = makeSettings({ salesStartNumber: 2001, purchaseStartNumber: 1001 });
    const initialState = {
      settings,
      invoices: [
        makeInvoice({ id: 's1', invoiceNumber: 'ف-۲۰۰۱', type: 'sale' }),
        makeInvoice({ id: 's2', invoiceNumber: 'ف-۲۰۰۵', type: 'sale' }),
        makeInvoice({ id: 'p1', invoiceNumber: 'خ-۱۰۰۷', type: 'purchase' }),
      ],
      inventoryVouchers: [
        { voucherNumber: 'ر-۱۰۰۳' } as never,
        { voucherNumber: 'ح-۱۰۱۱' } as never,
      ],
      warehouseTransfers: [{ transferNumber: 'انت-۱۰۰۴' } as never],
    };

    const counters = ensureDocumentCounters(initialState);
    assert.deepEqual(counters, {
      sale_invoice: 2006,
      purchase_invoice: 1008,
      inventory_voucher_in: 1004,
      inventory_voucher_out: 1012,
      warehouse_transfer: 1005,
    });

    const firstSale = allocateNextDocumentNumber({ ...initialState, documentCounters: counters }, 'sale_invoice', 'ف');
    assert.equal(firstSale.number, 'ف-۲۰۰۶');
    assert.equal(firstSale.nextCounters.sale_invoice, 2007);

    // شبیه‌سازی حذف فاکتورهای قبلی (ف-۲۰۰۵ و ف-۲۰۰۶) با حفظ شمارنده ماندگار
    const afterDelete = {
      settings,
      invoices: [makeInvoice({ id: 's1', invoiceNumber: 'ف-۲۰۰۱', type: 'sale' })],
      inventoryVouchers: [],
      warehouseTransfers: [],
      documentCounters: firstSale.nextCounters,
    };
    const nextSale = allocateNextDocumentNumber(afterDelete, 'sale_invoice', 'ف');
    assert.equal(nextSale.number, 'ف-۲۰۰۷');
    assert.equal(nextSale.nextCounters.sale_invoice, 2008);

    // انتقال انبار هم از بیشینه ارقام فارسی + ۱ و شمارنده ماندگار پیروی می‌کند
    assert.equal(getNextTransferNumber(['ح-۱۰۰۲', 'ح-١٠٠٩'], 1005), 'ح-۱۰۱۰');
    assert.equal(getNextTransferNumber(['ح-۱۰۰۲'], 1015), 'ح-۱۰۱۵');
  });

  it('گردش موجودی را ابتدا با sourceDocumentId پیدا می‌کند و در شماره تکراری حدس نمی‌زند', () => {
    const movA = { sourceDocumentId: 'inv-a', referenceNumber: 'ف-۲۰۰۱' };
    const movB = { sourceDocumentId: 'inv-b', referenceNumber: 'ف-۲۰۰۱' };
    const legacyMov = { referenceNumber: 'ف-۲۰۰۱' };

    assert.equal(isMovementLinkedToDocument(movA, 'inv-a', 'ف-۲۰۰۱', true), true);
    assert.equal(isMovementLinkedToDocument(movB, 'inv-a', 'ف-۲۰۰۱', true), false);
    // رکورد قدیمی بدون sourceDocumentId: فقط وقتی شماره تکراری نباشد تطبیق می‌خورد
    assert.equal(isMovementLinkedToDocument(legacyMov, 'inv-a', 'ف-۲۰۰۱', false), true);
    assert.equal(isMovementLinkedToDocument(legacyMov, 'inv-a', 'ف-۲۰۰۱', true), false);
  });

  it('شماره‌های تکراری موجود را فقط گزارش می‌کند و داده‌ها را تغییر نمی‌دهد', () => {
    const invoices = [
      makeInvoice({ id: '1', invoiceNumber: 'ف-۲۰۰۱', type: 'sale' }),
      makeInvoice({ id: '2', invoiceNumber: 'ف-2001', type: 'sale' }),
      makeInvoice({ id: '3', invoiceNumber: 'ف-۲۰۰۲', type: 'sale' }),
    ];
    const inventoryVouchers = [
      { voucherNumber: 'ح-۱۰۰۱' } as never,
      { voucherNumber: 'ح-١٠٠١' } as never,
    ];
    const warehouseTransfers = [
      { transferNumber: 'انت-۱۰۰۵' } as never,
      { transferNumber: 'انت-۱۰۰۶' } as never,
    ];
    const snapshot = JSON.stringify({ invoices, inventoryVouchers, warehouseTransfers });

    const report = findDuplicateDocumentNumbers({
      invoices,
      inventoryVouchers,
      warehouseTransfers,
    });

    assert.deepEqual(report.invoiceNumbers, ['ف-2001']);
    assert.deepEqual(report.inventoryVoucherNumbers, ['ح-1001']);
    assert.deepEqual(report.warehouseTransferNumbers, []);
    assert.equal(report.totalDuplicates, 2);
    assert.equal(JSON.stringify({ invoices, inventoryVouchers, warehouseTransfers }), snapshot);
  });
});

describe('۲. حفاظت از داده ذخیره‌شده و تشخیص خرابی', () => {
  function makeStorage(initial: Record<string, string>) {
    const data = new Map(Object.entries(initial));
    let setCalls = 0;
    return {
      getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
      setItem: (key: string, value: string) => {
        setCalls += 1;
        data.set(key, value);
      },
      getSetCalls: () => setCalls,
    };
  }

  it('وقتی کلیدی وجود ندارد وضعیت empty برمی‌گرداند', () => {
    const storage = makeStorage({});
    const res = loadRawStoreStateSafely(storage, 'mizan_store_accounting_v1');
    assert.equal(res.status, 'empty');
    assert.equal(storage.getSetCalls(), 0);
  });

  it('داده معتبر را بدون نوشتن در حافظه با وضعیت ok بارگذاری می‌کند', () => {
    const validJson = JSON.stringify({
      contacts: [],
      products: [],
      invoices: [],
      transactions: [],
      settings: { storeName: 'میزان' },
    });
    const storage = makeStorage({ mizan_store_accounting_v1: validJson });
    const res = loadRawStoreStateSafely(storage, 'mizan_store_accounting_v1');
    assert.equal(res.status, 'ok');
    assert.equal(res.raw, validJson);
    assert.equal(storage.getSetCalls(), 0);
  });

  it('JSON خراب، رشته خالی، ساختار غیراشیء، بخش‌های گم‌شده و خطای حافظه را corrupted گزارش می‌کند', () => {
    const cases = [
      { label: 'whitespace', value: '   ' },
      { label: 'broken json', value: '{"contacts":[{' },
      { label: 'array root', value: '[]' },
      { label: 'string root', value: '"hello"' },
      { label: 'missing required arrays', value: JSON.stringify({ contacts: [], products: [] }) },
      { label: 'bad settings', value: JSON.stringify({ contacts: [], products: [], invoices: [], transactions: [], settings: [] }) },
    ];

    for (const c of cases) {
      const storage = makeStorage({ mizan_store_accounting_v1: c.value });
      const res = loadRawStoreStateSafely(storage, 'mizan_store_accounting_v1');
      assert.equal(res.status, 'corrupted', `case ${c.label} should be corrupted`);
      assert.equal(res.raw, c.value, `case ${c.label} must preserve exact raw content`);
      assert.equal(storage.getSetCalls(), 0, `case ${c.label} must never write to storage`);
    }

    const throwingStorage = {
      getItem: () => {
        throw new Error('QuotaExceeded / SecurityError');
      },
    };
    const errRes = loadRawStoreStateSafely(throwingStorage, 'mizan_store_accounting_v1');
    assert.equal(errRes.status, 'corrupted');
    assert.match(errRes.reason, /QuotaExceeded/);
  });
});

describe('۴. کنترل دقیق موجودی در حذف فاکتور', () => {
  const products = [
    makeProduct({ id: 'p1', name: 'کالای الف', stock: 3 }),
    makeProduct({ id: 'p2', name: 'کالای ب', stock: 10 }),
  ];

  it('وقتی allowNegativeStock خاموش است و حذف خرید موجودی را منفی می‌کند، حذف با پیام روشن رد می‌شود', () => {
    const purchaseInvoice = makeInvoice({
      id: 'pur-1',
      invoiceNumber: 'خ-۱۰۰۱',
      type: 'purchase',
      items: [
        {
          productId: 'p1',
          productName: 'کالای الف',
          sku: 'SKU-p1',
          unit: 'عدد',
          quantity: 5,
          unitPrice: 10000,
          unitCost: 10000,
          lineDiscount: 0,
          lineTotal: 50000,
        },
      ],
    });

    const plan = computeInvoiceDeleteStockPlan({
      invoice: purchaseInvoice,
      products,
      allowNegativeStock: false,
    });

    assert.equal(plan.ok, false);
    assert.equal(plan.deficits.length, 1);
    assert.equal(plan.deficits[0].resultingStock, -2);
    assert.equal(plan.deficits[0].shortage, 2);
    assert.match(plan.error, /خ-۱۰۰۱/);
    assert.match(plan.error, /کالای الف/);
    assert.match(plan.error, /-2/);
  });

  it('وقتی allowNegativeStock روشن است کسری با Math.max(0, ...) پنهان نمی‌شود', () => {
    const purchaseInvoice = makeInvoice({
      id: 'pur-2',
      invoiceNumber: 'خ-۱۰۰۲',
      type: 'purchase',
      items: [
        {
          productId: 'p1',
          productName: 'کالای الف',
          sku: 'SKU-p1',
          unit: 'عدد',
          quantity: 6,
          unitPrice: 10000,
          unitCost: 10000,
          lineDiscount: 0,
          lineTotal: 60000,
        },
      ],
    });

    const plan = computeInvoiceDeleteStockPlan({
      invoice: purchaseInvoice,
      products,
      allowNegativeStock: true,
    });

    assert.equal(plan.ok, true);
    assert.equal(plan.nextStockByProduct.get('p1'), -3);
    assert.equal(plan.deficits[0].resultingStock, -3);
  });

  it('حذف فاکتور فروش چندردیفه جمع مقادیر را به موجودی برمی‌گرداند', () => {
    const saleInvoice = makeInvoice({
      id: 'sal-1',
      invoiceNumber: 'ف-۲۰۰۱',
      type: 'sale',
      items: [
        {
          productId: 'p1',
          productName: 'کالای الف',
          sku: 'SKU-p1',
          unit: 'عدد',
          quantity: 2,
          unitPrice: 15000,
          unitCost: 10000,
          lineDiscount: 0,
          lineTotal: 30000,
        },
        {
          productId: 'p1',
          productName: 'کالای الف',
          sku: 'SKU-p1',
          unit: 'عدد',
          quantity: 4,
          unitPrice: 15000,
          unitCost: 10000,
          lineDiscount: 0,
          lineTotal: 60000,
        },
      ],
    });

    const plan = computeInvoiceDeleteStockPlan({
      invoice: saleInvoice,
      products,
      allowNegativeStock: false,
    });

    assert.equal(plan.ok, true);
    assert.equal(plan.nextStockByProduct.get('p1'), 9);
    assert.equal(plan.deficits.length, 0);
  });
});
