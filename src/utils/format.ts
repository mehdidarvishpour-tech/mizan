import type {
  Contact,
  ContactLedgerRow,
  ContactRole,
  Invoice,
  PaymentMethod,
  Product,
  StockMovement,
  StockMovementType,
  StoreState,
  Transaction,
} from '../types/store';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

export function formatNumber(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const formatted = new Intl.NumberFormat('fa-IR', { useGrouping: true }).format(Math.abs(safe));
  return safe < 0 ? `${formatted}-` : formatted;
}

export function formatDecimal(amount: number, maxFractionDigits = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat('fa-IR', {
    useGrouping: true,
    maximumFractionDigits: maxFractionDigits,
  }).format(Math.abs(safe));
  return safe < 0 ? `${formatted}-` : formatted;
}

export function formatToman(amount: number): string {
  return `${formatNumber(amount)} تومان`;
}

export function formatJalaliDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return toPersianDigits(isoDate);
  const dateObj = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dateObj);
  } catch {
    return toPersianDigits(isoDate);
  }
}

export function formatJalaliShort(isoDate: string): string {
  if (!isoDate) return '—';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return toPersianDigits(isoDate);
  const dateObj = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      month: 'short',
      day: 'numeric',
    }).format(dateObj);
  } catch {
    return toPersianDigits(isoDate);
  }
}

