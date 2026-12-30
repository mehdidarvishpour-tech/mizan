import React, { useCallback, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  RefreshCw,
} from 'lucide-react';
import { getAuthHeaders } from '../utils/sqlApiClient';
import { toPersianDigits } from '../utils/format';
import { JalaliDatePicker } from './JalaliDatePicker';

interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  totalDebit: string;
  totalCredit: string;
  debitBalance: string;
  creditBalance: string;
}

interface ProfitLossRow {
  accountCode: string;
  accountName: string;
  amount: string;
}

interface VatRateBreakdownRow {
  taxRuleCode: string;
  vatPercent: string;
  saleCount: number;
  taxableSales: string;
  outputVat: string;
  purchaseCount: number;
  taxablePurchases: string;
  inputVat: string;
  netVat: string;
}

interface BalanceSheetRow {
  accountCode: string;
  accountName: string;
  balance: string;
}

interface ExactFinancialSummary {
  ok: true;
  dateFrom: string | null;
  dateTo: string | null;
  generatedAt: string;
  postedJournalCount: number;
  excludedDraftJournalCount: number;
  postedInvoiceCount: number;
  excludedDraftInvoiceCount: number;
  classificationSource?: 'chart_of_accounts' | 'prefix_fallback' | 'mixed';
  trialBalance: {
    rows: TrialBalanceRow[];
    grandTotalDebit: string;
    grandTotalCredit: string;
    difference: string;
    isBalanced: boolean;
  };
  profitAndLoss: {
    revenueRows: ProfitLossRow[];
    expenseRows: ProfitLossRow[];
    totalRevenue: string;
    totalExpense: string;
    netProfit: string;
  };
  balanceSheet?: {
    assetRows: BalanceSheetRow[];
    liabilityRows: BalanceSheetRow[];
    equityRows: BalanceSheetRow[];
    totalAssets: string;
    totalLiabilities: string;
    totalEquity: string;
    currentPeriodNetProfit: string;
    totalLiabilitiesAndEquity: string;
    difference: string;
    isBalanced: boolean;
  };
  vatReport: {
    taxableSales: string;
    outputVat: string;
    taxablePurchases: string;
    inputVat: string;
    netVatPayable: string;
    byRate: VatRateBreakdownRow[];
    snapshotCoverageCount: number;
    legacyFallbackCount: number;
  };
}

function formatExactDecimalFa(raw: string): string {
  const s = String(raw ?? '0').trim();
  const neg = s.startsWith('-');
  const unsigned = neg ? s.slice(1) : s;
  const [intPart, fracPart] = unsigned.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '٬');
  const body = fracPart ? `${grouped}.${fracPart}` : grouped;
  return `${neg ? '−' : ''}${toPersianDigits(body)}`;
}

export interface ExactFinancialReportsPanelProps {
  sqlOffline?: boolean;
}

