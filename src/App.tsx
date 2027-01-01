import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  BarChart3,
  Bell,
  BookOpen,
  BrainCircuit,
  Briefcase,
  Check,
  ChevronDown,
  ClipboardCheck,
  Cloud,
  CloudOff,
  CloudUpload,
  Database,
  Eye,
  FileCheck2,
  FolderTree,
  Gauge,
  GitBranch,
  Globe,
  GripVertical,
  HelpCircle,
  Landmark,
  Layers,
  ListOrdered,
  Loader2,
  Lock,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Monitor,
  Package,
  PackageCheck,
  Plus,
  ReceiptText,
  Scale,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Store,
  Tag,
  UserCheck,
  Users,
  Warehouse as WarehouseIcon,
  Wifi,
  WifiOff,
  X,
  Bot,
} from 'lucide-react';
import { StoreProvider, useStore } from './context/StoreContext';
import type { Invoice, ReportCategory, TransactionType, ViewTab } from './types/store';
import { toPersianDigits } from './utils/format';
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
import { LiveClockBadge } from './components/LiveClockBadge';
import { RemindersView } from './components/RemindersView';
import { getDashboardVisibleReminders } from './utils/reminders';
import { ReportsView } from './components/ReportsView';
import { LoginView } from './components/LoginView';
import { LandingPageView } from './components/LandingPageView';
import { StartupSplashScreen } from './components/StartupSplashScreen';
import {
  DEFAULT_GITHUB_UPDATE_BRANCH,
  DEFAULT_GITHUB_UPDATE_REPO,
  type UpdateStatusResponse,
  triggerOpenUpdateModal,
} from './utils/githubUpdateClient';
import { getAuthHeaders, logoutServerApi } from './utils/sqlApiClient';
import { SQL_STATUS_CHANGED_EVENT } from './utils/sqlAutoSync';
import { BackupModal } from './components/BackupModal';
import { ServerSyncModal } from './components/ServerSyncModal';
import { OfflineQueueView } from './components/OfflineQueueView';
import { ServerNetworkPanel } from './components/ServerNetworkPanel';
import { ErrorLogsPanel } from './components/ErrorLogsPanel';
import { DocumentFlowControlView } from './components/DocumentFlowControlView';
import {
  IndexedDbQueueBackend,
  OfflineSyncCoordinator,
  type SyncHealthStatus,
  createBrowserOfflineTransport,
} from './utils/offlineQueueDb';
import { AppUpdateBannerAndModal } from './components/AppUpdateManager';
import { CashierControlView } from './components/CashierControlView';
import { SystemControlRoomView } from './components/SystemControlRoomView';
import { StocktakingAndVouchersView } from './components/StocktakingAndVouchersView';
import { LabelsAndTagsStudioView } from './components/LabelsAndTagsStudioView';
import { IndustryModulesView } from './components/IndustryModulesView';
import { VoucherCodingSettingsView } from './components/VoucherCodingSettingsView';
import { WordPressStoreView } from './components/WordPressStoreView';
import { BotIntegrationView } from './components/BotIntegrationView';
import { EnterpriseGovernanceView } from './components/EnterpriseGovernanceView';
import { SecondaryDatabaseView } from './components/SecondaryDatabaseView';
import { UserAuditMonitorView } from './components/UserAuditMonitorView';
import { DeletionApprovalsView } from './components/DeletionApprovalsView';
import { DocumentCartableView } from './components/DocumentCartableView';
import { AppUserGuideView } from './components/AppUserGuideView';
import {
  type AdminCommandEvent,
  type NetworkControlClientState,
  NetworkControlClient,
  bufferOfflineNetworkEvent,
  getClientStationName,
  getOrCreateClientId,
} from './utils/networkControlClient';
import {
  type OpenWorkspaceTab,
  WorkspaceTabsBar,
  type WorkspaceTabMeta,
} from './components/WorkspaceTabsBar';
import {
  CrashRecoveryProvider,
  TabKeyContext,
  useCrashRecovery,
} from './context/CrashRecoveryContext';
import {
  CrashRecoveryBanner,
  CrashRecoveryModal,
  TabCloseConfirmModal,
} from './components/CrashRecoveryModal';
import type {
  RecoveredFormDraft,
  RecoveredTabDescriptor,
} from './utils/crashRecovery';

interface NavItem {
  id: ViewTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}

const PRIMARY_NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'پیشخوان', icon: LayoutDashboard },
  { id: 'reminders', label: 'یادآوری و یادداشت‌ها', icon: Bell },
  { id: 'sales', label: 'فاکتور فروش', icon: ReceiptText },
  { id: 'offline_pos', label: 'فروش آفلاین موبایل', icon: Smartphone },
  { id: 'purchases', label: 'فاکتور خرید', icon: ShoppingCart },
  { id: 'industry_modules', label: 'ماژول‌های تخصصی اصناف', icon: Store },
  { id: 'wordpress_store', label: 'فروشگاه اینترنتی وردپرس', icon: Globe },
  { id: 'bot_integration', label: 'ربات بله و تلگرام', icon: Bot },
  { id: 'user_guide', label: 'راهنمای تصویری برنامه', icon: HelpCircle },
];

const MASTER_DATA_ITEMS: NavItem[] = [
  { id: 'master_overview', label: 'نمای جامع اطلاعات اولیه', icon: Layers },
  { id: 'inventory', label: 'کالا و موجودی', icon: Package },
  { id: 'warehouses', label: 'شعبه‌ها و انبارها', icon: WarehouseIcon },
  { id: 'stocktaking', label: 'انبارگردانی و حواله‌ها', icon: ClipboardCheck },
  { id: 'labels_studio', label: 'استودیو لیبل، تگ و اتیکت', icon: Tag },
  { id: 'accounting_coding', label: 'کدینگ حسابداری', icon: FolderTree },
  { id: 'voucher_coding', label: 'تنظیمات سند و کدینگ', icon: GitBranch },
  { id: 'contacts', label: 'اشخاص', icon: Users },
  { id: 'opening_balances', label: 'اطلاعات اول دوره', icon: Scale },
  { id: 'users', label: 'کاربران و دسترسی‌ها', icon: ShieldCheck },
  { id: 'user_audit', label: 'مانیتورینگ کاربران', icon: Eye },
  { id: 'deletion_approvals', label: 'تأیید حذف‌ها (دو‌مرحله‌ای)', icon: ShieldAlert },
  { id: 'secondary_db', label: 'بانک دوم (مالیاتی)', icon: Database },
  { id: 'settings', label: 'تنظیمات نرم‌افزار', icon: Settings },
  { id: 'enterprise_governance', label: 'حاکمیت سازمانی و مالی', icon: Landmark },
  { id: 'system_control', label: 'اتاق کنترل نرم‌افزار', icon: Activity },
];

type SidebarSectionId = 'primary' | 'finance' | 'reports' | 'master';
const DEFAULT_SIDEBAR_SECTIONS: SidebarSectionId[] = ['primary', 'finance', 'reports', 'master'];
const SIDEBAR_ORDER_PREFIX = 'mizan_sidebar_order_v1_';

interface SidebarOrderConfig {
  sections: SidebarSectionId[];
  primaryOrder: ViewTab[];
  masterOrder: ViewTab[];
}

function loadSidebarOrder(userId: string): SidebarOrderConfig {
  const defPrimary = PRIMARY_NAV_ITEMS.map((i) => i.id);
  const defMaster = MASTER_DATA_ITEMS.map((i) => i.id);
  try {
    const raw = localStorage.getItem(`${SIDEBAR_ORDER_PREFIX}${userId}`);
    if (!raw) return { sections: DEFAULT_SIDEBAR_SECTIONS, primaryOrder: defPrimary, masterOrder: defMaster };
    const parsed = JSON.parse(raw) as Partial<SidebarOrderConfig>;
    const mergeOrder = <T extends string>(saved: unknown, defaults: T[]): T[] => {
      const defSet = new Set<string>(defaults);
      const out: T[] = [];
      const seen = new Set<string>();
      if (Array.isArray(saved)) {
        for (const item of saved) {
          if (typeof item === 'string' && defSet.has(item) && !seen.has(item)) {
            seen.add(item);
            out.push(item as T);
          }
        }
      }
      for (const d of defaults) {
        if (!seen.has(d)) out.push(d);
      }
      return out;
    };
    return {
      sections: mergeOrder<SidebarSectionId>(parsed.sections, DEFAULT_SIDEBAR_SECTIONS),
      primaryOrder: mergeOrder<ViewTab>(parsed.primaryOrder, defPrimary),
      masterOrder: mergeOrder<ViewTab>(parsed.masterOrder, defMaster),
    };
  } catch {
    return { sections: DEFAULT_SIDEBAR_SECTIONS, primaryOrder: defPrimary, masterOrder: defMaster };
  }
}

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
  'document_cartable',
  'document_flow',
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
  document_cartable: 'کارتابل اسناد، کنترل و تأیید نهایی',
  document_flow: 'کنترل روند اسناد و مغایرت‌یابی',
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
  stocktaking: 'انبارگردانی، اسناد حواله کالا و روش‌های قیمت‌گذاری',
  labels_studio: 'استودیو چاپ تگ انبارگردانی، لیبل محصول و اتیکت قیمت',
  industry_modules: 'ماژول‌های تخصصی اصناف (فروشگاهی، هایپرمارکت، رستوران، تولیدی)',
  voucher_coding: 'تنظیمات سند حسابداری و اتصال کدینگ به عملیات',
  wordpress_store: 'فروشگاه اینترنتی وردپرس / ووکامرس (ارسال کالا و دریافت سفارش)',
  bot_integration: 'ورود اطلاعات با ربات بله و تلگرام (پیش‌نویس و تأیید)',
  reminders: 'یادآوری‌ها، یادداشت‌ها، پیگیری و ارسال پیامک',
  enterprise_governance: 'حاکمیت سازمانی (دوره‌های مالی، نرخ‌های مالیات، زنجیره ممیزی و چندشرکتی)',
  secondary_db: 'مدیریت بانک اطلاعاتی دوم (مالیاتی / اصلاحی) کاملاً مجزا از بانک اصلی',
  user_audit: 'مانیتورینگ عملکرد کاربران، ثبت عملیات و مقایسه تغییرات قبل و بعد',
  deletion_approvals: 'صف تأیید حذف دو‌مرحله‌ای (مرحله اول: حذف اولیه · مرحله دوم: حذف نهایی با تأیید مدیریت)',
  user_guide: 'راهنمای تصویری و آموزش جامع تمام بخش‌های برنامه میزان',
};

