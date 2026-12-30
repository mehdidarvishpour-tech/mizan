import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FlaskConical,
  Loader2,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { downloadBackupToLocal, serializeStoreBackup } from '../utils/backupDestinations';
import {
  type DbCheckCategoryDto,
  type DbCheckStatusDto,
  type DbDiagnosticCheckItemDto,
  type DbDiagnosticsReportDto,
  type DbRepairActionIdDto,
  type DbRepairBatchResponseDto,
  fetchDbDiagnosticsReportApi,
  runApprovedDbRepairsApi,
} from '../utils/sqlApiClient';
import { formatJalaliDate, formatNumber, toPersianDigits } from '../utils/format';
import { runSystemDiagnostics } from '../utils/systemDiagnostics';
import { Modal } from './Modal';

interface DatabaseDiagnosticsRepairPanelProps {
  onOpenServerSync?: () => void;
  onOpenBackup?: () => void;
  onRepairCompleted?: () => void;
}

type CheckFilter = 'all' | 'issues' | 'repairable' | 'pass';

const CATEGORY_LABELS: Record<DbCheckCategoryDto, string> = {
  connection: 'اتصال و شبکه',
  schema: 'ساختار و مهاجرت',
  security: 'امنیت و ممیزی',
  tables: 'جداول دیتابیس',
  data_integrity: 'یکپارچگی داده',
  storage: 'محل ذخیره و دیسک',
  read_write: 'تست نوشتن و خواندن',
};

const STATUS_META: Record<
  DbCheckStatusDto,
  { label: string; badge: string; card: string; iconClass: string }
> = {
  pass: {
    label: 'سالم',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    card: 'border-slate-200 bg-white',
    iconClass: 'text-emerald-700',
  },
  warn: {
    label: 'هشدار',
    badge: 'bg-amber-50 text-amber-900 border-amber-200',
    card: 'border-amber-200 bg-amber-50/40',
    iconClass: 'text-amber-700',
  },
  fail: {
    label: 'نیازمند اصلاح',
    badge: 'bg-rose-50 text-rose-800 border-rose-200',
    card: 'border-rose-200 bg-rose-50/40',
    iconClass: 'text-rose-700',
  },
  skipped_offline: {
    label: 'آفلاین',
    badge: 'bg-slate-100 text-slate-700 border-slate-300',
    card: 'border-slate-200 bg-slate-50/70',
    iconClass: 'text-slate-500',
  },
};

function formatTimeFa(iso?: string | null): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return `${formatJalaliDate(iso.slice(0, 10))} — ${d.toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })}`;
  } catch {
    return iso;
  }
}

