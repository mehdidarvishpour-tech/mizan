import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Unplug,
  UploadCloud,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { CloudSyncStateMode } from '../utils/cloudSync';
import { formatJalaliDate, formatNumber, toPersianDigits } from '../utils/format';
import { Modal } from './Modal';
import { SqlSetupPanel } from './SqlSetupPanel';

interface ServerSyncModalProps {
  open: boolean;
  onClose: () => void;
}

const MODE_META: Record<
  CloudSyncStateMode,
  {
    title: string;
    description: string;
    border: string;
    bg: string;
    text: string;
    icon: React.FC<{ className?: string }>;
  }
> = {
  synced: {
    title: 'متصل و همگام با سرور',
    description: 'تمام تغییرات این دستگاه با دیتابیس مرکزی فروشگاه همگام است و به‌روزرسانی سایر کاربران به‌صورت لحظه‌ای دریافت می‌شود.',
    border: 'border-emerald-200',
    bg: 'bg-emerald-50/70',
    text: 'text-emerald-800',
    icon: CheckCircle2,
  },
  syncing: {
    title: 'در حال همگام‌سازی با سرور...',
    description: 'اطلاعات صف آفلاین در حال ارسال و ثبت روی دیتابیس مرکزی هستند.',
    border: 'border-teal-200',
    bg: 'bg-teal-50/70',
    text: 'text-teal-800',
    icon: Loader2,
  },
  pending: {
    title: 'تغییرات منتظر ارسال در صف',
    description: 'اطلاعات شما بدون توقف ثبت شده‌اند و به‌صورت خودکار به سرور ارسال می‌شوند.',
    border: 'border-amber-200',
    bg: 'bg-amber-50/80',
    text: 'text-amber-900',
    icon: Cloud,
  },
  offline: {
    title: 'شبکه قطع است — حالت ثبت آفلاین فعال',
    description: 'عملیات فروش، خرید و ثبت سند متوقف نمی‌شود؛ تمام تغییرات در صف پایدار دستگاه ذخیره شده و به‌محض وصل شدن شبکه خودکار ارسال می‌شوند.',
    border: 'border-amber-300',
    bg: 'bg-amber-50',
    text: 'text-amber-900',
    icon: WifiOff,
  },
  unlinked: {
    title: 'دستگاه هنوز به دیتابیس سرور متصل نشده',
    description: 'این دستگاه فعلاً در حالت محلی و صف آفلاین کار می‌کند. برای اشتراک‌گذاری لحظه‌ای بین چند کاربر، یک‌بار اتصال این دستگاه به سرور را انجام دهید.',
    border: 'border-slate-200',
    bg: 'bg-slate-50',
    text: 'text-slate-800',
    icon: CloudOff,
  },
  connecting: {
    title: 'در حال برقراری اتصال...',
    description: 'در حال تأیید دسترسی دستگاه برای اتصال به دیتابیس مشترک فروشگاه.',
    border: 'border-teal-200',
    bg: 'bg-teal-50/70',
    text: 'text-teal-800',
    icon: Loader2,
  },
  error: {
    title: 'اختلال در ارتباط با سرور',
    description: 'اطلاعات محلی و صف آفلاین کاملاً ایمن هستند. پیام خطای دریافتی را بررسی کرده و دوباره تلاش کنید.',
    border: 'border-rose-200',
    bg: 'bg-rose-50',
    text: 'text-rose-800',
    icon: AlertTriangle,
  },
};

function formatDateTimeFa(iso: string | null): string {
  if (!iso) return 'هنوز انجام نشده';
  try {
    const d = new Date(iso);
    const datePart = formatJalaliDate(iso.slice(0, 10));
    const timePart = d.toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    return `${datePart} — ${timePart}`;
  } catch {
    return iso;
  }
}

