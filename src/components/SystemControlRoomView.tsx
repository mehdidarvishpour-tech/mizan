import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  Cpu,
  Database,
  Download,
  Gauge,
  HardDrive,
  Info,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  TerminalSquare,
  Trash2,
  Wifi,
  WifiOff,
  Wrench,
  Zap,
} from 'lucide-react';
import { SQL_COLLECTION_TABLES } from '../../shared/sqlSchema';
import { useStore } from '../context/StoreContext';
import type { ViewTab } from '../types/store';
import { formatJalaliDate, formatNumber, toPersianDigits } from '../utils/format';
import {
  type BenchmarkResult,
  type DiagnosticCategory,
  type DiagnosticIssue,
  type DiagnosticSeverity,
  type SaveDestination,
  clearDiagnosticLogs,
  clearTableSaveLogs,
  exportDiagnosticsJson,
  formatBytesFa,
  getTableSaveLogsSnapshot,
  runDiagnosticsBenchmark,
  runSystemDiagnostics,
  subscribeDiagnostics,
} from '../utils/systemDiagnostics';
import { DatabaseDiagnosticsRepairPanel } from './DatabaseDiagnosticsRepairPanel';
import { Modal } from './Modal';
import { NetworkClientsControlTab } from './NetworkClientsControlTab';

interface SystemControlRoomViewProps {
  onNavigate: (tab: ViewTab) => void;
  onOpenBackup: () => void;
  onOpenServerSync?: () => void;
}

type ControlTab = 'overview' | 'db_repair' | 'network' | 'tables' | 'storage' | 'integrity' | 'logs';

const CATEGORY_LABELS: Record<DiagnosticCategory, string> = {
  storage: 'ذخیره‌سازی و عدم ذخیره',
  performance: 'عملکرد و کندی سیستم',
  errors: 'خطاهای اجرایی',
  integrity: 'سلامت اسناد و داده‌ها',
  backup: 'پشتیبان‌گیری و امنیت',
};

const SEVERITY_META: Record<
  DiagnosticSeverity,
  { label: string; border: string; bg: string; text: string; icon: React.FC<{ className?: string }> }
> = {
  critical: {
    label: 'بحرانی',
    border: 'border-rose-200',
    bg: 'bg-rose-50',
    text: 'text-rose-800',
    icon: ShieldAlert,
  },
  warning: {
    label: 'هشدار',
    border: 'border-amber-200',
    bg: 'bg-amber-50',
    text: 'text-amber-900',
    icon: AlertTriangle,
  },
  info: {
    label: 'اطلاع',
    border: 'border-sky-200',
    bg: 'bg-sky-50',
    text: 'text-sky-900',
    icon: Info,
  },
  ok: {
    label: 'سالم',
    border: 'border-emerald-200',
    bg: 'bg-emerald-50',
    text: 'text-emerald-800',
    icon: CheckCircle2,
  },
};

const TROUBLESHOOTING_GUIDE: { id: string; q: string; causes: string[]; steps: string[] }[] = [
  {
    id: 'save-fail',
    q: 'چرا اطلاعات جدید ذخیره نمی‌شود یا پس از رفرش از بین می‌رود؟',
    causes: [
      'پر شدن سهمیه حافظه مرورگر (معمولاً حدود ۵ مگابایت برای localStorage).',
      'باز کردن سامانه در حالت ناشناس (Incognito) یا محدود شدن دسترسی کوکی و ذخیره سایت توسط مرورگر.',
      'ذخیره تصاویر سنگین کالاها به‌صورت Data URL که فضا را سریع پر می‌کند.',
    ],
    steps: [
      'از بالای همین صفحه روی «تست زنده ذخیره و سرعت» کلیک کنید تا امکان نوشتن و خواندن در حافظه مرورگر بررسی شود.',
      'در تب «ذخیره‌سازی و عملکرد» پرحجم‌ترین بخش داده را ببینید و پیش از هر کاری فایل پشتیبان دانلود کنید.',
      'در صورت نمایش خطای QuotaExceededError، تصاویر حجیم کالاها را سبک کرده و داده‌ها را به نسخه پشتیبان تمیز منتقل کنید.',
    ],
  },
  {
    id: 'slowness',
    q: 'علت کندی سیستم، تأخیر در ثبت فاکتور یا دیر باز شدن گزارش‌ها چیست؟',
    causes: [
      'بالا رفتن حجم JSON و طولانی شدن زمان سریال‌سازی (بیش از ۵۰ میلی‌ثانیه در هر تغییر).',
      'تعداد بالای فاکتورها، اسناد حسابداری یا گردش انبار در کنار باز بودن چندین تب مرورگر.',
      'وجود تصاویر سنگین داخل لیست کالاها یا استفاده از دستگاه با حافظه RAM محدود.',
    ],
    steps: [
      'زمان آخرین ذخیره‌سازی و میانگین ذخیره را در همین صفحه پایش کنید؛ اگر بالاتر از ۵۰ میلی‌ثانیه است نشان‌دهنده فشار ذخیره‌سازی است.',
      'در گزارش‌ها از بازه تاریخ کوتاه‌تر استفاده کنید تا حجم پردازش جدول کاهش یابد.',
      'تب‌های اضافی مرورگر را ببندید و به‌طور منظم فایل پشتیبان بگیرید.',
    ],
  },
  {
    id: 'report-mismatch',
    q: 'چرا ممکن است جمع گزارش‌ها با فاکتورها یا دفتر اسناد هم‌خوان نباشد؟',
    causes: [
      'مخفی بودن (حذف موقت) برخی اسناد در تب «اسناد حذف‌شده و مخفی» دفتر اسناد حسابداری.',
      'نامتراز بودن یک یا چند سند دستی پس از ویرایش.',
      'وجود فاکتور یا تراکنش خزانه بدون سند حسابداری متصل یا ارجاع شکسته.',
    ],
    steps: [
      'در تب «سلامت و یکپارچگی داده‌ها» وضعیت اسناد مخفی، اسناد نامتراز و عملیات فاقد سند را کنترل کنید.',
      'از دکمه «همگام‌سازی اسناد جامانده» برای اتصال و بازسازی خودکار اسناد استفاده کنید.',
      'در صورت نیاز، اسناد مخفی‌شده را از دفتر اسناد حسابداری دوباره فعال کنید.',
    ],
  },
  {
    id: 'cloud-backup',
    q: 'چرا پشتیبان‌گیری ابری (گوگل درایو یا دراپ‌باکس) انجام نمی‌شود؟',
    causes: [
      'قطع بودن اینترنت یا اختلال موقت در دسترسی به سرویس ابری.',
      'تکمیل نشدن نام پوشه یا مسیر ذخیره در تنظیمات پشتیبان‌گیری اختیاری.',
      'منقضی شدن نشست یا دسترسی سرویس ابری.',
    ],
    steps: [
      'وضعیت آنلاین/آفلاین سیستم را در تب «ذخیره‌سازی و عملکرد» چک کنید.',
      'در تنظیمات نرم‌افزار وارد بخش پشتیبان‌گیری شوید و مسیر پوشه را بررسی کنید یا از ذخیره محلی (فایل JSON) استفاده نمایید.',
    ],
  },
];