export const DatabaseDiagnosticsRepairPanel: React.FC<DatabaseDiagnosticsRepairPanelProps> = ({
  onOpenServerSync,
  onOpenBackup,
  onRepairCompleted,
}) => {
  const { state, sqlSync, syncMissingJournalVouchers, notify } = useStore();

  const [report, setReport] = useState<DbDiagnosticsReportDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CheckFilter>('all');

  const [selectedActions, setSelectedActions] = useState<DbRepairActionIdDto[]>([]);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [pendingActionIds, setPendingActionIds] = useState<DbRepairActionIdDto[]>([]);
  const [confirmAck, setConfirmAck] = useState(false);
  const [backupDownloadedInModal, setBackupDownloadedInModal] = useState(false);
  const [repairBusy, setRepairBusy] = useState(false);
  const [lastRepairBatch, setLastRepairBatch] = useState<DbRepairBatchResponseDto | null>(null);

  const [localSyncConfirmOpen, setLocalSyncConfirmOpen] = useState(false);
  const [localSyncAck, setLocalSyncAck] = useState(false);

  const localIntegrity = useMemo(() => runSystemDiagnostics(state).integrity, [state]);
  const localFixableCount =
    localIntegrity.invoicesMissingVoucher + localIntegrity.transactionsMissingVoucher;

  const runDiagnostics = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchDbDiagnosticsReportApi();
      setReport(data);
      setSelectedActions(data.repairableActionIds || []);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'اجرای آزمایش سلامت دیتابیس ناموفق بود.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runDiagnostics();
  }, [runDiagnostics, sqlSync.connected, sqlSync.databaseName]);

  const filteredChecks = useMemo(() => {
    const checks = report?.checks ?? [];
    if (filter === 'issues') return checks.filter((c) => c.status === 'fail' || c.status === 'warn');
    if (filter === 'repairable') return checks.filter((c) => c.canAutoRepair && c.status !== 'pass');
    if (filter === 'pass') return checks.filter((c) => c.status === 'pass');
    return checks;
  }, [report, filter]);

  const repairPreviews = useMemo(() => {
    const checks = report?.checks ?? [];
    const seen = new Set<DbRepairActionIdDto>();
    const items: Array<{ actionId: DbRepairActionIdDto; title: string; preview: string }> = [];
    for (const actionId of pendingActionIds) {
      if (seen.has(actionId)) continue;
      seen.add(actionId);
      const match = checks.find((c) => c.repairActionId === actionId);
      items.push({
        actionId,
        title: match?.repairLabel || match?.title || actionId,
        preview:
          match?.repairPreview ||
          'این اصلاح به‌صورت ایمن و بدون حذف داده‌های واقعی روی دیتابیس متصل اعمال می‌شود.',
      });
    }
    return items;
  }, [pendingActionIds, report]);

  const toggleAction = (actionId: DbRepairActionIdDto) => {
    setSelectedActions((prev) =>
      prev.includes(actionId) ? prev.filter((x) => x !== actionId) : [...prev, actionId]
    );
  };

  const openApprovalForActions = (actionIds: DbRepairActionIdDto[]) => {
    const unique = Array.from(new Set(actionIds));
    if (unique.length === 0) return;
    setPendingActionIds(unique);
    setConfirmAck(false);
    setBackupDownloadedInModal(false);
    setConfirmModalOpen(true);
  };

  const handleDownloadPreRepairBackup = () => {
    const { filename, json } = serializeStoreBackup(state);
    downloadBackupToLocal(filename, json, 'json');
    setBackupDownloadedInModal(true);
    notify('نسخه پشتیبان JSON پیش از اصلاح ذخیره شد.', 'success');
  };

  const handleExecuteApprovedRepairs = async () => {
    if (!confirmAck || pendingActionIds.length === 0) return;
    setRepairBusy(true);
    setLoadError(null);
    try {
      const res = await runApprovedDbRepairsApi({
        confirmed: true,
        actionIds: pendingActionIds,
      });
      setLastRepairBatch(res);
      if (res.report) {
        setReport(res.report);
        setSelectedActions(res.report.repairableActionIds || []);
      }
      setConfirmModalOpen(false);
      setConfirmAck(false);
      if (res.ok) {
        notify('اصلاحات تأییدشده با موفقیت روی دیتابیس اجرا و راستی‌آزمایی شدند.', 'success');
      } else {
        notify(
          res.error || 'برخی اصلاحات با خطا مواجه شدند؛ جزئیات در همین صفحه نمایش داده شد.',
          'error'
        );
      }
      onRepairCompleted?.();
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'اجرای اصلاحات تأییدشده با خطا مواجه شد.'
      );
      notify('اجرای اصلاحات دیتابیس ناموفق بود.', 'error');
    } finally {
      setRepairBusy(false);
    }
  };

  const handleConfirmLocalSync = () => {
    if (!localSyncAck) return;
    syncMissingJournalVouchers();
    setLocalSyncConfirmOpen(false);
    setLocalSyncAck(false);
    notify('اسناد حسابداری جامانده با موفقیت همگام‌سازی شدند.', 'success');
    onRepairCompleted?.();
  };

  const renderStatusIcon = (item: DbDiagnosticCheckItemDto) => {
    if (item.status === 'pass') {
      return <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />;
    }
    if (item.status === 'fail') {
      return <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />;
    }
    if (item.status === 'warn') {
      return <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />;
    }
    return <Database className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />;
  };

  return (
    <div className="space-y-5 text-xs text-slate-900">
      {/* Header & Controls */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Wrench className="w-4 h-4 text-teal-700 shrink-0" />
            <h3 className="text-sm font-extrabold text-slate-900">
              آزمایش زنده و اصلاح کنترل‌شده دیتابیس (با تأیید مدیر)
            </h3>
            {report && (
              <span
                className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                  STATUS_META[report.overallStatus].badge
                }`}
              >
                {report.connected
                  ? STATUS_META[report.overallStatus].label
                  : 'آفلاین — بدون اتصال SQL'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            پس از اتصال به SQL Server، تمام جداول، مهاجرت‌ها، تریگرهای محافظ و صحت اسناد بررسی می‌شوند و در صورت مشاهده مشکل، فقط پس از تأیید صریح شما و بدون حذف داده‌های واقعی اصلاح می‌گردند.
          </p>
          {report?.checkedAt && (
            <div className="text-[11px] text-slate-500 tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>آخرین تست: {formatTimeFa(report.checkedAt)}</span>
              {report.connected && (
                <>
                  <span>دیتابیس: <strong dir="ltr" className="font-mono text-slate-800">{report.databaseName || '—'}</strong></span>
                  <span>نسخه اسکیما: v{toPersianDigits(report.schemaVersion)} از v{toPersianDigits(report.latestSchemaVersion)}</span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void runDiagnostics()}
            disabled={loading || repairBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>اجرای تست کامل دیتابیس</span>
          </button>

          {report?.connected && (
            <button
              type="button"
              onClick={() => openApprovalForActions(['test_write_read_cleanup'])}
              disabled={loading || repairBusy}
              className="inline-flex items-center gap-1.5 px-3 py-2 font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap"
            >
              <FlaskConical className="w-3.5 h-3.5 text-teal-700" />
              <span>تست نوشتن و خواندن</span>
            </button>
          )}

          {report?.connected && selectedActions.length > 0 && (
            <button
              type="button"
              onClick={() => openApprovalForActions(selectedActions)}
              disabled={loading || repairBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>اصلاح موارد انتخاب‌شده ({toPersianDigits(selectedActions.length)})</span>
            </button>
          )}
        </div>
      </div>

      {/* Offline Banner */}
      {report && !report.connected && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5 leading-relaxed">
              <strong className="block font-bold">دیتابیس SQL Server متصل نیست</strong>
              <span>
                برای اجرای آزمون و اصلاح ساختار دیتابیس، ابتدا به SQL Server متصل شوید. بخش بررسی و اصلاح اسناد محلی در پایین همین صفحه همین الان در دسترس است.
              </span>
            </div>
          </div>
          {onOpenServerSync && (
            <button
              type="button"
              onClick={onOpenServerSync}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <Server className="w-3.5 h-3.5" />
              <span>اتصال به SQL Server</span>
            </button>
          )}
        </div>
      )}

      {/* Error Alert */}
      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-900 flex items-center justify-between gap-3">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setLoadError(null)}
            className="text-rose-700 font-bold hover:underline shrink-0"
          >
            بستن
          </button>
        </div>
      )}

      {/* Post-repair Batch Summary */}
      {lastRepairBatch && (
        <div
          className={`rounded-xl border p-4 space-y-2 ${
            lastRepairBatch.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold">
              {lastRepairBatch.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700" />
              )}
              <span>
                نتیجه آخرین اصلاح تأییدشده ({formatTimeFa(lastRepairBatch.executedAt)})
              </span>
              {lastRepairBatch.auditLogged && (
                <span className="text-[11px] font-semibold text-emerald-800">
                  · ثبت‌شده در زنجیره ممیزی
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLastRepairBatch(null)}
              className="text-[11px] font-semibold underline"
            >
              بستن
            </button>
          </div>
          <div className="space-y-1">
            {lastRepairBatch.results.map((r) => (
              <div
                key={r.actionId}
                className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white/80 border border-slate-200/80 rounded-lg px-3 py-2"
              >
                <span className="font-semibold text-slate-900">
                  {r.ok ? '✓ ' : '✕ '}
                  {r.title}
                </span>
                <span className={r.ok ? 'text-emerald-800' : 'text-rose-800'}>
                  {r.message} ({toPersianDigits(r.durationMs)}ms)
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* KPI Strip when connected */}
      {report?.connected && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] text-slate-500">آزمون‌های سالم</div>
            <div className="mt-1 text-xl font-extrabold text-emerald-700 tabular-nums">
              {formatNumber(report.summary.passed)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] text-slate-500">هشدارها</div>
            <div className="mt-1 text-xl font-extrabold text-amber-700 tabular-nums">
              {formatNumber(report.summary.warnings)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] text-slate-500">موارد نیازمند اصلاح</div>
            <div className="mt-1 text-xl font-extrabold text-rose-700 tabular-nums">
              {formatNumber(report.summary.failed)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] text-slate-500">قابل اصلاح با تأیید</div>
            <div className="mt-1 text-xl font-extrabold text-teal-800 tabular-nums">
              {formatNumber(report.summary.repairableCount)}
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      {report && report.checks.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['all', `همه (${toPersianDigits(report.checks.length)})`],
                ['issues', `مشکل‌دار (${toPersianDigits(report.summary.failed + report.summary.warnings)})`],
                ['repairable', `قابل اصلاح (${toPersianDigits(report.summary.repairableCount)})`],
                ['pass', `سالم (${toPersianDigits(report.summary.passed)})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap transition-colors ${
                  filter === key
                    ? 'bg-white text-slate-900 shadow-xs font-bold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {report.repairableActionIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedActions([...report.repairableActionIds])}
              className="text-[11px] font-bold text-teal-800 hover:underline"
            >
              انتخاب همه موارد قابل اصلاح ({toPersianDigits(report.repairableActionIds.length)})
            </button>
          )}
        </div>
      )}

      {/* Diagnostic Checks List */}
      {loading && !report ? (
        <div className="py-12 text-center text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
          <span>در حال بررسی سلامت اتصال، جداول و تریگرهای SQL Server...</span>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredChecks.length === 0 ? (
            <div className="py-10 text-center text-slate-500 border border-dashed border-slate-200 rounded-xl">
              موردی با این فیلتر یافت نشد.
            </div>
          ) : (
            filteredChecks.map((item) => {
              const meta = STATUS_META[item.status];
              const isActionable = Boolean(
                item.canAutoRepair && item.repairActionId && item.status !== 'pass'
              );
              const isChecked = Boolean(
                item.repairActionId && selectedActions.includes(item.repairActionId)
              );

              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-4 transition-colors ${meta.card}`}
                >
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      {isActionable && item.repairActionId ? (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleAction(item.repairActionId!)}
                          aria-label={`انتخاب برای اصلاح: ${item.title}`}
                          className="mt-1 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
                        />
                      ) : (
                        renderStatusIcon(item)
                      )}

                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">{item.title}</span>
                          <span className="text-[11px] text-slate-500">
                            · {CATEGORY_LABELS[item.category]}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-bold ${meta.badge}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <p className="text-slate-700 leading-relaxed break-words">{item.detail}</p>
                        {item.impact && (
                          <p className="text-[11px] text-slate-600">
                            <strong className="text-slate-800">تأثیر: </strong>
                            {item.impact}
                          </p>
                        )}
                        {item.manualGuidance && (
                          <p className="text-[11px] text-amber-900 bg-white/80 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
                            <strong className="font-bold">راهنمای رفع: </strong>
                            {item.manualGuidance}
                          </p>
                        )}
                      </div>
                    </div>

                    {item.canAutoRepair && item.repairActionId && (
                      <button
                        type="button"
                        onClick={() => openApprovalForActions([item.repairActionId!])}
                        disabled={repairBusy}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 self-start ${
                          item.status === 'pass'
                            ? 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                            : 'bg-teal-700 text-white hover:bg-teal-800'
                        }`}
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>{item.repairLabel || 'بررسی و اصلاح'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Local Data Integrity Safe Repair Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700" />
              <span>کنترل و اصلاح اسناد حسابداری داخل برنامه (داده محلی)</span>
            </div>
            <p className="text-[11px] text-slate-500">
              این بررسی بدون نیاز به SQL Server نیز فعال است و فاکتورها یا تراکنش‌های فاقد سند را با تأیید شما همگام‌سازی می‌کند.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {onOpenBackup && (
              <button
                type="button"
                onClick={onOpenBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>پشتیبان</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setLocalSyncAck(false);
                setLocalSyncConfirmOpen(true);
              }}
              disabled={localFixableCount === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-40 rounded-lg whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>
                {localFixableCount > 0
                  ? `همگام‌سازی ${formatNumber(localFixableCount)} سند جامانده با تأیید`
                  : 'همه اسناد متصل و سالم هستند'}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between">
            <span>فاکتورهای بدون سند</span>
            <strong className={`tabular-nums ${localIntegrity.invoicesMissingVoucher > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
              {formatNumber(localIntegrity.invoicesMissingVoucher)}
            </strong>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between">
            <span>تراکنش‌های خزانه بدون سند</span>
            <strong className={`tabular-nums ${localIntegrity.transactionsMissingVoucher > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
              {formatNumber(localIntegrity.transactionsMissingVoucher)}
            </strong>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between">
            <span>اسناد حسابداری نامتراز</span>
            <strong className={`tabular-nums ${localIntegrity.unbalancedVouchers > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {formatNumber(localIntegrity.unbalancedVouchers)}
            </strong>
          </div>
        </div>
      </div>

      {/* Approval Confirmation Modal for SQL Repairs */}
      <Modal
        open={confirmModalOpen}
        onClose={() => !repairBusy && setConfirmModalOpen(false)}
        title="تأیید نهایی اجرای اصلاحات روی دیتابیس SQL Server"
        subtitle="لطفاً اقدامات زیر را بررسی کنید؛ هیچ رکورد واقعی، فاکتور یا سند حسابداری حذف نمی‌شود."
        size="lg"
      >
        <div className="space-y-4 text-xs text-slate-700 leading-relaxed">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-950 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              تمام اصلاحات زیر غیرمخرب، برگشت‌پذیر و دارای ثبت در زنجیره ممیزی هستند.
              {report?.databaseName ? (
                <>
                  {' '}دیتابیس مقصد: <code dir="ltr" className="font-mono font-bold">{report.databaseName}</code>
                </>
              ) : null}
            </span>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {repairPreviews.map((item) => (
              <div
                key={item.actionId}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1"
              >
                <div className="font-bold text-slate-900">{item.title}</div>
                <p className="text-[11px] text-slate-600">{item.preview}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
            <span className="text-[11px] text-slate-600">
              {backupDownloadedInModal
                ? 'پشتیبان JSON پیش از اصلاح ذخیره شد.'
                : 'توصیه می‌شود قبل از اجرای اصلاح، یک فایل پشتیبان دانلود کنید:'}
            </span>
            <button
              type="button"
              onClick={handleDownloadPreRepairBackup}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>دانلود پشتیبان JSON</span>
            </button>
          </div>

          <label className="flex items-start gap-2 cursor-pointer font-bold text-slate-900">
            <input
              type="checkbox"
              checked={confirmAck}
              onChange={(e) => setConfirmAck(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-teal-700"
            />
            <span>
              توضیحات فوق را مطالعه کردم و اجرای کنترل‌شده این اصلاحات را روی دیتابیس متصل تأیید می‌کنم.
            </span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setConfirmModalOpen(false)}
              disabled={repairBusy}
              className="px-4 py-2 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={() => void handleExecuteApprovedRepairs()}
              disabled={!confirmAck || repairBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
            >
              {repairBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>تأیید و اجرای اصلاحات</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Approval Modal for Local Missing Journal Vouchers */}
      <Modal
        open={localSyncConfirmOpen}
        onClose={() => setLocalSyncConfirmOpen(false)}
        title="تأیید همگام‌سازی اسناد حسابداری جامانده"
        subtitle="برای فاکتورها و تراکنش‌های فاقد سند، سند حسابداری متوازن ایجاد می‌شود."
        size="md"
      >
        <div className="space-y-4 text-xs text-slate-700 leading-relaxed">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
            تعداد <strong>{formatNumber(localFixableCount)}</strong> فاکتور یا تراکنش بدون سند متصل شناسایی شد. این عملیات هیچ سندی را حذف یا ویرایش نمی‌کند و فقط اسناد جامانده را ایجاد و متصل می‌کند.
          </div>

          <label className="flex items-start gap-2 cursor-pointer font-bold text-slate-900">
            <input
              type="checkbox"
              checked={localSyncAck}
              onChange={(e) => setLocalSyncAck(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-teal-700"
            />
            <span>ایجاد و اتصال اسناد حسابداری جامانده را تأیید می‌کنم.</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setLocalSyncConfirmOpen(false)}
              className="px-4 py-2 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleConfirmLocalSync}
              disabled={!localSyncAck}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>تأیید و همگام‌سازی</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
