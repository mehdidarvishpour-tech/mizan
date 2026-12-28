import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FlaskConical,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  ALL_RESET_CATEGORY_IDS,
  DOCUMENTS_ONLY_RESET_IDS,
  RESET_CATEGORIES,
  RESET_GROUP_LABELS,
  type ResetCategoryGroup,
  type ResetCategoryId,
  normalizeResetCategorySelection,
} from '../../shared/resetCategories';
import {
  downloadBackupToLocal,
  extractStoreStateJson,
  serializeStoreBackup,
  serializeStoreSqlBackup,
} from '../utils/backupDestinations';
import {
  type SqlTableCountDto,
  type SqlWriteVerifyResultDto,
  clearSqlVerifyTestRowsApi,
  createNativeSqlBackupApi,
  fetchSqlSetupStatus,
  fetchSqlTableCountsApi,
  resetSelectedSqlDataApi,
  verifySqlWriteApi,
} from '../utils/sqlApiClient';
import { formatNumber, toPersianDigits } from '../utils/format';
import { emitSqlStatusChanged } from '../utils/sqlAutoSync';
import { Modal } from './Modal';

interface DataResetAndVerifyPanelProps {
  onOpenBackupModal?: () => void;
  onOpenQaBot?: () => void;
}

const GROUPS: ResetCategoryGroup[] = ['documents', 'operations', 'master', 'logs'];

