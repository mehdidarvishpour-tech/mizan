import type {
  InventoryValuationMethod,
  InventoryVoucherKind,
  Invoice,
  Product,
  StockMovement,
} from '../types/store';

export const VALUATION_METHOD_META: Record<
  InventoryValuationMethod,
  { label: string; shortLabel: string; description: string }
> = {
  weighted_avg: {
    label: 'میانگین موزون (Weighted Average)',
    shortLabel: 'میانگین موزون',
    description: 'میانگین کل بهای خرید تمام ورودی‌های دوره نسبت به تعداد کل ورودی‌ها',
  },
  moving_avg: {
    label: 'میانگین متحرک (Moving Average)',
    shortLabel: 'میانگین متحرک',
    description: 'به‌روزرسانی میانگین بهای واحد پس از هر خرید یا ورود جدید به انبار',
  },
  fifo: {
    label: 'اولین صادره از اولین وارده (FIFO)',
    shortLabel: 'FIFO',
    description: 'کالاهای قدیمی‌تر زودتر خارج می‌شوند و موجودی پایان دوره بر اساس آخرین خریدها قیمت‌گذاری می‌شود',
  },
  lifo: {
    label: 'اولین صادره از آخرین وارده (LIFO)',
    shortLabel: 'LIFO',
    description: 'جدیدترین خریدها زودتر خارج می‌شوند و موجودی پایان دوره بر اساس خریدهای قدیمی‌تر قیمت‌گذاری می‌شود',
  },
  specific_id: {
    label: 'شناسایی ویژه / سریال (Specific ID)',
    shortLabel: 'شناسایی ویژه',
    description: 'قیمت‌گذاری دقیق هر واحد کالا بر اساس شماره سریال یا بهای خرید ثبت‌شده برای آن',
  },
  last_purchase: {
    label: 'آخرین قیمت خرید (Last Purchase Price)',
    shortLabel: 'آخرین خرید',
    description: 'ارزش‌گذاری تمام موجودی انبار بر مبنای آخرین فاکتور خرید ثبت‌شده برای کالا',
  },
  standard: {
    label: 'قیمت استاندارد / ثابت (Standard Cost)',
    shortLabel: 'قیمت استاندارد',
    description: 'محاسبه بر مبنای بهای تمام‌شده استاندارد تعریف‌شده در کارت کالا',
  },
};

export function resolveWarehouseValuationMethod(
  inventoryConfig: {
    valuationMethod?: InventoryValuationMethod;
    warehouseValuationMethods?: Record<string, InventoryValuationMethod>;
  } | undefined,
  warehouseId?: string
): InventoryValuationMethod {
  if (warehouseId && inventoryConfig?.warehouseValuationMethods?.[warehouseId]) {
    return inventoryConfig.warehouseValuationMethods[warehouseId];
  }
  return inventoryConfig?.valuationMethod ?? 'weighted_avg';
}

export const INVENTORY_VOUCHER_KIND_META: Record<
  InventoryVoucherKind,
  { label: string; direction: 'in' | 'out'; tone: 'emerald' | 'rose' | 'amber' | 'teal' | 'indigo' }
> = {
  receipt: { label: 'رسید / حواله ورود کالا', direction: 'in', tone: 'emerald' },
  issue: { label: 'حواله خروج کالا', direction: 'out', tone: 'amber' },
  waste: { label: 'حواله ضایعات و خرابی', direction: 'out', tone: 'rose' },
  stocktake_surplus: { label: 'حواله اضافی انبارگردانی', direction: 'in', tone: 'teal' },
  stocktake_shortage: { label: 'حواله کسری انبارگردانی', direction: 'out', tone: 'rose' },
  production_consume: { label: 'حواله مصرف مواد اولیه تولید', direction: 'out', tone: 'indigo' },
  production_output: { label: 'رسید دریافت محصول تولیدی', direction: 'in', tone: 'emerald' },
  return_in: { label: 'رسید برگشت از فروش', direction: 'in', tone: 'teal' },
  return_out: { label: 'حواله برگشت از خرید', direction: 'out', tone: 'amber' },
};

interface PurchaseLot {
  date: string;
  qty: number;
  unitCost: number;
}

function collectInboundLots(
  product: Product,
  invoices: Invoice[],
  stockMovements: StockMovement[]
): PurchaseLot[] {
  const lots: PurchaseLot[] = [];

  for (const inv of invoices) {
    if (inv.type !== 'purchase') continue;
    for (const item of inv.items) {
      if (item.productId === product.id && item.quantity > 0 && item.unitPrice > 0) {
        lots.push({ date: inv.date, qty: item.quantity, unitCost: item.unitPrice });
      }
    }
  }

  for (const m of stockMovements) {
    if (
      m.productId === product.id &&
      m.quantityDelta > 0 &&
      m.unitPrice > 0 &&
      (m.type === 'opening' || m.type === 'adjustment_in' || m.type === 'transfer_in')
    ) {
      lots.push({ date: m.date, qty: m.quantityDelta, unitCost: m.unitPrice });
    }
  }

  lots.sort((a, b) => a.date.localeCompare(b.date));
  if (lots.length === 0 && product.purchasePrice > 0) {
    lots.push({
      date: product.createdAt?.slice(0, 10) || '1970-01-01',
      qty: Math.max(1, product.stock),
      unitCost: product.purchasePrice,
    });
  }
  return lots;
}

