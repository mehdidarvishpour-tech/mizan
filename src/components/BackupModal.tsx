import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Database,
  Download,
  HardDrive,
  History,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
  Usb,
  AlertCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  type BackupDestinationId,
  type BackupFileFormat,
  type BackupHistoryItem,
  downloadBackupToLocal,
  extractStoreStateJson,
  formatBytesReadable,
  loadBackupHistory,
  openBackupFromUsbOrPicker,
  recordBackupHistory,
  resolveBackupSettings,
  sanitizeDriveFolderName,
  sanitizeDropboxFolderPath,
  saveBackupToUsbOrPicker,
  serializeStoreBackup,
  serializeStoreSqlBackup,
  supportsUsbDirectPicker,
} from '../utils/backupDestinations';
import { SQL_ENGINE_DEFAULTS, type SqlEngine } from '../../shared/sqlSchema';
import {
  type GoogleDriveBackupFile,
  deleteGoogleDriveBackup,
  downloadGoogleDriveBackup,
  getGoogleDriveSession,
  listGoogleDriveBackups,
  signInWithGoogleForDrive,
  signOutGoogle,
  uploadBackupToGoogleDrive,
} from '../utils/googleDrive';
import { formatJalaliDate, toPersianDigits } from '../utils/format';
import { Modal } from './Modal';

const DEST_LABELS: Record<BackupDestinationId, string> = {
  local: 'سیستم محلی',
  usb: 'فلش مموری / درایو',
  google_drive: 'گوگل درایو',
  dropbox: 'دراپ‌باکس',
};

interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
}

