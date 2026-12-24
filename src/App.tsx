import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  BrainCircuit,
  Briefcase,
  ChevronDown,
  Cloud,
  CloudOff,
  CloudUpload,
  Database,
  FileCheck2,
  FolderTree,
  Gauge,
  Landmark,
  Layers,
  Loader2,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Package,
  PackageCheck,
  Plus,
  ReceiptText,
  RotateCcw,
  Scale,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Sparkles,
  UserCheck,
  Users,
  Warehouse as WarehouseIcon,
  WifiOff,
  X,
} from 'lucide-react';
import { StoreProvider, useStore } from './context/StoreContext';
import type { Invoice, ReportCategory, TransactionType, ViewTab } from './types/store';
import { formatJalaliDate, todayISODate, toPersianDigits } from './utils/format';
import { getPendingOfflineCount, OFFLINE_QUEUE_EVENT } from './utils/offlineSales';
import {
  canAccessTab,
  getAccessibleReportCategories,
  getFirstAccessibleTab,
  getUserGroupName,
  isAdminUser,
  resolveUserPermissions,
} from './utils/accessControl';
import {
  type ActiveAuthSession,
  clearActiveSession,
  loadActiveSession,
  saveActiveSession,
} from './utils/authSession';
import { initGoogleAuthListener, signOutGoogle } from './utils/googleDrive';
import { DashboardView } from './components/DashboardView';
import { InvoicesView } from './components/InvoicesView';
import { InventoryView } from './components/InventoryView';
import { TreasuryView, type PrefillTransactionRequest } from './components/TreasuryView';
import { ContactsView } from './components/ContactsView';
import { SettingsView, type SettingsTab } from './components/SettingsView';
import { AccountingCodingView } from './components/AccountingCodingView';
import { OpeningBalancesView } from './components/OpeningBalancesView';
import { WarehousesView } from './components/WarehousesView';
import { ChecksView, type CheckTabFilter } from './components/ChecksView';
import { MasterDataOverviewView } from './components/MasterDataOverviewView';
import { UsersView } from './components/UsersView';
import { JournalVouchersView } from './components/JournalVouchersView';
import { InvoicePreviewModal } from './components/InvoicePreviewModal';
import { OfflineSalesView } from './components/OfflineSalesView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAWidgets';
import { ReportsView } from './components/ReportsView';
import { LoginView } from './components/LoginView';
import { BackupModal } from './components/BackupModal';
import { ServerSyncModal } from './components/ServerSyncModal';
import { AppUpdateBannerAndModal } from './components/AppUpdateManager';
import { CashierControlView } from './components/CashierControlView';
import { SystemControlRoomView } from './components/SystemControlRoomView';

interface NavItem {
  id: ViewTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}

const PRIMARY_NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'پیشخوان', icon: LayoutDashboard },
  { id: 'sales', label: 'فاکتور فروش', icon: ReceiptText },
  { id: 'offline_pos', label: 'فروش آفلاین موبایل', icon: Smartphone },
  { id: 'purchases', label: 'فاکتور خرید', icon: ShoppingCart },
];

const MASTER_DATA_ITEMS: NavItem[] = [
  { id: 'master_overview', label: 'نمای جامع اطلاعات اولیه', icon: Layers },
  { id: 'settings', label: 'تنظیمات نرم‌افزار', icon: Settings },
  { id: 'system_control', label: 'اتاق کنترل نرم‌افزار', icon: Activity },
  { id: 'accounting_coding', label: 'کدینگ حسابداری', icon: FolderTree },
  { id: 'contacts', label: 'اشخاص', icon: Users },
  { id: 'inventory', label: 'کالا', icon: Package },
  { id: 'warehouses', label: 'انبارها', icon: WarehouseIcon },
  { id: 'users', label: 'کاربران و دسترسی‌ها', icon: ShieldCheck },
  { id: 'opening_balances', label: 'اطلاعات اول دوره', icon: Scale },
];

const CHECK_SUB_ITEMS: { id: CheckTabFilter; label: string }[] = [
  { id: 'all', label: 'همه اسناد و چک‌ها' },
  { id: 'received', label: 'چک‌های دریافتی' },
  { id: 'paid', label: 'چک‌های پرداختی' },
  { id: 'in_transit', label: 'چک‌های بین راهی' },
];

const REPORT_SUB_ITEMS: {
  id: ReportCategory;
  label: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'sales', label: 'گزارش‌های فروش', icon: ReceiptText },
  { id: 'purchases', label: 'گزارش‌های خرید', icon: ShoppingCart },
  { id: 'products', label: 'گزارش کالا و انبار', icon: PackageCheck },
  { id: 'contacts', label: 'گزارش‌های اشخاص', icon: Users },
  { id: 'accounting', label: 'گزارش‌های حسابداری', icon: BookOpen },
  { id: 'tax', label: 'مالیات و دفاتر الکترونیک', icon: Landmark },
  { id: 'performance', label: 'گزارش‌های عملکردی', icon: Gauge },
  { id: 'management', label: 'گزارش‌های مدیریتی', icon: Briefcase },
  { id: 'smart', label: 'گزارش‌های هوشمند', icon: BrainCircuit },
  { id: 'other', label: 'سایر گزارش‌ها', icon: Layers },
  { id: 'builder', label: 'گزارش‌ساز پیشرفته', icon: Sparkles },
];