export function todayISODate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatTimeFa(
  isoOrDate?: string | Date | number | null,
  includeSeconds = true
): string {
  if (isoOrDate === undefined || isoOrDate === null || isoOrDate === '') return '—';
  const d =
    isoOrDate instanceof Date
      ? isoOrDate
      : typeof isoOrDate === 'number'
        ? new Date(isoOrDate)
        : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      ...(includeSeconds ? { second: '2-digit' } : {}),
      hour12: false,
    }).format(d);
  } catch {
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return toPersianDigits(includeSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`);
  }
}

export function formatJalaliDateTime(
  isoDate: string,
  createdAt?: string | null,
  includeSeconds = false
): string {
  const datePart = formatJalaliDate(isoDate);
  if (!createdAt) return datePart;
  const timePart = formatTimeFa(createdAt, includeSeconds);
  if (timePart === '—') return datePart;
  return `${datePart} · ${timePart}`;
}

export function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getRoleLabel(role: ContactRole): string {
  switch (role) {
    case 'buyer':
      return 'خریدار';
    case 'seller':
      return 'فروشنده';
    case 'both':
      return 'خریدار و فروشنده';
  }
}

export function getPaymentMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'cash':
      return 'نقدی';
    case 'pos':
      return 'کارتی (پوز)';
    case 'card_to_card':
      return 'کارت به کارت';
    case 'bank_transfer':
      return 'واریز بانکی / شبا';
    case 'barter':
      return 'تهاتر';
    case 'check':
      return 'چک';
  }
}

export function getMovementTypeLabel(type: StockMovementType): string {
  switch (type) {
    case 'sale':
      return 'خروج فروش';
    case 'purchase':
      return 'ورود خرید';
    case 'adjustment_in':
      return 'افزایش انبارگردانی';
    case 'adjustment_out':
      return 'کسر ضایعات / اصلاح';
    case 'opening':
      return 'موجودی اول دوره';
    case 'transfer_in':
      return 'انتقال ورودی بین انبار';
    case 'transfer_out':
      return 'انتقال خروجی بین انبار';
    case 'waste':
      return 'انتقال به ضایعات';
    case 'theft_loss':
      return 'ثبت دزدی / مفقودی و کسری';
    case 'supplier_return':
      return 'برگشت به تأمین‌کننده';
    case 'customer_return':
      return 'برگشت از فروش';
  }
}

/**
 * Positive balance => بدهکار (Contact owes us money)
 * Negative balance => بستانکار (We owe contact money)
 * Zero => تسویه (Settled)
 */
export function computeContactBalance(
  contact: Contact,
  invoices: Invoice[],
  transactions: Transaction[]
): number {
  let balance = contact.openingBalance;

  for (const inv of invoices) {
    if (inv.contactId !== contact.id) continue;
    if (inv.type === 'sale') {
      balance += inv.totalAmount;
    } else {
      balance -= inv.totalAmount;
    }
  }

  for (const tx of transactions) {
    if (tx.contactId !== contact.id) continue;
    if (tx.type === 'receipt') {
      balance -= tx.amount;
    } else {
      balance += tx.amount;
    }
  }

  return balance;
}

export function computeContactLedger(
  contact: Contact,
  invoices: Invoice[],
  transactions: Transaction[]
): ContactLedgerRow[] {
  interface RawEntry {
    id: string;
    date: string;
    createdAt: string;
    reference: string;
    description: string;
    debit: number;
    credit: number;
  }

  const entries: RawEntry[] = [];

  if (contact.openingBalance !== 0) {
    entries.push({
      id: `open-${contact.id}`,
      date: contact.createdAt.slice(0, 10),
      createdAt: '0000-01-01T00:00:00Z',
      reference: 'افتتاحیه',
      description: 'مانده اول دوره',
      debit: contact.openingBalance > 0 ? contact.openingBalance : 0,
      credit: contact.openingBalance < 0 ? Math.abs(contact.openingBalance) : 0,
    });
  }

  for (const inv of invoices) {
    if (inv.contactId !== contact.id) continue;
    if (inv.type === 'sale') {
      entries.push({
        id: `inv-${inv.id}`,
        date: inv.date,
        createdAt: inv.createdAt,
        reference: inv.invoiceNumber,
        description: `فاکتور فروش (${toPersianDigits(inv.items.length)} قلم کالا)`,
        debit: inv.totalAmount,
        credit: 0,
      });
    } else {
      entries.push({
        id: `inv-${inv.id}`,
        date: inv.date,
        createdAt: inv.createdAt,
        reference: inv.invoiceNumber,
        description: `فاکتور خرید (${toPersianDigits(inv.items.length)} قلم کالا)`,
        debit: 0,
        credit: inv.totalAmount,
      });
    }
  }

  for (const tx of transactions) {
    if (tx.contactId !== contact.id) continue;
    if (tx.type === 'receipt') {
      entries.push({
        id: `tx-${tx.id}`,
        date: tx.date,
        createdAt: tx.createdAt,
        reference: tx.voucherNumber,
        description: `دریافت وجه — ${getPaymentMethodLabel(tx.method)}${tx.description ? ` (${tx.description})` : ''}`,
        debit: 0,
        credit: tx.amount,
      });
    } else {
      entries.push({
        id: `tx-${tx.id}`,
        date: tx.date,
        createdAt: tx.createdAt,
        reference: tx.voucherNumber,
        description: `پرداخت وجه — ${getPaymentMethodLabel(tx.method)}${tx.description ? ` (${tx.description})` : ''}`,
        debit: tx.amount,
        credit: 0,
      });
    }
  }

  entries.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAt.localeCompare(b.createdAt);
  });

  let running = 0;
  return entries.map((e) => {
    running += e.debit - e.credit;
    return {
      id: e.id,
      date: e.date,
      reference: e.reference,
      description: e.description,
      debit: e.debit,
      credit: e.credit,
      runningBalance: running,
    };
  });
}

export function computeTreasurySummary(state: StoreState) {
  let cashBalance = state.settings.openingCash;
  let bankBalance = state.settings.openingBank;
  let totalReceipts = 0;
  let totalPayments = 0;

  for (const tx of state.transactions) {
    if (tx.method === 'barter') continue; // تهاتر موجب جابجایی نقدی یا بانکی نمی‌شود
    if (tx.type === 'receipt') {
      totalReceipts += tx.amount;
      if (tx.fund === 'cash_register') cashBalance += tx.amount;
      else bankBalance += tx.amount;
    } else {
      totalPayments += tx.amount;
      if (tx.fund === 'cash_register') cashBalance -= tx.amount;
      else bankBalance -= tx.amount;
    }
  }

  return {
    cashBalance,
    bankBalance,
    totalLiquid: cashBalance + bankBalance,
    totalReceipts,
    totalPayments,
    netCashFlow: totalReceipts - totalPayments,
  };
}

export function computeProductKardex(product: Product, movements: StockMovement[]) {
  const filtered = movements
    .filter((m) => m.productId === product.id)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.createdAt.localeCompare(b.createdAt);
    });

  // Compute starting stock prior to recorded movements so final running balance equals current product.stock
  const totalDelta = filtered.reduce((acc, m) => acc + m.quantityDelta, 0);
  let running = product.stock - totalDelta;

  return filtered.map((m) => {
    running += m.quantityDelta;
    return {
      ...m,
      runningStock: running,
    };
  });
}

export function getInvoiceSettlementStatus(invoice: Invoice): {
  label: string;
  tone: 'settled' | 'partial' | 'unpaid';
  remaining: number;
} {
  const remaining = Math.max(0, invoice.totalAmount - invoice.paidAmount);
  if (remaining === 0) {
    return { label: 'تسویه شده', tone: 'settled', remaining: 0 };
  }
  if (invoice.paidAmount > 0) {
    return { label: 'تسویه جزئی', tone: 'partial', remaining };
  }
  return { label: 'نسیه (پرداخت نشده)', tone: 'unpaid', remaining };
}