function formatDateTimeFa(iso: string | null): string {
  if (!iso) return 'ثبت نشده';
  try {
    const d = new Date(iso);
    const datePart = formatJalaliDate(iso.slice(0, 10));
    const timePart = d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return `${datePart} — ${timePart}`;
  } catch {
    return iso;
  }
}

export const SystemControlRoomView: React.FC<SystemControlRoomViewProps> = ({
  onNavigate,
  onOpenBackup,
  onOpenServerSync,
}) => {
  const { state, syncMissingJournalVouchers, notify, cloudSync, sqlSync, flushCloudOutboxNow } = useStore();
  const [activeTab, setActiveTab] = useState<ControlTab>('overview');
  const [severityFilter, setSeverityFilter] = useState<'all' | DiagnosticSeverity>('all');
  const [tableFilter, setTableFilter] = useState<string>('all');
  const [destFilter, setDestFilter] = useState<'all' | SaveDestination>('all');
  const [scanTick, setScanTick] = useState(0);
  const [benchmark, setBenchmark] = useState<BenchmarkResult | null>(null);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [openFaqId, setOpenFaqId] = useState<string>('save-fail');

  // Recompute whenever live diagnostics emit (save event / error event)
  useEffect(() => {
    return subscribeDiagnostics(() => setScanTick((t) => t + 1));
  }, []);

  const report = useMemo(() => {
    void scanTick;
    return runSystemDiagnostics(state);
  }, [state, scanTick]);

  const tableAudit = useMemo(() => {
    void scanTick;
    return getTableSaveLogsSnapshot();
  }, [scanTick]);

  const tableSummaryRows = useMemo(() => {
    const raw = state as unknown as Record<string, unknown>;
    return SQL_COLLECTION_TABLES.map((def) => {
      const val = raw[def.collectionKey];
      const recordCount = Array.isArray(val) ? val.length : val ? 1 : 0;
      let bytes = 0;
      try {
        bytes = JSON.stringify(val ?? '').length * 2;
      } catch {
        bytes = 0;
      }
      const meta = tableAudit.lastSavedByTable[def.collectionKey];
      return {
        ...def,
        recordCount,
        bytes,
        meta,
      };
    });
  }, [state, tableAudit.lastSavedByTable]);

  const filteredTableLogs = useMemo(() => {
    return tableAudit.logs.filter((entry) => {
      if (tableFilter !== 'all' && entry.collectionKey !== tableFilter) return false;
      if (destFilter !== 'all' && entry.destination !== destFilter) return false;
      return true;
    });
  }, [tableAudit.logs, tableFilter, destFilter]);

  const filteredIssues = useMemo(() => {
    if (severityFilter === 'all') return report.issues;
    return report.issues.filter((i) => i.severity === severityFilter);
  }, [report.issues, severityFilter]);

  const handleRescan = () => {
    setScanTick((t) => t + 1);
    notify('اسکن و تحلیل سلامت سیستم به‌روزرسانی شد.');
  };

  const handleRunBenchmark = () => {
    const result = runDiagnosticsBenchmark(state);
    setBenchmark(result);
    setScanTick((t) => t + 1);
    if (result.storageWriteReadOk) {
      notify('تست زنده ذخیره و خواندن با موفقیت انجام شد.');
    } else {
      notify('تست زنده ذخیره‌سازی ناموفق بود؛ جزئیات در همین صفحه نمایش داده شد.', 'error');
    }
  };

  const handleIssueAction = (issue: DiagnosticIssue) => {
    if (!issue.action) return;
    switch (issue.action.kind) {
      case 'navigate':
        if (issue.action.targetTab) onNavigate(issue.action.targetTab);
        break;
      case 'open_backup':
        onOpenBackup();
        break;
      case 'sync_vouchers': {
        syncMissingJournalVouchers();
        setScanTick((t) => t + 1);
        break;
      }
      case 'clear_logs':
        setClearModalOpen(true);
        break;
      case 'test_storage':
        handleRunBenchmark();
        break;
      case 'export_report':
        exportDiagnosticsJson(report);
        break;
    }
  };

  const criticalCount = report.issues.filter((i) => i.severity === 'critical').length;
  const warningCount = report.issues.filter((i) => i.severity === 'warning').length;
  const infoCount = report.issues.filter((i) => i.severity === 'info').length;
  const errorLogsCount = report.logs.filter((l) => l.level === 'error').length;

  // Score ring stroke calc
  const ringRadius = 40;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc - (report.score / 100) * ringCirc;
  const ringStroke =
    report.statusTone === 'emerald'
      ? '#059669'
      : report.statusTone === 'amber'
        ? '#d97706'
        : '#e11d48';

  const statusTextClass =
    report.statusTone === 'emerald'
      ? 'text-emerald-700'
      : report.statusTone === 'amber'
        ? 'text-amber-700'
        : 'text-rose-700';

  const integrityChecks = [
    {
      label: 'اسناد حسابداری نامتراز',
      count: report.integrity.unbalancedVouchers,
      hint: 'جمع بدهکار و بستانکار برابر نیست',
      tab: 'journal_vouchers' as ViewTab,
      severity: 'critical' as const,
    },
    {
      label: 'فاکتورهای فاقد سند حسابداری',
      count: report.integrity.invoicesMissingVoucher,
      hint: 'نیازمند همگام‌سازی خودکار اسناد',
      tab: 'journal_vouchers' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'تراکنش‌های خزانه بدون سند',
      count: report.integrity.transactionsMissingVoucher,
      hint: 'نیازمند اتصال به دفتر اسناد',
      tab: 'treasury' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'ارجاعات شکسته به اسناد حذف‌شده',
      count: report.integrity.danglingVoucherRefs,
      hint: 'شناسه سند در فاکتور/چک/خزانه نامعتبر است',
      tab: 'journal_vouchers' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'کالاهای دارای موجودی منفی',
      count: report.integrity.negativeStockProducts,
      hint: 'فروش بیش از موجودی ثبت‌شده در انبار',
      tab: 'inventory' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'کالاهای با قیمت فروش کمتر از خرید',
      count: report.integrity.belowCostProducts,
      hint: 'احتمال خطای تایپی یا حاشیه سود منفی',
      tab: 'inventory' as ViewTab,
      severity: 'info' as const,
    },
    {
      label: 'فاکتورهای دارای طرف‌حساب ناموجود',
      count: report.integrity.invoicesMissingContact,
      hint: 'شخص مرتبط از لیست اشخاص حذف شده است',
      tab: 'contacts' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'کالاهای متصل به انبار ناموجود',
      count: report.integrity.productsMissingWarehouse,
      hint: 'انبار پیش‌فرض کالا یافت نشد',
      tab: 'warehouses' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'شماره فاکتور تکراری',
      count: report.integrity.duplicateInvoiceNumbers,
      hint: 'بررسی سریال فاکتورهای فروش و خرید',
      tab: 'sales' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'شماره سند حسابداری تکراری',
      count: report.integrity.duplicateVoucherNumbers,
      hint: 'قابل اصلاح با شماره‌گذاری مجدد',
      tab: 'journal_vouchers' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'شماره حواله/رسید انبار تکراری',
      count: report.integrity.duplicateInventoryVoucherNumbers,
      hint: 'فقط گزارش می‌شود (داده‌های قبلی تغییر نمی‌کنند)',
      tab: 'stocktaking' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'شماره انتقال بین انبار تکراری',
      count: report.integrity.duplicateTransferNumbers,
      hint: 'فقط گزارش می‌شود (داده‌های قبلی تغییر نمی‌کنند)',
      tab: 'warehouses' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'کد حساب تکراری در کدینگ',
      count: report.integrity.duplicateAccountCodes,
      hint: 'باعث ادغام ناخواسته در تراز و دفاتر می‌شود',
      tab: 'accounting_coding' as ViewTab,
      severity: 'warning' as const,
    },
    {
      label: 'تصاویر حجیم کالا (Data URL)',
      count: report.integrity.largeBase64Items,
      hint: 'باعث افزایش حجم و کندی ذخیره‌سازی می‌شود',
      tab: 'inventory' as ViewTab,
      severity: 'warning' as const,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Executive Health Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
            <svg className="w-24 h-24 -rotate-90" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r={ringRadius}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth="8"
              />
              <circle
                cx="50"
                cy="50"
                r={ringRadius}
                fill="none"
                stroke={ringStroke}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={ringCirc}
                strokeDashoffset={ringOffset}
                className="transition-all duration-500"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                {toPersianDigits(report.score)}
              </span>
              <span className="text-[10px] font-medium text-slate-500">از ۱۰۰</span>
            </div>
          </div>

          <div className="min-w-0 space-y-1">
            <div className="text-xs font-medium text-slate-500">
              وضعیت لحظه‌ای اتاق کنترل نرم‌افزار
            </div>
            <div className={`text-lg font-extrabold ${statusTextClass}`}>
              {report.statusLabel}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
              <span>آخرین تحلیل: {formatDateTimeFa(report.generatedAt)}</span>
              {criticalCount > 0 && (
                <span className="font-bold text-rose-700">
                  {toPersianDigits(criticalCount)} مورد بحرانی
                </span>
              )}
              {warningCount > 0 && (
                <span className="font-semibold text-amber-700">
                  {toPersianDigits(warningCount)} هشدار
                </span>
              )}
              {criticalCount === 0 && warningCount === 0 && (
                <span className="font-semibold text-emerald-700">بدون مشکل بحرانی یا هشدار</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRescan}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>اسکن و تحلیل مجدد</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('db_repair')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors"
          >
            <Wrench className="w-3.5 h-3.5 text-teal-700" />
            <span>تست و اصلاح دیتابیس</span>
          </button>
          <button
            type="button"
            onClick={handleRunBenchmark}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
          >
            <Zap className="w-3.5 h-3.5 text-amber-600" />
            <span>تست زنده ذخیره و سرعت</span>
          </button>
          <button
            type="button"
            onClick={() => exportDiagnosticsJson(report)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>خروجی گزارش</span>
          </button>
        </div>
      </div>

      {/* Live Benchmark Result Banner */}
      {benchmark && (
        <div
          className={`rounded-xl border p-4 text-xs flex flex-col md:flex-row md:items-center justify-between gap-3 ${
            benchmark.storageWriteReadOk
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
              : 'bg-rose-50 border-rose-200 text-rose-950'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {benchmark.storageWriteReadOk ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <div className="font-bold">
                {benchmark.storageWriteReadOk
                  ? 'نتیجه تست زنده: خواندن و نوشتن در حافظه مرورگر سالم است'
                  : 'نتیجه تست زنده: خطا در ذخیره یا بازیابی اطلاعات'}
              </div>
              {benchmark.storageWriteReadError && (
                <div className="text-rose-800">{benchmark.storageWriteReadError}</div>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] tabular-nums opacity-90">
                <span>زمان تبدیل داده: {toPersianDigits(benchmark.serializeMs)} میلی‌ثانیه</span>
                <span>زمان نوشتن/خواندن: {toPersianDigits(benchmark.storageRoundtripMs)} میلی‌ثانیه</span>
                <span>زمان بررسی یکپارچگی: {toPersianDigits(benchmark.integrityScanMs)} میلی‌ثانیه</span>
                <span>حجم کل وضعیت: {formatBytesFa(benchmark.payloadBytes)}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBenchmark(null)}
            className="text-[11px] font-semibold underline shrink-0 self-start md:self-center"
          >
            بستن
          </button>
        </div>
      )}

      {/* 4 KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>فضای مصرفی حافظه مرورگر</span>
            <HardDrive className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {formatBytesFa(report.storage.totalLocalStorageBytes)}
          </div>
          <div className="mt-2 h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                report.storage.usagePercent >= 85
                  ? 'bg-rose-600'
                  : report.storage.usagePercent >= 60
                    ? 'bg-amber-500'
                    : 'bg-teal-600'
              }`}
              style={{ width: `${Math.max(2, Math.min(100, report.storage.usagePercent))}%` }}
            />
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {toPersianDigits(report.storage.usagePercent.toFixed(1))}٪ از سقف تقریبی ۵ مگابایت
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>سرعت آخرین ذخیره‌سازی</span>
            <Gauge className="w-4 h-4 text-slate-400" />
          </div>
          <div
            className={`mt-1.5 text-xl font-bold tabular-nums ${
              report.performance.lastSaveDurationMs >= 80
                ? 'text-rose-700'
                : report.performance.lastSaveDurationMs >= 40
                  ? 'text-amber-700'
                  : 'text-slate-900'
            }`}
          >
            {toPersianDigits(report.performance.lastSaveDurationMs)}{' '}
            <span className="text-xs font-normal text-slate-500">میلی‌ثانیه</span>
          </div>
          <div className="mt-2 text-[11px] text-slate-500 tabular-nums">
            میانگین: {toPersianDigits(report.performance.avgSaveDurationMs)} ms —{' '}
            {formatNumber(report.performance.totalRecords)} رکورد فعال
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>خطاهای ثبت‌شده سیستم</span>
            <TerminalSquare className="w-4 h-4 text-slate-400" />
          </div>
          <div
            className={`mt-1.5 text-xl font-bold tabular-nums ${
              errorLogsCount > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {formatNumber(errorLogsCount)}{' '}
            <span className="text-xs font-normal text-slate-500">خطا</span>
          </div>
          <div className="mt-2 text-[11px] text-slate-500 tabular-nums">
            کل رویدادهای ثبت‌شده: {formatNumber(report.logs.length)}
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>مغایرت‌های حسابداری و داده</span>
            <Database className="w-4 h-4 text-slate-400" />
          </div>
          <div
            className={`mt-1.5 text-xl font-bold tabular-nums ${
              report.integrity.totalIssues > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {formatNumber(report.integrity.totalIssues)}{' '}
            <span className="text-xs font-normal text-slate-500">مورد</span>
          </div>
          <div className="mt-2 text-[11px] text-slate-500 tabular-nums">
            اسناد مخفی: {formatNumber(report.integrity.hiddenVouchers)} | آخرین پشتیبان:{' '}
            {report.backup.daysSinceBackup === null
              ? 'ندارد'
              : report.backup.daysSinceBackup === 0
                ? 'امروز'
                : `${toPersianDigits(report.backup.daysSinceBackup)} روز پیش`}
          </div>
        </div>
      </div>

      {/* Main Tabbed Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center gap-1 px-4 pt-3 border-b border-slate-200 bg-slate-50/70 overflow-x-auto">
          {(
            [
              ['overview', 'علت خطاها و تحلیل مشکلات', Activity],
              ['db_repair', 'تست و اصلاح دیتابیس', Wrench],
              ['network', 'شبکه، کلاینت‌ها و صف آفلاین', Wifi],
              ['tables', 'جداول ذخیره‌سازی و ساعت ثبت', Database],
              ['storage', 'ذخیره‌سازی و عملکرد', HardDrive],
              ['integrity', 'سلامت و یکپارچگی داده‌ها', ShieldCheck],
              ['logs', 'گزارش خطاها و راهنما', TerminalSquare],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === id
                  ? 'border-teal-700 text-teal-800 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
              {id === 'overview' && criticalCount + warningCount > 0 && (
                <span className="text-[11px] tabular-nums text-amber-800 font-bold">
                  ({formatNumber(criticalCount + warningCount)})
                </span>
              )}
              {id === 'tables' && tableAudit.logs.length > 0 && (
                <span className="text-[11px] tabular-nums text-teal-700 font-bold">
                  ({formatNumber(tableAudit.logs.length)})
                </span>
              )}
              {id === 'logs' && errorLogsCount > 0 && (
                <span className="text-[11px] tabular-nums text-rose-700 font-bold">
                  ({formatNumber(errorLogsCount)})
                </span>
              )}
            </button>
          ))}
        </div>

        {/* TAB 1: OVERVIEW & ROOT-CAUSE FINDINGS */}
        {activeTab === 'overview' && (
          <div className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                {(
                  [
                    ['all', `همه (${toPersianDigits(report.issues.length)})`],
                    ['critical', `بحرانی (${toPersianDigits(criticalCount)})`],
                    ['warning', `هشدار (${toPersianDigits(warningCount)})`],
                    ['info', `اطلاع (${toPersianDigits(infoCount)})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSeverityFilter(key)}
                    className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap transition-colors ${
                      severityFilter === key
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="text-xs text-slate-500">
                تحلیل خودکار بر اساس داده‌ها و وضعیت واقعی مرورگر شما
              </div>
            </div>

            {(cloudSync.mode === 'offline' ||
              cloudSync.mode === 'error' ||
              cloudSync.pendingCount > 0 ||
              cloudSync.mode === 'unlinked') && (
              <div
                className={`rounded-xl border p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs ${
                  cloudSync.mode === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : cloudSync.mode === 'offline' || cloudSync.pendingCount > 0
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-slate-50 border-slate-200 text-slate-800'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {cloudSync.mode === 'offline' ? (
                    <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  ) : cloudSync.mode === 'error' ? (
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                  ) : cloudSync.mode === 'unlinked' ? (
                    <CloudOff className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
                  ) : (
                    <Cloud className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-bold">
                      {cloudSync.mode === 'offline'
                        ? 'شبکه قطع است — ثبت آفلاین و صف انتظار فعال است'
                        : cloudSync.mode === 'error'
                          ? 'اختلال در همگام‌سازی با دیتابیس سرور'
                          : cloudSync.mode === 'unlinked'
                            ? 'دستگاه به دیتابیس مشترک سرور متصل نشده است'
                            : `${toPersianDigits(cloudSync.pendingCount)} تغییر در صف انتظار ارسال به سرور`}
                    </div>
                    <div className="opacity-90 leading-relaxed">
                      {cloudSync.lastError ||
                        (cloudSync.pendingCount > 0
                          ? 'اطلاعات بدون توقف ذخیره شده‌اند و پس از برقراری ارتباط خودکار ارسال می‌شوند.'
                          : 'برای اشتراک‌گذاری هم‌زمان داده‌ها بین چند کاربر، وضعیت اتصال سرور را بررسی کنید.')}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {cloudSync.firebaseUser && cloudSync.isOnline && cloudSync.pendingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void flushCloudOutboxNow()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>ارسال اکنون</span>
                    </button>
                  )}
                  {onOpenServerSync && (
                    <button
                      type="button"
                      onClick={onOpenServerSync}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg whitespace-nowrap"
                    >
                      <Server className="w-3.5 h-3.5" />
                      <span>مدیریت سرور و صف</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {filteredIssues.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                موردی در این سطح اولویت یافت نشد.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredIssues.map((issue) => {
                  const meta = SEVERITY_META[issue.severity];
                  const Icon = meta.icon;
                  return (
                    <div
                      key={issue.id}
                      className={`rounded-xl border p-4 ${meta.border} ${meta.bg}`}
                    >
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${meta.text}`} />
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`text-sm font-bold ${meta.text}`}>
                                {issue.title}
                              </span>
                              <span className="text-[11px] text-slate-600">
                                — {CATEGORY_LABELS[issue.category]}
                              </span>
                              {issue.metric && (
                                <span className="text-[11px] font-bold text-slate-700 tabular-nums">
                                  ({issue.metric})
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-700 leading-relaxed">
                              <strong className="text-slate-900">علت احتمالی: </strong>
                              {issue.cause}
                            </div>
                            <div className="text-xs text-slate-700 leading-relaxed">
                              <strong className="text-slate-900">راه‌حل پیشنهادی: </strong>
                              {issue.solution}
                            </div>
                          </div>
                        </div>

                        {issue.action && (
                          <button
                            type="button"
                            onClick={() => handleIssueAction(issue)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap shrink-0 self-start"
                          >
                            <span>{issue.action.label}</span>
                            <ArrowLeft className="w-3.5 h-3.5" />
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

        {/* TAB 2: PER-TABLE STORAGE MAP & EXACT SAVE TIMESTAMPS */}
        {activeTab === 'tables' && (
          <div className="p-4 sm:p-5 space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  نقشه کامل جداول سیستم و آخرین ساعت ذخیره‌سازی
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  مشاهده دقیق اینکه هر بخش از اطلاعات در کدام جدول، چه تعداد رکورد و در چه ساعتی در حافظه محلی یا دیتابیس SQL ذخیره شده است.
                </p>
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums">
                {sqlSync.connected
                  ? `متصل به SQL (${sqlSync.databaseName || ''})`
                  : 'حالت ذخیره فعلی: حافظه محلی مرورگر'}
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-2.5 px-4 whitespace-nowrap">نام فارسی بخش</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">نام جدول دیتابیس</th>
                      <th className="py-2.5 px-4 whitespace-nowrap text-left">تعداد رکورد</th>
                      <th className="py-2.5 px-4 whitespace-nowrap text-left">حجم</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">آخرین ذخیره محلی</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">آخرین ذخیره SQL</th>
                      <th className="py-2.5 px-4 whitespace-nowrap text-left">دفعات ذخیره</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tableSummaryRows.map((row) => (
                      <tr key={row.collectionKey} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-semibold text-slate-900 whitespace-nowrap">
                          {row.labelFa}
                        </td>
                        <td
                          dir="ltr"
                          className="py-2.5 px-4 font-mono text-[11px] text-teal-800 whitespace-nowrap text-right"
                        >
                          {row.tableName}
                        </td>
                        <td className="py-2.5 px-4 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatNumber(row.recordCount)}
                        </td>
                        <td className="py-2.5 px-4 text-left text-slate-600 tabular-nums whitespace-nowrap">
                          {formatBytesFa(row.bytes)}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 tabular-nums whitespace-nowrap">
                          {formatDateTimeFa(row.meta?.lastLocalAt ?? null)}
                        </td>
                        <td className="py-2.5 px-4 tabular-nums whitespace-nowrap">
                          {row.meta?.lastSqlAt ? (
                            <span className="text-emerald-700 font-medium">
                              {formatDateTimeFa(row.meta.lastSqlAt)}
                            </span>
                          ) : (
                            <span className="text-slate-400">ثبت نشده</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-left text-slate-700 tabular-nums whitespace-nowrap">
                          {formatNumber(row.meta?.totalSaves ?? 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Live Timeline of Every Save Event */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    تاریخچه لحظه‌ای ذخیره‌سازی (به تفکیک جدول و ساعت)
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    نمایش {formatNumber(filteredTableLogs.length)} از {formatNumber(tableAudit.logs.length)} رویداد ثبت‌شده
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={tableFilter}
                    onChange={(e) => setTableFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
                    aria-label="فیلتر بر اساس جدول"
                  >
                    <option value="all">همه جداول</option>
                    {SQL_COLLECTION_TABLES.map((t) => (
                      <option key={t.collectionKey} value={t.collectionKey}>
                        {t.labelFa} ({t.tableName})
                      </option>
                    ))}
                  </select>
                  <select
                    value={destFilter}
                    onChange={(e) => setDestFilter(e.target.value as 'all' | SaveDestination)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
                    aria-label="فیلتر بر اساس مقصد ذخیره"
                  >
                    <option value="all">همه مقصدها</option>
                    <option value="localStorage">حافظه محلی مرورگر</option>
                    <option value="sql">دیتابیس SQL</option>
                    <option value="firestore">سرور ابری</option>
                  </select>
                  {tableAudit.logs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        clearTableSaveLogs();
                        setScanTick((t) => t + 1);
                        notify('تاریخچه زمانی جداول پاک‌سازی شد.', 'info');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>پاک‌سازی تاریخچه</span>
                    </button>
                  )}
                </div>
              </div>

              {filteredTableLogs.length === 0 ? (
                <div className="py-10 text-center text-slate-500">
                  هنوز رویداد تغییر جدیدی با این فیلتر ثبت نشده است. با ثبت یا ویرایش هر فاکتور، کالا یا تنظیمات، جدول و ساعت دقیق ذخیره در اینجا نمایش داده می‌شود.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-right border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0">
                      <tr>
                        <th className="py-2.5 px-4 whitespace-nowrap">تاریخ و ساعت دقیق</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">جدول</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">مقصد ذخیره</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">عملیات</th>
                        <th className="py-2.5 px-4 whitespace-nowrap text-left">تغییریافته</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">کاربر</th>
                        <th className="py-2.5 px-4 whitespace-nowrap text-left">حجم</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredTableLogs.map((entry) => (
                        <tr key={entry.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 tabular-nums text-slate-800 whitespace-nowrap font-medium">
                            {formatDateTimeFa(entry.timestamp)}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">{entry.labelFa}</div>
                            <div dir="ltr" className="font-mono text-[10px] text-teal-800 text-right">
                              {entry.tableName}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                entry.destination === 'sql'
                                  ? 'text-emerald-700'
                                  : entry.destination === 'firestore'
                                    ? 'text-sky-700'
                                    : 'text-slate-700'
                              }`}
                            >
                              {entry.destination === 'sql'
                                ? 'دیتابیس SQL'
                                : entry.destination === 'firestore'
                                  ? 'سرور ابری'
                                  : 'حافظه محلی'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap text-slate-700">
                            {entry.operation === 'delete'
                              ? 'حذف رکورد'
                              : entry.operation === 'sync'
                                ? 'همگام‌سازی گروهی'
                                : entry.operation === 'snapshot'
                                  ? 'ثبت تصویر کامل'
                                  : 'ثبت / ویرایش'}
                          </td>
                          <td className="py-2.5 px-4 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatNumber(entry.changedCount)}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                            {entry.operator || 'سیستم'}
                          </td>
                          <td className="py-2.5 px-4 text-left text-slate-600 tabular-nums whitespace-nowrap">
                            {formatBytesFa(entry.bytes)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: STORAGE & PERFORMANCE */}
        {activeTab === 'storage' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* Server Sync & Offline Outbox Status Card */}
            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Server className="w-4 h-4 text-teal-700 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900">
                      وضعیت دیتابیس سرور و همگام‌سازی چندکاربره
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      صف آفلاین پایدار برای جلوگیری از توقف عملیات در زمان قطعی شبکه
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {cloudSync.firebaseUser && cloudSync.isOnline && cloudSync.pendingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void flushCloudOutboxNow()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>ارسال صف</span>
                    </button>
                  )}
                  {onOpenServerSync && (
                    <button
                      type="button"
                      onClick={onOpenServerSync}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg"
                    >
                      <span>تنظیمات و جزئیات همگام‌سازی</span>
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="text-slate-500">وضعیت اتصال</div>
                  <div
                    className={`mt-1 font-bold ${
                      cloudSync.mode === 'synced'
                        ? 'text-emerald-700'
                        : cloudSync.mode === 'error'
                          ? 'text-rose-700'
                          : cloudSync.mode === 'offline' || cloudSync.mode === 'pending'
                            ? 'text-amber-800'
                            : 'text-slate-800'
                    }`}
                  >
                    {cloudSync.mode === 'synced'
                      ? 'متصل و همگام'
                      : cloudSync.mode === 'syncing'
                        ? 'در حال ارسال'
                        : cloudSync.mode === 'pending'
                          ? 'دارای صف ارسال'
                          : cloudSync.mode === 'offline'
                            ? 'آفلاین (ذخیره محلی)'
                            : cloudSync.mode === 'error'
                              ? 'خطا در اتصال'
                              : 'اتصال انجام نشده'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="text-slate-500">تغییرات منتظر ارسال</div>
                  <div className="mt-1 font-bold text-slate-900 tabular-nums">
                    {toPersianDigits(cloudSync.pendingCount)} مورد
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="text-slate-500">کانال‌های فعال زنده</div>
                  <div className="mt-1 font-bold text-slate-900 tabular-nums">
                    {toPersianDigits(cloudSync.activeListeners)} بخش
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="text-slate-500">آخرین همگام‌سازی موفق</div>
                  <div className="mt-1 font-bold text-slate-900 tabular-nums text-[11px]">
                    {formatDateTimeFa(cloudSync.lastSyncAt)}
                  </div>
                </div>
              </div>

              {cloudSync.lastError && (
                <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  <strong>خطای اخیر سرور: </strong>
                  {cloudSync.lastError}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Storage Breakdown */}
              <div className="lg:col-span-2 border border-slate-200 rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      سهم هر بخش از حافظه ذخیره‌سازی
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      بخش‌های پرحجم‌ترین علت کندی سریال‌سازی یا پر شدن ظرفیت هستند
                    </p>
                  </div>
                  <div className="text-xs font-bold text-slate-700 tabular-nums">
                    کل داده اصلی: {formatBytesFa(report.storage.mainStateBytes)}
                  </div>
                </div>

                <div className="space-y-3">
                  {report.storage.breakdown.map((item) => (
                    <div key={item.key} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-slate-800 truncate">
                          {item.label}{' '}
                          <span className="text-slate-400 font-normal tabular-nums">
                            ({toPersianDigits(item.recordCount)} مورد)
                          </span>
                        </span>
                        <span className="font-bold text-slate-700 tabular-nums whitespace-nowrap">
                          {formatBytesFa(item.bytes)} —{' '}
                          {toPersianDigits(item.percentOfState.toFixed(1))}٪
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            item.percentOfState >= 45
                              ? 'bg-amber-500'
                              : 'bg-teal-600'
                          }`}
                          style={{ width: `${Math.max(1.5, Math.min(100, item.percentOfState))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                {report.storage.otherKeyCount > 0 && (
                  <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 tabular-nums">
                    سایر کلیدهای محلی (نشست، لاگ تشخیصی، تاریخچه پشتیبان، فروش آفلاین):{' '}
                    {formatBytesFa(report.storage.otherKeysBytes)} در{' '}
                    {toPersianDigits(report.storage.otherKeyCount)} کلید
                  </div>
                )}
              </div>

              {/* Environment Info */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Cpu className="w-4 h-4 text-teal-700" />
                  <span>محیط اجرایی و منابع دستگاه</span>
                </div>
                <dl className="divide-y divide-slate-100 text-xs">
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-slate-500">دسترسی به حافظه محلی</dt>
                    <dd
                      className={`font-bold ${
                        report.storage.available ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {report.storage.available ? 'فعال و در دسترس' : 'مسدود'}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-slate-500">وضعیت اتصال اینترنت</dt>
                    <dd className="inline-flex items-center gap-1 font-bold text-slate-800">
                      {report.performance.online ? (
                        <>
                          <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                          <span>آنلاین</span>
                        </>
                      ) : (
                        <>
                          <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                          <span>آفلاین</span>
                        </>
                      )}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-slate-500">نوع شبکه (تخمینی)</dt>
                    <dd className="font-semibold text-slate-800" dir="ltr">
                      {report.performance.connectionType ?? 'نامشخص'}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-slate-500">هسته‌های پردازنده</dt>
                    <dd className="font-semibold text-slate-800 tabular-nums">
                      {report.performance.hardwareConcurrency
                        ? `${toPersianDigits(report.performance.hardwareConcurrency)} هسته`
                        : 'نامشخص'}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-slate-500">حافظه رم صفحه (JS Heap)</dt>
                    <dd className="font-semibold text-slate-800 tabular-nums">
                      {report.performance.jsHeapUsedMB !== null
                        ? `${toPersianDigits(report.performance.jsHeapUsedMB)} / ${toPersianDigits(
                            report.performance.jsHeapLimitMB ?? 0
                          )} MB`
                        : 'پشتیبانی نمی‌شود'}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-slate-500">حالت آفلاین (Service Worker)</dt>
                    <dd
                      className={`font-bold ${
                        report.performance.serviceWorkerControlled
                          ? 'text-emerald-700'
                          : 'text-slate-500'
                      }`}
                    >
                      {report.performance.serviceWorkerControlled
                        ? 'فعال'
                        : report.performance.serviceWorkerSupported
                          ? 'آماده نصب'
                          : 'غیرفعال'}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-slate-500">فروش آفلاین در صف انتظار</dt>
                    <dd className="font-semibold text-slate-800 tabular-nums">
                      {toPersianDigits(report.storage.pendingOfflineCount)} فاکتور
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            {/* Save Timing History */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <div className="text-sm font-bold text-slate-900">تاریخچه آخرین ذخیره‌سازی‌ها</div>
                <div className="text-xs text-slate-500 tabular-nums">
                  {toPersianDigits(report.saveHistory.length)} نمونه اخیر
                </div>
              </div>
              {report.saveHistory.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  هنوز نمونه ذخیره‌سازی جدیدی در این نشست ثبت نشده است.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="py-2.5 px-4">زمان ثبت</th>
                        <th className="py-2.5 px-4">وضعیت</th>
                        <th className="py-2.5 px-4">مدت‌زمان ذخیره</th>
                        <th className="py-2.5 px-4">حجم داده</th>
                        <th className="py-2.5 px-4">توضیحات / علت خطا</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.saveHistory.map((s, idx) => (
                        <tr key={`${s.timestamp}-${idx}`} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-4 tabular-nums text-slate-700 whitespace-nowrap">
                            {formatDateTimeFa(s.timestamp)}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span
                              className={`font-bold ${s.ok ? 'text-emerald-700' : 'text-rose-700'}`}
                            >
                              {s.ok ? 'موفق' : 'ناموفق'}
                            </span>
                          </td>
                          <td
                            className={`py-2.5 px-4 tabular-nums font-semibold whitespace-nowrap ${
                              s.durationMs >= 80
                                ? 'text-rose-700'
                                : s.durationMs >= 40
                                  ? 'text-amber-700'
                                  : 'text-slate-800'
                            }`}
                          >
                            {toPersianDigits(s.durationMs)} میلی‌ثانیه
                          </td>
                          <td className="py-2.5 px-4 tabular-nums text-slate-700 whitespace-nowrap">
                            {formatBytesFa(s.bytes)}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">
                            {s.ok
                              ? s.durationMs >= 80
                                ? 'ذخیره کند — حجم داده یا بار مرورگر بالاست'
                                : 'عادی'
                              : s.error ?? 'خطا در ذخیره‌سازی'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: DATA & ACCOUNTING INTEGRITY */}
        {activeTab === 'integrity' && (
          <div className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  کنترل سلامت و یکپارچگی داده‌های حسابداری
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  بررسی خودکار ۱۲ شاخص کنترلی برای جلوگیری از مغایرت گزارش‌ها، دفاتر و انبار
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  syncMissingJournalVouchers();
                  setScanTick((t) => t + 1);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>همگام‌سازی خودکار اسناد جامانده</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {integrityChecks.map((check) => {
                const ok = check.count === 0;
                return (
                  <div
                    key={check.label}
                    className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                      ok
                        ? 'border-slate-200 bg-white'
                        : check.severity === 'critical'
                          ? 'border-rose-200 bg-rose-50/60'
                          : check.severity === 'warning'
                            ? 'border-amber-200 bg-amber-50/50'
                            : 'border-sky-200 bg-sky-50/50'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">{check.label}</span>
                        <span
                          className={`text-sm font-extrabold tabular-nums ${
                            ok
                              ? 'text-emerald-700'
                              : check.severity === 'critical'
                                ? 'text-rose-700'
                                : check.severity === 'warning'
                                  ? 'text-amber-800'
                                  : 'text-sky-800'
                          }`}
                        >
                          {ok ? 'سالم' : toPersianDigits(check.count)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">{check.hint}</p>
                    </div>
                    {!ok && (
                      <button
                        type="button"
                        onClick={() => onNavigate(check.tab)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg"
                      >
                        <span>مشاهده و اصلاح</span>
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 4: RUNTIME LOGS & TROUBLESHOOTING GUIDE */}
        {activeTab === 'logs' && (
          <div className="p-4 sm:p-5 space-y-5">
            {/* Captured Runtime Logs */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    لاگ خطاها و هشدارهای ثبت‌شده سیستم
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    خطاهای اجرایی، خطاهای ذخیره‌سازی و هشدارهای کندی به‌صورت خودکار ثبت می‌شوند
                  </p>
                </div>
                {report.logs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setClearModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>پاک‌سازی لاگ</span>
                  </button>
                )}
              </div>

              {report.logs.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto mb-2" />
                  هیچ خطا یا هشداری ثبت نشده است.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {report.logs.map((log) => (
                    <div key={log.id} className="p-3.5 space-y-1 text-xs hover:bg-slate-50/70">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-bold ${
                              log.level === 'error'
                                ? 'text-rose-700'
                                : log.level === 'warning'
                                  ? 'text-amber-700'
                                  : 'text-sky-700'
                            }`}
                          >
                            {log.level === 'error' ? 'خطا' : log.level === 'warning' ? 'هشدار' : 'اطلاع'}
                          </span>
                          <span className="text-[11px] text-slate-400">({log.source})</span>
                        </div>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {formatDateTimeFa(log.timestamp)}
                        </span>
                      </div>
                      <div className="font-semibold text-slate-900">{log.message}</div>
                      {log.detail && (
                        <div
                          className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded p-2 font-mono break-all"
                          dir="ltr"
                        >
                          {log.detail}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Troubleshooting FAQ */}
            <div className="space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                راهنمای سریع علت مشکلات رایج و نحوه رفع آن‌ها
              </h3>
              <div className="space-y-2">
                {TROUBLESHOOTING_GUIDE.map((faq) => {
                  const open = openFaqId === faq.id;
                  return (
                    <div
                      key={faq.id}
                      className="border border-slate-200 rounded-xl overflow-hidden bg-white"
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(open ? '' : faq.id)}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-right text-xs font-bold text-slate-900 hover:bg-slate-50"
                      >
                        <span>{faq.q}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {open && (
                        <div className="px-4 pb-4 pt-1 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                          <div className="space-y-1.5">
                            <div className="font-bold text-amber-800">علل احتمالی:</div>
                            <ul className="list-disc pr-4 space-y-1 text-slate-700 leading-relaxed">
                              {faq.causes.map((c, idx) => (
                                <li key={idx}>{c}</li>
                              ))}
                            </ul>
                          </div>
                          <div className="space-y-1.5">
                            <div className="font-bold text-emerald-800">مراحل رفع مشکل:</div>
                            <ul className="list-disc pr-4 space-y-1 text-slate-700 leading-relaxed">
                              {faq.steps.map((s, idx) => (
                                <li key={idx}>{s}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB: LIVE DATABASE DIAGNOSTICS & APPROVAL-GATED REPAIR */}
        {activeTab === 'db_repair' && (
          <div className="p-4 sm:p-5">
            <DatabaseDiagnosticsRepairPanel
              onOpenServerSync={onOpenServerSync}
              onOpenBackup={onOpenBackup}
              onRepairCompleted={() => setScanTick((t) => t + 1)}
            />
          </div>
        )}

        {/* TAB: NETWORK CLIENTS, REMOTE CONTROL & OFFLINE SYNC AUDIT */}
        {activeTab === 'network' && (
          <div className="p-4 sm:p-5">
            <NetworkClientsControlTab />
          </div>
        )}
      </div>

      {/* Clear Logs Confirmation Modal */}
      <Modal
        open={clearModalOpen}
        onClose={() => setClearModalOpen(false)}
        title="پاک‌سازی لاگ خطاها و تاریخچه ذخیره‌سازی"
        subtitle="این عملیات هیچ تأثیری روی اطلاعات حسابداری، فاکتورها یا اسناد شما ندارد."
        size="md"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600 leading-relaxed">
            آیا از پاک کردن تمام لاگ‌های تشخیصی و تاریخچه زمان ذخیره‌سازی مطمئن هستید؟
          </p>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setClearModalOpen(false)}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={() => {
                clearDiagnosticLogs();
                setClearModalOpen(false);
                setScanTick((t) => t + 1);
                notify('لاگ‌های تشخیصی پاک‌سازی شد.', 'info');
              }}
              className="px-4 py-2 font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
            >
              پاک‌سازی لاگ
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
