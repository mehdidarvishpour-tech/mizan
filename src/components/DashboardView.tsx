import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Banknote,
  BarChart3,
  BookOpen,
  CloudUpload,
  Eye,
  FileCheck2,
  Package,
  ReceiptText,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  UserCheck,
  Users,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type {
  AppUser,
  Invoice,
  PermissionMap,
  TransactionType,
  ViewTab,
} from '../types/store';
import { canAccessTab } from '../utils/accessControl';
import {
  computeContactBalance,
  computeTreasurySummary,
  daysAgoISO,
  formatJalaliDate,
  formatJalaliShort,
  formatNumber,
  formatToman,
  getInvoiceSettlementStatus,
  toPersianDigits,
} from '../utils/format';
import { InvoicePreviewModal } from './InvoicePreviewModal';

interface DashboardViewProps {
  currentUser: AppUser;
  roleLabel: string;
  isAdmin: boolean;
  permissions: PermissionMap;
  onNavigate: (tab: ViewTab) => void;
  onRestockProduct: (productId: string) => void;
  onQuickTransaction: (contactId: string, type: TransactionType, suggestedAmount?: number) => void;
  onOpenBackup?: () => void;
}

interface QuickModuleDef {
  tab: ViewTab;
  label: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
}

const QUICK_MODULES: QuickModuleDef[] = [
  { tab: 'sales', label: 'فاکتور فروش', desc: 'صدور و مدیریت فروش', icon: ReceiptText },
  { tab: 'offline_pos', label: 'فروش آفلاین موبایل', desc: 'ثبت فروش بدون اینترنت', icon: Smartphone },
  { tab: 'purchases', label: 'فاکتور خرید', desc: 'ورود خرید تأمین‌کنندگان', icon: ShoppingCart },
  { tab: 'treasury', label: 'دریافت و پرداخت', desc: 'ثبت عملیات خزانه‌داری', icon: ArrowLeftRight },
  {
    tab: 'cashier_control',
    label: 'تحویل صندوق و صندوقدار',
    desc: 'کنترل نقدی، پوز و نسیه',
    icon: UserCheck,
  },
  { tab: 'checks', label: 'مدیریت چک‌ها', desc: 'چک‌های دریافتی و پرداختی', icon: FileCheck2 },
  { tab: 'journal_vouchers', label: 'اسناد حسابداری', desc: 'دفتر اسناد دوبل خودکار', icon: BookOpen },
  { tab: 'inventory', label: 'کالا و موجودی', desc: 'کنترل انبار و کاردکس', icon: Package },
  { tab: 'contacts', label: 'اشخاص', desc: 'مشتریان و فروشندگان', icon: Users },
  { tab: 'reports', label: 'گزارشات و گزارش‌ساز', desc: 'تحلیل و خروجی اکسل', icon: BarChart3 },
  { tab: 'settings', label: 'تنظیمات', desc: 'چاپگر و پیکربندی فروشگاه', icon: Settings },
  { tab: 'users', label: 'کاربران و دسترسی‌ها', desc: 'مدیریت نقش‌ها و مجوزها', icon: ShieldCheck },
];

