import type {
  InventoryVoucher,
  Invoice,
  InvoiceChangeLogEntry,
  JournalVoucher,
  NetworkAuditLogItem,
  StockMovement,
  StoreState,
  Transaction,
} from '../types/store';
import {
  findDuplicateDocumentNumbers,
  findDuplicateValues,
  isMovementLinkedToDocument,
  toLatinDigits,
} from './documentCounters';

export type DocumentChainStatus =
  | 'complete'
  | 'incomplete'
  | 'discrepancy'
  | 'cancelled';

export interface DocumentHistoryEvent {
  id: string;
  action: 'created' | 'updated' | 'deleted';
  actionLabel: string;
  actor: string;
  timestamp: string;
  clientId?: string;
  stationName?: string;
  summary: string;
  diffs: InvoiceChangeLogEntry['diffs'];
}

export interface DocumentChainRecord {
  key: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceType: 'sale' | 'purchase';
  date: string;
  contactName: string;
  totalAmount: number;
  paidAmount: number;
  createdBy: string;
  status: DocumentChainStatus;
  isCancelled: boolean;
  invoice?: Invoice;
  inventoryVouchers: InventoryVoucher[];
  stockMovements: StockMovement[];
  journalVouchers: JournalVoucher[];
  transactions: Transaction[];
  history: DocumentHistoryEvent[];
  issues: DocumentDiscrepancyItem[];
}

export type DiscrepancyKind =
  | 'missing_inventory_voucher'
  | 'missing_journal_voucher'
  | 'unbalanced_journal'
  | 'invoice_journal_mismatch'
  | 'stock_movement_mismatch'
  | 'duplicate_number';

export type DiscrepancySeverity = 'critical' | 'warning';

export interface DocumentDiscrepancyItem {
  id: string;
  kind: DiscrepancyKind;
  kindLabel: string;
  severity: DiscrepancySeverity;
  targetLabel: string;
  documentId?: string;
  invoiceId?: string;
  journalVoucherId?: string;
  inventoryVoucherId?: string;
  transactionId?: string;
  productId?: string;
  expectedValue?: string;
  actualValue?: string;
  differenceAmount?: number;
  cause: string;
  solution: string;
  requiresAdminApproval: true;
}

export interface DocumentFlowFilter {
  invoiceNumber?: string;
  voucherNumber?: string;
  journalNumber?: string;
  dateFrom?: string;
  dateTo?: string;
  userQuery?: string;
  status?: 'all' | DocumentChainStatus;
}

export interface DocumentReconciliationReport {
  checkedAt: string;
  totalInvoicesChecked: number;
  totalJournalsChecked: number;
  totalProductsChecked: number;
  discrepancies: DocumentDiscrepancyItem[];
  countsByKind: Record<DiscrepancyKind, number>;
  autoFixedCount: 0;
}

export const DISCREPANCY_KIND_LABELS: Record<DiscrepancyKind, string> = {
  missing_inventory_voucher: 'فاکتور بدون حواله/رسید انبار',
  missing_journal_voucher: 'فاکتور بدون سند حسابداری',
  unbalanced_journal: 'سند حسابداری نامتوازن',
  invoice_journal_mismatch: 'اختلاف مبلغ فاکتور و سند',
  stock_movement_mismatch: 'موجودی ناسازگار با گردش کالا',
  duplicate_number: 'شماره سند تکراری',
};

export const CHAIN_STATUS_LABELS: Record<DocumentChainStatus, string> = {
  complete: 'کامل',
  incomplete: 'ناقص',
  discrepancy: 'دارای مغایرت',
  cancelled: 'ابطال / حذف‌شده',
};

function normalizeSearch(value: string | undefined | null): string {
  return toLatinDigits(String(value ?? '')).trim().toLowerCase();
}

function actionLabelOf(action: InvoiceChangeLogEntry['action']): string {
  if (action === 'created') return 'ثبت اولیه';
  if (action === 'deleted') return 'ابطال / حذف';
  return 'ویرایش';
}