export const DataResetAndVerifyPanel: React.FC<DataResetAndVerifyPanelProps> = ({
  onOpenBackupModal,
  onOpenQaBot,
}) => {
  const { state, importBackup, resetSelectedData, sqlSync, notify } = useStore();
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  // Selection state for selective reset
  const [selectedIds, setSelectedIds] = useState<ResetCategoryId[]>([
    ...DOCUMENTS_ONLY_RESET_IDS,
  ]);
  const [autoBackupBeforeReset, setAutoBackupBeforeReset] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmAck, setConfirmAck] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetSummary, setResetSummary] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  // Native SQL .bak backup state
  const [sqlBackupDir, setSqlBackupDir] = useState('');
  const [sqlBackupBusy, setSqlBackupBusy] = useState(false);
  const [sqlBackupMsg, setSqlBackupMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Live SQL table counts & write/read verification test
  const [sqlTables, setSqlTables] = useState<SqlTableCountDto[]>([]);
  const [sqlTablesLoading, setSqlTablesLoading] = useState(false);
  const [sqlTablesError, setSqlTablesError] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyResult, setVerifyResult] = useState<SqlWriteVerifyResultDto | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [copiedQuery, setCopiedQuery] = useState<string | null>(null);

  const localCounts = useMemo<Record<ResetCategoryId, number>>(() => {
    return {
      invoices: state.invoices.length,
      journalVouchers: state.journalVouchers.length,
      transactions: state.transactions.length,
      checks: state.checks.length,
      inventoryVouchers: (state.inventoryVouchers ?? []).length,
      warehouseTransfers: (state.warehouseTransfers ?? []).length,
      stockMovements: state.stockMovements.length,
      stocktakingSessions: (state.stocktakingSessions ?? []).length,
      cashierShifts: (state.cashierShifts ?? []).length,
      productionOrders: (state.productionOrders ?? []).length,
      productionBoms: (state.productionBoms ?? []).length,
      wordpressOrders: (state.wordpressOrders ?? []).length,
      invoiceAuditLogs: (state.invoiceAuditLogs ?? []).length,
      networkEvents: (state.networkEvents ?? []).length,
      contacts: state.contacts.length,
      products: state.products.length,
      financialAccounts: state.financialAccounts.length,
      warehouses: state.warehouses.length,
      accounts: state.accounts.length,
      documentCounters: state.documentCounters ? Object.keys(state.documentCounters).length : 0,
    };
  }, [state]);

  const sqlTableMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of sqlTables) map.set(t.tableName, t.rowCount);
    return map;
  }, [sqlTables]);

  const loadSqlTables = useCallback(async () => {
    if (!sqlSync.connected) {
      setSqlTables([]);
      setSqlTablesError(null);
      return;
    }
    setSqlTablesLoading(true);
    setSqlTablesError(null);
    try {
      const res = await fetchSqlTableCountsApi();
      if (res.ok) {
        setSqlTables(res.tables || []);
      } else {
        setSqlTablesError(res.error || 'خواندن لیست جداول ناموفق بود.');
      }
    } catch (err) {
      setSqlTablesError(err instanceof Error ? err.message : 'خطا در خواندن تعداد رکوردهای SQL.');
    } finally {
      setSqlTablesLoading(false);
    }
  }, [sqlSync.connected]);

  useEffect(() => {
    void loadSqlTables();
  }, [loadSqlTables]);

  const normalizedSelection = useMemo(
    () => normalizeResetCategorySelection(selectedIds),
    [selectedIds]
  );

  const selectedLocalTotal = useMemo(
    () => normalizedSelection.reduce((sum, id) => sum + (localCounts[id] ?? 0), 0),
    [normalizedSelection, localCounts]
  );

  const toggleCategory = (id: ResetCategoryId) => {
    setSelectedIds((prev) => {
      const set = new Set<ResetCategoryId>(prev);
      if (set.has(id)) {
        set.delete(id);
      } else {
        set.add(id);
      }
      return Array.from(set);
    });
  };

  const handleDownloadJsonBackup = () => {
    const { filename, json } = serializeStoreBackup(state);
    downloadBackupToLocal(filename, json, 'json');
    notify('فایل پشتیبان JSON دانلود شد.', 'success');
  };

  const handleDownloadSqlBackup = () => {
    const { filename, sql } = serializeStoreSqlBackup(
      state,
      sqlSync.engine ?? 'mssql',
      sqlSync.databaseName
    );
    downloadBackupToLocal(filename, sql, 'sql');
    notify('فایل اسکریپت پشتیبان SQL دانلود شد.', 'success');
  };

  const handleRestoreFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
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

  const handleNativeSqlBackup = async () => {
    setSqlBackupBusy(true);
    setSqlBackupMsg(null);
    try {
      const res = await createNativeSqlBackupApi(sqlBackupDir.trim() || undefined);
      if (res.ok) {
        setSqlBackupMsg({
          ok: true,
          text: res.message || `پشتیبان SQL ذخیره شد: ${res.backupPath}`,
        });
        notify('نسخه پشتیبان بومی SQL (.bak) با موفقیت ایجاد شد.', 'success');
      } else {
        setSqlBackupMsg({ ok: false, text: res.error || 'ایجاد پشتیبان SQL ناموفق بود.' });
      }
    } catch (err) {
      setSqlBackupMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'خطا در تهیه پشتیبان بومی SQL.',
      });
    } finally {
      setSqlBackupBusy(false);
    }
  };

  const handleExecuteReset = async () => {
    if (normalizedSelection.length === 0 || !confirmAck) return;
    setResetBusy(true);
    setResetError(null);
    setResetSummary(null);
    try {
      if (autoBackupBeforeReset) {
        const { filename, json } = serializeStoreBackup(state);
        downloadBackupToLocal(filename, json, 'json');
      }

      let sqlDeletedCount: number | null = null;
      if (sqlSync.connected) {
        const sqlRes = await resetSelectedSqlDataApi(normalizedSelection);
        if (!sqlRes.ok) {
          setResetError(sqlRes.error || 'پاک‌سازی جداول در SQL Server ناموفق بود.');
          return;
        }
        sqlDeletedCount = sqlRes.totalDeleted;
      }

      const localRes = resetSelectedData(normalizedSelection);
      setConfirmOpen(false);
      setConfirmAck(false);
      const summaryParts = [
        `${toPersianDigits(localRes.appliedCategories.length)} بخش انتخاب‌شده با موفقیت خام شد.`,
        `تعداد رکوردهای پاک‌شده از برنامه: ${formatNumber(localRes.removedCount)}.`,
      ];
      if (sqlDeletedCount !== null) {
        summaryParts.push(`تعداد ردیف‌های پاک‌شده از SQL Server: ${formatNumber(sqlDeletedCount)}.`);
      }
      if (autoBackupBeforeReset) {
        summaryParts.push('نسخه پشتیبان JSON پیش از حذف دانلود شد.');
      }
      setResetSummary(summaryParts.join(' '));
      void loadSqlTables();
      void fetchSqlSetupStatus()
        .then((st) => {
          emitSqlStatusChanged({
            connected: Boolean(st.connected),
            engine: 'mssql',
            serverName: st.config?.server,
            port: st.config?.port,
            databaseName: st.config?.database,
            username: st.config?.username,
          });
        })
        .catch(() => {});
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'خطا در خام کردن اطلاعات.');
    } finally {
      setResetBusy(false);
    }
  };

  const handleRunWriteTest = async () => {
    setVerifyBusy(true);
    setVerifyError(null);
    setVerifyResult(null);
    try {
      const res = await verifySqlWriteApi({
        keepRow: true,
        note: `تست ذخیره واقعی میزان — ${new Date().toLocaleTimeString('fa-IR')}`,
      });
      if (res.ok) {
        setVerifyResult(res);
        notify(`رکورد تستی «${res.testCode}» در دیتابیس SQL ثبت و دوباره خوانده شد.`, 'success');
        void loadSqlTables();
      } else {
        setVerifyError(res.error || 'تست ذخیره در دیتابیس ناموفق بود.');
      }
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'خطا در تست ذخیره در SQL Server.');
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleClearVerifyRows = async () => {
    setVerifyBusy(true);
    setVerifyError(null);
    try {
      const res = await clearSqlVerifyTestRowsApi();
      if (res.ok) {
        setVerifyResult(null);
        notify(`${toPersianDigits(res.deleted)} رکورد تستی از جدول حذف شد.`, 'info');
        void loadSqlTables();
      } else {
        setVerifyError(res.error || 'حذف رکوردهای تستی ناموفق بود.');
      }
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'خطا در حذف رکوردهای تستی.');
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedQuery(text);
      setTimeout(() => setCopiedQuery(null), 1800);
    } catch {
      notify('کپی در حافظه انجام نشد.', 'error');
    }
  };

  return (
    <div className="space-y-6 text-xs text-slate-900">
      {/* 1. Backup & Restore */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-teal-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">پشتیبان‌گیری و بازیابی اطلاعات</h2>
              <p className="text-[11px] text-slate-500">
                قبل از هرگونه خام کردن برنامه، یک نسخه پشتیبان تهیه و در محل امن ذخیره کنید.
              </p>
            </div>
          </div>
          {onOpenBackupModal && (
            <button
              type="button"
              onClick={onOpenBackupModal}
              className="px-3 py-1.5 text-xs font-semibold text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 rounded-lg"
            >
              مرکز کامل (فلش و ابری)
            </button>
          )}
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadSqlBackup}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <Database className="w-4 h-4" />
              <span>دانلود پشتیبان SQL (.sql)</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadJsonBackup}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <Download className="w-4 h-4" />
              <span>دانلود JSON</span>
            </button>
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <Upload className="w-4 h-4 text-teal-700" />
              <span>بازیابی از فایل (.json / .sql)</span>
            </button>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json,.sql,application/json,application/sql,text/plain"
              onChange={handleRestoreFileChange}
              className="hidden"
            />
          </div>

          {sqlSync.connected && (
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="font-semibold text-slate-800">
                پشتیبان مستقیم SQL Server (فایل <code dir="ltr">.bak</code> روی درایو غیر از C:)
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={sqlBackupDir}
                  onChange={(e) => setSqlBackupDir(e.target.value)}
                  placeholder="پیش‌فرض خودکار (مثال: D:\MizanBackups)"
                  className="flex-1 px-3 py-2 font-mono text-xs bg-white border border-slate-300 rounded-lg text-left"
                />
                <button
                  type="button"
                  onClick={() => void handleNativeSqlBackup()}
                  disabled={sqlBackupBusy}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  {sqlBackupBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Database className="w-4 h-4" />
                  )}
                  <span>گرفتن پشتیبان SQL (.bak)</span>
                </button>
              </div>
              {sqlBackupMsg && (
                <div
                  className={`rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
                    sqlBackupMsg.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  <span className="break-all">{sqlBackupMsg.text}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 2. Selective Factory Reset */}
      <section className="rounded-xl border border-rose-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2 bg-rose-50/70">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-700" />
            <div>
              <h2 className="text-sm font-bold text-rose-950">خام کردن انتخابی برنامه و حذف اسناد</h2>
              <p className="text-[11px] text-rose-800">
                بخش‌هایی که می‌خواهید پاک شوند را انتخاب کنید. کاربران و تنظیمات اصلی سیستم حفظ می‌شوند.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedIds([...ALL_RESET_CATEGORY_IDS])}
              className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-rose-300 text-rose-900 rounded-md hover:bg-rose-100"
            >
              انتخاب همه (خام کامل)
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([...DOCUMENTS_ONLY_RESET_IDS])}
              className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50"
            >
              فقط اسناد و تراکنش‌ها
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-600 rounded-md hover:bg-slate-50"
            >
              لغو انتخاب
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5">
          {GROUPS.map((group) => {
            const items = RESET_CATEGORIES.filter((c) => c.group === group);
            return (
              <div key={group} className="space-y-2">
                <h3 className="text-xs font-bold text-slate-800">{RESET_GROUP_LABELS[group]}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {items.map((item) => {
                    const checked = normalizedSelection.includes(item.id);
                    const isAutoDependency = checked && !selectedIds.includes(item.id);
                    const count = localCounts[item.id] ?? 0;
                    const sqlCount = item.sqlTables.reduce(
                      (sum, tbl) => sum + (sqlTableMap.get(tbl) ?? 0),
                      0
                    );

                    return (
                      <label
                        key={item.id}
                        className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                          checked
                            ? 'border-rose-300 bg-rose-50/60'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCategory(item.id)}
                          disabled={isAutoDependency}
                          className="mt-0.5 rounded border-slate-300 text-rose-700 focus:ring-rose-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{item.label}</span>
                            <span className="text-[11px] font-mono tabular-nums text-slate-600 shrink-0">
                              {formatNumber(count)} رکورد
                              {sqlSync.connected && item.sqlTables.length > 0 && (
                                <span className="text-emerald-700 mr-1">
                                  (SQL: {formatNumber(sqlCount)})
                                </span>
                              )}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {item.description}
                            {isAutoDependency && (
                              <span className="text-rose-700 font-semibold mr-1">
                                (وابسته به انتخاب دیگر)
                              </span>
                            )}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {resetSummary && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-900">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{resetSummary}</span>
            </div>
          )}
          {resetError && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{resetError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
            <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoBackupBeforeReset}
                onChange={(e) => setAutoBackupBeforeReset(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              <span>دانلود خودکار نسخه پشتیبان JSON پیش از حذف (پیشنهادی)</span>
            </label>
            <button
              type="button"
              onClick={() => {
                setConfirmAck(false);
                setResetError(null);
                setConfirmOpen(true);
              }}
              disabled={normalizedSelection.length === 0 || resetBusy}
              className="inline-flex items-center gap-2 px-4 py-2 font-bold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
            >
              <Trash2 className="w-4 h-4" />
              <span>
                حذف انتخاب‌شده‌ها ({toPersianDigits(normalizedSelection.length)} بخش ·{' '}
                {formatNumber(selectedLocalTotal)} رکورد)
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* 3. Real SQL Write Verification Test & Table Inspector */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-teal-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                تست واقعی ذخیره در دیتابیس SQL و مشاهده جداول
              </h2>
              <p className="text-[11px] text-slate-500">
                برای اطمینان از ذخیره واقعی اطلاعات، یک رکورد تستی ثبت کنید و سپس در SQL Server (SSMS) آن را ببینید.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadSqlTables()}
              disabled={!sqlSync.connected || sqlTablesLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-lg disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sqlTablesLoading ? 'animate-spin' : ''}`} />
              <span>بروزرسانی آمار جداول</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRunWriteTest()}
              disabled={!sqlSync.connected || verifyBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px] font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              {verifyBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FlaskConical className="w-3.5 h-3.5" />
              )}
              <span>ثبت رکورد تستی در SQL</span>
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {!sqlSync.connected && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-900">
              در حال حاضر اتصال فعال به SQL Server برقرار نیست. ابتدا از تب «دیتابیس SQL» یا دکمه «اتصال سرور» در بالای صفحه به سرور متصل شوید.
            </div>
          )}

          {verifyError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800">
              {verifyError}
            </div>
          )}

          {verifyResult?.ok && verifyResult.record && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3.5 space-y-2 text-emerald-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  ذخیره و بازخوانی در SQL Server تأیید شد ({toPersianDigits(verifyResult.latencyMs ?? 1)} ms)
                </span>
                <button
                  type="button"
                  onClick={() => void handleClearVerifyRows()}
                  disabled={verifyBusy}
                  className="text-[11px] font-semibold text-rose-700 hover:underline"
                >
                  پاک کردن رکوردهای تستی ({formatNumber(verifyResult.totalTestRows ?? 0)})
                </button>
              </div>
              <div className="text-[11px] space-y-1">
                <div>
                  کد رهگیری ثبت‌شده:{' '}
                  <code dir="ltr" className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-emerald-200">
                    {verifyResult.testCode}
                  </code>
                </div>
                <div>
                  دیتابیس و جدول:{' '}
                  <code dir="ltr" className="font-mono font-semibold">
                    {verifyResult.database}.{verifyResult.tableName}
                  </code>
                </div>
                {verifyResult.selectQuery && (
                  <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded px-2.5 py-1.5">
                    <code dir="ltr" className="font-mono text-[11px] break-all">
                      {verifyResult.selectQuery}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(verifyResult.selectQuery!)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 shrink-0"
                    >
                      {copiedQuery === verifyResult.selectQuery ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>کپی</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Step-by-step SSMS guide */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5 text-slate-700 leading-relaxed">
            <div className="font-bold text-slate-900">روش مشاهده اطلاعات ثبت‌شده در SQL Server (SSMS):</div>
            <ol className="list-decimal pr-5 space-y-1 text-[11px]">
              <li>برنامه <strong>SQL Server Management Studio (SSMS)</strong> را باز کنید و به همان سرور متصل شوید.</li>
              <li>
                از منوی سمت چپ، وارد مسیر{' '}
                <code dir="ltr" className="font-mono font-semibold">
                  Databases → {sqlSync.databaseName || 'Mizan_Co_MAIN_FY1405'} → Tables
                </code>{' '}
                شوید.
              </li>
              <li>
                روی جدول <code dir="ltr" className="font-mono font-semibold">dbo.mizan_write_verify_test</code> (یا جداول اصلی مثل <code dir="ltr" className="font-mono">dbo.invoices</code>، <code dir="ltr" className="font-mono">dbo.products</code> و <code dir="ltr" className="font-mono">dbo.contacts</code>) راست‌کلیک کرده و <strong>Select Top 1000 Rows</strong> را بزنید.
              </li>
              <li>کد رهگیری <code dir="ltr" className="font-mono">TEST-...</code> یا رکوردهای ثبت‌شده را مستقیم در نتیجه مشاهده می‌کنید.</li>
            </ol>
          </div>

          {sqlTablesError && (
            <div className="text-rose-700 text-[11px]">{sqlTablesError}</div>
          )}

          {sqlTables.length > 0 && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                {sqlTables.map((t) => (
                  <div
                    key={t.tableName}
                    className="px-3 py-2 flex items-center justify-between gap-3 bg-white hover:bg-slate-50 text-[11px]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <code dir="ltr" className="font-mono font-semibold text-slate-800 truncate">
                        dbo.{t.tableName}
                      </code>
                      <span className="font-bold tabular-nums text-teal-800 shrink-0">
                        {formatNumber(t.rowCount)} ردیف
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(t.selectQuery)}
                      className="inline-flex items-center gap-1 text-slate-600 hover:text-teal-800 shrink-0"
                      title={t.selectQuery}
                    >
                      {copiedQuery === t.selectQuery ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>کپی SELECT</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Explicit Confirmation Modal for Reset */}
      <Modal
        open={confirmOpen}
        onClose={() => !resetBusy && setConfirmOpen(false)}
        title="تأیید نهایی خام کردن انتخابی برنامه"
        subtitle="این عملیات اطلاعات انتخاب‌شده را از برنامه (و در صورت اتصال، از SQL Server) حذف می‌کند"
        size="md"
      >
        <div className="space-y-4 text-xs leading-relaxed text-slate-700">
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-900">
            شما <strong>{toPersianDigits(normalizedSelection.length)} بخش</strong> (مجموعاً{' '}
            <strong>{formatNumber(selectedLocalTotal)} رکورد</strong> محلی) را برای حذف انتخاب کرده‌اید.
            {autoBackupBeforeReset && (
              <div className="mt-1 font-semibold text-emerald-900">
                پیش از حذف، فایل پشتیبان JSON به‌صورت خودکار دانلود می‌شود.
              </div>
            )}
          </div>

          <label className="flex items-start gap-2 cursor-pointer text-slate-900 font-semibold">
            <input
              type="checkbox"
              checked={confirmAck}
              onChange={(e) => setConfirmAck(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-rose-700"
            />
            <span>می‌دانم این عملیات غیرقابل بازگشت است و حذف انتخاب‌شده‌ها را تأیید می‌کنم.</span>
          </label>

          {resetError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
              {resetError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setConfirmOpen(false)}
              disabled={resetBusy}
              className="px-4 py-2 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={() => void handleExecuteReset()}
              disabled={!confirmAck || resetBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
            >
              {resetBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
              <span>تأیید و حذف نهایی</span>
            </button>
          </div>
        </div>
      </Modal>

      {onOpenQaBot && (
        <div className="p-4 rounded-xl bg-teal-50/70 border border-teal-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Bot className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-bold text-teal-950">ربات تست خودکار تمامی مراحل برنامه</div>
              <div className="text-[11px] text-teal-800 mt-0.5">
                خرید، فروش در تمام مدل‌ها، بارکد مشابه، انبار، خزانه‌داری، چک، اسناد، یادآوری و SQL Server را خودکار تست و در پایان پاکسازی کنید.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenQaBot}
            className="px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap shrink-0"
          >
            اجرای ربات تست
          </button>
        </div>
      )}
    </div>
  );
};
