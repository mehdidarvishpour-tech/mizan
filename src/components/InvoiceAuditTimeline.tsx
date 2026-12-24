import React from 'react';
import { ArrowLeft, History, PlusCircle, PencilLine, Trash2 } from 'lucide-react';
import type { InvoiceChangeLogEntry } from '../types/store';
import { formatJalaliDate, formatNumber, toPersianDigits } from '../utils/format';

interface InvoiceAuditTimelineProps {
  entries: InvoiceChangeLogEntry[];
  emptyText?: string;
}

function formatTimeFa(iso: string): string {
  try {
    const d = new Date(iso);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return toPersianDigits(`${hh}:${mm}`);
  } catch {
    return '—';
  }
}

export const InvoiceAuditTimeline: React.FC<InvoiceAuditTimelineProps> = ({
  entries,
  emptyText = 'هنوز تاریخچه تغییری برای این فاکتور ثبت نشده است.',
}) => {
  if (!entries || entries.length === 0) {
    return (
      <div className="border border-dashed border-slate-200 rounded-lg p-6 text-center text-xs text-slate-500">
        {emptyText}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {entries.map((entry) => {
        const isCreate = entry.action === 'created';
        const isDelete = entry.action === 'deleted';
        const ActionIcon = isCreate ? PlusCircle : isDelete ? Trash2 : PencilLine;
        const actionLabel = isCreate ? 'صدور اولیه' : isDelete ? 'ابطال / حذف' : 'ویرایش';
        const actionColor = isCreate
          ? 'text-emerald-700'
          : isDelete
            ? 'text-rose-700'
            : 'text-amber-700';

        return (
          <div
            key={entry.id}
            className="bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <ActionIcon className={`w-4 h-4 shrink-0 ${actionColor}`} />
                <span className={`font-bold ${actionColor}`}>{actionLabel}</span>
                <span className="text-slate-300">·</span>
                <span className="font-semibold text-slate-900 truncate">{entry.summary}</span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-500 tabular-nums shrink-0">
                <span>{entry.changedBy}</span>
                <span aria-hidden="true">·</span>
                <span>{formatJalaliDate(entry.changedAt.slice(0, 10))}</span>
                <span aria-hidden="true">·</span>
                <span>ساعت {formatTimeFa(entry.changedAt)}</span>
              </div>
            </div>

            {entry.diffs.length > 0 && (
              <div className="divide-y divide-slate-100">
                {entry.diffs.map((d, idx) => (
                  <div
                    key={`${entry.id}-${d.field}-${idx}`}
                    className="px-3.5 py-2 grid grid-cols-1 md:grid-cols-12 gap-2 text-xs items-start"
                  >
                    <div className="md:col-span-3 font-semibold text-slate-700">{d.label}</div>
                    <div className="md:col-span-9 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 tabular-nums">
                      <div className="flex-1 bg-rose-50/70 border border-rose-100 rounded px-2 py-1 text-rose-900 break-words">
                        <span className="text-[10px] font-bold text-rose-700 ml-1">قبل:</span>
                        {d.before}
                      </div>
                      <ArrowLeft className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
                      <div className="flex-1 bg-emerald-50/70 border border-emerald-100 rounded px-2 py-1 text-emerald-900 break-words">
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
      })}
      <div className="text-[11px] text-slate-400 flex items-center gap-1.5 tabular-nums">
        <History className="w-3.5 h-3.5" />
        <span>مجموع {formatNumber(entries.length)} رویداد ثبت‌شده با مقادیر قبل و بعد</span>
      </div>
    </div>
  );
};