const MASTER_DATA_IDS = new Set<ViewTab>(MASTER_DATA_ITEMS.map((i) => i.id));
const FINANCE_IDS = new Set<ViewTab>([
  'treasury',
  'journal_vouchers',
  'cashier_control',
  'checks',
]);

const PAGE_TITLES: Record<ViewTab, string> = {
  dashboard: 'پیشخوان مدیریت فروشگاه',
  sales: 'فروش و صدور فاکتور',
  offline_pos: 'فروش آفلاین با موبایل و انتقال به سیستم اصلی',
  purchases: 'خرید کالا و فاکتور تأمین‌کنندگان',
  treasury: 'خزانه‌داری، دریافت و پرداخت',
  journal_vouchers: 'دفتر اسناد حسابداری (صدور خودکار)',
  cashier_control: 'کنترل عملکرد صندوقدار و تحویل صندوق',
  reports: 'گزارشات جامع و گزارش‌ساز',
  master_overview: 'نمای جامع اطلاعات اولیه (کالا، کدینگ، اشخاص و چک‌ها)',
  settings: 'تنظیمات نرم‌افزار',
  accounting_coding: 'کدینگ حسابداری (درخت حساب‌ها)',
  contacts: 'تعریف و مدیریت اشخاص (مشتریان و فروشندگان)',
  inventory: 'تعریف کالا و کنترل موجودی انبار',
  warehouses: 'مدیریت شعبه‌ها، انبارها، لوکیشن‌ها و انتقال بین انبار',
  users: 'تعریف کاربران، حساب‌های مجاز و سطوح دسترسی',
  checks: 'مدیریت چک‌های دریافتی، پرداختی و بین راهی',
  opening_balances: 'اطلاعات و تراز اول دوره',
  system_control: 'اتاق کنترل نرم‌افزار و تحلیل سلامت سیستم',
};