function resolveClientMeta(
  entry: InvoiceChangeLogEntry,
  networkEvents: NetworkAuditLogItem[]
): { clientId?: string; stationName?: string } {
  if (entry.clientId || entry.stationName) {
    return { clientId: entry.clientId, stationName: entry.stationName };
  }
  const entryMs = Date.parse(entry.changedAt);
  if (!Number.isFinite(entryMs) || networkEvents.length === 0) {
    return {};
  }
  // Best-effort match against network audit event for the same user within ±5 minutes
  let best: NetworkAuditLogItem | undefined;
  let bestDiff = 5 * 60 * 1000;
  for (const ev of networkEvents) {
    if (entry.changedBy && ev.userFullName && ev.userFullName !== entry.changedBy) continue;
    const evMs = Date.parse(ev.timestamp);
    if (!Number.isFinite(evMs)) continue;
    const diff = Math.abs(evMs - entryMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = ev;
    }
  }
  return best ? { clientId: best.clientId, stationName: best.stationName } : {};
}

function computeJournalTotals(jv: JournalVoucher): { debit: number; credit: number } {
  if (Array.isArray(jv.lines) && jv.lines.length > 0) {
    const debit = jv.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
    const credit = jv.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
    return { debit, credit };
  }
  return {
    debit: Number(jv.totalDebit) || 0,
    credit: Number(jv.totalCredit) || 0,
  };
}

/**
 * Pure read-only reconciliation audit across invoices, inventory vouchers,
 * stock movements, journal vouchers, treasury transactions, and products.
 * NEVER modifies any record automatically.
 */
