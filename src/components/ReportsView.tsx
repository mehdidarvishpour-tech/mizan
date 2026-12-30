import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  BrainCircuit,
  Briefcase,
  Gauge,
  Landmark,
  Layers,
  PackageCheck,
  ReceiptText,
  ShoppingCart,
  Sparkles,
  Users,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { CheckRecord, Invoice, JournalVoucher, ReportCategory } from '../types/store';
import { buildAllBuiltInReports, REPORT_CATEGORY_META } from '../utils/reportsData';
import { formatJalaliDate, formatNumber, formatToman, toPersianDigits } from '../utils/format';
import { ReportDataTable } from './ReportDataTable';
import { ReportBuilderPanel } from './ReportBuilderPanel';
import { TaxBooksPanel } from './TaxBooksPanel';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { getCheckStatusLabel } from '../utils/checkLabels';
import { ExactFinancialReportsPanel } from './ExactFinancialReportsPanel';
import { Modal } from './Modal';

export const REPORT_CATEGORY_ORDER: ReportCategory[] = [
  'sales',
  'purchases',
  'products',
  'contacts',
  'accounting',
  'tax',
  'performance',
  'management',
  'smart',
  'other',
  'builder',
];

const CATEGORY_ICONS: Record<ReportCategory, React.FC<{ className?: string }>> = {
  sales: ReceiptText,
  purchases: ShoppingCart,
  products: PackageCheck,
  contacts: Users,
  accounting: BookOpen,
  tax: Landmark,
  performance: Gauge,
  management: Briefcase,
  smart: BrainCircuit,
  other: Layers,
  builder: Sparkles,
};

