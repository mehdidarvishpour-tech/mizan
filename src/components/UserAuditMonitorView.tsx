import React, { useMemo, useState } from 'react';
import { ArrowLeft, Eye, Search, ShieldCheck } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { UserActivityLogEntry } from '../types/store';
import { formatJalaliDate, formatTimeFa, toPersianDigits } from '../utils/format';

const ACTION_LABELS: Record<UserActivityLogEntry['action'], { label: string; cls: string }> = {
  create: { label: 'ایجاد', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  update: { label: 'ویرایش', cls: 'text-amber-700 bg-amber-50 border-amber-200' },
  delete: { label: 'حذف / ابطال', cls: 'text-rose-700 bg-rose-50 border-rose-200' },
  return: { label: 'برگشت', cls: 'text-purple-700 bg-purple-50 border-purple-200' },
  transfer: { label: 'انتقال', cls: 'text-indigo-700 bg-indigo-50 border-indigo-200' },
  settings: { label: 'تنظیمات', cls: 'text-slate-700 bg-slate-100 border-slate-300' },
  security: { label: 'امنیت / دسترسی', cls: 'text-cyan-800 bg-cyan-50 border-cyan-200' },
};

const MODULE_LABELS: Record<UserActivityLogEntry['module'], string> = {
  sales: 'فاکتور فروش',
  purchases: 'فاکتور خرید',
  returns: 'برگشت از فروش/خرید',
  inventory: 'کالا و انبار',
  treasury: 'خزانه‌داری',
  checks: 'چک‌ها',
  journal: 'اسناد حسابداری',
  contacts: 'اشخاص',
  users: 'کاربران و دسترسی‌ها',
  settings: 'تنظیمات نرم‌افزار',
  secondary_db: 'بانک دوم',
};

export const UserAuditMonitorView: React.FC = () => {
  const { state } = useStore();
  const [search, setSearch] = useState('');
  const [userFilter, setUserFilter] = useState('all');
  const [actionFilter, setActionFilter] = useState('all');
  const [moduleFilter, setModuleFilter] = useState('all');

  const combinedLogs = useMemo<UserActivityLogEntry[]>(() => {
    const primary = state.userActivityLogs ?? [];
    const seen = new Set(primary.map((l) => `${l.entityRef ?? ''}-${l.timestamp.slice(0, 19)}`));
    const merged: UserActivityLogEntry[] = [...primary];
    for (const ial of state.invoiceAuditLogs ?? []) {
      const key = `${ial.invoiceNumber}-${ial.changedAt.slice(0, 19)}`;
      if (seen.has(key)) continue;
      merged.push({
        id: `legacy-${ial.id}`,
        timestamp: ial.changedAt,
        userId: ial.changedBy,
        userName: ial.changedBy,
        action: ial.action === 'created' ? 'create' : ial.action === 'deleted' ? 'delete' : 'update',
        module: ial.invoiceType === 'sale' ? 'sales' : 'purchases',
        entityId: ial.invoiceId,
        entityRef: ial.invoiceNumber,
        summary: ial.summary,
        diffs: ial.diffs,
      });
    }
    return merged.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  }, [state.userActivityLogs, state.invoiceAuditLogs]);

  const userOptions = useMemo(() => {
    const names = new Set<string>();
    combinedLogs.forEach((l) => {
      if (l.userName) names.add(l.userName);
    });
    return Array.from(names);
  }, [combinedLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return combinedLogs.filter((l) => {
      if (userFilter !== 'all' && l.userName !== userFilter) return false;
      if (actionFilter !== 'all' && l.action !== actionFilter) return false;
      if (moduleFilter !== 'all' && l.module !== moduleFilter) return false;
      if (q) {
        const hay = `${l.summary} ${l.userName} ${l.entityRef ?? ''} ${l.diffs
          .map((d) => `${d.label} ${d.before} ${d.after}`)
          .join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [combinedLogs, userFilter, actionFilter, moduleFilter, search]);

  const kpis = useMemo(() => {
    let creates = 0;
    let updates = 0;
    let deletes = 0;
    let returns = 0;
    for (const l of combinedLogs) {
      if (l.action === 'create') creates += 1;
      else if (l.action === 'update') updates += 1;
      else if (l.action === 'delete') deletes += 1;
      else if (l.action === 'return') returns += 1;
    }
    return { total: combinedLogs.length, creates, updates, deletes, returns };
  }, [combinedLogs]);

  return (
    <div className="space-y-6">
      {/* Header KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-2xl grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200">
        <div className="p-4">
          <div className="text-[11px] text-slate-500">کل رویدادهای ثبت‌شده</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(kpis.total)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] text-slate-500">ثبت و ایجاد</div>
          <div className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">
            {toPersianDigits(kpis.creates)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] text-slate-500">ویرایش و تغییر</div>
          <div className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">
            {toPersianDigits(kpis.updates)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] text-slate-500">برگشت از فروش/خرید</div>
          <div className="mt-1 text-2xl font-bold text-purple-700 tabular-nums">
            {toPersianDigits(kpis.returns)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] text-slate-500">حذف و ابطال</div>
          <div className="mt-1 text-2xl font-bold text-rose-700 tabular-nums">
            {toPersianDigits(kpis.deletes)}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <ShieldCheck className="w-4 h-4 text-teal-700" />
          <span>مانیتورینگ عملیات کاربران و تاریخچه تغییرات (قبل و بعد)</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجو کاربر، شماره سند، مقدار قبل یا بعد..."
              className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            />
          </div>
          <select
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="all">همه کاربران</option>
            {userOptions.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="all">همه بخش‌ها</option>
            {(Object.keys(MODULE_LABELS) as Array<UserActivityLogEntry['module']>).map((m) => (
              <option key={m} value={m}>
                {MODULE_LABELS[m]}
              </option>
            ))}
          </select>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="all">همه نوع عملیات‌ها</option>
            {(Object.keys(ACTION_LABELS) as Array<UserActivityLogEntry['action']>).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABELS[a].label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Activity timeline with Before / After diffs */}
      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center text-xs text-slate-500">
            <Eye className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <span>رویدادی با فیلترهای فعلی یافت نشد.</span>
          </div>
        ) : (
          filtered.slice(0, 120).map((entry) => {
            const actMeta = ACTION_LABELS[entry.action] ?? ACTION_LABELS.update;
            return (
              <div
                key={entry.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className={`px-2 py-0.5 text-[10px] font-bold rounded border ${actMeta.cls}`}>
                      {actMeta.label}
                    </span>
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded border border-slate-200 bg-white text-slate-700">
                      {MODULE_LABELS[entry.module] ?? entry.module}
                    </span>
                    <span className="font-bold text-slate-900">{entry.summary}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 tabular-nums shrink-0">
                    <span className="font-semibold text-slate-700">{entry.userName}</span>
                    <span>·</span>
                    <span>{formatJalaliDate(entry.timestamp.slice(0, 10))}</span>
                    <span>·</span>
                    <span>{formatTimeFa(entry.timestamp)}</span>
                  </div>
                </div>

                {entry.diffs.length > 0 && (
                  <div className="divide-y divide-slate-100">
                    {entry.diffs.map((d, idx) => (
                      <div
                        key={`${entry.id}-${d.field}-${idx}`}
                        className="px-4 py-2 grid grid-cols-1 md:grid-cols-12 gap-2 text-xs items-center"
                      >
                        <div className="md:col-span-3 font-semibold text-slate-700">{d.label}</div>
                        <div className="md:col-span-9 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 tabular-nums">
                          <div className="flex-1 bg-rose-50/70 border border-rose-100 rounded px-2.5 py-1 text-rose-900 break-words">
                            <span className="text-[10px] font-bold text-rose-700 ml-1">قبل:</span>
                            {d.before}
                          </div>
                          <ArrowLeft className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
                          <div className="flex-1 bg-emerald-50/70 border border-emerald-100 rounded px-2.5 py-1 text-emerald-900 break-words">
                            <span className="text-[10px] font-bold text-emerald-700 ml-1">بعد:</span>
                            {d.after}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
