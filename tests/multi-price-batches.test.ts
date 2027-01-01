import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { InvoiceItem, Product } from '../src/types/store.ts';
import {
  applyInvoiceItemsToPriceBatches,
  buildFifoBatchSplitPlan,
  buildSampleMultiPriceProduct,
  getMultiPriceSummary,
  hasMultipleActivePrices,
  reverseInvoiceItemsFromPriceBatches,
  validateMultiPriceSaleLine,
} from '../src/utils/multiPriceBatches.ts';

function makeBaseProduct(): Product {
  return {
    id: 'p-oil',
    sku: 'OIL-1',
    name: 'روغن آفتابگردان ۱.۸ لیتری',
    category: 'مواد غذایی',
    unit: 'عدد',
    purchasePrice: 135_000,
    salePrice: 160_000,
    consumerPrice: 175_000,
    stock: 10,
    minStock: 2,
    createdAt: '2026-11-01T08:00:00Z',
  };
}

function makeItem(overrides: Partial<InvoiceItem>): InvoiceItem {
  return {
    productId: 'p-oil',
    productName: 'روغن آفتابگردان ۱.۸ لیتری',
    sku: 'OIL-1',
    unit: 'عدد',
    quantity: 1,
    unitPrice: 160_000,
    unitCost: 135_000,
    lineDiscount: 0,
    lineTotal: 160_000,
    ...overrides,
  };
}

describe('Multi-Price Product Batch Tracking (کالای چندقیمتی)', () => {
  it('sample multi-price scenario product has consistent old & new consumer/sale prices', () => {
    const sample = buildSampleMultiPriceProduct('2027-01-01');
    assert.equal(hasMultipleActivePrices(sample), true);
    const summary = getMultiPriceSummary(sample);
    assert.equal(summary.isMultiPrice, true);
    assert.equal(summary.distinctPriceTierCount, 2);
    assert.equal(summary.totalBatchQty, sample.stock);
    assert.equal(summary.minConsumerPrice, 175_000);
    assert.equal(summary.maxConsumerPrice, 215_000);
    assert.equal(summary.minSalePrice, 160_000);
    assert.equal(summary.maxSalePrice, 195_000);
  });

  it('purchase with new consumer & sale price preserves old stock as separate batch', () => {
    const prod = makeBaseProduct();
    const patch = applyInvoiceItemsToPriceBatches(
      prod,
      'purchase',
      [
        makeItem({
          quantity: 15,
          unitPrice: 165_000,
          consumerPrice: 215_000,
          salePrice: 195_000,
        }),
      ],
      { invoiceNumber: 'خ-۱۴۰۵-۱۲۰', date: '2027-01-01' }
    );

    const updated: Product = {
      ...prod,
      stock: prod.stock + 15,
      purchasePrice: 165_000,
      ...patch,
    };
    assert.equal(hasMultipleActivePrices(updated), true);
    assert.equal(updated.priceBatches!.length, 2);
    assert.equal(updated.priceBatches![0].remainingQty, 10);
    assert.equal(updated.priceBatches![0].consumerPrice, 175_000);
    assert.equal(updated.priceBatches![0].salePrice, 160_000);
    assert.equal(updated.priceBatches![1].remainingQty, 15);
    assert.equal(updated.priceBatches![1].consumerPrice, 215_000);
    assert.equal(updated.priceBatches![1].salePrice, 195_000);
  });

  it('sale validation blocks unverified multi-price line and warns on price > consumerPrice or batch qty overflow', () => {
    const sample = buildSampleMultiPriceProduct('2027-01-01');
    const unverified = validateMultiPriceSaleLine({
      product: sample,
      quantity: 2,
      unitPrice: 160_000,
      priceBatchVerified: false,
    });
    assert.equal(unverified.ok, false);
    assert.ok(unverified.errors.length === 1);

    const overConsumer = validateMultiPriceSaleLine({
      product: sample,
      quantity: 15,
      unitPrice: 185_000,
      consumerPrice: 175_000,
      priceBatchId: 'pb-mp-old',
      priceBatchVerified: true,
    });
    assert.equal(overConsumer.ok, true);
    assert.ok(overConsumer.warnings.length >= 2);
  });

  it('FIFO split plan spans old batch first then new batch and decrements/reverses cleanly', () => {
    const sample = buildSampleMultiPriceProduct('2027-01-01');
    const plan = buildFifoBatchSplitPlan(sample, 16);
    assert.equal(plan.length, 2);
    assert.equal(plan[0].batch.id, 'pb-mp-old');
    assert.equal(plan[0].quantity, 12);
    assert.equal(plan[1].batch.id, 'pb-mp-new');
    assert.equal(plan[1].quantity, 4);

    const saleItems: InvoiceItem[] = [
      makeItem({
        productId: sample.id,
        quantity: 12,
        unitPrice: 160_000,
        consumerPrice: 175_000,
        priceBatchId: 'pb-mp-old',
        priceBatchVerified: true,
      }),
      makeItem({
        productId: sample.id,
        quantity: 4,
        unitPrice: 195_000,
        consumerPrice: 215_000,
        priceBatchId: 'pb-mp-new',
        priceBatchVerified: true,
      }),
    ];

    const afterSalePatch = applyInvoiceItemsToPriceBatches(sample, 'sale', saleItems, {
      invoiceNumber: 'ف-۱۴۰۵-۲۰۱',
      date: '2027-01-01',
    });
    const afterSale: Product = { ...sample, ...afterSalePatch };
    assert.equal(afterSale.priceBatches!.find((b) => b.id === 'pb-mp-old')!.remainingQty, 0);
    assert.equal(afterSale.priceBatches!.find((b) => b.id === 'pb-mp-new')!.remainingQty, 14);
    // Only 1 active price remains -> no longer multi-price!
    assert.equal(hasMultipleActivePrices(afterSale), false);

    // Reverse deleted sale -> exact restoration
    const reversedPatch = reverseInvoiceItemsFromPriceBatches(afterSale, 'sale', 'ف-۱۴۰۵-۲۰۱', saleItems);
    const restored: Product = { ...afterSale, ...reversedPatch };
    assert.equal(restored.priceBatches!.find((b) => b.id === 'pb-mp-old')!.remainingQty, 12);
    assert.equal(restored.priceBatches!.find((b) => b.id === 'pb-mp-new')!.remainingQty, 18);
    assert.equal(hasMultipleActivePrices(restored), true);
  });
});
