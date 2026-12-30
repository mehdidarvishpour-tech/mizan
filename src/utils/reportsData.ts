import type {
  BuilderDataSourceId,
  BuiltInReportDef,
  ReportColumn,
  ReportRow,
} from '../types/reports';
import type {
  AccountCategory,
  AccountLevel,
  JournalVoucherSource,
  ReportCategory,
  SalesScreenMode,
  StoreState,
} from '../types/store';
import {
  computeContactBalance,
  computeTreasurySummary,
  formatTimeFa,
  getInvoiceSettlementStatus,
  getMovementTypeLabel,
  getPaymentMethodLabel,
  getRoleLabel,
  todayISODate,
} from './format';
import { getCheckStatusLabel } from './checkLabels';
import { buildProductControlReports } from './productControlReports';
import { buildExtendedReports } from './extendedReports';
import { getReportableStoreState, subtractExactMoney, sumExactMoney } from './reportDataFilter';
import {
  computeProductUnitCostByMethod,
  resolveWarehouseValuationMethod,
  VALUATION_METHOD_META,
} from './inventoryValuation';
import { resolveProductWarehouse } from './warehouse';

export const REPORT_CATEGORY_META: Record<
  ReportCategory,
  { label: string; shortLabel: string; description: string }
> = {
  sales: {
    label: 'گزارش‌های فروش',
    shortLabel: 'فروش',
    description: 'دفتر فاکتورهای فروش، تحلیل فروش به تفکیک کالا، مشتری، اقلام و روش‌های تسویه',
  },
  purchases: {
    label: 'گزارش‌های خرید',
    shortLabel: 'خرید',
    description: 'دفتر فاکتورهای خرید، خرید به تفکیک کالا، تأمین‌کننده و ریز اقلام خریداری‌شده',
  },
  products: {
    label: 'گزارش‌های جامع و کنترلی کالاها',
    shortLabel: 'کالا و انبار',
    description: 'ارزش‌گذاری، نقطه سفارش، تحلیل ABC و راکدها، سودآوری، توزیع در شعب/لوکیشن‌ها و ممیزی کالا',
  },
  contacts: {
    label: 'گزارش‌های اشخاص',
    shortLabel: 'اشخاص',
    description: 'مانده حساب طرف‌حساب‌ها، لیست بدهکاران و بستانکاران و گردش فعالیت اشخاص',
  },
  accounting: {
    label: 'گزارش‌های حسابداری',
    shortLabel: 'حسابداری',
    description: 'دفتر روزنامه، دفتر اسناد حسابداری، تراز آزمایشی ۴ ستونی و گردش حساب‌های کدینگ',
  },
  tax: {
    label: 'گزارش‌های مالیاتی و دفاتر الکترونیک',
    shortLabel: 'مالیات و دفاتر',
    description: 'دفاتر روزنامه، کل و معین الکترونیک، معاملات فصلی (۱۶۹ مکرر)، ارزش افزوده و سامانه مودیان',
  },
  performance: {
    label: 'گزارش‌های عملکردی',
    shortLabel: 'عملکردی',
    description: 'عملکرد صندوقداران و شیفت‌ها، شعبه‌ها و انبارها، گردش دسته‌بندی‌ها، روش‌های پرداخت و اوج فروش روزانه',
  },
  management: {
    label: 'گزارش‌های مدیریتی',
    shortLabel: 'مدیریتی',
    description: 'سود و زیان روزانه و دسته‌بندی، سودآوری کالاها، شاخص‌های کلیدی (KPI)، مقایسه ماهانه و پیش‌بینی نقدینگی',
  },
  smart: {
    label: 'گزارش‌های هوشمند و تحلیلی',
    shortLabel: 'هوشمند',
    description: 'کشف خودکار ناهنجاری‌ها، پیش‌بینی نیاز خرید، تحلیل مشتریان (RFM)، پیشنهادهای بهبود سود و هشدارهای اولویت‌دار',
  },
  other: {
    label: 'سایر گزارش‌ها',
    shortLabel: 'سایر',
    description: 'موجودی و ارزش‌گذاری انبار، کالاهای کمبود، کاردکس، خزانه‌داری و گزارش جامع چک‌ها',
  },
  builder: {
    label: 'گزارش‌ساز پیشرفته',
    shortLabel: 'گزارش‌ساز',
    description: 'ساخت گزارش دلخواه با انتخاب منبع داده، ستون‌ها، گروه‌بندی، شروط فیلتر و مرتب‌سازی',
  },
};

const SCREEN_MODE_LABELS: Record<SalesScreenMode, string> = {
  simple: 'فروش ساده',
  restaurant: 'رستورانی',
  hypermarket: 'هایپرمارکتی',
};

const JOURNAL_SOURCE_SHORT: Record<JournalVoucherSource, string> = {
  sale_invoice: 'فاکتور فروش',
  purchase_invoice: 'فاکتور خرید',
  sale_return: 'برگشت از فروش',
  purchase_return: 'برگشت از خرید',
  receipt: 'دریافت وجه',
  payment: 'پرداخت وجه',
  check: 'عملیات چک',
  stock_adjustment: 'تعدیل انبار',
  manual: 'دستی',
};

const ACCOUNT_LEVEL_LABELS: Record<AccountLevel, string> = {
  group: 'گروه',
  general: 'کل',
  subsidiary: 'معین',
  detail1: 'تفصیلی ۱',
  detail2: 'تفصیلی ۲',
  detail3: 'تفصیلی ۳',
};

const ACCOUNT_CATEGORY_LABELS: Record<AccountCategory, string> = {
  asset: 'دارایی',
  liability: 'بدهی',
  equity: 'حقوق صاحبان سهام',
  revenue: 'درآمد',
  expense: 'هزینه',
};

const ACCOUNT_NATURE_LABELS: Record<'debit' | 'credit' | 'both', string> = {
  debit: 'بدهکار',
  credit: 'بستانکار',
  both: 'دوگانه',
};

const SETTLEMENT_TONES: Record<string, 'emerald' | 'amber' | 'red'> = {
  'تسویه شده': 'emerald',
  'تسویه جزئی': 'amber',
  'نسیه (پرداخت نشده)': 'red',
};

const BALANCE_TONES: Record<string, 'emerald' | 'amber' | 'red' | 'slate'> = {
  'بدهکار': 'amber',
  'بستانکار': 'sky' as 'emerald', // overridden below
  'تسویه': 'emerald',
};

function jalaliMonthKey(isoDate: string): { key: string; label: string } {
  if (!isoDate) return { key: '0000-00', label: 'نامشخص' };
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return { key: isoDate, label: isoDate };
  const dateObj = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  try {
    const yearMonth = new Intl.DateTimeFormat('en-US-u-ca-persian', {
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(dateObj);
    const y = yearMonth.find((p) => p.type === 'year')?.value ?? '1405';
    const m = (yearMonth.find((p) => p.type === 'month')?.value ?? '01').padStart(2, '0');
    const label = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: 'long',
    }).format(dateObj);
    return { key: `${y}-${m}`, label };
  } catch {
    return { key: isoDate.slice(0, 7), label: isoDate.slice(0, 7) };
  }
}