const TAB_META: Record<ViewTab, WorkspaceTabMeta> = {
  dashboard: { label: 'پیشخوان', icon: LayoutDashboard },
  sales: { label: 'فاکتور فروش', icon: ReceiptText },
  offline_pos: { label: 'فروش آفلاین', icon: Smartphone },
  purchases: { label: 'فاکتور خرید', icon: ShoppingCart },
  treasury: { label: 'دریافت و پرداخت', icon: ArrowLeftRight },
  journal_vouchers: { label: 'اسناد حسابداری', icon: BookOpen },
  document_cartable: { label: 'کارتابل اسناد', icon: ClipboardCheck },
  document_flow: { label: 'کنترل روند اسناد', icon: FileCheck2 },
  cashier_control: { label: 'تحویل صندوق', icon: UserCheck },
  reports: { label: 'گزارشات', icon: BarChart3 },
  master_overview: { label: 'اطلاعات اولیه', icon: Layers },
  settings: { label: 'تنظیمات', icon: Settings },
  system_control: { label: 'کنترل داخلی', icon: Activity },
  accounting_coding: { label: 'کدینگ حسابداری', icon: FolderTree },
  contacts: { label: 'اشخاص', icon: Users },
  inventory: { label: 'کالا و موجودی', icon: Package },
  warehouses: { label: 'انبارها', icon: WarehouseIcon },
  users: { label: 'کاربران', icon: ShieldCheck },
  checks: { label: 'چک‌ها و اسناد', icon: FileCheck2 },
  opening_balances: { label: 'اول دوره', icon: Scale },
  stocktaking: { label: 'انبارگردانی', icon: ClipboardCheck },
  labels_studio: { label: 'لیبل و تگ', icon: Tag },
  industry_modules: { label: 'ماژول اصناف', icon: Store },
  voucher_coding: { label: 'تنظیمات سند', icon: GitBranch },
  wordpress_store: { label: 'فروشگاه وردپرس', icon: Globe },
  bot_integration: { label: 'ربات پیام‌رسان', icon: Bot },
  reminders: { label: 'یادآوری‌ها', icon: Bell },
  enterprise_governance: { label: 'حاکمیت سازمانی', icon: Landmark },
  secondary_db: { label: 'بانک دوم', icon: Database },
  user_audit: { label: 'مانیتورینگ کاربران', icon: Eye },
  deletion_approvals: { label: 'تأیید حذف‌ها', icon: ShieldAlert },
  user_guide: { label: 'راهنمای تصویری', icon: HelpCircle },
};

const OPEN_TABS_STORAGE_PREFIX = 'mizan_open_tabs_v2_';
const VALID_VIEW_TABS = new Set<ViewTab>(Object.keys(TAB_META) as ViewTab[]);

function makeDefaultTab(view: ViewTab): OpenWorkspaceTab {
  return {
    key: view,
    view,
    label: TAB_META[view]?.label || view,
  };
}

