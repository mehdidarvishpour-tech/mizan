import type { BuiltInReportDef, ReportRow } from '../types/reports';
import type { StoreState } from '../types/store';
import { todayISODate } from './format';
import {
  getEffectiveLocationStocks,
  resolveProductWarehouse,
  WAREHOUSE_LOCATION_TYPE_LABELS,
  WAREHOUSE_TRANSFER_REASON_LABELS,
  WAREHOUSE_TRANSFER_STATUS_LABELS,
  WAREHOUSE_TYPE_LABELS,
} from './warehouse';
import {
  computeProductUnitCostByMethod,
  resolveWarehouseValuationMethod,
  VALUATION_METHOD_META,
} from './inventoryValuation';
import { getReportableStoreState, sumExactMoney } from './reportDataFilter';

function diffDaysISO(fromISO: string, toISO: string): number {
  const a = new Date(`${fromISO.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${toISO.slice(0, 10)}T12:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function uniqueOpts(values: (string | undefined | null)[]) {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const raw of values) {
    const v = (raw ?? '').trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push({ value: v, label: v });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, 'fa'));
}

export function buildProductControlReports(rawState: StoreState): BuiltInReportDef[] {
  const { state } = getReportableStoreState(rawState);
  const today = todayISODate();
  const branches = state.branches ?? [];
  const branchMap = new Map(branches.map((b) => [b.id, b]));
  const salesInvoices = state.invoices.filter((i) => i.type === 'sale');
  const purchaseInvoices = state.invoices.filter((i) => i.type === 'purchase');
  const productById = new Map(state.products.map((p) => [p.id, p]));
  const transfers = state.warehouseTransfers ?? [];

  // Serial / IMEI tracking rows
  const serialRows: ReportRow[] = [];
  for (const prod of state.products) {
    for (const rec of prod.serialNumbers ?? []) {
      const purchasePrice = rec.purchasePrice ?? prod.purchasePrice ?? 0;
      const salePrice = rec.status === 'sold' ? rec.salePrice ?? 0 : 0;
      const profit = rec.status === 'sold' ? salePrice - purchasePrice : 0;
      serialRows.push({
        __id: `${prod.id}::${rec.serial}`,
        serial: rec.serial,
        sku: prod.sku,
        productName: prod.name,
        category: prod.category || 'بدون دسته‌بندی',
        size: rec.size || '—',
        color: rec.color || '—',
        status: rec.status === 'in_stock' ? 'موجود در انبار' : 'فروخته‌شده',
        purchaseInvoiceNumber: rec.purchaseInvoiceNumber || '—',
        purchaseDate: rec.purchaseDate || '',
        purchasePrice,
        saleInvoiceNumber: rec.saleInvoiceNumber || '—',
        saleDate: rec.saleDate || '',
        customerName: rec.customerName || '—',
        salePrice,
        profit,
      });
    }
  }

  // Size & color aggregation rows
  const variantAgg = new Map<
    string,
    {
      productId: string;
      sku: string;
      productName: string;
      category: string;
      size: string;
      color: string;
      currentStock: number;
      purchasedQty: number;
      soldQty: number;
      revenue: number;
      cost: number;
    }
  >();
  const ensureVariantRow = (
    productId: string,
    rawSize?: string,
    rawColor?: string
  ) => {
    const prod = productById.get(productId);
    const size = (rawSize ?? '').trim() || '—';
    const color = (rawColor ?? '').trim() || '—';
    const key = `${productId}::${size}::${color}`;
    let cur = variantAgg.get(key);
    if (!cur) {
      cur = {
        productId,
        sku: prod?.sku || '—',
        productName: prod?.name || 'کالای حذف‌شده',
        category: prod?.category || 'بدون دسته‌بندی',
        size,
        color,
        currentStock: 0,
        purchasedQty: 0,
        soldQty: 0,
        revenue: 0,
        cost: 0,
      };
      variantAgg.set(key, cur);
    }
    return cur;
  };
  for (const prod of state.products) {
    for (const vs of prod.variantStocks ?? []) {
      const row = ensureVariantRow(prod.id, vs.size, vs.color);
      row.currentStock += vs.stock;
    }
  }
  for (const inv of purchaseInvoices) {
    for (const it of inv.items) {
      if (!it.size?.trim() && !it.color?.trim()) continue;
      const row = ensureVariantRow(it.productId, it.size, it.color);
      row.purchasedQty += it.quantity;
    }
  }
  for (const inv of salesInvoices) {
    for (const it of inv.items) {
      if (!it.size?.trim() && !it.color?.trim()) continue;
      const row = ensureVariantRow(it.productId, it.size, it.color);
      row.soldQty += it.quantity;
      row.revenue += it.lineTotal;
      row.cost += it.unitCost * it.quantity;
    }
  }
  const sizeColorRows: ReportRow[] = Array.from(variantAgg.entries()).map(([id, r]) => ({
    __id: id,
    sku: r.sku,
    productName: r.productName,
    category: r.category,
    size: r.size,
    color: r.color,
    currentStock: r.currentStock,
    purchasedQty: r.purchasedQty,
    soldQty: r.soldQty,
    revenue: r.revenue,
    profit: r.revenue - r.cost,
  }));

  // Aggregate sales per product
  const salesAgg = new Map<
    string,
    {
      qty: number;
      revenue: number;
      cost: number;
      discount: number;
      lastSaleDate: string;
      invoiceCount: number;
    }
  >();
  for (const inv of salesInvoices) {
    const seenInInv = new Set<string>();
    for (const it of inv.items) {
      const cur = salesAgg.get(it.productId) ?? {
        qty: 0,
        revenue: 0,
        cost: 0,
        discount: 0,
        lastSaleDate: '',
        invoiceCount: 0,
      };
      cur.qty += it.quantity;
      cur.revenue += it.lineTotal;
      cur.cost += it.unitCost * it.quantity;
      cur.discount += it.lineDiscount;
      if (!cur.lastSaleDate || inv.date > cur.lastSaleDate) {
        cur.lastSaleDate = inv.date;
      }
      if (!seenInInv.has(it.productId)) {
        cur.invoiceCount += 1;
        seenInInv.add(it.productId);
      }
      salesAgg.set(it.productId, cur);
    }
  }

  const valuedByProduct = state.products.map((p) => {
    const wh = resolveProductWarehouse(p, state.warehouses);
    const br = wh?.branchId ? branchMap.get(wh.branchId) : undefined;
    const method = resolveWarehouseValuationMethod(state.settings.inventoryConfig, wh?.id);
    const valuedUnitCost = computeProductUnitCostByMethod(
      p,
      method,
      state.invoices,
      state.stockMovements
    );
    const buyValue = Math.max(0, p.stock) * valuedUnitCost;
    const sellValue = Math.max(0, p.stock) * p.salePrice;
    return { p, wh, br, method, valuedUnitCost, buyValue, sellValue };
  });

  const totalBuyCapital = sumExactMoney(valuedByProduct.map((x) => x.buyValue));
  const categories = uniqueOpts(state.products.map((p) => p.category || 'بدون دسته‌بندی'));
  const warehouseNames = uniqueOpts(state.warehouses.map((w) => w.name));
  const branchNames = uniqueOpts(branches.map((b) => b.name));

  // 1. Valuation & Capital Share (honoring per-warehouse valuation method)
  const valuationRows: ReportRow[] = valuedByProduct.map(
    ({ p, wh, br, method, valuedUnitCost, buyValue, sellValue }) => {
      const expectedProfit = sellValue - buyValue;
      const expectedMargin = sellValue > 0 ? (expectedProfit / sellValue) * 100 : 0;
      const capitalShare = totalBuyCapital > 0 ? (buyValue / totalBuyCapital) * 100 : 0;
      return {
        __id: p.id,
        __productId: p.id,
        sku: p.sku,
        barcode: p.barcode || '—',
        name: p.name,
        category: p.category || 'بدون دسته‌بندی',
        branchName: br?.name ?? 'شعبه مرکزی',
        warehouseName: wh?.name ?? '—',
        valuationMethod: VALUATION_METHOD_META[method].shortLabel,
        unit: p.unit,
        stock: p.stock,
        purchasePrice: valuedUnitCost,
        salePrice: p.salePrice,
        buyValue,
        sellValue,
        expectedProfit,
        expectedMargin,
        capitalShare,
      };
    }
  );

  // 2. Reorder, Shortage & Overstock Control
  const reorderRows: ReportRow[] = state.products.map((p) => {
    const min = Math.max(0, p.minStock);
    const maxRecommended = min > 0 ? min * 4 : 40;
    let status = 'موجودی متعادل';
    let shortage = 0;
    let excess = 0;
    if (p.stock < 0) {
      status = 'موجودی منفی (خطا)';
      shortage = min - p.stock;
    } else if (p.stock === 0) {
      status = 'ناموجود';
      shortage = Math.max(min, 1);
    } else if (p.stock <= min) {
      status = 'کسری / نیازمند سفارش';
      shortage = min * 2 - p.stock;
    } else if (p.stock > maxRecommended) {
      status = 'بیش‌انباشت';
      excess = p.stock - maxRecommended;
    }
    const restockCost = Math.max(0, shortage) * p.purchasePrice;
    const s = salesAgg.get(p.id);
    return {
      __id: p.id,
      __productId: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category || 'بدون دسته‌بندی',
      unit: p.unit,
      stock: p.stock,
      minStock: min,
      maxRecommended,
      shortage: Math.max(0, shortage),
      excess,
      soldQty: s?.qty ?? 0,
      restockCost,
      status,
    };
  });

  // 3. ABC & Turnover / Dead Stock Analysis
  const sortedByRev = [...state.products].sort(
    (a, b) => (salesAgg.get(b.id)?.revenue ?? 0) - (salesAgg.get(a.id)?.revenue ?? 0)
  );
  const totalSalesRev = sortedByRev.reduce((s, p) => s + (salesAgg.get(p.id)?.revenue ?? 0), 0);
  let cumRev = 0;
  const abcRows: ReportRow[] = sortedByRev.map((p) => {
    const sa = salesAgg.get(p.id);
    const rev = sa?.revenue ?? 0;
    const qty = sa?.qty ?? 0;
    cumRev += rev;
    const cumShare = totalSalesRev > 0 ? (cumRev / totalSalesRev) * 100 : 100;
    const abcClass =
      rev <= 0 ? 'C (بدون فروش)' : cumShare <= 70 ? 'A (کلیدی)' : cumShare <= 90 ? 'B (متوسط)' : 'C (کم‌اهمیت)';
    const avgInv = Math.max(1, (p.stock + qty) / 2);
    const turnover = qty / avgInv;
    const daysSinceSale = sa?.lastSaleDate ? Math.max(0, diffDaysISO(sa.lastSaleDate, today)) : 999;
    const velocityStatus =
      qty === 0
        ? 'راکد (بدون فروش)'
        : daysSinceSale > 30
          ? 'کندگردش / هشدار راکد'
          : turnover >= 0.8
            ? 'پرگردش'
            : 'عادی';
    return {
      __id: p.id,
      __productId: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category || 'بدون دسته‌بندی',
      stock: p.stock,
      soldQty: qty,
      revenue: rev,
      revShare: totalSalesRev > 0 ? (rev / totalSalesRev) * 100 : 0,
      turnover: Number(turnover.toFixed(2)),
      lastSaleDate: sa?.lastSaleDate || '',
      daysSinceSale: daysSinceSale === 999 ? null : daysSinceSale,
      abcClass,
      velocityStatus,
    };
  });

  // 4. Profitability & Margin Control
  const marginRows: ReportRow[] = state.products.map((p) => {
    const sa = salesAgg.get(p.id);
    const rev = sa?.revenue ?? 0;
    const cost = sa?.cost ?? 0;
    const profit = rev - cost;
    const margin = rev > 0 ? (profit / rev) * 100 : 0;
    const unitMargin = p.salePrice > 0 ? ((p.salePrice - p.purchasePrice) / p.salePrice) * 100 : 0;
    let health = 'بدون فروش';
    if (rev > 0) {
      if (profit < 0) health = 'زیان‌ده';
      else if (margin < 10) health = 'کم‌سود (نیازمند بازبینی)';
      else if (margin >= 25) health = 'سودآوری عالی';
      else health = 'مطلوب';
    }
    return {
      __id: p.id,
      __productId: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category || 'بدون دسته‌بندی',
      soldQty: sa?.qty ?? 0,
      discount: sa?.discount ?? 0,
      revenue: rev,
      cost,
      profit,
      margin,
      listMargin: unitMargin,
      health,
    };
  });

  // 5. Branch / Warehouse / Control Location Stock Distribution
  const locationRows: ReportRow[] = [];
  for (const p of state.products) {
    const locs = getEffectiveLocationStocks(p, state.warehouses);
    for (const ls of locs) {
      const br = ls.branchId ? branchMap.get(ls.branchId) : undefined;
      locationRows.push({
        __id: `${p.id}::${ls.key}`,
        __productId: p.id,
        sku: p.sku,
        productName: p.name,
        category: p.category || 'بدون دسته‌بندی',
        branchName: br?.name ?? 'شعبه مرکزی',
        warehouseName: ls.warehouseName,
        locationName: ls.locationName,
        locationType:
          ls.locationType === 'root'
            ? WAREHOUSE_TYPE_LABELS[ls.warehouseType]
            : WAREHOUSE_LOCATION_TYPE_LABELS[ls.locationType],
        quantity: ls.quantity,
        unit: p.unit,
        buyValue: ls.quantity * p.purchasePrice,
      });
    }
  }

  // 6. Master Data & Tax Audit
  const auditRows: ReportRow[] = state.products.map((p) => {
    const issues: string[] = [];
    if (!p.barcode?.trim()) issues.push('بدون بارکد');
    if (!p.category?.trim()) issues.push('بدون دسته‌بندی');
    if (p.purchasePrice <= 0) issues.push('قیمت خرید صفر');
    if (p.salePrice <= 0) issues.push('قیمت فروش صفر');
    if (p.salePrice > 0 && p.purchasePrice > 0 && p.salePrice <= p.purchasePrice) {
      issues.push('فروش کمتر/مساوی خرید');
    }
    if (p.isTaxable && (!p.taxProductId || p.taxProductId.replace(/\D/g, '').length !== 13)) {
      issues.push('نقص شناسه ۱۳ رقمی مودیان');
    }
    if (p.stock < 0) issues.push('موجودی منفی');
    if (!p.warehouseNumber?.trim()) issues.push('بدون انبار منتسب');
    const hasCritical =
      p.purchasePrice <= 0 ||
      p.salePrice <= 0 ||
      (p.salePrice > 0 && p.purchasePrice > 0 && p.salePrice <= p.purchasePrice) ||
      p.stock < 0;
    return {
      __id: p.id,
      __productId: p.id,
      sku: p.sku,
      name: p.name,
      barcode: p.barcode || 'ندارد',
      taxProductId: p.taxProductId || 'ندارد',
      category: p.category || 'نامشخص',
      purchasePrice: p.purchasePrice,
      salePrice: p.salePrice,
      issueCount: issues.length,
      issueList: issues.length > 0 ? issues.join('، ') : 'اطلاعات کامل',
      auditStatus:
        issues.length === 0
          ? 'کامل و سالم'
          : hasCritical
            ? 'نیازمند اصلاح فوری'
            : 'ناقص (تکمیل اطلاعات)',
    };
  });

  // 7. Below-Cost / High Discount Control
  const discountAlertRows: ReportRow[] = [];
  for (const inv of salesInvoices) {
    inv.items.forEach((it, idx) => {
      const gross = it.unitPrice * it.quantity;
      const discountPct = gross > 0 ? (it.lineDiscount / gross) * 100 : 0;
      const netUnit = it.quantity > 0 ? it.lineTotal / it.quantity : 0;
      const cost = it.unitCost * it.quantity;
      const profit = it.lineTotal - cost;
      const prod = productById.get(it.productId);
      const alertStatus =
        netUnit < it.unitCost
          ? 'فروش زیر قیمت خرید'
          : discountPct >= 15
            ? 'تخفیف بالا (۱۵٪+)'
            : discountPct >= 5
              ? 'تخفیف متوسط'
              : 'عادی';
      discountAlertRows.push({
        __id: `${inv.id}-${idx}`,
        __invoiceId: inv.id,
        __productId: it.productId,
        invoiceNumber: inv.invoiceNumber,
        date: inv.date,
        contactName: inv.contactName,
        productName: it.productName,
        category: prod?.category || 'بدون دسته‌بندی',
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        netUnitPrice: Math.round(netUnit),
        unitCost: it.unitCost,
        lineDiscount: it.lineDiscount,
        discountPct,
        profit,
        alertStatus,
      });
    });
  }

  // 8. Warehouse Transfers, Waste, Theft & Returns Report
  const transferRows: ReportRow[] = transfers.map((trf) => ({
    __id: trf.id,
    __voucherId: trf.journalVoucherId,
    transferNumber: trf.transferNumber,
    date: trf.date,
    fromLocation: `${trf.fromWarehouseName}${trf.fromLocationName ? ` / ${trf.fromLocationName}` : ''}`,
    toLocation: `${trf.toWarehouseName}${trf.toLocationName ? ` / ${trf.toLocationName}` : ''}`,
    reason: WAREHOUSE_TRANSFER_REASON_LABELS[trf.reason],
    status: WAREHOUSE_TRANSFER_STATUS_LABELS[trf.status],
    itemCount: trf.items.length,
    totalQty: trf.items.reduce((s, i) => s + i.quantity, 0),
    totalValue: trf.totalValue,
    voucherNumber: trf.journalVoucherNumber || '',
    driverOrCourier: trf.driverOrCourier || '—',
    notes: trf.notes || '',
  }));

  return [
    {
      id: 'prd_valuation',
      category: 'products',
      title: 'ارزش‌گذاری و سهم سرمایه موجودی کالا',
      description: 'ارزش دقیق موجودی هر کالا به بهای خرید و قیمت فروش، سود بالقوه و سهم از سرمایه خوابیده در انبار',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'barcode', label: 'بارکد', type: 'text', defaultVisible: false },
        { key: 'name', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'branchName', label: 'شعبه', type: 'text' },
        { key: 'warehouseName', label: 'انبار', type: 'text' },
        { key: 'valuationMethod', label: 'روش قیمت‌گذاری', type: 'text' },
        { key: 'stock', label: 'موجودی', type: 'number', summable: true },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'purchasePrice', label: 'فی تمام‌شده (روش انبار)', type: 'currency' },
        { key: 'salePrice', label: 'فی فروش', type: 'currency' },
        { key: 'buyValue', label: 'ارزش خرید', type: 'currency', summable: true },
        { key: 'sellValue', label: 'ارزش فروش', type: 'currency', summable: true },
        { key: 'expectedProfit', label: 'سود بالقوه', type: 'currency', summable: true },
        { key: 'expectedMargin', label: 'حاشیه سود', type: 'percent' },
        { key: 'capitalShare', label: 'سهم سرمایه', type: 'percent' },
      ],
      quickFilters: [
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: categories },
        { key: 'branch', label: 'شعبه', columnKey: 'branchName', options: branchNames },
        { key: 'wh', label: 'انبار', columnKey: 'warehouseName', options: warehouseNames },
      ],
      defaultSort: [{ columnKey: 'buyValue', direction: 'desc' }],
      kpis: [
        { label: 'تعداد تنوع کالا', agg: 'count', format: 'number' },
        { label: 'ارزش خرید کل موجودی', columnKey: 'buyValue', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'ارزش فروش کل موجودی', columnKey: 'sellValue', agg: 'sum', format: 'currency' },
        { label: 'سود بالقوه موجودی', columnKey: 'expectedProfit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: valuationRows,
    },
    {
      id: 'prd_reorder_control',
      category: 'products',
      title: 'کنترل کسری، نقطه سفارش و بیش‌انباشت',
      description: 'شناسایی کالاهای ناموجود، دارای کسری، موجودی منفی یا انباشت بیش‌ازحد همراه با برآورد بودجه سفارش',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'name', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'stock', label: 'موجودی فعلی', type: 'number', summable: true },
        { key: 'minStock', label: 'حداقل مجاز', type: 'number' },
        { key: 'maxRecommended', label: 'سقف پیشنهادی', type: 'number' },
        { key: 'shortage', label: 'سفارش پیشنهادی', type: 'number', summable: true },
        { key: 'excess', label: 'مازاد انباشت', type: 'number', summable: true },
        { key: 'soldQty', label: 'فروش ثبت‌شده', type: 'number', summable: true },
        { key: 'restockCost', label: 'بودجه شارژ', type: 'currency', summable: true },
        {
          key: 'status',
          label: 'وضعیت کنترلی',
          type: 'status',
          statusTones: {
            'موجودی منفی (خطا)': 'red',
            'ناموجود': 'red',
            'کسری / نیازمند سفارش': 'amber',
            'بیش‌انباشت': 'sky',
            'موجودی متعادل': 'emerald',
          },
        },
      ],
      quickFilters: [
        {
          key: 'status',
          label: 'وضعیت',
          columnKey: 'status',
          options: [
            { value: 'موجودی منفی (خطا)', label: 'موجودی منفی (خطا)' },
            { value: 'ناموجود', label: 'ناموجود' },
            { value: 'کسری / نیازمند سفارش', label: 'کسری / نیازمند سفارش' },
            { value: 'بیش‌انباشت', label: 'بیش‌انباشت' },
            { value: 'موجودی متعادل', label: 'موجودی متعادل' },
          ],
        },
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: categories },
      ],
      defaultSort: [{ columnKey: 'restockCost', direction: 'desc' }],
      kpis: [
        { label: 'کل اقلام بررسی‌شده', agg: 'count', format: 'number' },
        { label: 'مقدار سفارش پیشنهادی', columnKey: 'shortage', agg: 'sum', format: 'number', tone: 'amber' },
        { label: 'بودجه لازم شارژ', columnKey: 'restockCost', agg: 'sum', format: 'currency', tone: 'red' },
        { label: 'جمع مازاد انباشت', columnKey: 'excess', agg: 'sum', format: 'number' },
      ],
      rows: reorderRows,
    },
    {
      id: 'prd_abc_turnover',
      category: 'products',
      title: 'تحلیل ABC و گردش / کالاهای راکد',
      description: 'طبقه‌بندی کالاها در کلاس‌های A/B/C بر اساس سهم فروش و شناسایی اقلام کندگردش یا بدون فروش (راکد)',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'name', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'stock', label: 'موجودی فعلی', type: 'number' },
        { key: 'soldQty', label: 'مقدار فروش', type: 'number', summable: true },
        { key: 'revenue', label: 'درآمد فروش', type: 'currency', summable: true },
        { key: 'revShare', label: 'سهم از فروش', type: 'percent' },
        { key: 'turnover', label: 'نرخ گردش', type: 'number' },
        { key: 'lastSaleDate', label: 'آخرین فروش', type: 'date' },
        { key: 'daysSinceSale', label: 'فاصله از آخرین فروش', type: 'number', suffix: 'روز' },
        {
          key: 'abcClass',
          label: 'کلاس ABC',
          type: 'status',
          statusTones: {
            'A (کلیدی)': 'emerald',
            'B (متوسط)': 'amber',
            'C (کم‌اهمیت)': 'slate',
            'C (بدون فروش)': 'red',
          },
        },
        {
          key: 'velocityStatus',
          label: 'وضعیت گردش',
          type: 'status',
          statusTones: {
            'پرگردش': 'teal',
            'عادی': 'emerald',
            'کندگردش / هشدار راکد': 'amber',
            'راکد (بدون فروش)': 'red',
          },
        },
      ],
      quickFilters: [
        {
          key: 'abc',
          label: 'کلاس ABC',
          columnKey: 'abcClass',
          options: [
            { value: 'A (کلیدی)', label: 'A (کلیدی)' },
            { value: 'B (متوسط)', label: 'B (متوسط)' },
            { value: 'C (کم‌اهمیت)', label: 'C (کم‌اهمیت)' },
            { value: 'C (بدون فروش)', label: 'C (بدون فروش)' },
          ],
        },
        {
          key: 'vel',
          label: 'وضعیت گردش',
          columnKey: 'velocityStatus',
          options: [
            { value: 'پرگردش', label: 'پرگردش' },
            { value: 'عادی', label: 'عادی' },
            { value: 'کندگردش / هشدار راکد', label: 'کندگردش / هشدار راکد' },
            { value: 'راکد (بدون فروش)', label: 'راکد (بدون فروش)' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'revenue', direction: 'desc' }],
      kpis: [
        { label: 'تنوع کالا', agg: 'count', format: 'number' },
        { label: 'جمع درآمد فروش', columnKey: 'revenue', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'میانگین نرخ گردش', columnKey: 'turnover', agg: 'avg', format: 'number' },
      ],
      rows: abcRows,
    },
    {
      id: 'prd_margin_control',
      category: 'products',
      title: 'کنترل سودآوری و حاشیه سود واقعی کالاها',
      description: 'مقایسه حاشیه سود واقعی (پس از تخفیف‌ها) با حاشیه سود لیستی و شناسایی کالاهای کم‌سود یا زیان‌ده',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'name', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'soldQty', label: 'مقدار فروش', type: 'number', summable: true },
        { key: 'discount', label: 'جمع تخفیف', type: 'currency', summable: true },
        { key: 'revenue', label: 'درآمد فروش', type: 'currency', summable: true },
        { key: 'cost', label: 'بهای تمام‌شده', type: 'currency', summable: true },
        { key: 'profit', label: 'سود واقعی', type: 'currency', summable: true },
        { key: 'margin', label: 'حاشیه واقعی', type: 'percent' },
        { key: 'listMargin', label: 'حاشیه لیستی', type: 'percent' },
        {
          key: 'health',
          label: 'وضعیت سوددهی',
          type: 'status',
          statusTones: {
            'سودآوری عالی': 'emerald',
            'مطلوب': 'teal',
            'کم‌سود (نیازمند بازبینی)': 'amber',
            'زیان‌ده': 'red',
            'بدون فروش': 'slate',
          },
        },
      ],
      quickFilters: [
        {
          key: 'health',
          label: 'وضعیت سوددهی',
          columnKey: 'health',
          options: uniqueOpts(marginRows.map((r) => String(r.health))),
        },
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: categories },
      ],
      defaultSort: [{ columnKey: 'profit', direction: 'desc' }],
      kpis: [
        { label: 'جمع فروش', columnKey: 'revenue', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع سود واقعی', columnKey: 'profit', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'جمع تخفیف‌های کالا', columnKey: 'discount', agg: 'sum', format: 'currency', tone: 'amber' },
        { label: 'حاشیه سود کل', agg: 'margin', numeratorKey: 'profit', denominatorKey: 'revenue', format: 'percent' },
      ],
      rows: marginRows,
    },
    {
      id: 'prd_warehouse_locations',
      category: 'products',
      title: 'توزیع موجودی در شعبه‌ها، انبارها و لوکیشن‌ها',
      description: 'مشاهده دقیق موجودی هر کالا در تفکیک شعبه، انبار و لوکیشن‌های تخصصی (ضایعات، بین راهی، برگشت، دزدی و...)',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'branchName', label: 'شعبه', type: 'text' },
        { key: 'warehouseName', label: 'انبار', type: 'text' },
        { key: 'locationName', label: 'لوکیشن', type: 'text' },
        { key: 'locationType', label: 'نوع لوکیشن', type: 'text' },
        { key: 'quantity', label: 'مقدار', type: 'number', summable: true },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'buyValue', label: 'ارزش خرید', type: 'currency', summable: true },
      ],
      quickFilters: [
        { key: 'branch', label: 'شعبه', columnKey: 'branchName', options: branchNames },
        { key: 'wh', label: 'انبار', columnKey: 'warehouseName', options: warehouseNames },
        {
          key: 'locType',
          label: 'نوع لوکیشن',
          columnKey: 'locationType',
          options: uniqueOpts(locationRows.map((r) => String(r.locationType))),
        },
      ],
      defaultSort: [{ columnKey: 'buyValue', direction: 'desc' }],
      kpis: [
        { label: 'تعداد ردیف استقرار', agg: 'count', format: 'number' },
        { label: 'جمع تعداد واحد', columnKey: 'quantity', agg: 'sum', format: 'number' },
        { label: 'ارزش کل استقرار', columnKey: 'buyValue', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: locationRows,
    },
    {
      id: 'prd_master_audit',
      category: 'products',
      title: 'ممیزی اطلاعات پایه و مالیاتی کالاها',
      description: 'کنترل خودکار نقص بارکد، شناسه ۱۳ رقمی مودیان، قیمت خرید/فروش غیرمنطقی، موجودی منفی و انبار نامشخص',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'name', label: 'نام کالا', type: 'text' },
        { key: 'barcode', label: 'بارکد', type: 'text' },
        { key: 'taxProductId', label: 'شناسه ۱۳ رقمی مودیان', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'purchasePrice', label: 'فی خرید', type: 'currency' },
        { key: 'salePrice', label: 'فی فروش', type: 'currency' },
        { key: 'issueCount', label: 'تعداد نقص', type: 'number', summable: true },
        { key: 'issueList', label: 'شرح موارد کنترلی', type: 'text' },
        {
          key: 'auditStatus',
          label: 'نتیجه ممیزی',
          type: 'status',
          statusTones: {
            'کامل و سالم': 'emerald',
            'ناقص (تکمیل اطلاعات)': 'amber',
            'نیازمند اصلاح فوری': 'red',
          },
        },
      ],
      quickFilters: [
        {
          key: 'audit',
          label: 'نتیجه ممیزی',
          columnKey: 'auditStatus',
          options: [
            { value: 'نیازمند اصلاح فوری', label: 'نیازمند اصلاح فوری' },
            { value: 'ناقص (تکمیل اطلاعات)', label: 'ناقص (تکمیل اطلاعات)' },
            { value: 'کامل و سالم', label: 'کامل و سالم' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'issueCount', direction: 'desc' }],
      kpis: [
        { label: 'کل کالاهای بررسی‌شده', agg: 'count', format: 'number' },
        { label: 'جمع موارد نقص', columnKey: 'issueCount', agg: 'sum', format: 'number', tone: 'amber' },
      ],
      rows: auditRows,
    },
    {
      id: 'prd_price_discount_alerts',
      category: 'products',
      title: 'کنترل فروش زیر قیمت خرید و تخفیف غیرعادی',
      description: 'مقایسه فی خالص هر سطر فاکتور فروش با فی تمام‌شده و هشدار روی تخفیف‌های بالا یا فروش با زیان',
      dateColumnKey: 'date',
      columns: [
        { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', linkKind: 'invoice' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'contactName', label: 'مشتری', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'quantity', label: 'تعداد', type: 'number', summable: true },
        { key: 'unitPrice', label: 'فی فروش', type: 'currency' },
        { key: 'netUnitPrice', label: 'فی خالص پس از تخفیف', type: 'currency' },
        { key: 'unitCost', label: 'فی خرید', type: 'currency' },
        { key: 'lineDiscount', label: 'مبلغ تخفیف', type: 'currency', summable: true },
        { key: 'discountPct', label: 'درصد تخفیف', type: 'percent' },
        { key: 'profit', label: 'سود/زیان سطر', type: 'currency', summable: true },
        {
          key: 'alertStatus',
          label: 'هشدار کنترلی',
          type: 'status',
          statusTones: {
            'فروش زیر قیمت خرید': 'red',
            'تخفیف بالا (۱۵٪+)': 'amber',
            'تخفیف متوسط': 'sky',
            'عادی': 'emerald',
          },
        },
      ],
      quickFilters: [
        {
          key: 'alert',
          label: 'هشدار',
          columnKey: 'alertStatus',
          options: [
            { value: 'فروش زیر قیمت خرید', label: 'فروش زیر قیمت خرید' },
            { value: 'تخفیف بالا (۱۵٪+)', label: 'تخفیف بالا (۱۵٪+)' },
            { value: 'تخفیف متوسط', label: 'تخفیف متوسط' },
            { value: 'عادی', label: 'عادی' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'discountPct', direction: 'desc' }],
      kpis: [
        { label: 'تعداد سطرهای بررسی‌شده', agg: 'count', format: 'number' },
        { label: 'جمع تخفیف‌ها', columnKey: 'lineDiscount', agg: 'sum', format: 'currency', tone: 'amber' },
        { label: 'سود/زیان خالص', columnKey: 'profit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: discountAlertRows,
    },
    {
      id: 'prd_transfer_losses',
      category: 'products',
      title: 'گزارش انتقال‌ها، ضایعات، دزدی و برگشت',
      description: 'رهگیری تمام حواله‌های انتقال بین انبار و لوکیشن‌های کنترلی همراه با وضعیت ارسال و سند حسابداری',
      dateColumnKey: 'date',
      columns: [
        { key: 'transferNumber', label: 'شماره حواله', type: 'text' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'fromLocation', label: 'مبدأ (انبار/لوکیشن)', type: 'text' },
        { key: 'toLocation', label: 'مقصد (انبار/لوکیشن)', type: 'text' },
        { key: 'reason', label: 'دلیل انتقال', type: 'text' },
        {
          key: 'status',
          label: 'وضعیت',
          type: 'status',
          statusTones: {
            'تکمیل و تحویل‌شده': 'emerald',
            'در راه (بین راهی)': 'sky',
            'لغوشده': 'slate',
          },
        },
        { key: 'itemCount', label: 'ردیف کالا', type: 'number', summable: true },
        { key: 'totalQty', label: 'جمع تعداد', type: 'number', summable: true },
        { key: 'totalValue', label: 'ارزش کل حواله', type: 'currency', summable: true },
        { key: 'voucherNumber', label: 'سند حسابداری', type: 'text', linkKind: 'voucher' },
        { key: 'driverOrCourier', label: 'تحویل‌دهنده/پیک', type: 'text', defaultVisible: false },
        { key: 'notes', label: 'توضیحات', type: 'text', defaultVisible: false },
      ],
      quickFilters: [
        {
          key: 'reason',
          label: 'دلیل انتقال',
          columnKey: 'reason',
          options: Object.values(WAREHOUSE_TRANSFER_REASON_LABELS).map((v) => ({
            value: v,
            label: v,
          })),
        },
        {
          key: 'status',
          label: 'وضعیت',
          columnKey: 'status',
          options: Object.values(WAREHOUSE_TRANSFER_STATUS_LABELS).map((v) => ({
            value: v,
            label: v,
          })),
        },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد حواله‌ها', agg: 'count', format: 'number' },
        { label: 'جمع تعداد کالا', columnKey: 'totalQty', agg: 'sum', format: 'number' },
        { label: 'ارزش کل جابه‌جایی', columnKey: 'totalValue', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: transferRows,
    },
    {
      id: 'products_serial_tracking',
      category: 'products',
      title: 'ردیابی سریال و IMEI کالاها',
      description: 'رهگیری کامل وضعیت هر شماره سریال از فاکتور خرید تا فروش به مشتری همراه با سود هر دستگاه',
      dateColumnKey: 'saleDate',
      columns: [
        { key: 'serial', label: 'شماره سریال / IMEI', type: 'text' },
        { key: 'sku', label: 'کد کالا', type: 'text', defaultVisible: false },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'size', label: 'سایز', type: 'text' },
        { key: 'color', label: 'رنگ', type: 'text' },
        {
          key: 'status',
          label: 'وضعیت',
          type: 'status',
          statusTones: {
            'موجود در انبار': 'emerald',
            'فروخته‌شده': 'slate',
          },
        },
        { key: 'purchaseInvoiceNumber', label: 'فاکتور خرید', type: 'text' },
        { key: 'purchaseDate', label: 'تاریخ خرید', type: 'date', defaultVisible: false },
        { key: 'purchasePrice', label: 'قیمت خرید', type: 'currency', summable: true },
        { key: 'saleInvoiceNumber', label: 'فاکتور فروش', type: 'text' },
        { key: 'saleDate', label: 'تاریخ فروش', type: 'date' },
        { key: 'customerName', label: 'مشتری', type: 'text' },
        { key: 'salePrice', label: 'قیمت فروش', type: 'currency', summable: true },
        { key: 'profit', label: 'سود', type: 'currency', summable: true },
      ],
      quickFilters: [
        {
          key: 'status',
          label: 'وضعیت سریال',
          columnKey: 'status',
          options: [
            { value: 'موجود در انبار', label: 'موجود در انبار' },
            { value: 'فروخته‌شده', label: 'فروخته‌شده' },
          ],
        },
        {
          key: 'category',
          label: 'دسته‌بندی',
          columnKey: 'category',
          options: uniqueOpts(serialRows.map((r) => String(r.category))),
        },
      ],
      defaultSort: [{ columnKey: 'status', direction: 'asc' }],
      kpis: [
        { label: 'کل سریال‌های ثبت‌شده', agg: 'count', format: 'number' },
        {
          label: 'مجموع قیمت خرید',
          columnKey: 'purchasePrice',
          agg: 'sum',
          format: 'currency',
        },
        { label: 'مجموع فروش سریال‌ها', columnKey: 'salePrice', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'سود کل سریال‌ها', columnKey: 'profit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: serialRows,
    },
    {
      id: 'products_size_color',
      category: 'products',
      title: 'موجودی، خرید و فروش بر اساس سایز و رنگ',
      description: 'تحلیل عملکرد، گردش خرید و فروش و موجودی فعلی هر ترکیب سایز و رنگ کالاها',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'size', label: 'سایز', type: 'text' },
        { key: 'color', label: 'رنگ', type: 'text' },
        { key: 'currentStock', label: 'موجودی فعلی', type: 'number', summable: true },
        { key: 'purchasedQty', label: 'تعداد خرید', type: 'number', summable: true },
        { key: 'soldQty', label: 'تعداد فروش', type: 'number', summable: true },
        { key: 'revenue', label: 'درآمد فروش', type: 'currency', summable: true },
        { key: 'profit', label: 'سود ناخالص', type: 'currency', summable: true },
      ],
      quickFilters: [
        {
          key: 'category',
          label: 'دسته‌بندی',
          columnKey: 'category',
          options: uniqueOpts(sizeColorRows.map((r) => String(r.category))),
        },
        {
          key: 'size',
          label: 'سایز',
          columnKey: 'size',
          options: uniqueOpts(sizeColorRows.map((r) => (r.size === '—' ? '' : String(r.size)))),
        },
        {
          key: 'color',
          label: 'رنگ',
          columnKey: 'color',
          options: uniqueOpts(sizeColorRows.map((r) => (r.color === '—' ? '' : String(r.color)))),
        },
      ],
      defaultSort: [{ columnKey: 'revenue', direction: 'desc' }],
      kpis: [
        { label: 'تعداد ترکیبات سایز/رنگ', agg: 'count', format: 'number' },
        { label: 'جمع موجودی فعلی', columnKey: 'currentStock', agg: 'sum', format: 'number' },
        { label: 'جمع تعداد فروش', columnKey: 'soldQty', agg: 'sum', format: 'number' },
        { label: 'درآمد کل فروش', columnKey: 'revenue', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'سود ناخالص', columnKey: 'profit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: sizeColorRows,
    },
  ];
}
