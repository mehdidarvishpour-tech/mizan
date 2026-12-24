import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  GitBranch,
  History,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppUpdateLogEntry } from '../types/store';
import { formatJalaliDate, toPersianDigits } from '../utils/format';
import { Modal } from './Modal';

interface UpdateStatusResponse {
  ok: boolean;
  configured: boolean;
  repo?: string;
  branch?: string;
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  sourceType?: 'release' | 'commit';
  publishedAt?: string;
  htmlUrl?: string;
  changelog: string[];
  checkedAt: string;
  error?: string;
}

const POST_UPDATE_NOTICE_KEY = 'mizan_post_update_notice';
const AUTO_CHECK_INTERVAL_MS = 15 * 60 * 1000;

function formatDateTimeFa(iso?: string): string {
  if (!iso) return 'نامشخص';
  try {
    const datePart = formatJalaliDate(iso.slice(0, 10));
    const timePart = new Date(iso).toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} — ${timePart}`;
  } catch {
    return iso;
  }
}

export const AppUpdateBannerAndModal: React.FC = () => {
  const {
    state,
    updateSettings,
    exportNamedBackup,
    sqlSync,
    flushSqlOutboxNow,
    pushAllToSqlNow,
    notify,
  } = useStore();

  const repo = state.settings.githubUpdateRepo?.trim() || '';
  const branch = state.settings.githubUpdateBranch?.trim() || 'main';
  const autoCheck = state.settings.githubAutoCheckUpdates !== false;
  const currentVersion = state.settings.appVersion?.trim() || '1.0.0';
  const lastInstalledTag = state.settings.lastInstalledReleaseTag?.trim() || currentVersion;

  const [updateInfo, setUpdateInfo] = useState<UpdateStatusResponse | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyStep, setApplyStep] = useState<0 | 1 | 2 | 3>(0);
  const [completedEntry, setCompletedEntry] = useState<AppUpdateLogEntry | null>(null);
  const [postReloadNotice, setPostReloadNotice] = useState<AppUpdateLogEntry | null>(null);

  // Show changelog summary once after reload following an applied update
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(POST_UPDATE_NOTICE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as AppUpdateLogEntry;
        if (parsed && parsed.version) {
          setPostReloadNotice(parsed);
        }
        sessionStorage.removeItem(POST_UPDATE_NOTICE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const checkForUpdate = useCallback(async () => {
    if (!repo || !navigator.onLine) return;
    try {
      const qs = new URLSearchParams({
        repo,
        branch,
        currentVersion,
        lastInstalledTag,
      });
      const resp = await fetch(`/api/updates/status?${qs.toString()}`, {
        credentials: 'include',
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as UpdateStatusResponse;
      if (data.ok && data.configured && data.hasUpdate && data.latestVersion) {
        setUpdateInfo(data);
      } else if (data.ok && !data.hasUpdate) {
        setUpdateInfo(null);
      }
    } catch {
      // Silent background check failure
    }
  }, [repo, branch, currentVersion, lastInstalledTag]);

  useEffect(() => {
    if (!repo || !autoCheck) return;
    void checkForUpdate();
    const timer = window.setInterval(() => {
      void checkForUpdate();
    }, AUTO_CHECK_INTERVAL_MS);
    const onOnline = () => void checkForUpdate();
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [repo, autoCheck, checkForUpdate]);

  const handleConfirmBackupAndUpdate = async () => {
    if (!updateInfo?.latestVersion) return;
    setApplyError(null);
    setApplying(true);

    try {
      // Step 1: Create & download mandatory full JSON backup + sync SQL if connected
      setApplyStep(1);
      const { filename } = exportNamedBackup(`mizan-pre-update-${updateInfo.latestVersion}`);

      if (sqlSync.connected) {
        if (sqlSync.pendingCount > 0) {
          await flushSqlOutboxNow();
        } else {
          await pushAllToSqlNow();
        }
      }

      // Step 2: Confirm update with server & refresh caches / service worker
      setApplyStep(2);
      const resp = await fetch('/api/updates/apply', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          backupConfirmed: true,
          backupFilename: filename,
          version: updateInfo.latestVersion,
          releaseName: updateInfo.releaseName,
          changelog: updateInfo.changelog,
          htmlUrl: updateInfo.htmlUrl,
        }),
      });
      const data = (await resp.json()) as {
        ok: boolean;
        version?: string;
        releaseName?: string;
        backupFilename?: string;
        appliedAt?: string;
        changelog?: string[];
        htmlUrl?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setApplyError(data.error || 'تأیید و ثبت به‌روزرسانی با خطا مواجه شد.');
        setApplying(false);
        return;
      }

      // Best-effort refresh of app caches and service worker
      try {
        if ('caches' in window) {
          const cacheKeys = await caches.keys();
          await Promise.all(cacheKeys.map((key) => caches.delete(key)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
        }
      } catch {
        // Ignore cache/SW refresh errors in restricted environments
      }

      // Step 3: Record version & changelog in StoreSettings and show applied summary
      setApplyStep(3);
      const entry: AppUpdateLogEntry = {
        id: `upd-${Date.now()}`,
        version: data.version || updateInfo.latestVersion,
        previousVersion: currentVersion,
        releaseName: data.releaseName || updateInfo.releaseName || updateInfo.latestVersion,
        sourceType: updateInfo.sourceType || 'release',
        installedAt: data.appliedAt || new Date().toISOString(),
        backupFilename: data.backupFilename || filename,
        changelog:
          data.changelog && data.changelog.length > 0 ? data.changelog : updateInfo.changelog,
        htmlUrl: data.htmlUrl || updateInfo.htmlUrl,
      };

      const prevHistory = Array.isArray(state.settings.updateHistory)
        ? state.settings.updateHistory
        : [];
      updateSettings({
        appVersion: entry.version,
        lastInstalledReleaseTag: entry.version,
        lastUpdateCheckedAt: entry.installedAt,
        updateHistory: [entry, ...prevHistory].slice(0, 30),
      });

      try {
        sessionStorage.setItem(POST_UPDATE_NOTICE_KEY, JSON.stringify(entry));
      } catch {
        // ignore
      }

      setCompletedEntry(entry);
      setUpdateInfo(null);
      notify(`پشتیبان‌گیری انجام شد و نسخه ${entry.version} با موفقیت اعمال گردید.`);
    } catch {
      setApplyError('خطا در اجرای فرآیند به‌روزرسانی. فایل پشتیبان شما محفوظ است.');
    } finally {
      setApplying(false);
    }
  };

  const showBanner =
    Boolean(updateInfo?.hasUpdate && updateInfo.latestVersion) &&
    dismissedVersion !== updateInfo?.latestVersion &&
    !completedEntry;

  return (
    <>
      {showBanner && updateInfo && (
        <div className="bg-teal-900 text-white px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs border-b border-teal-800 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="truncate">
              نسخه جدید <strong dir="ltr" className="font-mono">{updateInfo.latestVersion}</strong>{' '}
              در گیت‌هاب منتشر شده است (نسخه فعلی:{' '}
              <span dir="ltr" className="font-mono">{updateInfo.currentVersion}</span>)
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCompletedEntry(null);
                setApplyError(null);
                setApplyStep(0);
                setModalOpen(true);
              }}
              className="px-3 py-1 bg-white text-teal-900 font-bold rounded-md hover:bg-teal-50 transition-colors whitespace-nowrap"
            >
              مشاهده تغییرات و به‌روزرسانی
            </button>
            <button
              type="button"
              onClick={() => setDismissedVersion(updateInfo.latestVersion || null)}
              className="p-1 text-teal-200 hover:text-white rounded"
              aria-label="بستن موقت اعلان آپدیت"
              title="بستن موقت"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Confirm & Execute Backup-First Update Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          if (!applying) {
            setModalOpen(false);
            if (completedEntry) setCompletedEntry(null);
          }
        }}
        title={
          completedEntry
            ? 'به‌روزرسانی انجام شد — گزارش تغییرات اعمال‌شده'
            : 'انتشار نسخه جدید در گیت‌هاب'
        }
        subtitle={
          completedEntry
            ? `نسخه ${completedEntry.version} پس از تهیه نسخه پشتیبان ثبت و اعمال گردید.`
            : 'ابتدا نسخه پشتیبان کامل از اطلاعات تهیه و دانلود می‌شود و سپس به‌روزرسانی انجام خواهد شد.'
        }
        size="lg"
      >
        {completedEntry ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <div className="text-sm font-bold text-emerald-900">
                  ارتقا از{' '}
                  <span dir="ltr" className="font-mono">
                    {completedEntry.previousVersion || currentVersion}
                  </span>{' '}
                  به{' '}
                  <span dir="ltr" className="font-mono">
                    {completedEntry.version}
                  </span>{' '}
                  با موفقیت انجام شد
                </div>
                <div className="text-emerald-800 flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                  <span>زمان: {formatDateTimeFa(completedEntry.installedAt)}</span>
                  <span>
                    فایل پشتیبان:{' '}
                    <strong dir="ltr" className="font-mono">
                      {completedEntry.backupFilename}
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="font-bold text-slate-900">تغییرات انجام‌شده در این نسخه:</div>
              <ul className="list-disc pr-5 space-y-1.5 text-slate-700 leading-relaxed">
                {completedEntry.changelog.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {completedEntry.htmlUrl ? (
                <a
                  href={completedEntry.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-teal-800 font-semibold hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>مشاهده جزئیات انتشار در گیت‌هاب</span>
                </a>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    setCompletedEntry(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  بستن
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>بارگذاری مجدد برنامه</span>
                </button>
              </div>
            </div>
          </div>
        ) : updateInfo ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] text-slate-500">نسخه فعلی نصب‌شده</div>
                <div dir="ltr" className="text-sm font-bold font-mono text-slate-900 mt-0.5 text-right">
                  {updateInfo.currentVersion}
                </div>
              </div>
              <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3">
                <div className="text-[11px] text-teal-700">نسخه جدید در گیت‌هاب</div>
                <div dir="ltr" className="text-sm font-bold font-mono text-teal-900 mt-0.5 text-right">
                  {updateInfo.latestVersion}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-900">
                  {updateInfo.releaseName || updateInfo.latestVersion}
                </div>
                {updateInfo.publishedAt && (
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    انتشار: {formatDateTimeFa(updateInfo.publishedAt)}
                  </span>
                )}
              </div>
              <ul className="list-disc pr-5 space-y-1.5 text-slate-700 leading-relaxed max-h-52 overflow-y-auto">
                {updateInfo.changelog.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 font-bold text-slate-800">
                <ShieldCheck className="w-4 h-4 text-teal-700" />
                <span>مراحل ایمن به‌روزرسانی</span>
              </div>
              <ol className="space-y-1.5 pr-1">
                <li className="flex items-center gap-2 text-slate-700">
                  {applyStep > 1 ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : applyStep === 1 && applying ? (
                    <Loader2 className="w-3.5 h-3.5 text-teal-700 animate-spin shrink-0" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded-full border border-slate-300 text-[9px] flex items-center justify-center shrink-0 tabular-nums">
                      ۱
                    </span>
                  )}
                  <span>
                    تهیه و دانلود نسخه پشتیبان کامل (JSON)
                    {sqlSync.connected ? ' + همگام‌سازی کامل با دیتابیس SQL' : ''}
                  </span>
                </li>
                <li className="flex items-center gap-2 text-slate-700">
                  {applyStep > 2 ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : applyStep === 2 && applying ? (
                    <Loader2 className="w-3.5 h-3.5 text-teal-700 animate-spin shrink-0" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded-full border border-slate-300 text-[9px] flex items-center justify-center shrink-0 tabular-nums">
                      ۲
                    </span>
                  )}
                  <span>اعمال به‌روزرسانی و نوسازی حافظه موقت برنامه</span>
                </li>
                <li className="flex items-center gap-2 text-slate-700">
                  {applyStep >= 3 ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded-full border border-slate-300 text-[9px] flex items-center justify-center shrink-0 tabular-nums">
                      ۳
                    </span>
                  )}
                  <span>ثبت در تاریخچه نسخه‌ها و نمایش گزارش تغییرات انجام‌شده</span>
                </li>
              </ol>
            </div>

            {applyError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{applyError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {updateInfo.htmlUrl ? (
                <a
                  href={updateInfo.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-slate-600 hover:text-teal-800 font-medium"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>مشاهده در گیت‌هاب</span>
                </a>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-60"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => void handleConfirmBackupAndUpdate()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
                >
                  {applying ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>تأیید: پشتیبان‌گیری و به‌روزرسانی</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Post-Reload Changelog Summary Modal */}
      <Modal
        open={Boolean(postReloadNotice)}
        onClose={() => setPostReloadNotice(null)}
        title="تغییرات نسخه جدید اعمال شد"
        subtitle={
          postReloadNotice
            ? `نسخه فعلی: ${postReloadNotice.version} — فایل پشتیبان: ${postReloadNotice.backupFilename}`
            : undefined
        }
        size="md"
      >
        {postReloadNotice && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                برنامه با موفقیت به نسخه{' '}
                <strong dir="ltr" className="font-mono">{postReloadNotice.version}</strong>{' '}
                به‌روزرسانی شد.
              </span>
            </div>
            <ul className="list-disc pr-5 space-y-1.5 text-slate-700 leading-relaxed">
              {postReloadNotice.changelog.map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPostReloadNotice(null)}
                className="px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                متوجه شدم
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};

export const GithubUpdateSettingsPanel: React.FC = () => {
  const { state, updateSettings, notify } = useStore();
  const [repo, setRepo] = useState(state.settings.githubUpdateRepo || '');
  const [branch, setBranch] = useState(state.settings.githubUpdateBranch || 'main');
  const [autoCheck, setAutoCheck] = useState(state.settings.githubAutoCheckUpdates !== false);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<UpdateStatusResponse | null>(null);

  const currentVersion = state.settings.appVersion || '1.0.0';
  const lastInstalledTag = state.settings.lastInstalledReleaseTag || currentVersion;
  const history = Array.isArray(state.settings.updateHistory) ? state.settings.updateHistory : [];

  const handleSave = () => {
    const cleanRepo = repo
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    const cleanBranch = branch.trim() || 'main';
    updateSettings({
      githubUpdateRepo: cleanRepo,
      githubUpdateBranch: cleanBranch,
      githubAutoCheckUpdates: autoCheck,
    });
    setRepo(cleanRepo);
    setBranch(cleanBranch);
    notify('تنظیمات بررسی خودکار آپدیت از گیت‌هاب ذخیره شد.');
  };

  const handleManualCheck = async () => {
    const cleanRepo = repo
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    const cleanBranch = branch.trim() || 'main';
    if (!cleanRepo) {
      notify('ابتدا نام مخزن گیت‌هاب (owner/repo) را وارد کنید.', 'error');
      return;
    }
    setChecking(true);
    setCheckResult(null);
    try {
      const qs = new URLSearchParams({
        repo: cleanRepo,
        branch: cleanBranch,
        currentVersion,
        lastInstalledTag,
      });
      const resp = await fetch(`/api/updates/status?${qs.toString()}`, {
        credentials: 'include',
      });
      const data = (await resp.json()) as UpdateStatusResponse;
      setCheckResult(data);
      updateSettings({ lastUpdateCheckedAt: data.checkedAt });
      if (data.ok && data.hasUpdate) {
        notify(`نسخه جدید ${data.latestVersion} در گیت‌هاب شناسایی شد.`);
      } else if (data.ok && !data.hasUpdate) {
        notify('برنامه شما روی آخرین نسخه است.', 'info');
      } else if (data.error) {
        notify(data.error, 'error');
      }
    } catch {
      setCheckResult({
        ok: false,
        configured: true,
        hasUpdate: false,
        currentVersion,
        changelog: [],
        checkedAt: new Date().toISOString(),
        error: 'ارتباط با سرویس بررسی آپدیت برقرار نشد.',
      });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-bold text-slate-900">
              بررسی و به‌روزرسانی خودکار از گیت‌هاب
            </h3>
            <p className="text-slate-500 leading-relaxed">
              در صورت انتشار نسخه یا تغییر جدید در مخزن گیت‌هاب، اعلان آپدیت به‌صورت خودکار نمایش داده می‌شود و پس از تأیید، ابتدا نسخه پشتیبان کامل گرفته شده و سپس تغییرات اعمال و گزارش می‌شوند.
            </p>
          </div>
          <div className="text-[11px] text-slate-600 tabular-nums border border-slate-200 bg-slate-50 rounded-lg px-3 py-1.5">
            نسخه فعلی:{' '}
            <strong dir="ltr" className="font-mono text-slate-900">
              {currentVersion}
            </strong>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <label htmlFor="gh-update-repo" className="block font-semibold text-slate-700">
              نام مخزن گیت‌هاب (owner/repo)
            </label>
            <input
              id="gh-update-repo"
              type="text"
              dir="ltr"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="your-org/mizan-accounting"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="gh-update-branch" className="block font-semibold text-slate-700">
              شاخه (Branch)
            </label>
            <div className="relative">
              <GitBranch className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gh-update-branch"
                type="text"
                dir="ltr"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
                className="w-full pr-8 pl-3 py-2 text-xs font-mono border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={autoCheck}
            onChange={(e) => setAutoCheck(e.target.checked)}
            className="rounded border-slate-300 text-teal-700"
          />
          <span>بررسی خودکار هنگام باز شدن برنامه و هر ۱۵ دقیقه یک‌بار</span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="text-[11px] text-slate-500 tabular-nums">
            آخرین بررسی:{' '}
            {state.settings.lastUpdateCheckedAt
              ? formatDateTimeFa(state.settings.lastUpdateCheckedAt)
              : 'هنوز انجام نشده'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleManualCheck()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-60"
            >
              {checking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>بررسی دستی آپدیت همین حالا</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <span>ذخیره تنظیمات آپدیت</span>
            </button>
          </div>
        </div>

        {checkResult && (
          <div
            className={`rounded-lg border p-3 space-y-1.5 ${
              !checkResult.ok
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : checkResult.hasUpdate
                  ? 'border-amber-200 bg-amber-50 text-amber-950'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {!checkResult.ok ? (
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{checkResult.error || 'خطا در بررسی مخزن گیت‌هاب.'}</span>
              </div>
            ) : checkResult.hasUpdate ? (
              <div className="space-y-1.5">
                <div className="font-bold">
                  نسخه جدید{' '}
                  <span dir="ltr" className="font-mono">{checkResult.latestVersion}</span>{' '}
                  موجود است (اعلان بالای صفحه برای پشتیبان‌گیری و به‌روزرسانی فعال می‌شود).
                </div>
                <ul className="list-disc pr-5 space-y-0.5 text-[11px]">
                  {checkResult.changelog.slice(0, 6).map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>برنامه روی آخرین نسخه موجود در مخزن گیت‌هاب قرار دارد.</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Installed Updates History */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 font-bold text-slate-900">
          <History className="w-4 h-4 text-teal-700" />
          <span>تاریخچه به‌روزرسانی‌های انجام‌شده ({toPersianDigits(history.length)})</span>
        </div>

        {history.length === 0 ? (
          <div className="p-6 text-center text-slate-500">
            هنوز هیچ به‌روزرسانی از گیت‌هاب ثبت نشده است.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-4">نسخه</th>
                  <th className="py-2.5 px-4">تاریخ نصب</th>
                  <th className="py-2.5 px-4">فایل پشتیبان قبل از آپدیت</th>
                  <th className="py-2.5 px-4">خلاصه تغییرات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((item) => (
                  <tr key={item.id} className="align-top hover:bg-slate-50/60">
                    <td className="py-3 px-4 font-mono font-bold text-teal-800 whitespace-nowrap" dir="ltr">
                      {item.version}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap tabular-nums">
                      {formatDateTimeFa(item.installedAt)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-700" dir="ltr">
                      {item.backupFilename}
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      <ul className="list-disc pr-4 space-y-0.5 text-[11px]">
                        {item.changelog.slice(0, 4).map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
