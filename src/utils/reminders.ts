import type {
  ReminderDashboardSettings,
  ReminderItem,
  ReminderPriority,
  ReminderStatus,
} from '../types/store';
import { formatJalaliDate, todayISODate, toPersianDigits } from './format';

export const DEFAULT_REMINDER_DASHBOARD_SETTINGS: ReminderDashboardSettings = {
  enabled: true,
  showNotes: true,
  windowMode: 'upcoming_days',
  upcomingDays: 7,
  maxItems: 8,
  autoHighlightMinutesBefore: 60,
};

export const DEFAULT_SMS_REMINDER_TEMPLATE =
  'یادآوری {store}: {title} — تاریخ {date} ساعت {time}';

export const REMINDER_PRIORITY_LABELS: Record<ReminderPriority, string> = {
  low: 'کم',
  normal: 'عادی',
  high: 'مهم',
  urgent: 'فوری',
};

export const REMINDER_PRIORITY_BADGE_CLASS: Record<ReminderPriority, string> = {
  low: 'bg-slate-100 text-slate-600 border-slate-200',
  normal: 'bg-sky-50 text-sky-800 border-sky-200',
  high: 'bg-amber-50 text-amber-800 border-amber-200',
  urgent: 'bg-rose-50 text-rose-800 border-rose-200',
};

export const REMINDER_STATUS_LABELS: Record<ReminderStatus, string> = {
  pending: 'در انتظار',
  in_progress: 'در حال پیگیری',
  done: 'انجام شد',
  cancelled: 'لغو شده',
};

export const REMINDER_STATUS_BADGE_CLASS: Record<ReminderStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  in_progress: 'bg-teal-50 text-teal-800 border-teal-200',
  done: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
};

export function resolveReminderDashboardSettings(
  raw?: Partial<ReminderDashboardSettings>
): ReminderDashboardSettings {
  return {
    enabled: raw?.enabled !== false,
    showNotes: raw?.showNotes !== false,
    windowMode:
      raw?.windowMode === 'overdue_and_today' ||
      raw?.windowMode === 'upcoming_days' ||
      raw?.windowMode === 'all_active'
        ? raw.windowMode
        : DEFAULT_REMINDER_DASHBOARD_SETTINGS.windowMode,
    upcomingDays:
      typeof raw?.upcomingDays === 'number' && Number.isFinite(raw.upcomingDays)
        ? Math.max(1, Math.min(90, Math.round(raw.upcomingDays)))
        : DEFAULT_REMINDER_DASHBOARD_SETTINGS.upcomingDays,
    maxItems:
      typeof raw?.maxItems === 'number' && Number.isFinite(raw.maxItems)
        ? Math.max(1, Math.min(30, Math.round(raw.maxItems)))
        : DEFAULT_REMINDER_DASHBOARD_SETTINGS.maxItems,
    autoHighlightMinutesBefore:
      typeof raw?.autoHighlightMinutesBefore === 'number' &&
      Number.isFinite(raw.autoHighlightMinutesBefore)
        ? Math.max(5, Math.min(1440, Math.round(raw.autoHighlightMinutesBefore)))
        : DEFAULT_REMINDER_DASHBOARD_SETTINGS.autoHighlightMinutesBefore,
  };
}

export function getReminderDateTimeMs(item: Pick<ReminderItem, 'date' | 'time'>): number {
  const safeDate = item.date || todayISODate();
  const [y, m, d] = safeDate.split('-').map(Number);
  const [hh, mm] = (item.time || '09:00').split(':').map(Number);
  if (
    !Number.isFinite(y) ||
    !Number.isFinite(m) ||
    !Number.isFinite(d)
  ) {
    return Number.NaN;
  }
  return new Date(y, m - 1, d, Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0).getTime();
}

export type ReminderTimingKind = 'overdue' | 'soon' | 'today' | 'upcoming' | 'note' | 'closed';

export interface ReminderTimingInfo {
  kind: ReminderTimingKind;
  label: string;
  badgeClass: string;
  minutesDiff: number;
}