export const ServerSyncModal: React.FC<ServerSyncModalProps> = ({ open, onClose }) => {
  const {
    cloudSync,
    connectServerDevice,
    disconnectServerDevice,
    flushCloudOutboxNow,
    pushFullWorkspaceToServer,
  } = useStore();

  const [modalTab, setModalTab] = useState<'sql' | 'cloud'>('sql');
  const [busyAction, setBusyAction] = useState<'connect' | 'flush' | 'push' | 'disconnect' | null>(
    null
  );
  const [confirmFullPush, setConfirmFullPush] = useState(false);

  const meta = MODE_META[cloudSync.mode];
  const StatusIcon = meta.icon;
  const isLinked = Boolean(cloudSync.firebaseUser);

  const handleConnect = async () => {
    setBusyAction('connect');
    try {
      await connectServerDevice();
    } finally {
      setBusyAction(null);
    }
  };

  const handleFlush = async () => {
    setBusyAction('flush');
    try {
      await flushCloudOutboxNow();
    } finally {
      setBusyAction(null);
    }
  };

  const handleFullPush = async () => {
    setBusyAction('push');
    try {
      await pushFullWorkspaceToServer();
      setConfirmFullPush(false);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setBusyAction('disconnect');
    try {
      await disconnectServerDevice();
      setConfirmFullPush(false);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="اتصال به سرور داخلی، دیتابیس SQL و صف آفلاین"
      subtitle="اتصال یکپارچه با کاربر sa یا هر کاربر مجاز، شناسایی خودکار دیتابیس و مدیریت همگام‌سازی"
      size="xl"
    >
      <div className="space-y-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
          <button
            type="button"
            onClick={() => setModalTab('sql')}
            className={`flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md font-bold transition-colors whitespace-nowrap ${
              modalTab === 'sql'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-4 h-4" />
            <span>اتصال به SQL Server و شناسایی دیتابیس</span>
          </button>
          <button
            type="button"
            onClick={() => setModalTab('cloud')}
            className={`flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md font-bold transition-colors whitespace-nowrap ${
              modalTab === 'cloud'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cloud className="w-4 h-4" />
            <span>همگام‌سازی ابری و صف آفلاین</span>
            {cloudSync.pendingCount > 0 && (
              <span className="tabular-nums text-amber-800">
                ({formatNumber(cloudSync.pendingCount)})
              </span>
            )}
          </button>
        </div>

        {modalTab === 'sql' ? (
          <SqlSetupPanel />
        ) : (
      <div className="space-y-5 text-xs">
        {/* Status Banner */}
        <div className={`rounded-xl border p-4 flex items-start gap-3 ${meta.border} ${meta.bg}`}>
          <StatusIcon
            className={`w-5 h-5 shrink-0 mt-0.5 ${meta.text} ${
              cloudSync.mode === 'syncing' || cloudSync.mode === 'connecting' ? 'animate-spin' : ''
            }`}
          />
          <div className="min-w-0 space-y-1">
            <div className={`text-sm font-bold ${meta.text}`}>{meta.title}</div>
            <p className="text-slate-700 leading-relaxed">{meta.description}</p>
            {cloudSync.firebaseUser && (
              <div className="pt-1 text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>حساب مجاز دستگاه:</span>
                <span className="font-semibold text-slate-800" dir="ltr">
                  {cloudSync.firebaseUser.email || cloudSync.firebaseUser.displayName || 'متصل'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Error Details */}
        {cloudSync.lastError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3.5 flex items-start gap-2.5 text-rose-900">
            <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-bold">جزئیات خطای اخیر</div>
              <div className="leading-relaxed break-words">{cloudSync.lastError}</div>
            </div>
          </div>
        )}

        {/* Metrics Grid */}
        <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:grid-flow-row">
          <div className="p-3.5 border-b border-slate-200 sm:border-l">
            <div className="flex items-center justify-between text-slate-500">
              <span>وضعیت شبکه</span>
              {cloudSync.isOnline ? (
                <Wifi className="w-4 h-4 text-emerald-600" />
              ) : (
                <WifiOff className="w-4 h-4 text-amber-600" />
              )}
            </div>
            <div
              className={`mt-1 text-sm font-bold ${
                cloudSync.isOnline ? 'text-emerald-700' : 'text-amber-800'
              }`}
            >
              {cloudSync.isOnline ? 'آنلاین و متصل' : 'آفلاین (قطع ارتباط)'}
            </div>
          </div>

          <div className="p-3.5 border-b border-slate-200 lg:border-l">
            <div className="flex items-center justify-between text-slate-500">
              <span>تغییرات منتظر ارسال</span>
              <UploadCloud className="w-4 h-4 text-slate-400" />
            </div>
            <div
              className={`mt-1 text-sm font-bold tabular-nums ${
                cloudSync.pendingCount > 0 ? 'text-amber-800' : 'text-slate-900'
              }`}
            >
              {formatNumber(cloudSync.pendingCount)} مورد
            </div>
          </div>

          <div className="p-3.5 border-b border-slate-200 sm:border-l lg:border-l-0">
            <div className="flex items-center justify-between text-slate-500">
              <span>کانال‌های فعال زنده</span>
              <Server className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
              {formatNumber(cloudSync.activeListeners)} بخش
            </div>
          </div>

          <div className="p-3.5 border-b sm:border-b-0 border-slate-200 lg:border-l">
            <div className="flex items-center justify-between text-slate-500">
              <span>دریافت‌شده از سایر کاربران</span>
              <Users className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
              {formatNumber(cloudSync.remoteUpdatesReceived)} تغییر
            </div>
          </div>

          <div className="p-3.5 border-b sm:border-b-0 border-slate-200 sm:border-l">
            <div className="flex items-center justify-between text-slate-500">
              <span>مجموع ارسال موفق</span>
              <CheckCircle2 className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
              {formatNumber(cloudSync.recordsSyncedTotal)} رکورد
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-slate-500">آخرین همگام‌سازی موفق</div>
            <div className="mt-1 text-xs font-bold text-slate-900 tabular-nums">
              {formatDateTimeFa(cloudSync.lastSyncAt)}
            </div>
          </div>
        </div>

        {/* How it works / Separation from Private Cashier Login */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-slate-700 leading-relaxed">
          <div className="font-bold text-slate-900">
            نحوه کار در زمان قطعی شبکه و استفاده هم‌زمان چند کاربر
          </div>
          <ul className="list-disc pr-4 space-y-1">
            <li>
              <strong>عدم توقف عملیات:</strong> هنگام قطع شدن اینترنت، تمام فاکتورها، اسناد و تغییرات ابتدا روی حافظه پایدار و صف آفلاین دستگاه ذخیره می‌شوند و به محض برقراری ارتباط به‌صورت خودکار به سرور منتقل می‌شوند.
            </li>
            <li>
              <strong>عدم تداخل چند کاربر:</strong> هر رکورد (کالا، فاکتور، سند، شخص و شیفت صندوق) به‌صورت مستقل روی سرور ذخیره می‌شود؛ بنابراین کار هم‌زمان چند صندوقدار یا حسابدار باعث بازنویسی اطلاعات یکدیگر نمی‌شود.
            </li>
            <li>
              <strong>تفکیک از ورود خصوصی کاربران:</strong> فرم ورود برنامه کاملاً خصوصی (با نام کاربری و رمز عبور تعریف‌شده توسط مدیر) باقی می‌ماند و اتصال سرور فقط یک‌بار برای مجاز کردن این دستگاه/پایانه انجام می‌شود.
            </li>
          </ul>
        </div>

        {/* Full Push Inline Confirmation */}
        {confirmFullPush && isLinked && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
            <div className="flex items-start gap-2.5 text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold">تأیید ارسال کامل اطلاعات این دستگاه به سرور</div>
                <p className="leading-relaxed text-amber-900">
                  تمام اطلاعات فعلی این دستگاه در صف ارسال قرار می‌گیرد و روی دیتابیس مرکزی ذخیره یا به‌روزرسانی می‌شود. این کار معمولاً فقط در راه‌اندازی اولیه یا بازیابی لازم است.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmFullPush(false)}
                disabled={busyAction === 'push'}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleFullPush}
                disabled={busyAction === 'push'}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 rounded-lg"
              >
                {busyAction === 'push' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UploadCloud className="w-3.5 h-3.5" />
                )}
                <span>تأیید و ارسال کامل</span>
              </button>
            </div>
          </div>
        )}

        {/* Action Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-200">
          {!isLinked ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={busyAction === 'connect' || !cloudSync.isOnline}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors"
            >
              {busyAction === 'connect' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Server className="w-4 h-4" />
              )}
              <span>اتصال دستگاه به دیتابیس سرور</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleFlush}
                disabled={busyAction !== null || !cloudSync.isOnline}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors"
              >
                {busyAction === 'flush' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>همگام‌سازی اکنون</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmFullPush((v) => !v)}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-60 rounded-lg transition-colors"
              >
                <UploadCloud className="w-3.5 h-3.5 text-slate-500" />
                <span>ارسال کامل اطلاعات به سرور</span>
              </button>

              <button
                type="button"
                onClick={handleDisconnect}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 disabled:opacity-60 rounded-lg transition-colors"
              >
                {busyAction === 'disconnect' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Unplug className="w-3.5 h-3.5" />
                )}
                <span>قطع اتصال دستگاه</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg"
          >
            بستن
          </button>
        </div>
      </div>
        )}
      </div>
    </Modal>
  );
};