export function runDocumentDiscrepancyAudit(
  state: Pick<
    StoreState,
    | 'invoices'
    | 'inventoryVouchers'
    | 'stockMovements'
    | 'journalVouchers'
    | 'transactions'
    | 'products'
    | 'warehouseTransfers'
  >
): DocumentReconciliationReport {
  const invoices = Array.isArray(state.invoices) ? state.invoices : [];
  const inventoryVouchers = Array.isArray(state.inventoryVouchers) ? state.inventoryVouchers : [];
  const stockMovements = Array.isArray(state.stockMovements) ? state.stockMovements : [];
  const journalVouchers = Array.isArray(state.journalVouchers) ? state.journalVouchers : [];
  const transactions = Array.isArray(state.transactions) ? state.transactions : [];
  const products = Array.isArray(state.products) ? state.products : [];
  const warehouseTransfers = Array.isArray(state.warehouseTransfers) ? state.warehouseTransfers : [];

  const discrepancies: DocumentDiscrepancyItem[] = [];
  const dupBase = findDuplicateDocumentNumbers({
    invoices,
    inventoryVouchers,
    warehouseTransfers,
  });
  const dupInvSet = new Set(dupBase.invoiceNumbers);
  const dupJournalNums = findDuplicateValues(journalVouchers.map((j) => j.voucherNumber));
  const dupTxNums = findDuplicateValues(transactions.map((t) => t.voucherNumber));

  // 1) Duplicate numbers across invoices, inventory vouchers, transfers, journals, and treasury
  for (const num of dupBase.invoiceNumbers) {
    discrepancies.push({
      id: `dup-inv-${num}`,
      kind: 'duplicate_number',
      kindLabel: DISCREPANCY_KIND_LABELS.duplicate_number,
      severity: 'critical',
      targetLabel: `فاکتور شماره ${num}`,
      actualValue: `تکرار در بیش از یک فاکتور (${num})`,
      cause: 'در داده‌های قبلی بیش از یک فاکتور با شماره یکسان ثبت شده است یا شمارنده عقب مانده است.',
      solution:
        'فقط پس از بررسی و تأیید مدیر، فاکتورهای دارای شماره تکراری بررسی و در صورت نیاز با شماره معتبر جدید تفکیک یا اصلاح شوند.',
      requiresAdminApproval: true,
    });
  }
  for (const num of dupBase.inventoryVoucherNumbers) {
    discrepancies.push({
      id: `dup-iv-${num}`,
      kind: 'duplicate_number',
      kindLabel: DISCREPANCY_KIND_LABELS.duplicate_number,
      severity: 'critical',
      targetLabel: `حواله/رسید انبار شماره ${num}`,
      actualValue: `تکرار شماره ${num}`,
      cause: 'دو یا چند حواله یا رسید انبار با یک شماره ثبت شده‌اند.',
      solution:
        'شناسه و تاریخ هر حواله را بررسی کنید تا با تأیید مدیر، شماره‌گذاری اصلاح شود و گردش‌های مرتبط با شناسه یکتا بازبینی شوند.',
      requiresAdminApproval: true,
    });
  }
  for (const num of dupBase.warehouseTransferNumbers) {
    discrepancies.push({
      id: `dup-tr-${num}`,
      kind: 'duplicate_number',
      kindLabel: DISCREPANCY_KIND_LABELS.duplicate_number,
      severity: 'warning',
      targetLabel: `انتقال انبار شماره ${num}`,
      actualValue: `تکرار شماره ${num}`,
      cause: 'شماره انتقال بین انبارها در بیش از یک سند تکرار شده است.',
      solution: 'مبدأ، مقصد و تاریخ اسناد تکراری بررسی و با تأیید مدیر تعیین تکلیف شوند.',
      requiresAdminApproval: true,
    });
  }
  for (const num of dupJournalNums) {
    discrepancies.push({
      id: `dup-jv-${num}`,
      kind: 'duplicate_number',
      kindLabel: DISCREPANCY_KIND_LABELS.duplicate_number,
      severity: 'critical',
      targetLabel: `سند حسابداری شماره ${num}`,
      actualValue: `تکرار شماره ${num}`,
      cause: 'بیش از یک سند حسابداری با شماره یکسان در دفتر اسناد وجود دارد.',
      solution:
        'اسناد دارای شماره تکراری را باز کرده و با تأیید مدیر حسابداری و کنترل تاریخچه، سند اضافی ابطال یا بازشماره‌گذاری شود.',
      requiresAdminApproval: true,
    });
  }
  for (const num of dupTxNums) {
    discrepancies.push({
      id: `dup-tx-${num}`,
      kind: 'duplicate_number',
      kindLabel: DISCREPANCY_KIND_LABELS.duplicate_number,
      severity: 'warning',
      targetLabel: `سند دریافت/پرداخت شماره ${num}`,
      actualValue: `تکرار شماره ${num}`,
      cause: 'شماره سند خزانه‌داری در بیش از یک تراکنش ثبت شده است.',
      solution: 'رسیدها و پرداخت‌های هم‌شماره بررسی و با تأیید مدیر اصلاح شوند.',
      requiresAdminApproval: true,
    });
  }

  // 2) Unbalanced journal vouchers
  for (const jv of journalVouchers) {
    if (jv.isHidden) continue;
    const { debit, credit } = computeJournalTotals(jv);
    const diff = Math.round(debit - credit);
    if (diff !== 0 || !jv.isBalanced) {
      discrepancies.push({
        id: `unbal-jv-${jv.id}`,
        kind: 'unbalanced_journal',
        kindLabel: DISCREPANCY_KIND_LABELS.unbalanced_journal,
        severity: 'critical',
        targetLabel: `سند حسابداری ${jv.voucherNumber}`,
        journalVoucherId: jv.id,
        invoiceId: jv.linkedInvoiceId,
        expectedValue: `بدهکار = بستانکار`,
        actualValue: `بدهکار: ${debit.toLocaleString('en-US')} / بستانکار: ${credit.toLocaleString('en-US')}`,
        differenceAmount: Math.abs(diff),
        cause:
          diff !== 0
            ? `جمع بدهکار و بستانکار سند به اندازه ${Math.abs(diff).toLocaleString('en-US')} تومان اختلاف دارد.`
            : 'پرچم تراز سند با جمع ردیف‌های بدهکار و بستانکار هم‌خوانی ندارد.',
        solution:
          'سند حسابداری را باز کنید، ردیف ناقص یا مبلغ اشتباه را شناسایی و تنها با تأیید مدیر سند اصلاحی ثبت نمایید.',
        requiresAdminApproval: true,
      });
    }
  }

  // 3) Invoice-level checks: missing stock voucher/movement, missing journal voucher, amount mismatch
  for (const inv of invoices) {
    const invNumNorm = normalizeSearch(inv.invoiceNumber);
    const isDupInv = dupInvSet.has(toLatinDigits(inv.invoiceNumber.trim()));

    const linkedMovements = stockMovements.filter((m) =>
      isMovementLinkedToDocument(m, inv.id, inv.invoiceNumber, isDupInv)
    );
    const linkedInvVouchers = inventoryVouchers.filter(
      (v) =>
        (v.reference && invNumNorm && normalizeSearch(v.reference) === invNumNorm && !isDupInv) ||
        (v.journalVoucherId && inv.journalVoucherId && v.journalVoucherId === inv.journalVoucherId)
    );

    if (linkedMovements.length === 0 && linkedInvVouchers.length === 0) {
      discrepancies.push({
        id: `no-stock-${inv.id}`,
        kind: 'missing_inventory_voucher',
        kindLabel: DISCREPANCY_KIND_LABELS.missing_inventory_voucher,
        severity: 'warning',
        targetLabel: `فاکتور ${inv.type === 'sale' ? 'فروش' : 'خرید'} ${inv.invoiceNumber}`,
        invoiceId: inv.id,
        expectedValue: inv.type === 'sale' ? 'حواله خروج / گردش فروش' : 'رسید ورود / گردش خرید',
        actualValue: 'بدون حواله، رسید یا گردش متصل',
        cause:
          'برای این فاکتور هیچ حواله/رسید انبار یا گردش کالای متصلی با شناسه فاکتور ثبت نشده است (ممکن است به‌صورت دستی یا ناقص ثبت شده باشد).',
        solution:
          'موجودی کالاهای فاکتور را بررسی کنید و در صورت تأیید مدیر، حواله خروج (فروش) یا رسید ورود (خرید) مرتبط صادر شود.',
        requiresAdminApproval: true,
      });
    }

    const linkedJournals = journalVouchers.filter(
      (jv) =>
        !jv.isHidden &&
        (jv.linkedInvoiceId === inv.id ||
          (inv.journalVoucherId && jv.id === inv.journalVoucherId))
    );

    if (linkedJournals.length === 0) {
      discrepancies.push({
        id: `no-jv-${inv.id}`,
        kind: 'missing_journal_voucher',
        kindLabel: DISCREPANCY_KIND_LABELS.missing_journal_voucher,
        severity: 'critical',
        targetLabel: `فاکتور ${inv.type === 'sale' ? 'فروش' : 'خرید'} ${inv.invoiceNumber}`,
        invoiceId: inv.id,
        expectedValue: 'سند حسابداری متصل',
        actualValue: 'بدون سند حسابداری',
        cause:
          'صدور خودکار سند حسابداری هنگام ثبت فاکتور غیرفعال بوده، کدینگ پیش‌فرض تعریف نشده بوده یا سند حسابداری قبلاً حذف/مخفی شده است.',
        solution:
          'تنظیمات کدینگ حسابداری را کنترل کنید و پس از بررسی مدیر، سند حسابداری معادل مبلغ فاکتور صادر شود.',
        requiresAdminApproval: true,
      });
    } else {
      const primaryJv = linkedJournals[0];
      const { debit, credit } = computeJournalTotals(primaryJv);
      const jvAmount = Math.max(debit, credit);
      const invAmount = Math.round(Number(inv.totalAmount) || 0);
      const diff = Math.round(invAmount - jvAmount);
      if (diff !== 0) {
        discrepancies.push({
          id: `amt-mismatch-${inv.id}-${primaryJv.id}`,
          kind: 'invoice_journal_mismatch',
          kindLabel: DISCREPANCY_KIND_LABELS.invoice_journal_mismatch,
          severity: 'critical',
          targetLabel: `فاکتور ${inv.invoiceNumber} ↔ سند ${primaryJv.voucherNumber}`,
          invoiceId: inv.id,
          journalVoucherId: primaryJv.id,
          expectedValue: `مبلغ فاکتور: ${invAmount.toLocaleString('en-US')}`,
          actualValue: `مبلغ سند: ${jvAmount.toLocaleString('en-US')}`,
          differenceAmount: Math.abs(diff),
          cause:
            'احتمالاً فاکتور پس از صدور اولیه ویرایش شده (تخفیف، مالیات یا اقلام تغییر کرده) یا سند حسابداری بدون همگام‌سازی تغییر یافته است.',
          solution:
            'تاریخچه ویرایش فاکتور و ردیف‌های سند حسابداری را مقایسه کنید و تنها پس از تأیید مدیر، سند تعدیلی یا اصلاحی ثبت شود.',
          requiresAdminApproval: true,
        });
      }
    }
  }

  // 4) Product stock vs sum of stock movements
  const movementSumByProduct = new Map<string, number>();
  const movementCountByProduct = new Map<string, number>();
  for (const mv of stockMovements) {
    movementSumByProduct.set(
      mv.productId,
      (movementSumByProduct.get(mv.productId) ?? 0) + (Number(mv.quantityDelta) || 0)
    );
    movementCountByProduct.set(
      mv.productId,
      (movementCountByProduct.get(mv.productId) ?? 0) + 1
    );
  }

  for (const prod of products) {
    const mvCount = movementCountByProduct.get(prod.id) ?? 0;
    const mvSum = Math.round((movementSumByProduct.get(prod.id) ?? 0) * 10000) / 10000;
    const currentStock = Math.round((Number(prod.stock) || 0) * 10000) / 10000;
    if (mvCount > 0 && Math.abs(currentStock - mvSum) > 0.0001) {
      const diff = Math.round((currentStock - mvSum) * 10000) / 10000;
      discrepancies.push({
        id: `stk-drift-${prod.id}`,
        kind: 'stock_movement_mismatch',
        kindLabel: DISCREPANCY_KIND_LABELS.stock_movement_mismatch,
        severity: 'warning',
        targetLabel: `کالا: ${prod.name} (${prod.sku})`,
        productId: prod.id,
        expectedValue: `جمع گردش‌ها: ${mvSum}`,
        actualValue: `موجودی ثبت‌شده: ${currentStock}`,
        differenceAmount: Math.abs(diff),
        cause:
          'موجودی فعلی کالا بدون ثبت گردش متناظر ویرایش شده، یا سند موجودی اول دوره/تعدیل انبار ناقص ثبت شده است.',
        solution:
          'کاردکس کالا و آخرین شمارش انبارگردانی را بررسی کنید و فقط پس از تأیید مدیر، سند تعدیل اضافه/کسری انبار صادر نمایید.',
        requiresAdminApproval: true,
      });
    }
  }

  const countsByKind: Record<DiscrepancyKind, number> = {
    missing_inventory_voucher: 0,
    missing_journal_voucher: 0,
    unbalanced_journal: 0,
    invoice_journal_mismatch: 0,
    stock_movement_mismatch: 0,
    duplicate_number: 0,
  };
  for (const d of discrepancies) {
    countsByKind[d.kind] += 1;
  }

  return {
    checkedAt: new Date().toISOString(),
    totalInvoicesChecked: invoices.length,
    totalJournalsChecked: journalVouchers.filter((j) => !j.isHidden).length,
    totalProductsChecked: products.length,
    discrepancies,
    countsByKind,
    autoFixedCount: 0,
  };
}

