import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  DatabaseBackup,
  FileCode2,
  KeyRound,
  RefreshCw,
  Send,
} from 'lucide-react';
import { getAuthHeaders } from '../utils/sqlApiClient';
import { toPersianDigits } from '../utils/format';
import { Modal } from './Modal';
import { MoadianVaultAndReadinessSection } from './MoadianVaultAndReadinessSection';

type MoadianStatus = 'queued' | 'sent' | 'accepted' | 'rejected' | 'retry_wait';

interface MoadianQueueItem {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  taxId: string;
  status: MoadianStatus;
  environment: 'sandbox' | 'production';
  taxableAmount: string;
  vatPercent: string;
  vatAmount: string;
  totalAmount: string;
  payloadJson: string;
  responseRef?: string | null;
  errorCause?: string | null;
  recoveryHint?: string | null;
  attemptCount: number;
  createdAt: string;
}

interface AccessibleCompanyItem {
  id: string;
  code: string;
  name: string;
  isSandbox: boolean;
  databaseName: string;
}

interface BackupHistoryItem {
  id: string;
  databaseName: string;
  backupFilePath: string;
  status: 'planned' | 'verified' | 'failed';
  checksumVerified: boolean;
  errorMessage?: string | null;
  executedAt: string;
}

interface BackupPlanPreview {
  databaseName: string;
  backupFilePath: string;
  backupSql: string;
  verifySql: string;
}