function diffDaysISO(fromISO: string, toISO: string): number {
  const a = new Date(`${fromISO.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${toISO.slice(0, 10)}T12:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function uniqueOptions(values: (string | undefined | null)[]) {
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

export function buildAllBuiltInReports(rawState: StoreState): BuiltInReportDef[] {
  const { state } = getReportableStoreState(rawState);
  const today = todayISODate();
  const productById = new Map(state.products.map((p) => [p.id, p]));
  const contactById = new Map(state.contacts.map((c) => [c.id, c]));
  const salesInvoices = state.invoices.filter((i) => i.type === 'sale');
  const purchaseInvoices = state.invoices.filter((i) => i.type === 'purchase');

  const activeJournalVouchers = state.journalVouchers.filter((v) => !v.isHidden);
  const hiddenVoucherIds = new Set(
    state.journalVouchers.filter((v) => v.isHidden).map((v) => v.id)
  );

  const voucherByInvoiceId = new Map<string, { id: string; number: string }>();
  for (const v of activeJournalVouchers) {
    if (v.linkedInvoiceId) {
      voucherByInvoiceId.set(v.linkedInvoiceId, { id: v.id, number: v.voucherNumber });
    }
  }

  // ==================== 1. SALES REPORTS ====================
  const salesInvoiceRows: ReportRow[] = salesInvoices.map((inv) => {
    const status = getInvoiceSettlementStatus(inv);
    const extraFees =
      (inv.serviceFee ?? 0) + (inv.hourlyFee ?? 0) + (inv.packagingFee ?? 0) + (inv.deliveryFee ?? 0);
    const voucherRef =
      inv.journalVoucherId && !hiddenVoucherIds.has(inv.journalVoucherId)
        ? { id: inv.journalVoucherId, number: inv.journalVoucherNumber ?? '' }
        : voucherByInvoiceId.get(inv.id);
    const cost = inv.items.reduce((s, it) => s + it.unitCost * it.quantity, 0);
    const profit = inv.totalAmount - cost;
    return {
      __id: inv.id,
      __invoiceId: inv.id,
      __voucherId: voucherRef?.id,
      invoiceNumber: inv.invoiceNumber,
      date: inv.date,
      time: formatTimeFa(inv.createdAt, true),
      contactName: inv.contactName,
      screenMode: SCREEN_MODE_LABELS[inv.screenMode ?? 'simple'],
      itemCount: inv.items.length,
      subtotal: inv.subtotal,
      discount: inv.discount,
      taxAmount: inv.taxAmount,
      extraFees,
      totalAmount: inv.totalAmount,
      cost,
      profit,
      paidAmount: inv.paidAmount,
      remaining: status.remaining,
      status: status.label,
      paymentMethod: inv.paymentMethod ? getPaymentMethodLabel(inv.paymentMethod) : 'چندگانه / نسیه',
      voucherNumber: voucherRef?.number || '',
      notes: inv.notes || '',
    };
  });

  // Sales by product
  const salesProdMap = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      category: string;
      unit: string;
      qty: number;
      revenue: number;
      cost: number;
      discount: number;
      invoiceIds: Set<string>;
    }
  >();
  for (const inv of salesInvoices) {
    for (const it of inv.items) {
      const prod = productById.get(it.productId);
      const existing = salesProdMap.get(it.productId) ?? {
        productId: it.productId,
        sku: it.sku || prod?.sku || '—',
        name: it.productName,
        category: prod?.category || 'بدون دسته‌بندی',
        unit: it.unit,
        qty: 0,
        revenue: 0,
        cost: 0,
        discount: 0,
        invoiceIds: new Set<string>(),
      };
      existing.qty += it.quantity;
      existing.revenue += it.lineTotal;
      existing.cost += it.unitCost * it.quantity;
      existing.discount += it.lineDiscount;
      existing.invoiceIds.add(inv.id);
      salesProdMap.set(it.productId, existing);
    }
  }
  const salesByProductRows: ReportRow[] = Array.from(salesProdMap.values()).map((r) => {
    const profit = r.revenue - r.cost;
    const margin = r.revenue > 0 ? (profit / r.revenue) * 100 : 0;
    return {
      __id: r.productId,
      __productId: r.productId,
      sku: r.sku,
      productName: r.name,
      category: r.category,
      unit: r.unit,
      quantity: r.qty,
      invoiceCount: r.invoiceIds.size,
      discount: r.discount,
      revenue: r.revenue,
      cost: r.cost,
      profit,
      margin,
    };
  });

  // Sales by contact
  const salesContactMap = new Map<
    string,
    {
      contactId: string;
      code: string;
      name: string;
      phone: string;
      count: number;
      total: number;
      discount: number;
      paid: number;
      remaining: number;
      lastDate: string;
    }
  >();
  for (const inv of salesInvoices) {
    const c = contactById.get(inv.contactId);
    const existing = salesContactMap.get(inv.contactId) ?? {
      contactId: inv.contactId,
      code: c?.code || '—',
      name: inv.contactName,
      phone: c?.phone || '—',
      count: 0,
      total: 0,
      discount: 0,
      paid: 0,
      remaining: 0,
      lastDate: inv.date,
    };
    existing.count += 1;
    existing.total += inv.totalAmount;
    existing.discount += inv.discount;
    existing.paid += inv.paidAmount;
    existing.remaining += Math.max(0, inv.totalAmount - inv.paidAmount);
    if (inv.date > existing.lastDate) existing.lastDate = inv.date;
    salesContactMap.set(inv.contactId, existing);
  }
  const salesByContactRows: ReportRow[] = Array.from(salesContactMap.values()).map((r) => ({
    __id: r.contactId,
    __contactId: r.contactId,
    code: r.code,
    contactName: r.name,
    phone: r.phone,
    invoiceCount: r.count,
    totalAmount: r.total,
    discount: r.discount,
    avgInvoice: r.count > 0 ? r.total / r.count : 0,
    paidAmount: r.paid,
    remaining: r.remaining,
    lastDate: r.lastDate,
  }));

  // Sales line items
  const salesItemRows: ReportRow[] = [];
  for (const inv of salesInvoices) {
    inv.items.forEach((it, idx) => {
      const prod = productById.get(it.productId);
      const cost = it.unitCost * it.quantity;
      const profit = it.lineTotal - cost;
      salesItemRows.push({
        __id: `${inv.id}-${idx}`,
        __invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        date: inv.date,
        contactName: inv.contactName,
        sku: it.sku || prod?.sku || '—',
        productName: it.productName,
        category: prod?.category || 'بدون دسته‌بندی',
        size: it.size || '—',
        color: it.color || '—',
        serialNumbers: it.serialNumbers?.length ? it.serialNumbers.join('، ') : '—',
        unit: it.unit,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        unitCost: it.unitCost,
        lineDiscount: it.lineDiscount,
        lineTotal: it.lineTotal,
        profit,
      });
    });
  }

  // Sales by payment method
  const methodAgg = new Map<string, { count: number; amount: number }>();
  let totalSettledByMethod = 0;
  for (const inv of salesInvoices) {
    if (inv.settlementLines && inv.settlementLines.length > 0) {
      for (const sl of inv.settlementLines) {
        const label = getPaymentMethodLabel(sl.method);
        const cur = methodAgg.get(label) ?? { count: 0, amount: 0 };
        cur.count += 1;
        cur.amount += sl.amount;
        methodAgg.set(label, cur);
        totalSettledByMethod += sl.amount;
      }
    } else if (inv.paidAmount > 0) {
      const label = inv.paymentMethod ? getPaymentMethodLabel(inv.paymentMethod) : 'نقدی / نامشخص';
      const cur = methodAgg.get(label) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += inv.paidAmount;
      methodAgg.set(label, cur);
      totalSettledByMethod += inv.paidAmount;
    }
    const rem = Math.max(0, inv.totalAmount - inv.paidAmount);
    if (rem > 0) {
      const label = 'نسیه (تسویه نشده)';
      const cur = methodAgg.get(label) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += rem;
      methodAgg.set(label, cur);
      totalSettledByMethod += rem;
    }
  }
  const salesByMethodRows: ReportRow[] = Array.from(methodAgg.entries()).map(([method, data]) => ({
    __id: method,
    method,
    count: data.count,
    amount: data.amount,
    share: totalSettledByMethod > 0 ? (data.amount / totalSettledByMethod) * 100 : 0,
  }));

  // ==================== 2. PURCHASE REPORTS ====================
  const purchaseInvoiceRows: ReportRow[] = purchaseInvoices.map((inv) => {
    const status = getInvoiceSettlementStatus(inv);
    const voucherRef =
      inv.journalVoucherId && !hiddenVoucherIds.has(inv.journalVoucherId)
        ? { id: inv.journalVoucherId, number: inv.journalVoucherNumber ?? '' }
        : voucherByInvoiceId.get(inv.id);
    return {
      __id: inv.id,
      __invoiceId: inv.id,
      __voucherId: voucherRef?.id,
      invoiceNumber: inv.invoiceNumber,
      date: inv.date,
      time: formatTimeFa(inv.createdAt, true),
      contactName: inv.contactName,
      itemCount: inv.items.length,
      subtotal: inv.subtotal,
      discount: inv.discount,
      taxAmount: inv.taxAmount,
      totalAmount: inv.totalAmount,
      paidAmount: inv.paidAmount,
      remaining: status.remaining,
      status: status.label,
      paymentMethod: inv.paymentMethod ? getPaymentMethodLabel(inv.paymentMethod) : 'چندگانه / نسیه',
      voucherNumber: voucherRef?.number || '',
      notes: inv.notes || '',
    };
  });

  // Purchase by product
  const purProdMap = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      category: string;
      unit: string;
      qty: number;
      total: number;
      lastPrice: number;
      lastDate: string;
      invoiceIds: Set<string>;
    }
  >();
  for (const inv of purchaseInvoices) {
    for (const it of inv.items) {
      const prod = productById.get(it.productId);
      const cur = purProdMap.get(it.productId) ?? {
        productId: it.productId,
        sku: it.sku || prod?.sku || '—',
        name: it.productName,
        category: prod?.category || 'بدون دسته‌بندی',
        unit: it.unit,
        qty: 0,
        total: 0,
        lastPrice: it.unitPrice,
        lastDate: inv.date,
        invoiceIds: new Set<string>(),
      };
      cur.qty += it.quantity;
      cur.total += it.lineTotal;
      if (inv.date >= cur.lastDate) {
        cur.lastDate = inv.date;
        cur.lastPrice = it.unitPrice;
      }
      cur.invoiceIds.add(inv.id);
      purProdMap.set(it.productId, cur);
    }
  }
  const purchaseByProductRows: ReportRow[] = Array.from(purProdMap.values()).map((r) => ({
    __id: r.productId,
    __productId: r.productId,
    sku: r.sku,
    productName: r.name,
    category: r.category,
    unit: r.unit,
    quantity: r.qty,
    invoiceCount: r.invoiceIds.size,
    totalAmount: r.total,
    avgPrice: r.qty > 0 ? r.total / r.qty : 0,
    lastPrice: r.lastPrice,
    currentStock: productById.get(r.productId)?.stock ?? 0,
  }));

  // Purchase by supplier
  const purContactMap = new Map<
    string,
    {
      contactId: string;
      code: string;
      name: string;
      phone: string;
      count: number;
      total: number;
      discount: number;
      paid: number;
      remaining: number;
      lastDate: string;
    }
  >();
  for (const inv of purchaseInvoices) {
    const c = contactById.get(inv.contactId);
    const cur = purContactMap.get(inv.contactId) ?? {
      contactId: inv.contactId,
      code: c?.code || '—',
      name: inv.contactName,
      phone: c?.phone || '—',
      count: 0,
      total: 0,
      discount: 0,
      paid: 0,
      remaining: 0,
      lastDate: inv.date,
    };
    cur.count += 1;
    cur.total += inv.totalAmount;
    cur.discount += inv.discount;
    cur.paid += inv.paidAmount;
    cur.remaining += Math.max(0, inv.totalAmount - inv.paidAmount);
    if (inv.date > cur.lastDate) cur.lastDate = inv.date;
    purContactMap.set(inv.contactId, cur);
  }
  const purchaseByContactRows: ReportRow[] = Array.from(purContactMap.values()).map((r) => ({
    __id: r.contactId,
    __contactId: r.contactId,
    code: r.code,
    contactName: r.name,
    phone: r.phone,
    invoiceCount: r.count,
    totalAmount: r.total,
    discount: r.discount,
    avgInvoice: r.count > 0 ? r.total / r.count : 0,
    paidAmount: r.paid,
    remaining: r.remaining,
    lastDate: r.lastDate,
  }));

  // Purchase items
  const purchaseItemRows: ReportRow[] = [];
  for (const inv of purchaseInvoices) {
    inv.items.forEach((it, idx) => {
      const prod = productById.get(it.productId);
      purchaseItemRows.push({
        __id: `${inv.id}-${idx}`,
        __invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        date: inv.date,
        contactName: inv.contactName,
        sku: it.sku || prod?.sku || '—',
        productName: it.productName,
        category: prod?.category || 'بدون دسته‌بندی',
        size: it.size || '—',
        color: it.color || '—',
        serialNumbers: it.serialNumbers?.length ? it.serialNumbers.join('، ') : '—',
        unit: it.unit,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        lineDiscount: it.lineDiscount,
        lineTotal: it.lineTotal,
      });
    });
  }

  // ==================== 3. CONTACTS REPORTS ====================
  const contactStats = state.contacts.map((c) => {
    const cSales = salesInvoices.filter((i) => i.contactId === c.id);
    const cPurchases = purchaseInvoices.filter((i) => i.contactId === c.id);
    const cTxs = state.transactions.filter((t) => t.contactId === c.id);
    const cChecks = state.checks.filter((ch) => ch.contactId === c.id);

    const salesTotal = cSales.reduce((s, i) => s + i.totalAmount, 0);
    const purchaseTotal = cPurchases.reduce((s, i) => s + i.totalAmount, 0);
    const receiptsTotal = cTxs
      .filter((t) => t.type === 'receipt')
      .reduce((s, t) => s + t.amount, 0);
    const paymentsTotal = cTxs
      .filter((t) => t.type === 'payment')
      .reduce((s, t) => s + t.amount, 0);

    const totalDebit = (c.openingBalance > 0 ? c.openingBalance : 0) + salesTotal + paymentsTotal;
    const totalCredit =
      (c.openingBalance < 0 ? Math.abs(c.openingBalance) : 0) + purchaseTotal + receiptsTotal;
    const balance = computeContactBalance(c, state.invoices, state.transactions);

    const openSales = cSales.filter((i) => i.totalAmount - i.paidAmount > 0);
    const openPurchases = cPurchases.filter((i) => i.totalAmount - i.paidAmount > 0);
    const oldestOpenSale = openSales.sort((a, b) => a.date.localeCompare(b.date))[0];
    const oldestOpenPurchase = openPurchases.sort((a, b) => a.date.localeCompare(b.date))[0];

    const dates = [
      ...cSales.map((i) => i.date),
      ...cPurchases.map((i) => i.date),
      ...cTxs.map((t) => t.date),
    ].sort();
    const lastActivityDate = dates[dates.length - 1] ?? '';

    return {
      c,
      salesCount: cSales.length,
      purchaseCount: cPurchases.length,
      txCount: cTxs.length,
      checkCount: cChecks.length,
      salesTotal,
      purchaseTotal,
      receiptsTotal,
      paymentsTotal,
      totalDebit,
      totalCredit,
      balance,
      openSalesCount: openSales.length,
      openPurchasesCount: openPurchases.length,
      oldestOpenSale,
      oldestOpenPurchase,
      lastActivityDate,
    };
  });

  const contactsBalanceRows: ReportRow[] = contactStats.map((s) => ({
    __id: s.c.id,
    __contactId: s.c.id,
    code: s.c.code,
    name: s.c.name,
    role: getRoleLabel(s.c.role),
    phone: s.c.phone || '—',
    openingBalance: s.c.openingBalance,
    totalDebit: s.totalDebit,
    totalCredit: s.totalCredit,
    balance: s.balance,
    absBalance: Math.abs(s.balance),
    status: s.balance > 0 ? 'بدهکار' : s.balance < 0 ? 'بستانکار' : 'تسویه',
    lastActivityDate: s.lastActivityDate,
  }));

  const debtorsRows: ReportRow[] = contactStats
    .filter((s) => s.balance > 0)
    .map((s) => ({
      __id: s.c.id,
      __contactId: s.c.id,
      code: s.c.code,
      name: s.c.name,
      phone: s.c.phone || '—',
      salesTotal: s.salesTotal,
      receiptsTotal: s.receiptsTotal,
      debtAmount: s.balance,
      openSalesCount: s.openSalesCount,
      oldestInvoiceNumber: s.oldestOpenSale?.invoiceNumber || '—',
      oldestInvoiceDate: s.oldestOpenSale?.date || '',
      ageDays: s.oldestOpenSale ? Math.max(0, diffDaysISO(s.oldestOpenSale.date, today)) : 0,
    }));

  const creditorsRows: ReportRow[] = contactStats
    .filter((s) => s.balance < 0)
    .map((s) => ({
      __id: s.c.id,
      __contactId: s.c.id,
      code: s.c.code,
      name: s.c.name,
      phone: s.c.phone || '—',
      purchaseTotal: s.purchaseTotal,
      paymentsTotal: s.paymentsTotal,
      creditAmount: Math.abs(s.balance),
      openPurchasesCount: s.openPurchasesCount,
      oldestInvoiceNumber: s.oldestOpenPurchase?.invoiceNumber || '—',
      oldestInvoiceDate: s.oldestOpenPurchase?.date || '',
      ageDays: s.oldestOpenPurchase ? Math.max(0, diffDaysISO(s.oldestOpenPurchase.date, today)) : 0,
    }));

  const contactsActivityRows: ReportRow[] = contactStats.map((s) => ({
    __id: s.c.id,
    __contactId: s.c.id,
    code: s.c.code,
    name: s.c.name,
    role: getRoleLabel(s.c.role),
    salesCount: s.salesCount,
    salesTotal: s.salesTotal,
    purchaseCount: s.purchaseCount,
    purchaseTotal: s.purchaseTotal,
    txCount: s.txCount,
    checkCount: s.checkCount,
    balance: s.balance,
    lastActivityDate: s.lastActivityDate,
  }));

  // ==================== 4. ACCOUNTING REPORTS ====================
  const journalLineRows: ReportRow[] = [];
  for (const v of activeJournalVouchers) {
    v.lines.forEach((line, idx) => {
      journalLineRows.push({
        __id: `${v.id}-${idx}`,
        __voucherId: v.id,
        __invoiceId: v.linkedInvoiceId,
        __checkId: v.linkedCheckId,
        voucherNumber: v.voucherNumber,
        date: v.date,
        source: JOURNAL_SOURCE_SHORT[v.source],
        accountCode: line.accountCode,
        accountName: line.accountName,
        contactName: v.contactName || '—',
        description: line.description || v.description,
        debit: line.debit,
        credit: line.credit,
        ref: v.linkedInvoiceNumber || v.linkedTransactionNumber || v.linkedCheckSerial || '—',
      });
    });
  }

  const voucherRows: ReportRow[] = activeJournalVouchers.map((v) => ({
    __id: v.id,
    __voucherId: v.id,
    __invoiceId: v.linkedInvoiceId,
    __checkId: v.linkedCheckId,
    voucherNumber: v.voucherNumber,
    date: v.date,
    source: JOURNAL_SOURCE_SHORT[v.source],
    contactName: v.contactName || '—',
    description: v.description,
    lineCount: v.lines.length,
    totalDebit: v.totalDebit,
    totalCredit: v.totalCredit,
    balanceStatus: v.isBalanced ? 'تراز' : 'ناتراز',
    invoiceNumber: v.linkedInvoiceNumber || '',
    txNumber: v.linkedTransactionNumber || '',
    checkSerial: v.linkedCheckSerial || '',
  }));

  const trialMap = new Map<
    string,
    { code: string; name: string; count: number; debit: number; credit: number }
  >();
  for (const v of activeJournalVouchers) {
    for (const line of v.lines) {
      const key = line.accountCode || line.accountName;
      const cur = trialMap.get(key) ?? {
        code: line.accountCode,
        name: line.accountName,
        count: 0,
        debit: 0,
        credit: 0,
      };
      cur.count += 1;
      cur.debit += line.debit;
      cur.credit += line.credit;
      trialMap.set(key, cur);
    }
  }
  const trialBalanceRows: ReportRow[] = Array.from(trialMap.values()).map((a) => {
    const net = a.debit - a.credit;
    return {
      __id: a.code || a.name,
      accountCode: a.code,
      accountName: a.name,
      lineCount: a.count,
      turnDebit: a.debit,
      turnCredit: a.credit,
      balDebit: net > 0 ? net : 0,
      balCredit: net < 0 ? Math.abs(net) : 0,
    };
  });

  const accountSummaryRows: ReportRow[] = state.accounts.map((acc) => {
    const hit = trialMap.get(acc.code);
    const d = hit?.debit ?? 0;
    const c = hit?.credit ?? 0;
    return {
      __id: acc.id,
      code: acc.code,
      name: acc.name,
      level: ACCOUNT_LEVEL_LABELS[acc.level],
      category: ACCOUNT_CATEGORY_LABELS[acc.category],
      nature: ACCOUNT_NATURE_LABELS[acc.nature],
      usageCount: hit?.count ?? 0,
      debit: d,
      credit: c,
      netBalance: d - c,
    };
  });

  // ==================== 5. MANAGEMENT REPORTS ====================
  const dailyMap = new Map<
    string,
    {
      date: string;
      salesCount: number;
      salesAmount: number;
      costAmount: number;
      purchaseAmount: number;
      receipts: number;
      payments: number;
    }
  >();
  const ensureDay = (d: string) => {
    let entry = dailyMap.get(d);
    if (!entry) {
      entry = {
        date: d,
        salesCount: 0,
        salesAmount: 0,
        costAmount: 0,
        purchaseAmount: 0,
        receipts: 0,
        payments: 0,
      };
      dailyMap.set(d, entry);
    }
    return entry;
  };
  for (const inv of state.invoices) {
    const entry = ensureDay(inv.date);
    if (inv.type === 'sale') {
      entry.salesCount += 1;
      entry.salesAmount += inv.totalAmount;
      entry.costAmount += inv.items.reduce((s, it) => s + it.unitCost * it.quantity, 0);
    } else {
      entry.purchaseAmount += inv.totalAmount;
    }
  }
  for (const tx of state.transactions) {
    if (tx.method === 'barter') continue;
    const entry = ensureDay(tx.date);
    if (tx.type === 'receipt') entry.receipts += tx.amount;
    else entry.payments += tx.amount;
  }
  const dailyPnlRows: ReportRow[] = Array.from(dailyMap.values()).map((d) => {
    const grossProfit = d.salesAmount - d.costAmount;
    const margin = d.salesAmount > 0 ? (grossProfit / d.salesAmount) * 100 : 0;
    return {
      __id: d.date,
      date: d.date,
      salesCount: d.salesCount,
      salesAmount: d.salesAmount,
      costAmount: d.costAmount,
      grossProfit,
      margin,
      purchaseAmount: d.purchaseAmount,
      receipts: d.receipts,
      payments: d.payments,
      netCash: d.receipts - d.payments,
    };
  });

  const totalProfitAllProducts = Array.from(salesProdMap.values()).reduce(
    (s, r) => s + (r.revenue - r.cost),
    0
  );
  const mgmtProductProfitRows: ReportRow[] = state.products.map((p) => {
    const s = salesProdMap.get(p.id);
    const revenue = s?.revenue ?? 0;
    const cost = s?.cost ?? 0;
    const profit = revenue - cost;
    const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
    const share = totalProfitAllProducts > 0 ? (profit / totalProfitAllProducts) * 100 : 0;
    return {
      __id: p.id,
      __productId: p.id,
      sku: p.sku,
      productName: p.name,
      category: p.category || 'بدون دسته‌بندی',
      stock: p.stock,
      soldQty: s?.qty ?? 0,
      revenue,
      cost,
      profit,
      margin,
      profitShare: share,
      stockTier:
        profit >= 5_000_000 ? 'الف (سودآوری بالا)' : profit > 0 ? 'ب (متوسط)' : 'ج (بدون فروش/سود)',
    };
  });

  // KPI summary rows (exact Decimal summation + per-warehouse inventory valuation)
  const totalSales = sumExactMoney(salesInvoices.map((i) => i.totalAmount));
  const totalPurchases = sumExactMoney(purchaseInvoices.map((i) => i.totalAmount));
  const totalCOGS = sumExactMoney(
    salesInvoices.map((i) =>
      sumExactMoney(i.items.map((it) => it.unitCost * it.quantity))
    )
  );
  const grossProfitTotal = subtractExactMoney(totalSales, totalCOGS);
  const treasury = computeTreasurySummary(state);
  const invValueBuy = sumExactMoney(
    state.products.map((p) => {
      const wh = resolveProductWarehouse(p, state.warehouses);
      const method = resolveWarehouseValuationMethod(state.settings.inventoryConfig, wh?.id);
      const unitCost = computeProductUnitCostByMethod(
        p,
        method,
        state.invoices,
        state.stockMovements
      );
      return Math.max(0, p.stock) * unitCost;
    })
  );
  const invValueSell = sumExactMoney(
    state.products.map((p) => Math.max(0, p.stock) * p.salePrice)
  );
  const totalReceivables = sumExactMoney(debtorsRows.map((r) => Number(r.debtAmount || 0)));
  const totalPayables = sumExactMoney(creditorsRows.map((r) => Number(r.creditAmount || 0)));
  const activeChecksRec = sumExactMoney(
    state.checks
      .filter((c) => c.type === 'received' && (c.status === 'in_hand' || c.status === 'in_transit'))
      .map((c) => c.amount)
  );
  const activeChecksPaid = sumExactMoney(
    state.checks
      .filter((c) => c.type === 'paid' && (c.status === 'in_hand' || c.status === 'in_transit'))
      .map((c) => c.amount)
  );
  const lowStockCount = state.products.filter((p) => p.stock <= p.minStock).length;
  const defaultValMethod =
    VALUATION_METHOD_META[resolveWarehouseValuationMethod(state.settings.inventoryConfig)].shortLabel;

  const kpiRows: ReportRow[] = [
    { __id: 'k1', group: 'فروش و سودآوری', metric: 'جمع کل فروش', value: totalSales, note: `${salesInvoices.length} فاکتور فروش` },
    { __id: 'k2', group: 'خرید و تأمین', metric: 'جمع کل خرید', value: totalPurchases, note: `${purchaseInvoices.length} فاکتور خرید` },
    { __id: 'k3', group: 'فروش و سودآوری', metric: 'بهای تمام‌شده کالای فروش‌رفته', value: totalCOGS, note: 'بر مبنای فی خرید ثبت‌شده' },
    { __id: 'k4', group: 'فروش و سودآوری', metric: 'سود ناخالص', value: grossProfitTotal, note: totalSales > 0 ? `حاشیه سود ${((grossProfitTotal / totalSales) * 100).toFixed(1)}٪` : '—' },
    { __id: 'k5', group: 'نقدینگی و خزانه', metric: 'موجودی صندوق نقدی', value: treasury.cashBalance, note: 'شامل مانده اول دوره' },
    { __id: 'k6', group: 'نقدینگی و خزانه', metric: 'موجودی حساب‌های بانکی', value: treasury.bankBalance, note: 'شامل مانده اول دوره' },
    { __id: 'k7', group: 'نقدینگی و خزانه', metric: 'جمع نقدینگی کل', value: treasury.totalLiquid, note: 'صندوق + بانک' },
    { __id: 'k8', group: 'نقدینگی و خزانه', metric: 'جریان نقدی خالص دوره', value: treasury.netCashFlow, note: 'دریافتی‌ها منهای پرداختی‌ها' },
    { __id: 'k9', group: 'اشخاص و اعتبارات', metric: 'کل مطالبات از بدهکاران', value: totalReceivables, note: `${debtorsRows.length} شخص بدهکار` },
    { __id: 'k10', group: 'اشخاص و اعتبارات', metric: 'کل بدهی به بستانکاران', value: totalPayables, note: `${creditorsRows.length} شخص بستانکار` },
    { __id: 'k11', group: 'اسناد و چک‌ها', metric: 'چک‌های دریافتی در جریان', value: activeChecksRec, note: 'نزد صندوق و بین راهی' },
    { __id: 'k12', group: 'اسناد و چک‌ها', metric: 'چک‌های پرداختی در جریان', value: activeChecksPaid, note: 'صادرشده و در راه پاس' },
    { __id: 'k13', group: 'انبار و کالا', metric: 'ارزش موجودی انبار (بر اساس روش انبار)', value: invValueBuy, note: `${state.products.length} قلم · پیش‌فرض: ${defaultValMethod}` },
    { __id: 'k14', group: 'انبار و کالا', metric: 'ارزش موجودی انبار (قیمت فروش)', value: invValueSell, note: `سود بالقوه: ${subtractExactMoney(invValueSell, invValueBuy).toLocaleString('fa-IR')} تومان` },
    { __id: 'k15', group: 'انبار و کالا', metric: 'تعداد کالاهای کمبود / بحرانی', value: lowStockCount, note: 'موجودی کمتر یا مساوی حداقل مجاز' },
  ];

  // Monthly Jalali summary
  const monthMap = new Map<
    string,
    {
      key: string;
      label: string;
      salesCount: number;
      salesAmount: number;
      purchaseCount: number;
      purchaseAmount: number;
      costAmount: number;
      receipts: number;
      payments: number;
    }
  >();
  const ensureMonth = (iso: string) => {
    const info = jalaliMonthKey(iso);
    let m = monthMap.get(info.key);
    if (!m) {
      m = {
        key: info.key,
        label: info.label,
        salesCount: 0,
        salesAmount: 0,
        purchaseCount: 0,
        purchaseAmount: 0,
        costAmount: 0,
        receipts: 0,
        payments: 0,
      };
      monthMap.set(info.key, m);
    }
    return m;
  };
  for (const inv of state.invoices) {
    const m = ensureMonth(inv.date);
    if (inv.type === 'sale') {
      m.salesCount += 1;
      m.salesAmount += inv.totalAmount;
      m.costAmount += inv.items.reduce((s, it) => s + it.unitCost * it.quantity, 0);
    } else {
      m.purchaseCount += 1;
      m.purchaseAmount += inv.totalAmount;
    }
  }
  for (const tx of state.transactions) {
    if (tx.method === 'barter') continue;
    const m = ensureMonth(tx.date);
    if (tx.type === 'receipt') m.receipts += tx.amount;
    else m.payments += tx.amount;
  }
  const monthlyRows: ReportRow[] = Array.from(monthMap.values()).map((m) => ({
    __id: m.key,
    monthKey: m.key,
    monthLabel: m.label,
    salesCount: m.salesCount,
    salesAmount: m.salesAmount,
    purchaseCount: m.purchaseCount,
    purchaseAmount: m.purchaseAmount,
    grossProfit: m.salesAmount - m.costAmount,
    receipts: m.receipts,
    payments: m.payments,
    netCash: m.receipts - m.payments,
  }));

  // ==================== 6. OTHER REPORTS ====================
  const inventoryRows: ReportRow[] = state.products.map((p) => {
    const wh = resolveProductWarehouse(p, state.warehouses);
    const method = resolveWarehouseValuationMethod(state.settings.inventoryConfig, wh?.id);
    const valuedUnitCost = computeProductUnitCostByMethod(
      p,
      method,
      state.invoices,
      state.stockMovements
    );
    const stockStatus =
      p.stock <= 0 ? 'ناموجود' : p.stock <= p.minStock ? 'کمبود موجودی' : 'موجودی کافی';
    const buyVal = Math.max(0, p.stock) * valuedUnitCost;
    const sellVal = Math.max(0, p.stock) * p.salePrice;
    return {
      __id: p.id,
      __productId: p.id,
      sku: p.sku,
      barcode: p.barcode || '—',
      name: p.name,
      category: p.category || 'بدون دسته‌بندی',
      valuationMethod: VALUATION_METHOD_META[method].shortLabel,
      unit: p.unit,
      stock: p.stock,
      minStock: p.minStock,
      status: stockStatus,
      purchasePrice: valuedUnitCost,
      salePrice: p.salePrice,
      buyValue: buyVal,
      sellValue: sellVal,
      potentialProfit: subtractExactMoney(sellVal, buyVal),
    };
  });

  const lowStockRows: ReportRow[] = state.products
    .filter((p) => p.stock <= p.minStock)
    .map((p) => {
      const shortage = Math.max(0, p.minStock - p.stock);
      return {
        __id: p.id,
        __productId: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category || 'بدون دسته‌بندی',
        unit: p.unit,
        stock: p.stock,
        minStock: p.minStock,
        shortage,
        purchasePrice: p.purchasePrice,
        restockCost: shortage * p.purchasePrice,
        status: p.stock <= 0 ? 'ناموجود' : 'نیازمند شارژ',
      };
    });

  const stockMovementRows: ReportRow[] = state.stockMovements.map((m) => ({
    __id: m.id,
    __voucherId: m.journalVoucherId,
    __productId: m.productId,
    date: m.date,
    productName: m.productName,
    type: getMovementTypeLabel(m.type),
    quantityDelta: m.quantityDelta,
    unitPrice: m.unitPrice,
    value: Math.abs(m.quantityDelta) * m.unitPrice,
    referenceNumber: m.referenceNumber || '—',
    voucherNumber: m.journalVoucherNumber || '',
    note: m.note || '',
  }));

  const treasuryRows: ReportRow[] = state.transactions.map((t) => ({
    __id: t.id,
    __txId: t.id,
    __invoiceId: t.linkedInvoiceId,
    __voucherId: t.journalVoucherId,
    voucherNumber: t.voucherNumber,
    date: t.date,
    type: t.type === 'receipt' ? 'دریافت وجه' : 'پرداخت وجه',
    contactName: t.contactName,
    amount: t.amount,
    method: getPaymentMethodLabel(t.method),
    fund: t.financialAccountName || (t.fund === 'cash_register' ? 'صندوق نقدی' : 'حساب بانکی'),
    referenceNumber: t.referenceNumber || '—',
    invoiceNumber: t.linkedInvoiceNumber || '',
    journalVoucherNumber: t.journalVoucherNumber || '',
    description: t.description || '',
  }));

  const checkRows: ReportRow[] = state.checks.map((ch) => ({
    __id: ch.id,
    __checkId: ch.id,
    __invoiceId: ch.linkedInvoiceId,
    __voucherId: ch.journalVoucherId,
    serialNumber: ch.serialNumber,
    sayadId: ch.sayadId || '—',
    type: ch.type === 'received' ? 'دریافتی' : 'پرداختی',
    status: getCheckStatusLabel(ch.type, ch.status),
    bankName: ch.bankName,
    contactName: ch.contactName,
    amount: ch.amount,
    issueDate: ch.issueDate,
    dueDate: ch.dueDate,
    daysToDue: diffDaysISO(today, ch.dueDate),
    invoiceNumber: ch.linkedInvoiceNumber || '',
    journalVoucherNumber: ch.journalVoucherNumber || '',
    description: ch.description || '',
  }));

  const productCategories = uniqueOptions(state.products.map((p) => p.category || 'بدون دسته‌بندی'));

  return [
    // ---------- SALES ----------
    {
      id: 'sales_invoices',
      category: 'sales',
      title: 'دفتر فاکتورهای فروش',
      description: 'فهرست کامل فاکتورهای فروش با مبلغ، سود، وضعیت تسویه و سند حسابداری مرتبط',
      dateColumnKey: 'date',
      columns: [
        { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', linkKind: 'invoice' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'time', label: 'ساعت ثبت', type: 'text' },
        { key: 'contactName', label: 'مشتری', type: 'text' },
        { key: 'screenMode', label: 'حالت فروش', type: 'text', defaultVisible: false },
        { key: 'itemCount', label: 'اقلام', type: 'number', summable: true, suffix: 'قلم' },
        { key: 'subtotal', label: 'جمع ناخالص', type: 'currency', summable: true, defaultVisible: false },
        { key: 'discount', label: 'تخفیف', type: 'currency', summable: true },
        { key: 'taxAmount', label: 'مالیات', type: 'currency', summable: true, defaultVisible: false },
        { key: 'extraFees', label: 'سایر هزینه‌ها', type: 'currency', summable: true, defaultVisible: false },
        { key: 'totalAmount', label: 'مبلغ کل', type: 'currency', summable: true },
        { key: 'profit', label: 'سود ناخالص', type: 'currency', summable: true },
        { key: 'paidAmount', label: 'دریافت‌شده', type: 'currency', summable: true },
        { key: 'remaining', label: 'مانده باز', type: 'currency', summable: true },
        { key: 'status', label: 'وضعیت تسویه', type: 'status', statusTones: SETTLEMENT_TONES },
        { key: 'paymentMethod', label: 'روش تسویه', type: 'text', defaultVisible: false },
        { key: 'voucherNumber', label: 'سند حسابداری', type: 'text', linkKind: 'voucher' },
        { key: 'notes', label: 'توضیحات', type: 'text', defaultVisible: false },
      ],
      quickFilters: [
        {
          key: 'status',
          label: 'وضعیت تسویه',
          columnKey: 'status',
          options: [
            { value: 'تسویه شده', label: 'تسویه شده' },
            { value: 'تسویه جزئی', label: 'تسویه جزئی' },
            { value: 'نسیه (پرداخت نشده)', label: 'نسیه (پرداخت نشده)' },
          ],
        },
        {
          key: 'screenMode',
          label: 'حالت فروش',
          columnKey: 'screenMode',
          options: uniqueOptions(salesInvoiceRows.map((r) => String(r.screenMode))),
        },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد فاکتور', agg: 'count', format: 'number' },
        { label: 'جمع فروش کل', columnKey: 'totalAmount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع سود ناخالص', columnKey: 'profit', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'مانده وصول‌نشده', columnKey: 'remaining', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: salesInvoiceRows,
    },
    {
      id: 'sales_by_product',
      category: 'sales',
      title: 'فروش به تفکیک کالا',
      description: 'مقایسه مقدار فروش، درآمد، بهای تمام‌شده، سود و حاشیه سود هر کالا',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'quantity', label: 'تعداد فروش', type: 'number', summable: true },
        { key: 'invoiceCount', label: 'تعداد فاکتور', type: 'number', summable: true },
        { key: 'discount', label: 'تخفیف سطر', type: 'currency', summable: true, defaultVisible: false },
        { key: 'revenue', label: 'مبلغ فروش', type: 'currency', summable: true },
        { key: 'cost', label: 'بهای تمام‌شده', type: 'currency', summable: true },
        { key: 'profit', label: 'سود ناخالص', type: 'currency', summable: true },
        { key: 'margin', label: 'حاشیه سود', type: 'percent' },
      ],
      quickFilters: [
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: productCategories },
      ],
      defaultSort: [{ columnKey: 'revenue', direction: 'desc' }],
      kpis: [
        { label: 'تنوع کالای فروش‌رفته', agg: 'count', format: 'number' },
        { label: 'مجموع مبلغ فروش', columnKey: 'revenue', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'مجموع سود ناخالص', columnKey: 'profit', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'حاشیه سود میانگین', agg: 'margin', numeratorKey: 'profit', denominatorKey: 'revenue', format: 'percent' },
      ],
      rows: salesByProductRows,
    },
    {
      id: 'sales_by_contact',
      category: 'sales',
      title: 'فروش به تفکیک مشتری',
      description: 'رتبه‌بندی مشتریان بر اساس حجم خرید، میانگین فاکتور و مانده بدهی باز',
      dateColumnKey: 'lastDate',
      columns: [
        { key: 'code', label: 'کد شخص', type: 'text' },
        { key: 'contactName', label: 'نام مشتری', type: 'text' },
        { key: 'phone', label: 'تلفن', type: 'text' },
        { key: 'invoiceCount', label: 'تعداد فاکتور', type: 'number', summable: true },
        { key: 'totalAmount', label: 'جمع خرید', type: 'currency', summable: true },
        { key: 'discount', label: 'تخفیف', type: 'currency', summable: true, defaultVisible: false },
        { key: 'avgInvoice', label: 'میانگین فاکتور', type: 'currency' },
        { key: 'paidAmount', label: 'پرداخت‌شده', type: 'currency', summable: true },
        { key: 'remaining', label: 'مانده باز', type: 'currency', summable: true },
        { key: 'lastDate', label: 'آخرین خرید', type: 'date' },
      ],
      defaultSort: [{ columnKey: 'totalAmount', direction: 'desc' }],
      kpis: [
        { label: 'تعداد مشتریان فعال', agg: 'count', format: 'number' },
        { label: 'کل فروش به مشتریان', columnKey: 'totalAmount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'میانگین خرید هر مشتری', columnKey: 'totalAmount', agg: 'avg', format: 'currency' },
        { label: 'مانده باز مشتریان', columnKey: 'remaining', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: salesByContactRows,
    },
    {
      id: 'sales_items',
      category: 'sales',
      title: 'ریز اقلام فاکتورهای فروش',
      description: 'مشاهده سطربه‌سطر کلیه کالاهای فروخته‌شده در فاکتورها همراه با سود هر سطر',
      dateColumnKey: 'date',
      columns: [
        { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', linkKind: 'invoice' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'contactName', label: 'مشتری', type: 'text' },
        { key: 'sku', label: 'کد کالا', type: 'text', defaultVisible: false },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'size', label: 'سایز', type: 'text', defaultVisible: false },
        { key: 'color', label: 'رنگ', type: 'text', defaultVisible: false },
        { key: 'serialNumbers', label: 'شماره سریال', type: 'text', defaultVisible: false },
        { key: 'quantity', label: 'مقدار', type: 'number', summable: true },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'unitPrice', label: 'فی فروش', type: 'currency' },
        { key: 'unitCost', label: 'فی تمام‌شده', type: 'currency', defaultVisible: false },
        { key: 'lineDiscount', label: 'تخفیف سطر', type: 'currency', summable: true },
        { key: 'lineTotal', label: 'جمع سطر', type: 'currency', summable: true },
        { key: 'profit', label: 'سود سطر', type: 'currency', summable: true },
      ],
      quickFilters: [
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: productCategories },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد سطر فروش', agg: 'count', format: 'number' },
        { label: 'تعداد واحد فروش‌رفته', columnKey: 'quantity', agg: 'sum', format: 'number' },
        { label: 'جمع فروش اقلام', columnKey: 'lineTotal', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع سود اقلام', columnKey: 'profit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: salesItemRows,
    },
    {
      id: 'sales_by_method',
      category: 'sales',
      title: 'فروش بر اساس روش تسویه',
      description: 'توزیع مبالغ فروش میان نقدی، کارت‌خوان، کارت‌به‌کارت، چک، تهاتر و نسیه',
      columns: [
        { key: 'method', label: 'روش تسویه', type: 'text' },
        { key: 'count', label: 'تعداد قلم تسویه', type: 'number', summable: true },
        { key: 'amount', label: 'جمع مبلغ', type: 'currency', summable: true },
        { key: 'share', label: 'سهم از کل', type: 'percent' },
      ],
      defaultSort: [{ columnKey: 'amount', direction: 'desc' }],
      kpis: [
        { label: 'تنوع روش تسویه', agg: 'count', format: 'number' },
        { label: 'جمع کل', columnKey: 'amount', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: salesByMethodRows,
    },

    // ---------- PURCHASES ----------
    {
      id: 'purchase_invoices',
      category: 'purchases',
      title: 'دفتر فاکتورهای خرید',
      description: 'فهرست کامل فاکتورهای خرید از تأمین‌کنندگان به همراه وضعیت تسویه و سند حسابداری',
      dateColumnKey: 'date',
      columns: [
        { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', linkKind: 'invoice' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'time', label: 'ساعت ثبت', type: 'text' },
        { key: 'contactName', label: 'تأمین‌کننده', type: 'text' },
        { key: 'itemCount', label: 'اقلام', type: 'number', summable: true, suffix: 'قلم' },
        { key: 'subtotal', label: 'جمع ناخالص', type: 'currency', summable: true, defaultVisible: false },
        { key: 'discount', label: 'تخفیف', type: 'currency', summable: true },
        { key: 'taxAmount', label: 'مالیات', type: 'currency', summable: true, defaultVisible: false },
        { key: 'totalAmount', label: 'مبلغ کل', type: 'currency', summable: true },
        { key: 'paidAmount', label: 'پرداخت‌شده', type: 'currency', summable: true },
        { key: 'remaining', label: 'بدهی باز', type: 'currency', summable: true },
        { key: 'status', label: 'وضعیت تسویه', type: 'status', statusTones: SETTLEMENT_TONES },
        { key: 'paymentMethod', label: 'روش تسویه', type: 'text', defaultVisible: false },
        { key: 'voucherNumber', label: 'سند حسابداری', type: 'text', linkKind: 'voucher' },
        { key: 'notes', label: 'توضیحات', type: 'text', defaultVisible: false },
      ],
      quickFilters: [
        {
          key: 'status',
          label: 'وضعیت تسویه',
          columnKey: 'status',
          options: [
            { value: 'تسویه شده', label: 'تسویه شده' },
            { value: 'تسویه جزئی', label: 'تسویه جزئی' },
            { value: 'نسیه (پرداخت نشده)', label: 'نسیه (پرداخت نشده)' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد فاکتور خرید', agg: 'count', format: 'number' },
        { label: 'جمع کل خرید', columnKey: 'totalAmount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع پرداخت‌شده', columnKey: 'paidAmount', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'مانده بدهی خرید', columnKey: 'remaining', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: purchaseInvoiceRows,
    },
    {
      id: 'purchase_by_product',
      category: 'purchases',
      title: 'خرید به تفکیک کالا',
      description: 'حجم خرید، میانگین و آخرین قیمت خرید هر کالا و مقایسه با موجودی فعلی',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'quantity', label: 'تعداد خرید', type: 'number', summable: true },
        { key: 'invoiceCount', label: 'تعداد فاکتور', type: 'number', summable: true },
        { key: 'totalAmount', label: 'جمع مبلغ خرید', type: 'currency', summable: true },
        { key: 'avgPrice', label: 'میانگین فی خرید', type: 'currency' },
        { key: 'lastPrice', label: 'آخرین فی خرید', type: 'currency' },
        { key: 'currentStock', label: 'موجودی فعلی', type: 'number' },
      ],
      quickFilters: [
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: productCategories },
      ],
      defaultSort: [{ columnKey: 'totalAmount', direction: 'desc' }],
      kpis: [
        { label: 'تعداد اقلام خریداری‌شده', agg: 'count', format: 'number' },
        { label: 'مجموع تعداد خرید', columnKey: 'quantity', agg: 'sum', format: 'number' },
        { label: 'جمع مبلغ خرید', columnKey: 'totalAmount', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: purchaseByProductRows,
    },
    {
      id: 'purchase_by_contact',
      category: 'purchases',
      title: 'خرید به تفکیک تأمین‌کننده',
      description: 'بررسی حجم تأمین، پرداخت‌ها و بدهی باز به هر فروشنده یا تأمین‌کننده',
      dateColumnKey: 'lastDate',
      columns: [
        { key: 'code', label: 'کد شخص', type: 'text' },
        { key: 'contactName', label: 'نام تأمین‌کننده', type: 'text' },
        { key: 'phone', label: 'تلفن', type: 'text' },
        { key: 'invoiceCount', label: 'تعداد فاکتور', type: 'number', summable: true },
        { key: 'totalAmount', label: 'جمع خرید', type: 'currency', summable: true },
        { key: 'discount', label: 'تخفیف دریافتی', type: 'currency', summable: true, defaultVisible: false },
        { key: 'avgInvoice', label: 'میانگین فاکتور', type: 'currency' },
        { key: 'paidAmount', label: 'پرداخت‌شده', type: 'currency', summable: true },
        { key: 'remaining', label: 'مانده بدهی', type: 'currency', summable: true },
        { key: 'lastDate', label: 'آخرین خرید', type: 'date' },
      ],
      defaultSort: [{ columnKey: 'totalAmount', direction: 'desc' }],
      kpis: [
        { label: 'تعداد تأمین‌کنندگان', agg: 'count', format: 'number' },
        { label: 'کل خرید', columnKey: 'totalAmount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'کل بدهی باز', columnKey: 'remaining', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: purchaseByContactRows,
    },
    {
      id: 'purchase_items',
      category: 'purchases',
      title: 'ریز اقلام فاکتورهای خرید',
      description: 'فهرست سطربه‌سطر تمام کالاهای خریداری‌شده از تأمین‌کنندگان',
      dateColumnKey: 'date',
      columns: [
        { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', linkKind: 'invoice' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'contactName', label: 'تأمین‌کننده', type: 'text' },
        { key: 'sku', label: 'کد کالا', type: 'text', defaultVisible: false },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'size', label: 'سایز', type: 'text', defaultVisible: false },
        { key: 'color', label: 'رنگ', type: 'text', defaultVisible: false },
        { key: 'serialNumbers', label: 'شماره سریال', type: 'text', defaultVisible: false },
        { key: 'quantity', label: 'مقدار', type: 'number', summable: true },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'unitPrice', label: 'فی خرید', type: 'currency' },
        { key: 'lineDiscount', label: 'تخفیف سطر', type: 'currency', summable: true },
        { key: 'lineTotal', label: 'جمع سطر', type: 'currency', summable: true },
      ],
      quickFilters: [
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: productCategories },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد سطر خرید', agg: 'count', format: 'number' },
        { label: 'مجموع تعداد واحد', columnKey: 'quantity', agg: 'sum', format: 'number' },
        { label: 'جمع مبلغ اقلام', columnKey: 'lineTotal', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: purchaseItemRows,
    },

    // ---------- CONTACTS ----------
    {
      id: 'contacts_balance',
      category: 'contacts',
      title: 'مانده حساب اشخاص',
      description: 'تراز بدهکار و بستانکار تمامی اشخاص شامل اول دوره، گردش و مانده نهایی',
      columns: [
        { key: 'code', label: 'کد', type: 'text' },
        { key: 'name', label: 'نام شخص', type: 'text' },
        { key: 'role', label: 'نقش', type: 'text' },
        { key: 'phone', label: 'تلفن', type: 'text' },
        { key: 'openingBalance', label: 'مانده اول دوره', type: 'currency', summable: true, defaultVisible: false },
        { key: 'totalDebit', label: 'جمع بدهکار', type: 'currency', summable: true },
        { key: 'totalCredit', label: 'جمع بستانکار', type: 'currency', summable: true },
        { key: 'balance', label: 'مانده نهایی', type: 'currency', summable: true },
        {
          key: 'status',
          label: 'وضعیت',
          type: 'status',
          statusTones: { ...BALANCE_TONES, 'بستانکار': 'sky' },
        },
        { key: 'lastActivityDate', label: 'آخرین فعالیت', type: 'date' },
      ],
      quickFilters: [
        {
          key: 'status',
          label: 'وضعیت حساب',
          columnKey: 'status',
          options: [
            { value: 'بدهکار', label: 'بدهکار' },
            { value: 'بستانکار', label: 'بستانکار' },
            { value: 'تسویه', label: 'تسویه' },
          ],
        },
        {
          key: 'role',
          label: 'نقش',
          columnKey: 'role',
          options: [
            { value: 'خریدار', label: 'خریدار' },
            { value: 'فروشنده', label: 'فروشنده' },
            { value: 'خریدار و فروشنده', label: 'خریدار و فروشنده' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'absBalance', direction: 'desc' }],
      kpis: [
        { label: 'تعداد اشخاص', agg: 'count', format: 'number' },
        { label: 'جمع بدهکار', columnKey: 'totalDebit', agg: 'sum', format: 'currency' },
        { label: 'جمع بستانکار', columnKey: 'totalCredit', agg: 'sum', format: 'currency' },
        { label: 'مانده خالص', columnKey: 'balance', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: contactsBalanceRows,
    },
    {
      id: 'contacts_debtors',
      category: 'contacts',
      title: 'لیست بدهکاران و پیگیری مطالبات',
      description: 'مشتریان دارای مانده بدهکاری همراه با قدیمی‌ترین فاکتور باز و سابقه تأخیر',
      columns: [
        { key: 'code', label: 'کد', type: 'text' },
        { key: 'name', label: 'نام بدهکار', type: 'text' },
        { key: 'phone', label: 'تلفن تماس', type: 'text' },
        { key: 'salesTotal', label: 'کل فروش', type: 'currency', summable: true },
        { key: 'receiptsTotal', label: 'کل دریافتی', type: 'currency', summable: true },
        { key: 'debtAmount', label: 'مبلغ بدهکاری', type: 'currency', summable: true },
        { key: 'openSalesCount', label: 'فاکتور باز', type: 'number', summable: true },
        { key: 'oldestInvoiceNumber', label: 'قدیمی‌ترین فاکتور', type: 'text' },
        { key: 'oldestInvoiceDate', label: 'تاریخ آن فاکتور', type: 'date' },
        { key: 'ageDays', label: 'سابقه (روز)', type: 'number', suffix: 'روز' },
      ],
      defaultSort: [{ columnKey: 'debtAmount', direction: 'desc' }],
      kpis: [
        { label: 'تعداد بدهکاران', agg: 'count', format: 'number' },
        { label: 'جمع کل مطالبات', columnKey: 'debtAmount', agg: 'sum', format: 'currency', tone: 'amber' },
        { label: 'بالاترین بدهی', columnKey: 'debtAmount', agg: 'max', format: 'currency', tone: 'red' },
      ],
      rows: debtorsRows,
    },
    {
      id: 'contacts_creditors',
      category: 'contacts',
      title: 'لیست بستانکاران و پرداختنی‌ها',
      description: 'تأمین‌کنندگان و اشخاصی که فروشگاه به آن‌ها بدهکار است',
      columns: [
        { key: 'code', label: 'کد', type: 'text' },
        { key: 'name', label: 'نام بستانکار', type: 'text' },
        { key: 'phone', label: 'تلفن تماس', type: 'text' },
        { key: 'purchaseTotal', label: 'کل خرید', type: 'currency', summable: true },
        { key: 'paymentsTotal', label: 'کل پرداختی', type: 'currency', summable: true },
        { key: 'creditAmount', label: 'مبلغ بستانکاری', type: 'currency', summable: true },
        { key: 'openPurchasesCount', label: 'فاکتور باز', type: 'number', summable: true },
        { key: 'oldestInvoiceNumber', label: 'قدیمی‌ترین فاکتور', type: 'text' },
        { key: 'oldestInvoiceDate', label: 'تاریخ آن فاکتور', type: 'date' },
        { key: 'ageDays', label: 'سابقه (روز)', type: 'number', suffix: 'روز' },
      ],
      defaultSort: [{ columnKey: 'creditAmount', direction: 'desc' }],
      kpis: [
        { label: 'تعداد بستانکاران', agg: 'count', format: 'number' },
        { label: 'جمع کل پرداختنی‌ها', columnKey: 'creditAmount', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: creditorsRows,
    },
    {
      id: 'contacts_activity',
      category: 'contacts',
      title: 'گردش تجمعی و فعالیت اشخاص',
      description: 'تعداد و حجم فاکتورهای فروش، خرید، تراکنش‌های خزانه و چک‌های هر شخص',
      dateColumnKey: 'lastActivityDate',
      columns: [
        { key: 'code', label: 'کد', type: 'text' },
        { key: 'name', label: 'نام شخص', type: 'text' },
        { key: 'role', label: 'نقش', type: 'text' },
        { key: 'salesCount', label: 'تعداد فروش', type: 'number', summable: true },
        { key: 'salesTotal', label: 'مبلغ فروش', type: 'currency', summable: true },
        { key: 'purchaseCount', label: 'تعداد خرید', type: 'number', summable: true },
        { key: 'purchaseTotal', label: 'مبلغ خرید', type: 'currency', summable: true },
        { key: 'txCount', label: 'اسناد خزانه', type: 'number', summable: true },
        { key: 'checkCount', label: 'تعداد چک', type: 'number', summable: true },
        { key: 'balance', label: 'مانده نهایی', type: 'currency', summable: true },
        { key: 'lastActivityDate', label: 'آخرین فعالیت', type: 'date' },
      ],
      defaultSort: [{ columnKey: 'salesTotal', direction: 'desc' }],
      kpis: [
        { label: 'تعداد اشخاص', agg: 'count', format: 'number' },
        { label: 'کل فروش', columnKey: 'salesTotal', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'کل خرید', columnKey: 'purchaseTotal', agg: 'sum', format: 'currency' },
      ],
      rows: contactsActivityRows,
    },

    // ---------- ACCOUNTING ----------
    {
      id: 'acc_journal_lines',
      category: 'accounting',
      title: 'دفتر روزنامه (ریز آرتیکل‌ها)',
      description: 'کلیه آرتیکل‌های بدهکار و بستانکار ثبت‌شده در تمام اسناد حسابداری سیستم',
      dateColumnKey: 'date',
      columns: [
        { key: 'voucherNumber', label: 'شماره سند', type: 'text', linkKind: 'voucher' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'source', label: 'منشأ سند', type: 'text' },
        { key: 'accountCode', label: 'کد حساب', type: 'text' },
        { key: 'accountName', label: 'نام حساب', type: 'text' },
        { key: 'contactName', label: 'طرف‌حساب', type: 'text' },
        { key: 'description', label: 'شرح آرتیکل', type: 'text' },
        { key: 'debit', label: 'بدهکار', type: 'currency', summable: true },
        { key: 'credit', label: 'بستانکار', type: 'currency', summable: true },
        { key: 'ref', label: 'مرجع مرتبط', type: 'text' },
      ],
      quickFilters: [
        {
          key: 'source',
          label: 'منشأ سند',
          columnKey: 'source',
          options: Object.values(JOURNAL_SOURCE_SHORT).map((label) => ({ value: label, label })),
        },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد آرتیکل‌ها', agg: 'count', format: 'number' },
        { label: 'جمع بدهکار', columnKey: 'debit', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع بستانکار', columnKey: 'credit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: journalLineRows,
    },
    {
      id: 'acc_vouchers',
      category: 'accounting',
      title: 'دفتر اسناد حسابداری',
      description: 'خلاصه کلیه اسناد حسابداری خودکار و دستی به همراه وضعیت تراز و پیوند اسناد مرتبط',
      dateColumnKey: 'date',
      columns: [
        { key: 'voucherNumber', label: 'شماره سند', type: 'text', linkKind: 'voucher' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'source', label: 'منشأ سند', type: 'text' },
        { key: 'contactName', label: 'طرف‌حساب', type: 'text' },
        { key: 'description', label: 'شرح سند', type: 'text' },
        { key: 'lineCount', label: 'آرتیکل', type: 'number', summable: true },
        { key: 'totalDebit', label: 'جمع بدهکار', type: 'currency', summable: true },
        { key: 'totalCredit', label: 'جمع بستانکار', type: 'currency', summable: true },
        {
          key: 'balanceStatus',
          label: 'وضعیت تراز',
          type: 'status',
          statusTones: { 'تراز': 'emerald', 'ناتراز': 'red' },
        },
        { key: 'invoiceNumber', label: 'فاکتور مرتبط', type: 'text', linkKind: 'invoice' },
        { key: 'txNumber', label: 'سند خزانه', type: 'text', defaultVisible: false },
        { key: 'checkSerial', label: 'سریال چک', type: 'text', linkKind: 'check', defaultVisible: false },
      ],
      quickFilters: [
        {
          key: 'source',
          label: 'منشأ سند',
          columnKey: 'source',
          options: Object.values(JOURNAL_SOURCE_SHORT).map((label) => ({ value: label, label })),
        },
        {
          key: 'balanceStatus',
          label: 'وضعیت تراز',
          columnKey: 'balanceStatus',
          options: [
            { value: 'تراز', label: 'تراز' },
            { value: 'ناتراز', label: 'ناتراز' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد اسناد', agg: 'count', format: 'number' },
        { label: 'جمع بدهکار', columnKey: 'totalDebit', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع بستانکار', columnKey: 'totalCredit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: voucherRows,
    },
    {
      id: 'acc_trial_balance',
      category: 'accounting',
      title: 'تراز آزمایشی (۴ ستونی)',
      description: 'گردش بدهکار و بستانکار و مانده بدهکار و بستانکار به تفکیک هر کد حساب',
      columns: [
        { key: 'accountCode', label: 'کد حساب', type: 'text' },
        { key: 'accountName', label: 'نام حساب', type: 'text' },
        { key: 'lineCount', label: 'تعداد آرتیکل', type: 'number', summable: true },
        { key: 'turnDebit', label: 'گردش بدهکار', type: 'currency', summable: true },
        { key: 'turnCredit', label: 'گردش بستانکار', type: 'currency', summable: true },
        { key: 'balDebit', label: 'مانده بدهکار', type: 'currency', summable: true },
        { key: 'balCredit', label: 'مانده بستانکار', type: 'currency', summable: true },
      ],
      defaultSort: [{ columnKey: 'accountCode', direction: 'asc' }],
      kpis: [
        { label: 'تعداد حساب‌های فعال', agg: 'count', format: 'number' },
        { label: 'جمع گردش بدهکار', columnKey: 'turnDebit', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع گردش بستانکار', columnKey: 'turnCredit', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'جمع مانده بدهکار', columnKey: 'balDebit', agg: 'sum', format: 'currency' },
      ],
      rows: trialBalanceRows,
    },
    {
      id: 'acc_account_summary',
      category: 'accounting',
      title: 'خلاصه کدینگ و گردش حساب‌ها',
      description: 'تمامی حساب‌های تعریف‌شده در درخت کدینگ همراه با ماهیت و میزان گردش',
      columns: [
        { key: 'code', label: 'کد حساب', type: 'text' },
        { key: 'name', label: 'نام حساب', type: 'text' },
        { key: 'level', label: 'سطح', type: 'text' },
        { key: 'category', label: 'گروه حساب', type: 'text' },
        { key: 'nature', label: 'ماهیت', type: 'text' },
        { key: 'usageCount', label: 'تعداد استفاده', type: 'number', summable: true },
        { key: 'debit', label: 'بدهکار', type: 'currency', summable: true },
        { key: 'credit', label: 'بستانکار', type: 'currency', summable: true },
        { key: 'netBalance', label: 'مانده خالص', type: 'currency', summable: true },
      ],
      quickFilters: [
        {
          key: 'category',
          label: 'گروه حساب',
          columnKey: 'category',
          options: Object.values(ACCOUNT_CATEGORY_LABELS).map((label) => ({ value: label, label })),
        },
        {
          key: 'level',
          label: 'سطح حساب',
          columnKey: 'level',
          options: Object.values(ACCOUNT_LEVEL_LABELS).map((label) => ({ value: label, label })),
        },
      ],
      defaultSort: [{ columnKey: 'code', direction: 'asc' }],
      kpis: [
        { label: 'کل حساب‌های کدینگ', agg: 'count', format: 'number' },
        { label: 'جمع گردش بدهکار', columnKey: 'debit', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع گردش بستانکار', columnKey: 'credit', agg: 'sum', format: 'currency' },
      ],
      rows: accountSummaryRows,
    },

    // ---------- MANAGEMENT ----------
    {
      id: 'mgmt_daily_pnl',
      category: 'management',
      title: 'سود و زیان و جریان نقدی روزانه',
      description: 'مقایسه روزبه‌روز فروش، بهای تمام‌شده، سود ناخالص، خرید و خالص ورود و خروج نقدی',
      dateColumnKey: 'date',
      columns: [
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'salesCount', label: 'تعداد فروش', type: 'number', summable: true },
        { key: 'salesAmount', label: 'مبلغ فروش', type: 'currency', summable: true },
        { key: 'costAmount', label: 'بهای تمام‌شده', type: 'currency', summable: true },
        { key: 'grossProfit', label: 'سود ناخالص', type: 'currency', summable: true },
        { key: 'margin', label: 'حاشیه سود', type: 'percent' },
        { key: 'purchaseAmount', label: 'مبلغ خرید', type: 'currency', summable: true },
        { key: 'receipts', label: 'دریافتی نقد/بانک', type: 'currency', summable: true, defaultVisible: false },
        { key: 'payments', label: 'پرداختی نقد/بانک', type: 'currency', summable: true, defaultVisible: false },
        { key: 'netCash', label: 'خالص نقدینگی', type: 'currency', summable: true },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد روزهای فعال', agg: 'count', format: 'number' },
        { label: 'جمع فروش', columnKey: 'salesAmount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع سود ناخالص', columnKey: 'grossProfit', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'حاشیه سود کل', agg: 'margin', numeratorKey: 'grossProfit', denominatorKey: 'salesAmount', format: 'percent' },
      ],
      rows: dailyPnlRows,
    },
    {
      id: 'mgmt_product_profit',
      category: 'management',
      title: 'تحلیل سودآوری کالاها (ABC)',
      description: 'طبقه‌بندی کالاها بر اساس سهم از سود کل، حاشیه سود و موجودی فعلی',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'stock', label: 'موجودی فعلی', type: 'number' },
        { key: 'soldQty', label: 'تعداد فروش', type: 'number', summable: true },
        { key: 'revenue', label: 'درآمد فروش', type: 'currency', summable: true },
        { key: 'cost', label: 'بهای تمام‌شده', type: 'currency', summable: true },
        { key: 'profit', label: 'سود ناخالص', type: 'currency', summable: true },
        { key: 'margin', label: 'حاشیه سود', type: 'percent' },
        { key: 'profitShare', label: 'سهم از کل سود', type: 'percent' },
        {
          key: 'stockTier',
          label: 'رده سودآوری',
          type: 'status',
          statusTones: {
            'الف (سودآوری بالا)': 'emerald',
            'ب (متوسط)': 'amber',
            'ج (بدون فروش/سود)': 'slate',
          },
        },
      ],
      quickFilters: [
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: productCategories },
        {
          key: 'stockTier',
          label: 'رده سودآوری',
          columnKey: 'stockTier',
          options: [
            { value: 'الف (سودآوری بالا)', label: 'الف (سودآوری بالا)' },
            { value: 'ب (متوسط)', label: 'ب (متوسط)' },
            { value: 'ج (بدون فروش/سود)', label: 'ج (بدون فروش/سود)' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'profit', direction: 'desc' }],
      kpis: [
        { label: 'تعداد کل کالاها', agg: 'count', format: 'number' },
        { label: 'کل درآمد فروش', columnKey: 'revenue', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'کل سود ناخالص', columnKey: 'profit', agg: 'sum', format: 'currency', tone: 'emerald' },
        { label: 'حاشیه سود کل', agg: 'margin', numeratorKey: 'profit', denominatorKey: 'revenue', format: 'percent' },
      ],
      rows: mgmtProductProfitRows,
    },
    {
      id: 'mgmt_kpis',
      category: 'management',
      title: 'شاخص‌های کلیدی عملکرد (KPI)',
      description: 'خلاصه مدیریتی وضعیت فروش، خرید، سودآوری، نقدینگی، بدهی/مطالبات و ارزش انبار',
      columns: [
        { key: 'group', label: 'حوزه', type: 'text' },
        { key: 'metric', label: 'نام شاخص', type: 'text' },
        { key: 'value', label: 'مقدار فعلی', type: 'currency' },
        { key: 'note', label: 'توضیح تحلیلی', type: 'text' },
      ],
      quickFilters: [
        {
          key: 'group',
          label: 'حوزه',
          columnKey: 'group',
          options: uniqueOptions(kpiRows.map((r) => String(r.group))),
        },
      ],
      defaultSort: [],
      rows: kpiRows,
    },
    {
      id: 'mgmt_monthly_summary',
      category: 'management',
      title: 'مقایسه عملکرد ماهانه (شمسی)',
      description: 'جمع‌بندی فروش، خرید، سود ناخالص و جریان نقدی در هر ماه شمسی',
      columns: [
        { key: 'monthLabel', label: 'ماه شمسی', type: 'text' },
        { key: 'salesCount', label: 'تعداد فروش', type: 'number', summable: true },
        { key: 'salesAmount', label: 'مبلغ فروش', type: 'currency', summable: true },
        { key: 'purchaseCount', label: 'تعداد خرید', type: 'number', summable: true },
        { key: 'purchaseAmount', label: 'مبلغ خرید', type: 'currency', summable: true },
        { key: 'grossProfit', label: 'سود ناخالص', type: 'currency', summable: true },
        { key: 'receipts', label: 'دریافتی‌ها', type: 'currency', summable: true },
        { key: 'payments', label: 'پرداختی‌ها', type: 'currency', summable: true },
        { key: 'netCash', label: 'جریان نقدی خالص', type: 'currency', summable: true },
      ],
      defaultSort: [{ columnKey: 'monthKey', direction: 'desc' }],
      kpis: [
        { label: 'تعداد ماه‌ها', agg: 'count', format: 'number' },
        { label: 'جمع فروش', columnKey: 'salesAmount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'جمع خرید', columnKey: 'purchaseAmount', agg: 'sum', format: 'currency' },
        { label: 'جمع سود ناخالص', columnKey: 'grossProfit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: monthlyRows,
    },

    // ---------- OTHER ----------
    {
      id: 'other_inventory',
      category: 'other',
      title: 'موجودی و ارزش‌گذاری انبار',
      description: 'ارزش کل موجودی کالاها به قیمت خرید و فروش و برآورد سود بالقوه',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'barcode', label: 'بارکد', type: 'text', defaultVisible: false },
        { key: 'name', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'stock', label: 'موجودی فعلی', type: 'number', summable: true },
        { key: 'minStock', label: 'حداقل مجاز', type: 'number' },
        {
          key: 'status',
          label: 'وضعیت',
          type: 'status',
          statusTones: { 'موجودی کافی': 'emerald', 'کمبود موجودی': 'amber', 'ناموجود': 'red' },
        },
        { key: 'purchasePrice', label: 'فی تمام‌شده (روش انبار)', type: 'currency' },
        { key: 'valuationMethod', label: 'روش قیمت‌گذاری', type: 'text' },
        { key: 'salePrice', label: 'فی فروش', type: 'currency' },
        { key: 'buyValue', label: 'ارزش خرید موجودی', type: 'currency', summable: true },
        { key: 'sellValue', label: 'ارزش فروش موجودی', type: 'currency', summable: true },
        { key: 'potentialProfit', label: 'سود بالقوه', type: 'currency', summable: true },
      ],
      quickFilters: [
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: productCategories },
        {
          key: 'status',
          label: 'وضعیت موجودی',
          columnKey: 'status',
          options: [
            { value: 'موجودی کافی', label: 'موجودی کافی' },
            { value: 'کمبود موجودی', label: 'کمبود موجودی' },
            { value: 'ناموجود', label: 'ناموجود' },
          ],
        },
      ],
      defaultSort: [{ columnKey: 'buyValue', direction: 'desc' }],
      kpis: [
        { label: 'تعداد کالاها', agg: 'count', format: 'number' },
        { label: 'ارزش به قیمت خرید', columnKey: 'buyValue', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'ارزش به قیمت فروش', columnKey: 'sellValue', agg: 'sum', format: 'currency' },
        { label: 'سود بالقوه موجودی', columnKey: 'potentialProfit', agg: 'sum', format: 'currency', tone: 'emerald' },
      ],
      rows: inventoryRows,
    },
    {
      id: 'other_low_stock',
      category: 'other',
      title: 'کالاهای نیازمند شارژ و کسری',
      description: 'کالاهایی که موجودی آن‌ها به حداقل مجاز یا صفر رسیده است و برآورد هزینه شارژ',
      columns: [
        { key: 'sku', label: 'کد کالا', type: 'text' },
        { key: 'name', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'stock', label: 'موجودی فعلی', type: 'number' },
        { key: 'minStock', label: 'حداقل مجاز', type: 'number' },
        { key: 'shortage', label: 'مقدار کسری', type: 'number', summable: true },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'purchasePrice', label: 'فی خرید', type: 'currency' },
        { key: 'restockCost', label: 'برآورد هزینه شارژ', type: 'currency', summable: true },
        {
          key: 'status',
          label: 'وضعیت',
          type: 'status',
          statusTones: { 'نیازمند شارژ': 'amber', 'ناموجود': 'red' },
        },
      ],
      quickFilters: [
        { key: 'category', label: 'دسته‌بندی', columnKey: 'category', options: productCategories },
      ],
      defaultSort: [{ columnKey: 'shortage', direction: 'desc' }],
      kpis: [
        { label: 'تعداد اقلام بحرانی', agg: 'count', format: 'number', tone: 'red' },
        { label: 'جمع مقدار کسری', columnKey: 'shortage', agg: 'sum', format: 'number' },
        { label: 'بودجه لازم شارژ', columnKey: 'restockCost', agg: 'sum', format: 'currency', tone: 'amber' },
      ],
      rows: lowStockRows,
    },
    {
      id: 'other_stock_movements',
      category: 'other',
      title: 'کاردکس و گردش انبار',
      description: 'کلیه ورود و خروج‌های کالا از فروش، خرید، اول دوره و اصلاحات انبارگردانی',
      dateColumnKey: 'date',
      columns: [
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'type', label: 'نوع حرکت', type: 'text' },
        { key: 'quantityDelta', label: 'تغییر مقدار', type: 'number', summable: true },
        { key: 'unitPrice', label: 'فی واحد', type: 'currency' },
        { key: 'value', label: 'ارزش حرکت', type: 'currency', summable: true },
        { key: 'referenceNumber', label: 'شماره مرجع', type: 'text' },
        { key: 'voucherNumber', label: 'سند حسابداری', type: 'text', linkKind: 'voucher' },
        { key: 'note', label: 'توضیحات', type: 'text' },
      ],
      quickFilters: [
        {
          key: 'type',
          label: 'نوع حرکت',
          columnKey: 'type',
          options: uniqueOptions(stockMovementRows.map((r) => String(r.type))),
        },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد گردش‌ها', agg: 'count', format: 'number' },
        { label: 'مجموع ارزش گردش', columnKey: 'value', agg: 'sum', format: 'currency', tone: 'teal' },
      ],
      rows: stockMovementRows,
    },
    {
      id: 'other_treasury',
      category: 'other',
      title: 'گزارش دریافت و پرداخت (خزانه)',
      description: 'تمامی اسناد دریافت و پرداخت با فیلتر روش تسویه، حساب بانکی/صندوق و سند مرتبط',
      dateColumnKey: 'date',
      columns: [
        { key: 'voucherNumber', label: 'شماره سند خزانه', type: 'text' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        {
          key: 'type',
          label: 'نوع عملیات',
          type: 'status',
          statusTones: { 'دریافت وجه': 'emerald', 'پرداخت وجه': 'red' },
        },
        { key: 'contactName', label: 'طرف‌حساب', type: 'text' },
        { key: 'amount', label: 'مبلغ', type: 'currency', summable: true },
        { key: 'method', label: 'روش پرداخت', type: 'text' },
        { key: 'fund', label: 'صندوق / حساب', type: 'text' },
        { key: 'referenceNumber', label: 'کد پیگیری', type: 'text' },
        { key: 'invoiceNumber', label: 'فاکتور مرتبط', type: 'text', linkKind: 'invoice' },
        { key: 'journalVoucherNumber', label: 'سند حسابداری', type: 'text', linkKind: 'voucher' },
        { key: 'description', label: 'شرح', type: 'text' },
      ],
      quickFilters: [
        {
          key: 'type',
          label: 'نوع عملیات',
          columnKey: 'type',
          options: [
            { value: 'دریافت وجه', label: 'دریافت وجه' },
            { value: 'پرداخت وجه', label: 'پرداخت وجه' },
          ],
        },
        {
          key: 'method',
          label: 'روش پرداخت',
          columnKey: 'method',
          options: uniqueOptions(treasuryRows.map((r) => String(r.method))),
        },
      ],
      defaultSort: [{ columnKey: 'date', direction: 'desc' }],
      kpis: [
        { label: 'تعداد اسناد', agg: 'count', format: 'number' },
        { label: 'جمع مبالغ', columnKey: 'amount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'میانگین هر تراکنش', columnKey: 'amount', agg: 'avg', format: 'currency' },
      ],
      rows: treasuryRows,
    },
    {
      id: 'other_checks',
      category: 'other',
      title: 'گزارش جامع چک‌ها و سررسید',
      description: 'فهرست چک‌های دریافتی و پرداختی همراه با روزهای باقیمانده تا سررسید و اسناد مرتبط',
      dateColumnKey: 'dueDate',
      columns: [
        { key: 'serialNumber', label: 'سریال چک', type: 'text', linkKind: 'check' },
        { key: 'sayadId', label: 'شناسه صیاد', type: 'text', defaultVisible: false },
        {
          key: 'type',
          label: 'نوع',
          type: 'status',
          statusTones: { 'دریافتی': 'emerald', 'پرداختی': 'amber' },
        },
        { key: 'status', label: 'وضعیت', type: 'text' },
        { key: 'bankName', label: 'بانک', type: 'text' },
        { key: 'contactName', label: 'طرف‌حساب', type: 'text' },
        { key: 'amount', label: 'مبلغ چک', type: 'currency', summable: true },
        { key: 'issueDate', label: 'تاریخ صدور', type: 'date', defaultVisible: false },
        { key: 'dueDate', label: 'تاریخ سررسید', type: 'date' },
        { key: 'daysToDue', label: 'مانده تا سررسید', type: 'number', suffix: 'روز' },
        { key: 'invoiceNumber', label: 'فاکتور مرتبط', type: 'text', linkKind: 'invoice' },
        { key: 'journalVoucherNumber', label: 'سند حسابداری', type: 'text', linkKind: 'voucher' },
        { key: 'description', label: 'توضیحات', type: 'text', defaultVisible: false },
      ],
      quickFilters: [
        {
          key: 'type',
          label: 'نوع چک',
          columnKey: 'type',
          options: [
            { value: 'دریافتی', label: 'دریافتی' },
            { value: 'پرداختی', label: 'پرداختی' },
          ],
        },
        {
          key: 'status',
          label: 'وضعیت',
          columnKey: 'status',
          options: uniqueOptions(checkRows.map((r) => String(r.status))),
        },
      ],
      defaultSort: [{ columnKey: 'dueDate', direction: 'asc' }],
      kpis: [
        { label: 'تعداد چک‌ها', agg: 'count', format: 'number' },
        { label: 'جمع مبالغ چک‌ها', columnKey: 'amount', agg: 'sum', format: 'currency', tone: 'teal' },
        { label: 'بیشترین مبلغ چک', columnKey: 'amount', agg: 'max', format: 'currency' },
      ],
      rows: checkRows,
    },
    ...buildProductControlReports(state),
    ...buildExtendedReports(state),
  ];
}

export interface BuilderDataSourceMeta {
  id: BuilderDataSourceId;
  label: string;
  description: string;
  dateColumnKey?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
}

export function getBuilderDataSources(rawState: StoreState): BuilderDataSourceMeta[] {
  const { state } = getReportableStoreState(rawState);
  const builtIn = buildAllBuiltInReports(rawState);
  const byId = new Map(builtIn.map((r) => [r.id, r]));

  const allInvoicesRows: ReportRow[] = state.invoices.map((inv) => {
    const status = getInvoiceSettlementStatus(inv);
    const cost = inv.items.reduce((s, it) => s + it.unitCost * it.quantity, 0);
    return {
      __id: inv.id,
      __invoiceId: inv.id,
      __voucherId: inv.journalVoucherId,
      invoiceNumber: inv.invoiceNumber,
      type: inv.type === 'sale' ? 'فروش' : 'خرید',
      date: inv.date,
      contactName: inv.contactName,
      screenMode: SCREEN_MODE_LABELS[inv.screenMode ?? 'simple'],
      itemCount: inv.items.length,
      subtotal: inv.subtotal,
      discount: inv.discount,
      taxAmount: inv.taxAmount,
      totalAmount: inv.totalAmount,
      profit: inv.type === 'sale' ? inv.totalAmount - cost : 0,
      paidAmount: inv.paidAmount,
      remaining: status.remaining,
      status: status.label,
      paymentMethod: inv.paymentMethod ? getPaymentMethodLabel(inv.paymentMethod) : 'چندگانه / نسیه',
      voucherNumber: inv.journalVoucherNumber || '',
    };
  });

  const allInvoiceItemsRows: ReportRow[] = [];
  const productById = new Map(state.products.map((p) => [p.id, p]));
  for (const inv of state.invoices) {
    inv.items.forEach((it, idx) => {
      const prod = productById.get(it.productId);
      const cost = it.unitCost * it.quantity;
      allInvoiceItemsRows.push({
        __id: `${inv.id}-${idx}`,
        __invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceType: inv.type === 'sale' ? 'فروش' : 'خرید',
        date: inv.date,
        contactName: inv.contactName,
        productName: it.productName,
        category: prod?.category || 'بدون دسته‌بندی',
        unit: it.unit,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        lineDiscount: it.lineDiscount,
        lineTotal: it.lineTotal,
        profit: inv.type === 'sale' ? it.lineTotal - cost : 0,
      });
    });
  }

  return [
    {
      id: 'invoices',
      label: 'فاکتورها (فروش و خرید)',
      description: 'تمام فاکتورهای فروش و خرید با جمع مبالغ، سود، تخفیف، مالیات و وضعیت تسویه',
      dateColumnKey: 'date',
      columns: [
        { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', linkKind: 'invoice' },
        { key: 'type', label: 'نوع فاکتور', type: 'text' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'contactName', label: 'طرف‌حساب', type: 'text' },
        { key: 'screenMode', label: 'حالت فروش', type: 'text' },
        { key: 'itemCount', label: 'تعداد اقلام', type: 'number', summable: true },
        { key: 'subtotal', label: 'جمع ناخالص', type: 'currency', summable: true },
        { key: 'discount', label: 'تخفیف', type: 'currency', summable: true },
        { key: 'taxAmount', label: 'مالیات', type: 'currency', summable: true },
        { key: 'totalAmount', label: 'مبلغ کل', type: 'currency', summable: true },
        { key: 'profit', label: 'سود ناخالص', type: 'currency', summable: true },
        { key: 'paidAmount', label: 'پرداخت‌شده', type: 'currency', summable: true },
        { key: 'remaining', label: 'مانده باز', type: 'currency', summable: true },
        { key: 'status', label: 'وضعیت تسویه', type: 'status', statusTones: SETTLEMENT_TONES },
        { key: 'paymentMethod', label: 'روش تسویه', type: 'text' },
        { key: 'voucherNumber', label: 'سند حسابداری', type: 'text', linkKind: 'voucher' },
      ],
      rows: allInvoicesRows,
    },
    {
      id: 'invoice_items',
      label: 'ریز اقلام فاکتورها',
      description: 'تمام سطرهای کالاهای خریداری‌شده و فروخته‌شده در فاکتورها',
      dateColumnKey: 'date',
      columns: [
        { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', linkKind: 'invoice' },
        { key: 'invoiceType', label: 'نوع', type: 'text' },
        { key: 'date', label: 'تاریخ', type: 'date' },
        { key: 'contactName', label: 'طرف‌حساب', type: 'text' },
        { key: 'productName', label: 'نام کالا', type: 'text' },
        { key: 'category', label: 'دسته‌بندی', type: 'text' },
        { key: 'unit', label: 'واحد', type: 'text' },
        { key: 'quantity', label: 'مقدار', type: 'number', summable: true },
        { key: 'unitPrice', label: 'فی واحد', type: 'currency' },
        { key: 'lineDiscount', label: 'تخفیف سطر', type: 'currency', summable: true },
        { key: 'lineTotal', label: 'جمع سطر', type: 'currency', summable: true },
        { key: 'profit', label: 'سود سطر', type: 'currency', summable: true },
      ],
      rows: allInvoiceItemsRows,
    },
    {
      id: 'contacts',
      label: 'اشخاص و مانده حساب',
      description: 'اطلاعات اشخاص، نقش، جمع بدهکار و بستانکار و مانده نهایی',
      columns: byId.get('contacts_balance')?.columns ?? [],
      rows: byId.get('contacts_balance')?.rows ?? [],
    },
    {
      id: 'products',
      label: 'کالاها و موجودی انبار',
      description: 'موجودی، حداقل مجاز، قیمت خرید و فروش، ارزش موجودی و سود بالقوه',
      columns: byId.get('other_inventory')?.columns ?? [],
      rows: byId.get('other_inventory')?.rows ?? [],
    },
    {
      id: 'transactions',
      label: 'دریافت و پرداخت (خزانه)',
      description: 'تمامی تراکنش‌های نقدی، کارت‌خوان، کارت‌به‌کارت، چک و تهاتر',
      dateColumnKey: 'date',
      columns: byId.get('other_treasury')?.columns ?? [],
      rows: byId.get('other_treasury')?.rows ?? [],
    },
    {
      id: 'checks',
      label: 'چک‌های دریافتی و پرداختی',
      description: 'سریال چک، بانک، وضعیت، سررسید و اسناد مرتبط',
      dateColumnKey: 'dueDate',
      columns: byId.get('other_checks')?.columns ?? [],
      rows: byId.get('other_checks')?.rows ?? [],
    },
    {
      id: 'journal_lines',
      label: 'آرتیکل‌های اسناد حسابداری',
      description: 'ریز تمام ردیف‌های بدهکار و بستانکار دفتر روزنامه',
      dateColumnKey: 'date',
      columns: byId.get('acc_journal_lines')?.columns ?? [],
      rows: byId.get('acc_journal_lines')?.rows ?? [],
    },
    {
      id: 'stock_movements',
      label: 'گردش انبار (کاردکس)',
      description: 'تمامی ورود و خروج‌های کالا و اصلاحات انبارگردانی',
      dateColumnKey: 'date',
      columns: byId.get('other_stock_movements')?.columns ?? [],
      rows: byId.get('other_stock_movements')?.rows ?? [],
    },
  ];
}
