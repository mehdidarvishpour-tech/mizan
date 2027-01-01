import type {
  InvoiceItem,
  InvoiceType,
  Product,
  ProductPriceBatch,
} from '../types/store';

export interface MultiPriceSummary {
  isMultiPrice: boolean;
  activeBatchCount: number;
  distinctPriceTierCount: number;
  totalBatchQty: number;
  minSalePrice: number;
  maxSalePrice: number;
  minConsumerPrice: number;
  maxConsumerPrice: number;
  activeBatches: ProductPriceBatch[];
}

export function normalizePriceNumber(val?: number | string | null): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/**
 * Returns active batches (remainingQty > 0) sorted oldest-first (FIFO).
 */
export function getActivePriceBatches(product?: Product | null): ProductPriceBatch[] {
  if (!product?.priceBatches || product.priceBatches.length === 0) return [];
  return product.priceBatches
    .filter((b) => b.remainingQty > 0)
    .slice()
    .sort((a, b) => (a.purchaseDate ?? '').localeCompare(b.purchaseDate ?? ''));
}

/**
 * True when a product holds stock across at least 2 distinct (consumerPrice, salePrice) tiers.
 */
export function hasMultipleActivePrices(product?: Product | null): boolean {
  const active = getActivePriceBatches(product);
  if (active.length < 2) return false;
  const tiers = new Set(
    active.map((b) => `${normalizePriceNumber(b.consumerPrice)}::${normalizePriceNumber(b.salePrice)}`)
  );
  return tiers.size >= 2;
}

export function getMultiPriceSummary(product?: Product | null): MultiPriceSummary {
  const active = getActivePriceBatches(product);
  if (active.length === 0) {
    const baseSale = normalizePriceNumber(product?.salePrice);
    const baseConsumer = normalizePriceNumber(product?.consumerPrice) || baseSale;
    return {
      isMultiPrice: false,
      activeBatchCount: 0,
      distinctPriceTierCount: 0,
      totalBatchQty: 0,
      minSalePrice: baseSale,
      maxSalePrice: baseSale,
      minConsumerPrice: baseConsumer,
      maxConsumerPrice: baseConsumer,
      activeBatches: [],
    };
  }
  const tiers = new Set(
    active.map((b) => `${normalizePriceNumber(b.consumerPrice)}::${normalizePriceNumber(b.salePrice)}`)
  );
  const salePrices = active.map((b) => normalizePriceNumber(b.salePrice));
  const consumerPrices = active.map((b) => normalizePriceNumber(b.consumerPrice) || normalizePriceNumber(b.salePrice));
  return {
    isMultiPrice: tiers.size >= 2,
    activeBatchCount: active.length,
    distinctPriceTierCount: tiers.size,
    totalBatchQty: active.reduce((sum, b) => sum + Math.max(0, b.remainingQty), 0),
    minSalePrice: Math.min(...salePrices),
    maxSalePrice: Math.max(...salePrices),
    minConsumerPrice: Math.min(...consumerPrices),
    maxConsumerPrice: Math.max(...consumerPrices),
    activeBatches: active,
  };
}

/**
 * Generates an automatic FIFO split plan when a sale quantity spans multiple price batches.
 */
export function buildFifoBatchSplitPlan(
  product: Product,
  requestedQty: number
): Array<{
  batch: ProductPriceBatch;
  quantity: number;
}> {
  let remaining = Math.max(0, requestedQty);
  const active = getActivePriceBatches(product);
  const plan: Array<{ batch: ProductPriceBatch; quantity: number }> = [];
  for (const b of active) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, b.remainingQty);
    if (take > 0) {
      plan.push({ batch: b, quantity: take });
      remaining -= take;
    }
  }
  return plan;
}

/**
 * Updates product.priceBatches (and optionally consumerPrice/salePrice) when a purchase or sale invoice is recorded.
 */
