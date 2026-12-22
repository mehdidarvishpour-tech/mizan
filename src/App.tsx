import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Briefcase,
  ChevronDown,
  Database,
  Download,
  FileCheck2,
  FolderTree,
  Landmark,
  Layers,
  LayoutDashboard,
  Menu,
  Package,
  Plus,
  ReceiptText,
  RotateCcw,
  Scale,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Upload,
  Users,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import { StoreProvider, useStore } from './context/StoreContext';
import type { Invoice, ReportCategory, TransactionType, ViewTab } from './types/store';
import { formatJalaliDate, todayISODate, toPersianDigits } from './utils/format';
import { getPendingOfflineCount, OFFLINE_QUEUE_EVENT } from './utils/offlineSales';
import { DashboardView } from './components/DashboardView';
import { InvoicesView } from './components/InvoicesView';
import { InventoryView } from './components/InventoryView';
import { TreasuryView, type PrefillTransactionRequest } from './components/TreasuryView';
import { ContactsView } from './components/ContactsView';
import { SettingsView } from './components/SettingsView';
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
  { id: 'contacts', label: 'گزارش‌های اشخاص', icon: Users },
  { id: 'accounting', label: 'گزارش‌های حسابداری', icon: BookOpen },
  { id: 'management', label: 'گزارش‌های مدیریتی', icon: Briefcase },
  { id: 'other', label: 'سایر گزارش‌ها', icon: Layers },
  { id: 'builder', label: 'گزارش‌ساز پیشرفته', icon: Sparkles },
];

const MASTER_DATA_IDS = new Set<ViewTab>(MASTER_DATA_ITEMS.map((i) => i.id));
const FINANCE_IDS = new Set<ViewTab>(['treasury', 'journal_vouchers', 'checks']);

const PAGE_TITLES: Record<ViewTab, string> = {
  dashboard: 'پیشخوان مدیریت فروشگاه',
  sales: 'فروش و صدور فاکتور',
  offline_pos: 'فروش آفلاین با موبایل و انتقال به سیستم اصلی',
  purchases: 'خرید کالا و فاکتور تأمین‌کنندگان',
  treasury: 'خزانه‌داری، دریافت و پرداخت',
  journal_vouchers: 'دفتر اسناد حسابداری (صدور خودکار)',
  reports: 'گزارشات جامع و گزارش‌ساز',
  master_overview: 'نمای جامع اطلاعات اولیه (کالا، کدینگ، اشخاص و چک‌ها)',
  settings: 'تنظیمات نرم‌افزار',
  accounting_coding: 'کدینگ حسابداری (درخت حساب‌ها)',
  contacts: 'تعریف و مدیریت اشخاص (مشتریان و فروشندگان)',
  inventory: 'تعریف کالا و کنترل موجودی انبار',
  warehouses: 'مدیریت و تعریف انبارها',
  users: 'تعریف کاربران، حساب‌های مجاز و سطوح دسترسی',
  checks: 'مدیریت چک‌های دریافتی، پرداختی و بین راهی',
  opening_balances: 'اطلاعات و تراز اول دوره',
};

const StoreWorkspace: React.FC = () => {
  const { state, toasts, dismissToast, exportBackup, importBackup, resetSampleData } = useStore();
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        importBackup(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const isMasterChildActive = MASTER_DATA_IDS.has(activeTab);
  const isFinanceChildActive = FINANCE_IDS.has(activeTab);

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

      {/* Navigation Links */}
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="منوی اصلی نرم‌افزار">
        {PRIMARY_NAV_ITEMS.map((item) => {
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

              {/* Sub-group: اسناد دریافتنی و پرداختنی */}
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
            </div>
          )}
        </div>

        {/* Collapsible Section: گزارشات */}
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
              {REPORT_SUB_ITEMS.map((sub) => {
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

        {/* Collapsible Section: اطلاعات اولیه */}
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
              {MASTER_DATA_ITEMS.map((sub) => {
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
      </nav>

      {/* Store Info & Data Backup Controls */}
      <div className="p-4 border-t border-slate-200 space-y-3 shrink-0">
        <PWAInstallButton variant="sidebar" />
        <div className="text-xs">
          <div className="font-semibold text-slate-800 truncate">{state.settings.storeName}</div>
          <div className="text-slate-500 mt-0.5 tabular-nums">
            امروز: {formatJalaliDate(todayISODate())}
          </div>
        </div>

        <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={exportBackup}
            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            title="خروجی فایل پشتیبان JSON"
          >
            <Download className="w-3.5 h-3.5" />
            <span>پشتیبان</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            title="بازیابی اطلاعات از فایل پشتیبان"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>بازیابی</span>
          </button>
          <button
            type="button"
            onClick={resetSampleData}
            className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors shrink-0"
            title="بازنشانی به داده‌های نمونه"
            aria-label="بازنشانی به داده‌های نمونه"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>
    </div>
  );

  const actionLabel = primaryActionLabel[activeTab];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar (RTL: Right side) */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-slate-900/40 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileNavOpen(false);
          }}
        >
          <div className="w-64 h-full mr-0 ml-auto">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on start, 1 Primary Action on end */}
        <header className="sticky top-0 z-20 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -mr-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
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

          {actionLabel && (
            <button
              type="button"
              onClick={handlePrimaryHeaderAction}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{actionLabel}</span>
            </button>
          )}
        </header>

        <OfflineIndicator
          pendingCount={pendingOfflineCount}
          onOpenOfflineView={() => setActiveTab('offline_pos')}
        />

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              onNavigate={setActiveTab}
              onRestockProduct={handleRestockProduct}
              onQuickTransaction={handleQuickTransaction}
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

          {activeTab === 'reports' && (
            <ReportsView
              activeCategory={activeReportCategory}
              onCategoryChange={setActiveReportCategory}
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

          {activeTab === 'settings' && <SettingsView />}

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
        </main>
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
