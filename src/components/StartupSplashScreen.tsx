import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Scale,
  WifiOff,
} from 'lucide-react';
import {
  DEFAULT_GITHUB_UPDATE_BRANCH,
  DEFAULT_GITHUB_UPDATE_REPO,
  type UpdateStatusResponse,
  checkGithubUpdateSmart,
  emitUpdateCheckResult,
} from '../utils/githubUpdateClient';
import { toPersianDigits } from '../utils/format';

export interface StartupSplashScreenProps {
  storeName: string;
  currentVersion: string;
  lastInstalledTag: string;
  repo?: string;
  branch?: string;
  onContinue: (checkResult: UpdateStatusResponse | null) => void;
  onConfirmUpdate: (checkResult: UpdateStatusResponse) => void;
}

type SplashPhase = 'checking' | 'up_to_date' | 'update_available' | 'error';

export const StartupSplashScreen: React.FC<StartupSplashScreenProps> = ({
  storeName,
  currentVersion,
  lastInstalledTag,
  repo,
  branch,
  onContinue,
  onConfirmUpdate,
}) => {
  const effectiveRepo = repo?.trim() || DEFAULT_GITHUB_UPDATE_REPO;
  const effectiveBranch = branch?.trim() || DEFAULT_GITHUB_UPDATE_BRANCH;
  const effectiveCurrent = currentVersion.trim() || '1.0.0';
  const effectiveTag = lastInstalledTag.trim() || effectiveCurrent;

  const [phase, setPhase] = useState<SplashPhase>('checking');
  const [result, setResult] = useState<UpdateStatusResponse | null>(null);
  const [progress, setProgress] = useState(18);
  const autoAdvanceTimerRef = useRef<number | null>(null);

  const clearAutoAdvance = () => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  };

  const runVersionCheck = useCallback(async () => {
    clearAutoAdvance();
    setPhase('checking');
    setProgress(24);

    const stepTimer = window.setTimeout(() => setProgress(58), 220);

    try {
      const data = await checkGithubUpdateSmart({
        repo: effectiveRepo,
        branch: effectiveBranch,
        currentVersion: effectiveCurrent,
        lastInstalledTag: effectiveTag,
      });
      window.clearTimeout(stepTimer);
      setResult(data);
      emitUpdateCheckResult(data);

      if (data.ok && data.hasUpdate && data.latestVersion) {
        setProgress(100);
        setPhase('update_available');
        return;
      }

      if (data.ok) {
        setProgress(100);
        setPhase('up_to_date');
        autoAdvanceTimerRef.current = window.setTimeout(() => {
          onContinue(data);
        }, 1150);
        return;
      }

      setProgress(100);
      setPhase('error');
    } catch {
      window.clearTimeout(stepTimer);
      setProgress(100);
      setPhase('error');
    }
  }, [effectiveRepo, effectiveBranch, effectiveCurrent, effectiveTag, onContinue]);

  useEffect(() => {
    void runVersionCheck();
    return () => {
      clearAutoAdvance();
    };
  }, [runVersionCheck]);

  const handleContinueNow = () => {
    clearAutoAdvance();
    onContinue(result);
  };

  const handleConfirmUpdateNow = () => {
    clearAutoAdvance();
    if (result) {
      onConfirmUpdate(result);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[100] bg-[#081313] text-slate-100 flex items-center justify-center p-5 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="صفحه بارگذاری و بررسی نسخه میزان"
    >
      <div className="w-full max-w-xl bg-[#0d1e1e] border border-white/10 rounded-2xl p-7 sm:p-9 space-y-7">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-teal-700/90 border border-teal-500/30 flex items-center justify-center shrink-0">
              <Scale className="w-6 h-6 text-amber-200" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold text-white tracking-tight truncate">
                {storeName || 'میزان'}
              </h1>
              <div className="text-xs text-slate-300/75 mt-0.5 truncate">
                سامانه حسابداری، انبارداری و کنترل مالی
              </div>
            </div>
          </div>

          <div className="text-left shrink-0 text-xs text-slate-400 tabular-nums" dir="ltr">
            v{effectiveCurrent}
          </div>
        </div>

        {/* Version Comparison Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="border border-white/10 rounded-xl p-4 bg-white/[0.02]">
            <div className="text-xs text-slate-400">نسخه نصب‌شده</div>
            <div
              dir="ltr"
              className="mt-1.5 text-lg font-bold text-white tabular-nums text-right"
            >
              {effectiveTag}
            </div>
          </div>

          <div className="border border-white/10 rounded-xl p-4 bg-white/[0.02]">
            <div className="text-xs text-slate-400">آخرین نسخه در گیت‌هاب</div>
            <div
              dir="ltr"
              className="mt-1.5 text-lg font-bold text-amber-200 tabular-nums text-right truncate"
            >
              {phase === 'checking'
                ? 'در حال بررسی...'
                : result?.latestVersion
                  ? result.latestVersion
                  : phase === 'up_to_date'
                    ? effectiveTag
                    : 'نامشخص'}
            </div>
          </div>
        </div>

        {/* Repository line */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>مخزن مرجع به‌روزرسانی</span>
          <span dir="ltr" className="font-mono text-slate-200">
            {effectiveRepo} · {effectiveBranch}
          </span>
        </div>

        {/* Progress Bar */}
        <div className="space-y-2.5">
          <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width,background-color] duration-300 ease-out ${
                phase === 'update_available'
                  ? 'bg-amber-300'
                  : phase === 'error'
                    ? 'bg-rose-400'
                    : 'bg-teal-400'
              }`}
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="flex items-center gap-2 text-xs min-h-5">
            {phase === 'checking' && (
              <>
                <Loader2 className="w-3.5 h-3.5 text-teal-300 animate-spin shrink-0" />
                <span className="text-slate-300">
                  در حال مقایسه نسخه نصب‌شده با آخرین انتشار مخزن گیت‌هاب...
                </span>
              </>
            )}
            {phase === 'up_to_date' && (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                <span className="text-emerald-200 font-medium">
                  برنامه روی آخرین نسخه موجود قرار دارد. در حال ورود...
                </span>
              </>
            )}
            {phase === 'update_available' && (
              <>
                <Download className="w-4 h-4 text-amber-300 shrink-0" />
                <span className="text-amber-200 font-semibold">
                  نسخه جدید در گیت‌هاب منتشر شده است؛ برای به‌روزرسانی تأیید شما لازم است.
                </span>
              </>
            )}
            {phase === 'error' && (
              <>
                {result?.errorKind === 'network' || result?.errorKind === 'timeout' ? (
                  <WifiOff className="w-4 h-4 text-amber-300 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
                )}
                <span className="text-slate-300 leading-relaxed">
                  {result?.error || 'ارتباط با گیت‌هاب برقرار نشد؛ می‌توانید وارد برنامه شوید.'}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Changelog Preview when update is available */}
        {phase === 'update_available' && result && (
          <div className="border border-amber-300/25 bg-amber-300/[0.06] rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-amber-100">
                {result.releaseName || `تغییرات نسخه ${result.latestVersion}`}
              </span>
              {result.htmlUrl && (
                <a
                  href={result.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-amber-200 hover:text-amber-100 whitespace-nowrap shrink-0"
                >
                  <span>مشاهده در گیت‌هاب</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {result.changelog.length > 0 && (
              <ul className="space-y-1.5 text-xs text-slate-200 leading-relaxed list-disc pr-4">
                {result.changelog.slice(0, 4).map((line, idx) => (
                  <li key={`${idx}-${line.slice(0, 16)}`}>{line}</li>
                ))}
              </ul>
            )}

            <p className="text-[11px] text-slate-300/80 leading-relaxed pt-1 border-t border-white/10">
              به‌روزرسانی فقط پس از تأیید شما و تهیه نسخه پشتیبان کامل با کد کنترلی (Checksum) اجرا می‌شود.
            </p>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-white/10">
          {phase === 'error' && (
            <button
              type="button"
              onClick={() => void runVersionCheck()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:text-white border border-white/15 hover:border-white/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>بررسی مجدد</span>
            </button>
          )}

          {phase === 'update_available' ? (
            <>
              <button
                type="button"
                onClick={handleContinueNow}
                className="px-4 py-2.5 text-xs font-semibold text-slate-300 hover:text-white border border-white/15 hover:border-white/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                ادامه بدون به‌روزرسانی
              </button>
              <button
                type="button"
                onClick={handleConfirmUpdateNow}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-[#091515] bg-amber-300 hover:bg-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تأیید و به‌روزرسانی ایمن</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleContinueNow}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-600 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>{phase === 'checking' ? 'رد شدن و ورود به برنامه' : 'ورود به برنامه'}</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Quiet Footer */}
        <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
          <span>بررسی خودکار از سرور گیت‌هاب</span>
          <span className="tabular-nums">نسخه پایه {toPersianDigits(effectiveCurrent)}</span>
        </div>
      </div>
    </div>
  );
};