export function applyInvoiceItemsToPriceBatches(
  product: Product,
  invoiceType: InvoiceType,
  items: InvoiceItem[],
  meta: { invoiceNumber: string; date: string }
): Partial<Pick<Product, 'priceBatches' | 'consumerPrice' | 'salePrice'>> {
  if (!items.length) return {};

  // Clone existing batches
  let nextBatches: ProductPriceBatch[] = (product.priceBatches ?? []).map((b) => ({ ...b }));

  if (invoiceType === 'purchase') {
    let latestConsumerPrice = product.consumerPrice;
    let latestSalePrice = product.salePrice;

    for (const item of items) {
      const qty = Math.max(0, item.quantity);
      if (qty <= 0) continue;
      const buyPrice = normalizePriceNumber(item.unitPrice);
      const nextSale = normalizePriceNumber(item.salePrice) || normalizePriceNumber(product.salePrice);
      const nextConsumer =
        normalizePriceNumber(item.consumerPrice) ||
        normalizePriceNumber(product.consumerPrice) ||
        nextSale;

      const hasPriceChange =
        nextConsumer !== (normalizePriceNumber(product.consumerPrice) || normalizePriceNumber(product.salePrice)) ||
        nextSale !== normalizePriceNumber(product.salePrice) ||
        nextBatches.length > 0;

      // Only start/maintain batch ledger when product already has batches OR purchase introduces a different price
      if (hasPriceChange) {
        if (nextBatches.length === 0 && product.stock > 0) {
          const oldSale = normalizePriceNumber(product.salePrice);
          const oldConsumer = normalizePriceNumber(product.consumerPrice) || oldSale;
          nextBatches.push({
            id: `pb-old-${product.id}`,
            label: 'سری قدیم (موجودی قبلی)',
            purchasePrice: normalizePriceNumber(product.purchasePrice),
            salePrice: oldSale,
            consumerPrice: oldConsumer,
            initialQty: product.stock,
            remainingQty: product.stock,
            purchaseDate: product.createdAt?.slice(0, 10) || meta.date,
            note: 'ایجاد خودکار برای حفظ قیمت موجودی قبل از خرید جدید',
          });
        }

        const existingMatch = nextBatches.find(
          (b) =>
            b.remainingQty > 0 &&
            normalizePriceNumber(b.consumerPrice) === nextConsumer &&
            normalizePriceNumber(b.salePrice) === nextSale &&
            normalizePriceNumber(b.purchasePrice) === buyPrice
        );
        if (existingMatch) {
          existingMatch.initialQty += qty;
          existingMatch.remainingQty += qty;
          existingMatch.purchaseInvoiceNumber = meta.invoiceNumber;
          existingMatch.purchaseDate = meta.date;
        } else {
          const batchId = item.priceBatchId || `pb-${product.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
          const isOld = nextBatches.length === 0;
          nextBatches.push({
            id: batchId,
            label: item.priceBatchLabel?.trim() || (isOld ? 'سری اول' : `سری جدید (${meta.invoiceNumber})`),
            purchasePrice: buyPrice,
            salePrice: nextSale,
            consumerPrice: nextConsumer,
            initialQty: qty,
            remainingQty: qty,
            purchaseDate: meta.date,
            purchaseInvoiceNumber: meta.invoiceNumber,
          });
        }
      }

      if (normalizePriceNumber(item.consumerPrice) > 0) {
        latestConsumerPrice = nextConsumer;
      }
      if (normalizePriceNumber(item.salePrice) > 0) {
        latestSalePrice = nextSale;
      }
    }

    const patch: Partial<Pick<Product, 'priceBatches' | 'consumerPrice' | 'salePrice'>> = {};
    if (nextBatches.length > 0) patch.priceBatches = nextBatches;
    if (latestConsumerPrice && latestConsumerPrice > 0) patch.consumerPrice = latestConsumerPrice;
    if (latestSalePrice && latestSalePrice > 0) patch.salePrice = latestSalePrice;
    return patch;
  }

  // Sale invoice: decrement selected batch or FIFO oldest active batches
  if (nextBatches.length === 0) return {};

  for (const item of items) {
    let remainingToDeduct = Math.max(0, item.quantity);
    if (remainingToDeduct <= 0) continue;

    if (item.priceBatchId) {
      const target = nextBatches.find((b) => b.id === item.priceBatchId);
      if (target) {
        const deduct = Math.min(remainingToDeduct, Math.max(0, target.remainingQty));
        target.remainingQty = Math.max(0, target.remainingQty - deduct);
        remainingToDeduct -= deduct;
      }
    }

    if (remainingToDeduct > 0) {
      const fifoOrder = nextBatches
        .filter((b) => b.remainingQty > 0)
        .sort((a, b) => (a.purchaseDate ?? '').localeCompare(b.purchaseDate ?? ''));
      for (const b of fifoOrder) {
        if (remainingToDeduct <= 0) break;
        const deduct = Math.min(remainingToDeduct, b.remainingQty);
        b.remainingQty -= deduct;
        remainingToDeduct -= deduct;
      }
    }
  }

  return { priceBatches: nextBatches };
}

/**
 * Reverses a deleted or edited invoice's effect on product.priceBatches.
 */
export function reverseInvoiceItemsFromPriceBatches(
  product: Product,
  invoiceType: InvoiceType,
  invoiceNumber: string,
  items: InvoiceItem[]
): Partial<Pick<Product, 'priceBatches'>> {
  if (!product.priceBatches || product.priceBatches.length === 0 || !items.length) return {};
  const nextBatches: ProductPriceBatch[] = product.priceBatches.map((b) => ({ ...b }));

  for (const item of items) {
    const qty = Math.max(0, item.quantity);
    if (qty <= 0) continue;
    if (invoiceType === 'sale') {
      const target =
        (item.priceBatchId && nextBatches.find((b) => b.id === item.priceBatchId)) ||
        nextBatches.find((b) => b.salePrice === item.unitPrice) ||
        nextBatches[nextBatches.length - 1];
      if (target) {
        target.remainingQty += qty;
      }
    } else {
      const target =
        (item.priceBatchId && nextBatches.find((b) => b.id === item.priceBatchId)) ||
        nextBatches.find((b) => b.purchaseInvoiceNumber === invoiceNumber);
      if (target) {
        target.remainingQty = Math.max(0, target.remainingQty - qty);
        target.initialQty = Math.max(0, target.initialQty - qty);
      }
    }
  }

  return { priceBatches: nextBatches };
}

export interface MultiPriceLineValidation {
  ok: boolean;
  warnings: string[];
  errors: string[];
}

export function validateMultiPriceSaleLine(params: {
  product?: Product | null;
  quantity: number;
  unitPrice: number;
  consumerPrice?: number;
  priceBatchId?: string;
  priceBatchVerified?: boolean;
}): MultiPriceLineValidation {
  const warnings: string[] = [];
  const errors: string[] = [];
  const { product, quantity, unitPrice, consumerPrice, priceBatchId, priceBatchVerified } = params;
  if (!product) return { ok: true, warnings, errors };

  const isMulti = hasMultipleActivePrices(product);
  const selectedBatch = priceBatchId
    ? (product.priceBatches ?? []).find((b) => b.id === priceBatchId)
    : undefined;
  const effectiveConsumer =
    normalizePriceNumber(consumerPrice) ||
    normalizePriceNumber(selectedBatch?.consumerPrice) ||
    normalizePriceNumber(product.consumerPrice);

  if (isMulti && !priceBatchVerified) {
    errors.push(
      `کالای «${product.name}» چندقیمتی است؛ لطفاً قیمت مصرف‌کننده و قیمت فروش را بررسی و سری موردنظر را انتخاب کنید.`
    );
  }
  if (selectedBatch && quantity > selectedBatch.remainingQty) {
    warnings.push(
      `تعداد درخواستی (${quantity}) بیش از مانده «${selectedBatch.label || 'سری انتخاب‌شده'}» (${selectedBatch.remainingQty} ${product.unit}) است؛ می‌توانید تعداد را بین سری قدیم و جدید تقسیم کنید.`
    );
  }
  if (effectiveConsumer > 0 && unitPrice > effectiveConsumer) {
    warnings.push(
      `قیمت فروش (${unitPrice.toLocaleString('fa-IR')}) بالاتر از قیمت مصرف‌کننده درج‌شده (${effectiveConsumer.toLocaleString('fa-IR')}) است.`
    );
  }
  return { ok: errors.length === 0, warnings, errors };
}

/**
 * Builds a ready-to-test multi-price scenario product with old and new stock batches.
 */
export function buildSampleMultiPriceProduct(todayIso = new Date().toISOString().slice(0, 10)): Product {
  const oldDate = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  return {
    id: 'prd-mp-1',
    sku: 'MP-1001',
    barcode: '6260999900018',
    alternateBarcodes: [],
    name: 'روغن مایع آفتابگردان ۱.۸ لیتری لادن (چندقیمتی)',
    category: 'مواد غذایی و خواربار',
    subCategory: 'روغن و چربی',
    unit: 'عدد',
    majorUnit: 'کارتن',
    unitConversionRatio: 6,
    isActive: true,
    isWeighted: false,
    purchasePrice: 165_000,
    salePrice: 195_000,
    consumerPrice: 215_000,
    stock: 30,
    minStock: 8,
    isTaxable: false,
    taxRate: 0,
    warehouseNumber: 'انبار ۱',
    aisleNumber: 'لاین D',
    shelfNumber: 'قفسه ۱',
    priceBatches: [
      {
        id: 'pb-mp-old',
        label: 'سری قدیم (خرید قبلی)',
        purchasePrice: 135_000,
        salePrice: 160_000,
        consumerPrice: 175_000,
        initialQty: 12,
        remainingQty: 12,
        purchaseDate: oldDate,
        purchaseInvoiceNumber: 'خ-۱۴۰۵-۰۹۸',
        note: 'موجودی قبلی با قیمت مصرف‌کننده و فروش قدیم',
      },
      {
        id: 'pb-mp-new',
        label: 'سری جدید (خرید تازه)',
        purchasePrice: 165_000,
        salePrice: 195_000,
        consumerPrice: 215_000,
        initialQty: 18,
        remainingQty: 18,
        purchaseDate: todayIso,
        purchaseInvoiceNumber: 'خ-۱۴۰۵-۱۱۴',
        note: 'بار جدید با قیمت مصرف‌کننده و فروش جدید',
      },
    ],
    notes: 'کالای نمونه چندقیمتی: ۱۲ عدد با قیمت قدیم و ۱۸ عدد با قیمت جدید برای تست شناسایی و انتخاب قیمت در فاکتور فروش.',
    createdAt: `${oldDate}T08:00:00Z`,
  };
}