const StoreWorkspace: React.FC = () => {
  const { state, toasts, dismissToast, resetSampleData, cloudSync, sqlSync } = useStore();
  const [authSession, setAuthSession] = useState<ActiveAuthSession | null>(() =>
    loadActiveSession()
  );
  const [previewUserId, setPreviewUserId] = useState<string | null>(null);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [serverSyncModalOpen, setServerSyncModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('sales');
  const [layoutOverride, setLayoutOverride] = useState<'desktop' | 'mobile' | null>(null);

  const [activeTab, setActiveTab] = useState<ViewTab>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [financeMenuOpen, setFinanceMenuOpen] = useState(true);
  const [notesMenuOpen, setNotesMenuOpen] = useState(true);
  const [activeCheckTab, setActiveCheckTab] = useState<CheckTabFilter>('all');
  const [reportsMenuOpen, setReportsMenuOpen] = useState(true);
  const [activeReportCategory, setActiveReportCategory] = useState<ReportCategory>('sales');
  const [masterMenuOpen, setMasterMenuOpen] = useState(true);

  // Cross-module quick trigger states
  const [triggerSaleCreate, setTriggerSaleCreate] = useState(false);
  const [triggerPurchaseCreate, setTriggerPurchaseCreate] = useState(false);
  const [restockProductId, setRestockProductId] = useState<string | null>(null);
  const [triggerProductCreate, setTriggerProductCreate] = useState(false);
  const [triggerContactCreate, setTriggerContactCreate] = useState(false);
  const [triggerAccountCreate, setTriggerAccountCreate] = useState(false);
  const [triggerWarehouseCreate, setTriggerWarehouseCreate] = useState(false);
  const [triggerUserCreate, setTriggerUserCreate] = useState(false);
  const [triggerCheckCreate, setTriggerCheckCreate] = useState(false);
  const [prefillTx, setPrefillTx] = useState<PrefillTransactionRequest | null>(null);
  const [sharedInvoice, setSharedInvoice] = useState<Invoice | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState<number>(() =>
    getPendingOfflineCount()
  );

  // Sync Firebase Google auth listener (clears in-memory Drive token on sign out)
  useEffect(() => {
    const unsub = initGoogleAuthListener(() => {});
    return unsub;
  }, []);

  const signedInUser = useMemo(() => {
    if (!authSession) return null;
    return state.users.find((u) => u.id === authSession.userId && u.isActive) ?? null;
  }, [authSession, state.users]);

  const signedInPermissions = useMemo(
    () => (signedInUser ? resolveUserPermissions(signedInUser, state.userGroups) : null),
    [signedInUser, state.userGroups]
  );

  const realIsAdmin = useMemo(
    () => (signedInUser && signedInPermissions ? isAdminUser(signedInUser, signedInPermissions) : false),
    [signedInUser, signedInPermissions]
  );

  // Allow admins to preview the exact workspace of any other user
  const effectiveUser = useMemo(() => {
    if (realIsAdmin && previewUserId) {
      const target = state.users.find((u) => u.id === previewUserId && u.isActive);
      if (target) return target;
    }
    return signedInUser;
  }, [realIsAdmin, previewUserId, state.users, signedInUser]);

  const effectivePermissions = useMemo(
    () => (effectiveUser ? resolveUserPermissions(effectiveUser, state.userGroups) : null),
    [effectiveUser, state.userGroups]
  );

  const effectiveRoleLabel = useMemo(
    () => (effectiveUser ? getUserGroupName(effectiveUser, state.userGroups) : ''),
    [effectiveUser, state.userGroups]
  );

  const effectiveIsAdmin = useMemo(
    () =>
      effectiveUser && effectivePermissions
        ? isAdminUser(effectiveUser, effectivePermissions)
        : false,
    [effectiveUser, effectivePermissions]
  );

  const allowedReportCategories = useMemo(
    () => (effectivePermissions ? getAccessibleReportCategories(effectivePermissions) : []),
    [effectivePermissions]
  );

  // Ensure activeTab and activeReportCategory remain inside allowed set when role changes
  useEffect(() => {
    if (!effectivePermissions) return;
    if (!canAccessTab(activeTab, effectivePermissions)) {
      setActiveTab(getFirstAccessibleTab(effectivePermissions));
    }
    if (
      activeTab === 'reports' &&
      allowedReportCategories.length > 0 &&
      !allowedReportCategories.includes(activeReportCategory)
    ) {
      setActiveReportCategory(allowedReportCategories[0]);
    }
  }, [effectivePermissions, activeTab, allowedReportCategories, activeReportCategory]);

  // Keep sidebar/banner pending offline invoice badge synced
  useEffect(() => {
    const refreshPending = () => setPendingOfflineCount(getPendingOfflineCount());
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshPending);
    window.addEventListener('storage', refreshPending);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshPending);
      window.removeEventListener('storage', refreshPending);
    };
  }, []);

  // Support opening shared invoice links like /#invoice=<id>
  useEffect(() => {
    const syncFromHash = () => {
      const hash = window.location.hash;
      const match = hash.match(/[#&]invoice=([^&]+)/);
      if (!match) return;
      const targetId = decodeURIComponent(match[1]);
      const found = state.invoices.find(
        (inv) => inv.id === targetId || inv.invoiceNumber === targetId
      );
      if (found) {
        setSharedInvoice(found);
      }
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [state.invoices]);

  // Keep accordions open automatically whenever a sub-item becomes active
  useEffect(() => {
    if (MASTER_DATA_IDS.has(activeTab)) {
      setMasterMenuOpen(true);
    }
    if (FINANCE_IDS.has(activeTab)) {
      setFinanceMenuOpen(true);
    }
    if (activeTab === 'checks') {
      setNotesMenuOpen(true);
    }
    if (activeTab === 'reports') {
      setReportsMenuOpen(true);
    }
  }, [activeTab]);

  const handleQuickTransaction = (
    contactId: string,
    type: TransactionType,
    suggestedAmount?: number
  ) => {
    setPrefillTx({ contactId, type, amount: suggestedAmount });
    setActiveTab('treasury');
  };

  const handleRestockProduct = (productId: string) => {
    setRestockProductId(productId);
    setTriggerPurchaseCreate(true);
    setActiveTab('purchases');
  };

  const handlePrimaryHeaderAction = () => {
    switch (activeTab) {
      case 'dashboard':
      case 'sales':
        setActiveTab('sales');
        setTriggerSaleCreate(true);
        break;
      case 'purchases':
        setRestockProductId(null);
        setTriggerPurchaseCreate(true);
        break;
      case 'inventory':
        setTriggerProductCreate(true);
        break;
      case 'treasury':
        setPrefillTx({ type: 'receipt' });
        break;
      case 'contacts':
        setTriggerContactCreate(true);
        break;
      case 'accounting_coding':
        setTriggerAccountCreate(true);
        break;
      case 'warehouses':
        setTriggerWarehouseCreate(true);
        break;
      case 'users':
        setTriggerUserCreate(true);
        break;
      case 'checks':
        setTriggerCheckCreate(true);
        break;
      default:
        break;
    }
  };

  const primaryActionLabel: Partial<Record<ViewTab, string>> = {
    dashboard: 'صدور فاکتور فروش',
    sales: 'صدور فاکتور فروش',
    purchases: 'ثبت فاکتور خرید',
    inventory: 'تعریف کالای جدید',
    treasury: 'ثبت دریافت وجه',
    contacts: 'تعریف شخص جدید',
    accounting_coding: 'افزودن حساب جدید',
    warehouses: 'تعریف انبار جدید',
    users: 'تعریف کاربر جدید',
    checks: 'ثبت چک جدید',
  };

  const handleAuthenticated = (session: ActiveAuthSession) => {
    saveActiveSession(session);
    setAuthSession(session);
    setPreviewUserId(null);
    setLayoutOverride(null);
    setActiveTab('dashboard');
  };

  const handleLogout = async () => {
    clearActiveSession();
    setAuthSession(null);
    setPreviewUserId(null);
    try {
      await signOutGoogle();
    } catch {
      // Ignore if not signed into Google
    }
  };

  const isMasterChildActive = MASTER_DATA_IDS.has(activeTab);
  const isFinanceChildActive = FINANCE_IDS.has(activeTab);

  // Gate app behind the modern login screen when signed out
  if (!signedInUser || !effectiveUser || !effectivePermissions) {
    return (
      <LoginView
        storeName={state.settings.storeName}
        users={state.users}
        userGroups={state.userGroups}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const visiblePrimaryItems = PRIMARY_NAV_ITEMS.filter((item) =>
    canAccessTab(item.id, effectivePermissions)
  );
  const canSeeTreasury = canAccessTab('treasury', effectivePermissions);
  const canSeeJournal = canAccessTab('journal_vouchers', effectivePermissions);
  const canSeeCashierControl = canAccessTab('cashier_control', effectivePermissions);
  const canSeeChecks = canAccessTab('checks', effectivePermissions);
  const showFinanceGroup =
    canSeeTreasury || canSeeJournal || canSeeCashierControl || canSeeChecks;
  const visibleReportItems = REPORT_SUB_ITEMS.filter((sub) =>
    allowedReportCategories.includes(sub.id)
  );
  const showReportsGroup = visibleReportItems.length > 0;
  const visibleMasterItems = MASTER_DATA_ITEMS.filter((sub) =>
    canAccessTab(sub.id, effectivePermissions)
  );
  const showMasterGroup = visibleMasterItems.length > 0;
  const canManageBackups = effectiveIsAdmin || effectivePermissions.settings_manage;

  const canRunPrimaryAction = (() => {
    switch (activeTab) {
      case 'dashboard':
      case 'sales':
        return effectivePermissions.sales_create;
      case 'purchases':
        return effectivePermissions.purchases_create;
      case 'inventory':
        return effectivePermissions.inventory_edit_product;
      case 'treasury':
        return effectivePermissions.treasury_receipt;
      case 'contacts':
        return effectivePermissions.contacts_manage;
      case 'accounting_coding':
        return effectivePermissions.accounting_coding;
      case 'warehouses':
        return effectivePermissions.warehouses_manage;
      case 'users':
        return effectivePermissions.users_manage;
      case 'checks':
        return effectivePermissions.checks_manage;
      default:
        return false;
    }
  })();

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-l border-slate-200">
      {/* Brand Header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => {
            setActiveTab('dashboard');
            setMobileNavOpen(false);
          }}
          className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap"
        >
          میزان
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
          aria-label="بستن منو"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Links (Filtered by Role & Permissions) */}
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="منوی اصلی نرم‌افزار">
        {visiblePrimaryItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const showPendingBadge = item.id === 'offline_pos' && pendingOfflineCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-teal-50 text-teal-800 font-semibold'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${isActive ? 'text-teal-700' : 'text-slate-400'}`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {showPendingBadge && (
                <span className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 tabular-nums leading-none shrink-0">
                  {toPersianDigits(pendingOfflineCount)}
                </span>
              )}
            </button>
          );
        })}

        {/* Collapsible Section: مالی و حسابداری */}
        {showFinanceGroup && (
          <div className="pt-2 mt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setFinanceMenuOpen((open) => !open)}
              aria-expanded={financeMenuOpen}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                isFinanceChildActive
                  ? 'text-teal-800 bg-teal-50/60 font-semibold'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Landmark
                  className={`w-4 h-4 shrink-0 ${
                    isFinanceChildActive ? 'text-teal-700' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">مالی و حسابداری</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                  financeMenuOpen ? 'rotate-180' : 'rotate-0'
                }`}
              />
            </button>

            {financeMenuOpen && (
              <div className="mt-1 mr-4 pr-3 border-r border-slate-200 space-y-0.5">
                {canSeeTreasury && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('treasury');
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                      activeTab === 'treasury'
                        ? 'bg-teal-50 text-teal-800 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <ArrowLeftRight
                      className={`w-4 h-4 shrink-0 ${
                        activeTab === 'treasury' ? 'text-teal-700' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">دریافت و پرداخت</span>
                  </button>
                )}

                {canSeeJournal && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('journal_vouchers');
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                      activeTab === 'journal_vouchers'
                        ? 'bg-teal-50 text-teal-800 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <BookOpen
                      className={`w-4 h-4 shrink-0 ${
                        activeTab === 'journal_vouchers' ? 'text-teal-700' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">اسناد حسابداری</span>
                  </button>
                )}

                {canSeeCashierControl && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('cashier_control');
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                      activeTab === 'cashier_control'
                        ? 'bg-teal-50 text-teal-800 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <UserCheck
                      className={`w-4 h-4 shrink-0 ${
                        activeTab === 'cashier_control' ? 'text-teal-700' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">تحویل صندوق و صندوقدار</span>
                  </button>
                )}

                {canSeeChecks && (
                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => setNotesMenuOpen((open) => !open)}
                      aria-expanded={notesMenuOpen}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                        activeTab === 'checks'
                          ? 'text-teal-800 bg-teal-50/70 font-semibold'
                          : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <FileCheck2
                          className={`w-4 h-4 shrink-0 ${
                            activeTab === 'checks' ? 'text-teal-700' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">اسناد دریافتنی و پرداختنی</span>
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform duration-200 ${
                          notesMenuOpen ? 'rotate-180' : 'rotate-0'
                        }`}
                      />
                    </button>

                    {notesMenuOpen && (
                      <div className="mt-0.5 mr-3 pr-2.5 border-r border-slate-200 space-y-0.5">
                        {CHECK_SUB_ITEMS.map((sub) => {
                          const isSubActive = activeTab === 'checks' && activeCheckTab === sub.id;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => {
                                setActiveCheckTab(sub.id);
                                setActiveTab('checks');
                                setMobileNavOpen(false);
                              }}
                              className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                                isSubActive
                                  ? 'bg-teal-50 text-teal-800 font-semibold'
                                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                              }`}
                            >
                              <span className="truncate">{sub.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Section: گزارشات */}
        {showReportsGroup && (
          <div className="pt-2 mt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setReportsMenuOpen((open) => !open)}
              aria-expanded={reportsMenuOpen}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                activeTab === 'reports'
                  ? 'text-teal-800 bg-teal-50/60 font-semibold'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <BarChart3
                  className={`w-4 h-4 shrink-0 ${
                    activeTab === 'reports' ? 'text-teal-700' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">گزارشات</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                  reportsMenuOpen ? 'rotate-180' : 'rotate-0'
                }`}
              />
            </button>

            {reportsMenuOpen && (
              <div className="mt-1 mr-4 pr-3 border-r border-slate-200 space-y-0.5">
                {visibleReportItems.map((sub) => {
                  const SubIcon = sub.icon;
                  const isSubActive = activeTab === 'reports' && activeReportCategory === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => {
                        setActiveReportCategory(sub.id);
                        setActiveTab('reports');
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                        isSubActive
                          ? 'bg-teal-50 text-teal-800 font-semibold'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <SubIcon
                        className={`w-4 h-4 shrink-0 ${
                          isSubActive ? 'text-teal-700' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{sub.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Section: اطلاعات اولیه */}
        {showMasterGroup && (
          <div className="pt-2 mt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setMasterMenuOpen((open) => !open)}
              aria-expanded={masterMenuOpen}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                isMasterChildActive
                  ? 'text-teal-800 bg-teal-50/60 font-semibold'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Database
                  className={`w-4 h-4 shrink-0 ${
                    isMasterChildActive ? 'text-teal-700' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">اطلاعات اولیه</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                  masterMenuOpen ? 'rotate-180' : 'rotate-0'
                }`}
              />
            </button>

            {masterMenuOpen && (
              <div className="mt-1 mr-4 pr-3 border-r border-slate-200 space-y-0.5">
                {visibleMasterItems.map((sub) => {
                  const SubIcon = sub.icon;
                  const isSubActive = activeTab === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(sub.id);
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                        isSubActive
                          ? 'bg-teal-50 text-teal-800 font-semibold'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <SubIcon
                        className={`w-4 h-4 shrink-0 ${
                          isSubActive ? 'text-teal-700' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{sub.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </nav>

      {/* User Info, Role Preview, Backup Hub & Logout */}
      <div className="p-3.5 border-t border-slate-200 space-y-2.5 shrink-0">
        <PWAInstallButton variant="sidebar" />

        {/* Active User Summary */}
        <div className="text-xs bg-slate-50 border border-slate-200/80 rounded-lg p-2.5 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-slate-900 truncate">{effectiveUser.fullName}</div>
              <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                {effectiveRoleLabel} · {formatJalaliDate(todayISODate())}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="p-1 text-slate-400 hover:text-red-600 hover:bg-white rounded transition-colors shrink-0"
              title="خروج از حساب کاربری"
              aria-label="خروج از حساب کاربری"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          {realIsAdmin && state.users.filter((u) => u.isActive).length > 1 && (
            <select
              value={previewUserId ?? ''}
              onChange={(e) => setPreviewUserId(e.target.value || null)}
              className="w-full px-2 py-1 text-[11px] bg-white border border-slate-200 rounded-md text-slate-700"
              aria-label="پیش‌نمایش دسترسی کاربر"
              title="مشاهده پیشخوان و منوها با سطح دسترسی کاربر دیگر"
            >
              <option value="">نمای مدیر (حساب خودم)</option>
              {state.users
                .filter((u) => u.isActive && u.id !== signedInUser.id)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    پیش‌نمایش: {u.fullName}
                  </option>
                ))}
            </select>
          )}
        </div>

        {/* Backup & Reset Controls */}
        <div className="flex items-center gap-1.5">
          {canManageBackups && (
            <button
              type="button"
              onClick={() => setBackupModalOpen(true)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap"
              title="پشتیبان‌گیری روی سیستم، فلش، گوگل درایو و دراپ‌باکس"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>پشتیبان‌گیری ابری و محلی</span>
            </button>
          )}
          {effectiveIsAdmin && (
            <button
              type="button"
              onClick={resetSampleData}
              className="p-2 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
              title="بازنشانی به داده‌های نمونه"
              aria-label="بازنشانی به داده‌های نمونه"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const actionLabel = primaryActionLabel[activeTab];
  const isMobileUserLayout = (layoutOverride ?? effectiveUser.deviceMode ?? 'desktop') === 'mobile';

  const mobileNavCandidates: Array<{
    id: ViewTab;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'dashboard', label: 'پیشخوان', icon: LayoutDashboard },
    { id: 'sales', label: 'فروش', icon: ReceiptText },
    { id: 'offline_pos', label: 'آفلاین', icon: Smartphone },
    { id: 'inventory', label: 'کالا', icon: Package },
    { id: 'treasury', label: 'خزانه', icon: ArrowLeftRight },
  ];
  const mobileNavTabs = mobileNavCandidates.filter((t) =>
    canAccessTab(t.id, effectivePermissions),
  );

  return (
    <div
      className={`min-h-screen flex bg-slate-50 text-slate-900 ${
        isMobileUserLayout ? 'justify-center bg-slate-200/70' : ''
      }`}
    >
      {/* Desktop Sidebar (RTL: Right side) — hidden when user is in mobile layout mode */}
      {!isMobileUserLayout && (
        <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div
          className={`fixed inset-0 z-40 ${
            isMobileUserLayout ? '' : 'lg:hidden'
          } bg-slate-900/40 backdrop-blur-[1px]`}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileNavOpen(false);
          }}
        >
          <div className="w-64 h-full mr-0 ml-auto">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div
        className={`flex-1 min-w-0 flex flex-col bg-slate-50 ${
          isMobileUserLayout
            ? 'max-w-[540px] w-full shadow-lg border-x border-slate-200 min-h-screen pb-16'
            : ''
        }`}
      >
        {/* Top Bar Contract: Breadcrumb on start, 1 Primary Action on end */}
        <header className="sticky top-0 z-20 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className={`${
                isMobileUserLayout ? '' : 'lg:hidden'
              } p-2 -mr-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg`}
              aria-label="باز کردن منو"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                {isMasterChildActive
                  ? 'اطلاعات اولیه'
                  : isFinanceChildActive
                    ? 'مالی و حسابداری'
                    : activeTab === 'reports'
                      ? 'گزارشات'
                      : 'سامانه میزان'}
              </span>
              {activeTab === 'checks' && (
                <>
                  <span className="text-slate-300 hidden sm:inline">/</span>
                  <span className="text-slate-500 hidden md:inline whitespace-nowrap">
                    اسناد دریافتنی و پرداختنی
                  </span>
                </>
              )}
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-bold text-slate-900 truncate">
                {activeTab === 'checks'
                  ? CHECK_SUB_ITEMS.find((i) => i.id === activeCheckTab)?.label ?? PAGE_TITLES.checks
                  : activeTab === 'reports'
                    ? REPORT_SUB_ITEMS.find((i) => i.id === activeReportCategory)?.label ??
                      PAGE_TITLES.reports
                    : PAGE_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLayoutOverride(isMobileUserLayout ? 'desktop' : 'mobile')}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              title={isMobileUserLayout ? 'تغییر به نمای سیستم (ویندوز)' : 'تغییر به نمای موبایل'}
              aria-label={isMobileUserLayout ? 'تغییر به نمای سیستم (ویندوز)' : 'تغییر به نمای موبایل'}
            >
              {isMobileUserLayout ? (
                <Monitor className="w-3.5 h-3.5 text-teal-700" />
              ) : (
                <Smartphone className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span className="hidden md:inline">
                {isMobileUserLayout ? 'نمای ویندوز' : 'نمای موبایل'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (sqlSync.connected && canAccessTab('settings', effectivePermissions)) {
                  setSettingsInitialTab('sql_database');
                  setActiveTab('settings');
                } else {
                  setServerSyncModalOpen(true);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                sqlSync.connected
                  ? sqlSync.lastError
                    ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                    : sqlSync.isSyncing
                      ? 'bg-teal-50 text-teal-800 border-teal-200'
                      : sqlSync.pendingCount > 0
                        ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : cloudSync.mode === 'offline' || cloudSync.mode === 'pending'
                    ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                    : cloudSync.mode === 'error'
                      ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                      : cloudSync.mode === 'synced'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                        : cloudSync.mode === 'syncing' || cloudSync.mode === 'connecting'
                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
              title={
                sqlSync.connected
                  ? `ذخیره خودکار در دیتابیس SQL (${sqlSync.databaseName || ''})`
                  : 'وضعیت اتصال به دیتابیس سرور و صف همگام‌سازی آفلاین'
              }
            >
              {sqlSync.connected ? (
                sqlSync.isSyncing ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5 shrink-0" />
                )
              ) : cloudSync.mode === 'offline' ? (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              ) : cloudSync.mode === 'syncing' || cloudSync.mode === 'connecting' ? (
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
              ) : cloudSync.mode === 'unlinked' ? (
                <CloudOff className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Cloud className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="hidden sm:inline tabular-nums">
                {sqlSync.connected
                  ? sqlSync.isSyncing
                    ? 'ذخیره در SQL...'
                    : sqlSync.lastError
                      ? 'خطای SQL'
                      : sqlSync.pendingCount > 0
                        ? `SQL در صف (${toPersianDigits(sqlSync.pendingCount)})`
                        : 'SQL همگام'
                  : cloudSync.mode === 'offline'
                    ? cloudSync.pendingCount > 0
                      ? `آفلاین (${toPersianDigits(cloudSync.pendingCount)})`
                      : 'آفلاین'
                    : cloudSync.mode === 'syncing'
                      ? 'در حال همگام‌سازی'
                      : cloudSync.mode === 'pending'
                        ? `${toPersianDigits(cloudSync.pendingCount)} در صف`
                        : cloudSync.mode === 'error'
                          ? 'خطای سرور'
                          : cloudSync.mode === 'synced'
                            ? 'همگام با سرور'
                            : 'اتصال سرور'}
              </span>
              {(sqlSync.connected ? sqlSync.pendingCount : cloudSync.pendingCount) > 0 && (
                <span className="sm:hidden tabular-nums">
                  {toPersianDigits(sqlSync.connected ? sqlSync.pendingCount : cloudSync.pendingCount)}
                </span>
              )}
            </button>

            {actionLabel && canRunPrimaryAction && (
              <button
                type="button"
                onClick={handlePrimaryHeaderAction}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{actionLabel}</span>
              </button>
            )}
          </div>
        </header>

        <OfflineIndicator
          pendingCount={pendingOfflineCount}
          serverPendingCount={sqlSync.connected ? sqlSync.pendingCount : cloudSync.pendingCount}
          onOpenOfflineView={() => setActiveTab('offline_pos')}
          onOpenServerSync={() => {
            if (sqlSync.connected && canAccessTab('settings', effectivePermissions)) {
              setSettingsInitialTab('sql_database');
              setActiveTab('settings');
            } else {
              setServerSyncModalOpen(true);
            }
          }}
        />

        <AppUpdateBannerAndModal />

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              currentUser={effectiveUser}
              roleLabel={effectiveRoleLabel}
              isAdmin={effectiveIsAdmin}
              permissions={effectivePermissions}
              onNavigate={setActiveTab}
              onRestockProduct={handleRestockProduct}
              onQuickTransaction={handleQuickTransaction}
              onOpenBackup={canManageBackups ? () => setBackupModalOpen(true) : undefined}
            />
          )}

          {activeTab === 'sales' && (
            <InvoicesView
              invoiceType="sale"
              externalOpenCreate={triggerSaleCreate}
              onExternalCreateHandled={() => setTriggerSaleCreate(false)}
              onQuickTransaction={handleQuickTransaction}
            />
          )}

          {activeTab === 'offline_pos' && <OfflineSalesView />}

          {activeTab === 'purchases' && (
            <InvoicesView
              invoiceType="purchase"
              externalOpenCreate={triggerPurchaseCreate}
              preselectedProductId={restockProductId}
              onExternalCreateHandled={() => {
                setTriggerPurchaseCreate(false);
                setRestockProductId(null);
              }}
              onQuickTransaction={handleQuickTransaction}
            />
          )}

          {activeTab === 'inventory' && (
            <InventoryView
              onRestockProduct={handleRestockProduct}
              externalOpenCreate={triggerProductCreate}
              onExternalCreateHandled={() => setTriggerProductCreate(false)}
            />
          )}

          {activeTab === 'treasury' && (
            <TreasuryView
              prefillRequest={prefillTx}
              onPrefillHandled={() => setPrefillTx(null)}
            />
          )}

          {activeTab === 'journal_vouchers' && <JournalVouchersView />}

          {activeTab === 'cashier_control' && (
            <CashierControlView
              currentUser={effectiveUser}
              isAdmin={effectiveIsAdmin}
              permissions={effectivePermissions}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              activeCategory={activeReportCategory}
              onCategoryChange={setActiveReportCategory}
              allowedCategories={allowedReportCategories}
            />
          )}

          {activeTab === 'contacts' && (
            <ContactsView
              onQuickTransaction={handleQuickTransaction}
              externalOpenCreate={triggerContactCreate}
              onExternalCreateHandled={() => setTriggerContactCreate(false)}
            />
          )}

          {activeTab === 'master_overview' && (
            <MasterDataOverviewView onNavigate={setActiveTab} />
          )}

          {activeTab === 'settings' && (
            <SettingsView key={settingsInitialTab} initialTab={settingsInitialTab} />
          )}

          {activeTab === 'accounting_coding' && (
            <AccountingCodingView
              externalOpenCreate={triggerAccountCreate}
              onExternalCreateHandled={() => setTriggerAccountCreate(false)}
            />
          )}

          {activeTab === 'warehouses' && (
            <WarehousesView
              externalOpenCreate={triggerWarehouseCreate}
              onExternalCreateHandled={() => setTriggerWarehouseCreate(false)}
            />
          )}

          {activeTab === 'users' && (
            <UsersView
              externalOpenCreate={triggerUserCreate}
              onExternalCreateHandled={() => setTriggerUserCreate(false)}
            />
          )}

          {activeTab === 'checks' && (
            <ChecksView
              initialTab={activeCheckTab}
              onTabChange={setActiveCheckTab}
              externalOpenCreate={triggerCheckCreate}
              onExternalCreateHandled={() => setTriggerCheckCreate(false)}
            />
          )}

          {activeTab === 'opening_balances' && <OpeningBalancesView />}

          {activeTab === 'system_control' && (
            <SystemControlRoomView
              onNavigate={setActiveTab}
              onOpenBackup={() => setBackupModalOpen(true)}
              onOpenServerSync={() => setServerSyncModalOpen(true)}
            />
          )}
        </main>

        {/* Bottom Navigation Bar when in Mobile User Mode */}
        {isMobileUserLayout && (
          <nav
            className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[540px] z-30 bg-white border-t border-slate-200 grid h-16 no-print shadow-[0_-2px_10px_rgba(15,23,42,0.06)]"
            style={{ gridTemplateColumns: `repeat(${Math.max(1, mobileNavTabs.length + 1)}, minmax(0, 1fr))` }}
            aria-label="منوی سریع موبایل"
          >
            {mobileNavTabs.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                    active ? 'text-teal-800 bg-teal-50/60' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="truncate max-w-full px-1">{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-900 transition-colors"
            >
              <Menu className="w-5 h-5" />
              <span>بیشتر</span>
            </button>
          </nav>
        )}
      </div>

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div
          className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] no-print"
          aria-live="polite"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`flex items-center justify-between gap-3 px-4 py-3 text-xs font-medium rounded-lg shadow-lg border ${
                toast.tone === 'error'
                  ? 'bg-red-50 text-red-800 border-red-200'
                  : toast.tone === 'info'
                    ? 'bg-slate-900 text-white border-slate-800'
                    : 'bg-teal-800 text-white border-teal-700'
              }`}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="opacity-70 hover:opacity-100 shrink-0"
                aria-label="بستن پیام"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      {/* Shared Invoice Link Viewer */}
      <InvoicePreviewModal
        invoice={sharedInvoice}
        sharedView
        onClose={() => {
          setSharedInvoice(null);
          if (window.location.hash.includes('invoice=')) {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
          }
        }}
      />

      {/* 4-Destination Backup Modal */}
      <BackupModal
        open={backupModalOpen}
        onClose={() => setBackupModalOpen(false)}
        onOpenSettings={
          canAccessTab('settings', effectivePermissions)
            ? () => {
                setBackupModalOpen(false);
                setSettingsInitialTab('backup');
                setActiveTab('settings');
              }
            : undefined
        }
      />

      {/* Server Database Live Sync & Offline Outbox Modal */}
      <ServerSyncModal
        open={serverSyncModalOpen}
        onClose={() => setServerSyncModalOpen(false)}
      />
    </div>
  );
};

export function App() {
  return (
    <StoreProvider>
      <StoreWorkspace />
    </StoreProvider>
  );
}

export default App;