export function getReminderTimingInfo(
  item: ReminderItem,
  nowMs: number,
  highlightMinutesBefore = 60
): ReminderTimingInfo {
  if (item.status === 'done' || item.status === 'cancelled') {
    return {
      kind: 'closed',
      label: REMINDER_STATUS_LABELS[item.status],
      badgeClass: REMINDER_STATUS_BADGE_CLASS[item.status],
      minutesDiff: 0,
    };
  }
  if (item.kind === 'note') {
    return {
      kind: 'note',
      label: 'یادداشت',
      badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
      minutesDiff: 0,
    };
  }

  const targetMs = getReminderDateTimeMs(item);
  if (Number.isNaN(targetMs)) {
    return {
      kind: 'upcoming',
      label: 'زمان نامشخص',
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      minutesDiff: 0,
    };
  }

  const minutesDiff = Math.round((targetMs - nowMs) / 60_000);
  const nowDate = new Date(nowMs);
  const todayStr = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(
    nowDate.getDate()
  ).padStart(2, '0')}`;

  if (minutesDiff < 0) {
    const absMin = Math.abs(minutesDiff);
    const label =
      absMin < 60
        ? `${toPersianDigits(absMin)} دقیقه گذشته`
        : absMin < 1440
          ? `${toPersianDigits(Math.floor(absMin / 60))} ساعت گذشته`
          : `${toPersianDigits(Math.floor(absMin / 1440))} روز گذشته`;
    return {
      kind: 'overdue',
      label,
      badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
      minutesDiff,
    };
  }

  if (minutesDiff <= highlightMinutesBefore) {
    const label =
      minutesDiff <= 1
        ? 'هم‌اکنون'
        : minutesDiff < 60
          ? `${toPersianDigits(minutesDiff)} دقیقه مانده`
          : `${toPersianDigits(Math.round(minutesDiff / 60))} ساعت مانده`;
    return {
      kind: 'soon',
      label,
      badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
      minutesDiff,
    };
  }

  if (item.date === todayStr) {
    return {
      kind: 'today',
      label: 'امروز',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      minutesDiff,
    };
  }

  const daysAhead = Math.ceil(minutesDiff / 1440);
  return {
    kind: 'upcoming',
    label: daysAhead <= 1 ? 'فردا' : `${toPersianDigits(daysAhead)} روز دیگر`,
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
    minutesDiff,
  };
}

export function buildReminderSmsText(
  item: ReminderItem,
  storeName: string,
  template?: string
): string {
  const tpl = template?.trim() || DEFAULT_SMS_REMINDER_TEMPLATE;
  return tpl
    .replaceAll('{store}', storeName || 'فروشگاه')
    .replaceAll('{title}', item.title || '')
    .replaceAll('{name}', item.contactName || 'همکار/مشتری گرامی')
    .replaceAll('{date}', formatJalaliDate(item.date))
    .replaceAll('{time}', toPersianDigits(item.time || '09:00'))
    .replaceAll('{content}', item.content || '')
    .trim();
}

export function getDashboardVisibleReminders(
  reminders: ReminderItem[],
  settingsRaw: Partial<ReminderDashboardSettings> | undefined,
  nowMs: number
): {
  settings: ReminderDashboardSettings;
  visible: ReminderItem[];
  overdueCount: number;
  todayOrSoonCount: number;
  notesCount: number;
} {
  const settings = resolveReminderDashboardSettings(settingsRaw);
  const active = reminders.filter((r) => r.status !== 'done' && r.status !== 'cancelled');
  let overdueCount = 0;
  let todayOrSoonCount = 0;
  let notesCount = 0;

  for (const r of active) {
    const info = getReminderTimingInfo(r, nowMs, settings.autoHighlightMinutesBefore);
    if (info.kind === 'overdue') overdueCount += 1;
    else if (info.kind === 'soon' || info.kind === 'today') todayOrSoonCount += 1;
    else if (info.kind === 'note') notesCount += 1;
  }

  if (!settings.enabled) {
    return { settings, visible: [], overdueCount, todayOrSoonCount, notesCount };
  }

  const endOfToday = new Date(nowMs);
  endOfToday.setHours(23, 59, 59, 999);
  const maxUpcomingMs = endOfToday.getTime() + settings.upcomingDays * 86_400_000;

  const filtered = active.filter((r) => {
    if (!r.showOnDashboard) return false;
    if (r.kind === 'note') return settings.showNotes;
    if (settings.windowMode === 'all_active') return true;
    const targetMs = getReminderDateTimeMs(r);
    if (Number.isNaN(targetMs)) return true;
    if (settings.windowMode === 'overdue_and_today') {
      return targetMs <= endOfToday.getTime();
    }
    return targetMs <= maxUpcomingMs;
  });

  const priorityWeight: Record<ReminderPriority, number> = {
    urgent: 0,
    high: 1,
    normal: 2,
    low: 3,
  };

  const sorted = [...filtered].sort((a, b) => {
    const ta = getReminderTimingInfo(a, nowMs, settings.autoHighlightMinutesBefore);
    const tb = getReminderTimingInfo(b, nowMs, settings.autoHighlightMinutesBefore);
    const rank = (k: ReminderTimingKind) =>
      k === 'overdue' ? 0 : k === 'soon' ? 1 : k === 'today' ? 2 : k === 'upcoming' ? 3 : 4;
    if (rank(ta.kind) !== rank(tb.kind)) return rank(ta.kind) - rank(tb.kind);
    if (a.kind === 'reminder' && b.kind === 'reminder') {
      const da = getReminderDateTimeMs(a);
      const db = getReminderDateTimeMs(b);
      if (da !== db) return da - db;
    }
    return priorityWeight[a.priority] - priorityWeight[b.priority];
  });

  return {
    settings,
    visible: sorted.slice(0, settings.maxItems),
    overdueCount,
    todayOrSoonCount,
    notesCount,
  };
}

export function normalizeIranPhone(raw: string): string {
  const digits = raw
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\d+]/g, '');
  if (digits.startsWith('+98')) return `0${digits.slice(3)}`;
  if (digits.startsWith('0098')) return `0${digits.slice(4)}`;
  if (digits.startsWith('98') && digits.length === 12) return `0${digits.slice(2)}`;
  if (digits.startsWith('9') && digits.length === 10) return `0${digits}`;
  return digits;
}

export function estimateSmsParts(text: string): { chars: number; parts: number; isUnicode: boolean } {
  const chars = text.length;
  // eslint-disable-next-line no-control-regex
  const isUnicode = /[^\x00-\x7F]/.test(text);
  if (chars === 0) return { chars: 0, parts: 1, isUnicode };
  if (isUnicode) {
    return {
      chars,
      parts: chars <= 70 ? 1 : Math.ceil(chars / 67),
      isUnicode,
    };
  }
  return {
    chars,
    parts: chars <= 160 ? 1 : Math.ceil(chars / 153),
    isUnicode,
  };
}

export function addMinutesToReminder(
  dateStr: string,
  timeStr: string,
  minutesToAdd: number
): { date: string; time: string } {
  const baseMs = getReminderDateTimeMs({ date: dateStr, time: timeStr });
  const effectiveBase = Number.isNaN(baseMs) ? Date.now() : Math.max(baseMs, Date.now());
  const next = new Date(effectiveBase + minutesToAdd * 60_000);
  const date = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(
    next.getDate()
  ).padStart(2, '0')}`;
  const time = `${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`;
  return { date, time };
}

export function currentTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}
