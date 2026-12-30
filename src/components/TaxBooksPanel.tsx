import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Landmark,
  Printer,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type { StoreState } from '../types/store';
import { formatJalaliDate, formatNumber, formatToman, toPersianDigits } from '../utils/format';
import { buildReportableTaxState } from '../utils/taxBooksEngine';
import { JalaliDatePicker } from './JalaliDatePicker';

type TaxTab =
  | 'journal_book'
  | 'general_ledger'
  | 'subsidiary_ledger'
  | 'seasonal_169'
  | 'vat_summary'
  | 'moadian';

type SeasonKey = 'all' | 'q1' | 'q2' | 'q3' | 'q4';

interface TaxBooksPanelProps {
  state: StoreState;
  onOpenInvoice: (invoiceId: string) => void;
  onOpenVoucher: (voucherId: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function toEnDigits(str: string): string {
  return String(str ?? '').replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776));
}

function getJalaliSeason(isoDate: string): SeasonKey {
  if (!isoDate) return 'q1';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 'q1';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  try {
    const mStr = new Intl.DateTimeFormat('en-US-u-ca-persian', { month: 'numeric' }).format(dt);
    const m = Number(mStr);
    if (m >= 1 && m <= 3) return 'q1';
    if (m >= 4 && m <= 6) return 'q2';
    if (m >= 7 && m <= 9) return 'q3';
    return 'q4';
  } catch {
    return 'q1';
  }
}

function downloadCsvUtf8(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadExcelSheet(filename: string, sheetName: string, headers: string[], rows: (string | number)[][]) {
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename);
}

