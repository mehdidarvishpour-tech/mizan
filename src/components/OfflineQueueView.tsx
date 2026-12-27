import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Edit3,
  Loader2,
  RefreshCw,
  Send,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  type ConnectivityState,
  type OfflineQueueItem,
  OFFLINE_PENDING_PRINT_LABEL,
  type OfflineSyncCoordinator,
} from '../utils/offlineQueueDb';
import { toPersianDigits } from '../utils/format';

interface OfflineQueueViewProps {
  coordinator: OfflineSyncCoordinator;
  isAdmin: boolean;
  onQueueCountsChange?: (counts: { pending: number; rejected: number; sent: number }) => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const OP_TYPE_LABELS: Record<string, string> = {
  invoice_create: 'ثبت فاکتور',
  invoice_update: 'ویرایش فاکتور',
  invoice_void: 'ابطال فاکتور',
  product_upsert: 'ثبت/ویرایش کالا',
  contact_upsert: 'ثبت/ویرایش طرف‌حساب',
};

export const OfflineQueueView: React.FC<OfflineQueueViewProps> = ({
  coordinator,
  isAdmin,
  onQueueCountsChange,
  onNotify,
}) => {
  const [items, setItems] = useState<OfflineQueueItem[]>([]);
  const [connectivity, setConnectivity] = useState<ConnectivityState>('offline');
  const [dbConnected, setDbConnected] = useState(false);
  const [tab, setTab] = useState<'pending' | 'sent' | 'rejected'>('pending');
  const [busy, setBusy] = useState(false);
  const [catalogInfo, setCatalogInfo] = useState<{ products: number; contacts: number; at: string | null }>({
    products: 0,
    contacts: 0,
    at: null,
  });

  // Edit rejected item state
  const [editingItem, setEditingItem] = useState<OfflineQueueItem | null>(null);
  const [editingJson, setEditingJson] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [all, health, catalog] = await Promise.all([
      coordinator.listAll(),
      coordinator.checkHealth(),
      coordinator.getOfflineCatalog(),
    ]);
    setItems(all);
    setConnectivity(health.connectivity);
    setDbConnected(health.dbConnected);
    setCatalogInfo({
      products: catalog.products.length,
      contacts: catalog.contacts.length,
      at: catalog.lastSyncedAt,
    });
    onQueueCountsChange?.({
      pending: all.filter((i) => i.status === 'pending' || i.status === 'syncing').length,
      rejected: all.filter((i) => i.status === 'rejected').length,
      sent: all.filter((i) => i.status === 'sent').length,
    });
  }, [coordinator, onQueueCountsChange]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleFlush = async () => {
    setBusy(true);
    setConnectivity('syncing');
    try {
      const res = await coordinator.flushPending();
      if (res.sent.length > 0) {
        onNotify?.(res.sent[res.sent.length - 1].message, 'success');
      } else if (res.stoppedOffline) {
        onNotify?.('سرور یا دیتابیس SQL در دسترس نیست؛ صف آفلاین محفوظ ماند.', 'info');
      } else if (res.rejected.length > 0) {
        onNotify?.(`${toPersianDigits(res.rejected.length)} مورد رد شد و نیاز به اصلاح دارد.`, 'error');
      }
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshCatalog = async () => {
    setBusy(true);
    try {
      const info = await coordinator.refreshCatalogCache();
      onNotify?.(
        `کش آفلاین به‌روز شد (${toPersianDigits(info.productsCount)} کالا، ${toPersianDigits(info.contactsCount)} طرف‌حساب).`,
        'success'
      );
      await reload();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'به‌روزرسانی کش آفلاین ناموفق بود.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditAndRetry = async () => {
    if (!editingItem) return;
    setEditError(null);
    try {
      const parsed = JSON.parse(editingJson) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setEditError('فرمت JSON باید یک شیء معتبر باشد.');
        return;
      }
      await coordinator.editAndRetryRejected(editingItem.operationId, parsed);
      setEditingItem(null);
      setEditingJson('');
      setTab('pending');
      onNotify?.('مورد اصلاح و دوباره در صف ارسال قرار گرفت.', 'success');
      await reload();
    } catch {
      setEditError('ساختار JSON نامعتبر است. لطفاً مقادیر را بررسی کنید.');
    }
  };

  const handleDeleteRejected = async (item: OfflineQueueItem) => {
    const res = await coordinator.deleteRejectedWithAdminAudit(item.operationId);
    if (!res.ok) {
      onNotify?.(res.error || 'حذف مورد ردشده فقط با مجوز مدیر ممکن است.', 'error');
      return;
    }
    onNotify?.('مورد ردشده حذف و در گزارش ممیزی سرور ثبت شد.', 'info');
    await reload();
  };

  const pendingItems = items.filter((i) => i.status === 'pending' || i.status === 'syncing');
  const sentItems = items.filter((i) => i.status === 'sent').sort((a, b) => (b.sentAt || '').localeCompare(a.sentAt || ''));
  const rejectedItems = items.filter((i) => i.status === 'rejected');

  const [cloudOutbox, setCloudOutbox] = useState<Array<{ key: string; collectionName: string; recordId: string; op: string; queuedAt: string }>>([]);
  const [sqlOutbox, setSqlOutbox] = useState<Array<{ key: string; collectionKey: string; recordId: string; op: string }>>([]);

  const reloadServerOutboxes = useCallback(() => {
    try {
      const rawCloud = localStorage.getItem('mizan_sync_outbox_v1');
      if (rawCloud) {
        const parsed = JSON.parse(rawCloud) as Record<string, { key?: string; collectionName?: string; recordId?: string; op?: string; queuedAt?: string }>;
        setCloudOutbox(
          Object.entries(parsed || {}).map(([key, v]) => ({
            key,
            collectionName: v?.collectionName || key.split('::')[0] || 'unknown',
            recordId: v?.recordId || key.split('::')[1] || '',
            op: v?.op || 'upsert',
            queuedAt: v?.queuedAt || '',
          }))
        );
      } else {
        setCloudOutbox([]);
      }
    } catch {
      setCloudOutbox([]);
    }
    try {
      const rawSql = localStorage.getItem('mizan_sql_outbox_v1');
      if (rawSql) {
        const parsed = JSON.parse(rawSql) as Record<string, { collectionKey?: string; recordId?: string; op?: string }>;
        setSqlOutbox(
          Object.entries(parsed || {}).map(([key, v]) => ({
            key,
            collectionKey: v?.collectionKey || key.split('::')[0] || 'unknown',
            recordId: v?.recordId || key.split('::')[1] || '',
            op: v?.op || 'upsert',
          }))
        );
      } else {
        setSqlOutbox([]);
      }
    } catch {
      setSqlOutbox([]);
    }
  }, []);

  useEffect(() => {
    reloadServerOutboxes();
  }, [reloadServerOutboxes, items]);

  const handleClearServerOutboxes = () => {
    try {
      localStorage.removeItem('mizan_sync_outbox_v1');
      localStorage.removeItem('mizan_sql_outbox_v1');
      const rawMeta = localStorage.getItem('mizan_sql_meta_v1');
      if (rawMeta) {
        const meta = JSON.parse(rawMeta) as Record<string, unknown>;
        meta.lastError = null;
        localStorage.setItem('mizan_sql_meta_v1', JSON.stringify(meta));
      }
    } catch {
      // ignore storage errors
    }
    setCloudOutbox([]);
    setSqlOutbox([]);
    onNotify?.('صف انتظار تغییرات قدیمی پاک‌سازی شد.', 'success');
    window.dispatchEvent(new CustomEvent('mizan:outboxes-cleared'));
  };

  const serverQueueTotal = cloudOutbox.length + sqlOutbox.length;
  const visibleList = tab === 'pending' ? pendingItems : tab === 'sent' ? sentItems : rejectedItems;

  return (
    <div className="space-y-5 text-slate-900">
      {/* Status Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              connectivity === 'online'
                ? 'bg-emerald-50 text-emerald-700'
                : connectivity === 'syncing'
                  ? 'bg-sky-50 text-sky-700'
                  : 'bg-amber-50 text-amber-700'
            }`}
          >
            {connectivity === 'online' ? (
              <Wifi className="w-5 h-5" />
            ) : connectivity === 'syncing' ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <WifiOff className="w-5 h-5" />
            )}
          </div>
          <div>
            <div className="text-sm font-bold flex items-center gap-2">
              <span>
                وضعیت:{' '}
                {connectivity === 'online'
                  ? 'آنلاین (سرور و SQL متصل)'
                  : connectivity === 'syncing'
                    ? 'در حال ارسال صف...'
                    : dbConnected
                      ? 'آفلاین'
                      : 'آفلاین (سرور یا SQL در دسترس نیست)'}
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
              کش محلی IndexedDB: {toPersianDigits(catalogInfo.products)} کالا ·{' '}
              {toPersianDigits(catalogInfo.contacts)} طرف‌حساب
              {catalogInfo.at ? ` · آخرین همگام‌سازی: ${catalogInfo.at}` : ''}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRefreshCatalog}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>به‌روزرسانی کش آفلاین</span>
          </button>
          <button
            type="button"
            onClick={handleFlush}
            disabled={busy || pendingItems.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg bg-teal-800 text-white hover:bg-teal-900 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>ارسال صف ({toPersianDigits(pendingItems.length)})</span>
          </button>
        </div>
      </div>

      {/* Online-only notice */}
      <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5">
        ثبت، ویرایش و ابطال عملیاتی در حالت آفلاین در صف ماندگار IndexedDB ذخیره می‌شود و پس از اتصال خودکار ارسال می‌گردد.
        <strong> مدیریت کاربران، تنظیمات و پشتیبان‌گیری فقط در حالت آنلاین مجاز هستند.</strong>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        {(
          [
            { id: 'pending', label: `در انتظار (${toPersianDigits(pendingItems.length + serverQueueTotal)})` },
            { id: 'sent', label: `ارسال‌شده (${toPersianDigits(sentItems.length)})` },
            { id: 'rejected', label: `ردشده (${toPersianDigits(rejectedItems.length)})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors ${
              tab === t.id
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Server/Cloud/SQL Outbox Items (shown inside Pending tab so nothing is hidden) */}
      {tab === 'pending' && serverQueueTotal > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-amber-950">
              صف تغییرات محلی در انتظار ارسال به سرور ({toPersianDigits(serverQueueTotal)} مورد)
            </div>
            <button
              type="button"
              onClick={handleClearServerOutboxes}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg bg-white border border-amber-300 text-amber-950 hover:bg-amber-100"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>پاک‌سازی صف انتظار قدیمی</span>
            </button>
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white">
            {sqlOutbox.map((row) => (
              <div key={`sql-${row.key}`} className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-teal-800 shrink-0">SQL</span>
                  <span className="font-mono text-slate-800 truncate" dir="ltr">
                    {row.collectionKey}
                  </span>
                  <span className="text-slate-500 truncate" dir="ltr">
                    {row.recordId}
                  </span>
                </div>
                <span className="font-semibold text-slate-700 shrink-0">
                  {row.op === 'delete' ? 'حذف' : 'ثبت / ویرایش'}
                </span>
              </div>
            ))}
            {cloudOutbox.map((row) => (
              <div key={`cloud-${row.key}`} className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-amber-800 shrink-0">ابری</span>
                  <span className="font-mono text-slate-800 truncate" dir="ltr">
                    {row.collectionName}
                  </span>
                  <span className="text-slate-500 truncate" dir="ltr">
                    {row.recordId}
                  </span>
                </div>
                <span className="font-semibold text-slate-700 shrink-0">
                  {row.op === 'delete' ? 'حذف' : 'ثبت / ویرایش'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* List */}
      {visibleList.length === 0 && !(tab === 'pending' && serverQueueTotal > 0) ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 py-10 text-center text-xs text-slate-500">
          موردی در این بخش وجود ندارد.
        </div>
      ) : (
        <div className="space-y-3">
          {visibleList.map((item) => (
            <div
              key={item.operationId}
              className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col gap-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {item.status === 'sent' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  ) : item.status === 'rejected' ? (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  ) : (
                    <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span className="font-bold text-slate-900">
                    {OP_TYPE_LABELS[item.opType] || item.opType}
                  </span>
                  <span className="tabular-nums text-slate-600">
                    شماره موقت: <strong>{item.tempNumber}</strong>
                  </span>
                  {item.officialNumber && (
                    <span className="tabular-nums text-emerald-800 font-bold">
                      ← شماره اصلی: {item.officialNumber}
                    </span>
                  )}
                  {item.status !== 'sent' && item.opType === 'invoice_create' && (
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[11px]">
                      {OFFLINE_PENDING_PRINT_LABEL}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {item.sentAt ? `زمان ارسال: ${item.sentAt}` : `ثبت: ${item.createdAt}`}
                </span>
              </div>

              {item.error && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-800 text-[11px]">
                  دلیل: {item.error}
                </div>
              )}

              {item.status === 'rejected' && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingItem(item);
                      setEditingJson(JSON.stringify(item.payload, null, 2));
                      setEditError(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-300 bg-teal-50 text-teal-900 font-semibold hover:bg-teal-100"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>اصلاح و ارسال دوباره</span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteRejected(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 font-semibold hover:bg-rose-100"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف (ثبت در گزارش مدیر)</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Inline edit modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 shadow-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              اصلاح مورد ردشده ({editingItem.tempNumber})
            </h3>
            <p className="text-xs text-rose-700">{editingItem.error}</p>
            <textarea
              dir="ltr"
              rows={9}
              value={editingJson}
              onChange={(e) => setEditingJson(e.target.value)}
              className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50 focus:outline-none focus:border-teal-700"
            />
            {editError && <p className="text-xs text-rose-700">{editError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="px-3.5 py-2 text-xs rounded-lg border border-slate-300 text-slate-700"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEditAndRetry()}
                className="px-4 py-2 text-xs font-bold rounded-lg bg-teal-800 text-white hover:bg-teal-900"
              >
                ذخیره و قرار دادن دوباره در صف
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
