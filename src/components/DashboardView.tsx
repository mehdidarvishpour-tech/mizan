import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  Banknote,
  BarChart3,
  Bell,
  BookOpen,
  CalendarClock,
  Check,
  Clock,
  CloudUpload,
  Columns2,
  Eye,
  EyeOff,
  FileCheck2,
  GripVertical,
  LayoutGrid,
  MessageSquare,
  Package,
  PencilLine,
  Plus,
  RotateCcw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Square,
  StickyNote,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type {
  AppUser,
  Invoice,
  PermissionMap,
  ReminderItem,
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
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import {
  getDashboardVisibleReminders,
  getReminderTimingInfo,
  REMINDER_PRIORITY_BADGE_CLASS,
  REMINDER_PRIORITY_LABELS,
} from '../utils/reminders';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import {
  ReminderEditorModal,
  ReminderFollowUpModal,
  ReminderSmsModal,
} from './ReminderModals';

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
  { tab: 'reminders', label: 'یادآوری و یادداشت‌ها', desc: 'پیگیری و پیامک یادآوری', icon: Bell },
  { tab: 'stocktaking', label: 'انبارگردانی و حواله‌ها', desc: 'شمارش، مغایرت و قیمت‌گذاری', icon: Package },
  { tab: 'journal_vouchers', label: 'اسناد حسابداری', desc: 'دفتر اسناد دوبل خودکار', icon: BookOpen },
  { tab: 'inventory', label: 'کالا و موجودی', desc: 'کنترل انبار و کاردکس', icon: Package },
  { tab: 'contacts', label: 'اشخاص', desc: 'مشتریان و فروشندگان', icon: Users },
  { tab: 'reports', label: 'گزارشات و گزارش‌ساز', desc: 'تحلیل و خروجی اکسل', icon: BarChart3 },
  { tab: 'settings', label: 'تنظیمات', desc: 'چاپگر و پیکربندی فروشگاه', icon: Settings },
  { tab: 'users', label: 'کاربران و دسترسی‌ها', desc: 'مدیریت نقش‌ها و مجوزها', icon: ShieldCheck },
];

type DashboardWidgetId =
  | 'welcome_shortcuts'
  | 'kpi_strip'
  | 'reminders_notes'
  | 'check_reminders'
  | 'management_charts'
  | 'sales_chart'
  | 'low_stock'
  | 'outstanding'
  | 'recent_invoices';

interface DashboardWidgetLayoutItem {
  id: DashboardWidgetId;
  visible: boolean;
  span: 'full' | 'half';
}

interface PersistedDashboardLayout {
  widgets: DashboardWidgetLayoutItem[];
  shortcutOrder: ViewTab[];
}

const WIDGET_LABELS: Record<DashboardWidgetId, string> = {
  welcome_shortcuts: 'خوش‌آمدگویی و دسترسی سریع ماژول‌ها',
  kpi_strip: 'آمار کلیدی فروشگاه',
  reminders_notes: 'یادآوری‌ها، یادداشت‌ها و پیگیری‌ها',
  check_reminders: 'یادآوری سررسید چک‌ها',
  management_charts: 'نمودارهای مدیریتی و تحلیلی',
  sales_chart: 'نمودار روند خرید و فروش ۷ روز اخیر',
  low_stock: 'هشدار کنترل موجودی انبار',
  outstanding: 'حساب‌های باز (مطالبات و بدهی‌ها)',
  recent_invoices: 'آخرین فاکتورهای خرید و فروش',
};

const DEFAULT_WIDGET_LAYOUT: DashboardWidgetLayoutItem[] = [
  { id: 'welcome_shortcuts', visible: true, span: 'full' },
  { id: 'kpi_strip', visible: true, span: 'full' },
  { id: 'reminders_notes', visible: true, span: 'half' },
  { id: 'check_reminders', visible: true, span: 'half' },
  { id: 'sales_chart', visible: true, span: 'full' },
  { id: 'management_charts', visible: true, span: 'full' },
  { id: 'low_stock', visible: true, span: 'half' },
  { id: 'outstanding', visible: true, span: 'half' },
  { id: 'recent_invoices', visible: true, span: 'full' },
];

function getLayoutStorageKey(userId: string): string {
  return `mizan_dashboard_layout_v1_${userId}`;
}