export const DashboardView: React.FC<DashboardViewProps> = ({
  currentUser,
  roleLabel,
  isAdmin,
  permissions,
  onNavigate,
  onRestockProduct,
  onQuickTransaction,
  onOpenBackup,
}) => {
  const { state } = useStore();
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);

  const canSeeSales = permissions.sales_view || permissions.sales_create || permissions.reports_profit;
  const canSeePurchases =
    permissions.purchases_view || permissions.purchases_create || permissions.reports_profit;
  const canSeeProfit = permissions.reports_profit;
  const canSeeTreasury =
    permissions.treasury_view || permissions.treasury_receipt || permissions.treasury_payment;
  const canSeeInventory = permissions.inventory_view;
  const canSeeContacts = permissions.contacts_view || permissions.contacts_manage;

  const accessibleModules = useMemo(
    () => QUICK_MODULES.filter((m) => canAccessTab(m.tab, permissions)).slice(0, 8),
    [permissions]
  );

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
    const inventoryBuyValue = state.products.reduce(
      (s, p) => s + Math.max(0, p.stock) * p.purchasePrice,
      0
    );

    return {
      salesCount: salesInvoices.length,
      purchaseCount: purchaseInvoices.length,
      totalSales,
      totalPurchases,
      grossProfit,
      treasury,
      productCount: state.products.length,
      inventoryBuyValue,
    };
  }, [state]);

  const kpiCards = useMemo(() => {
    const cards: { label: string; value: string; sub: string; valueClass?: string }[] = [];
    if (canSeeSales) {
      cards.push({
        label: 'جمع فروش کل',
        value: formatToman(metrics.totalSales),
        sub: `${toPersianDigits(metrics.salesCount)} فاکتور فروش ثبت‌شده`,
      });
    }
    if (canSeePurchases) {
      cards.push({
        label: 'جمع خرید کالا',
        value: formatToman(metrics.totalPurchases),
        sub: `${toPersianDigits(metrics.purchaseCount)} فاکتور خرید از فروشندگان`,
      });
    }
    if (canSeeProfit) {
      cards.push({
        label: 'سود ناخالص فروش',
        value: formatToman(metrics.grossProfit),
        sub: 'بر اساس بهای تمام‌شده کالاهای فروخته‌شده',
        valueClass: metrics.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-700',
      });
    }
    if (canSeeTreasury && (canSeeProfit || cards.length < 4)) {
      cards.push({
        label: 'مانده نقد و بانک (خزانه)',
        value: formatToman(metrics.treasury.totalLiquid),
        sub: `صندوق ${formatToman(metrics.treasury.cashBalance)} · بانک ${formatToman(metrics.treasury.bankBalance)}`,
        valueClass: 'text-teal-800',
      });
    }
    if (canSeeInventory && cards.length < 4) {
      cards.push({
        label: 'تنوع کالاهای تعریف‌شده',
        value: `${formatNumber(metrics.productCount)} قلم`,
        sub: `کالاهای کمبود: ${toPersianDigits(state.products.filter((p) => p.stock <= p.minStock).length)}`,
      });
    }
    if (canSeeInventory && !canSeeSales && cards.length < 4) {
      cards.push({
        label: 'ارزش موجودی انبار',
        value: formatToman(metrics.inventoryBuyValue),
        sub: 'بر اساس قیمت خرید فعلی',
        valueClass: 'text-teal-800',
      });
    }
    if (canSeeContacts && cards.length < 4) {
      cards.push({
        label: 'تعداد اشخاص فعال',
        value: `${formatNumber(state.contacts.length)} نفر`,
        sub: 'مشتریان و تأمین‌کنندگان فروشگاه',
      });
    }
    return cards.slice(0, 4);
  }, [
    canSeeSales,
    canSeePurchases,
    canSeeProfit,
    canSeeTreasury,
    canSeeInventory,
    canSeeContacts,
    metrics,
    state.products,
    state.contacts.length,
  ]);

  const chartData = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, idx) => daysAgoISO(6 - idx));
    const map = new Map<string, { sales: number; purchases: number }>();
    for (const d of days) map.set(d, { sales: 0, purchases: 0 });

    for (const inv of state.invoices) {
      const entry = map.get(inv.date);
      if (!entry) continue;
      if (inv.type === 'sale' && canSeeSales) entry.sales += inv.totalAmount;
      if (inv.type === 'purchase' && canSeePurchases) entry.purchases += inv.totalAmount;
    }

    const rows = days.map((date) => ({
      date,
      label: formatJalaliShort(date),
      sales: map.get(date)?.sales ?? 0,
      purchases: map.get(date)?.purchases ?? 0,
    }));

    const maxVal = Math.max(1_000_000, ...rows.map((r) => Math.max(r.sales, r.purchases)));
    return { rows, maxVal };
  }, [state.invoices, canSeeSales, canSeePurchases]);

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
      .filter((inv) => (inv.type === 'sale' ? canSeeSales : canSeePurchases))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 6);
  }, [state.invoices, canSeeSales, canSeePurchases]);

  const activeDayData =
    chartData.rows.find((r) => r.date === hoveredDay) ??
    chartData.rows[chartData.rows.length - 1];

  const kpiGridCols =
    kpiCards.length === 1
      ? 'grid-cols-1'
      : kpiCards.length === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : kpiCards.length === 3
          ? 'grid-cols-1 sm:grid-cols-3'
          : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  return (
    <div className="space-y-6">
      {/* Role-aware Welcome & Accessible Quick Modules Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              خوش آمدید، {currentUser.fullName}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
              <span>نقش کاربری: {roleLabel}</span>
              <span aria-hidden="true">·</span>
              <span>
                {isAdmin
                  ? 'دسترسی کامل مدیریت سیستم فعال است'
                  : 'پیشخوان و منوها مطابق با مجوزهای شما نمایش داده شده‌اند'}
              </span>
            </div>
          </div>

          {onOpenBackup && (isAdmin || permissions.settings_manage) && (
            <button
              type="button"
              onClick={onOpenBackup}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <CloudUpload className="w-4 h-4" />
              <span>پشتیبان‌گیری (درایو / دراپ‌باکس / فلش)</span>
            </button>
          )}
        </div>

        {accessibleModules.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-3 border-t border-slate-100">
            {accessibleModules.map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.tab}
                  type="button"
                  onClick={() => onNavigate(mod.tab)}
                  className="text-right p-3 rounded-lg border border-slate-200/80 bg-slate-50/70 hover:bg-teal-50/60 hover:border-teal-300 transition-colors flex items-start gap-2.5"
                >
                  <Icon className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">{mod.label}</div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">{mod.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Permission-Filtered KPI Strip */}
      {kpiCards.length > 0 && (
        <div
          className={`bg-white border border-slate-200 rounded-xl grid ${kpiGridCols} divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200`}
        >
          {kpiCards.map((card) => (
            <div key={card.label} className="p-5">
              <div className="text-xs font-medium text-slate-500">{card.label}</div>
              <div
                className={`mt-2 text-xl font-bold tabular-nums ${card.valueClass ?? 'text-slate-900'}`}
              >
                {card.value}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">{card.sub}</div>
            </div>
          ))}
        </div>
      )}

      {/* Primary Row: Trend Chart + Low Stock Alerts */}
      {(canSeeSales || canSeePurchases || canSeeInventory) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {(canSeeSales || canSeePurchases) && (
            <div
              className={`${
                canSeeInventory ? 'lg:col-span-7' : 'lg:col-span-12'
              } bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {canSeeSales && canSeePurchases
                      ? 'روند خرید و فروش ۷ روز اخیر'
                      : canSeeSales
                        ? 'روند فروش ۷ روز اخیر'
                        : 'روند خرید ۷ روز اخیر'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {activeDayData.label}:{' '}
                    {canSeeSales && `فروش ${formatToman(activeDayData.sales)}`}
                    {canSeeSales && canSeePurchases && ' · '}
                    {canSeePurchases && `خرید ${formatToman(activeDayData.purchases)}`}
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
                  {canSeeSales && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-teal-700" />
                      <span>فروش</span>
                    </span>
                  )}
                  {canSeePurchases && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-slate-300" />
                      <span>خرید</span>
                    </span>
                  )}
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
                        {canSeeSales && (
                          <div
                            className="w-4 sm:w-5 bg-teal-700 rounded-t-sm transition-all duration-200"
                            style={{
                              height: `${day.sales > 0 ? Math.max(8, salesPct) : 2}%`,
                              opacity: day.sales > 0 ? 1 : 0.2,
                            }}
                            title={`فروش: ${formatToman(day.sales)}`}
                          />
                        )}
                        {canSeePurchases && (
                          <div
                            className="w-4 sm:w-5 bg-slate-300 rounded-t-sm transition-all duration-200"
                            style={{
                              height: `${day.purchases > 0 ? Math.max(8, purchasePct) : 2}%`,
                              opacity: day.purchases > 0 ? 1 : 0.3,
                            }}
                            title={`خرید: ${formatToman(day.purchases)}`}
                          />
                        )}
                      </div>
                      <span className="text-[11px] font-medium text-slate-600 tabular-nums whitespace-nowrap">
                        {day.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {canSeeInventory && (
            <div
              className={`${
                canSeeSales || canSeePurchases ? 'lg:col-span-5' : 'lg:col-span-12'
              } bg-white border border-slate-200 rounded-xl flex flex-col`}
            >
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
                            <span
                              className={
                                isOut
                                  ? 'text-red-700 font-semibold'
                                  : 'text-amber-700 font-semibold'
                              }
                            >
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
                        {canSeePurchases && (
                          <button
                            type="button"
                            onClick={() => onRestockProduct(prod.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <ShoppingBag className="w-3.5 h-3.5 text-teal-700" />
                            <span>خرید</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Secondary Row: Outstanding Balances + Recent Invoices */}
      {(canSeeContacts || canSeeSales || canSeePurchases) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {canSeeContacts && (
            <div
              className={`${
                canSeeSales || canSeePurchases ? 'lg:col-span-5' : 'lg:col-span-12'
              } bg-white border border-slate-200 rounded-xl flex flex-col`}
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    حساب‌های باز (مطالبات و بدهی‌ها)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    طلب:{' '}
                    <span className="text-emerald-700 font-medium">
                      {formatToman(outstandingAccounts.totalReceivable)}
                    </span>
                    {' · '}
                    بدهی:{' '}
                    <span className="text-red-700 font-medium">
                      {formatToman(outstandingAccounts.totalPayable)}
                    </span>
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
                    const allowQuickTx = isDebtor
                      ? permissions.treasury_receipt
                      : permissions.treasury_payment;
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
                          {allowQuickTx && (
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
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {(canSeeSales || canSeePurchases) && (
            <div
              className={`${
                canSeeContacts ? 'lg:col-span-7' : 'lg:col-span-12'
              } bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden`}
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {canSeeSales && canSeePurchases
                      ? 'آخرین فاکتورهای خرید و فروش'
                      : canSeeSales
                        ? 'آخرین فاکتورهای فروش'
                        : 'آخرین فاکتورهای خرید'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    جهت مشاهده جزئیات یا چاپ، روی هر فاکتور کلیک کنید
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(canSeeSales ? 'sales' : 'purchases')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
                >
                  <span>همه فاکتورها</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>

              {recentInvoices.length === 0 ? (
                <div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-500">
                  هنوز فاکتوری در این بخش ثبت نشده است.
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
          )}
        </div>
      )}

      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onSettleRemaining={onQuickTransaction}
      />
    </div>
  );
};
