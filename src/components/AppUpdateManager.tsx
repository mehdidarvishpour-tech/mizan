import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  GitBranch,
  History,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppUpdateLogEntry } from '../types/store';
import { formatJalaliDate, formatNumber, toPersianDigits } from '../utils/format';
import {
  DEFAULT_GITHUB_UPDATE_BRANCH,
  DEFAULT_GITHUB_UPDATE_REPO,
  OPEN_UPDATE_MODAL_EVENT,
  PENDING_UPDATE_KEY,
  UPDATE_RESULT_EVENT,
  applyUpdateSmart,
  checkGithubUpdateSmart,
  emitUpdateCheckResult,
  normalizeGithubRepoInput,
  type UpdateStatusResponse,
} from '../utils/githubUpdateClient';
import {
  type IntegrityVerificationReport,
  type StoreIntegrityManifest,
  formatBytesFa,
  loadPreUpdateManifest,
  verifyStoreIntegrityAgainstManifest,
} from '../utils/updateIntegrity';
import { Modal } from './Modal';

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

function getStorageLabelFa(storedIn: StoreIntegrityManifest['storedIn']): string {
  switch (storedIn) {
    case 'indexeddb_and_local':
      return 'فایل SQL + حافظه ایمن مرورگر (IndexedDB و LocalStorage)';
    case 'indexeddb':
      return 'فایل SQL + پایگاه داده داخلی مرورگر (IndexedDB)';
    case 'local':
      return 'فایل SQL + حافظه محلی مرورگر (LocalStorage)';
    default:
      return 'فایل SQL دانلودشده روی سیستم شما';
  }
}

