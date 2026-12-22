import React, { useMemo, useState } from 'react';
import { BookOpen, Eye, RotateCcw, Search } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { JournalVoucher, JournalVoucherSource } from '../types/store';
import { formatJalaliDate, formatToman, toPersianDigits } from '../utils/format';
import { JalaliDatePicker } from './JalaliDatePicker';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';

const SOURCE_LABELS: Record<JournalVoucherSource, string> = {
  sale_invoice: 'فاکتور فروش',
  purchase_invoice: 'فاکتور خرید',
  manual: 'دستی',
};

export const JournalVouchersView: React.FC = () => {
  const { state } = useStore();
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | JournalVoucherSource>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);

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

  const summary = useMemo(() => {
    let totalTurnover = 0;
    let saleCount = 0;
    let purchaseCount = 0;
    for (const v of filtered) {
      totalTurnover += v.totalDebit;
      if (v.source === 'sale_invoice') saleCount += 1;
      if (v.source === 'purchase_invoice') purchaseCount += 1;
    }
    return { count: filtered.length, totalTurnover, saleCount, purchaseCount };
  }, [filtered]);

  const hasFilters = Boolean(search || sourceFilter !== 'all' || dateFrom || dateTo);

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">تعداد اسناد حسابداری</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(summary.count)}{' '}
            <span className="text-xs font-normal text-slate-500">سند</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">گردش بدهکار / بستانکار</div>
          <div className="mt-2 text-xl font-bold text-teal-800 tabular-nums">
            {formatToman(summary.totalTurnover)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">اسناد فاکتور فروش</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(summary.saleCount)}{' '}
            <span className="text-xs font-normal text-slate-500">سند</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">اسناد فاکتور خرید</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(summary.purchaseCount)}{' '}
            <span className="text-xs font-normal text-slate-500">سند</span>
          </div>
        </div>
      </div>

      {/* Filters & Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  ['all', 'همه اسناد'],
                  ['sale_invoice', 'اسناد فروش'],
                  ['purchase_invoice', 'اسناد خرید'],
                  ['manual', 'دستی'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSourceFilter(k)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    sourceFilter === k
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[230px]">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="جستجو شماره سند، فاکتور، طرف‌حساب یا حساب..."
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
                  <th className="py-3 px-4 whitespace-nowrap">نوع سند</th>
                  <th className="py-3 px-4 whitespace-nowrap">فاکتور مرتبط</th>
                  <th className="py-3 px-4">شرح سند</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">جمع بدهکار</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">جمع بستانکار</th>
                  <th className="py-3 px-4 whitespace-nowrap">وضعیت</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">مشاهده</th>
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
                    <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                      {formatJalaliDate(v.date)}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {SOURCE_LABELS[v.source]}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold text-teal-800 tabular-nums whitespace-nowrap">
                      {v.linkedInvoiceNumber ?? '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-sm truncate">
                      {v.description}
                    </td>
                    <td className="py-3 px-4 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatToman(v.totalDebit)}
                    </td>
                    <td className="py-3 px-4 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap">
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
                      <button
                        type="button"
                        onClick={() => setPreviewVoucher(v)}
                        className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                        title="مشاهده و چاپ سند حسابداری"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
      />
    </div>
  );
};