/**
 * Builds the end-to-end auditable chain for every invoice (active AND deleted/cancelled from audit logs):
 * Invoice -> Inventory Voucher / Stock Movements -> Journal Voucher -> Treasury Transactions
 */
export function buildDocumentChains(
  state: Pick<
    StoreState,
    | 'invoices'
    | 'inventoryVouchers'
    | 'stockMovements'
    | 'journalVouchers'
    | 'transactions'
    | 'products'
    | 'warehouseTransfers'
    | 'invoiceAuditLogs'
    | 'networkEvents'
  >
): { chains: DocumentChainRecord[]; reconciliation: DocumentReconciliationReport } {
  const invoices = Array.isArray(state.invoices) ? state.invoices : [];
  const inventoryVouchers = Array.isArray(state.inventoryVouchers) ? state.inventoryVouchers : [];
  const stockMovements = Array.isArray(state.stockMovements) ? state.stockMovements : [];
  const journalVouchers = Array.isArray(state.journalVouchers) ? state.journalVouchers : [];
  const transactions = Array.isArray(state.transactions) ? state.transactions : [];
  const globalAudits = Array.isArray(state.invoiceAuditLogs) ? state.invoiceAuditLogs : [];
  const networkEvents = Array.isArray(state.networkEvents) ? state.networkEvents : [];

  const reconciliation = runDocumentDiscrepancyAudit(state);
  const issuesByInvoiceId = new Map<string, DocumentDiscrepancyItem[]>();
  for (const d of reconciliation.discrepancies) {
    if (d.invoiceId) {
      const list = issuesByInvoiceId.get(d.invoiceId) ?? [];
      list.push(d);
      issuesByInvoiceId.set(d.invoiceId, list);
    }
  }

  const dupInvSet = new Set(
    findDuplicateDocumentNumbers({ invoices }).invoiceNumbers
  );

  const chains: DocumentChainRecord[] = [];
  const seenInvoiceIds = new Set<string>();

  for (const inv of invoices) {
    seenInvoiceIds.add(inv.id);
    const isDupInv = dupInvSet.has(toLatinDigits(inv.invoiceNumber.trim()));
    const invNumNorm = normalizeSearch(inv.invoiceNumber);

    const linkedMovements = stockMovements.filter((m) =>
      isMovementLinkedToDocument(m, inv.id, inv.invoiceNumber, isDupInv)
    );
    const linkedInvVouchers = inventoryVouchers.filter(
      (v) =>
        (v.reference && invNumNorm && normalizeSearch(v.reference) === invNumNorm && !isDupInv) ||
        (v.journalVoucherId && inv.journalVoucherId && v.journalVoucherId === inv.journalVoucherId)
    );
    const linkedJournals = journalVouchers.filter(
      (jv) =>
        !jv.isHidden &&
        (jv.linkedInvoiceId === inv.id ||
          (inv.journalVoucherId && jv.id === inv.journalVoucherId))
    );
    const linkedTxs = transactions.filter(
      (tx) =>
        tx.linkedInvoiceId === inv.id ||
        (!tx.linkedInvoiceId &&
          tx.linkedInvoiceNumber &&
          invNumNorm &&
          normalizeSearch(tx.linkedInvoiceNumber) === invNumNorm &&
          !isDupInv)
    );

    // Combine invoice.auditHistory + global invoiceAuditLogs for this invoiceId (deduplicated)
    const rawLogsMap = new Map<string, InvoiceChangeLogEntry>();
    for (const log of inv.auditHistory ?? []) {
      rawLogsMap.set(log.id, log);
    }
    for (const log of globalAudits) {
      if (log.invoiceId === inv.id) {
        rawLogsMap.set(log.id, log);
      }
    }
    const history: DocumentHistoryEvent[] = Array.from(rawLogsMap.values())
      .sort((a, b) => b.changedAt.localeCompare(a.changedAt))
      .map((entry) => {
        const clientMeta = resolveClientMeta(entry, networkEvents);
        return {
          id: entry.id,
          action: entry.action,
          actionLabel: actionLabelOf(entry.action),
          actor: entry.changedBy || 'نامشخص',
          timestamp: entry.changedAt,
          clientId: clientMeta.clientId,
          stationName: clientMeta.stationName,
          summary: entry.summary,
          diffs: entry.diffs ?? [],
        };
      });

    if (history.length === 0) {
      history.push({
        id: `synthetic-create-${inv.id}`,
        action: 'created',
        actionLabel: 'ثبت اولیه',
        actor: inv.cashierName || 'کاربر ثبت‌کننده',
        timestamp: inv.createdAt,
        summary: `صدور فاکتور ${inv.invoiceNumber}`,
        diffs: [],
      });
    }

    const issues = issuesByInvoiceId.get(inv.id) ?? [];
    const hasStockStep = linkedInvVouchers.length > 0 || linkedMovements.length > 0;
    const hasJournalStep = linkedJournals.length > 0;
    const status: DocumentChainStatus =
      issues.length > 0
        ? 'discrepancy'
        : hasStockStep && hasJournalStep
          ? 'complete'
          : 'incomplete';

    chains.push({
      key: inv.id,
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      invoiceType: inv.type,
      date: inv.date,
      contactName: inv.contactName,
      totalAmount: inv.totalAmount,
      paidAmount: inv.paidAmount,
      createdBy: inv.cashierName || history[history.length - 1]?.actor || 'نامشخص',
      status,
      isCancelled: false,
      invoice: inv,
      inventoryVouchers: linkedInvVouchers,
      stockMovements: linkedMovements,
      journalVouchers: linkedJournals,
      transactions: linkedTxs,
      history,
      issues,
    });
  }

  // Include cancelled / deleted invoices preserved inside global invoiceAuditLogs
  const deletedByInvId = new Map<string, InvoiceChangeLogEntry[]>();
  for (const log of globalAudits) {
    if (seenInvoiceIds.has(log.invoiceId)) continue;
    const arr = deletedByInvId.get(log.invoiceId) ?? [];
    arr.push(log);
    deletedByInvId.set(log.invoiceId, arr);
  }
  for (const [invId, entries] of deletedByInvId.entries()) {
    const sorted = [...entries].sort((a, b) => b.changedAt.localeCompare(a.changedAt));
    const latest = sorted[0];
    const hasDeleted = sorted.some((e) => e.action === 'deleted');
    if (!hasDeleted) continue;

    const history: DocumentHistoryEvent[] = sorted.map((entry) => {
      const clientMeta = resolveClientMeta(entry, networkEvents);
      return {
        id: entry.id,
        action: entry.action,
        actionLabel: actionLabelOf(entry.action),
        actor: entry.changedBy || 'نامشخص',
        timestamp: entry.changedAt,
        clientId: clientMeta.clientId,
        stationName: clientMeta.stationName,
        summary: entry.summary,
        diffs: entry.diffs ?? [],
      };
    });

    chains.push({
      key: `cancelled-${invId}`,
      invoiceId: invId,
      invoiceNumber: latest.invoiceNumber,
      invoiceType: latest.invoiceType,
      date: latest.changedAt.slice(0, 10),
      contactName: '— (سند حذف/ابطال شده)',
      totalAmount: 0,
      paidAmount: 0,
      createdBy: sorted[sorted.length - 1]?.changedBy || 'نامشخص',
      status: 'cancelled',
      isCancelled: true,
      inventoryVouchers: [],
      stockMovements: [],
      journalVouchers: journalVouchers.filter((jv) => jv.linkedInvoiceId === invId),
      transactions: transactions.filter((tx) => tx.linkedInvoiceId === invId),
      history,
      issues: [],
    });
  }

  chains.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    return (b.invoice?.createdAt || b.history[0]?.timestamp || '').localeCompare(
      a.invoice?.createdAt || a.history[0]?.timestamp || ''
    );
  });

  return { chains, reconciliation };
}

