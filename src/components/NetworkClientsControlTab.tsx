import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Download,
  Lock,
  LogOut,
  MessageSquare,
  Monitor,
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
  Unlock,
  Wifi,
  WifiOff,
  Eye,
  PencilLine,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { NetworkAuditLogItem } from '../types/store';
import { formatJalaliDate, formatNumber } from '../utils/format';
import {
  type AdminRemoteCommandType,
  type ClientStationView,
  type NetworkControlSummary,
  deleteOfflineStation,
  fetchNetworkSnapshot,
  flushBufferedNetworkEvents,
  getOrCreateClientId,
  loadLocalNetworkEvents,
  sendAdminStationCommand,
} from '../utils/networkControlClient';
import { Modal } from './Modal';

function formatTimeShort(iso?: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return `${formatJalaliDate(iso.slice(0, 10))} · ${d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  } catch {
    return iso;
  }
}

const STATUS_META: Record<ClientStationView['status'], { label: string; text: string }> = {
  active: { label: 'آنلاین و فعال', text: 'text-emerald-700' },
  readonly: { label: 'فقط‌خواندنی', text: 'text-amber-700' },
  locked: { label: 'قفل شده', text: 'text-rose-700' },
  blocked: { label: 'مسدود شده', text: 'text-rose-800' },
  disconnected: { label: 'قطع از شبکه', text: 'text-slate-500' },
};

const EVENT_KIND_LABELS: Record<NetworkAuditLogItem['kind'], string> = {
  connected: 'اتصال سیستم',
  disconnected: 'قطع ارتباط',
  reconnected: 'اتصال مجدد',
  heartbeat_timeout: 'انقضای سیگنال',
  offline_queue_enqueued: 'ثبت در صف آفلاین',
  offline_queue_flushed: 'ارسال خودکار صف',
  sync_error: 'خطای همگام‌سازی',
  admin_command: 'فرمان مدیر',
  user_switched: 'تغییر کاربر',
  wp_sync: 'همگام‌سازی وردپرس',
  wp_order_received: 'سفارش وردپرس',
};

export const NetworkClientsControlTab: React.FC = () => {
  const { notify, state } = useStore();
  const [stations, setStations] = useState<ClientStationView[]>([]);
  const [summary, setSummary] = useState<NetworkControlSummary>({
    totalStations: 0,
    onlineStations: 0,
    offlineStations: 0,
    lockedStations: 0,
    readonlyStations: 0,
    totalPendingOps: 0,
    disconnectedWithQueue: 0,
    totalEvents: 0,
  });
  const [events, setEvents] = useState<NetworkAuditLogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [eventFilter, setEventFilter] = useState<'all' | 'disconnected' | 'offline_queue' | 'admin_command' | 'wp'>('all');
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [msgTarget, setMsgTarget] = useState<{ clientId: string; name: string } | null>(null);
  const [msgText, setMsgText] = useState('');
  const [reasonText, setReasonText] = useState('');

  const myClientId = getOrCreateClientId();
  const localBuffered = useMemo(() => loadLocalNetworkEvents(), [events]);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      await flushBufferedNetworkEvents();
      const data = await fetchNetworkSnapshot();
      setStations(data.stations ?? []);
      setSummary(data.summary);
      setEvents(data.events ?? []);
    } catch {
      setEvents(loadLocalNetworkEvents());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    const timer = window.setInterval(() => {
      void loadSnapshot();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [loadSnapshot]);

  const runCommand = async (
    targetClientId: string,
    command: AdminRemoteCommandType,
    extra?: { reason?: string; message?: string }
  ) => {
    const res = await sendAdminStationCommand({
      targetClientId,
      command,
      reason: extra?.reason,
      message: extra?.message,
      issuedBy: state.settings.storeName ? `مدیر (${state.settings.storeName})` : 'مدیر سیستم',
    });
    if (!res.ok) {
      notify(res.error || 'ارسال فرمان کنترلی ناموفق بود.', 'error');
      return;
    }
    notify(
      res.deliveredCount > 0
        ? `فرمان برای ${formatNumber(res.deliveredCount)} سیستم آنلاین اعمال شد.`
        : `سیستم آفلاین است؛ فرمان در صف (${formatNumber(res.queuedCount)}) ذخیره شد و با اتصال مجدد اعمال می‌شود.`,
      'success'
    );
    void loadSnapshot();
  };

  const handleRemoveOffline = async (clientId: string) => {
    const res = await deleteOfflineStation(clientId);
    if (!res.ok) {
      notify(res.error || 'حذف رکورد ناموفق بود.', 'error');
      return;
    }
    notify('رکورد سیستم آفلاین حذف شد.', 'info');
    void loadSnapshot();
  };

  const filteredEvents = useMemo(() => {
    const combined = [...events, ...localBuffered.filter((lb) => !events.some((e) => e.id === lb.id))]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return combined.filter((ev) => {
      if (stationFilter !== 'all' && ev.clientId !== stationFilter) return false;
      if (eventFilter === 'disconnected') {
        return ev.kind === 'disconnected' || ev.kind === 'reconnected' || ev.kind === 'heartbeat_timeout';
      }
      if (eventFilter === 'offline_queue') {
        return ev.kind === 'offline_queue_enqueued' || ev.kind === 'offline_queue_flushed' || ev.kind === 'sync_error';
      }
      if (eventFilter === 'admin_command') return ev.kind === 'admin_command';
      if (eventFilter === 'wp') return ev.kind === 'wp_sync' || ev.kind === 'wp_order_received';
      return true;
    });
  }, [events, localBuffered, eventFilter, stationFilter]);

  const handleExportEventsCsv = () => {
    const header = ['زمان', 'سیستم', 'کاربر', 'IP', 'نوع رویداد', 'عنوان', 'جزئیات', 'عملیات صف'];
    const rows = filteredEvents.map((ev) => [
      formatTimeShort(ev.timestamp),
      ev.stationName,
      ev.userFullName,
      ev.ipAddress || '',
      EVENT_KIND_LABELS[ev.kind] || ev.kind,
      ev.title,
      ev.detail || '',
      String(ev.pendingOps ?? 0),
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mizan-network-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify('گزارش رویدادهای شبکه دانلود شد.', 'success');
  };

  return (
    <div className="p-4 sm:p-5 space-y-5">
      {/* Live Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
          <div className="text-xs text-slate-500">کلاینت‌های متصل (آنلاین)</div>
          <div className="mt-1.5 text-xl font-bold text-emerald-700 tabular-nums">
            {formatNumber(summary.onlineStations)}{' '}
            <span className="text-xs font-normal text-slate-500">از {formatNumber(summary.totalStations)}</span>
          </div>
        </div>
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
          <div className="text-xs text-slate-500">قفل / مسدود / فقط‌خواندنی</div>
          <div className="mt-1.5 text-xl font-bold text-amber-800 tabular-nums">
            {formatNumber(summary.lockedStations + summary.readonlyStations)}
          </div>
        </div>
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
          <div className="text-xs text-slate-500">عملیات در صف آفلاین کل شبکه</div>
          <div className={`mt-1.5 text-xl font-bold tabular-nums ${summary.totalPendingOps > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
            {formatNumber(summary.totalPendingOps)}
          </div>
        </div>
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
          <div className="text-xs text-slate-500">رویدادهای ثبت‌شده شبکه</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {formatNumber(filteredEvents.length)}
          </div>
        </div>
      </div>

      {/* Global Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-600">
          کنترل زنده تمام سیستم‌های متصل در شبکه (ارسال پیام، قفل، محدودیت ثبت، همگام‌سازی اجباری و خروج کاربر).
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runCommand('all', 'force_sync')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>همگام‌سازی اجباری همه سیستم‌ها</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMsgTarget({ clientId: 'all', name: 'همه سیستم‌های متصل در شبکه' });
              setMsgText('');
              setReasonText('');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>پیام گروهی به شبکه</span>
          </button>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>بروزرسانی</span>
          </button>
        </div>
      </div>

      {/* Stations Control Table */}
      <div className="border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-xs text-right">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <th className="py-3 px-3">نام سیستم / دستگاه</th>
              <th className="py-3 px-3">کاربر و نقش</th>
              <th className="py-3 px-3 whitespace-nowrap">IP / صفحه فعلی</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">وضعیت و تأخیر</th>
              <th className="py-3 px-3 text-center whitespace-nowrap">صف آفلاین</th>
              <th className="py-3 px-3 whitespace-nowrap">آخرین ارتباط</th>
              <th className="py-3 px-3 text-left whitespace-nowrap">فرمان‌های کنترلی</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {stations.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-400">
                  در حال ثبت سیگنال سیستم‌های شبکه...
                </td>
              </tr>
            ) : (
              stations.map((st) => {
                const stMeta = STATUS_META[st.status] || STATUS_META.active;
                const isSelf = st.clientId === myClientId;
                return (
                  <tr key={st.clientId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        {st.deviceMode === 'mobile' ? (
                          <Smartphone className="w-4 h-4 text-teal-700 shrink-0" />
                        ) : (
                          <Monitor className="w-4 h-4 text-slate-600 shrink-0" />
                        )}
                        <span>{st.stationName}</span>
                        {isSelf && <span className="text-[10px] font-medium text-teal-700">(این سیستم)</span>}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[200px]">
                        {st.branchName || 'شعبه مرکزی'} · قطع/وصل: {formatNumber(st.reconnectCount)}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900">{st.userFullName}</div>
                      <div className="text-[11px] text-slate-500">{st.roleLabel}</div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap tabular-nums">
                      <div className="font-mono text-slate-700" dir="ltr">{st.ipAddress}</div>
                      <div className="text-[11px] text-slate-400">{st.activeTab || '—'}</div>
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <div className={`inline-flex items-center gap-1 font-semibold ${stMeta.text}`}>
                        {st.online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                        <span>{stMeta.label}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                        {st.online && st.networkLatencyMs !== null
                          ? `${formatNumber(st.networkLatencyMs)} ms`
                          : st.disconnectedAt
                            ? 'قطع شده'
                            : '—'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center tabular-nums">
                      <div className={`font-bold ${st.pendingOfflineOps > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                        {formatNumber(st.pendingOfflineOps)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        SQL: {formatNumber(st.sqlPendingCount)} · فروش: {formatNumber(st.offlineInvoicesCount)}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-[11px] text-slate-600 tabular-nums">
                      {formatTimeShort(st.lastHeartbeatAt)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => void runCommand(st.clientId, 'force_sync')}
                          className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded"
                          title="درخواست ارسال فوری صف آفلاین"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMsgTarget({ clientId: st.clientId, name: st.stationName });
                            setMsgText('');
                            setReasonText('');
                          }}
                          className="p-1.5 text-slate-500 hover:text-sky-700 hover:bg-sky-50 rounded"
                          title="ارسال پیام فوری به این سیستم"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                        {st.status === 'readonly' ? (
                          <button
                            type="button"
                            onClick={() => void runCommand(st.clientId, 'allow_write')}
                            className="p-1.5 text-amber-700 hover:bg-amber-50 rounded"
                            title="فعال‌سازی مجدد ثبت عملیات"
                          >
                            <PencilLine className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void runCommand(st.clientId, 'force_readonly')}
                            className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded"
                            title="محدود کردن به حالت فقط‌خواندنی"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {st.status === 'locked' || st.status === 'blocked' ? (
                          <button
                            type="button"
                            onClick={() => void runCommand(st.clientId, 'unlock')}
                            className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded"
                            title="باز کردن قفل / رفع مسدودی"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void runCommand(st.clientId, 'lock')}
                              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded"
                              title="قفل کردن صفحه این کلاینت"
                            >
                              <Lock className="w-3.5 h-3.5" />
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => void runCommand(st.clientId, 'block')}
                                className="p-1.5 text-slate-500 hover:text-rose-800 hover:bg-rose-50 rounded"
                                title="مسدودسازی دستگاه در شبکه"
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                        {!isSelf && st.online && (
                          <button
                            type="button"
                            onClick={() => void runCommand(st.clientId, 'force_logout')}
                            className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded"
                            title="خروج اجباری کاربر"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!st.online && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveOffline(st.clientId)}
                            className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded"
                            title="حذف رکورد آفلاین"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Audit Trail: Disconnect / Reconnect / Queue Flush / Admin Commands */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">
            تاریخچه و ردگیری قطع و وصل شبکه، صف آفلاین و فرمان‌های کنترلی
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value as typeof eventFilter)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="all">همه رویدادها</option>
              <option value="disconnected">قطع و وصل شبکه</option>
              <option value="offline_queue">صف آفلاین و ارسال مجدد</option>
              <option value="admin_command">فرمان‌های مدیر</option>
              <option value="wp">فروشگاه وردپرس</option>
            </select>
            <select
              value={stationFilter}
              onChange={(e) => setStationFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="all">همه سیستم‌ها</option>
              {stations.map((s) => (
                <option key={s.clientId} value={s.clientId}>{s.stationName}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleExportEventsCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>خروجی CSV</span>
            </button>
          </div>
        </div>

        <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
          {filteredEvents.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              رویدادی با فیلتر انتخابی ثبت نشده است.
            </div>
          ) : (
            filteredEvents.map((ev) => (
              <div key={ev.id} className="px-4 py-3 flex items-start justify-between gap-3 text-xs hover:bg-slate-50/70">
                <div className="flex items-start gap-2.5 min-w-0">
                  {ev.severity === 'critical' ? (
                    <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                  ) : ev.severity === 'warning' ? (
                    <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  ) : ev.severity === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <Wifi className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{ev.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {EVENT_KIND_LABELS[ev.kind]} · سیستم: {ev.stationName} · کاربر: {ev.userFullName}
                      {ev.operator ? ` · توسط: ${ev.operator}` : ''}
                      {ev.ipAddress ? ` · ${ev.ipAddress}` : ''}
                    </div>
                    {ev.detail && <div className="text-[11px] text-slate-600 mt-0.5">{ev.detail}</div>}
                  </div>
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                  {formatTimeShort(ev.timestamp)}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Send Instant Message Modal */}
      <Modal
        open={Boolean(msgTarget)}
        onClose={() => setMsgTarget(null)}
        title={`ارسال پیام فوری به ${msgTarget?.name ?? ''}`}
        size="md"
      >
        <div className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">متن پیام</label>
            <textarea
              rows={3}
              value={msgText}
              onChange={(e) => setMsgText(e.target.value)}
              placeholder="مثال: لطفاً تا پایان انبارگردانی فاکتور جدید ثبت نکنید..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setMsgTarget(null)}
              className="px-3.5 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
            >
              انصراف
            </button>
            <button
              type="button"
              disabled={!msgText.trim()}
              onClick={() => {
                if (!msgTarget || !msgText.trim()) return;
                void runCommand(msgTarget.clientId, 'message', { message: msgText.trim(), reason: reasonText.trim() || undefined });
                setMsgTarget(null);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
            >
              <Send className="w-3.5 h-3.5" />
              <span>ارسال پیام</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
