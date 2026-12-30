import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck2,
  FilterX,
  History,
  Monitor,
  Package,
  Plus,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  InventoryVoucher,
  Invoice,
  JournalVoucher,
  StockMovement,
  Transaction,
} from '../types/store';
import {
  CHAIN_STATUS_LABELS,
  DISCREPANCY_KIND_LABELS,
  type DiscrepancyKind,
  type DocumentChainRecord,
  type DocumentChainStatus,
  type DocumentDiscrepancyItem,
  type DocumentReconciliationReport,
  buildDocumentChains,
  filterDocumentChains,
  runDocumentDiscrepancyAudit,
} from '../utils/documentFlowAudit';
import {
  formatJalaliDate,
  formatToman,
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { JalaliDatePicker } from './JalaliDatePicker';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { Modal } from './Modal';
import { getAuthHeaders } from '../utils/sqlApiClient';
import { assertJournalBalanced } from '../../shared/accountingInvariants';

interface DocumentFlowControlViewProps {
  isAdmin?: boolean;
  currentUserName?: string;
}

function formatDateTimeFa(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function statusBadgeStyle(status: DocumentChainStatus): string {
  if (status === 'complete') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (status === 'discrepancy') return 'bg-rose-50 text-rose-800 border-rose-200';
  if (status === 'cancelled') return 'bg-slate-200 text-slate-700 border-slate-300';
  return 'bg-amber-50 text-amber-900 border-amber-300';
}

const MOVEMENT_TYPE_LABELS: Record<StockMovement['type'], string> = {
  sale: 'خروج بابت فروش',
  purchase: 'ورود بابت خرید',
  adjustment_in: 'تعدیل افزایشی',
  adjustment_out: 'تعدیل کاهشی',
  opening: 'موجودی اول دوره',
  transfer_in: 'انتقال ورودی',
  transfer_out: 'انتقال خروجی',
  waste: 'ضایعات',
  theft_loss: 'کسری / سرقت',
  supplier_return: 'مرجوعی به تأمین‌کننده',
  customer_return: 'برگشت از فروش مشتری',
};

const ALL_DISCREPANCY_KINDS: DiscrepancyKind[] = [
  'missing_inventory_voucher',
  'missing_journal_voucher',
  'unbalanced_journal',
  'invoice_journal_mismatch',
  'stock_movement_mismatch',
  'duplicate_number',
];

export const DocumentFlowControlView: React.FC<DocumentFlowControlViewProps> = ({
  isAdmin = false,
  currentUserName = 'کاربر سیستم',
}) => {
  const { state } = useStore();

  // Search filters
  const [invoiceNumberFilter, setInvoiceNumberFilter] = useState('');
  const [voucherNumberFilter, setVoucherNumberFilter] = useState('');
  const [journalNumberFilter, setJournalNumberFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | DocumentChainStatus>('all');

  // Expanded history rows & reconciliation view
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [reconciliationReport, setReconciliationReport] =
    useState<DocumentReconciliationReport | null>(null);
  const [showReconciliation, setShowReconciliation] = useState(false);
  const [discrepancyKindFilter, setDiscrepancyKindFilter] = useState<'all' | DiscrepancyKind>('all');
  const [reviewedIds, setReviewedIds] = useState<Record<string, { by: string; at: string }>>({});
  const [confirmReviewItem, setConfirmReviewItem] = useState<DocumentDiscrepancyItem | null>(null);

  // Linked document preview modals
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewJournal, setPreviewJournal] = useState<JournalVoucher | null>(null);
  const [previewStockChain, setPreviewStockChain] = useState<DocumentChainRecord | null>(null);
  const [previewInventoryVoucher, setPreviewInventoryVoucher] = useState<InventoryVoucher | null>(
    null
  );
  const [previewTransactions, setPreviewTransactions] = useState<Transaction[] | null>(null);

  // Formal reversal / adjustment modal state (Rules 5, 6, 7, 8, 13)
  type ReversalMode = 'reverse_invoice' | 'reverse_journal' | 'adjust_journal';
  interface AdjustLineDraft {
    accountCode: string;
    accountName: string;
    debit: string;
    credit: string;
    description: string;
  }
  const [reversalTarget, setReversalTarget] = useState<DocumentChainRecord | null>(null);
  const [reversalMode, setReversalMode] = useState<ReversalMode>('reverse_invoice');
  const [reversalReason, setReversalReason] = useState('');
  const [reversalDate, setReversalDate] = useState(() => todayISODate());
  const [adjustLines, setAdjustLines] = useState<AdjustLineDraft[]>([]);
  const [reversalSubmitting, setReversalSubmitting] = useState(false);
  const [reversalError, setReversalError] = useState<string | null>(null);
  const [reversalSuccess, setReversalSuccess] = useState<{
    message: string;
    number?: string;
    auditHash?: string;
  } | null>(null);

  const openReversalModal = (chain: DocumentChainRecord) => {
    setReversalTarget(chain);
    setReversalReason('');
    setReversalDate(todayISODate());
    setReversalError(null);
    setReversalSuccess(null);
    const defaultMode: ReversalMode = chain.invoice
      ? 'reverse_invoice'
      : 'reverse_journal';
    setReversalMode(defaultMode);
    const firstJournal = chain.journalVouchers[0];
    if (firstJournal && firstJournal.lines.length > 0) {
      setAdjustLines(
        firstJournal.lines.map((l) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: String(l.debit ?? 0),
          credit: String(l.credit ?? 0),
          description: l.description || '',
        }))
      );
    } else {
      setAdjustLines([
        { accountCode: '', accountName: '', debit: '0', credit: '0', description: '' },
        { accountCode: '', accountName: '', debit: '0', credit: '0', description: '' },
      ]);
    }
  };

  const reversalDraftPayload = useMemo(
    () => ({
      targetInvoiceId: reversalTarget?.invoice?.id ?? null,
      targetJournalId: reversalTarget?.journalVouchers[0]?.id ?? null,
      reversalMode,
      reversalReason,
      reversalDate,
      adjustLines,
    }),
    [reversalTarget, reversalMode, reversalReason, reversalDate, adjustLines]
  );

  const { clearSavedDraft: clearReversalDraft } = useFormCrashDraft<typeof reversalDraftPayload>({
    formId: 'document_reversal_form',
    view: 'document_flow',
    label: 'فرم سند اصلاحی / معکوس',
    summary: reversalReason.trim().slice(0, 32) || undefined,
    isDirty: Boolean(reversalTarget) && reversalReason.trim().length > 0,
    data: reversalDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setReversalMode(d.reversalMode ?? 'reverse_invoice');
      setReversalReason(d.reversalReason || '');
      setReversalDate(d.reversalDate || todayISODate());
      if (Array.isArray(d.adjustLines)) setAdjustLines(d.adjustLines);
      if (d.targetInvoiceId || d.targetJournalId) {
        const matched = chains.find(
          (c) =>
            (d.targetInvoiceId && c.invoice?.id === d.targetInvoiceId) ||
            (d.targetJournalId && c.journalVouchers.some((v) => v.id === d.targetJournalId))
        );
        if (matched) setReversalTarget(matched);
      }
    },
  });

  const handleSubmitReversal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversalTarget) return;
    setReversalError(null);
    setReversalSuccess(null);

    const cleanReason = reversalReason.trim();
    if (cleanReason.length < 5) {
      setReversalError('ثبت علت مشخص (حداقل ۵ کاراکتر) الزامی است.');
      return;
    }

    let endpoint = '';
    let payload: Record<string, unknown> = {};

    if (reversalMode === 'reverse_invoice') {
      if (!reversalTarget.invoice?.id) {
        setReversalError('شناسه فاکتور برای صدور سند معکوس یافت نشد.');
        return;
      }
      endpoint = '/api/documents/reverse-invoice';
      payload = {
        originalInvoiceId: reversalTarget.invoice.id,
        reason: cleanReason,
        reversalDate,
      };
    } else if (reversalMode === 'reverse_journal') {
      const journal = reversalTarget.journalVouchers[0];
      if (!journal?.id) {
        setReversalError('سند حسابداری متصل برای ابطال معکوس یافت نشد.');
        return;
      }
      endpoint = '/api/documents/reverse-journal';
      payload = {
        originalVoucherId: journal.id,
        reason: cleanReason,
        reversalDate,
      };
    } else {
      const journal = reversalTarget.journalVouchers[0];
      if (!journal?.id) {
        setReversalError('سند حسابداری متصل برای صدور سند اصلاحی یافت نشد.');
        return;
      }
      const normalizedLines = adjustLines.map((l) => ({
        accountCode: l.accountCode.trim(),
        accountName: l.accountName.trim(),
        debit: l.debit.trim() || '0',
        credit: l.credit.trim() || '0',
        description: l.description.trim() || undefined,
      }));
      if (normalizedLines.some((l) => !l.accountCode || !l.accountName)) {
        setReversalError('کد و نام حساب برای تمام ردیف‌های سند اصلاحی الزامی است.');
        return;
      }
      try {
        assertJournalBalanced(
          normalizedLines.map((l) => ({
            accountCode: l.accountCode,
            accountName: l.accountName,
            debit: l.debit,
            credit: l.credit,
          }))
        );
      } catch (err) {
        setReversalError(
          err instanceof Error
            ? `سند اصلاحی تراز نیست: ${err.message}`
            : 'جمع بدهکار و بستانکار سند اصلاحی برابر نیست.'
        );
        return;
      }
      endpoint = '/api/documents/adjust-journal';
      payload = {
        originalVoucherId: journal.id,
        reason: cleanReason,
        adjustmentDate: reversalDate,
        lines: normalizedLines,
      };
    }

    setReversalSubmitting(true);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503) {
        setReversalError('اتصال SQL Server برقرار نیست؛ صدور سند رسمی معکوس/اصلاحی فقط با سرور مرکزی انجام می‌شود.');
        return;
      }
      if (!res.ok || !data.ok) {
        setReversalError(data.error || 'صدور سند رسمی ناموفق بود.');
        return;
      }
      const newNumber = data.newDocumentNumber || data.newJournalVoucherNumber || undefined;
      clearReversalDraft();
      setReversalSuccess({
        message: 'سند رسمی بدون تغییر یا حذف سند اصلی ثبت شد و در زنجیره ممیزی قرار گرفت.',
        number: newNumber,
        auditHash: data.auditEntryHash ? String(data.auditEntryHash).slice(0, 14) : undefined,
      });
    } catch {
      setReversalError('امکان ارتباط با سرور مرکزی وجود ندارد.');
    } finally {
      setReversalSubmitting(false);
    }
  };

  const { chains, reconciliation: liveReconciliation } = useMemo(
    () => buildDocumentChains(state),
    [state]
  );

  const filteredChains = useMemo(
    () =>
      filterDocumentChains(chains, {
        invoiceNumber: invoiceNumberFilter,
        voucherNumber: voucherNumberFilter,
        journalNumber: journalNumberFilter,
        dateFrom,
        dateTo,
        userQuery,
        status: statusFilter,
      }),
    [
      chains,
      invoiceNumberFilter,
      voucherNumberFilter,
      journalNumberFilter,
      dateFrom,
      dateTo,
      userQuery,
      statusFilter,
    ]
  );

  const counts = useMemo(() => {
    let complete = 0;
    let incomplete = 0;
    let discrepancy = 0;
    let cancelled = 0;
    for (const c of chains) {
      if (c.status === 'complete') complete += 1;
      else if (c.status === 'incomplete') incomplete += 1;
      else if (c.status === 'discrepancy') discrepancy += 1;
      else if (c.status === 'cancelled') cancelled += 1;
    }
    return { total: chains.length, complete, incomplete, discrepancy, cancelled };
  }, [chains]);

  const activeReport = reconciliationReport ?? liveReconciliation;
  const visibleDiscrepancies = useMemo(() => {
    if (discrepancyKindFilter === 'all') return activeReport.discrepancies;
    return activeReport.discrepancies.filter((d) => d.kind === discrepancyKindFilter);
  }, [activeReport, discrepancyKindFilter]);

  const toggleExpanded = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleRunDiscrepancyCheck = () => {
    const fresh = runDocumentDiscrepancyAudit(state);
    setReconciliationReport(fresh);
    setDiscrepancyKindFilter('all');
    setShowReconciliation(true);
  };

  const clearFilters = () => {
    setInvoiceNumberFilter('');
    setVoucherNumberFilter('');
    setJournalNumberFilter('');
    setDateFrom('');
    setDateTo('');
    setUserQuery('');
    setStatusFilter('all');
  };

  const handleOpenInvoiceById = (invoiceId?: string) => {
    if (!invoiceId) return;
    const found = state.invoices.find((i) => i.id === invoiceId);
    if (found) setPreviewInvoice(found);
  };

  const handleOpenJournalById = (journalId?: string) => {
    if (!journalId) return;
    const found = state.journalVouchers.find((j) => j.id === journalId);
    if (found) setPreviewJournal(found);
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    // Sheet 1: Document chains
    const chainRows = filteredChains.map((c) => ({
      'شماره فاکتور': c.invoiceNumber,
      'نوع سند': c.invoiceType === 'sale' ? 'فروش' : 'خرید',
      'تاریخ': formatJalaliDate(c.date),
      'طرف‌حساب': c.contactName,
      'مبلغ کل (تومان)': c.totalAmount,
      'پرداخت/دریافت شده': c.paidAmount,
      'حواله/رسید انبار':
        c.inventoryVouchers.map((v) => v.voucherNumber).join('، ') ||
        (c.stockMovements.length > 0 ? `${c.stockMovements.length} گردش کالا` : 'ندارد'),
      'سند حسابداری': c.journalVouchers.map((j) => j.voucherNumber).join('، ') || 'ندارد',
      'دریافت/پرداخت': c.transactions.map((t) => t.voucherNumber).join('، ') || 'ندارد',
      'کاربر ثبت‌کننده': c.createdBy,
      'وضعیت زنجیره': CHAIN_STATUS_LABELS[c.status],
      'تعداد مغایرت': c.issues.length,
    }));
    const wsChains = XLSX.utils.json_to_sheet(
      chainRows.length > 0 ? chainRows : [{ 'پیام': 'موردی با فیلترهای انتخابی یافت نشد.' }]
    );
    XLSX.utils.book_append_sheet(wb, wsChains, 'زنجیره اسناد');

    // Sheet 2: Audit history
    const historyRows = filteredChains.flatMap((c) =>
      c.history.map((h) => ({
        'شماره فاکتور': c.invoiceNumber,
        'نوع عملیات': h.actionLabel,
        'کاربر': h.actor,
        'کلاینت / ایستگاه': h.stationName || h.clientId || 'ثبت‌نشده',
        'شناسه کلاینت': h.clientId || '—',
        'زمان': formatDateTimeFa(h.timestamp),
        'شرح': h.summary,
        'تغییرات': h.diffs.map((d) => `${d.label}: ${d.before} → ${d.after}`).join(' | ') || '—',
      }))
    );
    const wsHistory = XLSX.utils.json_to_sheet(
      historyRows.length > 0 ? historyRows : [{ 'پیام': 'رویدادی ثبت نشده است.' }]
    );
    XLSX.utils.book_append_sheet(wb, wsHistory, 'تاریخچه عملیات');

    // Sheet 3: Reconciliation discrepancies
    const discRows = activeReport.discrepancies.map((d) => ({
      'نوع مغایرت': d.kindLabel,
      'شدت': d.severity === 'critical' ? 'بحرانی' : 'هشدار',
      'سند / کالا': d.targetLabel,
      'مقدار مورد انتظار': d.expectedValue || '—',
      'مقدار فعلی': d.actualValue || '—',
      'اختلاف': d.differenceAmount ?? '—',
      'علت': d.cause,
      'راه‌حل پیشنهادی': d.solution,
      'وضعیت تأیید بررسی مدیر': reviewedIds[d.id]
        ? `تأیید بررسی توسط ${reviewedIds[d.id].by}`
        : 'در انتظار بررسی مدیر',
    }));
    const wsDisc = XLSX.utils.json_to_sheet(
      discRows.length > 0 ? discRows : [{ 'پیام': 'هیچ مغایرتی شناسایی نشد.' }]
    );
    XLSX.utils.book_append_sheet(wb, wsDisc, 'گزارش مغایرت‌ها');

    XLSX.writeFile(wb, `mizan-document-flow-${todayISODate()}.xlsx`);
  };

  const handlePrint = () => {
    window.print();
  };

  const hasActiveFilters = Boolean(
    invoiceNumberFilter ||
      voucherNumberFilter ||
      journalNumberFilter ||
      dateFrom ||
      dateTo ||
      userQuery ||
      statusFilter !== 'all'
  );

  return (
    <div className="space-y-5">
      {/* Print-only Header */}
      <div className="hidden print:block border-b-2 border-slate-900 pb-3 mb-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">
              {state.settings.storeName} — گزارش کنترل روند اسناد و مغایرت‌یابی
            </h1>
            <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
              تاریخ چاپ: {formatJalaliDate(todayISODate())} · تعداد اسناد: {toPersianDigits(filteredChains.length)} · تعداد مغایرت: {toPersianDigits(activeReport.discrepancies.length)}
            </p>
          </div>
          <div className="text-[11px] text-slate-600">
            حالت ایمن: بدون اصلاح خودکار
          </div>
        </div>
      </div>

      {/* Header & Main Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="space-y-0.5">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-teal-800 shrink-0" />
            <span>کنترل روند اسناد</span>
          </h2>
          <p className="text-xs text-slate-500">
            ردیابی کامل زنجیره اسناد (فاکتور ← حواله/رسید ← سند حسابداری ← دریافت/پرداخت)، تاریخچه کاربران و کنترل مغایرت بدون تغییر خودکار.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRunDiscrepancyCheck}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-rose-700 text-white hover:bg-rose-800 shadow-xs"
          >
            <ShieldAlert className="w-4 h-4" />
            <span>کنترل مغایرت</span>
            {liveReconciliation.discrepancies.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] tabular-nums">
                {toPersianDigits(liveReconciliation.discrepancies.length)}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
          >
            <Download className="w-3.5 h-3.5" />
            <span>خروجی اکسل</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>چاپ</span>
          </button>
        </div>
      </div>

      {/* KPI Filter Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 print:hidden">
        {(
          [
            { key: 'all', label: 'کل زنجیره‌ها', count: counts.total, tone: 'slate' },
            { key: 'complete', label: 'کامل', count: counts.complete, tone: 'emerald' },
            { key: 'incomplete', label: 'ناقص', count: counts.incomplete, tone: 'amber' },
            { key: 'discrepancy', label: 'دارای مغایرت', count: counts.discrepancy, tone: 'rose' },
            { key: 'cancelled', label: 'ابطال / حذف‌شده', count: counts.cancelled, tone: 'slate' },
          ] as const
        ).map((kpi) => {
          const active = statusFilter === kpi.key;
          const borderClass = active
            ? kpi.tone === 'emerald'
              ? 'border-emerald-500 ring-1 ring-emerald-400 bg-emerald-50/70'
              : kpi.tone === 'amber'
                ? 'border-amber-500 ring-1 ring-amber-400 bg-amber-50/70'
                : kpi.tone === 'rose'
                  ? 'border-rose-500 ring-1 ring-rose-400 bg-rose-50/70'
                  : 'border-teal-700 ring-1 ring-teal-500 bg-teal-50/60'
            : 'border-slate-200 bg-white hover:bg-slate-50';
          return (
            <button
              key={kpi.key}
              type="button"
              onClick={() => setStatusFilter(kpi.key)}
              className={`rounded-xl border p-3 text-right transition-colors ${borderClass}`}
            >
              <div className="text-[11px] font-semibold text-slate-500">{kpi.label}</div>
              <div className="text-xl font-extrabold text-slate-900 tabular-nums mt-0.5">
                {toPersianDigits(kpi.count)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Multi-field Search Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 print:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-teal-800" />
            <span>جستجو و فیلتر اسناد</span>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 hover:underline"
            >
              <FilterX className="w-3.5 h-3.5" />
              <span>پاک کردن فیلترها</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              شماره فاکتور
            </label>
            <input
              type="text"
              value={invoiceNumberFilter}
              onChange={(e) => setInvoiceNumberFilter(e.target.value)}
              placeholder="مثال: ف-2001"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              شماره حواله / رسید انبار
            </label>
            <input
              type="text"
              value={voucherNumberFilter}
              onChange={(e) => setVoucherNumberFilter(e.target.value)}
              placeholder="مثال: ح-1001 یا ر-1001"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              شماره سند حسابداری
            </label>
            <input
              type="text"
              value={journalNumberFilter}
              onChange={(e) => setJournalNumberFilter(e.target.value)}
              placeholder="مثال: س-1001"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              کاربر / کلاینت
            </label>
            <input
              type="text"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
              placeholder="نام کاربر یا شناسه کلاینت"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">از تاریخ</label>
            <JalaliDatePicker
              value={dateFrom}
              onChange={setDateFrom}
              placeholder="شروع بازه"
              allowClear
              compact
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">تا تاریخ</label>
            <JalaliDatePicker
              value={dateTo}
              onChange={setDateTo}
              placeholder="پایان بازه"
              allowClear
              compact
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">وضعیت زنجیره</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | DocumentChainStatus)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-teal-700"
            >
              <option value="all">همه وضعیت‌ها</option>
              <option value="complete">کامل</option>
              <option value="incomplete">ناقص</option>
              <option value="discrepancy">دارای مغایرت</option>
              <option value="cancelled">ابطال / حذف‌شده</option>
            </select>
          </div>
          <div className="flex items-end">
            <div className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 tabular-nums">
              نتیجه فیلتر: <strong className="text-slate-900">{toPersianDigits(filteredChains.length)}</strong> از{' '}
              {toPersianDigits(chains.length)} زنجیره
            </div>
          </div>
        </div>
      </div>

      {/* Reconciliation / Discrepancy Report Panel */}
      {showReconciliation && (
        <div className="bg-white border-2 border-rose-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h3 className="text-sm font-extrabold text-rose-950 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-700" />
                <span>نتیجه کنترل مغایرت</span>
              </h3>
              <p className="text-[11px] text-rose-800 tabular-nums">
                بررسی‌شده در {formatDateTimeFa(activeReport.checkedAt)} · {toPersianDigits(activeReport.totalInvoicesChecked)} فاکتور ·{' '}
                {toPersianDigits(activeReport.totalJournalsChecked)} سند حسابداری · {toPersianDigits(activeReport.totalProductsChecked)} کالا
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 bg-emerald-50 text-emerald-900 text-[11px] font-bold">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                <span>بدون اصلاح خودکار (نیازمند تأیید مدیر)</span>
              </span>
              <button
                type="button"
                onClick={() => setShowReconciliation(false)}
                className="text-xs font-bold text-slate-600 hover:text-slate-900 px-2 py-1 print:hidden"
              >
                بستن
              </button>
            </div>
          </div>

          {/* Discrepancy kind filter pills */}
          <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap gap-1.5 text-[11px] print:hidden">
            <button
              type="button"
              onClick={() => setDiscrepancyKindFilter('all')}
              className={`px-2.5 py-1 rounded-md font-bold border ${
                discrepancyKindFilter === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              همه ({toPersianDigits(activeReport.discrepancies.length)})
            </button>
            {ALL_DISCREPANCY_KINDS.map((kind) => {
              const cnt = activeReport.countsByKind[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setDiscrepancyKindFilter(kind)}
                  className={`px-2.5 py-1 rounded-md font-bold border ${
                    discrepancyKindFilter === kind
                      ? 'bg-rose-700 text-white border-rose-700'
                      : cnt > 0
                        ? 'bg-rose-50 text-rose-900 border-rose-200 hover:bg-rose-100'
                        : 'bg-slate-50 text-slate-400 border-slate-200'
                  }`}
                >
                  {DISCREPANCY_KIND_LABELS[kind]} ({toPersianDigits(cnt)})
                </button>
              );
            })}
          </div>

          <div className="p-4 space-y-2.5">
            {visibleDiscrepancies.length === 0 ? (
              <div className="p-6 text-center rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <span>در این بخش هیچ مغایرتی شناسایی نشد.</span>
              </div>
            ) : (
              visibleDiscrepancies.map((item) => {
                const reviewed = reviewedIds[item.id];
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3.5 space-y-2 text-xs ${
                      item.severity === 'critical'
                        ? 'border-rose-200 bg-rose-50/40'
                        : 'border-amber-200 bg-amber-50/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                            item.severity === 'critical'
                              ? 'bg-rose-100 text-rose-900 border-rose-300'
                              : 'bg-amber-100 text-amber-900 border-amber-300'
                          }`}
                        >
                          {item.severity === 'critical' ? 'بحرانی' : 'هشدار'}
                        </span>
                        <strong className="text-slate-900">{item.kindLabel}</strong>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-800">{item.targetLabel}</span>
                      </div>
                      {reviewed && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>بررسی‌شده توسط {reviewed.by}</span>
                        </span>
                      )}
                    </div>

                    {(item.expectedValue || item.actualValue) && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-700 tabular-nums">
                        {item.expectedValue && (
                          <span>
                            مورد انتظار: <strong>{item.expectedValue}</strong>
                          </span>
                        )}
                        {item.actualValue && (
                          <span>
                            مقدار فعلی: <strong className="text-rose-900">{item.actualValue}</strong>
                          </span>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                      <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 leading-5">
                        <span className="font-bold text-rose-900">علت: </span>
                        {item.cause}
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 leading-5">
                        <span className="font-bold text-teal-900">راه‌حل پیشنهادی: </span>
                        {item.solution}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1 print:hidden">
                      {item.invoiceId && (
                        <button
                          type="button"
                          onClick={() => handleOpenInvoiceById(item.invoiceId)}
                          className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-800 text-[11px] font-bold hover:bg-slate-100"
                        >
                          باز کردن فاکتور
                        </button>
                      )}
                      {item.journalVoucherId && (
                        <button
                          type="button"
                          onClick={() => handleOpenJournalById(item.journalVoucherId)}
                          className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-800 text-[11px] font-bold hover:bg-slate-100"
                        >
                          باز کردن سند حسابداری
                        </button>
                      )}
                      {isAdmin && !reviewed && (
                        <button
                          type="button"
                          onClick={() => setConfirmReviewItem(item)}
                          className="px-2.5 py-1 rounded-md bg-teal-800 text-white text-[11px] font-bold hover:bg-teal-900"
                        >
                          ثبت تأیید بررسی مدیر
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Chains List */}
      <div className="space-y-3">
        {filteredChains.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
            هیچ سندی با فیلترهای فعلی یافت نشد.
          </div>
        ) : (
          filteredChains.map((chain) => {
            const isExpanded = expandedKeys.has(chain.key);
            const hasStock = chain.inventoryVouchers.length > 0 || chain.stockMovements.length > 0;
            const hasJournal = chain.journalVouchers.length > 0;
            const hasTx = chain.transactions.length > 0;
            const latestHist = chain.history[0];

            return (
              <div
                key={chain.key}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden break-inside-avoid"
              >
                {/* Summary Row */}
                <div className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-bold ${statusBadgeStyle(chain.status)}`}
                      >
                        {CHAIN_STATUS_LABELS[chain.status]}
                      </span>
                      <strong className="text-sm text-slate-900 tabular-nums">
                        {chain.invoiceType === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید'} {chain.invoiceNumber}
                      </strong>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-600">{chain.contactName}</span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500 tabular-nums">{formatJalaliDate(chain.date)}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      {!chain.isCancelled && (
                        <span className="font-extrabold text-slate-900 tabular-nums">
                          {formatToman(chain.totalAmount)}
                        </span>
                      )}
                      {chain.issues.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-900 text-[11px] font-bold tabular-nums">
                          <AlertTriangle className="w-3 h-3" />
                          <span>{toPersianDigits(chain.issues.length)} مغایرت</span>
                        </span>
                      )}
                      {isAdmin && !chain.isCancelled && (chain.invoice || hasJournal) && (
                        <button
                          type="button"
                          onClick={() => openReversalModal(chain)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-bold text-rose-800 whitespace-nowrap shrink-0 print:hidden"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>ابطال / اصلاح رسمی</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleExpanded(chain.key)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 whitespace-nowrap shrink-0 print:hidden"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>تاریخچه ({toPersianDigits(chain.history.length)})</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Visual Chain: Invoice <- Inventory Voucher <- Journal Voucher <- Receipt/Payment */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {/* 1. Invoice */}
                    <button
                      type="button"
                      disabled={!chain.invoice}
                      onClick={() => chain.invoice && setPreviewInvoice(chain.invoice)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border font-bold transition-colors ${
                        chain.invoice
                          ? 'bg-teal-50 border-teal-200 text-teal-900 hover:bg-teal-100 cursor-pointer'
                          : 'bg-slate-100 border-slate-200 text-slate-500 cursor-default'
                      }`}
                    >
                      <ReceiptText className="w-3.5 h-3.5 shrink-0" />
                      <span>فاکتور: {chain.invoiceNumber}</span>
                    </button>

                    <ArrowLeft className="w-4 h-4 text-slate-400 shrink-0" />

                    {/* 2. Inventory Voucher / Stock Movements */}
                    <button
                      type="button"
                      disabled={!hasStock}
                      onClick={() => setPreviewStockChain(chain)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border font-bold transition-colors ${
                        hasStock
                          ? 'bg-sky-50 border-sky-200 text-sky-900 hover:bg-sky-100 cursor-pointer'
                          : 'bg-amber-50 border-amber-200 text-amber-800 cursor-default'
                      }`}
                    >
                      <Package className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {chain.inventoryVouchers.length > 0
                          ? `حواله/رسید: ${chain.inventoryVouchers[0].voucherNumber}${
                              chain.inventoryVouchers.length > 1
                                ? ` (+${toPersianDigits(chain.inventoryVouchers.length - 1)})`
                                : ''
                            }`
                          : chain.stockMovements.length > 0
                            ? `گردش انبار (${toPersianDigits(chain.stockMovements.length)} ردیف)`
                            : 'حواله/رسید: ثبت‌نشده'}
                      </span>
                    </button>

                    <ArrowLeft className="w-4 h-4 text-slate-400 shrink-0" />

                    {/* 3. Journal Voucher */}
                    <button
                      type="button"
                      disabled={!hasJournal}
                      onClick={() => hasJournal && setPreviewJournal(chain.journalVouchers[0])}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border font-bold transition-colors ${
                        hasJournal
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100 cursor-pointer'
                          : 'bg-rose-50 border-rose-200 text-rose-800 cursor-default'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {hasJournal
                          ? `سند حسابداری: ${chain.journalVouchers[0].voucherNumber}`
                          : 'سند حسابداری: ثبت‌نشده'}
                      </span>
                    </button>

                    <ArrowLeft className="w-4 h-4 text-slate-400 shrink-0" />

                    {/* 4. Receipt / Payment */}
                    <button
                      type="button"
                      disabled={!hasTx}
                      onClick={() => hasTx && setPreviewTransactions(chain.transactions)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border font-bold transition-colors ${
                        hasTx
                          ? 'bg-indigo-50 border-indigo-200 text-indigo-900 hover:bg-indigo-100 cursor-pointer'
                          : 'bg-slate-50 border-slate-200 text-slate-500 cursor-default'
                      }`}
                    >
                      <Wallet className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {hasTx
                          ? `دریافت/پرداخت: ${chain.transactions[0].voucherNumber}${
                              chain.transactions.length > 1
                                ? ` (+${toPersianDigits(chain.transactions.length - 1)})`
                                : ''
                            }`
                          : chain.paidAmount > 0
                            ? 'دریافت/پرداخت: ثبت‌نشده'
                            : 'نسیه / بدون تراکنش'}
                      </span>
                    </button>
                  </div>

                  {/* Quick inline audit metadata */}
                  {latestHist && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                      <span>
                        آخرین رویداد: <strong className="text-slate-700">{latestHist.actionLabel}</strong>
                      </span>
                      <span>
                        کاربر: <strong className="text-slate-700">{latestHist.actor}</strong>
                      </span>
                      <span className="tabular-nums">
                        زمان: <strong className="text-slate-700">{formatDateTimeFa(latestHist.timestamp)}</strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Monitor className="w-3 h-3 text-slate-400" />
                        <span>
                          کلاینت:{' '}
                          <strong className="text-slate-700">
                            {latestHist.stationName || latestHist.clientId || 'ثبت‌نشده'}
                          </strong>
                        </span>
                      </span>
                    </div>
                  )}
                </div>

                {/* Expandable Full History Timeline */}
                {isExpanded && (
                  <div className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
                    <div className="text-xs font-extrabold text-slate-800">
                      تاریخچه ثبت، ویرایش و ابطال
                    </div>
                    <div className="space-y-2">
                      {chain.history.map((h) => (
                        <div
                          key={h.id}
                          className="bg-white border border-slate-200 rounded-lg p-3 text-xs space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                  h.action === 'created'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : h.action === 'deleted'
                                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                                      : 'bg-amber-50 text-amber-900 border-amber-200'
                                }`}
                              >
                                {h.actionLabel}
                              </span>
                              <span className="font-bold text-slate-900">{h.summary}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                              <span>کاربر: {h.actor}</span>
                              <span>زمان: {formatDateTimeFa(h.timestamp)}</span>
                              <span>
                                کلاینت: {h.stationName || h.clientId || 'ثبت‌نشده'}
                              </span>
                            </div>
                          </div>
                          {h.diffs.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t border-slate-100 text-[11px]">
                              {h.diffs.map((d, i) => (
                                <div
                                  key={`${h.id}-${d.field}-${i}`}
                                  className="flex items-center gap-1.5 flex-wrap bg-slate-50 border border-slate-100 rounded px-2 py-1"
                                >
                                  <span className="font-bold text-slate-700">{d.label}:</span>
                                  <span className="text-rose-800 line-through">{d.before}</span>
                                  <ArrowLeft className="w-3 h-3 text-slate-400" />
                                  <span className="text-emerald-800 font-semibold">{d.after}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {chain.issues.length > 0 && (
                      <div className="pt-2 space-y-1.5">
                        <div className="text-xs font-extrabold text-rose-900">مغایرت‌های این زنجیره</div>
                        {chain.issues.map((iss) => (
                          <div
                            key={iss.id}
                            className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 text-[11px] text-rose-950 leading-5"
                          >
                            <strong>{iss.kindLabel}:</strong> {iss.cause} —{' '}
                            <span className="text-teal-900 font-semibold">راه‌حل: {iss.solution}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Modal 1: Invoice Preview */}
      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />

      {/* Modal 2: Journal Voucher Preview */}
      <JournalVoucherPreviewModal
        voucher={previewJournal}
        onClose={() => setPreviewJournal(null)}
        onOpenInvoice={(invId) => {
          setPreviewJournal(null);
          handleOpenInvoiceById(invId);
        }}
        onOpenTransaction={(txId) => {
          const tx = state.transactions.find((t) => t.id === txId);
          if (tx) {
            setPreviewJournal(null);
            setPreviewTransactions([tx]);
          }
        }}
      />

      {/* Modal 3: Linked Inventory Vouchers & Stock Movements */}
      {previewStockChain && (
        <Modal
          open
          title={`حواله/رسید و گردش انبار — فاکتور ${previewStockChain.invoiceNumber}`}
          onClose={() => setPreviewStockChain(null)}
          size="lg"
        >
          <div className="space-y-4 text-xs">
            {previewStockChain.inventoryVouchers.length > 0 && (
              <div className="space-y-2">
                <div className="font-bold text-slate-900">اسناد حواله / رسید انبار</div>
                {previewStockChain.inventoryVouchers.map((v) => (
                  <div
                    key={v.id}
                    className="border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 bg-slate-50"
                  >
                    <div>
                      <strong className="text-slate-900 tabular-nums">{v.voucherNumber}</strong>
                      <span className="text-slate-500 mr-2">انبار: {v.warehouseName}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="tabular-nums font-bold">{formatToman(v.totalValue)}</span>
                      <button
                        type="button"
                        onClick={() => setPreviewInventoryVoucher(v)}
                        className="text-teal-800 font-bold hover:underline"
                      >
                        مشاهده اقلام
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {previewStockChain.stockMovements.length > 0 && (
              <div className="space-y-2">
                <div className="font-bold text-slate-900">گردش کالاهای متصل</div>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 font-bold">تاریخ</th>
                        <th className="px-3 py-2 font-bold">کالا</th>
                        <th className="px-3 py-2 font-bold">نوع گردش</th>
                        <th className="px-3 py-2 font-bold">تعداد</th>
                        <th className="px-3 py-2 font-bold">مرجع</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewStockChain.stockMovements.map((m) => (
                        <tr key={m.id}>
                          <td className="px-3 py-2 tabular-nums">{formatJalaliDate(m.date)}</td>
                          <td className="px-3 py-2 font-semibold">{m.productName}</td>
                          <td className="px-3 py-2">{MOVEMENT_TYPE_LABELS[m.type] || m.type}</td>
                          <td
                            className={`px-3 py-2 font-bold tabular-nums ${
                              m.quantityDelta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                            dir="ltr"
                          >
                            {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                          </td>
                          <td className="px-3 py-2 tabular-nums">{m.referenceNumber || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Modal 4: Inventory Voucher Details */}
      {previewInventoryVoucher && (
        <Modal
          open
          title={`جزئیات حواله/رسید انبار ${previewInventoryVoucher.voucherNumber}`}
          onClose={() => setPreviewInventoryVoucher(null)}
          size="lg"
        >
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
              <span>انبار: <strong className="text-slate-900">{previewInventoryVoucher.warehouseName}</strong></span>
              <span>تاریخ: <strong className="text-slate-900 tabular-nums">{formatJalaliDate(previewInventoryVoucher.date)}</strong></span>
              <span>ارزش کل: <strong className="text-slate-900 tabular-nums">{formatToman(previewInventoryVoucher.totalValue)}</strong></span>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-right">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-3 py-2 font-bold">کالا</th>
                    <th className="px-3 py-2 font-bold">تعداد</th>
                    <th className="px-3 py-2 font-bold">بهای واحد</th>
                    <th className="px-3 py-2 font-bold">جمع</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewInventoryVoucher.items.map((it, idx) => (
                    <tr key={`${it.productId}-${idx}`}>
                      <td className="px-3 py-2 font-semibold">{it.productName}</td>
                      <td className="px-3 py-2 tabular-nums">{toPersianDigits(it.quantity)} {it.unit}</td>
                      <td className="px-3 py-2 tabular-nums">{formatToman(it.unitCost)}</td>
                      <td className="px-3 py-2 tabular-nums font-bold">{formatToman(it.lineValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal 5: Linked Treasury Transactions */}
      {previewTransactions && (
        <Modal
          open
          title="جزئیات اسناد دریافت / پرداخت"
          onClose={() => setPreviewTransactions(null)}
          size="md"
        >
          <div className="space-y-3 text-xs">
            {previewTransactions.map((tx) => (
              <div
                key={tx.id}
                className="border border-slate-200 rounded-xl p-3.5 space-y-2 bg-slate-50/70"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm text-slate-900 tabular-nums">
                    {tx.type === 'receipt' ? 'دریافت' : 'پرداخت'} {tx.voucherNumber}
                  </strong>
                  <span className="font-extrabold text-emerald-800 tabular-nums">
                    {formatToman(tx.amount)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                  <span>تاریخ: <strong className="text-slate-800 tabular-nums">{formatJalaliDate(tx.date)}</strong></span>
                  <span>روش: <strong className="text-slate-800">{getPaymentMethodLabel(tx.method)}</strong></span>
                  <span>طرف‌حساب: <strong className="text-slate-800">{tx.contactName}</strong></span>
                  <span>حساب: <strong className="text-slate-800">{tx.financialAccountName || (tx.fund === 'cash_register' ? 'صندوق' : 'بانک')}</strong></span>
                  {tx.referenceNumber && <span>پیگیری: <strong className="text-slate-800 tabular-nums">{tx.referenceNumber}</strong></span>}
                  {tx.cashierName && <span>کاربر: <strong className="text-slate-800">{tx.cashierName}</strong></span>}
                </div>
                {tx.description && (
                  <p className="text-[11px] text-slate-600 border-t border-slate-200 pt-1.5">
                    {tx.description}
                  </p>
                )}
              </div>
            ))}
          </div>
        </Modal>
      )}

      {/* Modal 6: In-app Admin Review Confirmation (NO auto-mutation!) */}
      {confirmReviewItem && (
        <Modal
          open
          title="تأیید بررسی مغایرت توسط مدیر"
          onClose={() => setConfirmReviewItem(null)}
          size="md"
        >
          <div className="space-y-4 text-xs">
            <p className="leading-6 text-slate-700">
              آیا تأیید می‌کنید که مغایرت <strong>«{confirmReviewItem.targetLabel}»</strong> توسط مدیر بررسی شده است؟
            </p>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-950 leading-5">
              این اقدام فقط وضعیت بررسی را ثبت می‌کند و هیچ تغییر خودکاری روی مبالغ، اسناد حسابداری یا موجودی انبار انجام نمی‌دهد.
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmReviewItem(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold hover:bg-slate-100"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  setReviewedIds((prev) => ({
                    ...prev,
                    [confirmReviewItem.id]: {
                      by: currentUserName,
                      at: new Date().toISOString(),
                    },
                  }));
                  setConfirmReviewItem(null);
                }}
                className="px-4 py-2 rounded-lg bg-teal-800 text-white font-bold hover:bg-teal-900"
              >
                تأیید بررسی
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal 7: Formal Reversal / Balanced Adjustment Voucher (Never edits/deletes posted docs) */}
      {reversalTarget && (
        <Modal
          open
          title={`صدور سند معکوس یا اصلاحی — ${reversalTarget.invoiceNumber}`}
          onClose={() => setReversalTarget(null)}
          size="lg"
        >
          <form onSubmit={handleSubmitReversal} className="space-y-4 text-xs">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-950 leading-6">
              سند قطعی قبلی هرگز حذف یا ویرایش نمی‌شود؛ عملیات فقط با صدور یک سند جدید رسمی (معکوس یا اصلاحی تراز) و ثبت هش در زنجیره ممیزی انجام می‌شود.
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {reversalTarget.invoice && (
                <button
                  type="button"
                  onClick={() => {
                    setReversalMode('reverse_invoice');
                    setReversalError(null);
                  }}
                  className={`px-3 py-2 rounded-lg border text-xs font-bold whitespace-nowrap shrink-0 ${
                    reversalMode === 'reverse_invoice'
                      ? 'bg-teal-800 border-teal-800 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  سند معکوس فاکتور
                </button>
              )}
              {reversalTarget.journalVouchers.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setReversalMode('reverse_journal');
                      setReversalError(null);
                    }}
                    className={`px-3 py-2 rounded-lg border text-xs font-bold whitespace-nowrap shrink-0 ${
                      reversalMode === 'reverse_journal'
                        ? 'bg-teal-800 border-teal-800 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    سند معکوس حسابداری
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReversalMode('adjust_journal');
                      setReversalError(null);
                    }}
                    className={`px-3 py-2 rounded-lg border text-xs font-bold whitespace-nowrap shrink-0 ${
                      reversalMode === 'adjust_journal'
                        ? 'bg-teal-800 border-teal-800 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    سند اصلاحی تراز
                  </button>
                </>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <span className="font-bold text-slate-700 block">تاریخ سند جدید</span>
                <JalaliDatePicker value={reversalDate} onChange={setReversalDate} />
              </div>
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">علت رسمی (حداقل ۵ کاراکتر)</span>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  placeholder="مثال: اصلاح خطای کدینگ یا مرجوعی کامل"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </label>
            </div>

            {reversalMode === 'adjust_journal' && (
              <div className="space-y-2 border border-slate-200 rounded-lg p-3 bg-slate-50">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">آرتیکل‌های سند اصلاحی (باید تراز باشند)</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAdjustLines((prev) => [
                        ...prev,
                        { accountCode: '', accountName: '', debit: '0', credit: '0', description: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700"
                  >
                    <Plus className="w-3 h-3" />
                    <span>افزودن ردیف</span>
                  </button>
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {adjustLines.map((line, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                      <input
                        type="text"
                        placeholder="کد حساب"
                        value={line.accountCode}
                        onChange={(e) =>
                          setAdjustLines((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, accountCode: e.target.value } : row))
                          )
                        }
                        className="col-span-2 px-2 py-1.5 rounded border border-slate-300 bg-white text-[11px]"
                      />
                      <input
                        type="text"
                        placeholder="نام حساب"
                        value={line.accountName}
                        onChange={(e) =>
                          setAdjustLines((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, accountName: e.target.value } : row))
                          )
                        }
                        className="col-span-4 px-2 py-1.5 rounded border border-slate-300 bg-white text-[11px]"
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="بدهکار"
                        value={line.debit}
                        onChange={(e) =>
                          setAdjustLines((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, debit: e.target.value } : row))
                          )
                        }
                        className="col-span-2 px-2 py-1.5 rounded border border-slate-300 bg-white text-[11px] tabular-nums"
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="بستانکار"
                        value={line.credit}
                        onChange={(e) =>
                          setAdjustLines((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, credit: e.target.value } : row))
                          )
                        }
                        className="col-span-3 px-2 py-1.5 rounded border border-slate-300 bg-white text-[11px] tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={adjustLines.length <= 2}
                        onClick={() => setAdjustLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 p-1.5 rounded text-rose-600 hover:bg-rose-50 disabled:opacity-30 flex justify-center"
                        aria-label="حذف ردیف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {reversalError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-900">
                {reversalError}
              </div>
            )}
            {reversalSuccess && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-950 space-y-1">
                <strong className="block">{reversalSuccess.message}</strong>
                {(reversalSuccess.number || reversalSuccess.auditHash) && (
                  <p className="tabular-nums">
                    {reversalSuccess.number ? `شماره سند جدید: ${reversalSuccess.number}` : ''}
                    {reversalSuccess.number && reversalSuccess.auditHash ? ' · ' : ''}
                    {reversalSuccess.auditHash ? `هش ممیزی: ${reversalSuccess.auditHash}…` : ''}
                  </p>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReversalTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                بستن
              </button>
              {!reversalSuccess && (
                <button
                  type="submit"
                  disabled={reversalSubmitting || reversalReason.trim().length < 5}
                  className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {reversalSubmitting ? 'در حال ثبت...' : 'ثبت سند رسمی'}
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