export const ExactFinancialReportsPanel: React.FC<ExactFinancialReportsPanelProps> = ({
  sqlOffline = false,
}) => {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<ExactFinancialSummary | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      const url = `/api/reports/exact-financial-summary${qs.toString() ? `?${qs.toString()}` : ''}`;
      const res = await fetch(url, {
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503) {
        setErrorMsg('اتصال SQL Server برقرار نیست؛ گزارش‌های دقیق مالی فقط از روی پایگاه داده مرکزی تولید می‌شوند.');
        return;
      }
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'خطا در محاسبه گزارش‌های دقیق مالی.');
        return;
      }
      setReport(data as ExactFinancialSummary);
    } catch {
      setErrorMsg('امکان برقراری ارتباط با سرور مرکزی وجود ندارد.');
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  const handleExportExcel = () => {
    if (!report) return;
    const wb = XLSX.utils.book_new();

    const tbRows = report.trialBalance.rows.map((r) => ({
      'کد حساب': r.accountCode,
      'نام حساب': r.accountName,
      'جمع بدهکار': r.totalDebit,
      'جمع بستانکار': r.totalCredit,
      'مانده بدهکار': r.debitBalance,
      'مانده بستانکار': r.creditBalance,
    }));
    tbRows.push({
      'کد حساب': 'TOTAL',
      'نام حساب': 'جمع کل',
      'جمع بدهکار': report.trialBalance.grandTotalDebit,
      'جمع بستانکار': report.trialBalance.grandTotalCredit,
      'مانده بدهکار': report.trialBalance.isBalanced ? '0' : report.trialBalance.difference,
      'مانده بستانکار': '0',
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tbRows), 'تراز آزمایشی');

    const pnlRows = [
      ...report.profitAndLoss.revenueRows.map((r) => ({
        'گروه': 'درآمد',
        'کد حساب': r.accountCode,
        'نام حساب': r.accountName,
        'مبلغ دقیق': r.amount,
      })),
      ...report.profitAndLoss.expenseRows.map((r) => ({
        'گروه': 'هزینه / بهای تمام‌شده',
        'کد حساب': r.accountCode,
        'نام حساب': r.accountName,
        'مبلغ دقیق': r.amount,
      })),
      {
        'گروه': 'نتیجه',
        'کد حساب': 'NET',
        'نام حساب': 'سود / زیان خالص',
        'مبلغ دقیق': report.profitAndLoss.netProfit,
      },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pnlRows), 'سود و زیان');

    const vatRows = report.vatReport.byRate.map((r) => ({
      'کد قاعده مالیاتی': r.taxRuleCode,
      'نرخ مالیات (%)': r.vatPercent,
      'تعداد فروش': r.saleCount,
      'فروش مشمول': r.taxableSales,
      'مالیات فروش (خروجی)': r.outputVat,
      'تعداد خرید': r.purchaseCount,
      'خرید مشمول': r.taxablePurchases,
      'مالیات خرید (ورودی)': r.inputVat,
      'خالص ارزش افزوده': r.netVat,
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(vatRows.length > 0 ? vatRows : [{ 'پیام': 'فاکتور قطعی در این بازه ثبت نشده است.' }]),
      'ارزش افزوده قفل‌شده'
    );

    if (report.balanceSheet) {
      const bsRows = [
        ...report.balanceSheet.assetRows.map((r) => ({ 'بخش': 'دارایی', 'کد حساب': r.accountCode, 'نام حساب': r.accountName, 'مانده دقیق': r.balance })),
        ...report.balanceSheet.liabilityRows.map((r) => ({ 'بخش': 'بدهی', 'کد حساب': r.accountCode, 'نام حساب': r.accountName, 'مانده دقیق': r.balance })),
        ...report.balanceSheet.equityRows.map((r) => ({ 'بخش': 'حقوق صاحبان سهام', 'کد حساب': r.accountCode, 'نام حساب': r.accountName, 'مانده دقیق': r.balance })),
        { 'بخش': 'جمع', 'کد حساب': 'ASSETS', 'نام حساب': 'جمع دارایی‌ها', 'مانده دقیق': report.balanceSheet.totalAssets },
        { 'بخش': 'جمع', 'کد حساب': 'NET_PROFIT', 'نام حساب': 'سود (زیان) دوره جاری', 'مانده دقیق': report.balanceSheet.currentPeriodNetProfit },
        { 'بخش': 'جمع', 'کد حساب': 'L+E', 'نام حساب': 'جمع بدهی و حقوق مالکانه', 'مانده دقیق': report.balanceSheet.totalLiabilitiesAndEquity },
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bsRows), 'ترازنامه');
    }

    const fileSuffix = `${report.dateFrom || 'all'}_${report.dateTo || 'all'}`;
    XLSX.writeFile(wb, `mizan-exact-financial-report-${fileSuffix}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-slate-900">
              گزارش‌های دقیق مالی و ارزش افزوده قفل‌شده
            </h2>
            <p className="text-xs text-slate-500">
              محاسبات تراز آزمایشی، سود و زیان و مالیات بر ارزش افزوده مستقیماً با اعداد اعشاری دقیق و بر اساس نرخ‌های قفل‌شده روی هر سند انجام می‌شود.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {report && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>خروجی اکسل</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadReport()}
              disabled={loading || sqlOffline}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'در حال محاسبه...' : 'محاسبه گزارش دقیق'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-100">
          <div className="space-y-1">
            <span className="font-bold text-slate-700 block">از تاریخ</span>
            <JalaliDatePicker value={dateFrom} onChange={setDateFrom} allowClear />
          </div>
          <div className="space-y-1">
            <span className="font-bold text-slate-700 block">تا تاریخ</span>
            <JalaliDatePicker value={dateTo} onChange={setDateTo} allowClear />
          </div>
          {report && (
            <div className="sm:col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 self-end pb-2">
              <span className="tabular-nums">
                اسناد حسابداری قطعی: <strong className="text-slate-900">{toPersianDigits(report.postedJournalCount)}</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span className="tabular-nums">
                فاکتورهای قطعی: <strong className="text-slate-900">{toPersianDigits(report.postedInvoiceCount)}</strong>
              </span>
              {(report.excludedDraftJournalCount > 0 || report.excludedDraftInvoiceCount > 0) && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="text-amber-800 tabular-nums">
                    پیش‌نویس مستثنی‌شده: {toPersianDigits(report.excludedDraftJournalCount + report.excludedDraftInvoiceCount)}
                  </span>
                </>
              )}
              {report.classificationSource && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="text-teal-800">
                    طبقه‌بندی حساب‌ها:{' '}
                    {report.classificationSource === 'chart_of_accounts'
                      ? 'کدینگ حسابداری'
                      : report.classificationSource === 'mixed'
                        ? 'کدینگ + پیشوند استاندارد'
                        : 'پیشوند استاندارد'}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
            {errorMsg}
          </div>
        )}
      </div>

      {!report ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500 space-y-2">
          <BarChart3 className="w-6 h-6 text-slate-300 mx-auto" />
          <p>
            {sqlOffline
              ? 'پس از برقراری اتصال SQL Server می‌توانید گزارش‌های دقیق مالی را دریافت کنید.'
              : 'بازه تاریخ را انتخاب کنید و روی «محاسبه گزارش دقیق» بزنید.'}
          </p>
        </div>
      ) : (
        <>
          {/* Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-[11px] font-bold text-slate-500">جمع درآمد (حساب‌های ۴)</span>
              <div className="text-lg font-extrabold text-slate-900 tabular-nums">
                {formatExactDecimalFa(report.profitAndLoss.totalRevenue)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-[11px] font-bold text-slate-500">جمع هزینه (حساب‌های ۵ و ۶)</span>
              <div className="text-lg font-extrabold text-slate-900 tabular-nums">
                {formatExactDecimalFa(report.profitAndLoss.totalExpense)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-[11px] font-bold text-slate-500">سود (زیان) خالص دقیق</span>
              <div
                className={`text-lg font-extrabold tabular-nums ${
                  report.profitAndLoss.netProfit.startsWith('-') ? 'text-rose-700' : 'text-emerald-800'
                }`}
              >
                {formatExactDecimalFa(report.profitAndLoss.netProfit)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-[11px] font-bold text-slate-500">خالص ارزش افزوده قابل پرداخت</span>
              <div className="text-lg font-extrabold text-teal-800 tabular-nums">
                {formatExactDecimalFa(report.vatReport.netVatPayable)}
              </div>
            </div>
          </div>

          {/* Trial Balance */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">تراز آزمایشی دقیق (اسناد قطعی)</h3>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-bold ${
                  report.trialBalance.isBalanced
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                {report.trialBalance.isBalanced ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                <span>
                  {report.trialBalance.isBalanced
                    ? 'تراز کامل (اختلاف صفر)'
                    : `عدم تراز: ${formatExactDecimalFa(report.trialBalance.difference)}`}
                </span>
              </span>
            </div>
            {report.trialBalance.rows.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">سند حسابداری قطعی در این بازه یافت نشد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-bold">کد حساب</th>
                      <th className="px-4 py-2.5 font-bold">نام حساب</th>
                      <th className="px-4 py-2.5 font-bold">جمع بدهکار</th>
                      <th className="px-4 py-2.5 font-bold">جمع بستانکار</th>
                      <th className="px-4 py-2.5 font-bold">مانده بدهکار</th>
                      <th className="px-4 py-2.5 font-bold">مانده بستانکار</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {report.trialBalance.rows.map((row) => (
                      <tr key={row.accountCode} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-bold text-slate-900">{row.accountCode}</td>
                        <td className="px-4 py-2.5 text-slate-800">{row.accountName}</td>
                        <td className="px-4 py-2.5 text-slate-700">{formatExactDecimalFa(row.totalDebit)}</td>
                        <td className="px-4 py-2.5 text-slate-700">{formatExactDecimalFa(row.totalCredit)}</td>
                        <td className="px-4 py-2.5 font-bold text-slate-900">{formatExactDecimalFa(row.debitBalance)}</td>
                        <td className="px-4 py-2.5 font-bold text-slate-900">{formatExactDecimalFa(row.creditBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-extrabold text-slate-900 tabular-nums">
                    <tr>
                      <td colSpan={2} className="px-4 py-3">جمع کل</td>
                      <td className="px-4 py-3">{formatExactDecimalFa(report.trialBalance.grandTotalDebit)}</td>
                      <td className="px-4 py-3">{formatExactDecimalFa(report.trialBalance.grandTotalCredit)}</td>
                      <td colSpan={2} className="px-4 py-3 text-left text-[11px] font-semibold text-slate-600">
                        اختلاف: {formatExactDecimalFa(report.trialBalance.difference)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* VAT Breakdown by Locked Snapshot */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-slate-900">تفکیک ارزش افزوده بر اساس نرخ قفل‌شده</h3>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  دارای اسنپ‌شات قفل‌شده: {toPersianDigits(report.vatReport.snapshotCoverageCount)} فاکتور
                  {report.vatReport.legacyFallbackCount > 0
                    ? ` · فاقد اسنپ‌شات (قدیمی): ${toPersianDigits(report.vatReport.legacyFallbackCount)} فاکتور`
                    : ''}
                </p>
              </div>
            </div>
            {report.vatReport.byRate.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">فاکتور قطعی در این بازه یافت نشد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-bold">کد قاعده</th>
                      <th className="px-4 py-2.5 font-bold">نرخ</th>
                      <th className="px-4 py-2.5 font-bold">فروش مشمول</th>
                      <th className="px-4 py-2.5 font-bold">مالیات فروش</th>
                      <th className="px-4 py-2.5 font-bold">خرید مشمول</th>
                      <th className="px-4 py-2.5 font-bold">مالیات خرید</th>
                      <th className="px-4 py-2.5 font-bold">خالص</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {report.vatReport.byRate.map((rb) => (
                      <tr key={`${rb.taxRuleCode}-${rb.vatPercent}`} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-bold text-slate-900">{rb.taxRuleCode}</td>
                        <td className="px-4 py-2.5 font-bold text-teal-800">{toPersianDigits(rb.vatPercent)}٪</td>
                        <td className="px-4 py-2.5 text-slate-700">{formatExactDecimalFa(rb.taxableSales)}</td>
                        <td className="px-4 py-2.5 text-slate-900 font-semibold">{formatExactDecimalFa(rb.outputVat)}</td>
                        <td className="px-4 py-2.5 text-slate-700">{formatExactDecimalFa(rb.taxablePurchases)}</td>
                        <td className="px-4 py-2.5 text-slate-900 font-semibold">{formatExactDecimalFa(rb.inputVat)}</td>
                        <td className="px-4 py-2.5 font-extrabold text-teal-800">{formatExactDecimalFa(rb.netVat)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Exact Balance Sheet */}
          {report.balanceSheet && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">ترازنامه دقیق (اسناد قطعی)</h3>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-bold ${
                    report.balanceSheet.isBalanced
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {report.balanceSheet.isBalanced ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {report.balanceSheet.isBalanced
                      ? 'معادله ترازنامه برقرار است'
                      : `اختلاف ترازنامه: ${formatExactDecimalFa(report.balanceSheet.difference)}`}
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-slate-200 text-xs">
                <div className="p-4 space-y-2">
                  <div className="flex justify-between font-bold text-slate-900 pb-2 border-b border-slate-100">
                    <span>دارایی‌ها</span>
                    <span className="tabular-nums text-teal-800">{formatExactDecimalFa(report.balanceSheet.totalAssets)}</span>
                  </div>
                  {report.balanceSheet.assetRows.length === 0 ? (
                    <p className="text-slate-400 text-[11px] py-2">ردیف دارایی ثبت نشده است.</p>
                  ) : (
                    report.balanceSheet.assetRows.map((r) => (
                      <div key={r.accountCode} className="flex justify-between py-1 text-slate-700">
                        <span>{r.accountCode} · {r.accountName}</span>
                        <span className="tabular-nums font-medium">{formatExactDecimalFa(r.balance)}</span>
                      </div>
                    ))
                  )}
                </div>
                <div className="p-4 space-y-2">
                  <div className="flex justify-between font-bold text-slate-900 pb-2 border-b border-slate-100">
                    <span>بدهی‌ها و حقوق صاحبان سهام</span>
                    <span className="tabular-nums text-teal-800">{formatExactDecimalFa(report.balanceSheet.totalLiabilitiesAndEquity)}</span>
                  </div>
                  <div className="flex justify-between py-1 text-slate-700">
                    <span>جمع بدهی‌ها</span>
                    <span className="tabular-nums font-semibold">{formatExactDecimalFa(report.balanceSheet.totalLiabilities)}</span>
                  </div>
                  <div className="flex justify-between py-1 text-slate-700">
                    <span>جمع حقوق صاحبان سهام</span>
                    <span className="tabular-nums font-semibold">{formatExactDecimalFa(report.balanceSheet.totalEquity)}</span>
                  </div>
                  <div className="flex justify-between py-1 text-emerald-800 font-bold border-t border-slate-100 pt-2">
                    <span>سود (زیان) دوره جاری</span>
                    <span className="tabular-nums">{formatExactDecimalFa(report.balanceSheet.currentPeriodNetProfit)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