export const BackupModal: React.FC<BackupModalProps> = ({ open, onClose, onOpenSettings }) => {
  const { state, importBackup, notify, sqlSync } = useStore();
  const backupSettings = resolveBackupSettings(state.settings);
  const driveFolderName = sanitizeDriveFolderName(backupSettings.googleDriveFolderName);
  const dropboxFolderPath = sanitizeDropboxFolderPath(backupSettings.dropboxFolderPath);
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const [history, setHistory] = useState<BackupHistoryItem[]>(() => loadBackupHistory());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [backupFormat, setBackupFormat] = useState<BackupFileFormat>('sql');
  const [sqlEngine, setSqlEngine] = useState<SqlEngine>(sqlSync.engine ?? 'mssql');

  useEffect(() => {
    if (open && sqlSync.engine) {
      setSqlEngine(sqlSync.engine);
    }
  }, [open, sqlSync.engine]);

  const buildBackupPayload = useCallback(
    (forcedFormat?: BackupFileFormat) => {
      const fmt = forcedFormat ?? backupFormat;
      if (fmt === 'sql') {
        const { filename, sql, sizeBytes } = serializeStoreSqlBackup(
          state,
          sqlEngine,
          sqlSync.databaseName
        );
        return { filename, content: sql, sizeBytes, format: 'sql' as const };
      }
      const { filename, json, sizeBytes } = serializeStoreBackup(state);
      return { filename, content: json, sizeBytes, format: 'json' as const };
    },
    [backupFormat, state, sqlEngine, sqlSync.databaseName]
  );

  // Google Drive state (token kept purely in memory inside googleDrive.ts)
  const [gdriveUserEmail, setGdriveUserEmail] = useState<string | null>(null);
  const [gdriveConnected, setGdriveConnected] = useState(false);
  const [gdriveFiles, setGdriveFiles] = useState<GoogleDriveBackupFile[]>([]);
  const [gdriveError, setGdriveError] = useState<string | null>(null);
  const [confirmDriveAction, setConfirmDriveAction] = useState<{
    kind: 'restore' | 'delete';
    file: GoogleDriveBackupFile;
  } | null>(null);

  // Dropbox state (token kept purely server-side in HttpOnly cookie session)
  const [dropboxConfigured, setDropboxConfigured] = useState<boolean | null>(null);
  const [dropboxConnected, setDropboxConnected] = useState(false);
  const [dropboxEmail, setDropboxEmail] = useState<string | null>(null);
  const [dropboxError, setDropboxError] = useState<string | null>(null);

  const usbSupported = supportsUsbDirectPicker();

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshGoogleDriveState = useCallback(async () => {
    if (!backupSettings.googleDriveEnabled) {
      setGdriveFiles([]);
      setGdriveError(null);
      return;
    }
    const sess = getGoogleDriveSession();
    setGdriveUserEmail(sess.user?.email ?? null);
    setGdriveConnected(sess.hasToken);
    if (sess.hasToken) {
      try {
        const files = await listGoogleDriveBackups(driveFolderName || undefined);
        setGdriveFiles(files);
        setGdriveError(null);
      } catch (err) {
        setGdriveError(err instanceof Error ? err.message : 'خطا در خواندن فایل‌های گوگل درایو');
      }
    } else {
      setGdriveFiles([]);
    }
  }, [backupSettings.googleDriveEnabled, driveFolderName]);

  const refreshDropboxStatus = useCallback(async () => {
    if (!backupSettings.dropboxEnabled) {
      setDropboxError(null);
      return;
    }
    try {
      const resp = await fetch('/api/dropbox/status', { credentials: 'include' });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        configured?: boolean;
        connected?: boolean;
        accountEmail?: string;
      };
      setDropboxConfigured(Boolean(data.configured));
      setDropboxConnected(Boolean(data.connected));
      setDropboxEmail(data.accountEmail ?? null);
    } catch {
      // Backend might be restarting or offline
    }
  }, [backupSettings.dropboxEnabled]);

  useEffect(() => {
    if (!open) return;
    setHistory(loadBackupHistory());
    if (backupSettings.googleDriveEnabled) {
      refreshGoogleDriveState();
    }
    if (backupSettings.dropboxEnabled) {
      refreshDropboxStatus();
    }
  }, [
    open,
    backupSettings.googleDriveEnabled,
    backupSettings.dropboxEnabled,
    refreshGoogleDriveState,
    refreshDropboxStatus,
  ]);

  // Dropbox OAuth popup listener (strict exact same-origin check)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setBusyKey(null);
        setDropboxError(null);
        refreshDropboxStatus();
        notify('اتصال به دراپ‌باکس با موفقیت برقرار شد.', 'success');
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setBusyKey(null);
        setDropboxError(event.data?.error || 'اتصال به دراپ‌باکس ناموفق بود.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopPopupPolling();
    };
  }, [notify, refreshDropboxStatus, stopPopupPolling]);

  // ---------- 1. LOCAL SYSTEM ----------
  const handleLocalBackup = (forcedFormat: BackupFileFormat = 'json') => {
    const { filename, content, sizeBytes, format } = buildBackupPayload(forcedFormat);
    downloadBackupToLocal(filename, content, format);
    setHistory(recordBackupHistory({ destination: 'local', filename, sizeBytes, format }));
    notify(
      format === 'sql'
        ? `فایل پشتیبان SQL (${SQL_ENGINE_DEFAULTS[sqlEngine].shortLabel}) با موفقیت دانلود شد.`
        : 'فایل پشتیبان JSON روی سیستم شما دانلود شد.',
      'success'
    );
  };

  const handleLocalRestoreInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (typeof reader.result === 'string') {
          importBackup(extractStoreStateJson(reader.result));
        }
      } catch {
        notify('ساختار فایل پشتیبان (JSON یا SQL) نامعتبر است.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // ---------- 2. USB / FLASH MEMORY ----------
  const handleUsbBackup = async () => {
    setBusyKey('usb_save');
    try {
      const { filename, content, sizeBytes, format } = buildBackupPayload();
      const res = await saveBackupToUsbOrPicker(filename, content, format);
      setHistory(
        recordBackupHistory({
          destination: 'usb',
          filename: res.filename,
          sizeBytes,
          format,
          locationNote: res.savedDirectly ? 'ذخیره مستقیم در مسیر انتخابی' : 'دانلود برای کپی روی فلش',
        })
      );
      notify(
        res.savedDirectly
          ? `فایل پشتیبان «${res.filename}» مستقیماً روی مسیر/فلش انتخابی ذخیره شد.`
          : 'فایل پشتیبان دانلود شد؛ می‌توانید آن را به فلش مموری منتقل کنید.',
        'success'
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        notify('ذخیره فایل روی فلش مموری انجام نشد.', 'error');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleUsbRestore = async () => {
    try {
      if (!usbSupported) {
        localFileInputRef.current?.click();
        return;
      }
      const picked = await openBackupFromUsbOrPicker();
      if (!picked) return;
      importBackup(extractStoreStateJson(picked.content));
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        notify('خواندن فایل پشتیبان از فلش مموری ناموفق بود.', 'error');
      }
    }
  };

  // ---------- 3. GOOGLE DRIVE ----------
  const handleConnectGoogleDrive = async () => {
    setBusyKey('gdrive_connect');
    setGdriveError(null);
    try {
      const { user } = await signInWithGoogleForDrive();
      setGdriveUserEmail(user.email ?? null);
      setGdriveConnected(true);
      const files = await listGoogleDriveBackups(driveFolderName || undefined);
      setGdriveFiles(files);
      notify('حساب گوگل درایو با موفقیت متصل شد.', 'success');
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'اتصال به گوگل درایو لغو شد یا پنجره بازشو مسدود شده است.';
      setGdriveError(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleUploadGoogleDrive = async () => {
    setBusyKey('gdrive_upload');
    setGdriveError(null);
    try {
      const { filename, content, sizeBytes, format } = buildBackupPayload();
      const uploaded = await uploadBackupToGoogleDrive(
        filename,
        content,
        driveFolderName || undefined
      );
      setHistory(
        recordBackupHistory({
          destination: 'google_drive',
          filename: uploaded.name || filename,
          sizeBytes,
          format,
          locationNote: driveFolderName
            ? `Google Drive / ${driveFolderName}`
            : gdriveUserEmail || 'Google Drive',
        })
      );
      const files = await listGoogleDriveBackups(driveFolderName || undefined);
      setGdriveFiles(files);
      notify('نسخه پشتیبان با موفقیت به گوگل درایو ارسال شد.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ارسال به گوگل درایو انجام نشد.';
      setGdriveError(msg);
      if (msg.includes('منقضی')) {
        setGdriveConnected(false);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmDriveMutation = async () => {
    if (!confirmDriveAction) return;
    const { kind, file } = confirmDriveAction;
    setBusyKey(`gdrive_${kind}`);
    try {
      if (kind === 'restore') {
        const content = await downloadGoogleDriveBackup(file.id);
        importBackup(extractStoreStateJson(content));
        notify(`اطلاعات از فایل «${file.name}» بازیابی شد.`, 'success');
      } else {
        await deleteGoogleDriveBackup(file.id);
        setGdriveFiles((prev) => prev.filter((f) => f.id !== file.id));
        notify('فایل پشتیبان از گوگل درایو حذف شد.', 'info');
      }
    } catch (err) {
      setGdriveError(err instanceof Error ? err.message : 'عملیات روی گوگل درایو ناموفق بود.');
    } finally {
      setBusyKey(null);
      setConfirmDriveAction(null);
    }
  };

  const handleDisconnectGoogleDrive = async () => {
    await signOutGoogle();
    setGdriveConnected(false);
    setGdriveUserEmail(null);
    setGdriveFiles([]);
    notify('اتصال گوگل درایو قطع شد.', 'info');
  };

  // ---------- 4. DROPBOX ----------
  const handleConnectDropbox = async () => {
    setBusyKey('dropbox_connect');
    setDropboxError(null);
    try {
      const resp = await fetch('/api/dropbox/auth/url', { credentials: 'include' });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        setBusyKey(null);
        setDropboxError(
          data.error || 'کلیدهای اتصال دراپ‌باکس در تنظیمات محیطی سرور وارد نشده‌اند.'
        );
        return;
      }

      const popup = window.open(data.url, 'dropbox_oauth_popup', 'width=600,height=700');
      if (!popup) {
        setBusyKey(null);
        setDropboxError('لطفاً اجازه باز کردن پنجره پاپ‌آپ را به مرورگر بدهید و دوباره تلاش کنید.');
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setBusyKey(null);
        await refreshDropboxStatus();
      }, 500);
    } catch {
      setBusyKey(null);
      setDropboxError('خطا در شروع فرآیند اتصال به دراپ‌باکس.');
    }
  };

  const handleUploadDropbox = async () => {
    setBusyKey('dropbox_upload');
    setDropboxError(null);
    try {
      const { filename, content, sizeBytes, format } = buildBackupPayload();
      const resp = await fetch('/api/dropbox/upload', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, content, folderPath: dropboxFolderPath }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        name?: string;
        pathDisplay?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        if (resp.status === 401) setDropboxConnected(false);
        setDropboxError(data.error || 'ارسال نسخه پشتیبان به دراپ‌باکس ناموفق بود.');
        return;
      }
      setHistory(
        recordBackupHistory({
          destination: 'dropbox',
          filename: data.name || filename,
          sizeBytes,
          format,
          locationNote: data.pathDisplay || dropboxFolderPath,
        })
      );
      notify('نسخه پشتیبان با موفقیت به دراپ‌باکس ارسال شد.', 'success');
    } catch {
      setDropboxError('ارتباط با سرور برای ارسال فایل به دراپ‌باکس برقرار نشد.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDisconnectDropbox = async () => {
    setBusyKey('dropbox_disconnect');
    try {
      await fetch('/api/dropbox/disconnect', {
        method: 'POST',
        credentials: 'include',
      });
      setDropboxConnected(false);
      setDropboxEmail(null);
      notify('اتصال دراپ‌باکس قطع شد.', 'info');
    } finally {
      setBusyKey(null);
    }
  };

  const callbackUrlDisplay =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '';

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="مرکز تهیه نسخه پشتیبان و بازیابی"
        subtitle="ذخیره امن اطلاعات فروشگاه در سیستم محلی، فلش مموری، گوگل درایو و دراپ‌باکس"
        size="2xl"
      >
        <div className="space-y-5">
          {/* Backup Format & SQL Engine Bar */}
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-700 font-semibold">
              <Database className="w-4 h-4 text-teal-700 shrink-0" />
              <span>فرمت پشتیبان‌گیری (فلش و فضای ابری):</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setBackupFormat('sql')}
                  className={`px-3 py-1.5 rounded-md font-bold transition-colors ${
                    backupFormat === 'sql'
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  SQL (.sql) — پیش‌فرض
                </button>
                <button
                  type="button"
                  onClick={() => setBackupFormat('json')}
                  className={`px-3 py-1.5 rounded-md font-bold transition-colors ${
                    backupFormat === 'json'
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  JSON (.json)
                </button>
              </div>
              <select
                value={sqlEngine}
                onChange={(e) => setSqlEngine(e.target.value as SqlEngine)}
                aria-label="نوع موتور SQL برای پشتیبان"
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                <option value="mssql">SQL Server (.sql)</option>
                <option value="postgresql">PostgreSQL (.sql)</option>
                <option value="mysql">MySQL / MariaDB (.sql)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 1. Local System */}
            <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                  <HardDrive className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">سیستم محلی (کامپیوتر / موبایل)</h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    دانلود فوری فایل پشتیبان با فرمت JSON یا اسکریپت کامل SQL (شامل جداول و داده‌ها) و بازیابی از هر دو فرمت.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleLocalBackup('sql')}
                  className="flex-1 min-w-[130px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                >
                  <Database className="w-4 h-4" />
                  <span>دانلود پشتیبان SQL (.sql)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleLocalBackup('json')}
                  className="flex-1 min-w-[110px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>دانلود JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => localFileInputRef.current?.click()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>بازیابی (.json / .sql)</span>
                </button>
                <input
                  ref={localFileInputRef}
                  type="file"
                  accept=".json,.sql,application/json,application/sql,text/plain"
                  onChange={handleLocalRestoreInput}
                  className="hidden"
                />
              </div>
            </div>

            {/* 2. USB Flash Memory */}
            <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 text-teal-700 flex items-center justify-center shrink-0">
                  <Usb className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">فلش مموری و حافظه جانبی</h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    {usbSupported
                      ? 'انتخاب مستقیم درایو فلش مموری یا هارد اکسترنال برای ذخیره و بازیابی سریع.'
                      : 'مرورگر شما از انتخابگر مستقیم مسیر پشتیبانی نمی‌کند؛ فایل جهت انتقال به فلش دانلود می‌شود.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleUsbBackup}
                  disabled={busyKey === 'usb_save'}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {busyKey === 'usb_save' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Usb className="w-4 h-4" />
                  )}
                  <span>ذخیره روی فلش</span>
                </button>
                <button
                  type="button"
                  onClick={handleUsbRestore}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>بازیابی از فلش</span>
                </button>
              </div>
            </div>

            {/* 3. Google Drive (Optional) */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                      backupSettings.googleDriveEnabled
                        ? 'bg-sky-50 border-sky-200 text-sky-700'
                        : 'bg-slate-50 border-slate-200 text-slate-400'
                    }`}
                  >
                    <Cloud className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900">
                        گوگل درایو (Google Drive)
                      </h3>
                      {!backupSettings.googleDriveEnabled && (
                        <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                          اختیاری · غیرفعال
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                      {!backupSettings.googleDriveEnabled
                        ? 'استفاده از گوگل درایو اجباری نیست. در صورت نیاز می‌توانید آن را از تنظیمات فعال کنید.'
                        : gdriveConnected && gdriveUserEmail
                          ? `متصل: ${gdriveUserEmail}${driveFolderName ? ` · پوشه ${driveFolderName}` : ''}`
                          : `ذخیره و بازیابی مستقیم${driveFolderName ? ` در پوشه ${driveFolderName}` : ''}${backupSettings.googleDriveAccountHint ? ` (${backupSettings.googleDriveAccountHint})` : ''}`}
                    </p>
                  </div>
                </div>
                {backupSettings.googleDriveEnabled && gdriveConnected && (
                  <button
                    type="button"
                    onClick={handleDisconnectGoogleDrive}
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 transition-colors"
                    title="قطع اتصال گوگل درایو"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                )}
              </div>

              {!backupSettings.googleDriveEnabled ? (
                onOpenSettings ? (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
                  >
                    <Settings className="w-3.5 h-3.5 text-slate-500" />
                    <span>فعال‌سازی و تنظیم در بخش تنظیمات</span>
                  </button>
                ) : null
              ) : (
                <>
                  {gdriveError && (
                    <div className="flex items-start gap-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{gdriveError}</span>
                    </div>
                  )}

                  {!gdriveConnected ? (
                    <button
                      type="button"
                      onClick={handleConnectGoogleDrive}
                      disabled={busyKey === 'gdrive_connect'}
                      className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                    >
                      {busyKey === 'gdrive_connect' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <svg viewBox="0 0 48 48" className="w-4 h-4 shrink-0" aria-hidden="true">
                          <path
                            fill="#EA4335"
                            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                          />
                          <path
                            fill="#4285F4"
                            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                          />
                          <path
                            fill="#34A853"
                            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                          />
                        </svg>
                      )}
                      <span>اتصال با حساب گوگل (Google Drive)</span>
                    </button>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleUploadGoogleDrive}
                          disabled={busyKey === 'gdrive_upload'}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors"
                        >
                          {busyKey === 'gdrive_upload' ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Upload className="w-4 h-4" />
                          )}
                          <span>ارسال پشتیبان به درایو</span>
                        </button>
                        <button
                          type="button"
                          onClick={refreshGoogleDriveState}
                          className="p-2 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                          title="بروزرسانی لیست"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                      </div>

                      {gdriveFiles.length > 0 && (
                        <div className="border-t border-slate-100 pt-2 max-h-36 overflow-y-auto space-y-1.5">
                          {gdriveFiles.map((file) => (
                            <div
                              key={file.id}
                              className="flex items-center justify-between gap-2 text-[11px] py-1.5 px-2 bg-slate-50 rounded-md"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-slate-800 truncate">{file.name}</div>
                                {file.modifiedTime && (
                                  <div className="text-slate-400 tabular-nums">
                                    {formatJalaliDate(file.modifiedTime.slice(0, 10))}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDriveAction({ kind: 'restore', file })}
                                  className="px-2 py-1 text-teal-700 hover:bg-teal-50 rounded font-medium"
                                >
                                  بازیابی
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDriveAction({ kind: 'delete', file })}
                                  className="p-1 text-slate-400 hover:text-red-600 rounded"
                                  aria-label="حذف از گوگل درایو"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* 4. Dropbox (Optional) */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                      backupSettings.dropboxEnabled
                        ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                        : 'bg-slate-50 border-slate-200 text-slate-400'
                    }`}
                  >
                    <Cloud className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900">دراپ‌باکس (Dropbox)</h3>
                      {!backupSettings.dropboxEnabled && (
                        <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                          اختیاری · غیرفعال
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                      {!backupSettings.dropboxEnabled
                        ? 'اتصال به دراپ‌باکس اجباری نیست. هر زمان خواستید آن را از تنظیمات فعال کنید.'
                        : dropboxConnected
                          ? `متصل: ${dropboxEmail || 'حساب فعال دراپ‌باکس'} · مسیر ${dropboxFolderPath}`
                          : `ارسال نسخه پشتیبان به مسیر ${dropboxFolderPath}${backupSettings.dropboxAccountHint ? ` (${backupSettings.dropboxAccountHint})` : ''}`}
                    </p>
                  </div>
                </div>
                {backupSettings.dropboxEnabled && dropboxConnected && (
                  <button
                    type="button"
                    onClick={handleDisconnectDropbox}
                    disabled={busyKey === 'dropbox_disconnect'}
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 transition-colors"
                    title="قطع اتصال دراپ‌باکس"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                )}
              </div>

              {!backupSettings.dropboxEnabled ? (
                onOpenSettings ? (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
                  >
                    <Settings className="w-3.5 h-3.5 text-slate-500" />
                    <span>فعال‌سازی و تنظیم در بخش تنظیمات</span>
                  </button>
                ) : null
              ) : (
                <>
                  {dropboxError && (
                    <div className="flex items-start gap-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{dropboxError}</span>
                    </div>
                  )}

                  {dropboxConfigured === false && !dropboxConnected && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 leading-relaxed">
                      برای فعال‌سازی اتصال دراپ‌باکس، مقادیر{' '}
                      <span className="font-mono font-semibold">DROPBOX_CLIENT_ID</span> و{' '}
                      <span className="font-mono font-semibold">DROPBOX_CLIENT_SECRET</span> را در بخش{' '}
                      <strong>Settings &gt; Secrets</strong> وارد کنید و آدرس بازگشت زیر را در داشبورد
                      دراپ‌باکس ثبت نمایید:
                      <div className="mt-1 font-mono text-[10px] break-all text-slate-700 bg-white border border-amber-200 rounded px-2 py-1 dir-ltr text-left">
                        {callbackUrlDisplay}
                      </div>
                    </div>
                  )}

                  {!dropboxConnected ? (
                    <button
                      type="button"
                      onClick={handleConnectDropbox}
                      disabled={busyKey === 'dropbox_connect'}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 rounded-lg transition-colors"
                    >
                      {busyKey === 'dropbox_connect' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Cloud className="w-4 h-4" />
                      )}
                      <span>اتصال به حساب دراپ‌باکس</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleUploadDropbox}
                      disabled={busyKey === 'dropbox_upload'}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 rounded-lg transition-colors"
                    >
                      {busyKey === 'dropbox_upload' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      <span>ارسال نسخه پشتیبان به دراپ‌باکس</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Recent Backup History */}
          <div className="border-t border-slate-200 pt-4">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800 mb-2.5">
              <History className="w-4 h-4 text-slate-500" />
              <span>تاریخچه آخرین پشتیبان‌گیری‌ها</span>
            </div>
            {history.length === 0 ? (
              <p className="text-xs text-slate-400">هنوز نسخه پشتیبانی از این پنل ثبت نشده است.</p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {history.slice(0, 6).map((item) => (
                  <div
                    key={item.id}
                    className="px-3 py-2 bg-white flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="font-semibold text-slate-800">{DEST_LABELS[item.destination]}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 truncate">{item.filename}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 tabular-nums shrink-0">
                      <span>{toPersianDigits(formatBytesReadable(item.sizeBytes))}</span>
                      <span>·</span>
                      <span>{formatJalaliDate(item.createdAt.slice(0, 10))}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* Explicit confirmation dialog for Drive restore/delete */}
      <Modal
        open={Boolean(confirmDriveAction)}
        onClose={() => setConfirmDriveAction(null)}
        title={
          confirmDriveAction?.kind === 'delete'
            ? 'تأیید حذف فایل از گوگل درایو'
            : 'تأیید بازیابی نسخه پشتیبان'
        }
        size="md"
      >
        {confirmDriveAction && (
          <div className="space-y-4 text-xs leading-relaxed text-slate-700">
            <p>
              {confirmDriveAction.kind === 'delete'
                ? `آیا مطمئن هستید که می‌خواهید فایل پشتیبان «${confirmDriveAction.file.name}» را برای همیشه از گوگل درایو حذف کنید؟`
                : `آیا مطمئن هستید که می‌خواهید اطلاعات فعلی فروشگاه را با فایل پشتیبان «${confirmDriveAction.file.name}» جایگزین کنید؟`}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDriveAction(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleConfirmDriveMutation}
                disabled={Boolean(busyKey)}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg ${
                  confirmDriveAction.kind === 'delete'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-teal-700 hover:bg-teal-800'
                }`}
              >
                {confirmDriveAction.kind === 'delete' ? 'بله، حذف شود' : 'بله، بازیابی شود'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};