export const AppUpdateBannerAndModal: React.FC = () => {
  const {
    state,
    updateSettings,
    createVerifiedPreUpdateBackup,
    restoreLastPreUpdateBackup,
    importBackup,
    sqlSync,
    flushSqlOutboxNow,
    pushAllToSqlNow,
    notify,
  } = useStore();

  const repo = state.settings.githubUpdateRepo?.trim() || DEFAULT_GITHUB_UPDATE_REPO;
  const branch = state.settings.githubUpdateBranch?.trim() || DEFAULT_GITHUB_UPDATE_BRANCH;
  const autoCheck = state.settings.githubAutoCheckUpdates !== false;
  const currentVersion = state.settings.appVersion?.trim() || '1.0.0';
  const lastInstalledTag = state.settings.lastInstalledReleaseTag?.trim() || currentVersion;

  const [updateInfo, setUpdateInfo] = useState<UpdateStatusResponse | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Strict 2-step mandatory backup gate state
  const [backupAcknowledged, setBackupAcknowledged] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [verifiedManifest, setVerifiedManifest] = useState<StoreIntegrityManifest | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyStep, setApplyStep] = useState<0 | 1 | 2 | 3>(0);
  const [completedEntry, setCompletedEntry] = useState<AppUpdateLogEntry | null>(null);
  const [completedIntegrity, setCompletedIntegrity] =
    useState<IntegrityVerificationReport | null>(null);

  // Post-reload notice & zero-data-loss verification
  const [postReloadNotice, setPostReloadNotice] = useState<AppUpdateLogEntry | null>(null);
  const [postReloadIntegrity, setPostReloadIntegrity] =
    useState<IntegrityVerificationReport | null>(null);
  const [integrityAlert, setIntegrityAlert] = useState<{
    manifest: StoreIntegrityManifest;
    report: IntegrityVerificationReport;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);

  // Verify integrity automatically after reload following an update
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(POST_UPDATE_NOTICE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as AppUpdateLogEntry;
        if (parsed && parsed.version) {
          setPostReloadNotice(parsed);
          const manifest = loadPreUpdateManifest();
          if (manifest) {
            const report = verifyStoreIntegrityAgainstManifest(manifest, state);
            setPostReloadIntegrity(report);
            if (!report.intact) {
              setIntegrityAlert({ manifest, report });
            }
            const prevHistory = Array.isArray(state.settings.updateHistory)
              ? state.settings.updateHistory
              : [];
            if (prevHistory.some((h) => h.id === parsed.id && h.integrityVerifiedAfterUpdate === undefined)) {
              updateSettings({
                updateHistory: prevHistory.map((h) =>
                  h.id === parsed.id
                    ? { ...h, integrityVerifiedAfterUpdate: report.intact }
                    : h
                ),
              });
            }
          }
        }
        sessionStorage.removeItem(POST_UPDATE_NOTICE_KEY);
      }
    } catch {
      // ignore storage errors
    }
    // Run once on initial boot after reload
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const checkForUpdate = useCallback(async () => {
    if (!repo || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    const data = await checkGithubUpdateSmart({
      repo,
      branch,
      currentVersion,
      lastInstalledTag,
    });
    if (data.ok && data.configured && data.hasUpdate && data.latestVersion) {
      setUpdateInfo(data);
    } else if (data.ok && !data.hasUpdate) {
      setUpdateInfo(null);
    }
  }, [repo, branch, currentVersion, lastInstalledTag]);

  useEffect(() => {
    const onManualResult = (ev: Event) => {
      const detail = (ev as CustomEvent<UpdateStatusResponse>).detail;
      if (!detail) return;
      if (detail.ok && detail.configured && detail.hasUpdate && detail.latestVersion) {
        setDismissedVersion(null);
        setUpdateInfo(detail);
      } else if (detail.ok && !detail.hasUpdate) {
        setUpdateInfo(null);
      }
    };
    const onOpenModal = (ev: Event) => {
      const detail = (ev as CustomEvent<UpdateStatusResponse | undefined>).detail;
      if (detail && detail.ok && detail.configured && detail.hasUpdate && detail.latestVersion) {
        setDismissedVersion(null);
        setUpdateInfo(detail);
        setModalOpen(true);
      } else {
        setModalOpen(true);
      }
    };
    window.addEventListener(UPDATE_RESULT_EVENT, onManualResult);
    window.addEventListener(OPEN_UPDATE_MODAL_EVENT, onOpenModal);

    // If user confirmed update from the startup splash/landing screen before signing in, open the safe backup-gated modal automatically.
    try {
      const pendingRaw = sessionStorage.getItem(PENDING_UPDATE_KEY);
      if (pendingRaw) {
        const pending = JSON.parse(pendingRaw) as UpdateStatusResponse;
        sessionStorage.removeItem(PENDING_UPDATE_KEY);
        if (pending?.ok && pending.configured && pending.hasUpdate && pending.latestVersion) {
          setDismissedVersion(null);
          setUpdateInfo(pending);
          setModalOpen(true);
        }
      }
    } catch {
      // ignore storage errors
    }

    return () => {
      window.removeEventListener(UPDATE_RESULT_EVENT, onManualResult);
      window.removeEventListener(OPEN_UPDATE_MODAL_EVENT, onOpenModal);
    };
  }, []);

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

  const resetUpdateModalState = () => {
    setCompletedEntry(null);
    setCompletedIntegrity(null);
    setApplyError(null);
    setApplyStep(0);
    setBackupAcknowledged(false);
    setVerifiedManifest(null);
  };

  // STEP 1 (MANDATORY): Create, round-trip verify, checksum, store & download backup
  const handleRunMandatoryBackup = async () => {
    if (!updateInfo?.latestVersion) return;
    setApplyError(null);
    setBackingUp(true);
    setApplyStep(1);
    try {
      if (sqlSync.connected) {
        if (sqlSync.pendingCount > 0) {
          await flushSqlOutboxNow();
        } else {
          await pushAllToSqlNow();
        }
      }
      const res = await createVerifiedPreUpdateBackup(updateInfo.latestVersion);
      if (!res.ok || !res.manifest) {
        setApplyError(
          res.error || 'پشتیبان‌گیری اجباری ناموفق بود؛ به‌روزرسانی به هیچ عنوان انجام نمی‌شود.'
        );
        setVerifiedManifest(null);
        setApplyStep(0);
        return;
      }
      setVerifiedManifest(res.manifest);
      setApplyStep(1);
    } catch {
      setApplyError('خطا در تهیه نسخه پشتیبان اجباری؛ به‌روزرسانی متوقف شد.');
      setVerifiedManifest(null);
      setApplyStep(0);
    } finally {
      setBackingUp(false);
    }
  };

  // STEP 2: Apply update strictly gated on verifiedManifest + backupAcknowledged
  const handleApplyAfterVerifiedBackup = async () => {
    if (!updateInfo?.latestVersion) return;
    if (!verifiedManifest || !verifiedManifest.checksum || verifiedManifest.backupSizeBytes <= 0) {
      setApplyError('ابتدا باید مرحله ۱ (تهیه و راستی‌آزمایی نسخه پشتیبان اجباری) با موفقیت انجام شود.');
      return;
    }
    if (!backupAcknowledged) {
      setApplyError('لطفاً تیک تأیید دریافت و نگهداری فایل پشتیبان را فعال کنید.');
      return;
    }

    setApplyError(null);
    setApplying(true);

    try {
      setApplyStep(2);
      const data = await applyUpdateSmart({
        backupConfirmed: true,
        backupFilename: verifiedManifest.backupFilename,
        backupChecksum: verifiedManifest.checksum,
        backupSizeBytes: verifiedManifest.backupSizeBytes,
        preUpdateTotalRecords: verifiedManifest.totalRecords,
        version: updateInfo.latestVersion,
        releaseName: updateInfo.releaseName,
        changelog: updateInfo.changelog,
        htmlUrl: updateInfo.htmlUrl,
      });
      if (!data.ok) {
        setApplyError(data.error || 'تأیید و ثبت به‌روزرسانی با خطا مواجه شد.');
        setApplying(false);
        return;
      }

      // Refresh app caches & service worker WITHOUT clearing localStorage or IndexedDB user data!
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

      setApplyStep(3);
      const integrityNow = verifyStoreIntegrityAgainstManifest(verifiedManifest, state);
      const entry: AppUpdateLogEntry = {
        id: `upd-${Date.now()}`,
        version: data.version || updateInfo.latestVersion,
        previousVersion: currentVersion,
        releaseName: data.releaseName || updateInfo.releaseName || updateInfo.latestVersion,
        sourceType: updateInfo.sourceType || 'release',
        installedAt: data.appliedAt || new Date().toISOString(),
        backupFilename: data.backupFilename || verifiedManifest.backupFilename,
        backupSizeBytes: data.backupSizeBytes || verifiedManifest.backupSizeBytes,
        backupChecksum: data.backupChecksum || verifiedManifest.checksum,
        backupVerified: true,
        preUpdateTotalRecords: verifiedManifest.totalRecords,
        integrityVerifiedAfterUpdate: integrityNow.intact,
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
      setCompletedIntegrity(integrityNow);
      if (!integrityNow.intact) {
        setIntegrityAlert({ manifest: verifiedManifest, report: integrityNow });
      }
      setUpdateInfo(null);
      notify(
        integrityNow.intact
          ? `پشتیبان‌گیری تأیید شد، نسخه ${entry.version} اعمال گردید و تمام اطلاعات دست‌نخورده حفظ شدند.`
          : 'هشدار: پس از به‌روزرسانی مغایرت در تعداد برخی داده‌ها شناسایی شد. امکان بازیابی فوری فعال است.',
        integrityNow.intact ? 'success' : 'error'
      );
    } catch {
      setApplyError('خطا در اجرای فرآیند به‌روزرسانی. فایل پشتیبان و داده‌های شما کاملاً محفوظ هستند.');
    } finally {
      setApplying(false);
    }
  };

  const handleInstantRestore = async () => {
    setRestoring(true);
    try {
      const res = await restoreLastPreUpdateBackup();
      if (res.ok) {
        setIntegrityAlert(null);
        setPostReloadIntegrity(null);
        notify('تمامی اطلاعات با موفقیت از نسخه پشتیبان قبل از آپدیت بازیابی شدند.');
      } else {
        notify(res.error || 'خطا در بازیابی خودکار پشتیبان.', 'error');
      }
    } finally {
      setRestoring(false);
    }
  };

  const handleRestoreFromFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const ok = importBackup(reader.result);
        if (ok) {
          setIntegrityAlert(null);
          notify(`فایل پشتیبان «${file.name}» با موفقیت بازیابی شد.`);
        }
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const showBanner =
    Boolean(updateInfo?.hasUpdate && updateInfo.latestVersion) &&
    dismissedVersion !== updateInfo?.latestVersion &&
    !completedEntry;

  return (
    <>
      <input
        ref={restoreFileInputRef}
        type="file"
        accept=".sql,.json,.txt"
        onChange={handleRestoreFromFile}
        className="hidden"
      />

      {/* Persistent Red Alert ONLY if post-update integrity detects any missing record */}
      {integrityAlert && (
        <div className="bg-rose-700 text-white px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs border-b border-rose-800 no-print">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-200" />
            <div className="space-y-0.5">
              <div className="font-bold">
                هشدار حفاظت از داده‌ها: کاهش غیرمنتظره در تعداد رکوردها پس از به‌روزرسانی شناسایی شد!
              </div>
              <div className="text-rose-100">
                {integrityAlert.report.missingCollections
                  .map(
                    (c) =>
                      `${c.label} (قبل: ${toPersianDigits(c.before)} ← بعد: ${toPersianDigits(c.after)})`
                  )
                  .join(' · ')}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={restoring}
              onClick={() => void handleInstantRestore()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-rose-800 font-bold rounded-md hover:bg-rose-50 disabled:opacity-60"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{restoring ? 'در حال بازیابی...' : 'بازیابی فوری از پشتیبان'}</span>
            </button>
            <button
              type="button"
              onClick={() => restoreFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-800 border border-rose-500 text-white font-semibold rounded-md hover:bg-rose-900"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>انتخاب فایل SQL</span>
            </button>
          </div>
        </div>
      )}

      {showBanner && updateInfo && (
        <div className="bg-teal-900 text-white px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs border-b border-teal-800 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="truncate">
              نسخه جدید <strong dir="ltr" className="font-mono">{updateInfo.latestVersion}</strong>{' '}
              آماده است — پیش از به‌روزرسانی، پشتیبان‌گیری کامل و تأیید سلامت داده{' '}
              <strong>الزامی</strong> است.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                resetUpdateModalState();
                setModalOpen(true);
              }}
              className="px-3 py-1 bg-white text-teal-900 font-bold rounded-md hover:bg-teal-50 transition-colors whitespace-nowrap"
            >
              پشتیبان‌گیری و به‌روزرسانی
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

      {/* Confirm & Execute Strictly Backup-Gated Update Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          if (!applying && !backingUp) {
            setModalOpen(false);
            if (completedEntry) resetUpdateModalState();
          }
        }}
        title={
          completedEntry
            ? 'به‌روزرسانی انجام شد — تأیید سلامت و حفظ کامل اطلاعات'
            : 'به‌روزرسانی ایمن (پشتیبان‌گیری اجباری پیش از هر تغییر)'
        }
        subtitle={
          completedEntry
            ? `نسخه ${completedEntry.version} پس از تهیه و راستی‌آزمایی نسخه پشتیبان اعمال گردید.`
            : 'هیچ داده‌ای هنگام به‌روزرسانی حذف یا تغییر داده نمی‌شود و تا پیش از تأیید پشتیبان، دکمه به‌روزرسانی قفل است.'
        }
        size="lg"
      >
        {completedEntry ? (
          <div className="space-y-4 text-xs">
            <div
              className={`rounded-xl border p-4 flex items-start gap-3 ${
                completedIntegrity && !completedIntegrity.intact
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              {completedIntegrity && !completedIntegrity.intact ? (
                <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 min-w-0">
                <div className="text-sm font-bold">
                  {completedIntegrity && !completedIntegrity.intact
                    ? 'هشدار: مغایرت در برخی داده‌ها مشاهده شد'
                    : `ارتقا از ${completedEntry.previousVersion || currentVersion} به ${completedEntry.version} بدون حذف یا تغییر هیچ داده‌ای انجام شد`}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums text-[11px]">
                  <span>زمان: {formatDateTimeFa(completedEntry.installedAt)}</span>
                  <span>
                    فایل پشتیبان:{' '}
                    <strong dir="ltr" className="font-mono">
                      {completedEntry.backupFilename}
                    </strong>
                  </span>
                  {completedEntry.backupChecksum && (
                    <span>
                      Checksum:{' '}
                      <strong dir="ltr" className="font-mono">
                        {completedEntry.backupChecksum.slice(0, 12)}…
                      </strong>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {completedIntegrity && (
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between font-bold text-slate-800">
                  <span>گزارش تطبیق تعداد رکوردها (قبل و بعد از آپدیت)</span>
                  <span className="tabular-nums text-[11px]">
                    کل رکوردها: {toPersianDigits(completedIntegrity.totalBefore)} ←{' '}
                    {toPersianDigits(completedIntegrity.totalAfter)}
                  </span>
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
                  {[
                    ...completedIntegrity.missingCollections,
                    ...completedIntegrity.preservedCollections,
                  ].map((row) => (
                    <div
                      key={row.key}
                      className="px-4 py-1.5 flex items-center justify-between text-[11px]"
                    >
                      <span className="text-slate-700">{row.label}</span>
                      <span
                        className={`font-bold tabular-nums ${
                          row.delta < 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {toPersianDigits(row.before)} ← {toPersianDigits(row.after)}{' '}
                        {row.delta < 0 ? '(ناقص!)' : '✓'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="font-bold text-slate-900">تغییرات اعمال‌شده در این نسخه:</div>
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
                {completedIntegrity && !completedIntegrity.intact && (
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => void handleInstantRestore()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>بازیابی فوری از پشتیبان</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    resetUpdateModalState();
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
                <div
                  dir="ltr"
                  className="text-sm font-bold font-mono text-slate-900 mt-0.5 text-right"
                >
                  {updateInfo.currentVersion}
                </div>
              </div>
              <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3">
                <div className="text-[11px] text-teal-700">نسخه جدید قابل نصب</div>
                <div
                  dir="ltr"
                  className="text-sm font-bold font-mono text-teal-900 mt-0.5 text-right"
                >
                  {updateInfo.latestVersion}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex items-start gap-2.5 text-amber-950">
              <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold">قفل ایمنی: پشتیبان‌گیری اجباری و حفظ ۱۰۰٪ اطلاعات</div>
                <p className="text-[11px] leading-relaxed">
                  پیش از هر به‌روزرسانی، سیستم به‌صورت اجباری یک نسخه پشتیبان SQL کامل می‌گیرد،
                  سلامت و تعداد کل رکوردها را از داخل همان فایل دوباره بررسی و راستی‌آزمایی
                  می‌کند، یک تصویر لحظه‌ای در حافظه ایمن مرورگر ذخیره می‌کند و پس از آپدیت نیز
                  اطمینان می‌دهد که هیچ رکوردی حذف یا تغییر داده نشده است.
                </p>
              </div>
            </div>

            {/* STEP 1: Mandatory Backup Card */}
            <div
              className={`rounded-xl border p-4 space-y-3 ${
                verifiedManifest
                  ? 'border-emerald-300 bg-emerald-50/70'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  {verifiedManifest ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-teal-700" />
                  )}
                  <span>
                    مرحله ۱ (الزامی): تهیه و راستی‌آزمایی نسخه پشتیبان کامل
                    {sqlSync.connected ? ' + همگام‌سازی SQL' : ''}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={backingUp || applying}
                  onClick={() => void handleRunMandatoryBackup()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg bg-teal-700 hover:bg-teal-800 text-white disabled:opacity-60"
                >
                  {backingUp ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {backingUp
                      ? 'در حال تهیه و راستی‌آزمایی...'
                      : verifiedManifest
                        ? 'تهیه مجدد نسخه پشتیبان'
                        : 'تهیه و تأیید پشتیبان اجباری'}
                  </span>
                </button>
              </div>

              {verifiedManifest ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-white border border-emerald-200 rounded-lg p-3">
                  <div>
                    <span className="text-slate-500">نام فایل پشتیبان: </span>
                    <strong dir="ltr" className="font-mono text-slate-900">
                      {verifiedManifest.backupFilename}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">حجم و تعداد کل رکوردها: </span>
                    <strong className="text-emerald-800 tabular-nums">
                      {formatBytesFa(verifiedManifest.backupSizeBytes)} ·{' '}
                      {toPersianDigits(verifiedManifest.totalRecords)} رکورد تأییدشده
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">کد کنترلی (Checksum): </span>
                    <strong dir="ltr" className="font-mono text-slate-800">
                      {verifiedManifest.checksum.slice(0, 16)}…
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">محل نگهداری: </span>
                    <strong className="text-slate-800">
                      {getStorageLabelFa(verifiedManifest.storedIn)}
                    </strong>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">
                  تا زمانی که فایل پشتیبان تهیه و سلامت آن با کد Checksum تأیید نشود، امکان اجرای
                  به‌روزرسانی وجود ندارد.
                </div>
              )}
            </div>

            {/* Changelog preview */}
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
              <div className="font-bold text-slate-800">
                تغییرات نسخه {updateInfo.releaseName || updateInfo.latestVersion}:
              </div>
              <ul className="list-disc pr-5 space-y-1 text-slate-600 max-h-36 overflow-y-auto">
                {updateInfo.changelog.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>

            {/* Explicit acknowledgement checkbox */}
            <label
              className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                verifiedManifest
                  ? 'border-teal-200 bg-teal-50/40 text-slate-900'
                  : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
              }`}
            >
              <input
                type="checkbox"
                disabled={!verifiedManifest || applying}
                checked={backupAcknowledged}
                onChange={(e) => setBackupAcknowledged(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-700"
              />
              <span className="leading-relaxed">
                تأیید می‌کنم که فایل پشتیبان کامل (SQL) روی سیستم من دانلود و تأیید شده است و مایل
                به اعمال به‌روزرسانی بدون حذف یا تغییر هیچ‌یک از اطلاعات هستم.
              </span>
            </label>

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
                  disabled={applying || backingUp}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-60"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={!verifiedManifest || !backupAcknowledged || applying || backingUp}
                  onClick={() => void handleApplyAfterVerifiedBackup()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed"
                >
                  {applying ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : verifiedManifest && backupAcknowledged ? (
                    <RefreshCw className="w-4 h-4" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                  <span>
                    {applyStep === 2 && applying
                      ? 'در حال اعمال به‌روزرسانی ایمن...'
                      : 'مرحله ۲: اعمال به‌روزرسانی بدون تغییر داده‌ها'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Post-Reload Zero-Data-Loss Integrity Verification Modal */}
      <Modal
        open={Boolean(postReloadNotice)}
        onClose={() => setPostReloadNotice(null)}
        title="نتیجه به‌روزرسانی و تأیید حفظ کامل اطلاعات"
        subtitle={
          postReloadNotice
            ? `نسخه فعلی: ${postReloadNotice.version} — فایل پشتیبان: ${postReloadNotice.backupFilename}`
            : undefined
        }
        size="md"
      >
        {postReloadNotice && (
          <div className="space-y-4 text-xs">
            <div
              className={`rounded-lg border p-3 flex items-start gap-2 ${
                postReloadIntegrity && !postReloadIntegrity.intact
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              {postReloadIntegrity && !postReloadIntegrity.intact ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>
                {postReloadIntegrity && !postReloadIntegrity.intact
                  ? 'هشدار: تعداد برخی رکوردها پس از بارگذاری کاهش یافته است! لطفاً از دکمه بازیابی فوری استفاده کنید.'
                  : `برنامه به نسخه ${postReloadNotice.version} به‌روزرسانی شد و سلامت ۱۰۰٪ اطلاعات شما تأیید گردید.`}
              </span>
            </div>

            {postReloadIntegrity && (
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 font-bold text-slate-800 flex justify-between tabular-nums">
                  <span>تعداد کل رکوردها قبل / بعد</span>
                  <span>
                    {toPersianDigits(postReloadIntegrity.totalBefore)} ←{' '}
                    {toPersianDigits(postReloadIntegrity.totalAfter)}
                  </span>
                </div>
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                  {[
                    ...postReloadIntegrity.missingCollections,
                    ...postReloadIntegrity.preservedCollections,
                  ].map((r) => (
                    <div
                      key={r.key}
                      className="px-3 py-1.5 flex items-center justify-between text-[11px]"
                    >
                      <span className="text-slate-700">{r.label}</span>
                      <span
                        className={`font-bold tabular-nums ${
                          r.delta < 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {toPersianDigits(r.before)} ← {toPersianDigits(r.after)}{' '}
                        {r.delta < 0 ? '(نیاز به بازیابی)' : '✓'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <ul className="list-disc pr-5 space-y-1 text-slate-700 leading-relaxed">
              {postReloadNotice.changelog.map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>

            <div className="flex items-center justify-end gap-2">
              {postReloadIntegrity && !postReloadIntegrity.intact && (
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => void handleInstantRestore()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>بازیابی فوری از پشتیبان</span>
                </button>
              )}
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
  const {
    state,
    updateSettings,
    createVerifiedPreUpdateBackup,
    restoreLastPreUpdateBackup,
    notify,
  } = useStore();
  const [repo, setRepo] = useState(
    state.settings.githubUpdateRepo || DEFAULT_GITHUB_UPDATE_REPO
  );
  const [branch, setBranch] = useState(
    state.settings.githubUpdateBranch || DEFAULT_GITHUB_UPDATE_BRANCH
  );
  const [autoCheck, setAutoCheck] = useState(state.settings.githubAutoCheckUpdates !== false);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<UpdateStatusResponse | null>(null);
  const [manualBackingUp, setManualBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [lastManifest, setLastManifest] = useState<StoreIntegrityManifest | null>(() =>
    loadPreUpdateManifest()
  );

  const currentVersion = state.settings.appVersion || '1.0.0';
  const lastInstalledTag = state.settings.lastInstalledReleaseTag || currentVersion;
  const history = Array.isArray(state.settings.updateHistory) ? state.settings.updateHistory : [];

  const handleSave = () => {
    const { repo: cleanRepo, branch: cleanBranch } = normalizeGithubRepoInput(repo, branch);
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
    const { repo: cleanRepo, branch: cleanBranch } = normalizeGithubRepoInput(repo, branch);
    if (!cleanRepo) {
      notify('ابتدا نام مخزن گیت‌هاب (owner/repo) را وارد کنید.', 'error');
      return;
    }
    setRepo(cleanRepo);
    setBranch(cleanBranch);
    setChecking(true);
    setCheckResult(null);
    try {
      const data = await checkGithubUpdateSmart({
        repo: cleanRepo,
        branch: cleanBranch,
        currentVersion,
        lastInstalledTag,
      });
      setCheckResult(data);
      updateSettings({ lastUpdateCheckedAt: data.checkedAt });
      emitUpdateCheckResult(data);
      if (data.ok && data.hasUpdate) {
        notify(`نسخه جدید ${data.latestVersion} در گیت‌هاب شناسایی شد.`);
      } else if (data.ok && !data.hasUpdate) {
        notify('برنامه شما روی آخرین نسخه است.', 'info');
      } else if (data.error) {
        notify(data.error, 'error');
      }
    } finally {
      setChecking(false);
    }
  };

  const handleManualBackupSnapshot = async () => {
    setManualBackingUp(true);
    try {
      const res = await createVerifiedPreUpdateBackup(currentVersion);
      if (res.ok && res.manifest) {
        setLastManifest(res.manifest);
      } else if (res.error) {
        notify(res.error, 'error');
      }
    } finally {
      setManualBackingUp(false);
    }
  };

  const handleConfirmRestore = async () => {
    setRestoring(true);
    try {
      const res = await restoreLastPreUpdateBackup();
      if (res.ok) {
        notify('تمامی اطلاعات از آخرین نسخه پشتیبان پیش از آپدیت بازیابی شدند.');
        setConfirmRestoreOpen(false);
      } else {
        notify(res.error || 'خطا در بازیابی اطلاعات.', 'error');
      }
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      {/* Mandatory Safety Policy Banner */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-emerald-950">
                سیاست قفل‌شده حفاظت از داده‌ها در به‌روزرسانی‌ها
              </h3>
              <ul className="text-[11px] text-emerald-900 space-y-1 list-disc pr-4 leading-relaxed">
                <li>
                  <strong>پشتیبان‌گیری اجباری پیش از هر آپدیت:</strong> فعال و غیرقابل غیرفعال‌سازی
                  (SQL + تصویر لحظه‌ای در IndexedDB + کد کنترلی Checksum).
                </li>
                <li>
                  <strong>عدم حذف یا تغییر داده‌ها پس از آپدیت:</strong> فقط کش برنامه نوسازی می‌شود؛
                  تمام جداول و رکوردها دست‌نخورده باقی می‌مانند و تعداد آن‌ها قبل و بعد از آپدیت
                  مقایسه و تأیید می‌گردد.
                </li>
              </ul>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={manualBackingUp}
              onClick={() => void handleManualBackupSnapshot()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-60"
            >
              {manualBackingUp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>تهیه پشتیبان تأییدشده همین حالا</span>
            </button>
            {lastManifest && (
              <button
                type="button"
                onClick={() => setConfirmRestoreOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-50 rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>بازگردانی از آخرین پشتیبان</span>
              </button>
            )}
          </div>
        </div>

        {lastManifest && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-emerald-200/80 text-[11px] text-emerald-950">
            <div>
              آخرین پشتیبان تأییدشده:{' '}
              <strong dir="ltr" className="font-mono">
                {lastManifest.backupFilename}
              </strong>
            </div>
            <div className="tabular-nums">
              تاریخ و رکوردها: {formatDateTimeFa(lastManifest.capturedAt)} ·{' '}
              <strong>{toPersianDigits(lastManifest.totalRecords)} رکورد</strong>
            </div>
            <div>
              Checksum:{' '}
              <strong dir="ltr" className="font-mono">
                {lastManifest.checksum.slice(0, 14)}…
              </strong>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-bold text-slate-900">
              بررسی و به‌روزرسانی خودکار از گیت‌هاب
            </h3>
            <p className="text-slate-500 leading-relaxed">
              در صورت انتشار نسخه جدید، اعلان آپدیت نمایش داده می‌شود و تا زمان تهیه و تأیید سلامت
              نسخه پشتیبان، اجرای به‌روزرسانی قفل باقی می‌ماند.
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
                  <span dir="ltr" className="font-mono">
                    {checkResult.latestVersion}
                  </span>{' '}
                  موجود است (اعلان بالای صفحه برای پشتیبان‌گیری اجباری و به‌روزرسانی فعال می‌شود).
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
          <span>تاریخچه به‌روزرسانی‌های انجام‌شده ({formatNumber(history.length)})</span>
        </div>

        {history.length === 0 ? (
          <div className="p-6 text-center text-slate-500">
            هنوز هیچ به‌روزرسانی ثبت نشده است.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-4">نسخه</th>
                  <th className="py-2.5 px-4">تاریخ نصب</th>
                  <th className="py-2.5 px-4">فایل پشتیبان قبل از آپدیت</th>
                  <th className="py-2.5 px-4">تأیید سلامت داده</th>
                  <th className="py-2.5 px-4">خلاصه تغییرات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((item) => (
                  <tr key={item.id} className="align-top hover:bg-slate-50/60">
                    <td
                      className="py-3 px-4 font-mono font-bold text-teal-800 whitespace-nowrap"
                      dir="ltr"
                    >
                      {item.version}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap tabular-nums">
                      {formatDateTimeFa(item.installedAt)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-700" dir="ltr">
                      <div>{item.backupFilename}</div>
                      {item.backupChecksum && (
                        <div className="text-[10px] text-slate-400">
                          {item.backupChecksum.slice(0, 12)}…
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-[11px]">
                      {item.integrityVerifiedAfterUpdate === false ? (
                        <span className="font-bold text-rose-700">نیازمند بررسی</span>
                      ) : (
                        <span className="font-bold text-emerald-700">حفظ کامل داده‌ها ✓</span>
                      )}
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

      {/* Confirm Restore Modal */}
      <Modal
        open={confirmRestoreOpen}
        onClose={() => !restoring && setConfirmRestoreOpen(false)}
        title="بازگردانی اطلاعات از آخرین پشتیبان قبل از آپدیت"
        size="md"
      >
        {lastManifest && (
          <div className="space-y-4 text-xs">
            <p className="text-slate-700 leading-relaxed">
              آیا مایل هستید وضعیت فعلی را با نسخه پشتیبان تأییدشده مورخ{' '}
              <strong>{formatDateTimeFa(lastManifest.capturedAt)}</strong> (
              <strong>{toPersianDigits(lastManifest.totalRecords)} رکورد</strong>) جایگزین کنید؟
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={() => setConfirmRestoreOpen(false)}
                className="px-4 py-2 font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => void handleConfirmRestore()}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{restoring ? 'در حال بازیابی...' : 'تأیید و بازیابی'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