function loadDashboardLayout(userId: string): PersistedDashboardLayout {
  const defaultTabs = QUICK_MODULES.map((m) => m.tab);
  try {
    const raw = localStorage.getItem(getLayoutStorageKey(userId));
    if (!raw) {
      return { widgets: DEFAULT_WIDGET_LAYOUT, shortcutOrder: defaultTabs };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedDashboardLayout>;
    const validIds = new Set<DashboardWidgetId>(DEFAULT_WIDGET_LAYOUT.map((w) => w.id));
    const widgets: DashboardWidgetLayoutItem[] = [];
    const seen = new Set<DashboardWidgetId>();
    if (Array.isArray(parsed.widgets)) {
      for (const item of parsed.widgets) {
        if (item && validIds.has(item.id) && !seen.has(item.id)) {
          seen.add(item.id);
          widgets.push({
            id: item.id,
            visible: item.visible !== false,
            span: item.span === 'full' || item.span === 'half' ? item.span : 'full',
          });
        }
      }
    }
    for (const def of DEFAULT_WIDGET_LAYOUT) {
      if (!seen.has(def.id)) widgets.push(def);
    }

    const shortcutOrder: ViewTab[] = [];
    const seenTab = new Set<ViewTab>();
    if (Array.isArray(parsed.shortcutOrder)) {
      for (const t of parsed.shortcutOrder) {
        if (defaultTabs.includes(t) && !seenTab.has(t)) {
          seenTab.add(t);
          shortcutOrder.push(t);
        }
      }
    }
    for (const t of defaultTabs) {
      if (!seenTab.has(t)) shortcutOrder.push(t);
    }
    return { widgets, shortcutOrder };
  } catch {
    return { widgets: DEFAULT_WIDGET_LAYOUT, shortcutOrder: defaultTabs };
  }
}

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
  const { state, notify, updateReminder } = useStore();
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [chartRange, setChartRange] = useState<7 | 30>(7);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [layout, setLayout] = useState<PersistedDashboardLayout>(() =>
    loadDashboardLayout(currentUser.id)
  );
  const [draggingWidgetId, setDraggingWidgetId] = useState<DashboardWidgetId | null>(null);
  const [dragOverWidgetId, setDragOverWidgetId] = useState<DashboardWidgetId | null>(null);
  const [draggingShortcutTab, setDraggingShortcutTab] = useState<ViewTab | null>(null);
  const [dragOverShortcutTab, setDragOverShortcutTab] = useState<ViewTab | null>(null);
  const [reminderNowMs, setReminderNowMs] = useState<number>(() => Date.now());
  const [reminderEditorOpen, setReminderEditorOpen] = useState(false);
  const [editingReminder, setEditingReminder] = useState<ReminderItem | null>(null);
  const [followUpReminder, setFollowUpReminder] = useState<ReminderItem | null>(null);
  const [smsReminder, setSmsReminder] = useState<ReminderItem | null>(null);

  useEffect(() => {
    setLayout(loadDashboardLayout(currentUser.id));
  }, [currentUser.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setReminderNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const dashboardReminders = useMemo(
    () =>
      getDashboardVisibleReminders(
        state.reminders ?? [],
        state.settings.reminderDashboardSettings,
        reminderNowMs
      ),
    [state.reminders, state.settings.reminderDashboardSettings, reminderNowMs]
  );

  const persistLayout = (next: PersistedDashboardLayout) => {
    setLayout(next);
    try {
      localStorage.setItem(getLayoutStorageKey(currentUser.id), JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const canSeeSales = permissions.sales_view || permissions.sales_create || permissions.reports_profit;
  const canSeePurchases =
    permissions.purchases_view || permissions.purchases_create || permissions.reports_profit;
  const canSeeProfit = permissions.reports_profit;
  const canSeeTreasury =
    permissions.treasury_view || permissions.treasury_receipt || permissions.treasury_payment;
  const canSeeInventory = permissions.inventory_view;
  const canSeeContacts = permissions.contacts_view || permissions.contacts_manage;
  const canSeeChecks = permissions.checks_view || permissions.checks_manage;

  const accessibleModules = useMemo(() => {
    const allowedMap = new Map(
      QUICK_MODULES.filter((m) => canAccessTab(m.tab, permissions)).map((m) => [m.tab, m])
    );
    const ordered: QuickModuleDef[] = [];
    for (const tab of layout.shortcutOrder) {
      const mod = allowedMap.get(tab);
      if (mod) ordered.push(mod);
    }
    return ordered.slice(0, 8);
  }, [permissions, layout.shortcutOrder]);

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
        sub: `${formatNumber(metrics.salesCount)} فاکتور فروش ثبت‌شده`,
      });
    }
    if (canSeePurchases) {
      cards.push({
        label: 'جمع خرید کالا',
        value: formatToman(metrics.totalPurchases),
        sub: `${formatNumber(metrics.purchaseCount)} فاکتور خرید از فروشندگان`,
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
        sub: `کالاهای کمبود: ${formatNumber(state.products.filter((p) => p.stock <= p.minStock).length)}`,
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

  const checkReminderData = useMemo(() => {
    const today = todayISODate();
    const todayMs = new Date(`${today}T00:00:00`).getTime();
    const activeChecks = (state.checks ?? []).filter(
      (c) => c.status !== 'cleared' && c.status !== 'cancelled'
    );

    const diffDays = (iso: string) => {
      const ms = new Date(`${iso}T00:00:00`).getTime();
      if (Number.isNaN(ms)) return 9999;
      return Math.round((ms - todayMs) / 86_400_000);
    };

    const overdue = activeChecks.filter((c) => diffDays(c.dueDate) < 0);
    const dueToday = activeChecks.filter((c) => diffDays(c.dueDate) === 0);
    const dueWeek = activeChecks.filter((c) => {
      const d = diffDays(c.dueDate);
      return d > 0 && d <= 7;
    });
    const dueMonth = activeChecks.filter((c) => {
      const d = diffDays(c.dueDate);
      return d > 7 && d <= 30;
    });

    const urgentList = [...overdue, ...dueToday, ...dueWeek, ...dueMonth]
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 5)
      .map((c) => ({ check: c, daysLeft: diffDays(c.dueDate) }));

    return {
      overdueCount: overdue.length,
      overdueSum: overdue.reduce((s, c) => s + c.amount, 0),
      dueTodayCount: dueToday.length,
      dueTodaySum: dueToday.reduce((s, c) => s + c.amount, 0),
      dueWeekCount: dueWeek.length,
      dueWeekSum: dueWeek.reduce((s, c) => s + c.amount, 0),
      dueMonthCount: dueMonth.length,
      dueMonthSum: dueMonth.reduce((s, c) => s + c.amount, 0),
      totalActive: activeChecks.length,
      urgentList,
    };
  }, [state.checks]);

  const managementChartsData = useMemo(() => {
    const days = Array.from({ length: chartRange }, (_, idx) => daysAgoISO(chartRange - 1 - idx));
    const dayMap = new Map<string, { revenue: number; cost: number; profit: number }>();
    for (const d of days) dayMap.set(d, { revenue: 0, cost: 0, profit: 0 });

    const paymentMap = new Map<string, number>();
    const categoryMap = new Map<string, number>();
    const prodCategory = new Map<string, string>();
    for (const p of state.products) {
      prodCategory.set(p.id, p.category || 'سایر کالاها');
    }

    const salesInvoices = state.invoices.filter((i) => i.type === 'sale');
    for (const inv of salesInvoices) {
      const bucket = dayMap.get(inv.date);
      const invCost = inv.items.reduce((s, it) => s + it.unitCost * it.quantity, 0);
      if (bucket) {
        bucket.revenue += inv.totalAmount;
        bucket.cost += invCost;
        bucket.profit += inv.totalAmount - invCost;
      }

      const methodKey = inv.paidAmount === 0 ? 'credit' : inv.paymentMethod || 'cash';
      paymentMap.set(methodKey, (paymentMap.get(methodKey) ?? 0) + inv.totalAmount);

      for (const it of inv.items) {
        const cat = prodCategory.get(it.productId) ?? 'سایر کالاها';
        const lineRev = Math.max(0, it.quantity * it.unitPrice - (it.lineDiscount || 0));
        categoryMap.set(cat, (categoryMap.get(cat) ?? 0) + lineRev);
      }
    }

    const trendRows = days.map((date) => {
      const v = dayMap.get(date) ?? { revenue: 0, cost: 0, profit: 0 };
      return { date, label: formatJalaliShort(date), ...v };
    });

    const maxTrend = Math.max(
      1,
      ...trendRows.map((r) => Math.max(r.revenue, r.cost, Math.abs(r.profit)))
    );

    const paymentTotal = Math.max(
      1,
      Array.from(paymentMap.values()).reduce((s, v) => s + v, 0)
    );
    const paymentShares = Array.from(paymentMap.entries())
      .map(([method, amount]) => ({
        method,
        label: method === 'credit' ? 'نسیه / حساب باز' : getPaymentMethodLabel(method as never),
        amount,
        pct: Math.round((amount / paymentTotal) * 100),
      }))
      .sort((a, b) => b.amount - a.amount);

    const catTotal = Math.max(
      1,
      Array.from(categoryMap.values()).reduce((s, v) => s + v, 0)
    );
    const topCategories = Array.from(categoryMap.entries())
      .map(([name, amount]) => ({
        name,
        amount,
        pct: Math.round((amount / catTotal) * 100),
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5);

    const totalRevenuePeriod = trendRows.reduce((s, r) => s + r.revenue, 0);
    const totalProfitPeriod = trendRows.reduce((s, r) => s + r.profit, 0);
    const marginPct =
      totalRevenuePeriod > 0 ? Math.round((totalProfitPeriod / totalRevenuePeriod) * 100) : 0;

    return {
      trendRows,
      maxTrend,
      paymentShares,
      topCategories,
      totalRevenuePeriod,
      totalProfitPeriod,
      marginPct,
    };
  }, [state.invoices, state.products, chartRange]);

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

  const isWidgetPermitted = (id: DashboardWidgetId): boolean => {
    switch (id) {
      case 'welcome_shortcuts':
        return true;
      case 'kpi_strip':
        return kpiCards.length > 0;
      case 'reminders_notes':
        return dashboardReminders.settings.enabled;
      case 'check_reminders':
        return canSeeChecks || canSeeTreasury;
      case 'management_charts':
        return canSeeSales || canSeeProfit;
      case 'sales_chart':
        return canSeeSales || canSeePurchases;
      case 'low_stock':
        return canSeeInventory;
      case 'outstanding':
        return canSeeContacts;
      case 'recent_invoices':
        return canSeeSales || canSeePurchases;
    }
  };

  // Layout mutation helpers
  const moveWidget = (id: DashboardWidgetId, direction: -1 | 1) => {
    const arr = [...layout.widgets];
    const idx = arr.findIndex((w) => w.id === id);
    if (idx < 0) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= arr.length) return;
    const [removed] = arr.splice(idx, 1);
    arr.splice(targetIdx, 0, removed);
    persistLayout({ ...layout, widgets: arr });
  };

  const reorderWidgetTo = (fromId: DashboardWidgetId, toId: DashboardWidgetId) => {
    if (fromId === toId) return;
    const arr = [...layout.widgets];
    const fromIdx = arr.findIndex((w) => w.id === fromId);
    const toIdx = arr.findIndex((w) => w.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [removed] = arr.splice(fromIdx, 1);
    arr.splice(toIdx, 0, removed);
    persistLayout({ ...layout, widgets: arr });
  };

  const toggleWidgetVisibility = (id: DashboardWidgetId) => {
    const next = layout.widgets.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w));
    persistLayout({ ...layout, widgets: next });
  };

  const toggleWidgetSpan = (id: DashboardWidgetId) => {
    const next = layout.widgets.map((w) =>
      w.id === id ? { ...w, span: w.span === 'full' ? ('half' as const) : ('full' as const) } : w
    );
    persistLayout({ ...layout, widgets: next });
  };

  const reorderShortcutTo = (fromTab: ViewTab, toTab: ViewTab) => {
    if (fromTab === toTab) return;
    const arr = [...layout.shortcutOrder];
    const fromIdx = arr.indexOf(fromTab);
    const toIdx = arr.indexOf(toTab);
    if (fromIdx < 0 || toIdx < 0) return;
    const [removed] = arr.splice(fromIdx, 1);
    arr.splice(toIdx, 0, removed);
    persistLayout({ ...layout, shortcutOrder: arr });
  };

  const handleResetLayout = () => {
    persistLayout({
      widgets: DEFAULT_WIDGET_LAYOUT,
      shortcutOrder: QUICK_MODULES.map((m) => m.tab),
    });
    notify('چیدمان پیشخوان به حالت پیش‌فرض بازنشانی شد.', 'info');
  };

  const hiddenWidgets = layout.widgets.filter((w) => !w.visible && isWidgetPermitted(w.id));
  const visibleWidgets = layout.widgets.filter((w) => w.visible && isWidgetPermitted(w.id));

  const renderWidgetBody = (id: DashboardWidgetId) => {
    switch (id) {
      case 'welcome_shortcuts':
        return (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-full">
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
              <div className="space-y-2 pt-3 border-t border-slate-100">
                {editMode && (
                  <div className="text-[11px] text-teal-800 font-medium">
                    برای تغییر ترتیب دکمه‌های میان‌بر، آن‌ها را با ماوس بکشید و رها کنید.
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {accessibleModules.map((mod) => {
                    const Icon = mod.icon;
                    const isOver = dragOverShortcutTab === mod.tab && draggingShortcutTab !== mod.tab;
                    return (
                      <button
                        key={mod.tab}
                        type="button"
                        draggable={editMode}
                        onDragStart={(e) => {
                          if (!editMode) return;
                          e.stopPropagation();
                          setDraggingShortcutTab(mod.tab);
                        }}
                        onDragOver={(e) => {
                          if (!editMode || !draggingShortcutTab) return;
                          e.preventDefault();
                          e.stopPropagation();
                          setDragOverShortcutTab(mod.tab);
                        }}
                        onDrop={(e) => {
                          if (!editMode || !draggingShortcutTab) return;
                          e.preventDefault();
                          e.stopPropagation();
                          reorderShortcutTo(draggingShortcutTab, mod.tab);
                          setDraggingShortcutTab(null);
                          setDragOverShortcutTab(null);
                        }}
                        onDragEnd={() => {
                          setDraggingShortcutTab(null);
                          setDragOverShortcutTab(null);
                        }}
                        onClick={() => {
                          if (!editMode) onNavigate(mod.tab);
                        }}
                        className={`text-right p-3 rounded-lg border transition-all flex items-start gap-2.5 ${
                          editMode ? 'cursor-grab active:cursor-grabbing' : ''
                        } ${
                          isOver
                            ? 'border-teal-600 bg-teal-50 ring-2 ring-teal-500/30'
                            : 'border-slate-200/80 bg-slate-50/70 hover:bg-teal-50/60 hover:border-teal-300'
                        }`}
                      >
                        {editMode ? (
                          <GripVertical className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                        ) : (
                          <Icon className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">{mod.label}</div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">{mod.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );

      case 'kpi_strip':
        return (
          <div
            className={`bg-white border border-slate-200 rounded-xl grid ${kpiGridCols} divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 h-full`}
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
        );

      case 'reminders_notes':
        return (
          <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-full">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="w-4 h-4 text-teal-700 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 truncate">
                    یادآوری‌ها، یادداشت‌ها و پیگیری‌ها
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {formatNumber(dashboardReminders.overdueCount)} عقب‌افتاده ·{' '}
                    {formatNumber(dashboardReminders.todayOrSoonCount)} امروز/نزدیک ·{' '}
                    {formatNumber(dashboardReminders.notesCount)} یادداشت فعال
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setEditingReminder(null);
                    setReminderEditorOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>جدید</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('reminders')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
                >
                  <span>همه</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {dashboardReminders.visible.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
                <Bell className="w-6 h-6 text-slate-300" />
                <p className="text-xs font-semibold text-slate-700">
                  یادآوری یا یادداشت فعالی در بازه انتخابی پیشخوان نیست
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setEditingReminder(null);
                    setReminderEditorOpen(true);
                  }}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  ایجاد اولین یادآوری یا یادداشت
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 flex-1 overflow-y-auto max-h-[340px]">
                {dashboardReminders.visible.map((item) => {
                  const timing = getReminderTimingInfo(
                    item,
                    reminderNowMs,
                    dashboardReminders.settings.autoHighlightMinutesBefore
                  );
                  return (
                    <div
                      key={item.id}
                      className={`p-3.5 space-y-2 transition-colors ${
                        timing.kind === 'overdue'
                          ? 'bg-rose-50/40'
                          : timing.kind === 'soon'
                            ? 'bg-amber-50/40'
                            : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5">
                            {item.kind === 'note' ? (
                              <StickyNote className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                            ) : (
                              <Clock
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  timing.kind === 'overdue' ? 'text-rose-700' : 'text-teal-700'
                                }`}
                              />
                            )}
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {item.title}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className={`px-1.5 py-0.5 rounded border font-semibold ${timing.badgeClass}`}>
                              {timing.label}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded border font-semibold ${REMINDER_PRIORITY_BADGE_CLASS[item.priority]}`}
                            >
                              {REMINDER_PRIORITY_LABELS[item.priority]}
                            </span>
                            {item.contactName && (
                              <span className="text-slate-500 truncate max-w-[140px]">
                                {item.contactName}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-left text-[10px] text-slate-500 tabular-nums shrink-0">
                          <div>{formatJalaliDate(item.date)}</div>
                          <div dir="ltr" className="font-bold text-slate-700">
                            {toPersianDigits(item.time)}
                          </div>
                        </div>
                      </div>

                      {item.content && (
                        <p className="text-[11px] text-slate-600 line-clamp-2">{item.content}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateReminder(item.id, { status: 'done' })}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
                        >
                          <Check className="w-3 h-3" />
                          <span>انجام</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setFollowUpReminder(item)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100"
                        >
                          <span>پیگیری</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSmsReminder(item)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-sky-50 text-sky-800 border border-sky-200 hover:bg-sky-100"
                        >
                          <MessageSquare className="w-3 h-3" />
                          <span>پیامک</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingReminder(item);
                            setReminderEditorOpen(true);
                          }}
                          className="mr-auto p-1 text-slate-400 hover:text-slate-800 rounded"
                          title="ویرایش"
                        >
                          <PencilLine className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );

      case 'check_reminders':
        return (
          <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-full">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CalendarClock className="w-4 h-4 text-teal-700 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 truncate">یادآوری سررسید چک‌ها</h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {formatNumber(checkReminderData.totalActive)} چک فعال در جریان
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('checks')}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
              >
                <span>مدیریت چک‌ها</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-x-reverse divide-y sm:divide-y-0 divide-slate-100 border-b border-slate-200 text-xs">
              <div className="p-3">
                <div className="text-rose-700 font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>سررسیدگذشته</span>
                </div>
                <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {formatNumber(checkReminderData.overdueCount)}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums truncate">
                  {formatToman(checkReminderData.overdueSum)}
                </div>
              </div>
              <div className="p-3">
                <div className="text-amber-700 font-semibold">سررسید امروز</div>
                <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {formatNumber(checkReminderData.dueTodayCount)}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums truncate">
                  {formatToman(checkReminderData.dueTodaySum)}
                </div>
              </div>
              <div className="p-3">
                <div className="text-teal-800 font-semibold">تا ۷ روز آینده</div>
                <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {formatNumber(checkReminderData.dueWeekCount)}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums truncate">
                  {formatToman(checkReminderData.dueWeekSum)}
                </div>
              </div>
              <div className="p-3">
                <div className="text-slate-600 font-semibold">تا ۳۰ روز آینده</div>
                <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {formatNumber(checkReminderData.dueMonthCount)}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums truncate">
                  {formatToman(checkReminderData.dueMonthSum)}
                </div>
              </div>
            </div>

            {checkReminderData.urgentList.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
                <p className="text-xs font-semibold text-emerald-700">چک نزدیک به سررسید یا معوق وجود ندارد</p>
                <p className="text-[11px] text-slate-500 mt-1">
                  یادآور چک‌های دریافتی و پرداختی به‌صورت خودکار این بخش را به‌روز نگه می‌دارد.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 flex-1">
                {checkReminderData.urgentList.map(({ check, daysLeft }) => {
                  const statusText =
                    daysLeft < 0
                      ? `${formatNumber(Math.abs(daysLeft))} روز گذشته`
                      : daysLeft === 0
                        ? 'امروز'
                        : `${formatNumber(daysLeft)} روز مانده`;
                  const statusTone =
                    daysLeft < 0
                      ? 'text-rose-700'
                      : daysLeft === 0
                        ? 'text-amber-700'
                        : daysLeft <= 7
                          ? 'text-teal-700'
                          : 'text-slate-500';
                  return (
                    <button
                      key={check.id}
                      type="button"
                      onClick={() => onNavigate('checks')}
                      className="w-full text-right px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/80 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {check.type === 'received' ? 'دریافتی' : 'پرداختی'} · {check.contactName}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums truncate">
                          {check.bankName} · سررسید {formatJalaliDate(check.dueDate)}
                        </div>
                      </div>
                      <div className="text-left shrink-0 tabular-nums">
                        <div className="text-xs font-bold text-slate-900">
                          {formatToman(check.amount)}
                        </div>
                        <div className={`text-[11px] font-semibold ${statusTone}`}>{statusText}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );

      case 'management_charts': {
        const {
          trendRows,
          maxTrend,
          paymentShares,
          topCategories,
          totalRevenuePeriod,
          totalProfitPeriod,
          marginPct,
        } = managementChartsData;
        const svgW = 560;
        const svgH = 160;
        const padX = 16;
        const padY = 14;
        const plotW = svgW - padX * 2;
        const plotH = svgH - padY * 2;
        const pointX = (idx: number) =>
          trendRows.length <= 1 ? padX + plotW / 2 : padX + (idx / (trendRows.length - 1)) * plotW;
        const pointY = (val: number) => padY + plotH - (Math.max(0, val) / maxTrend) * plotH;
        const makePolyline = (selector: (r: (typeof trendRows)[number]) => number) =>
          trendRows.map((r, i) => `${pointX(i).toFixed(1)},${pointY(selector(r)).toFixed(1)}`).join(' ');

        const barColors = ['bg-teal-700', 'bg-slate-700', 'bg-emerald-600', 'bg-amber-600', 'bg-slate-400'];

        return (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 h-full">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-teal-700 shrink-0" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">نمودارهای مدیریتی و تحلیلی</h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    درآمد دوره: <strong className="text-slate-800">{formatToman(totalRevenuePeriod)}</strong>
                    {canSeeProfit && (
                      <>
                        {' · '}سود ناخالص:{' '}
                        <strong className={totalProfitPeriod >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                          {formatToman(totalProfitPeriod)}
                        </strong>
                        {' · '}حاشیه سود: <strong className="text-teal-800">{formatNumber(marginPct)}٪</strong>
                      </>
                    )}
                  </p>
                </div>
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
                {([7, 30] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setChartRange(r)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors tabular-nums ${
                      chartRange === r
                        ? 'bg-white text-teal-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {formatNumber(r)} روز اخیر
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Revenue vs Cost vs Profit SVG Trend */}
              <div className="lg:col-span-6 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-800">روند درآمد، بهای تمام‌شده و سود</span>
                  <div className="flex items-center gap-3 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-0.5 bg-teal-700 inline-block" /> درآمد
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-0.5 bg-slate-400 inline-block" /> بها
                    </span>
                    {canSeeProfit && (
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-0.5 bg-emerald-600 inline-block" /> سود
                      </span>
                    )}
                  </div>
                </div>
                <div className="bg-slate-50/70 border border-slate-100 rounded-lg p-3">
                  <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-40 overflow-visible" aria-label="نمودار روند درآمد و سود">
                    {[0.25, 0.5, 0.75, 1].map((g) => {
                      const y = padY + plotH * (1 - g);
                      return (
                        <line
                          key={g}
                          x1={padX}
                          x2={svgW - padX}
                          y1={y}
                          y2={y}
                          stroke="#e2e8f0"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                      );
                    })}
                    <polyline
                      fill="none"
                      stroke="#94a3b8"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={makePolyline((r) => r.cost)}
                    />
                    <polyline
                      fill="none"
                      stroke="#0f766e"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={makePolyline((r) => r.revenue)}
                    />
                    {canSeeProfit && (
                      <polyline
                        fill="none"
                        stroke="#059669"
                        strokeWidth="2"
                        strokeDasharray="5 3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={makePolyline((r) => Math.max(0, r.profit))}
                      />
                    )}
                  </svg>
                  <div className="flex items-center justify-between text-[10px] text-slate-400 tabular-nums mt-1 px-2">
                    <span>{trendRows[0]?.label}</span>
                    <span>{trendRows[Math.floor(trendRows.length / 2)]?.label}</span>
                    <span>{trendRows[trendRows.length - 1]?.label}</span>
                  </div>
                </div>
              </div>

              {/* Payment Method Share */}
              <div className="lg:col-span-3 space-y-2.5">
                <div className="text-xs font-bold text-slate-800">ترکیب روش‌های تسویه فروش</div>
                {paymentShares.length === 0 ? (
                  <div className="text-xs text-slate-400 py-8 text-center bg-slate-50/70 rounded-lg border border-slate-100">
                    هنوز فروشی ثبت نشده است.
                  </div>
                ) : (
                  <div className="space-y-3 bg-slate-50/70 border border-slate-100 rounded-lg p-3.5">
                    {paymentShares.slice(0, 5).map((item, i) => (
                      <div key={item.method} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] gap-2">
                          <span className="font-medium text-slate-700 truncate">{item.label}</span>
                          <span className="font-bold text-slate-900 tabular-nums shrink-0">
                            {formatNumber(item.pct)}٪
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barColors[i % barColors.length]}`}
                            style={{ width: `${Math.max(4, item.pct)}%` }}
                          />
                        </div>
                        <div className="text-[10px] text-slate-500 tabular-nums">
                          {formatToman(item.amount)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Top Categories */}
              <div className="lg:col-span-3 space-y-2.5">
                <div className="text-xs font-bold text-slate-800">۵ گروه کالای پرفروش</div>
                {topCategories.length === 0 ? (
                  <div className="text-xs text-slate-400 py-8 text-center bg-slate-50/70 rounded-lg border border-slate-100">
                    داده‌ای برای نمایش نیست.
                  </div>
                ) : (
                  <div className="space-y-3 bg-slate-50/70 border border-slate-100 rounded-lg p-3.5">
                    {topCategories.map((cat, i) => (
                      <div key={cat.name} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] gap-2">
                          <span className="font-medium text-slate-700 truncate">{cat.name}</span>
                          <span className="font-bold text-slate-900 tabular-nums shrink-0">
                            {formatNumber(cat.pct)}٪
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barColors[(i + 2) % barColors.length]}`}
                            style={{ width: `${Math.max(4, cat.pct)}%` }}
                          />
                        </div>
                        <div className="text-[10px] text-slate-500 tabular-nums">
                          {formatToman(cat.amount)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      }

      case 'sales_chart':
        return (
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between h-full">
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
        );

      case 'low_stock':
        return (
          <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-full">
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
                              : `موجودی: ${formatNumber(prod.stock)} ${prod.unit}`}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-500">
                            حداقل مجاز: {formatNumber(prod.minStock)}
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
        );

      case 'outstanding':
        return (
          <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-full">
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
        );

      case 'recent_invoices':
        return (
          <div className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden h-full">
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
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* Custom Layout Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-500">
          {editMode
            ? 'حالت چیدمان دستی فعال است: بخش‌ها را با ماوس بکشید، اندازه عرض را تغییر دهید یا نمایش/مخفی‌سازی را انتخاب کنید.'
            : 'برای مرتب‌سازی و چیدمان دلخواه صفحه اول از دکمه روبه‌رو استفاده کنید.'}
        </div>
        <div className="flex items-center gap-2">
          {editMode && (
            <button
              type="button"
              onClick={handleResetLayout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>بازنشانی پیش‌فرض</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg border transition-colors ${
              editMode
                ? 'bg-teal-700 text-white border-teal-700 hover:bg-teal-800'
                : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
            }`}
          >
            {editMode ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>ذخیره و پایان چیدمان</span>
              </>
            ) : (
              <>
                <LayoutGrid className="w-3.5 h-3.5 text-teal-700" />
                <span>مرتب‌سازی و چیدمان دستی</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Hidden Widgets Recovery Strip (only in Edit Mode) */}
      {editMode && hiddenWidgets.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-amber-900 ml-1">بخش‌های مخفی‌شده:</span>
          {hiddenWidgets.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => toggleWidgetVisibility(w.id)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-amber-300 hover:bg-amber-50 text-slate-800 rounded-lg font-medium transition-colors"
            >
              <Eye className="w-3.5 h-3.5 text-teal-700" />
              <span>نمایش «{WIDGET_LABELS[w.id]}»</span>
            </button>
          ))}
        </div>
      )}

      {/* Draggable & Resizable Responsive Widget Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {visibleWidgets.map((widget, idx) => {
          const isOver = dragOverWidgetId === widget.id && draggingWidgetId !== widget.id;
          const colSpanClass = widget.span === 'full' ? 'lg:col-span-12' : 'lg:col-span-6';
          return (
            <div
              key={widget.id}
              draggable={editMode}
              onDragStart={() => {
                if (!editMode) return;
                setDraggingWidgetId(widget.id);
              }}
              onDragOver={(e) => {
                if (!editMode || !draggingWidgetId) return;
                e.preventDefault();
                setDragOverWidgetId(widget.id);
              }}
              onDrop={(e) => {
                if (!editMode || !draggingWidgetId) return;
                e.preventDefault();
                reorderWidgetTo(draggingWidgetId, widget.id);
                setDraggingWidgetId(null);
                setDragOverWidgetId(null);
              }}
              onDragEnd={() => {
                setDraggingWidgetId(null);
                setDragOverWidgetId(null);
              }}
              className={`${colSpanClass} flex flex-col gap-1.5 rounded-xl transition-all ${
                isOver ? 'ring-2 ring-teal-500 ring-offset-2' : ''
              } ${draggingWidgetId === widget.id ? 'opacity-60' : ''}`}
            >
              {editMode && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-800 text-white rounded-lg text-[11px] cursor-grab active:cursor-grabbing">
                  <div className="flex items-center gap-2 min-w-0">
                    <GripVertical className="w-4 h-4 text-teal-300 shrink-0" />
                    <span className="font-bold truncate">{WIDGET_LABELS[widget.id]}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => moveWidget(widget.id, -1)}
                      disabled={idx === 0}
                      className="p-1 hover:bg-slate-700 rounded disabled:opacity-30"
                      title="انتقال به بالا"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveWidget(widget.id, 1)}
                      disabled={idx === visibleWidgets.length - 1}
                      className="p-1 hover:bg-slate-700 rounded disabled:opacity-30"
                      title="انتقال به پایین"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleWidgetSpan(widget.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 hover:bg-slate-700 rounded"
                      title="تغییر عرض کارت"
                    >
                      {widget.span === 'full' ? (
                        <>
                          <Columns2 className="w-3.5 h-3.5" />
                          <span>نیم‌عرض</span>
                        </>
                      ) : (
                        <>
                          <Square className="w-3.5 h-3.5" />
                          <span>تمام‌عرض</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleWidgetVisibility(widget.id)}
                      className="p-1 hover:bg-rose-700 rounded text-rose-200 hover:text-white"
                      title="مخفی کردن بخش"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
              <div className="flex-1 min-w-0">{renderWidgetBody(widget.id)}</div>
            </div>
          );
        })}
      </div>

      {visibleWidgets.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-700">همه بخش‌های پیشخوان مخفی شده‌اند.</p>
          <button
            type="button"
            onClick={handleResetLayout}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>بازنشانی چیدمان پیش‌فرض</span>
          </button>
        </div>
      )}

      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onSettleRemaining={onQuickTransaction}
      />

      <ReminderEditorModal
        open={reminderEditorOpen}
        onClose={() => setReminderEditorOpen(false)}
        editing={editingReminder}
        operatorName={currentUser.fullName}
      />
      <ReminderFollowUpModal
        item={followUpReminder}
        onClose={() => setFollowUpReminder(null)}
        operatorName={currentUser.fullName}
        onOpenSms={(item) => setSmsReminder(item)}
      />
      <ReminderSmsModal item={smsReminder} onClose={() => setSmsReminder(null)} />
    </div>
  );
};