export function computeProductUnitCostByMethod(
  product: Product,
  method: InventoryValuationMethod,
  invoices: Invoice[],
  stockMovements: StockMovement[]
): number {
  const fallback = Math.max(0, product.purchasePrice || 0);
  const stock = Math.max(0, product.stock || 0);
  const lots = collectInboundLots(product, invoices, stockMovements);

  if (method === 'specific_id') {
    const inStockSerials = (product.serialNumbers ?? []).filter(
      (s) => s.status === 'in_stock' && (s.purchasePrice ?? 0) > 0
    );
    if (inStockSerials.length > 0) {
      const sum = inStockSerials.reduce((acc, s) => acc + (s.purchasePrice || 0), 0);
      return Math.round(sum / inStockSerials.length);
    }
    return fallback;
  }

  if (method === 'standard') {
    return fallback;
  }

  if (lots.length === 0) return fallback;

  if (method === 'last_purchase') {
    return Math.round(lots[lots.length - 1]?.unitCost ?? fallback);
  }

  if (method === 'weighted_avg') {
    const totalQty = lots.reduce((s, l) => s + l.qty, 0);
    const totalVal = lots.reduce((s, l) => s + l.qty * l.unitCost, 0);
    return totalQty > 0 ? Math.round(totalVal / totalQty) : fallback;
  }

  if (method === 'moving_avg') {
    // Chronological moving average across inbound lots & outbound movements
    const events: Array<{ date: string; delta: number; price: number }> = [];
    for (const inv of invoices) {
      for (const item of inv.items) {
        if (item.productId !== product.id || item.quantity <= 0) continue;
        events.push({
          date: inv.date,
          delta: inv.type === 'purchase' ? item.quantity : -item.quantity,
          price: inv.type === 'purchase' ? item.unitPrice : item.unitCost,
        });
      }
    }
    events.sort((a, b) => a.date.localeCompare(b.date));
    let runningQty = 0;
    let runningCost = fallback;
    for (const ev of events) {
      if (ev.delta > 0) {
        const nextQty = runningQty + ev.delta;
        if (nextQty > 0) {
          runningCost = (runningQty * runningCost + ev.delta * ev.price) / nextQty;
        }
        runningQty = nextQty;
      } else {
        runningQty = Math.max(0, runningQty + ev.delta);
      }
    }
    return Math.round(runningCost > 0 ? runningCost : fallback);
  }

  if (stock <= 0) return lots[lots.length - 1]?.unitCost ?? fallback;

  // FIFO remaining inventory = newest lots; LIFO remaining inventory = oldest lots
  const ordered = method === 'fifo' ? [...lots].reverse() : [...lots];
  let needed = stock;
  let totalValue = 0;
  let accounted = 0;
  for (const lot of ordered) {
    if (needed <= 0) break;
    const take = Math.min(needed, lot.qty);
    totalValue += take * lot.unitCost;
    accounted += take;
    needed -= take;
  }
  if (needed > 0) {
    totalValue += needed * fallback;
    accounted += needed;
  }
  return accounted > 0 ? Math.round(totalValue / accounted) : fallback;
}

export interface ProductValuationComparison {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  stock: number;
  purchasePrice: number;
  unitCosts: Record<InventoryValuationMethod, number>;
  values: Record<InventoryValuationMethod, number>;
}

export function buildInventoryValuationReport(
  products: Product[],
  invoices: Invoice[],
  stockMovements: StockMovement[]
): {
  rows: ProductValuationComparison[];
  totals: Record<InventoryValuationMethod, number>;
} {
  const methods: InventoryValuationMethod[] = [
    'weighted_avg',
    'moving_avg',
    'fifo',
    'lifo',
    'specific_id',
    'last_purchase',
    'standard',
  ];
  const totals: Record<InventoryValuationMethod, number> = {
    weighted_avg: 0,
    moving_avg: 0,
    fifo: 0,
    lifo: 0,
    specific_id: 0,
    last_purchase: 0,
    standard: 0,
  };

  const rows: ProductValuationComparison[] = products.map((p) => {
    const qty = Math.max(0, p.stock || 0);
    const unitCosts = {} as Record<InventoryValuationMethod, number>;
    const values = {} as Record<InventoryValuationMethod, number>;
    for (const m of methods) {
      const uc = computeProductUnitCostByMethod(p, m, invoices, stockMovements);
      unitCosts[m] = uc;
      values[m] = Math.round(uc * qty);
      totals[m] += values[m];
    }
    return {
      productId: p.id,
      sku: p.sku,
      name: p.name,
      unit: p.unit,
      stock: qty,
      purchasePrice: p.purchasePrice,
      unitCosts,
      values,
    };
  });

  return { rows, totals };
}
