import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type {
  CheckRecord,
  Invoice,
  JournalVoucher,
  JournalVoucherSource,
  Transaction,
} from '../types/store';
import {
  formatJalaliDate,
  formatToman,
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { exportJournalVouchersToExcel } from '../utils/treasuryExcel';
import { JalaliDatePicker } from './JalaliDatePicker';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { Modal } from './Modal';

const SOURCE_LABELS: Record<JournalVoucherSource, string> = {
  sale_invoice: 'فاکتور فروش',
  purchase_invoice: 'فاکتور خرید',
  receipt: 'دریافت وجه',
  payment: 'پرداخت وجه',
  check: 'عملیات چک',
  stock_adjustment: 'تعدیل انبار',
  manual: 'دستی',
};

const SOURCE_BADGE_STYLES: Record<JournalVoucherSource, string> = {
  sale_invoice: 'bg-teal-50 text-teal-800 border-teal-200',
  purchase_invoice: 'bg-sky-50 text-sky-800 border-sky-200',
  receipt: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  payment: 'bg-rose-50 text-rose-800 border-rose-200',
  check: 'bg-amber-50 text-amber-800 border-amber-200',
  stock_adjustment: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  manual: 'bg-slate-100 text-slate-700 border-slate-300',
};

interface ManualLineDraft {
  uid: string;
  accountCode: string;
  accountName: string;
  description: string;
  debit: string;
  credit: string;
}

export const JournalVouchersView: React.FC = () => {
  const {
    state,
    addManualJournalVoucher,
    deleteManualJournalVoucher,
    syncMissingJournalVouchers,
  } = useStore();

  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | JournalVoucherSource>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Cross-module traceability preview modals
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewTx, setPreviewTx] = useState<Transaction | null>(null);
  const [previewCheck, setPreviewCheck] = useState<CheckRecord | null>(null);

  // Manual voucher modal state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDate, setManualDate] = useState(todayISODate());
  const [manualContactId, setManualContactId] = useState('');
  const [manualDesc, setManualDesc] = useState('');
  const [manualError, setManualError] = useState('');
  const [manualLines, setManualLines] = useState<ManualLineDraft[]>([
    { uid: 'ml-1', accountCode: '', accountName: '', description: '', debit: '', credit: '' },
    { uid: 'ml-2', accountCode: '', accountName: '', description: '', debit: '', credit: '' },
  ]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.journalVouchers.filter((v) => {
      if (sourceFilter !== 'all' && v.source !== sourceFilter) return false;
      if (dateFrom && v.date < dateFrom) return false;
      if (dateTo && v.date > dateTo) return false;
      if (!q) return true;
      return (
        v.voucherNumber.toLowerCase().includes(q) ||
        (v.linkedInvoiceNumber ?? '').toLowerCase().includes(q) ||
        (v.linkedTransactionNumber ?? '').toLowerCase().includes(q) ||
        (v.linkedCheckSerial ?? '').toLowerCase().includes(q) ||
        (v.contactName ?? '').toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        v.lines.some(
          (l) =>
            l.accountCode.toLowerCase().includes(q) ||
            l.accountName.toLowerCase().includes(q) ||
            l.description.toLowerCase().includes(q)
        )
      );
    });
  }, [state.journalVouchers, search, sourceFilter, dateFrom, dateTo]);

  // Integrity audit: detect any operation missing a linked journal voucher or any unbalanced voucher
  const audit = useMemo(() => {
    const unlinkedInvoices = state.invoices.filter(
      (inv) => !state.journalVouchers.some((v) => v.linkedInvoiceId === inv.id)
    ).length;
    const unlinkedTxs = state.transactions.filter(
      (tx) =>
        !tx.linkedInvoiceId &&
        !state.journalVouchers.some((v) => v.linkedTransactionId === tx.id)
    ).length;
    const unbalancedCount = state.journalVouchers.filter((v) => !v.isBalanced).length;
    const totalDebit = filtered.reduce((s, v) => s + v.totalDebit, 0);
    const totalCredit = filtered.reduce((s, v) => s + v.totalCredit, 0);
    return {
      unlinkedInvoices,
      unlinkedTxs,
      missingTotal: unlinkedInvoices + unlinkedTxs,
      unbalancedCount,
      totalDebit,
      totalCredit,
      allBalanced: totalDebit === totalCredit,
    };
  }, [state.invoices, state.transactions, state.journalVouchers, filtered]);

  const manualTotals = useMemo(() => {
    const debit = manualLines.reduce((s, l) => s + Math.max(0, Number(l.debit) || 0), 0);
    const credit = manualLines.reduce((s, l) => s + Math.max(0, Number(l.credit) || 0), 0);
    return { debit, credit, diff: debit - credit, balanced: debit > 0 && debit === credit };
  }, [manualLines]);

  const selectableAccounts = useMemo(
    () =>
      [...state.accounts]
        .filter((a) => a.level !== 'group')
        .sort((a, b) => a.code.localeCompare(b.code)),
    [state.accounts]
  );

  const openInvoiceById = (id: string) => {
    const found = state.invoices.find((i) => i.id === id);
    if (found) setPreviewInvoice(found);
  };

  const openTxById = (id: string) => {
    const found = state.transactions.find((t) => t.id === id);
    if (found) setPreviewTx(found);
  };

  const openCheckById = (id: string) => {
    const found = (state.checks ?? []).find((c) => c.id === id);
    if (found) setPreviewCheck(found);
  };

  const handleOpenManual = () => {
    setManualDate(todayISODate());
    setManualContactId('');
    setManualDesc('');
    setManualError('');
    setManualLines([
      { uid: `ml-${Date.now()}-1`, accountCode: '', accountName: '', description: '', debit: '', credit: '' },
      { uid: `ml-${Date.now()}-2`, accountCode: '', accountName: '', description: '', debit: '', credit: '' },
    ]);
    setManualOpen(true);
  };

  const handleSelectAccountForLine = (uid: string, code: string) => {
    const matched = state.accounts.find((a) => a.code === code);
    setManualLines((prev) =>
      prev.map((l) =>
        l.uid === uid ? { ...l, accountCode: code, accountName: matched?.name ?? l.accountName } : l
      )
    );
  };

  const handleAutoBalanceLine = (uid: string) => {
    const otherDebit = manualLines
      .filter((l) => l.uid !== uid)
      .reduce((s, l) => s + Math.max(0, Number(l.debit) || 0), 0);
    const otherCredit = manualLines
      .filter((l) => l.uid !== uid)
      .reduce((s, l) => s + Math.max(0, Number(l.credit) || 0), 0);
    const diff = otherDebit - otherCredit;
    if (diff === 0) return;
    setManualLines((prev) =>
      prev.map((l) =>
        l.uid === uid
          ? {
              ...l,
              debit: diff < 0 ? String(Math.abs(diff)) : '',
              credit: diff > 0 ? String(diff) : '',
            }
          : l
      )
    );
  };

  const handleSubmitManual = (e: React.FormEvent) => {
    e.preventDefault();
    setManualError('');
    const res = addManualJournalVoucher({
      date: manualDate,
      description: manualDesc,
      contactId: manualContactId || undefined,
      lines: manualLines.map((l) => ({
        accountCode: l.accountCode,
        accountName: l.accountName,
        description: l.description,
        debit: Number(l.debit) || 0,
        credit: Number(l.credit) || 0,
      })),
    });
    if (!res.ok) {
      setManualError(res.error ?? 'خطا در ثبت سند دستی');
      return;
    }
    setManualOpen(false);
  };

  const hasFilters = Boolean(search || sourceFilter !== 'all' || dateFrom || dateTo);

  return (
    <div className="space-y-5">
      {/* KPI & Audit Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">تعداد اسناد دفتر روزنامه</div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(filtered.length)}{' '}
            <span className="text-xs font-normal text-slate-500">سند</span>
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">جمع گردش بدهکار</div>
          <div className="mt-1.5 text-xl font-bold text-teal-800 tabular-nums">
            {formatToman(audit.totalDebit)}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">جمع گردش بستانکار</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(audit.totalCredit)}
          </div>
        </div>
        <div className="p-4 sm:p-5 flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-slate-500">وضعیت تراز و ردگیری کل</div>
          <div className="flex items-center justify-between gap-2">
            {audit.allBalanced && audit.missingTotal === 0 && audit.unbalancedCount === 0 ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>تراز کامل و متصل</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {audit.missingTotal > 0
                    ? `${toPersianDigits(audit.missingTotal)} عملیات بدون سند`
                    : `${toPersianDigits(audit.unbalancedCount)} سند نامتراز`}
                </span>
              </span>
            )}
            <button
              type="button"
              onClick={syncMissingJournalVouchers}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap"
              title="بررسی و صدور اسناد حسابداری برای کلیه عملیات جامانده"
            >
              <RefreshCw className="w-3 h-3" />
              <span>همگام‌سازی</span>
            </button>
          </div>
        </div>
      </div>

      {/* Filters & Actions */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  ['all', 'همه اسناد'],
                  ['sale_invoice', 'فروش'],
                  ['purchase_invoice', 'خرید'],
                  ['receipt', 'دریافت'],
                  ['payment', 'پرداخت'],
                  ['check', 'چک'],
                  ['stock_adjustment', 'انبار'],
                  ['manual', 'دستی'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSourceFilter(k)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    sourceFilter === k
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => exportJournalVouchersToExcel(filtered)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>خروجی اکسل</span>
              </button>
              <button
                type="button"
                onClick={handleOpenManual}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>ثبت سند دستی</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[230px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجو شماره سند، فاکتور، سند خزانه، چک، طرف‌حساب یا کد حساب..."
                className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
            <div className="w-36">
              <JalaliDatePicker
                value={dateFrom}
                onChange={setDateFrom}
                allowClear
                compact
                placeholder="از تاریخ"
              />
            </div>
            <div className="w-36">
              <JalaliDatePicker
                value={dateTo}
                onChange={setDateTo}
                allowClear
                compact
                align="left"
                placeholder="تا تاریخ"
              />
            </div>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSourceFilter('all');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>پاک‌سازی</span>
              </button>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="py-16 px-6 text-center text-sm text-slate-500">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            سند حسابداری با این فیلترها یافت نشد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">شماره سند</th>
                  <th className="py-3 px-4 whitespace-nowrap">تاریخ</th>
                  <th className="py-3 px-4 whitespace-nowrap">مبدأ</th>
                  <th className="py-3 px-4 whitespace-nowrap">مرجع و ردگیری</th>
                  <th className="py-3 px-4">شرح سند</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">جمع بدهکار</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">جمع بستانکار</th>
                  <th className="py-3 px-4 whitespace-nowrap">تراز</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setPreviewVoucher(v)}
                        className="hover:text-teal-700"
                      >
                        {v.voucherNumber}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap text-xs">
                      {formatJalaliDate(v.date)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold border ${SOURCE_BADGE_STYLES[v.source]}`}
                      >
                        {SOURCE_LABELS[v.source]}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
                        {v.linkedInvoiceId && v.linkedInvoiceNumber && (
                          <button
                            type="button"
                            onClick={() => openInvoiceById(v.linkedInvoiceId!)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200"
                            title="مشاهده فاکتور مرتبط"
                          >
                            <ReceiptText className="w-3 h-3" />
                            <span>{v.linkedInvoiceNumber}</span>
                          </button>
                        )}
                        {v.linkedTransactionId && v.linkedTransactionNumber && (
                          <button
                            type="button"
                            onClick={() => openTxById(v.linkedTransactionId!)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-200"
                            title="مشاهده سند دریافت/پرداخت"
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                            <span>{v.linkedTransactionNumber}</span>
                          </button>
                        )}
                        {v.linkedCheckId && v.linkedCheckSerial && (
                          <button
                            type="button"
                            onClick={() => openCheckById(v.linkedCheckId!)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-200"
                            title="مشاهده چک مرتبط"
                          >
                            <FileCheck2 className="w-3 h-3" />
                            <span>چک {v.linkedCheckSerial}</span>
                          </button>
                        )}
                        {!v.linkedInvoiceNumber &&
                          !v.linkedTransactionNumber &&
                          !v.linkedCheckSerial && (
                            <span className="text-slate-400">
                              {v.linkedStockMovementId ? 'کاردکس انبار' : '—'}
                            </span>
                          )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-xs truncate">
                      {v.description}
                    </td>
                    <td className="py-3 px-4 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap text-xs">
                      {formatToman(v.totalDebit)}
                    </td>
                    <td className="py-3 px-4 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap text-xs">
                      {formatToman(v.totalCredit)}
                    </td>
                    <td
                      className={`py-3 px-4 text-xs font-semibold whitespace-nowrap ${
                        v.isBalanced ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {v.isBalanced ? 'تراز' : 'نامتراز'}
                    </td>
                    <td className="py-3 px-4 text-left whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewVoucher(v)}
                          className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                          title="مشاهده و چاپ سند حسابداری"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {v.source === 'manual' && (
                          <button
                            type="button"
                            onClick={() => deleteManualJournalVoucher(v.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                            title="حذف سند دستی"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Voucher Preview with Clickable Cross-Module Trace Links */}
      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
        onOpenInvoice={openInvoiceById}
        onOpenTransaction={openTxById}
        onOpenCheck={openCheckById}
      />

      {/* Trace Preview: Linked Invoice */}
      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />

      {/* Trace Preview: Linked Treasury Transaction */}
      <Modal
        open={Boolean(previewTx)}
        onClose={() => setPreviewTx(null)}
        title={previewTx ? `جزئیات سند خزانه ${previewTx.voucherNumber}` : ''}
        subtitle={previewTx?.type === 'receipt' ? 'دریافت وجه' : 'پرداخت وجه'}
        size="md"
      >
        {previewTx && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <div>
                <div className="text-slate-500">تاریخ</div>
                <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                  {formatJalaliDate(previewTx.date)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">مبلغ</div>
                <div
                  className={`font-extrabold mt-0.5 tabular-nums ${
                    previewTx.type === 'receipt' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {formatToman(previewTx.amount)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">طرف‌حساب</div>
                <div className="font-semibold text-slate-900 mt-0.5">{previewTx.contactName}</div>
              </div>
              <div>
                <div className="text-slate-500">روش / حساب</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {getPaymentMethodLabel(previewTx.method)}
                  {previewTx.financialAccountName ? ` — ${previewTx.financialAccountName}` : ''}
                </div>
              </div>
              {previewTx.referenceNumber && (
                <div>
                  <div className="text-slate-500">شماره پیگیری</div>
                  <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {toPersianDigits(previewTx.referenceNumber)}
                  </div>
                </div>
              )}
              {previewTx.linkedInvoiceNumber && (
                <div>
                  <div className="text-slate-500">فاکتور مرتبط</div>
                  <div className="font-bold text-teal-800 mt-0.5 tabular-nums">
                    {previewTx.linkedInvoiceNumber}
                  </div>
                </div>
              )}
            </div>
            <div className="p-3 rounded-lg border border-slate-200 text-slate-700">
              <strong className="text-slate-900">شرح: </strong>
              {previewTx.description}
            </div>
          </div>
        )}
      </Modal>

      {/* Trace Preview: Linked Check */}
      <Modal
        open={Boolean(previewCheck)}
        onClose={() => setPreviewCheck(null)}
        title={previewCheck ? `جزئیات چک شماره ${previewCheck.serialNumber}` : ''}
        subtitle={previewCheck?.type === 'received' ? 'چک دریافتی' : 'چک پرداختی'}
        size="md"
      >
        {previewCheck && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <div>
                <div className="text-slate-500">مبلغ چک</div>
                <div className="font-extrabold text-slate-900 mt-0.5 tabular-nums">
                  {formatToman(previewCheck.amount)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">سررسید</div>
                <div className="font-bold text-amber-800 mt-0.5 tabular-nums">
                  {formatJalaliDate(previewCheck.dueDate)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">بانک / شعبه</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {previewCheck.bankName}
                  {previewCheck.branchName ? ` — ${previewCheck.branchName}` : ''}
                </div>
              </div>
              <div>
                <div className="text-slate-500">طرف‌حساب</div>
                <div className="font-semibold text-slate-900 mt-0.5">{previewCheck.contactName}</div>
              </div>
              {previewCheck.sayadId && (
                <div className="col-span-2">
                  <div className="text-slate-500">شناسه صیادی</div>
                  <div className="font-bold text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                    {previewCheck.sayadId}
                  </div>
                </div>
              )}
            </div>
            {previewCheck.description && (
              <div className="p-3 rounded-lg border border-slate-200 text-slate-700">
                {previewCheck.description}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Manual Balanced Journal Voucher Modal */}
      <Modal
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        title="ثبت سند حسابداری دستی (دوطرفه)"
        subtitle="برای ثبت، جمع ستون بدهکار و بستانکار باید دقیقاً برابر و بزرگتر از صفر باشد."
        size="xl"
      >
        <form onSubmit={handleSubmitManual} className="space-y-4">
          {manualError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {manualError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">تاریخ سند</label>
              <JalaliDatePicker value={manualDate} onChange={setManualDate} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                طرف‌حساب (اختیاری)
              </label>
              <select
                value={manualContactId}
                onChange={(e) => setManualContactId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">— بدون طرف‌حساب —</option>
                {state.contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">شرح کلی سند</label>
              <input
                type="text"
                value={manualDesc}
                onChange={(e) => setManualDesc(e.target.value)}
                placeholder="مثلاً: ثبت هزینه اجاره / سند تعدیل"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2 px-2">حساب (از کدینگ)</th>
                  <th className="py-2 px-2">شرح سطر</th>
                  <th className="py-2 px-2 w-32">بدهکار (تومان)</th>
                  <th className="py-2 px-2 w-32">بستانکار (تومان)</th>
                  <th className="py-2 px-2 w-20 text-center">تراز / حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {manualLines.map((line) => (
                  <tr key={line.uid}>
                    <td className="py-2 px-2 min-w-[200px]">
                      <select
                        value={line.accountCode}
                        onChange={(e) => handleSelectAccountForLine(line.uid, e.target.value)}
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded bg-white"
                      >
                        <option value="">انتخاب حساب...</option>
                        {selectableAccounts.map((a) => (
                          <option key={a.id} value={a.code}>
                            {a.code} — {a.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-2 min-w-[160px]">
                      <input
                        type="text"
                        value={line.description}
                        onChange={(e) =>
                          setManualLines((prev) =>
                            prev.map((l) =>
                              l.uid === line.uid ? { ...l, description: e.target.value } : l
                            )
                          )
                        }
                        placeholder="شرح سطر..."
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min={0}
                        value={line.debit}
                        onChange={(e) =>
                          setManualLines((prev) =>
                            prev.map((l) =>
                              l.uid === line.uid ? { ...l, debit: e.target.value, credit: '' } : l
                            )
                          )
                        }
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded tabular-nums"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min={0}
                        value={line.credit}
                        onChange={(e) =>
                          setManualLines((prev) =>
                            prev.map((l) =>
                              l.uid === line.uid ? { ...l, credit: e.target.value, debit: '' } : l
                            )
                          )
                        }
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded tabular-nums"
                      />
                    </td>
                    <td className="py-2 px-2 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleAutoBalanceLine(line.uid)}
                        className="px-1.5 py-1 text-[10px] font-semibold text-teal-700 hover:bg-teal-50 rounded"
                        title="تراز خودکار با اختلاف سند"
                      >
                        تراز
                      </button>
                      {manualLines.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setManualLines((prev) => prev.filter((l) => l.uid !== line.uid))
                          }
                          className="p-1 text-slate-400 hover:text-red-600 rounded"
                          aria-label="حذف سطر"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() =>
                setManualLines((prev) => [
                  ...prev,
                  {
                    uid: `ml-${Date.now()}`,
                    accountCode: '',
                    accountName: '',
                    description: '',
                    debit: '',
                    credit: '',
                  },
                ])
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>افزودن سطر</span>
            </button>

            <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
              <span>
                بدهکار: <strong>{formatToman(manualTotals.debit)}</strong>
              </span>
              <span>
                بستانکار: <strong>{formatToman(manualTotals.credit)}</strong>
              </span>
              <span
                className={`font-bold ${
                  manualTotals.balanced ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {manualTotals.balanced
                  ? '✓ سند تراز است'
                  : `اختلاف: ${formatToman(Math.abs(manualTotals.diff))}`}
              </span>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={!manualTotals.balanced}
              className="px-5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-lg"
            >
              ثبت نهایی سند دستی
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
