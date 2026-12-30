import type { BuiltInReportDef, ReportRow } from '../types/reports';
import type { PaymentMethod, StoreState } from '../types/store';
import {
  computeContactBalance,
  computeTreasurySummary,
  getPaymentMethodLabel,
  todayISODate,
} from './format';
import { getEffectiveLocationStocks } from './warehouse';
import { getReportableStoreState } from './reportDataFilter';

const DAY_MS = 86_400_000;

const PERSIAN_WEEKDAYS = [
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنج‌شنبه',
  'جمعه',
  'شنبه',
];

function diffDays(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${toIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / DAY_MS);
}

function addDaysIso(baseIso: string, days: number): string {
  const d = new Date(`${baseIso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function uniqueOpts(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, 'fa'))
    .map((v) => ({ value: v, label: v }));
}

export function buildExtendedReports(rawState: StoreState): BuiltInReportDef[] {
  const { state } = getReportableStoreState(rawState);
  const today = todayISODate();
  const salesInvoices = state.invoices.filter((i) => i.type === 'sale');
  const purchaseInvoices = state.invoices.filter((i) => i.type === 'purchase');
  const productById = new Map(state.products.map((p) => [p.id, p]));
  const shifts = state.cashierShifts ?? [];
  const transfers = state.warehouseTransfers ?? [];
  const branches = state.branches ?? [];
  const branchNameById = new Map(branches.map((b) => [b.id, b.name]));

  // Active observation window for daily velocity (minimum 30 days)
  const allSaleDates = salesInvoices.map((i) => i.date).sort();
  const spanDays =
    allSaleDates.length >= 2
      ? Math.max(30, Math.min(365, diffDays(allSaleDates[0], today) + 1))
      : 30;

  // ==================== 1. SALES EXTRA: DISCOUNTS, TAX & FEES ====================
  const salesDiscountFeeRows: ReportRow[] = salesInvoices.map((inv) => {
    const lineDiscount = inv.items.reduce((s, it) => s + (it.lineDiscount ?? 0), 0);
    const totalDiscount = inv.discount + lineDiscount;
    const extraFees =
      (inv.serviceFee ?? 0) +
      (inv.hourlyFee ?? 0) +
      (inv.packagingFee ?? 0) +
      (inv.deliveryFee ?? 0);
    const discountRate = inv.subtotal > 0 ? (totalDiscount / inv.subtotal) * 100 : 0;
    const rateStatus =
      discountRate >= 20 ? 'تخفیف بالا' : discountRate >= 10 ? 'متوسط' : 'عادی';
    return {
      __id: inv.id,
      __invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      date: inv.date,
      contactName: inv.contactName,
      subtotal: inv.subtotal,
      invoiceDiscount: inv.discount,
      lineDiscount,
      totalDiscount,
      discountRate,
      taxAmount: inv.taxAmount,
      extraFees,
      totalAmount: inv.totalAmount,
      rateStatus,
    };
  });

  // ==================== 2. PURCHASES EXTRA: PRICE VARIANCE ====================
  const buyHistory = new Map<
    string,
    { sku: string; name: string; prices: { date: string; price: number; supplier: string }[]; qty: number }
  >();
  for (const inv of purchaseInvoices) {
    for (const it of inv.items) {
      const cur = buyHistory.get(it.productId) ?? {
        sku: it.sku,
        name: it.productName,
        prices: [],
        qty: 0,
      };
      cur.prices.push({ date: inv.date, price: it.unitPrice, supplier: inv.contactName });
      cur.qty += it.quantity;
      buyHistory.set(it.productId, cur);
    }
  }
  const purchaseVarianceRows: ReportRow[] = Array.from(buyHistory.entries()).map(
    ([productId, h]) => {
      const sorted = [...h.prices].sort((a, b) => a.date.localeCompare(b.date));
      const minPrice = Math.min(...sorted.map((p) => p.price));
      const maxPrice = Math.max(...sorted.map((p) => p.price));
      const avgPrice = sorted.reduce((s, p) => s + p.price, 0) / sorted.length;
      const lastPrice = sorted[sorted.length - 1].price;
      const firstPrice = sorted[0].price;
      const changePercent = firstPrice > 0 ? ((lastPrice - firstPrice) / firstPrice) * 100 : 0;
      const spreadPercent = minPrice > 0 ? ((maxPrice - minPrice) / minPrice) * 100 : 0;
      const varianceStatus =
        spreadPercent >= 20 ? 'نوسان شدید' : spreadPercent >= 8 ? 'نوسان متوسط' : 'باثبات';
      return {
        __id: productId,
        __productId: productId,
        sku: h.sku,
        productName: h.name,
        purchaseCount: sorted.length,
        totalQty: h.qty,
        minPrice,
        avgPrice: Math.round(avgPrice),
        maxPrice,
        lastPrice,
        lastSupplier: sorted[sorted.length - 1].supplier,
        changePercent,
        spreadPercent,
        varianceStatus,
      };
    }
  );

  // ==================== 3. CONTACTS EXTRA: AGING ANALYSIS ====================
  const contactsAgingRows: ReportRow[] = [];
  for (const contact of state.contacts) {
    const bal = computeContactBalance(contact, state.invoices, state.transactions);
    if (bal === 0) continue;
    const isDebtor = bal > 0;
    const relevantType = isDebtor ? 'sale' : 'purchase';
    const openInvoices = state.invoices
      .filter((i) => i.contactId === contact.id && i.type === relevantType)
      .map((i) => ({
        remaining: Math.max(0, i.totalAmount - i.paidAmount),
        age: Math.max(0, diffDays(i.date, today)),
      }))
      .filter((x) => x.remaining > 0);

    let b0_30 = 0;
    let b31_60 = 0;
    let b61_90 = 0;
    let b90p = 0;
    for (const x of openInvoices) {
      if (x.age <= 30) b0_30 += x.remaining;
      else if (x.age <= 60) b31_60 += x.remaining;
      else if (x.age <= 90) b61_90 += x.remaining;
      else b90p += x.remaining;
    }
    const bucketSum = b0_30 + b31_60 + b61_90 + b90p;
    const absBal = Math.abs(bal);
    if (absBal > bucketSum) {
      b90p += absBal - bucketSum;
    }
    const risk =
      b90p > 0 ? 'معوق بحرانی' : b61_90 > 0 ? 'نیاز به پیگیری' : b31_60 > 0 ? 'هشدار' : 'جاری';

    contactsAgingRows.push({
      __id: contact.id,
      __contactId: contact.id,
      name: contact.name,
      phone: contact.phone,
      side: isDebtor ? 'بدهکار (مطالبات)' : 'بستانکار (بدهی)',
      totalOpen: absBal,
      bucket0_30: b0_30,
      bucket31_60: b31_60,
      bucket61_90: b61_90,
      bucket90Plus: b90p,
      riskStatus: risk,
    });
  }

  // ==================== 4. CATEGORY AGGREGATION (SHARED BY MGMT & PERF) ====================
  const catStats = new Map<
    string,
    {
      category: string;
      productCount: number;
      stockQty: number;
      stockValue: number;
      soldQty: number;
      salesAmount: number;
      costAmount: number;
    }
  >();
  for (const p of state.products) {
    const cat = p.category || 'بدون دسته';
    const cur = catStats.get(cat) ?? {
      category: cat,
      productCount: 0,
      stockQty: 0,
      stockValue: 0,
      soldQty: 0,
      salesAmount: 0,
      costAmount: 0,
    };
    cur.productCount += 1;
    cur.stockQty += Math.max(0, p.stock);
    cur.stockValue += Math.max(0, p.stock) * p.purchasePrice;
    catStats.set(cat, cur);
  }
  for (const inv of salesInvoices) {
    for (const it of inv.items) {
      const cat = productById.get(it.productId)?.category || 'بدون دسته';
      const cur = catStats.get(cat) ?? {
        category: cat,
        productCount: 0,
        stockQty: 0,
        stockValue: 0,
        soldQty: 0,
        salesAmount: 0,
        costAmount: 0,
      };
      cur.soldQty += it.quantity;
      cur.salesAmount += it.lineTotal;
      cur.costAmount += it.unitCost * it.quantity;
      catStats.set(cat, cur);
    }
  }
  const grandSales = Array.from(catStats.values()).reduce((s, c) => s + c.salesAmount, 0) || 1;
  const categoryRows: ReportRow[] = Array.from(catStats.values()).map((c) => {
    const profit = c.salesAmount - c.costAmount;
    const margin = c.salesAmount > 0 ? (profit / c.salesAmount) * 100 : 0;
    const share = (c.salesAmount / grandSales) * 100;
    const turnover = c.stockValue > 0 ? c.costAmount / c.stockValue : 0;
    return {
      __id: c.category,
      category: c.category,
      productCount: c.productCount,
      stockQty: c.stockQty,
      stockValue: c.stockValue,
      soldQty: c.soldQty,
      salesAmount: c.salesAmount,
      costAmount: c.costAmount,
      grossProfit: profit,
      marginPercent: margin,
      salesShare: share,
      turnoverRatio: Math.round(turnover * 100) / 100,
    };
  });

  // ==================== 5. MANAGEMENT: 30-DAY CASHFLOW FORECAST ====================
  const treasury = computeTreasurySummary(state);
  const cashflowForecastRows: ReportRow[] = [];
  let runningLiquid = treasury.totalLiquid;
  const activeChecks = state.checks.filter(
    (c) => c.status === 'in_hand' || c.status === 'in_transit'
  );
  for (let d = 0; d <= 30; d++) {
    const iso = addDaysIso(today, d);
    const recChecks = activeChecks.filter((c) => c.type === 'received' && c.dueDate === iso);
    const payChecks = activeChecks.filter((c) => c.type === 'paid' && c.dueDate === iso);
    const inflow = recChecks.reduce((s, c) => s + c.amount, 0);
    const outflow = payChecks.reduce((s, c) => s + c.amount, 0);
    const net = inflow - outflow;
    runningLiquid += net;
    if (d === 0 || inflow > 0 || outflow > 0 || d % 7 === 0) {
      cashflowForecastRows.push({
        __id: `cf-${iso}`,
        date: iso,
        dayOffset: d,
        inflow,
        outflow,
        netChange: net,
        projectedBalance: runningLiquid,
        checkCount: recChecks.length + payChecks.length,
        balanceStatus:
          runningLiquid < 0 ? 'کسری نقدینگی' : runningLiquid < 5_000_000 ? 'نیاز به احتیاط' : 'مطمئن',
      });
    }
  }

  // ==================== 6. PERFORMANCE REPORTS ====================
  // 6.1 Cashier Performance
  const cashierMap = new Map<
    string,
    {
      name: string;
      shiftCount: number;
      openShifts: number;
      invoices: number;
      sales: number;
      discounts: number;
      cashDiff: number;
      posDiff: number;
      totalDiff: number;
    }
  >();
  for (const sh of shifts) {
    const cur = cashierMap.get(sh.cashierId) ?? {
      name: sh.cashierName,
      shiftCount: 0,
      openShifts: 0,
      invoices: 0,
      sales: 0,
      discounts: 0,
      cashDiff: 0,
      posDiff: 0,
      totalDiff: 0,
    };
    cur.shiftCount += 1;
    if (sh.status === 'open') cur.openShifts += 1;
    cur.invoices += sh.invoiceCount ?? 0;
    cur.sales += sh.totalSales ?? 0;
    cur.discounts += sh.totalDiscount ?? 0;
    cur.cashDiff += sh.cashDifference ?? 0;
    cur.posDiff += sh.posDifference ?? 0;
    cur.totalDiff += sh.totalDifference ?? 0;
    cashierMap.set(sh.cashierId, cur);
  }
  const cashierPerfRows: ReportRow[] = Array.from(cashierMap.entries()).map(([id, c]) => ({
    __id: id,
    cashierName: c.name,
    shiftCount: c.shiftCount,
    openShifts: c.openShifts,
    invoiceCount: c.invoices,
    totalSales: c.sales,
    avgTicket: c.invoices > 0 ? Math.round(c.sales / c.invoices) : 0,
    totalDiscount: c.discounts,
    discountRate: c.sales > 0 ? (c.discounts / c.sales) * 100 : 0,
    cashDiff: c.cashDiff,
    posDiff: c.posDiff,
    totalDiff: c.totalDiff,
    controlStatus:
      Math.abs(c.totalDiff) > 50_000
        ? 'دارای مغایرت'
        : Math.abs(c.totalDiff) > 0
          ? 'اختلاف جزئی'
          : 'تراز کامل',
  }));

  // 6.2 Branch & Warehouse Performance
  const whPerfRows: ReportRow[] = state.warehouses.map((w) => {
    let skuCount = 0;
    let totalUnits = 0;
    let totalValue = 0;
    for (const p of state.products) {
      const entries = getEffectiveLocationStocks(p, state.warehouses);
      let productUnitsHere = 0;
      for (const entry of entries) {
        if (entry.warehouseId === w.id && entry.quantity !== 0) {
          productUnitsHere += entry.quantity;
        }
      }
      if (productUnitsHere !== 0) {
        skuCount += 1;
        totalUnits += productUnitsHere;
        totalValue += Math.max(0, productUnitsHere) * p.purchasePrice;
      }
    }
    const inbound = transfers.filter((t) => t.toWarehouseId === w.id && t.status === 'completed');
    const outbound = transfers.filter((t) => t.fromWarehouseId === w.id && t.status === 'completed');
    const lossTransfers = inbound.filter(
      (t) => t.reason === 'waste' || t.reason === 'theft_loss'
    );
    return {
      __id: w.id,
      warehouseName: w.name,
      branchName: (w.branchId && branchNameById.get(w.branchId)) || 'شعبه مرکزی',
      locationCount: w.locations?.length ?? 0,
      skuCount,
      totalUnits,
      totalValue,
      inboundCount: inbound.length,
      outboundCount: outbound.length,
      lossValue: lossTransfers.reduce((s, t) => s + t.totalValue, 0),
    };
  });

  // 6.3 Payment Method Efficiency
  const pmMap = new Map<PaymentMethod, { count: number; amount: number; receiptCount: number }>();
  for (const inv of salesInvoices) {
    if (inv.settlementLines && inv.settlementLines.length > 0) {
      for (const line of inv.settlementLines) {
        const cur = pmMap.get(line.method) ?? { count: 0, amount: 0, receiptCount: 0 };
        cur.count += 1;
        cur.amount += line.amount;
        pmMap.set(line.method, cur);
      }
    } else if (inv.paidAmount > 0) {
      const m = inv.paymentMethod ?? 'cash';
      const cur = pmMap.get(m) ?? { count: 0, amount: 0, receiptCount: 0 };
      cur.count += 1;
      cur.amount += inv.paidAmount;
      pmMap.set(m, cur);
    }
  }
  for (const tx of state.transactions.filter((t) => t.type === 'receipt')) {
    const cur = pmMap.get(tx.method) ?? { count: 0, amount: 0, receiptCount: 0 };
    cur.receiptCount += 1;
    pmMap.set(tx.method, cur);
  }
  const pmTotal = Array.from(pmMap.values()).reduce((s, v) => s + v.amount, 0) || 1;
  const paymentPerfRows: ReportRow[] = Array.from(pmMap.entries()).map(([method, v]) => ({
    __id: method,
    methodLabel: getPaymentMethodLabel(method),
    invoiceLineCount: v.count,
    receiptTxCount: v.receiptCount,
    totalAmount: v.amount,
    avgAmount: v.count > 0 ? Math.round(v.amount / v.count) : 0,
    sharePercent: (v.amount / pmTotal) * 100,
  }));

  // 6.4 Daily Tempo / Peak Sales by Weekday
  const weekdayMap = new Map<number, { count: number; sales: number; profit: number; discounts: number }>();
  for (const inv of salesInvoices) {
    const wd = new Date(`${inv.date.slice(0, 10)}T00:00:00Z`).getUTCDay();
    const cur = weekdayMap.get(wd) ?? { count: 0, sales: 0, profit: 0, discounts: 0 };
    const cost = inv.items.reduce((s, it) => s + it.unitCost * it.quantity, 0);
    cur.count += 1;
    cur.sales += inv.totalAmount;
    cur.profit += inv.totalAmount - cost;
    cur.discounts += inv.discount;
    weekdayMap.set(wd, cur);
  }
  const weekdayTotal = Array.from(weekdayMap.values()).reduce((s, v) => s + v.sales, 0) || 1;
  const weekdayRows: ReportRow[] = Array.from(weekdayMap.entries()).map(([wd, v]) => ({
    __id: `wd-${wd}`,
    weekday: PERSIAN_WEEKDAYS[wd],
    invoiceCount: v.count,
    totalSales: v.sales,
    grossProfit: v.profit,
    avgBasket: v.count > 0 ? Math.round(v.sales / v.count) : 0,
    totalDiscount: v.discounts,
    sharePercent: (v.sales / weekdayTotal) * 100,
  }));

  // ==================== 7. SMART / ANALYTICAL REPORTS ====================
  // 7.1 Smart Restock Forecast
  const soldQtyByProduct = new Map<string, number>();
  const soldRevByProduct = new Map<string, number>();
  for (const inv of salesInvoices) {
    for (const it of inv.items) {
      soldQtyByProduct.set(it.productId, (soldQtyByProduct.get(it.productId) ?? 0) + it.quantity);
      soldRevByProduct.set(it.productId, (soldRevByProduct.get(it.productId) ?? 0) + it.lineTotal);
    }
  }
  const restockForecastRows: ReportRow[] = state.products.map((p) => {
    const sold = soldQtyByProduct.get(p.id) ?? 0;
    const dailyRate = sold / spanDays;
    const daysLeft = dailyRate > 0 ? Math.max(0, Math.round(p.stock / dailyRate)) : 999;
    const targetDays = 30;
    const suggestedOrder =
      dailyRate > 0
        ? Math.max(0, Math.ceil(dailyRate * targetDays - p.stock + p.minStock))
        : p.stock <= p.minStock
          ? Math.max(0, p.minStock * 2 - p.stock)
          : 0;
    const priority =
      p.stock <= 0 && sold > 0
        ? 'فوری — تمام‌شده'
        : daysLeft <= 7 || p.stock <= p.minStock
          ? 'فوری'
          : daysLeft <= 21
            ? 'نزدیک به سفارش'
            : sold === 0
              ? 'بدون مصرف / راکد'
              : 'موجودی کافی';
    return {
      __id: p.id,
      __productId: p.id,
      sku: p.sku,
      productName: p.name,
      category: p.category,
      currentStock: p.stock,
      minStock: p.minStock,
      soldQty: sold,
      dailyVelocity: Math.round(dailyRate * 100) / 100,
      daysRemaining: daysLeft === 999 ? 0 : daysLeft,
      suggestedOrderQty: suggestedOrder,
      estimatedOrderCost: suggestedOrder * p.purchasePrice,
      priority,
    };
  });

  // 7.2 Smart Customer RFM Segmentation
  const customerMap = new Map<
    string,
    { name: string; phone: string; lastDate: string; count: number; total: number }
  >();
  for (const inv of salesInvoices) {
    if (!inv.contactId) continue;
    const cur = customerMap.get(inv.contactId) ?? {
      name: inv.contactName,
      phone: state.contacts.find((c) => c.id === inv.contactId)?.phone ?? '',
      lastDate: inv.date,
      count: 0,
      total: 0,
    };
    if (inv.date > cur.lastDate) cur.lastDate = inv.date;
    cur.count += 1;
    cur.total += inv.totalAmount;
    customerMap.set(inv.contactId, cur);
  }
  const totalsSorted = Array.from(customerMap.values()).map((c) => c.total).sort((a, b) => a - b);
  const p70 = totalsSorted[Math.floor(totalsSorted.length * 0.7)] ?? 0;
  const p35 = totalsSorted[Math.floor(totalsSorted.length * 0.35)] ?? 0;

  const rfmRows: ReportRow[] = Array.from(customerMap.entries()).map(([id, c]) => {
    const recencyDays = Math.max(0, diffDays(c.lastDate, today));
    const rScore = recencyDays <= 14 ? 5 : recencyDays <= 30 ? 4 : recencyDays <= 60 ? 3 : recencyDays <= 90 ? 2 : 1;
    const fScore = c.count >= 8 ? 5 : c.count >= 5 ? 4 : c.count >= 3 ? 3 : c.count >= 2 ? 2 : 1;
    const mScore = c.total >= p70 && c.total > 0 ? 5 : c.total >= p35 && c.total > 0 ? 3 : 1;
    const rfmTotal = Math.round(((rScore + fScore + mScore) / 15) * 100);
    const segment =
      rfmTotal >= 80
        ? 'مشتری VIP'
        : rScore >= 3 && fScore >= 3
          ? 'وفادار'
          : recencyDays > 60 && c.count >= 2
            ? 'در معرض ریزش'
            : recencyDays > 90
              ? 'غیرفعال'
              : 'مشتری جدید / عادی';
    const nextAction =
      segment === 'مشتری VIP'
        ? 'ارائه پیشنهاد ویژه و حفظ ارتباط'
        : segment === 'در معرض ریزش'
          ? 'پیگیری تلفنی یا کد تخفیف بازگشت'
          : segment === 'وفادار'
            ? 'پیشنهاد فروش مکمل / افزایش سبد'
            : 'معرفی کالاهای پرفروش';

    return {
      __id: id,
      __contactId: id,
      customerName: c.name,
      phone: c.phone,
      lastPurchaseDate: c.lastDate,
      recencyDays,
      orderCount: c.count,
      totalSpent: c.total,
      avgOrder: c.count > 0 ? Math.round(c.total / c.count) : 0,
      rfmScore: rfmTotal,
      segment,
      nextAction,
    };
  });

  // 7.3 Smart Anomalies Detection
  const anomalyRows: ReportRow[] = [];
  for (const inv of salesInvoices) {
    const lineDisc = inv.items.reduce((s, it) => s + (it.lineDiscount ?? 0), 0);
    const totDisc = inv.discount + lineDisc;
    const discPct = inv.subtotal > 0 ? (totDisc / inv.subtotal) * 100 : 0;
    if (discPct >= 20) {
      anomalyRows.push({
        __id: `an-disc-${inv.id}`,
        __invoiceId: inv.id,
        anomalyType: 'تخفیف غیرمعمول فاکتور',
        severity: discPct >= 35 ? 'بحرانی' : 'هشدار',
        date: inv.date,
        reference: inv.invoiceNumber,
        entity: inv.contactName,
        amount: totDisc,
        detail: `تخفیف ${discPct.toFixed(1)}٪ روی فاکتور فروش ${inv.invoiceNumber}`,
      });
    }
    const cost = inv.items.reduce((s, it) => s + it.unitCost * it.quantity, 0);
    if (inv.totalAmount < cost && cost > 0) {
      anomalyRows.push({
        __id: `an-loss-${inv.id}`,
        __invoiceId: inv.id,
        anomalyType: 'فروش زیر قیمت خرید',
        severity: 'بحرانی',
        date: inv.date,
        reference: inv.invoiceNumber,
        entity: inv.contactName,
        amount: cost - inv.totalAmount,
        detail: `زیان ناخالص روی فاکتور ${inv.invoiceNumber}`,
      });
    }
  }
  for (const p of state.products) {
    if (p.stock < 0) {
      anomalyRows.push({
        __id: `an-neg-${p.id}`,
        __productId: p.id,
        anomalyType: 'موجودی منفی کالا',
        severity: 'بحرانی',
        date: today,
        reference: p.sku,
        entity: p.name,
        amount: Math.abs(p.stock) * p.purchasePrice,
        detail: `موجودی منفی (${p.stock} ${p.unit}) — نیازمند بررسی کاردکس`,
      });
    }
  }
  for (const chk of state.checks) {
    if (chk.status === 'bounced') {
      anomalyRows.push({
        __id: `an-chk-${chk.id}`,
        __checkId: chk.id,
        anomalyType: 'چک برگشتی',
        severity: 'بحرانی',
        date: chk.dueDate,
        reference: chk.serialNumber,
        entity: chk.contactName,
        amount: chk.amount,
        detail: `چک ${chk.type === 'received' ? 'دریافتی' : 'پرداختی'} برگشت خورده`,
      });
    }
  }
  for (const v of purchaseVarianceRows) {
    if (Number(v.spreadPercent) >= 20) {
      anomalyRows.push({
        __id: `an-var-${v.__id}`,
        anomalyType: 'جهش شدید قیمت خرید',
        severity: 'هشدار',
        date: today,
        reference: String(v.sku ?? ''),
        entity: String(v.productName ?? ''),
        amount: Number(v.maxPrice) - Number(v.minPrice),
        detail: `نوسان ${Number(v.spreadPercent).toFixed(1)}٪ بین کمترین و بیشترین قیمت خرید`,
      });
    }
  }

  // 7.4 Smart Profit & Pricing Opportunities
  const profitOppRows: ReportRow[] = state.products
    .map((p) => {
      const sold = soldQtyByProduct.get(p.id) ?? 0;
      const revenue = soldRevByProduct.get(p.id) ?? 0;
      const unitMargin = p.salePrice > 0 ? ((p.salePrice - p.purchasePrice) / p.salePrice) * 100 : 0;
      const capitalLocked = Math.max(0, p.stock) * p.purchasePrice;
      const gainAtPlus5 = Math.round(revenue * 0.05);
      const opportunity =
        sold > 0 && unitMargin < 15
          ? 'اصلاح قیمت (گردش بالا، سود کم)'
          : sold === 0 && capitalLocked > 0
            ? 'آزادسازی سرمایه راکد (جشنواره/تخفیف)'
            : unitMargin >= 30 && sold > 0
              ? 'کالای طلایی (تقویت موجودی)'
              : 'مطلوب';
      return {
        __id: p.id,
        __productId: p.id,
        sku: p.sku,
        productName: p.name,
        category: p.category,
        soldQty: sold,
        revenue,
        currentMargin: unitMargin,
        capitalLocked,
        extraProfitIfPlus5: gainAtPlus5,
        opportunity,
      };
    })
    .filter((r) => Number(r.revenue) > 0 || Number(r.capitalLocked) > 0);

  // 7.5 Smart Cashflow & Check Risk
  const cashflowRiskRows: ReportRow[] = activeChecks.map((c) => {
    const daysToDue = diffDays(today, c.dueDate);
    const riskLevel =
      daysToDue < 0
        ? 'سررسید گذشته'
        : daysToDue <= 7
          ? 'بسیار نزدیک (۷ روز)'
          : daysToDue <= 30
            ? 'نزدیک (۳۰ روز)'
            : 'آتی';
    return {
      __id: c.id,
      __checkId: c.id,
      serialNumber: c.serialNumber,
      type: c.type === 'received' ? 'دریافتی' : 'پرداختی',
      contactName: c.contactName,
      bankName: c.bankName,
      dueDate: c.dueDate,
      daysToDue,
      amount: c.amount,
      directionImpact: c.type === 'received' ? c.amount : -c.amount,
      riskLevel,
    };
  });

  // 7.6 Smart Alerts & Priority Action Digest
  const alertRows: ReportRow[] = [];
  const criticalRestocks = restockForecastRows.filter(
    (r) => r.priority === 'فوری — تمام‌شده' || r.priority === 'فوری'
  );
  if (criticalRestocks.length > 0) {
    alertRows.push({
      __id: 'al-restock',
      score: 95,
      category: 'کالا و انبار',
      severity: 'بحرانی',
      title: `${criticalRestocks.length} کالا نیازمند سفارش خرید فوری`,
      impactAmount: criticalRestocks.reduce((s, r) => s + Number(r.estimatedOrderCost ?? 0), 0),
      recommendation: 'گزارش «پیش‌بینی هوشمند نیاز به تأمین» را بررسی و فاکتور خرید صادر کنید.',
    });
  }
  const churnCustomers = rfmRows.filter((r) => r.segment === 'در معرض ریزش');
  if (churnCustomers.length > 0) {
    alertRows.push({
      __id: 'al-churn',
      score: 82,
      category: 'اشخاص و فروش',
      severity: 'هشدار',
      title: `${churnCustomers.length} مشتری قدیمی در معرض ریزش`,
      impactAmount: churnCustomers.reduce((s, r) => s + Number(r.totalSpent ?? 0), 0),
      recommendation: 'تماس پیگیری یا ارسال پیشنهاد بازگشت از گزارش «تحلیل هوشمند مشتریان (RFM)».',
    });
  }
  const criticalAging = contactsAgingRows.filter((r) => r.riskStatus === 'معوق بحرانی');
  if (criticalAging.length > 0) {
    alertRows.push({
      __id: 'al-aging',
      score: 90,
      category: 'مطالبات و نقدینگی',
      severity: 'بحرانی',
      title: `${criticalAging.length} طرف‌حساب دارای مانده بالای ۹۰ روز`,
      impactAmount: criticalAging.reduce((s, r) => s + Number(r.bucket90Plus ?? 0), 0),
      recommendation: 'پیگیری فوری وصول مطالبات از گزارش «سنی‌بندی مطالبات و بدهی‌ها».',
    });
  }
  const lowMarginOpp = profitOppRows.filter(
    (r) => r.opportunity === 'اصلاح قیمت (گردش بالا، سود کم)'
  );
  if (lowMarginOpp.length > 0) {
    alertRows.push({
      __id: 'al-margin',
      score: 75,
      category: 'سودآوری',
      severity: 'هشدار',
      title: `${lowMarginOpp.length} کالای پرفروش با حاشیه سود پایین‌تر از ۱۵٪`,
      impactAmount: lowMarginOpp.reduce((s, r) => s + Number(r.extraProfitIfPlus5 ?? 0), 0),
      recommendation: 'با اصلاح ۵ درصدی قیمت این کالاها سود قابل توجهی اضافه می‌شود.',
    });
  }
  const dueSoonPaid = cashflowRiskRows.filter(
    (r) => r.type === 'پرداختی' && Number(r.daysToDue) <= 7
  );
  if (dueSoonPaid.length > 0) {
    alertRows.push({
      __id: 'al-checks',
      score: 92,
      category: 'چک و خزانه',
      severity: 'بحرانی',
      title: `${dueSoonPaid.length} چک پرداختی در ۷ روز آینده سررسید می‌شود`,
      impactAmount: dueSoonPaid.reduce((s, r) => s + Number(r.amount ?? 0), 0),
      recommendation: 'موجودی حساب‌های بانکی را با چک‌های نزدیک سررسید تطبیق دهید.',
    });
  }
  if (anomalyRows.length > 0) {
    alertRows.push({
      __id: 'al-anomalies',
      score: 88,
      category: 'کنترل و ریسک',
      severity: 'بحرانی',
      title: `${anomalyRows.length} ناهنجاری در فاکتورها، کالاها یا چک‌ها کشف شد`,
      impactAmount: anomalyRows.reduce((s, r) => s + Number(r.amount ?? 0), 0),
      recommendation: 'جزئیات کامل را در گزارش «کشف هوشمند ناهنجاری‌ها» بررسی کنید.',
    });
  }
  if (alertRows.length === 0) {
    alertRows.push({
      __id: 'al-ok',
      score: 100,
      category: 'وضعیت کل',
      severity: 'اطلاع',
      title: 'هشدار بحرانی در داده‌های فعلی مشاهده نشد',
      impactAmount: 0,
      recommendation: 'شاخص‌های اصلی فروش، موجودی و نقدینگی در وضعیت عادی هستند.',
    });
  }

  return [
    // ---------- SALES EXTRA ----------
    {
      id: 'sales_discounts_fees',
      category: 'sales',
      title: 'تخفیفات، مالیات و هزینه‌های جانبی فروش',
      description: 'کنترل درصد تخفیف هر فاکتور، جمع مالیات ارزش افزوده و هزینه‌های بسته‌بندی/ارسال',
      dateColumnKey: 'date',
      columns: [
        { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', linkKind: 'invoice' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'contactName', label: 'مشتری', type: 'text' },
        { key: 'subtotal', label: 'جمع ناخالص', type: 'currency', summable: true },
        { key: 'invoiceDiscount', label: 'تخفیف فاکتور', type: 'currency', summable: true },
        { key: 'lineDiscount', label: 'تخفیف ردیف', type: 'currency', summable: true },
        { key: 'totalDiscount', label: 'کل تخفیف', type: 'currency', summable: true },
        { key: 'discountRate', label: 'درصد تخفیف', type: 'percent' },
        { key: 'taxAmount', label: 'مالیات', type: 'currency', summable: true },
        { key: 'extraFees', label: 'هزینه‌های جانبی', type: 'currency', summable: true },
        { key: 'totalAmount', label: 'خالص فاکتور', type: 'currency', summable: true },
        {
          key: 'rateStatus',
          label: 'سطح تخفیف',
          type: 'status',
          statusTones: { 'تخفیف بالا': 'red', متوسط: 'amber', عادی: 'emerald' },
        },
      ],
      quickFilters: [
        {
          key: 'rateStatus',
          label: 'سطح تخفیف',
          columnKey: 'rateStatus',
          options: uniqueOpts(salesDiscountFeeRows.map((r) => String(r.rateStatus))),
        },
      ],
      defaultSort: [{ columnKey: 'discountRate', direction: 'desc' }],
      kpis: [
        { label: 'جمع کل تخفیفات', columnKey: 'totalDiscount', agg: 'sum', format: 'currency', tone: 'amber' },
        { label: 'جمع مالیات فروش', columnKey: 'taxAmount', agg: 'sum', format: 'currency' },
        { label: 'هزینه‌های جانبی', columnKey: 'extraFees', agg: 'sum', format: 'currency' },
        { label: 'نرخ کل تخفیف', agg: 'margin', numeratorKey: 'totalDiscount', denominatorKey: 'subtotal', format: 'percent' },
      ],
      rows: salesDiscountFeeRows,
    },

    // ---------- PURCHASES EXTRA ----------
    {
      id: 'purchase_price_variance',
      category: 'purchases',
      title: 'نوسان قیمت خرید کالاها',
      description: 'مقایسه کمترین، میانگین، بیشترین و آخرین قیمت خرید برای شناسایی افزایش هزینه تأمین',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'purchaseCount', label: 'دفعات خرید', type: 'number', suffix: 'بار' },
        { key: 'totalQty', label: 'جمع مقدار', type: 'number', summable: true },
        { key: 'minPrice', label: 'کمترین فی', type: 'currency' },
        { key: 'avgPrice', label: 'میانگین فی', type: 'currency' },
        { key: 'maxPrice', label: 'بیشترین فی', type: 'currency' },
        { key: 'lastPrice', label: 'آخرین فی', type: 'currency' },
        { key: 'changePercent', label: 'تغییر نسبت به اول', type: 'percent' },
        { key: 'spreadPercent', label: 'دامنه نوسان', type: 'percent' },
        { key: 'lastSupplier', label: 'آخرین تأمین‌کننده', type: 'text' },
        {
          key: 'varianceStatus',
          label: 'وضعیت',
          type: 'status',
          statusTones: { 'نوسان شدید': 'red', 'نوسان متوسط': 'amber', باثبات: 'emerald' },
        },
      ],
      quickFilters: [
        {
          key: 'varianceStatus',
          label: 'وضعیت نوسان',
          columnKey: 'varianceStatus',
          options: uniqueOpts(purchaseVarianceRows.map((r) => String(r.varianceStatus))),
        },
      ],
      defaultSort: [{ columnKey: 'spreadPercent', direction: 'desc' }],
      kpis: [
        { label: 'تعداد اقلام بررسی‌شده', agg: 'count', format: 'number' },
        { label: 'میانگین دامنه نوسان', columnKey: 'spreadPercent', agg: 'avg', format: 'percent', tone: 'amber' },
        { label: 'بیشترین درصد نوسان', columnKey: 'spreadPercent', agg: 'max', format: 'percent', tone: 'red' },
      ],
      rows: purchaseVarianceRows,
    },

    // ---------- CONTACTS EXTRA ----------
    {
      id: 'contacts_aging',
      category: 'contacts',
      title: 'سنی‌بندی مطالبات و بدهی‌های اشخاص',
      description: 'تفکیک مانده حساب مشتریان و تأمین‌کنندگان در بازه‌های ۳۰، ۶۰، ۹۰ و بالای ۹۰ روز',
      columns: [
        { key: 'name', label: 'نام شخص', type: 'text' },
        { key: 'phone', label: 'تماس', type: 'text' },
        {
          key: 'side',
          label: 'سمت حساب',
          type: 'status',
          statusTones: { 'بدهکار (مطالبات)': 'teal', 'بستانکار (بدهی)': 'amber' },
        },
        { key: 'totalOpen', label: 'مانده کل باز', type: 'currency', summable: true },
        { key: 'bucket0_30', label: '۰ تا ۳۰ روز', type: 'currency', summable: true },
        { key: 'bucket31_60', label: '۳۱ تا ۶۰ روز', type: 'currency', summable: true },
        { key: 'bucket61_90', label: '۶۱ تا ۹۰ روز', type: 'currency', summable: true },
        { key: 'bucket90Plus', label: 'بالای ۹۰ روز', type: 'currency', summable: true },
        {
          key: 'riskStatus',
          label: 'وضعیت وصول',
          type: 'status',
          statusTones: { 'معوق بحرانی': 'red', 'نیاز به پیگیری': 'amber', هشدار: 'sky', جاری: 'emerald' },
        },
      ],
      quickFilters: [
        {
          key: 'side',
          label: 'سمت حساب',
          columnKey: 'side',
          options: uniqueOpts(contactsAgingRows.map((r) => String(r.side))),
        },
        {
          key: 'riskStatus',
          label: 'وضعیت وصول',
          columnKey: 'riskStatus',
          options: uniqueOpts(contactsAgingRows.map((r) => String(r.riskStatus))),
        },
      ],
      defaultSort: [{ columnKey: 'bucket90Plus', direction: 'desc' }],
      kpis: [
        { label: 'جمع مانده باز', columnKey: 'totalOpen', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'مانده بالای ۹۰ روز', columnKey: 'bucket90Plus', agg: 'sum', format: 'currency', tone: 'red' },
        { label: 'تعداد طرف‌حساب باز', agg: 'count', format: 'number' },
      ],
      rows: contactsAgingRows,
    },

    // ---------- MANAGEMENT EXTRA ----------
    {
      id: 'mgmt_category_pnl',
      category: 'management',
      title: 'سود و زیان و سهم درآمدی دسته‌بندی کالاها',
      description: 'مقایسه فروش، بهای تمام‌شده، سود ناخالص و سهم درآمدی هر گروه کالا',
      columns: [
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'productCount', label: 'تعداد کالا', type: 'number', summable: true },
        { key: 'soldQty', label: 'مقدار فروش', type: 'number', summable: true },
        { key: 'salesAmount', label: 'فروش کل', type: 'currency', summable: true },
        { key: 'costAmount', label: 'بهای تمام‌شده', type: 'currency', summable: true },
        { key: 'grossProfit', label: 'سود ناخالص', type: 'currency', summable: true },
        { key: 'marginPercent', label: 'حاشیه سود', type: 'percent' },
        { key: 'salesShare', label: 'سهم از فروش', type: 'percent' },
      ],
      defaultSort: [{ columnKey: 'grossProfit', direction: 'desc' }],
      kpis: [
        { label: 'جمع فروش کل', columnKey: 'salesAmount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع سود ناخالص', columnKey: 'grossProfit', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'حاشیه سود کل', agg: 'margin', numeratorKey: 'grossProfit', denominatorKey: 'salesAmount', format: 'percent' },
      ],
      rows: categoryRows,
    },
    {
      id: 'mgmt_cashflow_forecast',
      category: 'management',
      title: 'پیش‌بینی جریان نقدینگی ۳۰ روزه',
      description: 'برآورد مانده نقدینگی بر اساس موجودی فعلی صندوق/بانک و سررسید چک‌های در جریان',
      dateColumnKey: 'date',
      columns: [
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'dayOffset', label: 'فاصله زمانی', type: 'number', suffix: 'روز' },
        { key: 'checkCount', label: 'تعداد چک سررسید', type: 'number', summable: true },
        { key: 'inflow', label: 'ورودی (چک دریافتی)', type: 'currency', summable: true },
        { key: 'outflow', label: 'خروجی (چک پرداختی)', type: 'currency', summable: true },
        { key: 'netChange', label: 'تغییر خالص', type: 'currency', summable: true },
        { key: 'projectedBalance', label: 'موجودی پیش‌بینی‌شده', type: 'currency' },
        {
          key: 'balanceStatus',
          label: 'وضعیت نقدینگی',
          type: 'status',
          statusTones: { 'کسری نقدینگی': 'red', 'نیاز به احتیاط': 'amber', مطمئن: 'emerald' },
        },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'asc' }],
      kpis: [
        { label: 'ورودی ۳۰ روزه', columnKey: 'inflow', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'خروجی ۳۰ روزه', columnKey: 'outflow', agg: 'sum', format: 'currency', tone: 'red' },
        { label: 'کمترین مانده پیش‌بینی‌شده', columnKey: 'projectedBalance', agg: 'min', format: 'currency', tone: 'amber' },
      ],
      rows: cashflowForecastRows,
    },

    // ---------- PERFORMANCE REPORTS ----------
    {
      id: 'perf_cashiers',
      category: 'performance',
      title: 'عملکرد صندوقداران و تحویل صندوق',
      description: 'مقایسه فروش، تعداد فاکتور، میانگین سبد خرید، تخفیف‌ها و مغایرت تحویل صندوق هر صندوقدار',
      columns: [
        { key: 'cashierName', label: 'نام صندوقدار', type: 'text' },
        { key: 'shiftCount', label: 'تعداد شیفت', type: 'number', summable: true },
        { key: 'openShifts', label: 'شیفت باز', type: 'number' },
        { key: 'invoiceCount', label: 'تعداد فاکتور', type: 'number', summable: true },
        { key: 'totalSales', label: 'جمع فروش', type: 'currency', summable: true },
        { key: 'avgTicket', label: 'میانگین هر فاکتور', type: 'currency' },
        { key: 'totalDiscount', label: 'جمع تخفیف', type: 'currency', summable: true },
        { key: 'discountRate', label: 'نرخ تخفیف', type: 'percent' },
        { key: 'cashDiff', label: 'مغایرت نقدی', type: 'currency', summable: true },
        { key: 'posDiff', label: 'مغایرت کارتخوان', type: 'currency', summable: true },
        { key: 'totalDiff', label: 'مغایرت کل', type: 'currency', summable: true },
        {
          key: 'controlStatus',
          label: 'وضعیت تحویل',
          type: 'status',
          statusTones: { 'دارای مغایرت': 'red', 'اختلاف جزئی': 'amber', 'تراز کامل': 'emerald' },
        },
      ],
      defaultSort: [{ columnKey: 'totalSales', direction: 'desc' }],
      kpis: [
        { label: 'جمع فروش صندوقداران', columnKey: 'totalSales', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'کل فاکتورهای شیفت', columnKey: 'invoiceCount', agg: 'sum', format: 'number' },
        { label: 'جمع مغایرت‌ها', columnKey: 'totalDiff', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: cashierPerfRows,
    },
    {
      id: 'perf_branches_warehouses',
      category: 'performance',
      title: 'عملکرد شعبه‌ها و انبارها',
      description: 'ارزیابی ارزش موجودی، تعداد کالا، حجم انتقالات ورودی/خروجی و میزان ضایعات هر انبار',
      columns: [
        { key: 'branchName', label: 'شعبه', type: 'text' },
        { key: 'warehouseName', label: 'نام انبار', type: 'text' },
        { key: 'locationCount', label: 'تعداد لوکیشن', type: 'number', summable: true },
        { key: 'skuCount', label: 'تعداد قلم کالا', type: 'number', summable: true },
        { key: 'totalUnits', label: 'مجموع واحد کالا', type: 'number', summable: true },
        { key: 'totalValue', label: 'ارزش موجودی (بهای خرید)', type: 'currency', summable: true },
        { key: 'inboundCount', label: 'انتقال ورودی', type: 'number', summable: true },
        { key: 'outboundCount', label: 'انتقال خروجی', type: 'number', summable: true },
        { key: 'lossValue', label: 'ضایعات / کسری', type: 'currency', summable: true },
      ],
      defaultSort: [{ columnKey: 'totalValue', direction: 'desc' }],
      kpis: [
        { label: 'جمع ارزش انبارها', columnKey: 'totalValue', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'کل انتقالات ورودی', columnKey: 'inboundCount', agg: 'sum', format: 'number' },
        { label: 'جمع ضایعات و کسری', columnKey: 'lossValue', agg: 'sum', format: 'currency', tone: 'red' },
      ],
      rows: whPerfRows,
    },
    {
      id: 'perf_categories',
      category: 'performance',
      title: 'راندمان و گردش دسته‌بندی کالاها',
      description: 'بررسی نسبت گردش موجودی به فروش و سهم هر دسته‌بندی از درآمد فروشگاه',
      columns: [
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'productCount', label: 'تعداد کالا', type: 'number', summable: true },
        { key: 'stockQty', label: 'موجودی فعلی', type: 'number', summable: true },
        { key: 'stockValue', label: 'ارزش موجودی', type: 'currency', summable: true },
        { key: 'soldQty', label: 'مقدار فروش', type: 'number', summable: true },
        { key: 'salesAmount', label: 'مبلغ فروش', type: 'currency', summable: true },
        { key: 'marginPercent', label: 'حاشیه سود', type: 'percent' },
        { key: 'salesShare', label: 'سهم از فروش', type: 'percent' },
        { key: 'turnoverRatio', label: 'نرخ گردش سرمایه', type: 'number', suffix: 'بار' },
      ],
      defaultSort: [{ columnKey: 'turnoverRatio', direction: 'desc' }],
      kpis: [
        { label: 'ارزش کل سرمایه در کالا', columnKey: 'stockValue', agg: 'sum', format: 'currency' },
        { label: 'میانگین حاشیه سود', columnKey: 'marginPercent', agg: 'avg', format: 'percent', tone: 'emerald' },
      ],
      rows: categoryRows,
    },
    {
      id: 'perf_payment_efficiency',
      category: 'performance',
      title: 'راندمان روش‌های پرداخت و وصول',
      description: 'توزیع مبالغ و تعداد تراکنش‌ها به تفکیک نقدی، کارتخوان، کارت‌به‌کارت، چک و تهاتر',
      columns: [
        { key: 'methodLabel', label: 'روش پرداخت', type: 'text' },
        { key: 'invoiceLineCount', label: 'دفعات تسویه فاکتور', type: 'number', summable: true },
        { key: 'receiptTxCount', label: 'اسناد دریافتی خزانه', type: 'number', summable: true },
        { key: 'totalAmount', label: 'جمع مبلغ', type: 'currency', summable: true },
        { key: 'avgAmount', label: 'میانگین هر تراکنش', type: 'currency' },
        { key: 'sharePercent', label: 'سهم از کل', type: 'percent' },
      ],
      defaultSort: [{ columnKey: 'totalAmount', direction: 'desc' }],
      kpis: [
        { label: 'جمع کل تسویه‌ها', columnKey: 'totalAmount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'کل دفعات تسویه', columnKey: 'invoiceLineCount', agg: 'sum', format: 'number' },
      ],
      rows: paymentPerfRows,
    },
    {
      id: 'perf_daily_tempo',
      category: 'performance',
      title: 'ریتم و اوج فروش بر اساس روزهای هفته',
      description: 'شناسایی پرمشتری‌ترین و کم‌فروش‌ترین روزهای هفته برای برنامه‌ریزی نیرو و موجودی',
      columns: [
        { key: 'weekday', label: 'روز هفته', type: 'text' },
        { key: 'invoiceCount', label: 'تعداد فاکتور', type: 'number', summable: true },
        { key: 'totalSales', label: 'جمع فروش', type: 'currency', summable: true },
        { key: 'grossProfit', label: 'سود ناخالص', type: 'currency', summable: true },
        { key: 'avgBasket', label: 'میانگین سبد خرید', type: 'currency' },
        { key: 'totalDiscount', label: 'تخفیفات', type: 'currency', summable: true },
        { key: 'sharePercent', label: 'سهم از فروش', type: 'percent' },
      ],
      defaultSort: [{ columnKey: 'totalSales', direction: 'desc' }],
      kpis: [
        { label: 'جمع کل فروش', columnKey: 'totalSales', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'اوج فروش یک روز هفته', columnKey: 'totalSales', agg: 'max', format: 'currency', tone: 'emerald' },
      ],
      rows: weekdayRows,
    },

    // ---------- SMART / ANALYTICAL REPORTS ----------
    {
      id: 'smart_alerts_digest',
      category: 'smart',
      title: 'خلاصه هوشمند هشدارها و اقدام‌های اولویت‌دار',
      description: 'جمع‌بندی هوشمند مهم‌ترین ریسک‌ها و فرصت‌های فروشگاه بر اساس امتیاز اولویت',
      columns: [
        { key: 'score', label: 'امتیاز اولویت', type: 'number', suffix: 'از ۱۰۰' },
        { key: 'category', label: 'حوزه', type: 'text' },
        {
          key: 'severity',
          label: 'سطح اهمیت',
          type: 'status',
          statusTones: { بحرانی: 'red', هشدار: 'amber', اطلاع: 'sky' },
        },
        { key: 'title', label: 'شرح هشدار هوشمند', type: 'text' },
        { key: 'impactAmount', label: 'اثر مالی برآوردی', type: 'currency', summable: true },
        { key: 'recommendation', label: 'پیشنهاد اقدام عملی', type: 'text' },
      ],
      defaultSort: [{ columnKey: 'score', direction: 'desc' }],
      kpis: [
        { label: 'تعداد هشدارها', agg: 'count', format: 'number' },
        { label: 'جمع اثر مالی برآوردی', columnKey: 'impactAmount', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: alertRows,
    },
    {
      id: 'smart_restock_forecast',
      category: 'smart',
      title: 'پیش‌بینی هوشمند نیاز به تأمین و سفارش خرید',
      description: 'محاسبه نرخ مصرف روزانه، روزهای باقی‌مانده تا اتمام موجودی و تعداد پیشنهادی سفارش برای ۳۰ روز آینده',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته', type: 'text' },
        { key: 'currentStock', label: 'موجودی فعلی', type: 'number', summable: true },
        { key: 'soldQty', label: 'مصرف دوره', type: 'number', summable: true },
        { key: 'dailyVelocity', label: 'مصرف روزانه', type: 'number' },
        { key: 'daysRemaining', label: 'روز تا اتمام', type: 'number', suffix: 'روز' },
        { key: 'suggestedOrderQty', label: 'تعداد پیشنهادی سفارش', type: 'number', summable: true },
        { key: 'estimatedOrderCost', label: 'برآورد هزینه خرید', type: 'currency', summable: true },
        {
          key: 'priority',
          label: 'اولویت خرید',
          type: 'status',
          statusTones: {
            'فوری — تمام‌شده': 'red',
            فوری: 'red',
            'نزدیک به سفارش': 'amber',
            'بدون مصرف / راکد': 'slate',
            'موجودی کافی': 'emerald',
          },
        },
      ],
      quickFilters: [
        {
          key: 'priority',
          label: 'اولویت خرید',
          columnKey: 'priority',
          options: uniqueOpts(restockForecastRows.map((r) => String(r.priority))),
        },
      ],
      defaultSort: [{ columnKey: 'estimatedOrderCost', direction: 'desc' }],
      kpis: [
        { label: 'جمع تعداد پیشنهادی سفارش', columnKey: 'suggestedOrderQty', agg: 'sum', format: 'number' },
        { label: 'برآورد سرمایه موردنیاز خرید', columnKey: 'estimatedOrderCost', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: restockForecastRows,
    },
    {
      id: 'smart_customer_rfm',
      category: 'smart',
      title: 'تحلیل هوشمند مشتریان (RFM و ریسک ریزش)',
      description: 'بخش‌بندی مشتریان بر اساس تازگی خرید، تکرار و ارزش ریالی برای هدف‌گذاری فروش و حفظ مشتری',
      columns: [
        { key: 'customerName', label: 'نام مشتری', type: 'text' },
        { key: 'phone', label: 'تماس', type: 'text' },
        { key: 'lastPurchaseDate', label: 'آخرین خرید', type: 'date' },
        { key: 'recencyDays', label: 'روز از آخرین خرید', type: 'number', suffix: 'روز' },
        { key: 'orderCount', label: 'تعداد سفارش', type: 'number', summable: true },
        { key: 'totalSpent', label: 'ارزش کل خرید', type: 'currency', summable: true },
        { key: 'avgOrder', label: 'میانگین سفارش', type: 'currency' },
        { key: 'rfmScore', label: 'امتیاز هوشمند', type: 'number', suffix: 'از ۱۰۰' },
        {
          key: 'segment',
          label: 'رده مشتری',
          type: 'status',
          statusTones: {
            'مشتری VIP': 'emerald',
            وفادار: 'teal',
            'در معرض ریزش': 'red',
            غیرفعال: 'slate',
            'مشتری جدید / عادی': 'sky',
          },
        },
        { key: 'nextAction', label: 'پیشنهاد اقدام', type: 'text' },
      ],
      quickFilters: [
        {
          key: 'segment',
          label: 'رده مشتری',
          columnKey: 'segment',
          options: uniqueOpts(rfmRows.map((r) => String(r.segment))),
        },
      ],
      defaultSort: [{ columnKey: 'rfmScore', direction: 'desc' }],
      kpis: [
        { label: 'تعداد مشتریان تحلیل‌شده', agg: 'count', format: 'number' },
        { label: 'جمع خرید مشتریان', columnKey: 'totalSpent', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'میانگین امتیاز وفاداری', columnKey: 'rfmScore', agg: 'avg', format: 'number', tone: 'emerald' },
      ],
      rows: rfmRows,
    },
    {
      id: 'smart_anomalies',
      category: 'smart',
      title: 'کشف هوشمند ناهنجاری‌ها و ریسک‌های مالی',
      description: 'شناسایی خودکار تخفیف‌های غیرمعمول، فروش زیر خرید، موجودی منفی، چک‌های برگشتی و جهش قیمت خرید',
      dateColumnKey: 'date',
      columns: [
        { key: 'anomalyType', label: 'نوع ناهنجاری', type: 'text' },
        {
          key: 'severity',
          label: 'شدت',
          type: 'status',
          statusTones: { بحرانی: 'red', هشدار: 'amber' },
        },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'reference', label: 'مرجع', type: 'text' },
        { key: 'entity', label: 'شخص / کالا', type: 'text' },
        { key: 'amount', label: 'مبلغ اثر / اختلاف', type: 'currency', summable: true },
        { key: 'detail', label: 'توضیح تشخیص هوشمند', type: 'text' },
      ],
      quickFilters: [
        {
          key: 'anomalyType',
          label: 'نوع ناهنجاری',
          columnKey: 'anomalyType',
          options: uniqueOpts(anomalyRows.map((r) => String(r.anomalyType))),
        },
        {
          key: 'severity',
          label: 'شدت',
          columnKey: 'severity',
          options: uniqueOpts(anomalyRows.map((r) => String(r.severity))),
        },
      ],
      defaultSort: [{ columnKey: 'amount', direction: 'desc' }],
      kpis: [
        { label: 'تعداد ناهنجاری‌ها', agg: 'count', format: 'number', tone: 'red' },
        { label: 'جمع مبالغ درگیر', columnKey: 'amount', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: anomalyRows,
    },
    {
      id: 'smart_profit_opportunities',
      category: 'smart',
      title: 'پیشنهادهای هوشمند بهبود سود و قیمت‌گذاری',
      description: 'شناسایی کالاهای پرفروش کم‌حاشیه، سرمایه‌های راکد و شبیه‌سازی افزایش ۵ درصدی قیمت فروش',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته', type: 'text' },
        { key: 'soldQty', label: 'تعداد فروش', type: 'number', summable: true },
        { key: 'revenue', label: 'درآمد فروش', type: 'currency', summable: true },
        { key: 'currentMargin', label: 'حاشیه سود فعلی', type: 'percent' },
        { key: 'capitalLocked', label: 'سرمایه در موجودی', type: 'currency', summable: true },
        { key: 'extraProfitIfPlus5', label: 'سود اضافی با +۵٪ قیمت', type: 'currency', summable: true },
        {
          key: 'opportunity',
          label: 'توصیه هوشمند',
          type: 'status',
          statusTones: {
            'اصلاح قیمت (گردش بالا، سود کم)': 'amber',
            'آزادسازی سرمایه راکد (جشنواره/تخفیف)': 'red',
            'کالای طلایی (تقویت موجودی)': 'emerald',
            مطلوب: 'slate',
          },
        },
      ],
      quickFilters: [
        {
          key: 'opportunity',
          label: 'توصیه هوشمند',
          columnKey: 'opportunity',
          options: uniqueOpts(profitOppRows.map((r) => String(r.opportunity))),
        },
      ],
      defaultSort: [{ columnKey: 'extraProfitIfPlus5', direction: 'desc' }],
      kpis: [
        { label: 'پتانسیل سود اضافی (+۵٪)', columnKey: 'extraProfitIfPlus5', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'سرمایه قفل‌شده در کالا', columnKey: 'capitalLocked', agg: 'sum', format: 'currency' },
      ],
      rows: profitOppRows,
    },
    {
      id: 'smart_cashflow_risk',
      category: 'smart',
      title: 'تحلیل هوشمند ریسک نقدینگی و چک‌های در جریان',
      description: 'پایش چک‌های نزدیک به سررسید، سررسیدگذشته و اثر خالص آن‌ها روی نقدینگی فروشگاه',
      dateColumnKey: 'dueDate',
      columns: [
        { key: 'serialNumber', label: 'شماره چک', type: 'text', linkKind: 'check' },
        {
          key: 'type',
          label: 'نوع چک',
          type: 'status',
          statusTones: { دریافتی: 'emerald', پرداختی: 'amber' },
        },
        { key: 'contactName', label: 'طرف‌حساب', type: 'text' },
        { key: 'bankName', label: 'بانک', type: 'text' },
        { key: 'dueDate', label: 'سررسید', type: 'date' },
        { key: 'daysToDue', label: 'روز تا سررسید', type: 'number', suffix: 'روز' },
        { key: 'amount', label: 'مبلغ چک', type: 'currency', summable: true },
        { key: 'directionImpact', label: 'اثر بر نقدینگی', type: 'currency', summable: true },
        {
          key: 'riskLevel',
          label: 'وضعیت ریسک',
          type: 'status',
          statusTones: {
            'سررسید گذشته': 'red',
            'بسیار نزدیک (۷ روز)': 'red',
            'نزدیک (۳۰ روز)': 'amber',
            آتی: 'emerald',
          },
        },
      ],
      quickFilters: [
        {
          key: 'riskLevel',
          label: 'وضعیت ریسک',
          columnKey: 'riskLevel',
          options: uniqueOpts(cashflowRiskRows.map((r) => String(r.riskLevel))),
        },
        {
          key: 'type',
          label: 'نوع چک',
          columnKey: 'type',
          options: [
            { value: 'دریافتی', label: 'دریافتی' },
            { value: 'پرداختی', label: 'پرداختی' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'daysToDue', direction: 'asc' }],
      kpis: [
        { label: 'تعداد چک‌های در جریان', agg: 'count', format: 'number' },
        { label: 'اثر خالص بر نقدینگی', columnKey: 'directionImpact', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: cashflowRiskRows,
    },
  ];
}
