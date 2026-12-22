import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { todayISODate, toPersianDigits } from '../utils/format';
import {
  formatJalaliSlash,
  getJalaliWeekdayIndex,
  isoToJalali,
  JALALI_MONTH_NAMES,
  JALALI_WEEKDAYS_SHORT,
  jalaliMonthLength,
  jalaliToISO,
  parseJalaliInputToISO,
} from '../utils/jalali';

interface JalaliDatePickerProps {
  value: string; // ISO YYYY-MM-DD or ''
  onChange: (isoDate: string) => void;
  placeholder?: string;
  allowClear?: boolean;
  className?: string;
  compact?: boolean;
  disabled?: boolean;
  align?: 'right' | 'left';
}

export const JalaliDatePicker: React.FC<JalaliDatePickerProps> = ({
  value,
  onChange,
  placeholder = 'انتخاب تاریخ شمسی',
  allowClear = false,
  className = '',
  compact = false,
  disabled = false,
  align = 'right',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const todayISO = todayISODate();
  const todayJ = useMemo(() => isoToJalali(todayISO) ?? { jy: 1405, jm: 1, jd: 1 }, [todayISO]);
  const selectedJ = useMemo(() => isoToJalali(value), [value]);

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState<number>(selectedJ?.jy ?? todayJ.jy);
  const [viewMonth, setViewMonth] = useState<number>(selectedJ?.jm ?? todayJ.jm);
  const [textDraft, setTextDraft] = useState<string>(value ? formatJalaliSlash(value, false) : '');
  const [isEditingText, setIsEditingText] = useState(false);

  useEffect(() => {
    if (!isEditingText) {
      setTextDraft(value ? formatJalaliSlash(value, true) : '');
    }
  }, [value, isEditingText]);

  useEffect(() => {
    if (open) {
      const target = isoToJalali(value) ?? todayJ;
      setViewYear(target.jy);
      setViewMonth(target.jm);
    }
  }, [open, value, todayJ]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const calendarCells = useMemo(() => {
    const startWeekday = getJalaliWeekdayIndex(viewYear, viewMonth, 1);
    const totalDays = jalaliMonthLength(viewYear, viewMonth);
    const cells: Array<number | null> = [];
    for (let i = 0; i < startWeekday; i += 1) cells.push(null);
    for (let d = 1; d <= totalDays; d += 1) cells.push(d);
    return cells;
  }, [viewYear, viewMonth]);

  const goPrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const commitText = () => {
    setIsEditingText(false);
    const trimmed = textDraft.trim();
    if (!trimmed) {
      if (allowClear) onChange('');
      else setTextDraft(value ? formatJalaliSlash(value, true) : '');
      return;
    }
    const parsed = parseJalaliInputToISO(trimmed);
    if (parsed) {
      onChange(parsed);
      setTextDraft(formatJalaliSlash(parsed, true));
    } else {
      setTextDraft(value ? formatJalaliSlash(value, true) : '');
    }
  };

  const yearOptions = useMemo(() => {
    const list: number[] = [];
    const base = todayJ.jy;
    for (let y = base - 10; y <= base + 10; y += 1) list.push(y);
    if (!list.includes(viewYear)) list.push(viewYear);
    return list.sort((a, b) => a - b);
  }, [todayJ.jy, viewYear]);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          className={`absolute right-2.5 text-slate-400 hover:text-teal-700 transition-colors disabled:opacity-50`}
          aria-label="باز کردن تقویم شمسی"
          title="تقویم شمسی"
        >
          <Calendar className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        </button>
        <input
          type="text"
          dir="ltr"
          disabled={disabled}
          value={isEditingText ? textDraft : value ? formatJalaliSlash(value, true) : ''}
          placeholder={placeholder}
          onFocus={() => {
            setIsEditingText(true);
            setTextDraft(value ? formatJalaliSlash(value, false) : '');
            setOpen(true);
          }}
          onChange={(e) => {
            const v = e.target.value;
            setTextDraft(v);
            const parsed = parseJalaliInputToISO(v);
            if (parsed) {
              onChange(parsed);
              const j = isoToJalali(parsed);
              if (j) {
                setViewYear(j.jy);
                setViewMonth(j.jm);
              }
            }
          }}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitText();
              setOpen(false);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          className={`w-full text-right tabular-nums border rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-100 disabled:text-slate-400 ${
            compact
              ? 'pr-8 pl-7 py-1.5 text-xs bg-slate-50 border-slate-200 focus:bg-white text-slate-700'
              : 'pr-9 pl-8 py-2 text-sm bg-white border-slate-300 text-slate-900'
          }`}
        />
        {allowClear && value && !disabled && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setTextDraft('');
            }}
            className="absolute left-2 text-slate-400 hover:text-slate-700 p-0.5 rounded"
            aria-label="پاک کردن تاریخ"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          dir="rtl"
          className={`absolute z-50 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-xl p-3 select-none ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          {/* Month / Year Header */}
          <div className="flex items-center justify-between gap-1.5 mb-3">
            <button
              type="button"
              onClick={goPrevMonth}
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 transition-colors"
              aria-label="ماه قبل"
              title="ماه قبل"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5">
              <select
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="px-2 py-1 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
                aria-label="ماه شمسی"
              >
                {JALALI_MONTH_NAMES.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="px-2 py-1 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-md tabular-nums focus:outline-none focus:border-teal-700"
                aria-label="سال شمسی"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {toPersianDigits(y)}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={goNextMonth}
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 transition-colors"
              aria-label="ماه بعد"
              title="ماه بعد"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          {/* Weekday Headers (Saturday -> Friday) */}
          <div className="grid grid-cols-7 gap-1 mb-1">
            {JALALI_WEEKDAYS_SHORT.map((wd, idx) => (
              <div
                key={wd}
                className={`text-center text-[11px] font-semibold py-1 ${
                  idx === 6 ? 'text-red-600' : 'text-slate-500'
                }`}
              >
                {wd}
              </div>
            ))}
          </div>

          {/* Day Grid */}
          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((day, idx) => {
              if (day === null) {
                return <div key={`empty-${idx}`} className="h-8" />;
              }
              const isSelected =
                selectedJ !== null &&
                selectedJ.jy === viewYear &&
                selectedJ.jm === viewMonth &&
                selectedJ.jd === day;
              const isToday =
                todayJ.jy === viewYear && todayJ.jm === viewMonth && todayJ.jd === day;
              const isFriday = idx % 7 === 6;

              return (
                <button
                  key={day}
                  type="button"
                  onMouseDown={(e) => {
                    // Prevent input blur from reverting draft before selection
                    e.preventDefault();
                  }}
                  onClick={() => {
                    const iso = jalaliToISO(viewYear, viewMonth, day);
                    onChange(iso);
                    setTextDraft(formatJalaliSlash(iso, true));
                    setIsEditingText(false);
                    setOpen(false);
                  }}
                  className={`h-8 rounded-lg text-xs tabular-nums transition-colors ${
                    isSelected
                      ? 'bg-teal-700 text-white font-bold'
                      : isToday
                        ? 'bg-teal-50 text-teal-800 border border-teal-300 font-semibold hover:bg-teal-100'
                        : isFriday
                          ? 'text-red-600 hover:bg-red-50'
                          : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {toPersianDigits(day)}
                </button>
              );
            })}
          </div>

          {/* Footer shortcuts */}
          <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(todayISO);
                setTextDraft(formatJalaliSlash(todayISO, true));
                setIsEditingText(false);
                setOpen(false);
              }}
              className="text-xs font-semibold text-teal-700 hover:text-teal-900 px-2 py-1 rounded hover:bg-teal-50 transition-colors"
            >
              امروز ({formatJalaliSlash(todayISO, true)})
            </button>
            {allowClear && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange('');
                  setTextDraft('');
                  setIsEditingText(false);
                  setOpen(false);
                }}
                className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1 rounded hover:bg-slate-100 transition-colors"
              >
                حذف
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
