import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';
import { toPersianDigits } from '../utils/format';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'banner' | 'compact';
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'sidebar',
  className = '',
}) => {
  const { canPromptInstall, isStandalone, isInstalled, isIOSSafari, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isStandalone || isInstalled) {
    if (variant === 'banner') {
      return (
        <div
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 text-xs font-medium ${className}`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>اپلیکیشن روی دستگاه نصب شده است</span>
        </div>
      );
    }
    return null;
  }

  const handleClick = async () => {
    if (canPromptInstall) {
      await promptInstall();
      return;
    }
    setShowIOSGuide(true);
  };

  return (
    <>
      {variant === 'sidebar' && (
        <button
          type="button"
          onClick={handleClick}
          className={`w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap ${className}`}
        >
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
          <span>نصب نسخه موبایل (آفلاین)</span>
        </button>
      )}

      {variant === 'compact' && (
        <button
          type="button"
          onClick={handleClick}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap ${className}`}
          title="نصب اپلیکیشن برای استفاده آفلاین روی موبایل"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>نصب اپلیکیشن</span>
        </button>
      )}

      {variant === 'banner' && (
        <button
          type="button"
          onClick={handleClick}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 ${className}`}
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span>{canPromptInstall ? 'نصب روی موبایل' : 'راهنمای نصب روی موبایل'}</span>
        </button>
      )}

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowIOSGuide(false);
          }}
        >
          <div className="w-full max-w-sm bg-white rounded-xl border border-slate-200 shadow-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">نصب میزان روی موبایل</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    دسترسی سریع و صدور فاکتور بدون اینترنت
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                aria-label="بستن"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOSSafari ? (
              <ol className="space-y-2.5 text-xs text-slate-700 leading-relaxed bg-slate-50 rounded-lg p-3.5 border border-slate-200">
                <li className="flex items-start gap-2">
                  <span className="font-bold text-teal-700 shrink-0">۱.</span>
                  <span>
                    در پایین مرورگر سافاری روی دکمه اشتراک‌گذاری{' '}
                    <Share className="w-3.5 h-3.5 inline-block mx-0.5 text-teal-700" /> (Share) بزنید.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-bold text-teal-700 shrink-0">۲.</span>
                  <span>گزینه «Add to Home Screen» (افزودن به صفحه اصلی) را انتخاب کنید.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-bold text-teal-700 shrink-0">۳.</span>
                  <span>روی Add بزنید؛ اپلیکیشن «میزان» آماده کار آفلاین روی گوشی است.</span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-xs text-slate-700 leading-relaxed bg-slate-50 rounded-lg p-3.5 border border-slate-200">
                <li className="flex items-start gap-2">
                  <span className="font-bold text-teal-700 shrink-0">۱.</span>
                  <span>منوی مرورگر (سه نقطه بالای صفحه در کروم یا اج) را باز کنید.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-bold text-teal-700 shrink-0">۲.</span>
                  <span>گزینه «Install app» یا «Add to Home screen» (نصب برنامه) را انتخاب کنید.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-bold text-teal-700 shrink-0">۳.</span>
                  <span>پس از نصب، حتی بدون اتصال اینترنت می‌توانید فاکتور فروش صادر کنید.</span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              متوجه شدم
            </button>
          </div>
        </div>
      )}
    </>
  );
};

interface OfflineIndicatorProps {
  pendingCount: number;
  serverPendingCount?: number;
  onOpenOfflineView: () => void;
  onOpenServerSync?: () => void;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  pendingCount,
  serverPendingCount = 0,
  onOpenOfflineView,
  onOpenServerSync,
}) => {
  const isOnline = useOnlineStatus();

  if (isOnline && serverPendingCount <= 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 no-print"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
        {!isOnline ? (
          <span className="font-semibold">
            حالت آفلاین فعال است — عملیات متوقف نمی‌شود و تغییرات پس از اتصال شبکه خودکار در سرور ثبت می‌شوند.
          </span>
        ) : (
          <span className="font-semibold">
            تغییرات آفلاین در صف انتظار انتقال به دیتابیس سرور قرار دارند.
          </span>
        )}
        {pendingCount > 0 && (
          <span className="font-bold tabular-nums text-amber-800">
            ({toPersianDigits(pendingCount)} فاکتور موبایل)
          </span>
        )}
        {serverPendingCount > 0 && (
          <span className="font-bold tabular-nums text-amber-800">
            ({toPersianDigits(serverPendingCount)} تغییر در صف سرور)
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {onOpenServerSync && (
          <button
            type="button"
            onClick={onOpenServerSync}
            className="px-2.5 py-1 rounded-md bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-semibold transition-colors whitespace-nowrap"
          >
            وضعیت صف سرور
          </button>
        )}
        {!isOnline && (
          <button
            type="button"
            onClick={onOpenOfflineView}
            className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold transition-colors whitespace-nowrap"
          >
            مدیریت صف آفلاین
          </button>
        )}
      </div>
    </div>
  );
};
