import type { AppUser, CashierShift, Invoice, PaymentMethod, Transaction } from '../types/store';

export interface ChannelTotals {
  cash: number;
  pos: number;
  card_to_card: number;
  bank_transfer: number;
  check: number;
  barter: number;
  credit: number;
}

export interface ShiftReconciliationSummary {
  invoiceCount: number;
  itemsCount: number;
  totalSales: number;
  totalDiscount: number;
  averageTicket: number;
  channels: ChannelTotals;
  cashReceipts: number;
  cashPayments: number;
  posReceipts: number;
  cardToCardReceipts: number;
  bankTransferReceipts: number;
  expectedCash: number;
  expectedPos: number;
  expectedCardToCard: number;
  expectedBankTransfer: number;
  expectedCheck: number;
  expectedBarter: number;
  expectedCredit: number;
  matchedInvoices: Invoice[];
  matchedTransactions: Transaction[];
}

export interface CashierPerformanceRow {
  userId: string;
  fullName: string;
  username: string;
  isActive: boolean;
  invoiceCount: number;
  totalSales: number;
  totalDiscount: number;
  channels: ChannelTotals;
  creditPercent: number;
  shiftCount: number;
  closedShiftCount: number;
  discrepancyCount: number;
  netCashDifference: number;
  netPosDifference: number;
  openShift: CashierShift | null;
}

export const PAYMENT_CHANNEL_LABELS: Record<keyof ChannelTotals, string> = {
  cash: 'نقدی (صندوق)',
  pos: 'کارتخوان (پوز)',
  card_to_card: 'کارت به کارت',
  bank_transfer: 'واریز بانکی / شبا',
  check: 'چک',
  barter: 'تهاتر',
  credit: 'نسیه (اعتباری)',
};

export function createEmptyChannels(): ChannelTotals {
  return {
    cash: 0,
    pos: 0,
    card_to_card: 0,
    bank_transfer: 0,
    check: 0,
    barter: 0,
    credit: 0,
  };
}

export function extractInvoiceChannels(invoice: Invoice): ChannelTotals {
  const ch = createEmptyChannels();
  if (invoice.settlementLines && invoice.settlementLines.length > 0) {
    let settled = 0;
    for (const line of invoice.settlementLines) {
      const amt = Math.max(0, Number(line.amount) || 0);
      settled += amt;
      if (line.method in ch) {
        ch[line.method] += amt;
      }
    }
    const creditRemainder = Math.max(0, invoice.totalAmount - settled);
    ch.credit += creditRemainder;
    return ch;
  }

  const paid = Math.min(Math.max(0, invoice.paidAmount || 0), invoice.totalAmount);
  if (paid > 0) {
    const method: PaymentMethod = invoice.paymentMethod ?? 'cash';
    if (method in ch) {
      ch[method] += paid;
    }
  }
  const creditRemainder = Math.max(0, invoice.totalAmount - paid);
  ch.credit += creditRemainder;
  return ch;
}

export function addChannels(target: ChannelTotals, source: ChannelTotals): void {
  target.cash += source.cash;
  target.pos += source.pos;
  target.card_to_card += source.card_to_card;
  target.bank_transfer += source.bank_transfer;
  target.check += source.check;
  target.barter += source.barter;
  target.credit += source.credit;
}

export function invoiceHasChannel(invoice: Invoice, channel: keyof ChannelTotals): boolean {
  const ch = extractInvoiceChannels(invoice);
  return ch[channel] > 0;
}

export function computeShiftSummary(
  shift: Pick<
    CashierShift,
    'cashierId' | 'openedAt' | 'closedAt' | 'openingFloat' | 'scopeMode' | 'date'
  >,
  invoices: Invoice[],
  transactions: Transaction[]
): ShiftReconciliationSummary {
  const openMs = new Date(shift.openedAt).getTime();
  const closeMs = shift.closedAt ? new Date(shift.closedAt).getTime() : Number.POSITIVE_INFINITY;

  const matchedInvoices = invoices.filter((inv) => {
    if (inv.type !== 'sale') return false;
    const invMs = new Date(inv.createdAt).getTime();
    const inWindow = Number.isFinite(invMs) && invMs >= openMs && invMs <= closeMs;
    if (!inWindow) return false;
    if (shift.scopeMode === 'cashier_only') {
      return inv.cashierId === shift.cashierId;
    }
    return true;
  });

  const matchedTransactions = transactions.filter((tx) => {
    if (tx.linkedInvoiceId) return false;
    const txMs = new Date(tx.createdAt).getTime();
    const inWindow = Number.isFinite(txMs) && txMs >= openMs && txMs <= closeMs;
    if (!inWindow) return false;
    if (shift.scopeMode === 'cashier_only') {
      return tx.cashierId === shift.cashierId;
    }
    return true;
  });

  const channels = createEmptyChannels();
  let totalSales = 0;
  let totalDiscount = 0;
  let itemsCount = 0;

  for (const inv of matchedInvoices) {
    totalSales += inv.totalAmount;
    totalDiscount += inv.discount + inv.items.reduce((s, it) => s + (it.lineDiscount || 0), 0);
    itemsCount += inv.items.reduce((s, it) => s + (it.quantity || 0), 0);
    addChannels(channels, extractInvoiceChannels(inv));
  }

  let cashReceipts = 0;
  let cashPayments = 0;
  let posReceipts = 0;
  let cardToCardReceipts = 0;
  let bankTransferReceipts = 0;

  for (const tx of matchedTransactions) {
    if (tx.method === 'cash') {
      if (tx.type === 'receipt') cashReceipts += tx.amount;
      else cashPayments += tx.amount;
    } else if (tx.method === 'pos' && tx.type === 'receipt') {
      posReceipts += tx.amount;
    } else if (tx.method === 'card_to_card' && tx.type === 'receipt') {
      cardToCardReceipts += tx.amount;
    } else if (tx.method === 'bank_transfer' && tx.type === 'receipt') {
      bankTransferReceipts += tx.amount;
    }
  }

  const expectedCash = Math.max(0, shift.openingFloat + channels.cash + cashReceipts - cashPayments);
  const expectedPos = channels.pos + posReceipts;
  const expectedCardToCard = channels.card_to_card + cardToCardReceipts;
  const expectedBankTransfer = channels.bank_transfer + bankTransferReceipts;

  return {
    invoiceCount: matchedInvoices.length,
    itemsCount,
    totalSales,
    totalDiscount,
    averageTicket: matchedInvoices.length > 0 ? Math.round(totalSales / matchedInvoices.length) : 0,
    channels,
    cashReceipts,
    cashPayments,
    posReceipts,
    cardToCardReceipts,
    bankTransferReceipts,
    expectedCash,
    expectedPos,
    expectedCardToCard,
    expectedBankTransfer,
    expectedCheck: channels.check,
    expectedBarter: channels.barter,
    expectedCredit: channels.credit,
    matchedInvoices,
    matchedTransactions,
  };
}