export function filterDocumentChains(
  chains: DocumentChainRecord[],
  filter: DocumentFlowFilter
): DocumentChainRecord[] {
  const qInv = normalizeSearch(filter.invoiceNumber);
  const qVoucher = normalizeSearch(filter.voucherNumber);
  const qJournal = normalizeSearch(filter.journalNumber);
  const qUser = normalizeSearch(filter.userQuery);
  const status = filter.status && filter.status !== 'all' ? filter.status : null;

  return chains.filter((c) => {
    if (status && c.status !== status) return false;
    if (filter.dateFrom && c.date < filter.dateFrom) return false;
    if (filter.dateTo && c.date > filter.dateTo) return false;
    if (qInv && !normalizeSearch(c.invoiceNumber).includes(qInv)) return false;

    if (qVoucher) {
      const matchVoucher = c.inventoryVouchers.some((v) =>
        normalizeSearch(v.voucherNumber).includes(qVoucher)
      );
      const matchMv = c.stockMovements.some((m) =>
        normalizeSearch(m.referenceNumber).includes(qVoucher)
      );
      if (!matchVoucher && !matchMv) return false;
    }

    if (qJournal) {
      const matchJv = c.journalVouchers.some((j) =>
        normalizeSearch(j.voucherNumber).includes(qJournal)
      );
      if (!matchJv) return false;
    }

    if (qUser) {
      const matchCreator = normalizeSearch(c.createdBy).includes(qUser);
      const matchHistory = c.history.some(
        (h) =>
          normalizeSearch(h.actor).includes(qUser) ||
          normalizeSearch(h.clientId).includes(qUser) ||
          normalizeSearch(h.stationName).includes(qUser)
      );
      if (!matchCreator && !matchHistory) return false;
    }

    return true;
  });
}