const MOADIAN_STATUS_META: Record<MoadianStatus, { label: string; className: string }> = {
  queued: { label: 'در صف ارسال', className: 'bg-sky-50 text-sky-800 border-sky-200' },
  sent: { label: 'ارسال‌شده', className: 'bg-amber-50 text-amber-900 border-amber-200' },
  accepted: { label: 'تأییدشده', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  rejected: { label: 'ردشده', className: 'bg-rose-50 text-rose-800 border-rose-200' },
  retry_wait: { label: 'انتظار تلاش مجدد', className: 'bg-slate-100 text-slate-700 border-slate-300' },
};

function formatDateTimeFa(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export interface MoadianAndBackupPanelProps {
  isAdmin?: boolean;
  sqlOffline?: boolean;
}

export const MoadianAndBackupPanel: React.FC<MoadianAndBackupPanelProps> = ({
  isAdmin = false,
  sqlOffline = false,
}) => {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Company Switcher
  const [accessibleCompanies, setAccessibleCompanies] = useState<AccessibleCompanyItem[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string>('default');
  const [switchingCompany, setSwitchingCompany] = useState(false);

  // Moadian Queue
  const [moadianEnv, setMoadianEnv] = useState<'sandbox' | 'production'>('sandbox');
  const [moadianItems, setMoadianItems] = useState<MoadianQueueItem[]>([]);
  const [loadingMoadian, setLoadingMoadian] = useState(false);
  const [enqueueInvoiceId, setEnqueueInvoiceId] = useState('');
  const [enqueueBusy, setEnqueueBusy] = useState(false);
  const [previewPayloadItem, setPreviewPayloadItem] = useState<MoadianQueueItem | null>(null);

  // Backup Drill
  const [backupDbName, setBackupDbName] = useState('Mizan_Co_MAIN');
  const [backupDir, setBackupDir] = useState('C:\\MizanBackups');
  const [executeLiveBackup, setExecuteLiveBackup] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupPlan, setBackupPlan] = useState<BackupPlanPreview | null>(null);
  const [backupHistory, setBackupHistory] = useState<BackupHistoryItem[]>([]);

  const loadAll = useCallback(async () => {
    setLoadingMoadian(true);
    try {
      const [coRes, mqRes, bkRes] = await Promise.all([
        fetch('/api/tenant/accessible-companies', { headers: getAuthHeaders(), credentials: 'include' }),
        sqlOffline
          ? Promise.resolve(null)
          : fetch('/api/moadian/queue?limit=100', { headers: getAuthHeaders(), credentials: 'include' }),
        isAdmin
          ? fetch('/api/backup-drill/history', { headers: getAuthHeaders(), credentials: 'include' })
          : Promise.resolve(null),
      ]);
      if (coRes.ok) {
        const coData = await coRes.json().catch(() => ({}));
        setAccessibleCompanies(Array.isArray(coData.companies) ? coData.companies : []);
        if (coData.activeCompanyId) setActiveCompanyId(String(coData.activeCompanyId));
      }
      if (mqRes && mqRes.ok) {
        const mqData = await mqRes.json().catch(() => ({}));
        setMoadianEnv(mqData.environment === 'production' ? 'production' : 'sandbox');
        setMoadianItems(Array.isArray(mqData.items) ? mqData.items : []);
      }
      if (bkRes && bkRes.ok) {
        const bkData = await bkRes.json().catch(() => ({}));
        setBackupHistory(Array.isArray(bkData.history) ? bkData.history : []);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoadingMoadian(false);
    }
  }, [isAdmin, sqlOffline]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSwitchCompany = async (companyId: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSwitchingCompany(true);
    try {
      const res = await fetch('/api/tenant/switch-company', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({ companyId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'جابه‌جایی به شرکت انتخاب‌شده مجاز نیست.');
        return;
      }
      setActiveCompanyId(data.activeCompany.id);
      setBackupDbName(data.activeCompany.databaseName);
      setSuccessMsg(`زمینه فعال به شرکت «${data.activeCompany.name}» تغییر یافت.`);
    } catch {
      setErrorMsg('خطا در ارتباط با سرور برای جابه‌جایی شرکت.');
    } finally {
      setSwitchingCompany(false);
    }
  };

  const handleEnqueueInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setEnqueueBusy(true);
    try {
      const res = await fetch('/api/moadian/enqueue', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({ invoiceId: enqueueInvoiceId.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'افزودن فاکتور به صف سامانه مؤدیان ناموفق بود.');
        return;
      }
      setSuccessMsg(
        data.deduplicated
          ? 'این فاکتور قبلاً در صف مؤدیان ثبت شده بود (کنترل عدم تکرار اعمال شد).'
          : `صورتحساب الکترونیکی با شناسه مالیاتی ${data.record?.taxId || ''} در صف ثبت شد.`
      );
      setEnqueueInvoiceId('');
      await loadAll();
    } catch {
      setErrorMsg('خطا در ارتباط با سرور برای ثبت در صف مؤدیان.');
    } finally {
      setEnqueueBusy(false);
    }
  };

  const handleRunBackupDrill = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setBackupPlan(null);
    setBackupBusy(true);
    try {
      const res = await fetch('/api/backup-drill/run', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({
          databaseName: backupDbName,
          backupDir,
          executeLive: executeLiveBackup && !sqlOffline,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.plan) setBackupPlan(data.plan as BackupPlanPreview);
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || data.result?.errorMessage || 'اجرای آزمون پشتیبان‌گیری ناموفق بود.');
        await loadAll();
        return;
      }
      setSuccessMsg(
        data.result?.status === 'verified'
          ? 'پشتیبان‌گیری و آزمون بازیابی WITH CHECKSUM با موفقیت تأیید شد.'
          : 'اسکریپت امن پشتیبان‌گیری و آزمون بازیابی آماده و بررسی شد.'
      );
      await loadAll();
    } catch {
      setErrorMsg('خطا در ارتباط با سرور برای آزمون پشتیبان‌گیری.');
    } finally {
      setBackupBusy(false);
    }
  };

  const [signingQueueId, setSigningQueueId] = useState<string | null>(null);
  const handleSignQueueItem = async (queueId: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSigningQueueId(queueId);
    try {
      const res = await fetch(`/api/moadian/queue/${encodeURIComponent(queueId)}/sign`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'امضای دیجیتال صورتحساب ناموفق بود.');
        return;
      }
      setSuccessMsg(
        `صورتحساب با الگوریتم ${data.keyAlgorithm} امضا شد (اثرانگشت کلید: ${String(data.keyFingerprintSha256 || '').slice(0, 14)}…).`
      );
    } catch {
      setErrorMsg('خطا در ارتباط با سرور برای امضای دیجیتال.');
    } finally {
      setSigningQueueId(null);
    }
  };

  return (
    <div className="space-y-4">
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-900 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="font-bold hover:underline shrink-0">
            بستن
          </button>
        </div>
      )}
      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span>{successMsg}</span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="font-bold hover:underline shrink-0">
            بستن
          </button>
        </div>
      )}

      {/* 1. Authorized Company Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-teal-700 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900">جابه‌جایی امن بین شرکت‌های مجاز</h2>
          </div>
          <span className="text-[11px] text-slate-500">
            اعتبارسنجی دسترسی فقط در سرور انجام می‌شود
          </span>
        </div>
        {accessibleCompanies.length === 0 ? (
          <p className="text-xs text-slate-500">
            در حال حاضر شرکت فعال دیگری در رجیستری مرکزی برای حساب شما ثبت نشده است.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {accessibleCompanies.map((c) => {
              const isCurrent = c.id === activeCompanyId;
              return (
                <button
                  key={c.id}
                  type="button"
                  disabled={switchingCompany || isCurrent}
                  onClick={() => void handleSwitchCompany(c.id)}
                  className={`px-3.5 py-2 rounded-lg border text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                    isCurrent
                      ? 'bg-teal-800 border-teal-800 text-white'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {c.name} ({c.code})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Moadian E-Invoicing Queue */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">صف صورتحساب الکترونیکی سامانه مؤدیان</h2>
              <span
                className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                  moadianEnv === 'production'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-900 border-amber-200'
                }`}
              >
                {moadianEnv === 'production' ? 'محیط عملیاتی' : 'محیط آزمایشی (Sandbox)'}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              صورتحساب‌ها با اعداد دقیق و از روی اسنپ‌شات نرخ مالیات قفل‌شده هر فاکتور قطعی ساخته می‌شوند و ارسال تکراری مسدود است.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loadingMoadian}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingMoadian ? 'animate-spin' : ''}`} />
            <span>بروزرسانی</span>
          </button>
        </div>

        <form onSubmit={handleEnqueueInvoice} className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-end gap-3 text-xs">
          <label className="space-y-1 flex-1 min-w-[220px]">
            <span className="font-bold text-slate-700">شناسه فاکتور قطعی برای افزودن به صف</span>
            <input
              type="text"
              required
              dir="ltr"
              value={enqueueInvoiceId}
              onChange={(e) => setEnqueueInvoiceId(e.target.value)}
              placeholder="inv-..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
            />
          </label>
          <button
            type="submit"
            disabled={enqueueBusy || sqlOffline || !enqueueInvoiceId.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{enqueueBusy ? 'در حال ثبت...' : 'افزودن به صف مؤدیان'}</span>
          </button>
        </form>

        {moadianItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {sqlOffline
              ? 'پس از اتصال به SQL Server، صف صورتحساب‌های الکترونیکی نمایش داده می‌شود.'
              : 'هنوز صورتحسابی در صف سامانه مؤدیان ثبت نشده است.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-bold">شماره فاکتور</th>
                  <th className="px-4 py-2.5 font-bold">شناسه مالیاتی</th>
                  <th className="px-4 py-2.5 font-bold">مبلغ کل</th>
                  <th className="px-4 py-2.5 font-bold">وضعیت</th>
                  <th className="px-4 py-2.5 font-bold">تلاش</th>
                  <th className="px-4 py-2.5 font-bold">جزئیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {moadianItems.map((item) => {
                  const meta = MOADIAN_STATUS_META[item.status];
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-bold text-slate-900 whitespace-nowrap">{item.invoiceNumber}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700 whitespace-nowrap" dir="ltr">
                        {item.taxId}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{toPersianDigits(item.totalAmount)}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold ${meta.className}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{toPersianDigits(item.attemptCount)}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={signingQueueId === item.id}
                              onClick={() => void handleSignQueueItem(item.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-teal-200 bg-teal-50 hover:bg-teal-100 text-[11px] font-bold text-teal-900 disabled:opacity-50"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>{signingQueueId === item.id ? 'در حال امضا...' : 'امضا'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewPayloadItem(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700"
                          >
                            <FileCode2 className="w-3 h-3" />
                            <span>مشاهده محتوا</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3. Backup & Restore Verification Drill */}
      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-0.5">
            <div className="flex items-center gap-2">
              <DatabaseBackup className="w-4 h-4 text-teal-700 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900">پشتیبان‌گیری و آزمون بازیابی (CHECKSUM)</h2>
            </div>
            <p className="text-xs text-slate-500">
              اسکریپت امن پشتیبان‌گیری و تأیید سلامت فایل با <span dir="ltr" className="font-mono text-slate-700">RESTORE VERIFYONLY WITH CHECKSUM</span> تولید یا روی سرور SQL اجرا می‌شود.
            </p>
          </div>

          <form onSubmit={handleRunBackupDrill} className="p-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">نام دیتابیس شرکت</span>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={backupDbName}
                  onChange={(e) => setBackupDbName(e.target.value)}
                  placeholder="Mizan_Co_MAIN"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">مسیر پوشه پشتیبان روی سرور SQL</span>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={backupDir}
                  onChange={(e) => setBackupDir(e.target.value)}
                  placeholder="C:\MizanBackups"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={executeLiveBackup}
                  disabled={sqlOffline}
                  onChange={(e) => setExecuteLiveBackup(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>اجرای زنده روی SQL Server متصل (در غیر این صورت فقط پیش‌نمایش امن)</span>
              </label>
              <button
                type="submit"
                disabled={backupBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                <span>{backupBusy ? 'در حال بررسی...' : executeLiveBackup && !sqlOffline ? 'اجرای پشتیبان و تأیید' : 'تولید برنامه پشتیبان‌گیری'}</span>
              </button>
            </div>
          </form>

          {backupPlan && (
            <div className="mx-4 mb-4 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-[11px]">
              <div className="font-bold text-slate-800">دستورات امن تولیدشده:</div>
              <pre dir="ltr" className="p-2.5 rounded bg-white border border-slate-200 overflow-x-auto text-slate-800">
                {`${backupPlan.backupSql}\n${backupPlan.verifySql}`}
              </pre>
            </div>
          )}

          {backupHistory.length > 0 && (
            <div className="border-t border-slate-200 p-4 space-y-2">
              <h3 className="text-xs font-bold text-slate-800">تاریخچه آزمون‌های پشتیبان‌گیری</h3>
              <div className="space-y-1.5 text-xs">
                {backupHistory.map((h) => (
                  <div
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50"
                  >
                    <div className="flex items-center gap-2">
                      {h.status === 'verified' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      ) : h.status === 'failed' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                      ) : (
                        <DatabaseBackup className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      )}
                      <span dir="ltr" className="font-mono font-bold text-slate-900">{h.databaseName}</span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-600">
                        {h.status === 'verified' ? 'تأییدشده' : h.status === 'failed' ? 'ناموفق' : 'برنامه‌ریزی‌شده'}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums">{formatDateTimeFa(h.executedAt)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Taxpayer Key Vault & Live SQL Server Readiness */}
      <MoadianVaultAndReadinessSection isAdmin={isAdmin} />

      {/* Payload Preview Modal */}
      {previewPayloadItem && (
        <Modal
          open
          title={`محتوای صورتحساب الکترونیکی — ${previewPayloadItem.invoiceNumber}`}
          onClose={() => setPreviewPayloadItem(null)}
          size="md"
        >
          <div className="space-y-3 text-xs">
            {(previewPayloadItem.errorCause || previewPayloadItem.recoveryHint) && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-950 space-y-1">
                {previewPayloadItem.errorCause && <div><strong>علت خطا:</strong> {previewPayloadItem.errorCause}</div>}
                {previewPayloadItem.recoveryHint && <div><strong>راه‌حل:</strong> {previewPayloadItem.recoveryHint}</div>}
              </div>
            )}
            <pre
              dir="ltr"
              className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-800 overflow-x-auto max-h-80"
            >
              {(() => {
                try {
                  return JSON.stringify(JSON.parse(previewPayloadItem.payloadJson), null, 2);
                } catch {
                  return previewPayloadItem.payloadJson;
                }
              })()}
            </pre>
          </div>
        </Modal>
      )}
    </div>
  );
};
