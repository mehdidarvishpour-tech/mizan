import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  ShoppingBag,
  Banknote,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Invoice, TransactionType, ViewTab } from '../types/store';
import {
  computeContactBalance,
  computeTreasurySummary,
  daysAgoISO,
  formatJalaliDate,
  formatJalaliShort,
  formatToman,
  getInvoiceSettlementStatus,
  toPersianDigits,
} from '../utils/format';
import { InvoicePreviewModal } from './InvoicePreviewModal';

interface DashboardViewProps {
  onNavigate: (tab: ViewTab) => void;
  onRestockProduct: (productId: string) => void;
  onQuickTransaction: (contactId: string, type: TransactionType, suggestedAmount?: number) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigate,
  onRestockProduct,
  onQuickTransaction,
}) => {
  const { state } = useStore();
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);

  const metrics = useMemo(() => {
    const salesInvoices = state.invoices.filter((i) => i.type === 'sale');
    const purchaseInvoices = state.invoices.filter((i) => i.type === 'purchase');

    const totalSales = salesInvoices.reduce((s, i) => s + i.totalAmount, 0);
    const totalPurchases = purchaseInvoices.reduce((s, i) => s + i.totalAmount, 0);

    let totalCOGS = 0;
    for (const inv of salesInvoices) {
      for (const item of inv.items) {
        totalCOGS += item.unitCost * item.quantity;
      }
    }
    const grossProfit = totalSales - totalCOGS;
    const treasury = computeTreasurySummary(state);

    return {
      salesCount: salesInvoices.length,
      purchaseCount: purchaseInvoices.length,
      totalSales,
      totalPurchases,
      grossProfit,
      treasury,
    };
  }, [state]);

  // 7-day sales vs purchases chart data
  const chartData = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, idx) => daysAgoISO(6 - idx));
    const map = new Map<string, { sales: number; purchases: number }>();
    for (const d of days) map.set(d, { sales: 0, purchases: 0 });

    for (const inv of state.invoices) {
      const entry = map.get(inv.date);
      if (!entry) continue;
      if (inv.type === 'sale') entry.sales += inv.totalAmount;
      else entry.purchases += inv.totalAmount;
    }

    const rows = days.map((date) => ({
      date,
      label: formatJalaliShort(date),
      sales: map.get(date)?.sales ?? 0,
      purchases: map.get(date)?.purchases ?? 0,
    }));

    const maxVal = Math.max(
      1_000_000,
      ...rows.map((r) => Math.max(r.sales, r.purchases))
    );

    return { rows, maxVal };
  }, [state.invoices]);

  const lowStockProducts = useMemo(() => {
    return state.products
      .filter((p) => p.stock <= p.minStock)
      .sort((a, b) => a.stock - b.stock);
  }, [state.products]);

  const outstandingAccounts = useMemo(() => {
    const list = state.contacts
      .map((contact) => ({
        contact,
        balance: computeContactBalance(contact, state.invoices, state.transactions),
      }))
      .filter((x) => x.balance !== 0)
      .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));

    const totalReceivable = list
      .filter((x) => x.balance > 0)
      .reduce((s, x) => s + x.balance, 0);
    const totalPayable = list
      .filter((x) => x.balance < 0)
      .reduce((s, x) => s + Math.abs(x.balance), 0);

    return { list: list.slice(0, 6), totalReceivable, totalPayable };
  }, [state.contacts, state.invoices, state.transactions]);

  const recentInvoices = useMemo(() => {
    return [...state.invoices]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 6);
  }, [state.invoices]);

  const activeDayData =
    chartData.rows.find((r) => r.date === hoveredDay) ??
    chartData.rows[chartData.rows.length - 1];

  return (
    <div className="space-y-6">
      {/* 4-Column Executive KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">جمع فروش کل</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(metrics.totalSales)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {toPersianDigits(metrics.salesCount)} فاکتور فروش ثبت‌شده
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">جمع خرید کالا</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(metrics.totalPurchases)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {toPersianDigits(metrics.purchaseCount)} فاکتور خرید از فروشندگان
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">سود ناخالص فروش</div>
          <div
            className={`mt-2 text-xl font-bold tabular-nums ${
              metrics.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatToman(metrics.grossProfit)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            بر اساس بهای تمام‌شده کالاهای فروخته‌شده
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">مانده نقد و بانک (خزانه)</div>
          <div className="mt-2 text-xl font-bold text-teal-800 tabular-nums">
            {formatToman(metrics.treasury.totalLiquid)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            صندوق {formatToman(metrics.treasury.cashBalance)} · بانک{' '}
            {formatToman(metrics.treasury.bankBalance)}
          </div>
        </div>
      </div>

      {/* Primary Row: 7-Day Sales vs Purchases Chart + Low Stock Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* 7-Day Trend Chart */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900">روند خرید و فروش ۷ روز اخیر</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {activeDayData.label}: فروش {formatToman(activeDayData.sales)} · خرید{' '}
                {formatToman(activeDayData.purchases)}
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-teal-700" />
                <span>فروش</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-300" />
                <span>خرید</span>
              </span>
            </div>
          </div>

          <div className="mt-6 h-56 flex items-end justify-between gap-2 sm:gap-4 px-1">
            {chartData.rows.map((day) => {
              const salesPct = Math.round((day.sales / chartData.maxVal) * 100);
              const purchasePct = Math.round((day.purchases / chartData.maxVal) * 100);
              const isSelected = activeDayData.date === day.date;

              return (
                <button
                  key={day.date}
                  type="button"
                  onMouseEnter={() => setHoveredDay(day.date)}
                  onFocus={() => setHoveredDay(day.date)}
                  className={`flex-1 h-full flex flex-col justify-end items-center gap-2 rounded-lg p-1.5 transition-colors ${
                    isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="w-full flex-1 flex items-end justify-center gap-1.5">
                    <div
                      className="w-4 sm:w-5 bg-teal-700 rounded-t-sm transition-all duration-200"
                      style={{
                        height: `${day.sales > 0 ? Math.max(8, salesPct) : 2}%`,
                        opacity: day.sales > 0 ? 1 : 0.2,
                      }}
                      title={`فروش: ${formatToman(day.sales)}`}
                    />
                    <div
                      className="w-4 sm:w-5 bg-slate-300 rounded-t-sm transition-all duration-200"
                      style={{
                        height: `${day.purchases > 0 ? Math.max(8, purchasePct) : 2}%`,
                        opacity: day.purchases > 0 ? 1 : 0.3,
                      }}
                      title={`خرید: ${formatToman(day.purchases)}`}
                    />
                  </div>
                  <span className="text-[11px] font-medium text-slate-600 tabular-nums whitespace-nowrap">
                    {day.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Inventory Control Alerts */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">هشدار کنترل موجودی انبار</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                کالاهای ناموجود یا کمتر از نقطه سفارش
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
            >
              <span>انبار</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          {lowStockProducts.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <p className="text-sm font-semibold text-emerald-700">موجودی همه کالاها مطلوب است</p>
              <p className="text-xs text-slate-500 mt-1">
                هیچ کالایی به نقطه سفارش یا اتمام موجودی نرسیده است.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 flex-1">
              {lowStockProducts.slice(0, 5).map((prod) => {
                const isOut = prod.stock === 0;
                return (
                  <div
                    key={prod.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {prod.name}
                      </div>
                      <div className="text-xs mt-0.5 tabular-nums flex items-center gap-1.5">
                        <span className={isOut ? 'text-red-700 font-semibold' : 'text-amber-700 font-semibold'}>
                          {isOut
                            ? 'ناموجود (۰)'
                            : `موجودی: ${toPersianDigits(prod.stock)} ${prod.unit}`}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-500">
                          حداقل مجاز: {toPersianDigits(prod.minStock)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRestockProduct(prod.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <ShoppingBag className="w-3.5 h-3.5 text-teal-700" />
                      <span>خرید</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Secondary Row: Outstanding Balances + Recent Invoices */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Receivables & Payables */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">حساب‌های باز (مطالبات و بدهی‌ها)</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                طلب: <span className="text-emerald-700 font-medium">{formatToman(outstandingAccounts.totalReceivable)}</span>
                {' · '}
                بدهی: <span className="text-red-700 font-medium">{formatToman(outstandingAccounts.totalPayable)}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('contacts')}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
            >
              <span>طرف‌حساب‌ها</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          {outstandingAccounts.list.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-500">
              تمامی حساب‌های خریداران و فروشندگان تسویه شده است.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 flex-1">
              {outstandingAccounts.list.map(({ contact, balance }) => {
                const isDebtor = balance > 0;
                return (
                  <div
                    key={contact.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {contact.name}
                      </div>
                      <div
                        className={`text-xs mt-0.5 font-medium ${
                          isDebtor ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {isDebtor ? 'بدهکار به ما (طلبکاریم)' : 'بستانکار (بدهکاریم)'}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm font-bold text-slate-900 tabular-nums">
                        {formatToman(Math.abs(balance))}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onQuickTransaction(
                            contact.id,
                            isDebtor ? 'receipt' : 'payment',
                            Math.abs(balance)
                          )
                        }
                        className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                        title={isDebtor ? 'ثبت دریافت وجه' : 'ثبت پرداخت وجه'}
                      >
                        <Banknote className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Invoices */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">آخرین فاکتورهای خرید و فروش</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                جهت مشاهده جزئیات یا چاپ، روی هر فاکتور کلیک کنید
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
            >
              <span>همه فاکتورها</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentInvoices.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-500">
              هنوز هیچ فاکتوری ثبت نشده است.
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2.5 px-4 whitespace-nowrap">شماره</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">نوع</th>
                    <th className="py-2.5 px-4">طرف‌حساب</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">تاریخ</th>
                    <th className="py-2.5 px-4 text-left whitespace-nowrap">مبلغ کل</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">وضعیت</th>
                    <th className="py-2.5 px-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {recentInvoices.map((inv) => {
                    const st = getInvoiceSettlementStatus(inv);
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {inv.invoiceNumber}
                        </td>
                        <td
                          className={`py-3 px-4 font-medium whitespace-nowrap ${
                            inv.type === 'sale' ? 'text-teal-700' : 'text-slate-600'
                          }`}
                        >
                          {inv.type === 'sale' ? 'فروش' : 'خرید'}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-800 max-w-[160px] truncate">
                          {inv.contactName}
                        </td>
                        <td className="py-3 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                          {formatJalaliDate(inv.date)}
                        </td>
                        <td className="py-3 px-4 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatToman(inv.totalAmount)}
                        </td>
                        <td
                          className={`py-3 px-4 font-medium whitespace-nowrap ${
                            st.tone === 'settled'
                              ? 'text-emerald-700'
                              : st.tone === 'partial'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {st.label}
                        </td>
                        <td className="py-3 px-3 text-left">
                          <button
                            type="button"
                            onClick={() => setPreviewInvoice(inv)}
                            className="p-1 text-slate-400 hover:text-teal-700 rounded transition-colors"
                            title="مشاهده فاکتور"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onSettleRemaining={onQuickTransaction}
      />
    </div>
  );
};
