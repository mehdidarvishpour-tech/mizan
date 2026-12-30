import { Decimal, sumDecimals } from '../../shared/decimal';
import type { StoreState } from '../types/store';
import { getPendingDeleteIdSet } from './pendingDeletions';

export interface ReportFilterStats {
  hiddenInvoices: number;
  hiddenProducts: number;
  hiddenContacts: number;
  hiddenChecks: number;
  hiddenTransactions: number;
  hiddenVouchers: number;
  totalExcluded: number;
}

/**
 * Returns a clean, reportable snapshot of StoreState that consistently excludes:
 * - Stage-1 hidden ("pending_approval") records across invoices, products,
 *   contacts, checks, treasury transactions, and journal vouchers
 * - Journal vouchers explicitly flagged `isHidden`
 *
 * Also returns excluded counts so UI screens can report full transparency
 * without modifying the original StoreState.
 */
export function getReportableStoreState(state: StoreState): {
  state: StoreState;
  stats: ReportFilterStats;
} {
  const pending = state.pendingDeletions;
  const hiddenInvIds = getPendingDeleteIdSet(pending, 'invoice');
  const hiddenProductIds = getPendingDeleteIdSet(pending, 'product');
  const hiddenContactIds = getPendingDeleteIdSet(pending, 'contact');
  const hiddenCheckIds = getPendingDeleteIdSet(pending, 'check');
  const hiddenTxIds = getPendingDeleteIdSet(pending, 'transaction');
  const hiddenVoucherIds = getPendingDeleteIdSet(pending, 'journal_voucher');

  const invoices =
    hiddenInvIds.size > 0
      ? state.invoices.filter((i) => !hiddenInvIds.has(i.id))
      : state.invoices;
  const products =
    hiddenProductIds.size > 0
      ? state.products.filter((p) => !hiddenProductIds.has(p.id))
      : state.products;
  const contacts =
    hiddenContactIds.size > 0
      ? state.contacts.filter((c) => !hiddenContactIds.has(c.id))
      : state.contacts;
  const checks =
    hiddenCheckIds.size > 0
      ? state.checks.filter((c) => !hiddenCheckIds.has(c.id))
      : state.checks;
  const transactions =
    hiddenTxIds.size > 0
      ? state.transactions.filter((t) => !hiddenTxIds.has(t.id))
      : state.transactions;
  const journalVouchers = state.journalVouchers.filter(
    (v) => !v.isHidden && !hiddenVoucherIds.has(v.id)
  );

  const invoiceReturns =
    hiddenInvIds.size > 0
      ? (state.invoiceReturns ?? []).filter((r) => !hiddenInvIds.has(r.sourceInvoiceId))
      : state.invoiceReturns;

  const stats: ReportFilterStats = {
    hiddenInvoices: state.invoices.length - invoices.length,
    hiddenProducts: state.products.length - products.length,
    hiddenContacts: state.contacts.length - contacts.length,
    hiddenChecks: state.checks.length - checks.length,
    hiddenTransactions: state.transactions.length - transactions.length,
    hiddenVouchers: state.journalVouchers.length - journalVouchers.length,
    totalExcluded:
      state.invoices.length -
      invoices.length +
      (state.products.length - products.length) +
      (state.contacts.length - contacts.length) +
      (state.checks.length - checks.length) +
      (state.transactions.length - transactions.length) +
      (state.journalVouchers.length - journalVouchers.length),
  };

  if (stats.totalExcluded === 0) {
    return { state, stats };
  }

  return {
    state: {
      ...state,
      invoices,
      products,
      contacts,
      checks,
      transactions,
      journalVouchers,
      invoiceReturns,
    },
    stats,
  };
}

/**
 * Exact Decimal summation returning a safe JS number for table/KPI rendering,
 * avoiding floating-point drift on monetary totals.
 */
export function sumExactMoney(values: ReadonlyArray<number | string | null | undefined>): number {
  if (values.length === 0) return 0;
  try {
    const cleaned = values.map((v) => {
      if (v === null || v === undefined || v === '') return '0';
      const n = Number(v);
      return Number.isFinite(n) ? String(v) : '0';
    });
    return Number(sumDecimals(cleaned).toString());
  } catch {
    return values.reduce<number>((acc, v) => acc + (Number(v) || 0), 0);
  }
}

export function subtractExactMoney(a: number | string, b: number | string): number {
  try {
    return Number(Decimal.from(String(a ?? 0)).sub(Decimal.from(String(b ?? 0))).toString());
  } catch {
    return (Number(a) || 0) - (Number(b) || 0);
  }
}
