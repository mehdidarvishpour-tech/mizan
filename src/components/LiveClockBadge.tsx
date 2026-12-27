import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { formatJalaliDate, formatTimeFa, todayISODate } from '../utils/format';

export interface LiveClockBadgeProps {
  /** Visual style preset for header bar, inline cards, or footer strip */
  variant?: 'header' | 'inline' | 'footer';
  /** Show Jalali date next to the live clock */
  showDate?: boolean;
  /** Include ticking seconds (HH:MM:SS) */
  showSeconds?: boolean;
  /** Optional prefix label, e.g. "ساعت ثبت" */
  label?: string;
  className?: string;
}

/**
 * Real-time ticking Persian clock badge (RTL-safe digits).
 * Updates every second while mounted.
 */
export const LiveClockBadge: React.FC<LiveClockBadgeProps> = ({
  variant = 'inline',
  showDate = false,
  showSeconds = true,
  label,
  className = '',
}) => {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const timeText = formatTimeFa(now, showSeconds);
  const dateText = showDate ? formatJalaliDate(todayISODate()) : '';

  if (variant === 'header') {
    return (
      <div
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50/90 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 ${className}`}
        title={`ساعت لحظه‌ای سیستم${dateText ? ` — ${dateText}` : ''}`}
        aria-label="ساعت لحظه‌ای"
      >
        <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
        {showDate && (
          <>
            <span className="hidden xl:inline text-slate-500 font-medium tabular-nums">
              {dateText}
            </span>
            <span className="hidden xl:inline text-slate-300">|</span>
          </>
        )}
        <span dir="ltr" className="tabular-nums font-bold text-slate-800 tracking-wide">
          {timeText}
        </span>
      </div>
    );
  }

  if (variant === 'footer') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 text-slate-600 tabular-nums whitespace-nowrap ${className}`}
        title="تاریخ و ساعت لحظه‌ای"
      >
        <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
        {showDate && <span className="hidden sm:inline">{dateText}</span>}
        {showDate && <span className="hidden sm:inline text-slate-300">·</span>}
        <span dir="ltr" className="font-semibold text-slate-700 tracking-wide">
          {timeText}
        </span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-teal-200/80 bg-teal-50/70 text-teal-900 text-[11px] font-semibold whitespace-nowrap shrink-0 ${className}`}
      title="ساعت لحظه‌ای"
    >
      <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
      {label && <span className="text-teal-800 font-medium">{label}:</span>}
      {showDate && (
        <>
          <span className="text-teal-700/90 tabular-nums">{dateText}</span>
          <span className="text-teal-300">·</span>
        </>
      )}
      <span dir="ltr" className="tabular-nums font-bold tracking-wide">
        {timeText}
      </span>
    </span>
  );
};
