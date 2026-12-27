import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Clock,
  Eye,
  EyeOff,
  History,
  MessageSquare,
  PencilLine,
  Plus,
  Search,
  Settings,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type {
  ReminderDashboardSettings,
  ReminderItem,
  ReminderKind,
} from '../types/store';
import { formatJalaliDate, formatNumber, toPersianDigits } from '../utils/format';
import {
  getReminderDateTimeMs,
  getReminderTimingInfo,
  REMINDER_PRIORITY_BADGE_CLASS,
  REMINDER_PRIORITY_LABELS,
  REMINDER_STATUS_BADGE_CLASS,
  REMINDER_STATUS_LABELS,
  resolveReminderDashboardSettings,
} from '../utils/reminders';
import { LiveClockBadge } from './LiveClockBadge';
import {
  ReminderEditorModal,
  ReminderFollowUpModal,
  ReminderSmsModal,
} from './ReminderModals';

interface RemindersViewProps {
  operatorName?: string;
}

type FilterTab =
  | 'active'
  | 'overdue'
  | 'today'
  | 'in_progress'
  | 'notes'
  | 'done'
  | 'all';

export const RemindersView: React.FC<RemindersViewProps> = ({ operatorName }) => {
  const { state, updateReminder, deleteReminder, updateSettings } = useStore();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [filterTab, setFilterTab] = useState<FilterTab>('active');
  const [search, setSearch] = useState('');
  const [showSettingsPanel, setShowSettingsPanel] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editorKind, setEditorKind] = useState<ReminderKind>('reminder');
  const [editingItem, setEditingItem] = useState<ReminderItem | null>(null);
  const [followUpItem, setFollowUpItem] = useState<ReminderItem | null>(null);
  const [smsItem, setSmsItem] = useState<ReminderItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const reminders = state.reminders ?? [];
  const dashSettings = useMemo(
    () => resolveReminderDashboardSettings(state.settings.reminderDashboardSettings),
    [state.settings.reminderDashboardSettings]
  );

  const counts = useMemo(() => {
    let active = 0;
    let overdue = 0;
    let today = 0;
    let inProgress = 0;
    let notes = 0;
    let done = 0;
    for (const r of reminders) {
      if (r.status === 'done' || r.status === 'cancelled') {
        done += 1;
        continue;
      }
      active += 1;
      if (r.status === 'in_progress') inProgress += 1;
      if (r.kind === 'note') {
        notes += 1;
        continue;
      }
      const timing = getReminderTimingInfo(r, nowMs, dashSettings.autoHighlightMinutesBefore);
      if (timing.kind === 'overdue') overdue += 1;
      else if (timing.kind === 'soon' || timing.kind === 'today') today += 1;
    }
    return { active, overdue, today, inProgress, notes, done, all: reminders.length };
  }, [reminders, nowMs, dashSettings.autoHighlightMinutesBefore]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reminders
      .filter((r) => {
        if (filterTab === 'active' && (r.status === 'done' || r.status === 'cancelled')) return false;
        if (filterTab === 'done' && r.status !== 'done' && r.status !== 'cancelled') return false;
        if (filterTab === 'in_progress' && r.status !== 'in_progress') return false;
        if (filterTab === 'notes' && r.kind !== 'note') return false;
        if (filterTab === 'overdue') {
          if (r.kind !== 'reminder' || r.status === 'done' || r.status === 'cancelled') return false;
          return getReminderTimingInfo(r, nowMs, dashSettings.autoHighlightMinutesBefore).kind === 'overdue';
        }
        if (filterTab === 'today') {
          if (r.kind !== 'reminder' || r.status === 'done' || r.status === 'cancelled') return false;
          const k = getReminderTimingInfo(r, nowMs, dashSettings.autoHighlightMinutesBefore).kind;
          return k === 'soon' || k === 'today';
        }
        if (!q) return true;
        const hay = `${r.title} ${r.content} ${r.contactName || ''} ${r.recipientPhone || ''} ${r.linkedRef || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const aClosed = a.status === 'done' || a.status === 'cancelled';
        const bClosed = b.status === 'done' || b.status === 'cancelled';
        if (aClosed !== bClosed) return aClosed ? 1 : -1;
        if (a.kind === 'reminder' && b.kind === 'reminder') {
          return getReminderDateTimeMs(a) - getReminderDateTimeMs(b);
        }
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [reminders, filterTab, search, nowMs, dashSettings.autoHighlightMinutesBefore]);

  const updateDashSetting = <K extends keyof ReminderDashboardSettings>(
    key: K,
    val: ReminderDashboardSettings[K]
  ) => {
    updateSettings({
      reminderDashboardSettings: {
        ...dashSettings,
        [key]: val,
      },
    });
  };

  const openCreate = (kind: ReminderKind) => {
    setEditingItem(null);
    setEditorKind(kind);
    setEditorOpen(true);
  };

  const openEdit = (item: ReminderItem) => {
    setEditingItem(item);
    setEditorKind(item.kind);
    setEditorOpen(true);
  };

  return (
    <div className="space-y-5">
      {/* Header & Quick Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              یادآوری‌ها، یادداشت‌ها و پیگیری‌ها
            </h2>
            <LiveClockBadge variant="inline" showDate />
          </div>
          <p className="text-xs text-slate-500">
            ثبت یادآوری زمان‌دار و یادداشت، نمایش هوشمند در پیشخوان بر اساس تاریخ و ساعت، پیگیری مرحله‌ای و ارسال پیامک یادآوری.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowSettingsPanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
              showSettingsPanel
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>تنظیمات نمایش در پیشخوان</span>
          </button>
          <button
            type="button"
            onClick={() => openCreate('note')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors"
          >
            <StickyNote className="w-3.5 h-3.5" />
            <span>یادداشت جدید</span>
          </button>
          <button
            type="button"
            onClick={() => openCreate('reminder')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>یادآوری جدید</span>
          </button>
        </div>
      </div>

      {/* Dashboard Display Settings Panel */}
      {showSettingsPanel && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">تنظیمات نمایش در پیشخوان</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                مشخص کنید کدام یادآوری‌ها و یادداشت‌ها بر اساس تاریخ و ساعت در پیشخوان نمایش داده شوند.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="flex items-center gap-2.5 p-3 bg-white border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={dashSettings.enabled}
                onChange={(e) => updateDashSetting('enabled', e.target.checked)}
                className="w-4 h-4 accent-teal-700"
              />
              <span className="font-semibold text-slate-800">نمایش ویجت در پیشخوان</span>
            </label>

            <label className="flex items-center gap-2.5 p-3 bg-white border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={dashSettings.showNotes}
                onChange={(e) => updateDashSetting('showNotes', e.target.checked)}
                className="w-4 h-4 accent-teal-700"
              />
              <span className="font-semibold text-slate-800">نمایش یادداشت‌های پین‌شده</span>
            </label>

            <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-1">
              <label className="block font-semibold text-slate-700">محدوده زمانی پیشخوان</label>
              <select
                value={dashSettings.windowMode}
                onChange={(e) =>
                  updateDashSetting(
                    'windowMode',
                    e.target.value as ReminderDashboardSettings['windowMode']
                  )
                }
                className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-xs"
              >
                <option value="overdue_and_today">فقط عقب‌افتاده و امروز</option>
                <option value="upcoming_days">عقب‌افتاده + روزهای آینده</option>
                <option value="all_active">همه موارد فعال</option>
              </select>
            </div>

            {dashSettings.windowMode === 'upcoming_days' && (
              <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-1">
                <label className="block font-semibold text-slate-700">تعداد روز آینده</label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={dashSettings.upcomingDays}
                  onChange={(e) => updateDashSetting('upcomingDays', Math.max(1, Number(e.target.value) || 7))}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded text-xs tabular-nums"
                />
              </div>
            )}

            <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-1">
              <label className="block font-semibold text-slate-700">حداکثر تعداد در پیشخوان</label>
              <input
                type="number"
                min={1}
                max={30}
                value={dashSettings.maxItems}
                onChange={(e) => updateDashSetting('maxItems', Math.max(1, Number(e.target.value) || 8))}
                className="w-full px-2 py-1.5 border border-slate-300 rounded text-xs tabular-nums"
              />
            </div>

            <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-1">
              <label className="block font-semibold text-slate-700">هشدار «به‌زودی» (دقیقه قبل)</label>
              <input
                type="number"
                min={5}
                max={1440}
                value={dashSettings.autoHighlightMinutesBefore}
                onChange={(e) =>
                  updateDashSetting('autoHighlightMinutesBefore', Math.max(5, Number(e.target.value) || 60))
                }
                className="w-full px-2 py-1.5 border border-slate-300 rounded text-xs tabular-nums"
              />
            </div>
          </div>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            <span>سررسیدگذشته</span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(counts.overdue)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-amber-700 flex items-center gap-1.5">
            <Clock className="w-4 h-4" />
            <span>موعد امروز / به‌زودی</span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(counts.today)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-teal-800 flex items-center gap-1.5">
            <History className="w-4 h-4" />
            <span>در حال پیگیری</span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(counts.inProgress)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-indigo-800 flex items-center gap-1.5">
            <StickyNote className="w-4 h-4" />
            <span>یادداشت‌های فعال</span>
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(counts.notes)}
          </div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['active', 'فعال', counts.active],
                ['overdue', 'عقب‌افتاده', counts.overdue],
                ['today', 'امروز و نزدیک', counts.today],
                ['in_progress', 'در حال پیگیری', counts.inProgress],
                ['notes', 'یادداشت‌ها', counts.notes],
                ['done', 'انجام‌شده', counts.done],
                ['all', 'همه', counts.all],
              ] as [FilterTab, string, number][]
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterTab(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors tabular-nums ${
                  filterTab === key
                    ? 'bg-teal-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {label} ({toPersianDigits(count)})
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجو عنوان، شخص، شماره..."
              className="w-full pr-9 pl-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
        </div>
      </div>

      {/* List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <Bell className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-800">موردی در این فیلتر ثبت نشده است</div>
          <p className="text-xs text-slate-500">
            می‌توانید یادآوری زمان‌دار جدید یا یادداشت دلخواه بسازید تا بر اساس تاریخ و ساعت در پیشخوان نمایش داده شود.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => openCreate('reminder')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>ایجاد اولین یادآوری</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((item) => {
            const timing = getReminderTimingInfo(
              item,
              nowMs,
              dashSettings.autoHighlightMinutesBefore
            );
            const isClosed = item.status === 'done' || item.status === 'cancelled';
            return (
              <div
                key={item.id}
                className={`bg-white border rounded-xl p-4 space-y-3 transition-colors ${
                  timing.kind === 'overdue'
                    ? 'border-rose-300 bg-rose-50/20'
                    : timing.kind === 'soon'
                      ? 'border-amber-300 bg-amber-50/20'
                      : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.kind === 'note' ? (
                        <StickyNote className="w-4 h-4 text-indigo-700 shrink-0" />
                      ) : (
                        <Bell className={`w-4 h-4 shrink-0 ${timing.kind === 'overdue' ? 'text-rose-700' : 'text-teal-700'}`} />
                      )}
                      <h3 className={`text-sm font-bold truncate ${isClosed ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                        {item.title}
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className={`px-1.5 py-0.5 rounded border font-semibold ${timing.badgeClass}`}>
                        {timing.label}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded border font-semibold ${REMINDER_PRIORITY_BADGE_CLASS[item.priority]}`}>
                        {REMINDER_PRIORITY_LABELS[item.priority]}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded border font-semibold ${REMINDER_STATUS_BADGE_CLASS[item.status]}`}>
                        {REMINDER_STATUS_LABELS[item.status]}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
                          item.showOnDashboard
                            ? 'bg-teal-50/60 text-teal-800 border-teal-200'
                            : 'bg-slate-50 text-slate-500 border-slate-200'
                        }`}
                      >
                        {item.showOnDashboard ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        <span>{item.showOnDashboard ? 'پیشخوان' : 'مخفی'}</span>
                      </span>
                    </div>
                  </div>

                  <div className="text-left text-[11px] text-slate-600 tabular-nums shrink-0">
                    <div>{formatJalaliDate(item.date)}</div>
                    <div dir="ltr" className="font-bold text-slate-800 mt-0.5">
                      {toPersianDigits(item.time)}
                    </div>
                  </div>
                </div>

                {item.content && (
                  <p className="text-xs text-slate-600 leading-5 whitespace-pre-line">
                    {item.content}
                  </p>
                )}

                {(item.contactName || item.recipientPhone || item.linkedRef) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 pt-1">
                    {item.contactName && (
                      <span>
                        شخص: <strong className="text-slate-700">{item.contactName}</strong>
                      </span>
                    )}
                    {item.recipientPhone && (
                      <span dir="ltr" className="tabular-nums font-medium text-slate-700">
                        {item.recipientPhone}
                      </span>
                    )}
                    {item.linkedRef && (
                      <span>
                        مرجع: <strong className="text-slate-700 tabular-nums">{item.linkedRef}</strong>
                      </span>
                    )}
                  </div>
                )}

                {((item.followUps?.length ?? 0) > 0 || (item.smsLogs?.length ?? 0) > 0) && (
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 border-t border-slate-100 pt-2">
                    {(item.followUps?.length ?? 0) > 0 && (
                      <span>{toPersianDigits(item.followUps?.length ?? 0)} پیگیری ثبت‌شده</span>
                    )}
                    {(item.smsLogs?.length ?? 0) > 0 && (
                      <span>{toPersianDigits(item.smsLogs?.length ?? 0)} پیامک ثبت‌شده</span>
                    )}
                  </div>
                )}

                {/* Action strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isClosed && (
                      <button
                        type="button"
                        onClick={() => updateReminder(item.id, { status: 'done' })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
                      >
                        <Check className="w-3 h-3" />
                        <span>انجام شد</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFollowUpItem(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100"
                    >
                      <History className="w-3 h-3" />
                      <span>پیگیری</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSmsItem(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-sky-50 text-sky-800 border border-sky-200 hover:bg-sky-100"
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>پیامک</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                      title="ویرایش"
                    >
                      <PencilLine className="w-3.5 h-3.5" />
                    </button>
                    {confirmDeleteId === item.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            deleteReminder(item.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2 py-1 text-[10px] font-bold bg-rose-600 text-white rounded hover:bg-rose-700"
                        >
                          حذف قطعی
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-600 rounded hover:bg-slate-200"
                        >
                          لغو
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-md"
                        title="حذف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ReminderEditorModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editingItem}
        defaultKind={editorKind}
        operatorName={operatorName}
      />
      <ReminderFollowUpModal
        item={followUpItem}
        onClose={() => setFollowUpItem(null)}
        operatorName={operatorName}
        onOpenSms={(i) => setSmsItem(i)}
      />
      <ReminderSmsModal item={smsItem} onClose={() => setSmsItem(null)} />
    </div>
  );
};