function loadSavedWorkspaceTabs(
  userId: string
): { openTabs: OpenWorkspaceTab[]; activeTabKey: string } | null {
  try {
    const raw = sessionStorage.getItem(`${OPEN_TABS_STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { openTabs?: unknown; activeTabKey?: unknown };
    if (!Array.isArray(parsed.openTabs)) return null;
    const seen = new Set<string>();
    const filtered: OpenWorkspaceTab[] = [];
    for (const item of parsed.openTabs) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Partial<OpenWorkspaceTab>;
      if (typeof obj.key !== 'string' || !obj.key || seen.has(obj.key)) continue;
      if (typeof obj.view !== 'string' || !VALID_VIEW_TABS.has(obj.view as ViewTab)) continue;
      seen.add(obj.key);
      filtered.push({
        key: obj.key,
        view: obj.view as ViewTab,
        label: typeof obj.label === 'string' && obj.label ? obj.label : TAB_META[obj.view as ViewTab].label,
        reportCategory: obj.reportCategory,
        reportId: typeof obj.reportId === 'string' ? obj.reportId : undefined,
        checkTab: obj.checkTab,
        settingsTab: obj.settingsTab,
        settingsJumpKey: typeof obj.settingsJumpKey === 'number' ? obj.settingsJumpKey : undefined,
      });
    }
    if (filtered.length === 0) return null;
    const activeKey =
      typeof parsed.activeTabKey === 'string' && filtered.some((t) => t.key === parsed.activeTabKey)
        ? parsed.activeTabKey
        : filtered[0].key;
    return { openTabs: filtered, activeTabKey: activeKey };
  } catch {
    return null;
  }
}

const StoreWorkspace: React.FC = () => {
  const {
    state,
    toasts,
    dismissToast,
    cloudSync,
    sqlSync,
    notify,
    flushCloudOutboxNow,
    flushSqlOutboxNow,
    tabLock,
    pendingDeletions,
    createInitialSetupUser,
    activeDbId,
    activeDbMeta,
    switchToDatabase,
  } = useStore();
  const {
    dirtyTabKeys,
    dirtyForms,
    pendingRecovery,
    savedDraftsCount,
    recoveryModalOpen,
    setRecoveryModalOpen,
    syncSessionContext,
    flushTabDrafts,
    clearTabDrafts,
    activateDraftRecoveryForSession,
    dismissRecovery,
    openRecoveryModalFromStoredDrafts,
    markCleanExit,
  } = useCrashRecovery();
  const [tabCloseConfirm, setTabCloseConfirm] = useState<{
    mode: 'single' | 'others';
    tabsToClose: OpenWorkspaceTab[];
  } | null>(null);
  const [authSession, setAuthSession] = useState<ActiveAuthSession | null>(() =>
    loadActiveSession()
  );
  const [splashDone, setSplashDone] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('mizan_startup_splash_done') === '1';
    } catch {
      return false;
    }
  });
  const [showLoginForm, setShowLoginForm] = useState(false);
  const [startupUpdateResult, setStartupUpdateResult] =
    useState<UpdateStatusResponse | null>(null);
  const [previewUserId, setPreviewUserId] = useState<string | null>(null);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [serverSyncModalOpen, setServerSyncModalOpen] = useState(false);
  const [offlineModalOpen, setOfflineModalOpen] = useState(false);
  const [offlineModalTab, setOfflineModalTab] = useState<'queue' | 'network' | 'errors'>('queue');
  const [offlineHealth, setOfflineHealth] = useState<SyncHealthStatus>({
    serverUp: true,
    dbConnected: true,
    connectivity: 'online',
    checkedAt: '',
  });
  const [offlineQueueCounts, setOfflineQueueCounts] = useState({
    pending: 0,
    rejected: 0,
    sent: 0,
  });
  const [logoutWarning, setLogoutWarning] = useState<{
    open: boolean;
    pendingCount: number;
    rejectedCount: number;
  }>({ open: false, pendingCount: 0, rejectedCount: 0 });
  const prevOnlineRef = useRef<boolean>(false);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const offlineCoordinator = useMemo(() => {
    const clientId = getOrCreateClientId();
    return new OfflineSyncCoordinator({
      backend: new IndexedDbQueueBackend(),
      transport: createBrowserOfflineTransport(clientId, () => getAuthHeaders()),
      clientId,
      onSynced: (note) => {
        notifyRef.current(note.message, 'success');
      },
    });
  }, []);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('sales');
  const [settingsJumpKey, setSettingsJumpKey] = useState(0);
  const [layoutOverride, setLayoutOverride] = useState<'desktop' | 'mobile' | null>(null);

  const [openTabs, setOpenTabs] = useState<OpenWorkspaceTab[]>(() => [makeDefaultTab('dashboard')]);
  const [activeTabKey, setActiveTabKey] = useState<string>('dashboard');
  const activeTabEntry = useMemo(
    () => openTabs.find((t) => t.key === activeTabKey) ?? openTabs[0] ?? makeDefaultTab('dashboard'),
    [openTabs, activeTabKey]
  );
  const activeTab: ViewTab = activeTabEntry.view;
  const [hydratedTabsUserId, setHydratedTabsUserId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [financeMenuOpen, setFinanceMenuOpen] = useState(true);
  const [notesMenuOpen, setNotesMenuOpen] = useState(true);
  const [activeCheckTab, setActiveCheckTab] = useState<CheckTabFilter>('all');
  const [reportsMenuOpen, setReportsMenuOpen] = useState(true);
  const [activeReportCategory, setActiveReportCategory] = useState<ReportCategory>('sales');
  const [masterMenuOpen, setMasterMenuOpen] = useState(true);
  const [sidebarEditMode, setSidebarEditMode] = useState(false);
  const [sidebarOrder, setSidebarOrder] = useState<SidebarOrderConfig>(() =>
    loadSidebarOrder('default')
  );
  const [draggingNavSection, setDraggingNavSection] = useState<SidebarSectionId | null>(null);
  const [draggingNavItem, setDraggingNavItem] = useState<{ group: 'primary' | 'master'; id: ViewTab } | null>(null);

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
  const [networkState, setNetworkState] = useState<NetworkControlClientState>({
    connected: typeof navigator !== 'undefined' ? navigator.onLine : true,
    transport: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'http',
    stationStatus: 'active',
    latencyMs: null,
    lastAckAt: null,
    stations: [],
    summary: {
      totalStations: 0,
      onlineStations: 0,
      offlineStations: 0,
      lockedStations: 0,
      readonlyStations: 0,
      totalPendingOps: 0,
      disconnectedWithQueue: 0,
      totalEvents: 0,
    },
  });
  const [adminAlertModal, setAdminAlertModal] = useState<AdminCommandEvent | null>(null);
  const networkClientRef = useRef<NetworkControlClient | null>(null);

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

  const openTabEntry = useCallback((entry: OpenWorkspaceTab) => {
    setOpenTabs((prev) => (prev.some((t) => t.key === entry.key) ? prev : [...prev, entry]));
    setActiveTabKey(entry.key);
  }, []);

  const navigateToTab = useCallback(
    (tab: ViewTab) => {
      if (tab === 'reports') {
        const cat = activeReportCategory || 'sales';
        const subLabel =
          REPORT_SUB_ITEMS.find((s) => s.id === cat)?.label ?? TAB_META.reports.label;
        openTabEntry({
          key: `reports:${cat}`,
          view: 'reports',
          label: subLabel,
          reportCategory: cat,
        });
        return;
      }
      if (tab === 'checks') {
        const ct = activeCheckTab || 'all';
        const subLabel =
          CHECK_SUB_ITEMS.find((s) => s.id === ct)?.label ?? TAB_META.checks.label;
        openTabEntry({
          key: `checks:${ct}`,
          view: 'checks',
          label: subLabel,
          checkTab: ct,
        });
        return;
      }
      openTabEntry(makeDefaultTab(tab));
    },
    [activeReportCategory, activeCheckTab, openTabEntry]
  );

  const openReportCategoryTab = useCallback(
    (cat: ReportCategory) => {
      setActiveReportCategory(cat);
      const subLabel =
        REPORT_SUB_ITEMS.find((s) => s.id === cat)?.label ?? TAB_META.reports.label;
      openTabEntry({
        key: `reports:${cat}`,
        view: 'reports',
        label: subLabel,
        reportCategory: cat,
      });
    },
    [openTabEntry]
  );

  const openSingleReportTab = useCallback(
    (report: { id: string; title: string; category: ReportCategory }) => {
      openTabEntry({
        key: `reports:single:${report.id}`,
        view: 'reports',
        label: report.title,
        reportCategory: report.category,
        reportId: report.id,
      });
    },
    [openTabEntry]
  );

  const openCheckSubTab = useCallback(
    (checkTab: CheckTabFilter) => {
      setActiveCheckTab(checkTab);
      const subLabel =
        CHECK_SUB_ITEMS.find((s) => s.id === checkTab)?.label ?? TAB_META.checks.label;
      openTabEntry({
        key: `checks:${checkTab}`,
        view: 'checks',
        label: subLabel,
        checkTab,
      });
    },
    [openTabEntry]
  );

  const executeTabClose = useCallback(
    (tabsToClose: OpenWorkspaceTab[], saveToTemp: boolean) => {
      if (tabsToClose.length === 0) return;
      const closeKeys = new Set(tabsToClose.map((t) => t.key));
      let savedCount = 0;
      for (const tab of tabsToClose) {
        if (saveToTemp) {
          savedCount += flushTabDrafts(tab.key);
        } else {
          clearTabDrafts(tab.key);
        }
      }
      setOpenTabs((prev) => {
        const remaining = prev.filter((t) => !closeKeys.has(t.key));
        const next = remaining.length > 0 ? remaining : [prev[0] ?? makeDefaultTab('dashboard')];
        if (closeKeys.has(activeTabKey)) {
          const fallback = next[next.length - 1] ?? next[0];
          if (fallback) setActiveTabKey(fallback.key);
        }
        return next;
      });
      if (savedCount > 0) {
        notify(
          `${toPersianDigits(savedCount)} فرم دارای تغییرات در حافظه موقت ذخیره شد و از نوار بازیابی قابل بازگشت است.`,
          'info'
        );
      }
    },
    [activeTabKey, flushTabDrafts, clearTabDrafts, notify]
  );

  const handleCloseTab = useCallback(
    (keyToClose: string) => {
      if (openTabs.length <= 1) return;
      const target = openTabs.find((t) => t.key === keyToClose);
      if (!target) return;
      setTabCloseConfirm({
        mode: 'single',
        tabsToClose: [target],
      });
    },
    [openTabs]
  );

  const handleCloseOtherTabs = useCallback(() => {
    const others = openTabs.filter((t) => t.key !== activeTabEntry.key);
    if (others.length === 0) return;
    setTabCloseConfirm({
      mode: 'others',
      tabsToClose: others,
    });
  }, [openTabs, activeTabEntry.key]);

  const handleRestoreFromRecovery = useCallback(
    (selectedDrafts: RecoveredFormDraft[], reopenTabs: RecoveredTabDescriptor[]) => {
      if (!effectivePermissions) {
        dismissRecovery(false);
        return;
      }
      const tabMap = new Map<string, OpenWorkspaceTab>();
      for (const existing of openTabs) {
        tabMap.set(existing.key, existing);
      }
      for (const rt of reopenTabs) {
        const view = rt.view as ViewTab;
        if (!TAB_META[view] || !canAccessTab(view, effectivePermissions)) continue;
        if (!tabMap.has(rt.key)) {
          tabMap.set(rt.key, {
            key: rt.key,
            view,
            label: rt.label || TAB_META[view].label,
            reportCategory: rt.reportCategory as ReportCategory | undefined,
            reportId: rt.reportId,
            checkTab: rt.checkTab as CheckTabFilter | undefined,
            settingsTab: rt.settingsTab as SettingsTab | undefined,
            settingsJumpKey: rt.settingsJumpKey,
          });
        }
      }
      for (const d of selectedDrafts) {
        const view = d.view as ViewTab;
        if (!TAB_META[view] || !canAccessTab(view, effectivePermissions)) continue;
        if (!tabMap.has(d.tabKey)) {
          tabMap.set(d.tabKey, {
            key: d.tabKey,
            view,
            label: TAB_META[view].label,
          });
        }
      }
      const nextTabs = Array.from(tabMap.values());
      if (nextTabs.length > 0) {
        setOpenTabs(nextTabs);
        const focusKey =
          selectedDrafts[0]?.tabKey && tabMap.has(selectedDrafts[0].tabKey)
            ? selectedDrafts[0].tabKey
            : pendingRecovery?.activeTabKey && tabMap.has(pendingRecovery.activeTabKey)
              ? pendingRecovery.activeTabKey
              : nextTabs[0].key;
        setActiveTabKey(focusKey);
      }
      if (selectedDrafts.length > 0) {
        // Activate draft hydration on the next tick so newly mounted tab views receive their snapshot
        window.setTimeout(() => {
          activateDraftRecoveryForSession(selectedDrafts);
        }, 60);
        notify(
          `${toPersianDigits(selectedDrafts.length)} فرم ذخیره‌نشده از حافظه موقت بازیابی و باز شد.`,
          'success'
        );
      } else if (reopenTabs.length > 0) {
        notify('تب‌های باز نشست قبلی مجدداً بازگردانی شدند.', 'info');
      }
      dismissRecovery(false);
    },
    [
      effectivePermissions,
      openTabs,
      pendingRecovery,
      activateDraftRecoveryForSession,
      dismissRecovery,
      notify,
    ]
  );

  const handleReorderTabs = useCallback((fromKey: string, toKey: string) => {
    setOpenTabs((prev) => {
      const fromIdx = prev.findIndex((t) => t.key === fromKey);
      const toIdx = prev.findIndex((t) => t.key === toKey);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  }, []);

  // Restore saved open tabs once per signed-in user
  useEffect(() => {
    if (!effectiveUser || !effectivePermissions) {
      setHydratedTabsUserId(null);
      return;
    }
    if (hydratedTabsUserId === effectiveUser.id) return;
    const saved = loadSavedWorkspaceTabs(effectiveUser.id);
    if (saved) {
      const allowed = saved.openTabs.filter((t) => canAccessTab(t.view, effectivePermissions));
      if (allowed.length > 0) {
        setOpenTabs(allowed);
        setActiveTabKey(
          allowed.some((t) => t.key === saved.activeTabKey) ? saved.activeTabKey : allowed[0].key
        );
      } else {
        const first = getFirstAccessibleTab(effectivePermissions);
        setOpenTabs([makeDefaultTab(first)]);
        setActiveTabKey(first);
      }
    } else {
      const first = getFirstAccessibleTab(effectivePermissions);
      setOpenTabs([makeDefaultTab(first)]);
      setActiveTabKey(first);
    }
    setHydratedTabsUserId(effectiveUser.id);
    setSidebarOrder(loadSidebarOrder(effectiveUser.id));
  }, [effectiveUser, effectivePermissions, hydratedTabsUserId]);

  const persistSidebarOrder = useCallback(
    (next: SidebarOrderConfig) => {
      setSidebarOrder(next);
      if (!effectiveUser) return;
      try {
        localStorage.setItem(`${SIDEBAR_ORDER_PREFIX}${effectiveUser.id}`, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
    },
    [effectiveUser]
  );

  const moveSidebarSection = useCallback(
    (id: SidebarSectionId, dir: -1 | 1) => {
      const arr = [...sidebarOrder.sections];
      const idx = arr.indexOf(id);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= arr.length) return;
      const [moved] = arr.splice(idx, 1);
      arr.splice(target, 0, moved);
      persistSidebarOrder({ ...sidebarOrder, sections: arr });
    },
    [sidebarOrder, persistSidebarOrder]
  );

  const reorderSidebarSection = useCallback(
    (fromId: SidebarSectionId, toId: SidebarSectionId) => {
      if (fromId === toId) return;
      const arr = [...sidebarOrder.sections];
      const fromIdx = arr.indexOf(fromId);
      const toIdx = arr.indexOf(toId);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = arr.splice(fromIdx, 1);
      arr.splice(toIdx, 0, moved);
      persistSidebarOrder({ ...sidebarOrder, sections: arr });
    },
    [sidebarOrder, persistSidebarOrder]
  );

  const moveSidebarItem = useCallback(
    (group: 'primary' | 'master', id: ViewTab, dir: -1 | 1) => {
      const key = group === 'primary' ? 'primaryOrder' : 'masterOrder';
      const arr = [...sidebarOrder[key]];
      const idx = arr.indexOf(id);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= arr.length) return;
      const [moved] = arr.splice(idx, 1);
      arr.splice(target, 0, moved);
      persistSidebarOrder({ ...sidebarOrder, [key]: arr });
    },
    [sidebarOrder, persistSidebarOrder]
  );

  const reorderSidebarItem = useCallback(
    (group: 'primary' | 'master', fromId: ViewTab, toId: ViewTab) => {
      if (fromId === toId) return;
      const key = group === 'primary' ? 'primaryOrder' : 'masterOrder';
      const arr = [...sidebarOrder[key]];
      const fromIdx = arr.indexOf(fromId);
      const toIdx = arr.indexOf(toId);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = arr.splice(fromIdx, 1);
      arr.splice(toIdx, 0, moved);
      persistSidebarOrder({ ...sidebarOrder, [key]: arr });
    },
    [sidebarOrder, persistSidebarOrder]
  );

  // Persist open tabs for the current user inside the session
  useEffect(() => {
    if (!effectiveUser || hydratedTabsUserId !== effectiveUser.id) return;
    try {
      sessionStorage.setItem(
        `${OPEN_TABS_STORAGE_PREFIX}${effectiveUser.id}`,
        JSON.stringify({ openTabs, activeTabKey })
      );
    } catch {
      // ignore sessionStorage quota errors
    }
  }, [effectiveUser, hydratedTabsUserId, openTabs, activeTabKey]);

  // Sync active user & open tabs to crash-recovery engine for sudden shutdown / freeze protection
  useEffect(() => {
    if (!effectiveUser) {
      syncSessionContext(null, activeDbId, [], 'dashboard');
      return;
    }
    if (hydratedTabsUserId !== effectiveUser.id) return;
    syncSessionContext(
      effectiveUser.id,
      activeDbId,
      openTabs.map((t) => ({
        key: t.key,
        view: t.view,
        label: t.label,
        reportCategory: t.reportCategory,
        reportId: t.reportId,
        checkTab: t.checkTab,
        settingsTab: t.settingsTab,
        settingsJumpKey: t.settingsJumpKey,
      })),
      activeTabEntry.key
    );
  }, [
    effectiveUser,
    activeDbId,
    hydratedTabsUserId,
    openTabs,
    activeTabEntry.key,
    syncSessionContext,
  ]);

  // Ensure openTabs, activeTab and activeReportCategory remain inside allowed set when role changes
  useEffect(() => {
    if (!effectivePermissions) return;
    const allowedOpen = openTabs.filter((t) => canAccessTab(t.view, effectivePermissions));
    if (allowedOpen.length === 0) {
      const first = getFirstAccessibleTab(effectivePermissions);
      setOpenTabs([makeDefaultTab(first)]);
      setActiveTabKey(first);
    } else if (allowedOpen.length !== openTabs.length) {
      setOpenTabs(allowedOpen);
      if (!allowedOpen.some((t) => t.key === activeTabKey)) {
        setActiveTabKey(allowedOpen[0].key);
      }
    } else if (!canAccessTab(activeTab, effectivePermissions)) {
      navigateToTab(getFirstAccessibleTab(effectivePermissions));
    }
    if (
      activeTab === 'reports' &&
      allowedReportCategories.length > 0 &&
      !allowedReportCategories.includes(activeReportCategory)
    ) {
      setActiveReportCategory(allowedReportCategories[0]);
    }
  }, [
    effectivePermissions,
    openTabs,
    activeTabKey,
    activeTab,
    allowedReportCategories,
    activeReportCategory,
    navigateToTab,
  ]);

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
    navigateToTab('treasury');
  };

  const handleRestockProduct = (productId: string) => {
    setRestockProductId(productId);
    setTriggerPurchaseCreate(true);
    navigateToTab('purchases');
  };

  const handlePrimaryHeaderAction = () => {
    switch (activeTab) {
      case 'sales':
        navigateToTab('sales');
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
    setHydratedTabsUserId(null);
  };

  const handleLogout = useCallback(async () => {
    markCleanExit();
    setLogoutWarning({ open: false, pendingCount: 0, rejectedCount: 0 });
    clearActiveSession();
    setAuthSession(null);
    setPreviewUserId(null);
    setAdminAlertModal(null);
    try {
      await logoutServerApi();
    } catch {
      // Ignore if SQL session not active
    }
    try {
      await signOutGoogle();
    } catch {
      // Ignore if not signed into Google
    }
  }, [markCleanExit]);

  const requestLogout = useCallback(async () => {
    try {
      const counts = await offlineCoordinator.getCounts();
      const pendingTotal = counts.pending + counts.syncing;
      if (pendingTotal > 0 || counts.rejected > 0) {
        setLogoutWarning({
          open: true,
          pendingCount: pendingTotal,
          rejectedCount: counts.rejected,
        });
        return;
      }
    } catch {
      // Proceed to logout if queue DB unavailable
    }
    await handleLogout();
  }, [offlineCoordinator, handleLogout]);

  const networkBridgeRef = useRef({
    userId: signedInUser?.id ?? '',
    userFullName: signedInUser?.fullName ?? '',
    roleLabel: effectiveRoleLabel,
    deviceMode: (layoutOverride ?? signedInUser?.deviceMode ?? 'desktop') as 'desktop' | 'mobile',
    branchName:
      state.warehouses.find((w) => w.isDefault)?.name ?? state.warehouses[0]?.name ?? 'انبار مرکزی',
    activeTab,
    pendingOfflineCount,
    sqlPendingCount: sqlSync.pendingCount,
    cloudPendingCount: cloudSync.pendingCount,
    lastSyncAt: sqlSync.lastSyncAt ?? cloudSync.lastSyncAt ?? undefined,
    flushSqlOutboxNow,
    flushCloudOutboxNow,
    notify,
    handleLogout,
  });

  useEffect(() => {
    networkBridgeRef.current = {
      userId: signedInUser?.id ?? '',
      userFullName: signedInUser?.fullName ?? '',
      roleLabel: effectiveRoleLabel,
      deviceMode: (layoutOverride ?? signedInUser?.deviceMode ?? 'desktop') as 'desktop' | 'mobile',
      branchName:
        state.warehouses.find((w) => w.isDefault)?.name ?? state.warehouses[0]?.name ?? 'انبار مرکزی',
      activeTab,
      pendingOfflineCount,
      sqlPendingCount: sqlSync.pendingCount,
      cloudPendingCount: cloudSync.pendingCount,
      lastSyncAt: sqlSync.lastSyncAt ?? cloudSync.lastSyncAt ?? undefined,
      flushSqlOutboxNow,
      flushCloudOutboxNow,
      notify,
      handleLogout,
    };
  }, [
    signedInUser,
    effectiveRoleLabel,
    layoutOverride,
    state.warehouses,
    activeTab,
    pendingOfflineCount,
    sqlSync.pendingCount,
    sqlSync.lastSyncAt,
    cloudSync.pendingCount,
    cloudSync.lastSyncAt,
    flushSqlOutboxNow,
    flushCloudOutboxNow,
    notify,
    handleLogout,
  ]);

  // Mount real WebSocket multi-user control & offline reconnect sync engine
  useEffect(() => {
    if (!signedInUser?.id) return;

    const flushAllQueues = async (reasonTitle: string) => {
      const snap = networkBridgeRef.current;
      let totalFlushed = 0;
      try {
        const sqlRes = await snap.flushSqlOutboxNow();
        totalFlushed += sqlRes.flushed;
      } catch {
        // ignore
      }
      try {
        const cloudRes = await snap.flushCloudOutboxNow();
        totalFlushed += cloudRes.flushed;
      } catch {
        // ignore
      }
      if (totalFlushed > 0) {
        bufferOfflineNetworkEvent({
          userFullName: snap.userFullName,
          kind: 'offline_queue_flushed',
          severity: 'ok',
          title: reasonTitle,
          detail: `${totalFlushed} عملیات ذخیره‌شده در صف آفلاین با موفقیت به سرور ارسال شد.`,
          pendingOps: 0,
        });
        snap.notify(`${toPersianDigits(totalFlushed)} عملیات صف آفلاین پس از اتصال ارسال شد.`, 'success');
      }
    };

    const client = new NetworkControlClient({
      getHeartbeat: () => {
        const b = networkBridgeRef.current;
        return {
          userId: b.userId,
          userFullName: b.userFullName,
          roleLabel: b.roleLabel,
          deviceMode: b.deviceMode,
          branchName: b.branchName,
          activeTab: b.activeTab,
          pendingOfflineOps: b.pendingOfflineCount + b.sqlPendingCount + b.cloudPendingCount,
          sqlPendingCount: b.sqlPendingCount,
          offlineInvoicesCount: b.pendingOfflineCount,
          cloudPendingCount: b.cloudPendingCount,
          lastSyncAt: b.lastSyncAt,
        };
      },
      onStatusChange: (next) => {
        setNetworkState((prev) => ({ ...prev, ...next }));
      },
      onCommand: (cmd) => {
        const b = networkBridgeRef.current;
        if (cmd.command === 'force_sync') {
          void flushAllQueues('همگام‌سازی اجباری با دستور مدیر');
          b.notify('دستور همگام‌سازی اجباری از اتاق کنترل اجرا شد.', 'info');
        } else if (cmd.command === 'force_logout') {
          b.notify('جلسه کاربری شما توسط مدیر شبکه پایان یافت.', 'error');
          void b.handleLogout();
        } else if (cmd.command === 'message') {
          setAdminAlertModal(cmd);
        } else if (cmd.command === 'lock') {
          setNetworkState((prev) => ({
            ...prev,
            stationStatus: 'locked',
            lockReason: cmd.reason || 'این سیستم موقتاً توسط مدیر شبکه قفل شده است.',
          }));
        } else if (cmd.command === 'block') {
          setNetworkState((prev) => ({
            ...prev,
            stationStatus: 'blocked',
            lockReason: cmd.reason || 'دسترسی این کلاینت به شبکه مسدود شده است.',
          }));
        } else if (cmd.command === 'force_readonly') {
          setNetworkState((prev) => ({
            ...prev,
            stationStatus: 'readonly',
            lockReason: cmd.reason || 'حالت فقط‌خواندنی توسط مدیر فعال شد.',
          }));
          b.notify('حالت فقط‌خواندنی توسط مدیر شبکه فعال شد.', 'info');
        } else if (cmd.command === 'unlock' || cmd.command === 'unblock' || cmd.command === 'allow_write') {
          setNetworkState((prev) => ({ ...prev, stationStatus: 'active', lockReason: undefined }));
          b.notify('محدودیت این سیستم توسط مدیر شبکه برداشته شد.', 'success');
        }
      },
      onReconnect: () => {
        void flushAllQueues('ارسال خودکار صف آفلاین پس از اتصال مجدد');
        void offlineCoordinator.flushPending().then(async () => {
          const c = await offlineCoordinator.getCounts();
          setOfflineQueueCounts({ pending: c.pending + c.syncing, rejected: c.rejected, sent: c.sent });
        });
      },
      onDataChanged: (event) => {
        const b = networkBridgeRef.current;
        void offlineCoordinator.refreshCatalogCache().catch(() => undefined);
        if (event.entityType === 'invoice') {
          b.notify(
            event.officialNumber
              ? `به‌روزرسانی زنده: فاکتور ${event.officialNumber} توسط کاربر دیگر ثبت شد.`
              : 'به‌روزرسانی زنده: اطلاعات از سرور همگام شد.',
            'info'
          );
        }
      },
    });

    networkClientRef.current = client;
    client.start();

    // Register client workstation on server & start periodic server+SQL health polling
    const clientId = getOrCreateClientId();
    const registerClient = () => {
      void fetch('/api/clients/register', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          clientId,
          stationName: getClientStationName(),
          deviceMode: (layoutOverride ?? signedInUser?.deviceMode ?? 'desktop') as 'desktop' | 'mobile',
        }),
      }).catch(() => undefined);
    };

    const runHealthCheck = async () => {
      const health = await offlineCoordinator.checkHealth();
      setOfflineHealth(health);
      const isOnlineNow = health.serverUp && health.dbConnected;
      if (isOnlineNow && !prevOnlineRef.current) {
        registerClient();
        const res = await offlineCoordinator.flushPending();
        if (res.sent.length > 0 || res.rejected.length > 0) {
          void offlineCoordinator.refreshCatalogCache().catch(() => undefined);
        } else {
          void offlineCoordinator.refreshCatalogCache().catch(() => undefined);
        }
      }
      prevOnlineRef.current = isOnlineNow;
      const counts = await offlineCoordinator.getCounts().catch(() => null);
      if (counts) {
        setOfflineQueueCounts({
          pending: counts.pending + counts.syncing,
          rejected: counts.rejected,
          sent: counts.sent,
        });
      }
    };

    void runHealthCheck();
    const healthTimer = window.setInterval(() => {
      void runHealthCheck();
    }, 12_000);
    const handleHealthRefresh = () => {
      void runHealthCheck();
    };
    window.addEventListener(SQL_STATUS_CHANGED_EVENT, handleHealthRefresh);
    window.addEventListener('mizan:outboxes-cleared', handleHealthRefresh);

    return () => {
      window.clearInterval(healthTimer);
      window.removeEventListener(SQL_STATUS_CHANGED_EVENT, handleHealthRefresh);
      window.removeEventListener('mizan:outboxes-cleared', handleHealthRefresh);
      client.stop();
      networkClientRef.current = null;
    };
  }, [signedInUser?.id, offlineCoordinator]);

  const isMasterChildActive = MASTER_DATA_IDS.has(activeTab);
  const isFinanceChildActive = FINANCE_IDS.has(activeTab);

  const effectiveUpdateRepo =
    state.settings.githubUpdateRepo?.trim() || DEFAULT_GITHUB_UPDATE_REPO;
  const effectiveUpdateBranch =
    state.settings.githubUpdateBranch?.trim() || DEFAULT_GITHUB_UPDATE_BRANCH;
  const effectiveCurrentVersion = state.settings.appVersion?.trim() || '1.0.0';
  const effectiveLastInstalledTag =
    state.settings.lastInstalledReleaseTag?.trim() || effectiveCurrentVersion;

  const markSplashFinished = (result: UpdateStatusResponse | null) => {
    setStartupUpdateResult(result);
    try {
      sessionStorage.setItem('mizan_startup_splash_done', '1');
    } catch {
      // ignore storage restrictions
    }
    setSplashDone(true);
  };

  // Startup loading splash with live version comparison against mehdidarvishpour-tech/mizan
  if (!splashDone) {
    return (
      <StartupSplashScreen
        storeName={state.settings.storeName}
        currentVersion={effectiveCurrentVersion}
        lastInstalledTag={effectiveLastInstalledTag}
        repo={effectiveUpdateRepo}
        branch={effectiveUpdateBranch}
        onContinue={(res) => {
          markSplashFinished(res);
        }}
        onConfirmUpdate={(res) => {
          triggerOpenUpdateModal(res);
          markSplashFinished(res);
          if (!signedInUser || !effectiveUser || !effectivePermissions) {
            setShowLoginForm(true);
          }
        }}
      />
    );
  }

  // Gate signed-out visitors with the professional landing page -> login view flow
  if (!signedInUser || !effectiveUser || !effectivePermissions) {
    if (!showLoginForm) {
      return (
        <LandingPageView
          storeName={state.settings.storeName}
          currentVersion={effectiveCurrentVersion}
          lastInstalledTag={effectiveLastInstalledTag}
          repo={effectiveUpdateRepo}
          branch={effectiveUpdateBranch}
          initialUpdateCheck={startupUpdateResult}
          onEnterLogin={() => setShowLoginForm(true)}
          onConfirmUpdate={(res) => {
            triggerOpenUpdateModal(res);
            setShowLoginForm(true);
          }}
        />
      );
    }
    return (
      <LoginView
        storeName={state.settings.storeName}
        logoUrl={state.settings.showLogoInSystem !== false ? state.settings.storeLogoUrl : undefined}
        users={state.users}
        userGroups={state.userGroups}
        onAuthenticated={handleAuthenticated}
        onCreateInitialUser={createInitialSetupUser}
        onBackToLanding={() => setShowLoginForm(false)}
      />
    );
  }

  const orderedPrimaryMap = new Map(PRIMARY_NAV_ITEMS.map((i) => [i.id, i]));
  const visiblePrimaryItems = sidebarOrder.primaryOrder
    .map((id) => orderedPrimaryMap.get(id))
    .filter((item): item is NavItem => Boolean(item) && canAccessTab(item!.id, effectivePermissions));
  const canSeeTreasury = canAccessTab('treasury', effectivePermissions);
  const canSeeJournal = canAccessTab('journal_vouchers', effectivePermissions);
  const canSeeDocumentCartable = canAccessTab('document_cartable', effectivePermissions);
  const canSeeDocumentFlow = canAccessTab('document_flow', effectivePermissions);
  const canSeeCashierControl = canAccessTab('cashier_control', effectivePermissions);
  const canSeeChecks = canAccessTab('checks', effectivePermissions);
  const showFinanceGroup =
    canSeeTreasury ||
    canSeeJournal ||
    canSeeDocumentCartable ||
    canSeeDocumentFlow ||
    canSeeCashierControl ||
    canSeeChecks;
  const visibleReportItems = REPORT_SUB_ITEMS.filter((sub) =>
    allowedReportCategories.includes(sub.id)
  );
  const showReportsGroup = visibleReportItems.length > 0;
  const orderedMasterMap = new Map(MASTER_DATA_ITEMS.map((i) => [i.id, i]));
  const visibleMasterItems = sidebarOrder.masterOrder
    .map((id) => orderedMasterMap.get(id))
    .filter((sub): sub is NavItem => Boolean(sub) && canAccessTab(sub!.id, effectivePermissions));
  const showMasterGroup = visibleMasterItems.length > 0;
  const canManageBackups = effectiveIsAdmin || effectivePermissions.settings_manage;

  const canRunPrimaryAction = (() => {
    switch (activeTab) {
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

  const sectionDragWrapper = (
    secId: SidebarSectionId,
    idx: number,
    secLabel: string,
    children: React.ReactNode
  ) => (
    <div
      key={secId}
      draggable={sidebarEditMode}
      onDragStart={(e) => {
        if (!sidebarEditMode || draggingNavItem) return;
        e.stopPropagation();
        setDraggingNavSection(secId);
      }}
      onDragOver={(e) => {
        if (!sidebarEditMode || !draggingNavSection || draggingNavItem) return;
        e.preventDefault();
      }}
      onDrop={(e) => {
        if (!sidebarEditMode || !draggingNavSection || draggingNavItem) return;
        e.preventDefault();
        reorderSidebarSection(draggingNavSection, secId);
        setDraggingNavSection(null);
      }}
      onDragEnd={() => setDraggingNavSection(null)}
      className={`${idx > 0 ? 'pt-2 mt-2 border-t border-slate-100' : ''} ${
        sidebarEditMode ? 'rounded-lg border border-dashed border-teal-300 bg-teal-50/20 p-1.5' : ''
      }`}
    >
      {sidebarEditMode && (
        <div className="flex items-center justify-between gap-1 px-2 py-1 mb-1 text-[10px] font-bold text-teal-800 bg-teal-50 rounded cursor-grab active:cursor-grabbing">
          <span className="inline-flex items-center gap-1 truncate">
            <GripVertical className="w-3 h-3 shrink-0" />
            <span>{secLabel}</span>
          </span>
          <span className="inline-flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => moveSidebarSection(secId, -1)}
              disabled={idx === 0}
              className="p-0.5 hover:bg-teal-100 rounded disabled:opacity-30"
              title="انتقال گروه به بالا"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => moveSidebarSection(secId, 1)}
              disabled={idx === sidebarOrder.sections.length - 1}
              className="p-0.5 hover:bg-teal-100 rounded disabled:opacity-30"
              title="انتقال گروه به پایین"
            >
              <ArrowDown className="w-3 h-3" />
            </button>
          </span>
        </div>
      )}
      {children}
    </div>
  );

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-l border-slate-200">
      {/* Brand Header */}
      <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => {
            navigateToTab('dashboard');
            setMobileNavOpen(false);
          }}
          className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap min-w-0"
        >
          {state.settings.storeLogoUrl && state.settings.showLogoInSystem !== false && (
            <img
              src={state.settings.storeLogoUrl}
              alt={state.settings.storeName}
              className="h-7 w-7 rounded object-contain shrink-0"
            />
          )}
          <span className="truncate">میزان</span>
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSidebarEditMode((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
              sidebarEditMode
                ? 'bg-teal-700 text-white'
                : 'text-slate-500 hover:text-teal-800 hover:bg-slate-100'
            }`}
            title="تغییر چیدمان و ترتیب منوها"
          >
            {sidebarEditMode ? (
              <>
                <Check className="w-3 h-3" />
                <span>اتمام</span>
              </>
            ) : (
              <>
                <ListOrdered className="w-3.5 h-3.5" />
                <span>چیدمان</span>
              </>
            )}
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
      </div>

      {sidebarEditMode && (
        <div className="px-3 py-2 bg-teal-50/70 border-b border-teal-100 flex items-center justify-between gap-2 text-[11px] text-teal-900 shrink-0">
          <span>منوها را بکشید یا با فلش جابه‌جا کنید.</span>
          <button
            type="button"
            onClick={() =>
              persistSidebarOrder({
                sections: DEFAULT_SIDEBAR_SECTIONS,
                primaryOrder: PRIMARY_NAV_ITEMS.map((i) => i.id),
                masterOrder: MASTER_DATA_ITEMS.map((i) => i.id),
              })
            }
            className="font-bold underline shrink-0"
          >
            پیش‌فرض
          </button>
        </div>
      )}

      {/* Reorderable Navigation Links (Filtered by Role & Permissions) */}
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="منوی اصلی نرم‌افزار">
        {sidebarOrder.sections.map((secId, secIdx) => {
          if (secId === 'primary') {
            return sectionDragWrapper(
              'primary',
              secIdx,
              'منوی عملیات اصلی',
              <div className="space-y-0.5">
                {visiblePrimaryItems.map((item, itemIdx) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  const showPendingBadge = item.id === 'offline_pos' && pendingOfflineCount > 0;
                  const urgentReminderSummary =
                    item.id === 'reminders'
                      ? getDashboardVisibleReminders(
                          state.reminders ?? [],
                          state.settings.reminderDashboardSettings,
                          Date.now()
                        )
                      : null;
                  const urgentReminderCount = urgentReminderSummary
                    ? urgentReminderSummary.overdueCount + urgentReminderSummary.todayOrSoonCount
                    : 0;
                  const showReminderBadge = item.id === 'reminders' && urgentReminderCount > 0;
                  return (
                    <div
                      key={item.id}
                      draggable={sidebarEditMode}
                      onDragStart={(e) => {
                        if (!sidebarEditMode) return;
                        e.stopPropagation();
                        setDraggingNavItem({ group: 'primary', id: item.id });
                      }}
                      onDragOver={(e) => {
                        if (!sidebarEditMode || !draggingNavItem || draggingNavItem.group !== 'primary') return;
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onDrop={(e) => {
                        if (!sidebarEditMode || !draggingNavItem || draggingNavItem.group !== 'primary') return;
                        e.preventDefault();
                        e.stopPropagation();
                        reorderSidebarItem('primary', draggingNavItem.id, item.id);
                        setDraggingNavItem(null);
                      }}
                      onDragEnd={() => setDraggingNavItem(null)}
                      className="flex items-center gap-1"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (sidebarEditMode) return;
                          navigateToTab(item.id);
                          setMobileNavOpen(false);
                        }}
                        className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-teal-50 text-teal-800 font-semibold'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {sidebarEditMode ? (
                            <GripVertical className="w-3.5 h-3.5 text-teal-600 shrink-0 cursor-grab" />
                          ) : (
                            <Icon
                              className={`w-4 h-4 shrink-0 ${isActive ? 'text-teal-700' : 'text-slate-400'}`}
                            />
                          )}
                          <span className="truncate">{item.label}</span>
                        </span>
                        {showPendingBadge && !sidebarEditMode && (
                          <span className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 tabular-nums leading-none shrink-0">
                            {toPersianDigits(pendingOfflineCount)}
                          </span>
                        )}
                        {showReminderBadge && !sidebarEditMode && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums leading-none shrink-0 ${
                              (urgentReminderSummary?.overdueCount ?? 0) > 0
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {toPersianDigits(urgentReminderCount)}
                          </span>
                        )}
                      </button>
                      {sidebarEditMode && (
                        <div className="flex items-center shrink-0">
                          <button
                            type="button"
                            onClick={() => moveSidebarItem('primary', item.id, -1)}
                            disabled={itemIdx === 0}
                            className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveSidebarItem('primary', item.id, 1)}
                            disabled={itemIdx === visiblePrimaryItems.length - 1}
                            className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          }

          if (secId === 'finance' && showFinanceGroup) {
            return sectionDragWrapper(
              'finance',
              secIdx,
              'مالی و حسابداری',
              <>
                <button
                  type="button"
                  onClick={() => setFinanceMenuOpen((open) => !open)}
                  aria-expanded={financeMenuOpen}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isFinanceChildActive
                      ? 'text-teal-800 bg-teal-50/60 font-semibold'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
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
                          navigateToTab('treasury');
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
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
                          navigateToTab('journal_vouchers');
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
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

                    {canSeeDocumentCartable && (
                      <button
                        type="button"
                        onClick={() => {
                          navigateToTab('document_cartable');
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                          activeTab === 'document_cartable'
                            ? 'bg-teal-50 text-teal-800 font-semibold'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <ClipboardCheck
                          className={`w-4 h-4 shrink-0 ${
                            activeTab === 'document_cartable' ? 'text-teal-700' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">کارتابل اسناد و تأیید</span>
                      </button>
                    )}

                    {canSeeDocumentFlow && (
                      <button
                        type="button"
                        onClick={() => {
                          navigateToTab('document_flow');
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                          activeTab === 'document_flow'
                            ? 'bg-teal-50 text-teal-800 font-semibold'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <FileCheck2
                          className={`w-4 h-4 shrink-0 ${
                            activeTab === 'document_flow' ? 'text-teal-700' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">کنترل روند اسناد</span>
                      </button>
                    )}

                    {canSeeCashierControl && (
                      <button
                        type="button"
                        onClick={() => {
                          navigateToTab('cashier_control');
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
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
                          className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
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
                              const isSubActive =
                                activeTabEntry.view === 'checks' &&
                                (activeTabEntry.checkTab ?? activeCheckTab) === sub.id;
                              return (
                                <button
                                  key={sub.id}
                                  type="button"
                                  onClick={() => {
                                    openCheckSubTab(sub.id);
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
              </>
            );
          }

          if (secId === 'reports' && showReportsGroup) {
            return sectionDragWrapper(
              'reports',
              secIdx,
              'گزارشات',
              <>
                <button
                  type="button"
                  onClick={() => setReportsMenuOpen((open) => !open)}
                  aria-expanded={reportsMenuOpen}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    activeTab === 'reports'
                      ? 'text-teal-800 bg-teal-50/60 font-semibold'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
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
                      const isSubActive =
                        activeTabEntry.view === 'reports' &&
                        !activeTabEntry.reportId &&
                        (activeTabEntry.reportCategory ?? activeReportCategory) === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => {
                            openReportCategoryTab(sub.id);
                            setMobileNavOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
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
              </>
            );
          }

          if (secId === 'master' && showMasterGroup) {
            return sectionDragWrapper(
              'master',
              secIdx,
              'اطلاعات اولیه و تعاریف',
              <>
                <button
                  type="button"
                  onClick={() => setMasterMenuOpen((open) => !open)}
                  aria-expanded={masterMenuOpen}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isMasterChildActive
                      ? 'text-teal-800 bg-teal-50/60 font-semibold'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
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
                    {visibleMasterItems.map((sub, subIdx) => {
                      const SubIcon = sub.icon;
                      const isSubActive = activeTab === sub.id;
                      return (
                        <div
                          key={sub.id}
                          draggable={sidebarEditMode}
                          onDragStart={(e) => {
                            if (!sidebarEditMode) return;
                            e.stopPropagation();
                            setDraggingNavItem({ group: 'master', id: sub.id });
                          }}
                          onDragOver={(e) => {
                            if (!sidebarEditMode || !draggingNavItem || draggingNavItem.group !== 'master') return;
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onDrop={(e) => {
                            if (!sidebarEditMode || !draggingNavItem || draggingNavItem.group !== 'master') return;
                            e.preventDefault();
                            e.stopPropagation();
                            reorderSidebarItem('master', draggingNavItem.id, sub.id);
                            setDraggingNavItem(null);
                          }}
                          onDragEnd={() => setDraggingNavItem(null)}
                          className="flex items-center gap-1"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (sidebarEditMode) return;
                              navigateToTab(sub.id);
                              setMobileNavOpen(false);
                            }}
                            className={`flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                              isSubActive
                                ? 'bg-teal-50 text-teal-800 font-semibold'
                                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            {sidebarEditMode ? (
                              <GripVertical className="w-3.5 h-3.5 text-teal-600 shrink-0 cursor-grab" />
                            ) : (
                              <SubIcon
                                className={`w-4 h-4 shrink-0 ${
                                  isSubActive ? 'text-teal-700' : 'text-slate-400'
                                }`}
                              />
                            )}
                            <span className="truncate">{sub.label}</span>
                          </button>
                          {sidebarEditMode && (
                            <div className="flex items-center shrink-0">
                              <button
                                type="button"
                                onClick={() => moveSidebarItem('master', sub.id, -1)}
                                disabled={subIdx === 0}
                                className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveSidebarItem('master', sub.id, 1)}
                                disabled={subIdx === visibleMasterItems.length - 1}
                                className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            );
          }

          return null;
        })}
      </nav>

      {/* Clean Minimal Sidebar Footer (system/user/sync/backup moved to bottom status bar) */}
      <div className="p-3 border-t border-slate-200 space-y-2 shrink-0">
        <PWAInstallButton variant="sidebar" />
        <button
          type="button"
          onClick={() => void requestLogout()}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold text-slate-600 hover:text-red-700 bg-slate-50 hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded-lg transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>خروج از حساب کاربری</span>
        </button>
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
                  ? activeTabEntry.label || PAGE_TITLES.checks
                  : activeTab === 'reports'
                    ? activeTabEntry.reportId
                      ? activeTabEntry.label
                      : REPORT_SUB_ITEMS.find(
                          (i) => i.id === (activeTabEntry.reportCategory ?? activeReportCategory)
                        )?.label ?? PAGE_TITLES.reports
                    : PAGE_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <LiveClockBadge variant="header" showDate />
            <button
              type="button"
              onClick={() => navigateToTab('user_guide')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'user_guide'
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-teal-50/80 text-teal-800 border-teal-200 hover:bg-teal-100'
              }`}
              title="راهنمای تصویری و آموزش تمام بخش‌های برنامه"
              aria-label="راهنمای تصویری برنامه"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span className="hidden md:inline">راهنمای تصویری</span>
            </button>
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
                  setSettingsJumpKey((k) => k + 1);
                  navigateToTab('settings');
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
                        : 'bg-emerald-50 text-emerald-800 border-emerald-400 hover:bg-emerald-100'
                  : cloudSync.mode === 'offline' || cloudSync.mode === 'pending'
                    ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                    : cloudSync.mode === 'error'
                      ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                      : cloudSync.mode === 'synced'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                        : cloudSync.mode === 'syncing' || cloudSync.mode === 'connecting'
                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
              title={
                sqlSync.connected
                  ? `متصل به دیتابیس SQL (${sqlSync.databaseName || ''}${sqlSync.serverName ? ` — ${sqlSync.serverName}` : ''})`
                  : 'وضعیت اتصال به دیتابیس سرور و صف همگام‌سازی آفلاین'
              }
            >
              {sqlSync.connected ? (
                sqlSync.isSyncing ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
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
                        : 'SQL متصل'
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
            <button
              type="button"
              onClick={() => {
                setOfflineModalTab('queue');
                setOfflineModalOpen(true);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                offlineHealth.connectivity === 'syncing'
                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                  : offlineHealth.connectivity === 'offline'
                    ? 'bg-amber-50 text-amber-900 border-amber-200'
                    : offlineQueueCounts.rejected > 0
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
              title="صف آفلاین کلاینت و تنظیمات شبکه سرور"
            >
              {offlineHealth.connectivity === 'syncing' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : offlineHealth.connectivity === 'offline' ? (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Wifi className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              )}
              <span className="hidden lg:inline tabular-nums">
                {offlineHealth.connectivity === 'syncing'
                  ? 'در حال ارسال'
                  : offlineHealth.connectivity === 'offline'
                    ? 'آفلاین'
                    : 'آنلاین'}
                {offlineQueueCounts.pending + offlineQueueCounts.rejected > 0
                  ? ` (${toPersianDigits(offlineQueueCounts.pending + offlineQueueCounts.rejected)})`
                  : ''}
              </span>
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
          connectivity={offlineHealth.connectivity}
          serverUp={offlineHealth.serverUp}
          dbConnected={offlineHealth.dbConnected}
          queuePendingCount={offlineQueueCounts.pending}
          queueRejectedCount={offlineQueueCounts.rejected}
          onOpenOfflineView={() => navigateToTab('offline_pos')}
          onOpenOfflineQueue={() => {
            setOfflineModalTab('queue');
            setOfflineModalOpen(true);
          }}
          onOpenServerSync={() => {
            if (sqlSync.connected && canAccessTab('settings', effectivePermissions)) {
              setSettingsInitialTab('sql_database');
              setSettingsJumpKey((k) => k + 1);
              navigateToTab('settings');
            } else {
              setServerSyncModalOpen(true);
            }
          }}
        />

        <AppUpdateBannerAndModal />

        {!tabLock.isEditor && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 no-print">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="font-semibold">
                این برنامه هم‌زمان در یک تب دیگر باز است — این تب فقط‌خواندنی است تا اطلاعات تداخل نکنند.
              </span>
            </div>
            <button
              type="button"
              onClick={tabLock.takeOver}
              className="px-3 py-1 bg-white border border-amber-300 rounded-md font-bold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              انتقال اجازه ویرایش به این تب
            </button>
          </div>
        )}

        {networkState.stationStatus === 'readonly' && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900 no-print">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="truncate font-semibold">
                حالت فقط‌خواندنی توسط مدیر شبکه فعال شده است: {networkState.lockReason || 'امکان بررسی و گزارش‌گیری برقرار است.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => networkClientRef.current?.sendHeartbeatNow()}
              className="px-2.5 py-1 bg-white border border-amber-300 rounded-md font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              بررسی مجدد
            </button>
          </div>
        )}

        <WorkspaceTabsBar
          openTabs={openTabs}
          activeTabKey={activeTabEntry.key}
          tabMeta={TAB_META}
          onSelect={(key) => setActiveTabKey(key)}
          onClose={handleCloseTab}
          onCloseOthers={handleCloseOtherTabs}
          onReorder={handleReorderTabs}
          isMobileLayout={isMobileUserLayout}
          dirtyTabKeys={dirtyTabKeys}
        />

        {!recoveryModalOpen && savedDraftsCount > 0 && (
          <CrashRecoveryBanner
            count={savedDraftsCount}
            onOpenModal={() => {
              if (pendingRecovery) setRecoveryModalOpen(true);
              else openRecoveryModalFromStoredDrafts();
            }}
          />
        )}

        {(() => {
          const pendingDelCount = pendingDeletions.filter((r) => r.status === 'pending_approval').length;
          if (pendingDelCount <= 0) return null;
          return (
            <div className="bg-rose-50 border-b border-rose-200 px-4 sm:px-6 lg:px-8 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-950">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                <span>
                  {toPersianDigits(pendingDelCount)} عملیات در مرحله اول حذف (مخفی از فهرست‌های فعال) در انتظار تأیید نهایی مدیریت است.
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigateToTab('deletion_approvals')}
                className="px-3 py-1 rounded-md bg-rose-700 hover:bg-rose-800 text-white font-semibold transition-colors shrink-0"
              >
                بررسی و تأیید حذف‌ها
              </button>
            </div>
          );
        })()}

        {activeDbId !== 'main' && (
          <div className="bg-amber-50 border-b border-amber-300 px-4 sm:px-6 lg:px-8 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
            <div className="flex items-center gap-2 font-semibold">
              <Database className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                شما هم‌اکنون در «بانک دوم (مالیاتی / اصلاحی): {activeDbMeta?.name || activeDbId}» هستید — تمام تغییرات مجزا ذخیره می‌شوند و هیچ اثری روی بانک اصلی و SQL Server ندارند.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => navigateToTab('secondary_db')}
                className="px-2.5 py-1 rounded-md border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-medium transition-colors"
              >
                مدیریت بانک دوم
              </button>
              <button
                type="button"
                onClick={() => switchToDatabase('main')}
                className="px-3 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold transition-colors"
              >
                بازگشت به بانک اصلی
              </button>
            </div>
          </div>
        )}

        {/* Keep-Alive Open Tab Viewports (each report & subpage runs in its own isolated tab) */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {openTabs.map((tabItem) => {
            const isTabVisible = activeTabEntry.key === tabItem.key;
            let content: React.ReactNode = null;
            switch (tabItem.view) {
              case 'dashboard':
                content = (
                  <DashboardView
                    currentUser={effectiveUser}
                    roleLabel={effectiveRoleLabel}
                    isAdmin={effectiveIsAdmin}
                    permissions={effectivePermissions}
                    onNavigate={navigateToTab}
                    onRestockProduct={handleRestockProduct}
                    onQuickTransaction={handleQuickTransaction}
                    onOpenBackup={canManageBackups ? () => setBackupModalOpen(true) : undefined}
                  />
                );
                break;
              case 'sales':
                content = (
                  <InvoicesView
                    invoiceType="sale"
                    externalOpenCreate={triggerSaleCreate}
                    onExternalCreateHandled={() => setTriggerSaleCreate(false)}
                    onQuickTransaction={handleQuickTransaction}
                    offlineCoordinator={offlineCoordinator}
                  />
                );
                break;
              case 'offline_pos':
                content = <OfflineSalesView offlineCoordinator={offlineCoordinator} />;
                break;
              case 'purchases':
                content = (
                  <InvoicesView
                    invoiceType="purchase"
                    externalOpenCreate={triggerPurchaseCreate}
                    preselectedProductId={restockProductId}
                    onExternalCreateHandled={() => {
                      setTriggerPurchaseCreate(false);
                      setRestockProductId(null);
                    }}
                    onQuickTransaction={handleQuickTransaction}
                    offlineCoordinator={offlineCoordinator}
                  />
                );
                break;
              case 'inventory':
                content = (
                  <InventoryView
                    onRestockProduct={handleRestockProduct}
                    externalOpenCreate={triggerProductCreate}
                    onExternalCreateHandled={() => setTriggerProductCreate(false)}
                  />
                );
                break;
              case 'treasury':
                content = (
                  <TreasuryView
                    prefillRequest={prefillTx}
                    onPrefillHandled={() => setPrefillTx(null)}
                  />
                );
                break;
              case 'journal_vouchers':
                content = (
                  <JournalVouchersView
                    offlineCoordinator={offlineCoordinator}
                    isAdmin={effectiveIsAdmin}
                  />
                );
                break;
              case 'document_cartable':
                content = (
                  <DocumentCartableView
                    onNavigate={navigateToTab}
                    isAdmin={effectiveIsAdmin}
                  />
                );
                break;
              case 'user_guide':
                content = (
                  <AppUserGuideView
                    onNavigate={navigateToTab}
                    permissions={effectivePermissions}
                  />
                );
                break;
              case 'document_flow':
                content = (
                  <DocumentFlowControlView
                    isAdmin={effectiveIsAdmin}
                    currentUserName={effectiveUser.fullName}
                  />
                );
                break;
              case 'cashier_control':
                content = (
                  <CashierControlView
                    currentUser={effectiveUser}
                    isAdmin={effectiveIsAdmin}
                    permissions={effectivePermissions}
                  />
                );
                break;
              case 'reports':
                content = (
                  <ReportsView
                    activeCategory={tabItem.reportCategory ?? activeReportCategory}
                    onCategoryChange={(cat) => openReportCategoryTab(cat)}
                    allowedCategories={allowedReportCategories}
                    lockedReportId={tabItem.reportId}
                    onOpenReportInNewTab={openSingleReportTab}
                  />
                );
                break;
              case 'contacts':
                content = (
                  <ContactsView
                    onQuickTransaction={handleQuickTransaction}
                    externalOpenCreate={triggerContactCreate}
                    onExternalCreateHandled={() => setTriggerContactCreate(false)}
                  />
                );
                break;
              case 'master_overview':
                content = <MasterDataOverviewView onNavigate={navigateToTab} />;
                break;
              case 'settings':
                content = (
                  <SettingsView
                    key={`${settingsInitialTab}-${settingsJumpKey}`}
                    initialTab={settingsInitialTab}
                    onOpenBackupModal={() => setBackupModalOpen(true)}
                    onNavigate={navigateToTab}
                  />
                );
                break;
              case 'accounting_coding':
                content = (
                  <AccountingCodingView
                    externalOpenCreate={triggerAccountCreate}
                    onExternalCreateHandled={() => setTriggerAccountCreate(false)}
                  />
                );
                break;
              case 'warehouses':
                content = (
                  <WarehousesView
                    externalOpenCreate={triggerWarehouseCreate}
                    onExternalCreateHandled={() => setTriggerWarehouseCreate(false)}
                  />
                );
                break;
              case 'users':
                content = (
                  <UsersView
                    externalOpenCreate={triggerUserCreate}
                    onExternalCreateHandled={() => setTriggerUserCreate(false)}
                  />
                );
                break;
              case 'checks':
                content = (
                  <ChecksView
                    initialTab={tabItem.checkTab ?? activeCheckTab}
                    onTabChange={(nextCheck) => {
                      setActiveCheckTab(nextCheck);
                      setOpenTabs((prev) =>
                        prev.map((t) =>
                          t.key === tabItem.key
                            ? {
                                ...t,
                                checkTab: nextCheck,
                                label:
                                  CHECK_SUB_ITEMS.find((s) => s.id === nextCheck)?.label ?? t.label,
                              }
                            : t
                        )
                      );
                    }}
                    externalOpenCreate={triggerCheckCreate}
                    onExternalCreateHandled={() => setTriggerCheckCreate(false)}
                  />
                );
                break;
              case 'opening_balances':
                content = <OpeningBalancesView />;
                break;
              case 'system_control':
                content = (
                  <SystemControlRoomView
                    onNavigate={navigateToTab}
                    onOpenBackup={() => setBackupModalOpen(true)}
                    onOpenServerSync={() => setServerSyncModalOpen(true)}
                  />
                );
                break;
              case 'stocktaking':
                content = <StocktakingAndVouchersView onNavigate={navigateToTab} />;
                break;
              case 'labels_studio':
                content = <LabelsAndTagsStudioView />;
                break;
              case 'industry_modules':
                content = <IndustryModulesView onNavigate={navigateToTab} />;
                break;
              case 'voucher_coding':
                content = <VoucherCodingSettingsView />;
                break;
              case 'wordpress_store':
                content = <WordPressStoreView />;
                break;
              case 'bot_integration':
                content = <BotIntegrationView isAdmin={effectiveIsAdmin} />;
                break;
              case 'reminders':
                content = <RemindersView operatorName={effectiveUser.fullName} />;
                break;
              case 'enterprise_governance':
                content = <EnterpriseGovernanceView isAdmin={effectiveIsAdmin} />;
                break;
              case 'secondary_db':
                content = <SecondaryDatabaseView />;
                break;
              case 'user_audit':
                content = <UserAuditMonitorView />;
                break;
              case 'deletion_approvals':
                content = <DeletionApprovalsView />;
                break;
              default:
                break;
            }
            return (
              <div
                key={tabItem.key}
                role="tabpanel"
                aria-hidden={!isTabVisible}
                className={isTabVisible ? 'block' : 'hidden'}
              >
                <TabKeyContext.Provider value={tabItem.key}>
                  {content}
                </TabKeyContext.Provider>
              </div>
            );
          })}
        </main>

        {/* Quiet Bottom Status Bar (Desktop) — user, role preview, branch, date, sync & backup */}
        {!isMobileUserLayout && (
          <footer className="sticky bottom-0 z-10 h-11 bg-white border-t border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 text-xs text-slate-600 no-print shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <span className="font-bold text-slate-800 truncate">{effectiveUser.fullName}</span>
              <span className="text-slate-300">|</span>
              <span className="truncate hidden sm:inline">{effectiveRoleLabel}</span>
              {realIsAdmin && state.users.filter((u) => u.isActive).length > 1 && (
                <select
                  value={previewUserId ?? ''}
                  onChange={(e) => setPreviewUserId(e.target.value || null)}
                  className="hidden md:block px-2 py-0.5 text-[11px] bg-slate-50 border border-slate-200 rounded text-slate-700"
                  aria-label="پیش‌نمایش دسترسی کاربر"
                >
                  <option value="">نمای مدیر</option>
                  {state.users
                    .filter((u) => u.isActive && u.id !== signedInUser.id)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        پیش‌نمایش: {u.fullName}
                      </option>
                    ))}
                </select>
              )}
              <span className="text-slate-300 hidden lg:inline">|</span>
              <span className="text-slate-500 hidden lg:inline truncate tabular-nums">
                شعبه/انبار فعال: {state.warehouses.find((w) => w.isDefault)?.name ?? state.warehouses[0]?.name ?? 'انبار مرکزی'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0 tabular-nums">
              <span
                className={`hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${
                  networkState.connected && networkState.transport !== 'offline'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-900 border-amber-200'
                }`}
                title={`نام سیستم: ${getClientStationName()}`}
              >
                {networkState.connected && networkState.transport !== 'offline' ? (
                  <>
                    <Wifi className="w-3 h-3" />
                    <span>
                      شبکه متصل
                      {networkState.latencyMs !== null ? ` · ${toPersianDigits(networkState.latencyMs)} ms` : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3" />
                    <span>آفلاین (ذخیره محلی)</span>
                  </>
                )}
              </span>
              <LiveClockBadge variant="footer" showDate />
              {canManageBackups && (
                <button
                  type="button"
                  onClick={() => setBackupModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap"
                  title="پشتیبان‌گیری ابری، محلی و SQL"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>پشتیبان‌گیری</span>
                </button>
              )}
            </div>
          </footer>
        )}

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
                  onClick={() => navigateToTab(item.id)}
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
                setSettingsJumpKey((k) => k + 1);
                navigateToTab('settings');
              }
            : undefined
        }
      />

      {/* Server Database Live Sync & Offline Outbox Modal */}
      <ServerSyncModal
        open={serverSyncModalOpen}
        onClose={() => setServerSyncModalOpen(false)}
      />

      {/* Instant Admin Broadcast / Station Message Modal */}
      {adminAlertModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-slate-900 font-bold text-sm">
                <MessageSquare className="w-4 h-4 text-teal-700" />
                <span>پیام فوری از مدیریت شبکه</span>
              </div>
              <button
                type="button"
                onClick={() => setAdminAlertModal(null)}
                className="p-1 text-slate-400 hover:text-slate-800 rounded"
                aria-label="بستن پیام"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-700">
              <p className="leading-6 whitespace-pre-wrap text-slate-900 font-medium">
                {adminAlertModal.message || adminAlertModal.reason || 'پیام سیستمی دریافت شد.'}
              </p>
              <div className="text-[11px] text-slate-500 tabular-nums">
                فرستنده: {adminAlertModal.issuedBy || 'مدیر سیستم'}
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setAdminAlertModal(null)}
                className="px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                متوجه شدم
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Station Lock / Block Overlay */}
      {(networkState.stationStatus === 'locked' || networkState.stationStatus === 'blocked') && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md w-full p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto">
              {networkState.stationStatus === 'blocked' ? (
                <ShieldAlert className="w-6 h-6 text-rose-700" />
              ) : (
                <Lock className="w-6 h-6 text-rose-700" />
              )}
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-extrabold text-slate-900">
                {networkState.stationStatus === 'blocked'
                  ? 'دسترسی این سیستم مسدود شده است'
                  : 'این سیستم موقتاً قفل شده است'}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {networkState.lockReason ||
                  'برای ادامه کار با مدیر شبکه یا اتاق کنترل داخلی تماس بگیرید.'}
              </p>
              <div className="text-[11px] text-slate-400 pt-1 tabular-nums">
                ایستگاه: {getClientStationName()}
              </div>
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => networkClientRef.current?.sendHeartbeatNow()}
                className="px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                بررسی مجدد وضعیت
              </button>
              <button
                type="button"
                onClick={() => void requestLogout()}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                خروج از حساب
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offline Queue & Server Network/Client Approval Modal */}
      {offlineModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOfflineModalOpen(false);
          }}
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOfflineModalTab('queue')}
                  className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                    offlineModalTab === 'queue'
                      ? 'bg-teal-800 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  صف آفلاین ({toPersianDigits(offlineQueueCounts.pending + offlineQueueCounts.rejected)})
                </button>
                {isAdminUser(effectiveUser, effectivePermissions) && (
                  <>
                    <button
                      type="button"
                      onClick={() => setOfflineModalTab('network')}
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                        offlineModalTab === 'network'
                          ? 'bg-teal-800 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      حالت شبکه و تأیید کلاینت‌ها
                    </button>
                    <button
                      type="button"
                      onClick={() => setOfflineModalTab('errors')}
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                        offlineModalTab === 'errors'
                          ? 'bg-rose-700 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      گزارش خطاها
                    </button>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setOfflineModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg"
                aria-label="بستن"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1 bg-slate-50/60">
              {offlineModalTab === 'queue' ? (
                <OfflineQueueView
                  coordinator={offlineCoordinator}
                  isAdmin={isAdminUser(effectiveUser, effectivePermissions)}
                  onQueueCountsChange={setOfflineQueueCounts}
                  onNotify={(message, type) => notify(message, type)}
                />
              ) : offlineModalTab === 'errors' ? (
                <ErrorLogsPanel />
              ) : (
                <ServerNetworkPanel />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Logout Warning Modal when Offline Queue has unsent/rejected items */}
      {logoutWarning.open && (
        <div
          className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
        >
          <div className="bg-white border border-amber-200 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-sm font-extrabold text-slate-900">
                  هشدار خروج با صف آفلاین ارسال‌نشده
                </h2>
                <p className="text-xs text-slate-600 leading-6">
                  در حال حاضر{' '}
                  <strong className="tabular-nums">
                    {toPersianDigits(logoutWarning.pendingCount)} مورد در انتظار ارسال
                  </strong>
                  {logoutWarning.rejectedCount > 0 && (
                    <>
                      {' '}و{' '}
                      <strong className="tabular-nums text-rose-700">
                        {toPersianDigits(logoutWarning.rejectedCount)} مورد ردشده
                      </strong>
                    </>
                  )}{' '}
                  در صف آفلاین این دستگاه وجود دارد. این موارد پس از خروج روی همین دستگاه محفوظ می‌مانند اما تا ورود و ارسال مجدد در دیتابیس سرور ثبت نمی‌شوند.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setLogoutWarning({ open: false, pendingCount: 0, rejectedCount: 0 });
                  setOfflineModalTab('queue');
                  setOfflineModalOpen(true);
                }}
                className="px-3.5 py-2 text-xs font-bold rounded-lg bg-teal-800 text-white hover:bg-teal-900"
              >
                مشاهده صف آفلاین
              </button>
              <button
                type="button"
                onClick={() =>
                  setLogoutWarning({ open: false, pendingCount: 0, rejectedCount: 0 })
                }
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100"
              >
                خروج با حفظ صف در دستگاه
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Save Before Closing Tab(s) when multiple tabs are open */}
      <TabCloseConfirmModal
        open={Boolean(tabCloseConfirm)}
        mode={tabCloseConfirm?.mode ?? 'single'}
        tabsToClose={tabCloseConfirm?.tabsToClose ?? []}
        dirtyForms={dirtyForms}
        onSaveAndClose={() => {
          if (tabCloseConfirm) executeTabClose(tabCloseConfirm.tabsToClose, true);
          setTabCloseConfirm(null);
        }}
        onDiscardAndClose={() => {
          if (tabCloseConfirm) executeTabClose(tabCloseConfirm.tabsToClose, false);
          setTabCloseConfirm(null);
        }}
        onCancel={() => setTabCloseConfirm(null)}
      />

      {/* Sudden Shutdown / Unsaved Drafts Crash Recovery Modal */}
      <CrashRecoveryModal
        open={recoveryModalOpen}
        recovery={pendingRecovery}
        onRestore={handleRestoreFromRecovery}
        onKeepForLater={() => setRecoveryModalOpen(false)}
        onDiscardAll={() => {
          dismissRecovery(true);
          notify('پیش‌نویس‌های حافظه موقت پاک‌سازی شدند.', 'info');
        }}
      />
    </div>
  );
};

export function App() {
  return (
    <StoreProvider>
      <CrashRecoveryProvider>
        <StoreWorkspace />
      </CrashRecoveryProvider>
    </StoreProvider>
  );
}

export default App;