function downloadJsonFile(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const SEASON_LABELS: Record<SeasonKey, string> = {
  all: 'کل سال مالی',
  q1: 'فصل بهار (سه‌ماهه اول)',
  q2: 'فصل تابستان (سه‌ماهه دوم)',
  q3: 'فصل پاییز (سه‌ماهه سوم)',
  q4: 'فصل زمستان (سه‌ماهه چهارم)',
};

export const TaxBooksPanel: React.FC<TaxBooksPanelProps> = ({
  state: rawState,
  onOpenInvoice,
  onOpenVoucher,
  onNotify,
}) => {
  const { state, stats: excludedStats } = useMemo(
    () => buildReportableTaxState(rawState),
    [rawState]
  );
  const [activeTab, setActiveTab] = useState<TaxTab>('journal_book');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [selectedSubsidiaryCode, setSelectedSubsidiaryCode] = useState<string>('');
  const [seasonalDirection, setSeasonalDirection] = useState<'sale' | 'purchase'>('sale');
  const [seasonFilter, setSeasonFilter] = useState<SeasonKey>('all');
  const [expandedGeneralCode, setExpandedGeneralCode] = useState<string | null>(null);

  const settings = state.settings;
  void excludedStats;
  const accountByCode = useMemo(() => {
    const m = new Map<string, { name: string; level: string }>();
    for (const acc of state.accounts) {
      m.set(toEnDigits(acc.code), { name: acc.name, level: acc.level });
      m.set(acc.code, { name: acc.name, level: acc.level });
    }
    return m;
  }, [state.accounts]);

  const inDateRange = (date: string) => {
    if (dateFrom && date < dateFrom) return false;
    if (dateTo && date > dateTo) return false;
    return true;
  };

  // ==================== 1. ELECTRONIC JOURNAL BOOK ====================
  const journalRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sortedVouchers = [...state.journalVouchers]
      .filter((v) => !v.isHidden && inDateRange(v.date))
      .sort((a, b) => a.date.localeCompare(b.date) || a.voucherNumber.localeCompare(b.voucherNumber));

    const out: {
      rowNum: number;
      id: string;
      voucherId: string;
      voucherNumber: string;
      date: string;
      generalCode: string;
      generalName: string;
      subCode: string;
      subName: string;
      accountCode: string;
      accountName: string;
      contactName: string;
      description: string;
      debit: number;
      credit: number;
    }[] = [];

    let seq = 1;
    for (const v of sortedVouchers) {
      for (let idx = 0; idx < v.lines.length; idx++) {
        const line = v.lines[idx];
        const codeEn = toEnDigits(line.accountCode);
        const generalCode = codeEn.slice(0, 2) || codeEn;
        const subCode = codeEn.slice(0, 3) || codeEn;
        const row = {
          rowNum: seq++,
          id: `${v.id}-${idx}`,
          voucherId: v.id,
          voucherNumber: v.voucherNumber,
          date: v.date,
          generalCode,
          generalName: accountByCode.get(generalCode)?.name ?? `کل ${toPersianDigits(generalCode)}`,
          subCode,
          subName: accountByCode.get(subCode)?.name ?? line.accountName,
          accountCode: line.accountCode,
          accountName: line.accountName,
          contactName: v.contactName || '—',
          description: line.description || v.description,
          debit: line.debit,
          credit: line.credit,
        };
        if (q) {
          const hit =
            row.voucherNumber.toLowerCase().includes(q) ||
            row.accountCode.toLowerCase().includes(q) ||
            row.accountName.toLowerCase().includes(q) ||
            row.description.toLowerCase().includes(q) ||
            row.contactName.toLowerCase().includes(q);
          if (!hit) continue;
        }
        out.push(row);
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.journalVouchers, dateFrom, dateTo, search, accountByCode]);

  const journalTotals = useMemo(() => {
    const debit = journalRows.reduce((s, r) => s + r.debit, 0);
    const credit = journalRows.reduce((s, r) => s + r.credit, 0);
    return { debit, credit, diff: debit - credit, balanced: Math.abs(debit - credit) < 1 };
  }, [journalRows]);

  // ==================== 2. ELECTRONIC GENERAL LEDGER ====================
  const generalLedgerRows = useMemo(() => {
    const map = new Map<
      string,
      {
        code: string;
        name: string;
        debit: number;
        credit: number;
        lineCount: number;
        lines: typeof journalRows;
      }
    >();
    for (const r of journalRows) {
      const cur = map.get(r.generalCode) ?? {
        code: r.generalCode,
        name: r.generalName,
        debit: 0,
        credit: 0,
        lineCount: 0,
        lines: [],
      };
      cur.debit += r.debit;
      cur.credit += r.credit;
      cur.lineCount += 1;
      cur.lines.push(r);
      map.set(r.generalCode, cur);
    }
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [journalRows]);

  // ==================== 3. ELECTRONIC SUBSIDIARY LEDGER ====================
  const subsidiaryOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of journalRows) {
      if (!m.has(r.subCode)) m.set(r.subCode, r.subName);
    }
    return Array.from(m.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [journalRows]);

  const activeSubCode = selectedSubsidiaryCode || subsidiaryOptions[0]?.code || '';

  const subsidiaryLedgerEntries = useMemo(() => {
    const filtered = activeSubCode
      ? journalRows.filter((r) => r.subCode === activeSubCode)
      : journalRows;
    let running = 0;
    return filtered.map((r) => {
      running += r.debit - r.credit;
      return {
        ...r,
        runningBalance: running,
        nature: running > 0 ? 'بدهکار' : running < 0 ? 'بستانکار' : 'تسویه',
      };
    });
  }, [journalRows, activeSubCode]);

  // ==================== 4. SEASONAL TRANSACTIONS (ARTICLE 169) ====================
  const contactMap = useMemo(() => new Map(state.contacts.map((c) => [c.id, c])), [state.contacts]);

  const seasonalRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<
      string,
      {
        contactId: string;
        name: string;
        nationalId: string;
        roleLabel: string;
        invoiceCount: number;
        taxableAmount: number;
        discount: number;
        vatAmount: number;
        totalAmount: number;
        missingId: boolean;
      }
    >();

    for (const inv of state.invoices) {
      if (inv.type !== seasonalDirection) continue;
      if (!inDateRange(inv.date)) continue;
      if (seasonFilter !== 'all' && getJalaliSeason(inv.date) !== seasonFilter) continue;
      const c = contactMap.get(inv.contactId);
      const natId = c?.nationalId?.trim() ?? '';
      const cur = map.get(inv.contactId) ?? {
        contactId: inv.contactId,
        name: inv.contactName,
        nationalId: natId,
        roleLabel: c?.role === 'both' ? 'خریدار و فروشنده' : c?.role === 'seller' ? 'فروشنده' : 'خریدار',
        invoiceCount: 0,
        taxableAmount: 0,
        discount: 0,
        vatAmount: 0,
        totalAmount: 0,
        missingId: !natId,
      };
      cur.invoiceCount += 1;
      cur.taxableAmount += Math.max(0, inv.subtotal - inv.discount);
      cur.discount += inv.discount;
      cur.vatAmount += inv.taxAmount;
      cur.totalAmount += inv.totalAmount;
      map.set(inv.contactId, cur);
    }

    return Array.from(map.values())
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.nationalId.toLowerCase().includes(q))
      .sort((a, b) => b.totalAmount - a.totalAmount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.invoices, contactMap, seasonalDirection, seasonFilter, dateFrom, dateTo, search]);

  // ==================== 5. VAT SUMMARY ====================
  const vatData = useMemo(() => {
    const filtered = state.invoices
      .filter((i) => inDateRange(i.date))
      .sort((a, b) => b.date.localeCompare(a.date));
    const sales = filtered.filter((i) => i.type === 'sale');
    const purchases = filtered.filter((i) => i.type === 'purchase');
    const outputVat = sales.reduce((s, i) => s + i.taxAmount, 0);
    const inputVat = purchases.reduce((s, i) => s + i.taxAmount, 0);
    const taxableSales = sales.reduce((s, i) => s + Math.max(0, i.subtotal - i.discount), 0);
    const taxablePurchases = purchases.reduce((s, i) => s + Math.max(0, i.subtotal - i.discount), 0);
    return {
      invoices: filtered,
      outputVat,
      inputVat,
      netPayable: outputVat - inputVat,
      taxableSales,
      taxablePurchases,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.invoices, dateFrom, dateTo]);

  // ==================== 6. MOADIAN READINESS ====================
  const productById = useMemo(() => new Map(state.products.map((p) => [p.id, p])), [state.products]);

  const moadianRows = useMemo(() => {
    const sellerIssues: string[] = [];
    if (!settings.economicCode?.trim()) sellerIssues.push('کد اقتصادی فروشنده');
    if (!settings.nationalId?.trim()) sellerIssues.push('شناسه ملی فروشنده');
    if (!settings.taxMemoryId?.trim()) sellerIssues.push('شناسه یکتای حافظه مالیاتی');

    return state.invoices
      .filter((i) => i.type === 'sale' && inDateRange(i.date))
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((inv) => {
        const contact = contactMap.get(inv.contactId);
        const issues = [...sellerIssues];
        if (!contact?.nationalId?.trim()) issues.push('کد ملی/اقتصادی خریدار');
        const missingTaxIds = inv.items.filter((it) => {
          const p = productById.get(it.productId);
          const tid = toEnDigits(p?.taxProductId ?? '').replace(/\D/g, '');
          return tid.length !== 13;
        }).length;
        if (missingTaxIds > 0) {
          issues.push(`${toPersianDigits(missingTaxIds)} کالا بدون شناسه ۱۳ رقمی`);
        }
        return {
          invoice: inv,
          buyerNationalId: contact?.nationalId?.trim() || '—',
          issues,
          ready: issues.length === 0,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.invoices, contactMap, productById, settings, dateFrom, dateTo]);

  const sellerProfileMissing =
    !settings.economicCode?.trim() ||
    !settings.nationalId?.trim() ||
    !settings.taxMemoryId?.trim();

  // Export handlers
  const handleExportCurrentExcel = () => {
    const stamp = settings.fiscalYear ? toEnDigits(settings.fiscalYear) : '1405';
    if (activeTab === 'journal_book') {
      downloadExcelSheet(
        `daftar-rooznameh-${stamp}.xlsx`,
        'دفتر روزنامه الکترونیک',
        ['ردیف', 'شماره سند', 'تاریخ شمسی', 'کد کل', 'کد معین', 'کد تفصیل', 'نام حساب', 'طرف‌حساب', 'شرح', 'بدهکار', 'بستانکار'],
        journalRows.map((r) => [
          r.rowNum,
          r.voucherNumber,
          formatJalaliDate(r.date),
          r.generalCode,
          r.subCode,
          r.accountCode,
          r.accountName,
          r.contactName,
          r.description,
          r.debit,
          r.credit,
        ])
      );
    } else if (activeTab === 'general_ledger') {
      downloadExcelSheet(
        `daftar-kol-${stamp}.xlsx`,
        'دفتر کل الکترونیک',
        ['کد کل', 'نام حساب کل', 'تعداد آرتیکل', 'گردش بدهکار', 'گردش بستانکار', 'مانده بدهکار', 'مانده بستانکار'],
        generalLedgerRows.map((r) => {
          const net = r.debit - r.credit;
          return [r.code, r.name, r.lineCount, r.debit, r.credit, net > 0 ? net : 0, net < 0 ? Math.abs(net) : 0];
        })
      );
    } else if (activeTab === 'subsidiary_ledger') {
      downloadExcelSheet(
        `daftar-moein-${activeSubCode || 'all'}-${stamp}.xlsx`,
        'دفتر معین الکترونیک',
        ['ردیف', 'شماره سند', 'تاریخ شمسی', 'شرح', 'بدهکار', 'بستانکار', 'مانده', 'تشخیص'],
        subsidiaryLedgerEntries.map((r, i) => [
          i + 1,
          r.voucherNumber,
          formatJalaliDate(r.date),
          r.description,
          r.debit,
          r.credit,
          Math.abs(r.runningBalance),
          r.nature,
        ])
      );
    } else if (activeTab === 'seasonal_169') {
      downloadExcelSheet(
        `moamelat-fasli-${seasonalDirection}-${seasonFilter}-${stamp}.xlsx`,
        'معاملات فصلی ۱۶۹ مکرر',
        ['نام طرف‌حساب', 'نوع', 'کد ملی/شناسه اقتصادی', 'تعداد فاکتور', 'مبلغ مشمول', 'تخفیف', 'ارزش افزوده', 'جمع کل'],
        seasonalRows.map((r) => [
          r.name,
          r.roleLabel,
          r.nationalId || 'ناقص',
          r.invoiceCount,
          r.taxableAmount,
          r.discount,
          r.vatAmount,
          r.totalAmount,
        ])
      );
    } else if (activeTab === 'vat_summary') {
      downloadExcelSheet(
        `vat-report-${stamp}.xlsx`,
        'گزارش ارزش افزوده',
        ['شماره فاکتور', 'نوع', 'تاریخ شمسی', 'طرف‌حساب', 'مبلغ مشمول', 'نرخ مالیات', 'مبلغ مالیات', 'جمع کل'],
        vatData.invoices.map((i) => [
          i.invoiceNumber,
          i.type === 'sale' ? 'فروش' : 'خرید',
          formatJalaliDate(i.date),
          i.contactName,
          Math.max(0, i.subtotal - i.discount),
          i.taxPercent,
          i.taxAmount,
          i.totalAmount,
        ])
      );
    } else {
      downloadExcelSheet(
        `moadian-audit-${stamp}.xlsx`,
        'کنترل سامانه مودیان',
        ['شماره فاکتور', 'تاریخ شمسی', 'مشتری', 'شناسه خریدار', 'مبلغ کل', 'مالیات', 'وضعیت', 'نواقص'],
        moadianRows.map((m) => [
          m.invoice.invoiceNumber,
          formatJalaliDate(m.invoice.date),
          m.invoice.contactName,
          m.buyerNationalId,
          m.invoice.totalAmount,
          m.invoice.taxAmount,
          m.ready ? 'آماده ارسال' : 'دارای نقص',
          m.issues.join('، ') || '—',
        ])
      );
    }
    onNotify('فایل اکسل گزارش مالیاتی آماده و دانلود شد.');
  };

  const handleExportCurrentCsv = () => {
    const stamp = settings.fiscalYear ? toEnDigits(settings.fiscalYear) : '1405';
    if (activeTab === 'journal_book') {
      downloadCsvUtf8(
        `daftar-rooznameh-${stamp}.csv`,
        ['ردیف', 'شماره سند', 'تاریخ شمسی', 'کد کل', 'کد معین', 'شرح', 'بدهکار', 'بستانکار'],
        journalRows.map((r) => [r.rowNum, r.voucherNumber, formatJalaliDate(r.date), r.generalCode, r.subCode, r.description, r.debit, r.credit])
      );
    } else if (activeTab === 'seasonal_169') {
      downloadCsvUtf8(
        `moamelat-fasli-${seasonalDirection}-${stamp}.csv`,
        ['نام', 'کد ملی/اقتصادی', 'تعداد فاکتور', 'مبلغ مشمول', 'تخفیف', 'ارزش افزوده', 'جمع کل'],
        seasonalRows.map((r) => [r.name, r.nationalId, r.invoiceCount, r.taxableAmount, r.discount, r.vatAmount, r.totalAmount])
      );
    } else if (activeTab === 'general_ledger') {
      downloadCsvUtf8(
        `daftar-kol-${stamp}.csv`,
        ['کد کل', 'نام حساب کل', 'گردش بدهکار', 'گردش بستانکار', 'مانده'],
        generalLedgerRows.map((r) => [r.code, r.name, r.debit, r.credit, r.debit - r.credit])
      );
    } else {
      downloadCsvUtf8(
        `tax-report-${activeTab}-${stamp}.csv`,
        ['شماره فاکتور', 'تاریخ شمسی', 'طرف‌حساب', 'مبلغ کل', 'مالیات'],
        vatData.invoices.map((i) => [i.invoiceNumber, formatJalaliDate(i.date), i.contactName, i.totalAmount, i.taxAmount])
      );
    }
    onNotify('فایل CSV استاندارد (UTF-8) دانلود شد.');
  };

  const handleExportMoadianJson = () => {
    const payload = {
      seller: {
        name: settings.storeName,
        economicCode: settings.economicCode ?? '',
        nationalId: settings.nationalId ?? '',
        taxMemoryId: settings.taxMemoryId ?? '',
        fiscalYear: settings.fiscalYear ?? '',
      },
      generatedAt: new Date().toISOString(),
      invoices: moadianRows.map((m) => ({
        invoiceNumber: m.invoice.invoiceNumber,
        date: m.invoice.date,
        readyForSubmission: m.ready,
        issues: m.issues,
        buyer: {
          name: m.invoice.contactName,
          nationalOrEconomicId: m.buyerNationalId === '—' ? '' : m.buyerNationalId,
        },
        totals: {
          subtotal: m.invoice.subtotal,
          discount: m.invoice.discount,
          taxPercent: m.invoice.taxPercent,
          taxAmount: m.invoice.taxAmount,
          totalAmount: m.invoice.totalAmount,
        },
        items: m.invoice.items.map((it) => ({
          sku: it.sku,
          taxProductId: productById.get(it.productId)?.taxProductId ?? '',
          name: it.productName,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          discount: it.lineDiscount,
          total: it.lineTotal,
        })),
      })),
    };
    downloadJsonFile(`moadian-export-${toEnDigits(settings.fiscalYear ?? '1405')}.json`, payload);
    onNotify('بسته JSON آماده سامانه مودیان دانلود شد.');
  };

  return (
    <div className="space-y-4">
      {/* Legal Entity & Statutory Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                دفاتر قانونی الکترونیک و گزارش‌های مالیاتی — {settings.storeName}
              </h3>
              <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                <span>سال مالی: <strong className="text-slate-800">{settings.fiscalYear || '۱۴۰۵'}</strong></span>
                <span>کد اقتصادی: <strong className="text-slate-800">{settings.economicCode || 'ثبت‌نشده'}</strong></span>
                <span>شناسه ملی: <strong className="text-slate-800">{settings.nationalId || 'ثبت‌نشده'}</strong></span>
                <span>شناسه حافظه مالیاتی: <strong className="text-slate-800">{settings.taxMemoryId || 'ثبت‌نشده'}</strong></span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              <Printer className="w-4 h-4 text-slate-500" />
              <span>چاپ</span>
            </button>
            <button
              type="button"
              onClick={handleExportCurrentCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg"
            >
              <Download className="w-4 h-4 text-slate-500" />
              <span>خروجی CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportCurrentExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>خروجی اکسل</span>
            </button>
          </div>
        </div>

        {sellerProfileMissing && (
          <div className="mt-3 p-2.5 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 text-xs text-amber-900 no-print">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
            <span>
              اطلاعات مالیاتی فروشنده (کد اقتصادی، شناسه ملی یا شناسه یکتای حافظه مالیاتی) ناقص است. از بخش «تنظیمات ← مالیاتی» آن‌ها را تکمیل کنید تا دفاتر و خروجی سامانه مودیان کامل باشند.
            </span>
          </div>
        )}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex items-center gap-1.5 overflow-x-auto no-print">
        {(
          [
            { id: 'journal_book', label: 'دفتر روزنامه الکترونیک', icon: BookOpen },
            { id: 'general_ledger', label: 'دفتر کل الکترونیک', icon: Landmark },
            { id: 'subsidiary_ledger', label: 'دفتر معین الکترونیک', icon: FileText },
            { id: 'seasonal_169', label: 'معاملات فصلی (۱۶۹ مکرر)', icon: Calendar },
            { id: 'vat_summary', label: 'گزارش ارزش افزوده (VAT)', icon: ShieldCheck },
            { id: 'moadian', label: 'آماده‌سازی سامانه مودیان', icon: FileJson },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors shrink-0 ${
                active
                  ? 'bg-indigo-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Shared Date & Search Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center gap-2.5 no-print">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="جستجو در دفاتر و گزارش‌ها..."
            className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">از:</span>
          <div className="w-36">
            <JalaliDatePicker value={dateFrom} onChange={setDateFrom} placeholder="از تاریخ" allowClear compact />
          </div>
          <span className="text-xs text-slate-500">تا:</span>
          <div className="w-36">
            <JalaliDatePicker value={dateTo} onChange={setDateTo} placeholder="تا تاریخ" allowClear compact />
          </div>
        </div>
        {(dateFrom || dateTo || search) && (
          <button
            type="button"
            onClick={() => {
              setDateFrom('');
              setDateTo('');
              setSearch('');
            }}
            className="text-xs font-medium text-red-700 hover:bg-red-50 px-2.5 py-1.5 rounded-lg"
          >
            پاک‌سازی فیلتر
          </button>
        )}
      </div>

      {/* ==================== TAB 1: ELECTRONIC JOURNAL BOOK ==================== */}
      {activeTab === 'journal_book' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">جمع بدهکار دفتر روزنامه</div>
              <div className="text-lg font-bold text-teal-800 mt-1 tabular-nums">{formatToman(journalTotals.debit)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">جمع بستانکار دفتر روزنامه</div>
              <div className="text-lg font-bold text-slate-900 mt-1 tabular-nums">{formatToman(journalTotals.credit)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-500">وضعیت تراز دفتر</div>
                <div className={`text-sm font-bold mt-1 flex items-center gap-1.5 ${journalTotals.balanced ? 'text-emerald-700' : 'text-red-700'}`}>
                  {journalTotals.balanced ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                  <span>{journalTotals.balanced ? 'تراز کامل (اختلاف صفر)' : `اختلاف: ${formatToman(Math.abs(journalTotals.diff))}`}</span>
                </div>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">{formatNumber(journalRows.length)} آرتیکل</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-3 px-3 text-center w-12">ردیف</th>
                    <th className="py-3 px-3 whitespace-nowrap">شماره سند</th>
                    <th className="py-3 px-3 whitespace-nowrap">تاریخ</th>
                    <th className="py-3 px-3 whitespace-nowrap">کد کل / معین</th>
                    <th className="py-3 px-3 whitespace-nowrap">نام حساب</th>
                    <th className="py-3 px-3">شرح آرتیکل</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">بدهکار</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {journalRows.length === 0 ? (
                    <tr><td colSpan={8} className="py-10 text-center text-slate-400">آرتیکلی در این بازه زمانی ثبت نشده است.</td></tr>
                  ) : (
                    journalRows.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 text-center text-slate-400 tabular-nums">{toPersianDigits(r.rowNum)}</td>
                        <td className="py-2.5 px-3 font-semibold text-indigo-700 tabular-nums whitespace-nowrap">
                          <button type="button" onClick={() => onOpenVoucher(r.voucherId)} className="hover:underline">
                            {r.voucherNumber}
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 tabular-nums whitespace-nowrap">{formatJalaliDate(r.date)}</td>
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-slate-700">
                          {toPersianDigits(r.generalCode)} / {toPersianDigits(r.subCode)}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">{r.accountName}</td>
                        <td className="py-2.5 px-3 text-slate-700">{r.description}</td>
                        <td className="py-2.5 px-3 text-left font-semibold tabular-nums whitespace-nowrap">{r.debit > 0 ? formatNumber(r.debit) : '—'}</td>
                        <td className="py-2.5 px-3 text-left font-semibold tabular-nums whitespace-nowrap">{r.credit > 0 ? formatNumber(r.credit) : '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {journalRows.length > 0 && (
                  <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold">
                    <tr>
                      <td colSpan={6} className="py-3 px-3 text-left">جمع کل (تومان):</td>
                      <td className="py-3 px-3 text-left tabular-nums text-teal-800">{formatNumber(journalTotals.debit)}</td>
                      <td className="py-3 px-3 text-left tabular-nums text-slate-900">{formatNumber(journalTotals.credit)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: ELECTRONIC GENERAL LEDGER ==================== */}
      {activeTab === 'general_ledger' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">کد کل</th>
                  <th className="py-3 px-4">عنوان حساب کل</th>
                  <th className="py-3 px-4 text-center">تعداد گردش</th>
                  <th className="py-3 px-4 text-left">گردش بدهکار</th>
                  <th className="py-3 px-4 text-left">گردش بستانکار</th>
                  <th className="py-3 px-4 text-left">مانده بدهکار</th>
                  <th className="py-3 px-4 text-left">مانده بستانکار</th>
                  <th className="py-3 px-4 text-center no-print">ریز گردش</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {generalLedgerRows.length === 0 ? (
                  <tr><td colSpan={8} className="py-10 text-center text-slate-400">گردش حسابی یافت نشد.</td></tr>
                ) : (
                  generalLedgerRows.map((g) => {
                    const net = g.debit - g.credit;
                    const expanded = expandedGeneralCode === g.code;
                    return (
                      <React.Fragment key={g.code}>
                        <tr className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-bold tabular-nums text-slate-800">{toPersianDigits(g.code)}</td>
                          <td className="py-3 px-4 font-semibold text-slate-900">{g.name}</td>
                          <td className="py-3 px-4 text-center tabular-nums">{formatNumber(g.lineCount)}</td>
                          <td className="py-3 px-4 text-left tabular-nums">{formatNumber(g.debit)}</td>
                          <td className="py-3 px-4 text-left tabular-nums">{formatNumber(g.credit)}</td>
                          <td className="py-3 px-4 text-left font-semibold tabular-nums text-teal-800">{net > 0 ? formatNumber(net) : '—'}</td>
                          <td className="py-3 px-4 text-left font-semibold tabular-nums text-amber-800">{net < 0 ? formatNumber(Math.abs(net)) : '—'}</td>
                          <td className="py-3 px-4 text-center no-print">
                            <button
                              type="button"
                              onClick={() => setExpandedGeneralCode(expanded ? null : g.code)}
                              className="text-[11px] font-semibold text-indigo-700 hover:underline"
                            >
                              {expanded ? 'بستن' : 'مشاهده'}
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr>
                            <td colSpan={8} className="bg-slate-50/70 p-3">
                              <table className="w-full text-[11px] border border-slate-200 rounded-lg overflow-hidden bg-white">
                                <thead className="bg-slate-100 text-slate-600">
                                  <tr>
                                    <th className="py-1.5 px-2.5">سند</th>
                                    <th className="py-1.5 px-2.5">تاریخ</th>
                                    <th className="py-1.5 px-2.5">حساب معین</th>
                                    <th className="py-1.5 px-2.5">شرح</th>
                                    <th className="py-1.5 px-2.5 text-left">بدهکار</th>
                                    <th className="py-1.5 px-2.5 text-left">بستانکار</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {g.lines.map((l) => (
                                    <tr key={l.id}>
                                      <td className="py-1.5 px-2.5 tabular-nums text-indigo-700">{l.voucherNumber}</td>
                                      <td className="py-1.5 px-2.5 tabular-nums">{formatJalaliDate(l.date)}</td>
                                      <td className="py-1.5 px-2.5">{l.accountName}</td>
                                      <td className="py-1.5 px-2.5">{l.description}</td>
                                      <td className="py-1.5 px-2.5 text-left tabular-nums">{l.debit > 0 ? formatNumber(l.debit) : '—'}</td>
                                      <td className="py-1.5 px-2.5 text-left tabular-nums">{l.credit > 0 ? formatNumber(l.credit) : '—'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: ELECTRONIC SUBSIDIARY LEDGER ==================== */}
      {activeTab === 'subsidiary_ledger' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center gap-3 no-print">
            <label className="text-xs font-semibold text-slate-700">انتخاب حساب معین:</label>
            <select
              value={activeSubCode}
              onChange={(e) => setSelectedSubsidiaryCode(e.target.value)}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg min-w-[260px]"
            >
              {subsidiaryOptions.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {toPersianDigits(opt.code)} — {opt.name}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-3 px-3 text-center w-12">ردیف</th>
                    <th className="py-3 px-3 whitespace-nowrap">شماره سند</th>
                    <th className="py-3 px-3 whitespace-nowrap">تاریخ</th>
                    <th className="py-3 px-3">شرح گردش</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">بدهکار</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">بستانکار</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">مانده تشخیصی</th>
                    <th className="py-3 px-3 text-center whitespace-nowrap">ماهیت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {subsidiaryLedgerEntries.length === 0 ? (
                    <tr><td colSpan={8} className="py-10 text-center text-slate-400">گردشی برای این حساب معین ثبت نشده است.</td></tr>
                  ) : (
                    subsidiaryLedgerEntries.map((r, i) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 text-center text-slate-400 tabular-nums">{toPersianDigits(i + 1)}</td>
                        <td className="py-2.5 px-3 font-semibold text-indigo-700 tabular-nums whitespace-nowrap">
                          <button type="button" onClick={() => onOpenVoucher(r.voucherId)} className="hover:underline">
                            {r.voucherNumber}
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 tabular-nums whitespace-nowrap">{formatJalaliDate(r.date)}</td>
                        <td className="py-2.5 px-3 text-slate-800">{r.description}</td>
                        <td className="py-2.5 px-3 text-left tabular-nums">{r.debit > 0 ? formatNumber(r.debit) : '—'}</td>
                        <td className="py-2.5 px-3 text-left tabular-nums">{r.credit > 0 ? formatNumber(r.credit) : '—'}</td>
                        <td className="py-2.5 px-3 text-left font-bold tabular-nums">{formatNumber(Math.abs(r.runningBalance))}</td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span className={`text-[11px] font-semibold ${r.nature === 'بدهکار' ? 'text-teal-700' : r.nature === 'بستانکار' ? 'text-amber-700' : 'text-slate-500'}`}>
                            {r.nature}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: SEASONAL TRANSACTIONS (169) ==================== */}
      {activeTab === 'seasonal_169' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="inline-flex p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setSeasonalDirection('sale')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md ${seasonalDirection === 'sale' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'}`}
              >
                فروش فصلی
              </button>
              <button
                type="button"
                onClick={() => setSeasonalDirection('purchase')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md ${seasonalDirection === 'purchase' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'}`}
              >
                خرید فصلی
              </button>
            </div>
            <select
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value as SeasonKey)}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg"
            >
              {(Object.keys(SEASON_LABELS) as SeasonKey[]).map((k) => (
                <option key={k} value={k}>
                  {SEASON_LABELS[k]}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-3 px-4">نام طرف‌حساب</th>
                    <th className="py-3 px-4">کد ملی / شناسه اقتصادی</th>
                    <th className="py-3 px-4 text-center">تعداد فاکتور</th>
                    <th className="py-3 px-4 text-left">مبلغ مشمول</th>
                    <th className="py-3 px-4 text-left">تخفیف</th>
                    <th className="py-3 px-4 text-left">ارزش افزوده</th>
                    <th className="py-3 px-4 text-left">جمع کل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {seasonalRows.length === 0 ? (
                    <tr><td colSpan={7} className="py-10 text-center text-slate-400">معامله‌ای برای این فصل یافت نشد.</td></tr>
                  ) : (
                    seasonalRows.map((r) => (
                      <tr key={r.contactId} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-semibold text-slate-900">{r.name}</td>
                        <td className="py-3 px-4 tabular-nums">
                          {r.missingId ? (
                            <span className="inline-flex items-center gap-1 text-amber-800 text-[11px] font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              ثبت‌نشده (نیاز به تکمیل)
                            </span>
                          ) : (
                            r.nationalId
                          )}
                        </td>
                        <td className="py-3 px-4 text-center tabular-nums">{toPersianDigits(r.invoiceCount)}</td>
                        <td className="py-3 px-4 text-left tabular-nums">{formatNumber(r.taxableAmount)}</td>
                        <td className="py-3 px-4 text-left tabular-nums">{formatNumber(r.discount)}</td>
                        <td className="py-3 px-4 text-left tabular-nums">{formatNumber(r.vatAmount)}</td>
                        <td className="py-3 px-4 text-left font-bold tabular-nums">{formatToman(r.totalAmount)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 5: VAT SUMMARY ==================== */}
      {activeTab === 'vat_summary' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">مالیات بر ارزش افزوده فروش (خروجی)</div>
              <div className="text-lg font-bold text-teal-800 mt-1 tabular-nums">{formatToman(vatData.outputVat)}</div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">فروش مشمول: {formatToman(vatData.taxableSales)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">مالیات بر ارزش افزوده خرید (ورودی / اعتبار)</div>
              <div className="text-lg font-bold text-sky-800 mt-1 tabular-nums">{formatToman(vatData.inputVat)}</div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">خرید مشمول: {formatToman(vatData.taxablePurchases)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">{vatData.netPayable >= 0 ? 'مالیات خالص قابل پرداخت' : 'اضافه پرداخت / اعتبار مالیاتی'}</div>
              <div className={`text-lg font-bold mt-1 tabular-nums ${vatData.netPayable >= 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
                {formatToman(Math.abs(vatData.netPayable))}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-3 px-4">شماره فاکتور</th>
                    <th className="py-3 px-4">نوع</th>
                    <th className="py-3 px-4">تاریخ</th>
                    <th className="py-3 px-4">طرف‌حساب</th>
                    <th className="py-3 px-4 text-left">مبلغ مشمول</th>
                    <th className="py-3 px-4 text-center">نرخ</th>
                    <th className="py-3 px-4 text-left">مبلغ مالیات</th>
                    <th className="py-3 px-4 text-left">جمع کل فاکتور</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vatData.invoices.length === 0 ? (
                    <tr><td colSpan={8} className="py-10 text-center text-slate-400">فاکتوری در این بازه ثبت نشده است.</td></tr>
                  ) : (
                    vatData.invoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-teal-800 tabular-nums">
                          <button type="button" onClick={() => onOpenInvoice(inv.id)} className="hover:underline">
                            {inv.invoiceNumber}
                          </button>
                        </td>
                        <td className="py-2.5 px-4">{inv.type === 'sale' ? 'فروش' : 'خرید'}</td>
                        <td className="py-2.5 px-4 tabular-nums text-slate-600">{formatJalaliDate(inv.date)}</td>
                        <td className="py-2.5 px-4">{inv.contactName}</td>
                        <td className="py-2.5 px-4 text-left tabular-nums">{formatNumber(Math.max(0, inv.subtotal - inv.discount))}</td>
                        <td className="py-2.5 px-4 text-center tabular-nums">{toPersianDigits(inv.taxPercent)}٪</td>
                        <td className="py-2.5 px-4 text-left font-semibold tabular-nums">{formatNumber(inv.taxAmount)}</td>
                        <td className="py-2.5 px-4 text-left font-bold tabular-nums">{formatToman(inv.totalAmount)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 6: MOADIAN READINESS ==================== */}
      {activeTab === 'moadian' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex flex-wrap gap-5 text-xs">
              <div>
                <span className="text-slate-500 block">کل فاکتورهای فروش</span>
                <strong className="text-base text-slate-900 tabular-nums">{toPersianDigits(moadianRows.length)}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">آماده ارسال به سامانه</span>
                <strong className="text-base text-emerald-700 tabular-nums">{toPersianDigits(moadianRows.filter((m) => m.ready).length)}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">دارای نقص اطلاعات</span>
                <strong className="text-base text-amber-700 tabular-nums">{toPersianDigits(moadianRows.filter((m) => !m.ready).length)}</strong>
              </div>
            </div>
            <button
              type="button"
              onClick={handleExportMoadianJson}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg no-print"
            >
              <FileJson className="w-4 h-4" />
              <span>دانلود بسته JSON سامانه مودیان</span>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-3 px-4">شماره فاکتور</th>
                    <th className="py-3 px-4">تاریخ</th>
                    <th className="py-3 px-4">مشتری</th>
                    <th className="py-3 px-4">شناسه خریدار</th>
                    <th className="py-3 px-4 text-left">مبلغ کل</th>
                    <th className="py-3 px-4 text-center">وضعیت آمادگی</th>
                    <th className="py-3 px-4">موارد نیازمند تکمیل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {moadianRows.length === 0 ? (
                    <tr><td colSpan={7} className="py-10 text-center text-slate-400">فاکتور فروشی یافت نشد.</td></tr>
                  ) : (
                    moadianRows.map((m) => (
                      <tr key={m.invoice.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-teal-800 tabular-nums">
                          <button type="button" onClick={() => onOpenInvoice(m.invoice.id)} className="hover:underline">
                            {m.invoice.invoiceNumber}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 tabular-nums text-slate-600">{formatJalaliDate(m.invoice.date)}</td>
                        <td className="py-2.5 px-4 font-medium">{m.invoice.contactName}</td>
                        <td className="py-2.5 px-4 tabular-nums">{m.buyerNationalId}</td>
                        <td className="py-2.5 px-4 text-left font-semibold tabular-nums">{formatToman(m.invoice.totalAmount)}</td>
                        <td className="py-2.5 px-4 text-center whitespace-nowrap">
                          {m.ready ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium bg-emerald-50 text-emerald-700 border-emerald-200">
                              <CheckCircle2 className="w-3 h-3" />
                              آماده ارسال
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium bg-amber-50 text-amber-800 border-amber-200">
                              <AlertTriangle className="w-3 h-3" />
                              دارای نقص
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          {m.issues.length > 0 ? m.issues.join('، ') : 'بدون نقص'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