interface ReportsViewProps {
  activeCategory: ReportCategory;
  onCategoryChange: (category: ReportCategory) => void;
  allowedCategories?: ReportCategory[];
  lockedReportId?: string;
  onOpenReportInNewTab?: (report: { id: string; title: string; category: ReportCategory }) => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  activeCategory,
  onCategoryChange,
  allowedCategories,
  lockedReportId,
  onOpenReportInNewTab,
}) => {
  const { state, notify } = useStore();
  const allReports = useMemo(() => buildAllBuiltInReports(state), [state]);
  const visibleCategories = useMemo(
    () =>
      allowedCategories && allowedCategories.length > 0
        ? REPORT_CATEGORY_ORDER.filter((c) => allowedCategories.includes(c))
        : REPORT_CATEGORY_ORDER,
    [allowedCategories]
  );

  useEffect(() => {
    if (!visibleCategories.includes(activeCategory) && visibleCategories[0]) {
      onCategoryChange(visibleCategories[0]);
    }
  }, [visibleCategories, activeCategory, onCategoryChange]);

  const categoryReports = useMemo(
    () =>
      activeCategory === 'builder' || activeCategory === 'tax'
        ? []
        : allReports.filter((r) => r.category === activeCategory),
    [allReports, activeCategory]
  );

  const [selectedReportId, setSelectedReportId] = useState<string>('');
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [previewCheck, setPreviewCheck] = useState<CheckRecord | null>(null);

  useEffect(() => {
    if (activeCategory === 'builder' || activeCategory === 'tax') return;
    if (!categoryReports.some((r) => r.id === selectedReportId)) {
      setSelectedReportId(categoryReports[0]?.id ?? '');
    }
  }, [activeCategory, categoryReports, selectedReportId]);

  const activeReport = useMemo(
    () => categoryReports.find((r) => r.id === selectedReportId) ?? categoryReports[0],
    [categoryReports, selectedReportId]
  );

  const handleOpenInvoice = (invoiceId: string) => {
    const found = state.invoices.find((i) => i.id === invoiceId);
    if (found) setPreviewInvoice(found);
  };

  const handleOpenVoucher = (voucherId: string) => {
    const found = state.journalVouchers.find((v) => v.id === voucherId && !v.isHidden);
    if (found) setPreviewVoucher(found);
  };

  const handleOpenCheck = (checkId: string) => {
    const found = state.checks.find((c) => c.id === checkId);
    if (found) setPreviewCheck(found);
  };

  const meta = REPORT_CATEGORY_META[activeCategory];
  const lockedReport = useMemo(
    () => (lockedReportId ? allReports.find((r) => r.id === lockedReportId) ?? null : null),
    [allReports, lockedReportId]
  );

  // Dedicated single-report tab mode: show ONLY the selected report table cleanly
  if (lockedReportId) {
    return (
      <div className="space-y-4">
        {lockedReport ? (
          <ReportDataTable
            reportKey={lockedReport.id}
            title={lockedReport.title}
            description={lockedReport.description}
            columns={lockedReport.columns}
            rows={lockedReport.rows}
            dateColumnKey={lockedReport.dateColumnKey}
            quickFilters={lockedReport.quickFilters}
            defaultSort={lockedReport.defaultSort}
            kpis={lockedReport.kpis}
            onOpenInvoice={handleOpenInvoice}
            onOpenVoucher={handleOpenVoucher}
            onOpenCheck={handleOpenCheck}
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
            گزارش انتخاب‌شده یافت نشد یا در دسترس نیست.
          </div>
        )}

        <InvoicePreviewModal
          invoice={previewInvoice}
          onClose={() => setPreviewInvoice(null)}
        />
        <JournalVoucherPreviewModal
          voucher={previewVoucher}
          onClose={() => setPreviewVoucher(null)}
          onOpenInvoice={handleOpenInvoice}
          onOpenCheck={handleOpenCheck}
        />
        <Modal
          open={Boolean(previewCheck)}
          onClose={() => setPreviewCheck(null)}
          title={previewCheck ? `مشخصات چک ${toPersianDigits(previewCheck.serialNumber)}` : 'مشخصات چک'}
          size="md"
        >
          {previewCheck && (
            <div className="space-y-3 text-xs">
              <div className="space-y-2.5">
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">نوع چک:</span>
                  <span className="font-semibold text-slate-900">
                    {previewCheck.type === 'received' ? 'چک دریافتی' : 'چک پرداختی'}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">طرف حساب:</span>
                  <span className="font-bold text-slate-900">{previewCheck.contactName}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">مبلغ:</span>
                  <span className="font-bold text-teal-800 tabular-nums">{formatToman(previewCheck.amount)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">بانک:</span>
                  <span className="text-slate-800">{previewCheck.bankName}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">سررسید:</span>
                  <span className="text-slate-800 tabular-nums">{formatJalaliDate(previewCheck.dueDate)}</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-slate-500">وضعیت:</span>
                  <span className="font-semibold text-slate-900">
                    {getCheckStatusLabel(previewCheck.type, previewCheck.status)}
                  </span>
                </div>
              </div>
              {(previewCheck.linkedInvoiceId || previewCheck.journalVoucherId) && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                  {previewCheck.linkedInvoiceId && (
                    <button
                      type="button"
                      onClick={() => {
                        const id = previewCheck.linkedInvoiceId!;
                        setPreviewCheck(null);
                        handleOpenInvoice(id);
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100"
                    >
                      مشاهده فاکتور مرتبط
                    </button>
                  )}
                  {previewCheck.journalVoucherId && (
                    <button
                      type="button"
                      onClick={() => {
                        const id = previewCheck.journalVoucherId!;
                        setPreviewCheck(null);
                        handleOpenVoucher(id);
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                    >
                      مشاهده سند حسابداری
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Category Header & Quick Switch Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">{meta.label}</h2>
              <p className="text-xs text-slate-500 mt-0.5">{meta.description}</p>
            </div>
          </div>
          <span className="text-xs text-slate-500 tabular-nums shrink-0">
            مجموع {formatNumber(allReports.length)} گزارش آماده + گزارش‌ساز سفارشی
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {visibleCategories.map((cat) => {
            const Icon = CATEGORY_ICONS[cat];
            const isActive = activeCategory === cat;
            const count =
              cat === 'builder'
                ? null
                : cat === 'tax'
                  ? 6
                  : allReports.filter((r) => r.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onCategoryChange(cat)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap transition-colors shrink-0 ${
                  isActive
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{REPORT_CATEGORY_META[cat].shortLabel}</span>
                {count !== null && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] tabular-nums leading-none ${
                      isActive ? 'bg-teal-800/70 text-teal-50' : 'bg-white text-slate-500'
                    }`}
                  >
                    {formatNumber(count)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Report Builder / Statutory Tax Books */}
      {activeCategory === 'builder' ? (
        <ReportBuilderPanel
          state={state}
          onOpenInvoice={handleOpenInvoice}
          onOpenVoucher={handleOpenVoucher}
          onOpenCheck={handleOpenCheck}
          onToast={(text, tone) => notify(text, tone ?? 'success')}
        />
      ) : activeCategory === 'tax' ? (
        <TaxBooksPanel
          state={state}
          onOpenInvoice={handleOpenInvoice}
          onOpenVoucher={handleOpenVoucher}
          onNotify={(text, tone) => notify(text, tone ?? 'success')}
        />
      ) : (
        <div className="space-y-4">
          {activeCategory === 'accounting' && (
            <div className="no-print">
              <ExactFinancialReportsPanel />
            </div>
          )}
          {/* Sub-report Selector Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 no-print">
            {categoryReports.map((rep) => {
              const selected = !onOpenReportInNewTab && activeReport?.id === rep.id;
              return (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => {
                    if (onOpenReportInNewTab) {
                      onOpenReportInNewTab({
                        id: rep.id,
                        title: rep.title,
                        category: rep.category,
                      });
                    } else {
                      setSelectedReportId(rep.id);
                    }
                  }}
                  title={onOpenReportInNewTab ? `باز کردن «${rep.title}» در تب جدید` : rep.title}
                  className={`text-right rounded-xl border p-3 transition-colors ${
                    selected
                      ? 'bg-teal-50 border-teal-400 shadow-xs'
                      : 'bg-white border-slate-200 hover:border-teal-300 hover:bg-teal-50/30'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`text-xs font-bold leading-snug ${
                        selected ? 'text-teal-900' : 'text-slate-800'
                      }`}
                    >
                      {rep.title}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums shrink-0 ${
                        selected
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {formatNumber(rep.rows.length)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                    {rep.description}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active Report Table (only shown inline when single-report tab mode is not active) */}
          {!onOpenReportInNewTab && activeReport && (
            <ReportDataTable
              reportKey={activeReport.id}
              title={activeReport.title}
              description={activeReport.description}
              columns={activeReport.columns}
              rows={activeReport.rows}
              dateColumnKey={activeReport.dateColumnKey}
              quickFilters={activeReport.quickFilters}
              defaultSort={activeReport.defaultSort}
              kpis={activeReport.kpis}
              onOpenInvoice={handleOpenInvoice}
              onOpenVoucher={handleOpenVoucher}
              onOpenCheck={handleOpenCheck}
            />
          )}
        </div>
      )}

      {/* Traceability Preview Modals */}
      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />

      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
        onOpenInvoice={handleOpenInvoice}
        onOpenCheck={handleOpenCheck}
      />

      <Modal
        open={Boolean(previewCheck)}
        onClose={() => setPreviewCheck(null)}
        title={previewCheck ? `جزئیات چک شماره ${previewCheck.serialNumber}` : ''}
        size="md"
      >
        {previewCheck && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              <div>
                <span className="text-slate-500 block">نوع چک</span>
                <strong className="text-slate-900">
                  {previewCheck.type === 'received' ? 'چک دریافتی' : 'چک پرداختی'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">وضعیت</span>
                <strong className="text-slate-900">
                  {getCheckStatusLabel(previewCheck.type, previewCheck.status)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">مبلغ</span>
                <strong className="text-teal-800 tabular-nums">
                  {formatToman(previewCheck.amount)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">بانک</span>
                <strong className="text-slate-900">{previewCheck.bankName}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">طرف‌حساب</span>
                <strong className="text-slate-900">{previewCheck.contactName}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">سررسید</span>
                <strong className="text-slate-900 tabular-nums">
                  {formatJalaliDate(previewCheck.dueDate)}
                </strong>
              </div>
              {previewCheck.sayadId && (
                <div className="col-span-2">
                  <span className="text-slate-500 block">شناسه صیاد</span>
                  <strong className="text-slate-900 tabular-nums">{previewCheck.sayadId}</strong>
                </div>
              )}
              {previewCheck.description && (
                <div className="col-span-2">
                  <span className="text-slate-500 block">توضیحات</span>
                  <p className="text-slate-800 mt-0.5">{previewCheck.description}</p>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {previewCheck.linkedInvoiceId && (
                <button
                  type="button"
                  onClick={() => {
                    const id = previewCheck.linkedInvoiceId!;
                    setPreviewCheck(null);
                    handleOpenInvoice(id);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100"
                >
                  مشاهده فاکتور مرتبط
                </button>
              )}
              {previewCheck.journalVoucherId && (
                <button
                  type="button"
                  onClick={() => {
                    const id = previewCheck.journalVoucherId!;
                    setPreviewCheck(null);
                    handleOpenVoucher(id);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                >
                  مشاهده سند حسابداری
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