export function computeCashierPerformance(
  users: AppUser[],
  invoices: Invoice[],
  shifts: CashierShift[],
  dateFrom?: string,
  dateTo?: string
): {
  rows: CashierPerformanceRow[];
  unassignedInvoiceCount: number;
  unassignedTotalSales: number;
  unassignedChannels: ChannelTotals;
} {
  const inRange = (dateStr: string) => {
    if (dateFrom && dateStr < dateFrom) return false;
    if (dateTo && dateStr > dateTo) return false;
    return true;
  };

  const saleInvoices = invoices.filter((inv) => inv.type === 'sale' && inRange(inv.date));
  const filteredShifts = shifts.filter((sh) => inRange(sh.date));

  const map = new Map<string, CashierPerformanceRow>();
  for (const user of users) {
    map.set(user.id, {
      userId: user.id,
      fullName: user.fullName,
      username: user.username,
      isActive: user.isActive,
      invoiceCount: 0,
      totalSales: 0,
      totalDiscount: 0,
      channels: createEmptyChannels(),
      creditPercent: 0,
      shiftCount: 0,
      closedShiftCount: 0,
      discrepancyCount: 0,
      netCashDifference: 0,
      netPosDifference: 0,
      openShift: null,
    });
  }

  let unassignedInvoiceCount = 0;
  let unassignedTotalSales = 0;
  const unassignedChannels = createEmptyChannels();

  for (const inv of saleInvoices) {
    const ch = extractInvoiceChannels(inv);
    const disc = inv.discount + inv.items.reduce((s, it) => s + (it.lineDiscount || 0), 0);
    const row = inv.cashierId ? map.get(inv.cashierId) : undefined;
    if (row) {
      row.invoiceCount += 1;
      row.totalSales += inv.totalAmount;
      row.totalDiscount += disc;
      addChannels(row.channels, ch);
    } else {
      unassignedInvoiceCount += 1;
      unassignedTotalSales += inv.totalAmount;
      addChannels(unassignedChannels, ch);
    }
  }

  for (const sh of filteredShifts) {
    const row = map.get(sh.cashierId);
    if (!row) continue;
    row.shiftCount += 1;
    if (sh.status === 'closed') {
      row.closedShiftCount += 1;
      const cashDiff = sh.cashDifference ?? 0;
      const posDiff = sh.posDifference ?? 0;
      const totalDiff = sh.totalDifference ?? cashDiff + posDiff;
      row.netCashDifference += cashDiff;
      row.netPosDifference += posDiff;
      if (Math.abs(totalDiff) > 0) {
        row.discrepancyCount += 1;
      }
    }
  }

  // Always check all shifts for currently open shift regardless of date filter
  for (const sh of shifts) {
    if (sh.status === 'open') {
      const row = map.get(sh.cashierId);
      if (row && !row.openShift) row.openShift = sh;
    }
  }

  const rows = Array.from(map.values()).map((row) => ({
    ...row,
    creditPercent:
      row.totalSales > 0 ? Math.round((row.channels.credit / row.totalSales) * 100) : 0,
  }));

  return {
    rows: rows.sort((a, b) => b.totalSales - a.totalSales || b.shiftCount - a.shiftCount),
    unassignedInvoiceCount,
    unassignedTotalSales,
    unassignedChannels,
  };
}

export function getDiscrepancyMeta(diff: number): {
  label: string;
  toneClass: string;
  prefix: string;
} {
  if (diff === 0) {
    return {
      label: 'تراز کامل',
      toneClass: 'text-emerald-700',
      prefix: '',
    };
  }
  if (diff < 0) {
    return {
      label: 'کسری صندوق',
      toneClass: 'text-red-700',
      prefix: '-',
    };
  }
  return {
    label: 'اضافی صندوق',
    toneClass: 'text-amber-700',
    prefix: '+',
  };
}

export function formatShiftTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
}
