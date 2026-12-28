import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Download,
  Filter,
  Plus,
  Printer,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  FilterMatchMode,
  FilterOperator,
  ReportColumn,
  ReportFilterRule,
  ReportKpiConfig,
  ReportQuickFilter,
  ReportRow,
  ReportSortRule,
} from '../types/reports';
import {
  applyReportPipeline,
  computeKpiValue,
  exportReportToExcel,
  formatReportCellPlain,
  getOperatorsForColumnType,
  OPERATOR_LABELS,
} from '../utils/reportEngine';
import { useStore } from '../context/StoreContext';
import {
  ACCENT_STYLE_MAP,
  getActiveLayoutForModule,
  getLogoSizeClass,
} from '../utils/customLayouts';
import {
  daysAgoISO,
  formatJalaliDate,
  formatNumber,
  formatTimeFa,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { JalaliDatePicker } from './JalaliDatePicker';
import { LiveClockBadge } from './LiveClockBadge';

interface ReportDataTableProps {
  reportKey: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  dateColumnKey?: string;
  quickFilters?: ReportQuickFilter[];
  defaultSort?: { columnKey: string; direction: 'asc' | 'desc' }[];
  defaultFilterRules?: ReportFilterRule[];
  defaultFilterMatchMode?: FilterMatchMode;
  kpis?: ReportKpiConfig[];
  onOpenInvoice?: (invoiceId: string) => void;
  onOpenVoucher?: (voucherId: string) => void;
  onOpenCheck?: (checkId: string) => void;
  extraHeaderActions?: React.ReactNode;
}

const STATUS_TONE_CLASSES: Record<string, string> = {
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  red: 'bg-red-50 text-red-700 border-red-200',
  sky: 'bg-sky-50 text-sky-700 border-sky-200',
  teal: 'bg-teal-50 text-teal-800 border-teal-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
};

const KPI_TONE_CLASSES: Record<string, string> = {
  default: 'text-slate-900',
  teal: 'text-teal-700',
  emerald: 'text-emerald-700',
  amber: 'text-amber-700',
  red: 'text-red-700',
};

const makeRuleId = () => `r_${Math.random().toString(36).slice(2, 9)}`;

export const ReportDataTable: React.FC<ReportDataTableProps> = ({
  reportKey,
  title,
  description,
  columns,
  rows,
  dateColumnKey,
  quickFilters = [],
  defaultSort = [],
  defaultFilterRules = [],
  defaultFilterMatchMode = 'all',
  kpis = [],
  onOpenInvoice,
  onOpenVoucher,
  onOpenCheck,
  extraHeaderActions,
}) => {
  const { state } = useStore();
  const reportLayout = useMemo(
    () => getActiveLayoutForModule(state.settings, 'report'),
    [state.settings]
  );
  const reportAccent = ACCENT_STYLE_MAP[reportLayout.accentColor] ?? ACCENT_STYLE_MAP.teal;
  const showPrintLogo = Boolean(reportLayout.showLogo && state.settings.storeLogoUrl);
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [quickValues, setQuickValues] = useState<Record<string, string>>({});
  const [filterRules, setFilterRules] = useState<ReportFilterRule[]>(defaultFilterRules);
  const [filterMatchMode, setFilterMatchMode] = useState<FilterMatchMode>(defaultFilterMatchMode);
  const [sortRules, setSortRules] = useState<ReportSortRule[]>(() =>
    defaultSort.map((s) => ({ id: makeRuleId(), ...s }))
  );
  const [visibleKeys, setVisibleKeys] = useState<string[]>(() =>
    columns.filter((c) => c.defaultVisible !== false).map((c) => c.key)
  );
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState<number>(1);

  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [showSortPanel, setShowSortPanel] = useState(false);
  const [showColumnsPanel, setShowColumnsPanel] = useState(false);

  // Reset local filter/sort/column states when switching report
  useEffect(() => {
    setSearch('');
    setDateFrom('');
    setDateTo('');
    setQuickValues({});
    setFilterRules(defaultFilterRules);
    setFilterMatchMode(defaultFilterMatchMode);
    setSortRules(defaultSort.map((s) => ({ id: makeRuleId(), ...s })));
    setVisibleKeys(columns.filter((c) => c.defaultVisible !== false).map((c) => c.key));
    setPage(1);
    setShowFiltersPanel(false);
    setShowSortPanel(false);
    setShowColumnsPanel(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportKey]);

  const colMap = useMemo(() => {
    const m = new Map<string, ReportColumn>();
    for (const c of columns) m.set(c.key, c);
    return m;
  }, [columns]);

  const quickFilterColumnMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const qf of quickFilters) m[qf.key] = qf.columnKey;
    return m;
  }, [quickFilters]);

  const visibleColumns = useMemo(() => {
    const set = new Set(visibleKeys);
    const list = columns.filter((c) => set.has(c.key));
    return list.length > 0 ? list : columns.slice(0, 1);
  }, [columns, visibleKeys]);

  const processedRows = useMemo(
    () =>
      applyReportPipeline({
        rows,
        columns,
        search,
        dateColumnKey,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        quickFilterValues: quickValues,
        quickFilterColumnMap,
        filterRules,
        filterMatchMode,
        sortRules,
      }),
    [
      rows,
      columns,
      search,
      dateColumnKey,
      dateFrom,
      dateTo,
      quickValues,
      quickFilterColumnMap,
      filterRules,
      filterMatchMode,
      sortRules,
    ]
  );

  useEffect(() => {
    setPage(1);
  }, [search, dateFrom, dateTo, quickValues, filterRules, filterMatchMode, sortRules, pageSize]);

  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(processedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    if (pageSize === 0) return processedRows;
    const start = (safePage - 1) * pageSize;
    return processedRows.slice(start, start + pageSize);
  }, [processedRows, pageSize, safePage]);

  const totals = useMemo(() => {
    const map: Record<string, number> = {};
    for (const col of visibleColumns) {
      if (!col.summable) continue;
      map[col.key] = processedRows.reduce((acc, r) => acc + (Number(r[col.key]) || 0), 0);
    }
    return map;
  }, [processedRows, visibleColumns]);

  const hasAnySummable = visibleColumns.some((c) => c.summable);

  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    (dateFrom || dateTo ? 1 : 0) +
    Object.values(quickValues).filter((v) => v && v !== '__all__').length +
    filterRules.filter(
      (r) => r.operator === 'empty' || r.operator === 'not_empty' || r.value.trim() !== '' || (r.valueTo ?? '').trim() !== ''
    ).length;

  const handleResetAll = () => {
    setSearch('');
    setDateFrom('');
    setDateTo('');
    setQuickValues({});
    setFilterRules([]);
    setFilterMatchMode('all');
    setSortRules(defaultSort.map((s) => ({ id: makeRuleId(), ...s })));
  };

  const handleHeaderSort = (columnKey: string, shiftKey: boolean) => {
    setSortRules((prev) => {
      const existingIdx = prev.findIndex((s) => s.columnKey === columnKey);
      if (!shiftKey) {
        if (existingIdx === 0 && prev.length === 1) {
          if (prev[0].direction === 'asc') return [{ ...prev[0], direction: 'desc' }];
          return [];
        }
        return [{ id: makeRuleId(), columnKey, direction: 'asc' }];
      }
      if (existingIdx >= 0) {
        const current = prev[existingIdx];
        if (current.direction === 'asc') {
          return prev.map((item, i) => (i === existingIdx ? { ...item, direction: 'desc' } : item));
        }
        return prev.filter((_, i) => i !== existingIdx);
      }
      return [...prev, { id: makeRuleId(), columnKey, direction: 'asc' }];
    });
  };

  const handleAddFilterRule = () => {
    const firstCol = columns[0];
    if (!firstCol) return;
    const ops = getOperatorsForColumnType(firstCol.type);
    setFilterRules((prev) => [
      ...prev,
      { id: makeRuleId(), columnKey: firstCol.key, operator: ops[0], value: '' },
    ]);
    setShowFiltersPanel(true);
  };

  const handleUpdateFilterRule = (id: string, patch: Partial<ReportFilterRule>) => {
    setFilterRules((prev) =>
      prev.map((rule) => {
        if (rule.id !== id) return rule;
        const next = { ...rule, ...patch };
        if (patch.columnKey && patch.columnKey !== rule.columnKey) {
          const newCol = colMap.get(patch.columnKey);
          const allowedOps = newCol ? getOperatorsForColumnType(newCol.type) : ['contains'];
          if (!allowedOps.includes(next.operator)) {
            next.operator = allowedOps[0] as FilterOperator;
          }
          next.value = '';
          next.valueTo = '';
        }
        return next;
      })
    );
  };

  const handleAddSortRule = () => {
    const unusedCol = columns.find((c) => !sortRules.some((s) => s.columnKey === c.key)) ?? columns[0];
    if (!unusedCol) return;
    setSortRules((prev) => [...prev, { id: makeRuleId(), columnKey: unusedCol.key, direction: 'desc' }]);
    setShowSortPanel(true);
  };

  const toggleColumnVisibility = (key: string) => {
    setVisibleKeys((prev) => {
      if (prev.includes(key)) {
        if (prev.length <= 1) return prev;
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
  };

  const handleExportExcel = () => {
    exportReportToExcel({
      title,
      columns: visibleColumns,
      rows: processedRows,
      includeTotals: hasAnySummable,
      meta: {
        storeName: state.settings.storeName,
        headerTitle: reportLayout.headerTitle || title,
        subtitle: reportLayout.headerSubtitle || undefined,
        footer: reportLayout.footerText || undefined,
        timestamp: `${formatJalaliDate(todayISODate())} ${formatTimeFa(new Date(), true)}`,
      },
    });
  };

  const handlePrint = () => {
    window.print();
  };

  const formatKpi = (kpi: ReportKpiConfig, val: number) => {
    if (kpi.format === 'percent') return `${toPersianDigits(val.toFixed(1))}٪`;
    if (kpi.format === 'currency') return `${formatNumber(val)} تومان`;
    return formatNumber(val);
  };

  const applyDatePreset = (preset: 'today' | '7d' | '30d' | 'all') => {
    const today = todayISODate();
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
    } else if (preset === 'today') {
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === '7d') {
      setDateFrom(daysAgoISO(6));
      setDateTo(today);
    } else if (preset === '30d') {
      setDateFrom(daysAgoISO(29));
      setDateTo(today);
    }
  };

  const renderCell = (row: ReportRow, col: ReportColumn) => {
    const raw = row[col.key];
    const formatted = formatReportCellPlain(raw, col);

    if (col.linkKind && raw && raw !== '—') {
      if (col.linkKind === 'invoice' && row.__invoiceId && onOpenInvoice) {
        return (
          <button
            type="button"
            onClick={() => onOpenInvoice(row.__invoiceId!)}
            className="text-teal-700 hover:text-teal-900 hover:underline font-semibold tabular-nums"
          >
            {formatted}
          </button>
        );
      }
      if (col.linkKind === 'voucher' && row.__voucherId && onOpenVoucher) {
        return (
          <button
            type="button"
            onClick={() => onOpenVoucher(row.__voucherId!)}
            className="text-indigo-700 hover:text-indigo-900 hover:underline font-semibold tabular-nums"
          >
            {formatted}
          </button>
        );
      }
      if (col.linkKind === 'check' && row.__checkId && onOpenCheck) {
        return (
          <button
            type="button"
            onClick={() => onOpenCheck(row.__checkId!)}
            className="text-amber-700 hover:text-amber-900 hover:underline font-semibold tabular-nums"
          >
            {formatted}
          </button>
        );
      }
    }

    if (col.type === 'status' && typeof raw === 'string') {
      const tone = col.statusTones?.[raw] ?? 'slate';
      return (
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border whitespace-nowrap ${STATUS_TONE_CLASSES[tone]}`}
        >
          {raw}
        </span>
      );
    }

    if (col.type === 'currency' || col.type === 'number' || col.type === 'percent') {
      const num = Number(raw);
      const isNegative = Number.isFinite(num) && num < 0;
      return (
        <span
          className={`tabular-nums whitespace-nowrap ${
            isNegative ? 'text-red-600 font-semibold' : 'text-slate-800'
          }`}
        >
          {formatted}
        </span>
      );
    }

    if (col.type === 'date') {
      return <span className="tabular-nums whitespace-nowrap text-slate-600">{formatted}</span>;
    }

    return <span className="text-slate-800">{formatted}</span>;
  };

  return (
    <div className="space-y-4">
      {/* Custom Print Header (visible only when printing) */}
      <div
        className={`hidden print:flex items-center gap-4 pb-3 mb-2 border-b-2 ${reportAccent.border} ${
          reportLayout.logoPosition === 'center'
            ? 'flex-col text-center'
            : reportLayout.logoPosition === 'left'
              ? 'flex-row-reverse justify-between'
              : 'justify-between'
        }`}
      >
        <div
          className={`flex items-center gap-3 ${
            reportLayout.logoPosition === 'center' ? 'flex-col' : ''
          }`}
        >
          {showPrintLogo && (
            <img
              src={state.settings.storeLogoUrl}
              alt={state.settings.storeName}
              className={`${getLogoSizeClass(reportLayout.logoSize)} object-contain`}
            />
          )}
          <div>
            <div className={`text-base font-extrabold ${reportAccent.text}`}>
              {state.settings.storeName}
            </div>
            <div className="text-sm font-bold text-slate-900">
              {reportLayout.headerTitle || title}
            </div>
            {reportLayout.headerSubtitle && (
              <div className="text-xs text-slate-500 mt-0.5">{reportLayout.headerSubtitle}</div>
            )}
          </div>
        </div>
        {reportLayout.showDateTime !== false && (
          <div className="text-xs text-slate-600 tabular-nums shrink-0 text-left">
            <div>تاریخ: {formatJalaliDate(todayISODate())}</div>
            <div>ساعت: {formatTimeFa(new Date(), true)}</div>
          </div>
        )}
      </div>

      {/* Report Title & Actions Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 print:border-0 print:p-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">{title}</h2>
              <span className="text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md tabular-nums">
                {formatNumber(processedRows.length)} ردیف
                {processedRows.length !== rows.length && ` از ${formatNumber(rows.length)}`}
              </span>
              <LiveClockBadge variant="inline" showDate />
            </div>
            {description && <p className="text-xs text-slate-500 mt-1">{description}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
            {extraHeaderActions}
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-slate-500" />
              <span>چاپ گزارش</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={processedRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>خروجی اکسل</span>
            </button>
          </div>
        </div>

        {/* Live KPI Strip */}
        {kpis.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100">
            {kpis.map((kpi) => {
              const val = computeKpiValue(processedRows, kpi);
              return (
                <div
                  key={kpi.label}
                  className="bg-slate-50/80 border border-slate-200/80 rounded-lg px-3.5 py-2.5"
                >
                  <div className="text-[11px] font-medium text-slate-500">{kpi.label}</div>
                  <div
                    className={`text-sm sm:text-base font-extrabold mt-1 tabular-nums ${
                      KPI_TONE_CLASSES[kpi.tone ?? 'default']
                    }`}
                  >
                    {formatKpi(kpi, val)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Professional Search, Filter & Sort Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3 no-print">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Smart Search */}
          <div className="relative flex-1 min-w-[210px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجو در تمام ستون‌های گزارش (ارقام فارسی/انگلیسی)..."
              className="w-full pr-9 pl-8 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500 focus:bg-white transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                aria-label="پاک کردن جستجو"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Quick Filters */}
          {quickFilters.map((qf) => (
            <select
              key={qf.key}
              value={quickValues[qf.key] ?? '__all__'}
              onChange={(e) =>
                setQuickValues((prev) => ({ ...prev, [qf.key]: e.target.value }))
              }
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500"
              aria-label={qf.label}
            >
              <option value="__all__">{qf.label}: همه</option>
              {qf.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ))}

          {/* Conditional Filter Toggle */}
          <button
            type="button"
            onClick={() => {
              setShowFiltersPanel((v) => !v);
              setShowSortPanel(false);
              setShowColumnsPanel(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showFiltersPanel || filterRules.length > 0
                ? 'bg-teal-50 text-teal-800 border-teal-300'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>شرط‌ها و فیلتر</span>
            {filterRules.length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-bold bg-teal-700 text-white rounded-full tabular-nums leading-none">
                {formatNumber(filterRules.length)}
              </span>
            )}
          </button>

          {/* Multi-level Sort Toggle */}
          <button
            type="button"
            onClick={() => {
              setShowSortPanel((v) => !v);
              setShowFiltersPanel(false);
              setShowColumnsPanel(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showSortPanel || sortRules.length > 0
                ? 'bg-teal-50 text-teal-800 border-teal-300'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span>مرتب‌سازی</span>
            {sortRules.length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-bold bg-teal-700 text-white rounded-full tabular-nums leading-none">
                {formatNumber(sortRules.length)}
              </span>
            )}
          </button>

          {/* Columns Visibility Toggle */}
          <button
            type="button"
            onClick={() => {
              setShowColumnsPanel((v) => !v);
              setShowFiltersPanel(false);
              setShowSortPanel(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showColumnsPanel
                ? 'bg-teal-50 text-teal-800 border-teal-300'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Columns3 className="w-3.5 h-3.5" />
            <span>ستون‌ها</span>
          </button>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>پاک‌سازی همه</span>
            </button>
          )}
        </div>

        {/* Jalali Date Range Bar (when report has a date column) */}
        {dateColumnKey && (
          <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500 ml-1">بازه تاریخ شمسی:</span>
            <div className="w-36">
              <JalaliDatePicker
                value={dateFrom}
                onChange={setDateFrom}
                placeholder="از تاریخ"
                allowClear
                compact
              />
            </div>
            <span className="text-xs text-slate-400">تا</span>
            <div className="w-36">
              <JalaliDatePicker
                value={dateTo}
                onChange={setDateTo}
                placeholder="تا تاریخ"
                allowClear
                compact
              />
            </div>
            <div className="flex items-center gap-1 mr-auto sm:mr-2">
              <button
                type="button"
                onClick={() => applyDatePreset('today')}
                className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
              >
                امروز
              </button>
              <button
                type="button"
                onClick={() => applyDatePreset('7d')}
                className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
              >
                ۷ روز
              </button>
              <button
                type="button"
                onClick={() => applyDatePreset('30d')}
                className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
              >
                ۳۰ روز
              </button>
              {(dateFrom || dateTo) && (
                <button
                  type="button"
                  onClick={() => applyDatePreset('all')}
                  className="px-2 py-1 text-[11px] font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md transition-colors"
                >
                  همه تاریخ‌ها
                </button>
              )}
            </div>
          </div>
        )}

        {/* Collapsible Conditional Filter Builder */}
        {showFiltersPanel && (
          <div className="pt-3 border-t border-slate-200 space-y-2.5 bg-slate-50/60 -mx-3.5 px-3.5 pb-1 rounded-b-xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-teal-700" />
                <span className="text-xs font-bold text-slate-800">فیلترساز شرطی پیشرفته</span>
                <select
                  value={filterMatchMode}
                  onChange={(e) => setFilterMatchMode(e.target.value as FilterMatchMode)}
                  className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded-md font-medium text-slate-700"
                >
                  <option value="all">همه شروط برقرار باشند (AND)</option>
                  <option value="any">حداقل یک شرط برقرار باشد (OR)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={handleAddFilterRule}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن شرط جدید</span>
              </button>
            </div>

            {filterRules.length === 0 ? (
              <div className="text-xs text-slate-500 py-2">
                هنوز شرطی تعریف نشده است. روی «افزودن شرط جدید» کلیک کنید تا فیلتر دقیق (مثلاً مبلغ بزرگ‌تر از ۵۰۰,۰۰۰) بسازید.
              </div>
            ) : (
              <div className="space-y-2">
                {filterRules.map((rule) => {
                  const col = colMap.get(rule.columnKey) ?? columns[0];
                  const ops: FilterOperator[] = col ? getOperatorsForColumnType(col.type) : ['contains'];
                  const needsValue = rule.operator !== 'empty' && rule.operator !== 'not_empty';
                  const needsSecondValue = rule.operator === 'between';

                  return (
                    <div
                      key={rule.id}
                      className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-lg p-2"
                    >
                      <select
                        value={rule.columnKey}
                        onChange={(e) => handleUpdateFilterRule(rule.id, { columnKey: e.target.value })}
                        className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 font-medium"
                      >
                        {columns.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>

                      <select
                        value={rule.operator}
                        onChange={(e) =>
                          handleUpdateFilterRule(rule.id, {
                            operator: e.target.value as FilterOperator,
                          })
                        }
                        className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
                      >
                        {ops.map((op) => (
                          <option key={op} value={op}>
                            {OPERATOR_LABELS[op]}
                          </option>
                        ))}
                      </select>

                      {needsValue && (
                        col?.type === 'date' ? (
                          <div className="w-36">
                            <JalaliDatePicker
                              value={rule.value}
                              onChange={(v) => handleUpdateFilterRule(rule.id, { value: v })}
                              placeholder="انتخاب تاریخ"
                              allowClear
                              compact
                            />
                          </div>
                        ) : (
                          <input
                            type="text"
                            value={rule.value}
                            onChange={(e) => handleUpdateFilterRule(rule.id, { value: e.target.value })}
                            placeholder={
                              col?.type === 'currency' || col?.type === 'number' || col?.type === 'percent'
                                ? 'مقدار عددی...'
                                : 'متن مورد نظر...'
                            }
                            className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-teal-500"
                          />
                        )
                      )}

                      {needsSecondValue && (
                        <>
                          <span className="text-xs text-slate-400">تا</span>
                          {col?.type === 'date' ? (
                            <div className="w-36">
                              <JalaliDatePicker
                                value={rule.valueTo ?? ''}
                                onChange={(v) => handleUpdateFilterRule(rule.id, { valueTo: v })}
                                placeholder="تا تاریخ"
                                allowClear
                                compact
                              />
                            </div>
                          ) : (
                            <input
                              type="text"
                              value={rule.valueTo ?? ''}
                              onChange={(e) => handleUpdateFilterRule(rule.id, { valueTo: e.target.value })}
                              placeholder="تا مقدار..."
                              className="w-32 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-teal-500"
                            />
                          )}
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => setFilterRules((prev) => prev.filter((r) => r.id !== rule.id))}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                        aria-label="حذف شرط"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Multi-Level Sort Builder */}
        {showSortPanel && (
          <div className="pt-3 border-t border-slate-200 space-y-2.5 bg-slate-50/60 -mx-3.5 px-3.5 pb-1 rounded-b-xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ArrowUpDown className="w-4 h-4 text-teal-700" />
                <span className="text-xs font-bold text-slate-800">مرتب‌سازی چندسطحی (Sort)</span>
                <span className="text-[11px] text-slate-500">
                  (یا روی عنوان هر ستون کلیک کنید؛ با Shift مرتب‌سازی ثانویه بسازید)
                </span>
              </div>
              <button
                type="button"
                onClick={handleAddSortRule}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن سطح مرتب‌سازی</span>
              </button>
            </div>

            {sortRules.length === 0 ? (
              <div className="text-xs text-slate-500 py-2">ترتیب پیش‌فرض نمایش داده می‌شود.</div>
            ) : (
              <div className="space-y-2">
                {sortRules.map((s, idx) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-lg p-2"
                  >
                    <span className="text-[11px] font-bold text-slate-500 w-16 tabular-nums">
                      اولویت {toPersianDigits(idx + 1)}:
                    </span>
                    <select
                      value={s.columnKey}
                      onChange={(e) =>
                        setSortRules((prev) =>
                          prev.map((item) =>
                            item.id === s.id ? { ...item, columnKey: e.target.value } : item
                          )
                        )
                      }
                      className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md font-medium text-slate-800"
                    >
                      {columns.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>

                    <select
                      value={s.direction}
                      onChange={(e) =>
                        setSortRules((prev) =>
                          prev.map((item) =>
                            item.id === s.id
                              ? { ...item, direction: e.target.value as 'asc' | 'desc' }
                              : item
                          )
                        )
                      }
                      className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
                    >
                      <option value="asc">صعودی (کم به زیاد / الف تا ی)</option>
                      <option value="desc">نزولی (زیاد به کم / جدیدترین)</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => setSortRules((prev) => prev.filter((item) => item.id !== s.id))}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors mr-auto"
                      aria-label="حذف مرتب‌سازی"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Columns Selector */}
        {showColumnsPanel && (
          <div className="pt-3 border-t border-slate-200 bg-slate-50/60 -mx-3.5 px-3.5 pb-2 rounded-b-xl">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-800">انتخاب ستون‌های قابل نمایش</span>
              <button
                type="button"
                onClick={() => setVisibleKeys(columns.map((c) => c.key))}
                className="text-[11px] font-medium text-teal-700 hover:underline"
              >
                نمایش همه ستون‌ها
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {columns.map((col) => {
                const checked = visibleKeys.includes(col.key);
                return (
                  <label
                    key={col.key}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-teal-50 text-teal-800 border-teal-300 font-medium'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleColumnVisibility(col.key)}
                      className="accent-teal-700"
                    />
                    <span>{col.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Active Chips Strip */}
        {(dateFrom || dateTo || filterRules.length > 0 || sortRules.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            {(dateFrom || dateTo) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-100 text-slate-700 rounded-md tabular-nums">
                تاریخ: {dateFrom ? formatJalaliDate(dateFrom) : 'ابتدا'} تا{' '}
                {dateTo ? formatJalaliDate(dateTo) : 'امروز'}
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="hover:text-red-600"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {filterRules.map((rule) => {
              const col = colMap.get(rule.columnKey);
              if (!col) return null;
              return (
                <span
                  key={rule.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-teal-50 text-teal-800 border border-teal-200 rounded-md"
                >
                  {col.label} {OPERATOR_LABELS[rule.operator]}
                  {rule.operator !== 'empty' && rule.operator !== 'not_empty' && rule.value
                    ? ` «${col.type === 'date' ? formatJalaliDate(rule.value) : rule.value}${
                        rule.operator === 'between' && rule.valueTo
                          ? ` تا ${col.type === 'date' ? formatJalaliDate(rule.valueTo) : rule.valueTo}`
                          : ''
                      }»`
                    : ''}
                  <button
                    type="button"
                    onClick={() => setFilterRules((prev) => prev.filter((r) => r.id !== rule.id))}
                    className="hover:text-red-600"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
            {sortRules.map((s, idx) => {
              const col = colMap.get(s.columnKey);
              if (!col) return null;
              return (
                <span
                  key={s.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-md"
                >
                  مرتب‌سازی {toPersianDigits(idx + 1)}: {col.label}{' '}
                  {s.direction === 'asc' ? '↑' : '↓'}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Report Data Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-3 font-semibold text-center w-11 text-slate-400">#</th>
                {visibleColumns.map((col) => {
                  const sortIdx = sortRules.findIndex((s) => s.columnKey === col.key);
                  const activeSort = sortIdx >= 0 ? sortRules[sortIdx] : null;
                  return (
                    <th
                      key={col.key}
                      onClick={(e) => handleHeaderSort(col.key, e.shiftKey)}
                      className="px-3 py-3 font-semibold whitespace-nowrap cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900 transition-colors"
                      title="برای مرتب‌سازی کلیک کنید (Shift+کلیک برای مرتب‌سازی چندسطحی)"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span>{col.label}</span>
                        {activeSort ? (
                          <span className="inline-flex items-center text-teal-700">
                            {activeSort.direction === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5" />
                            )}
                            {sortRules.length > 1 && (
                              <sup className="text-[9px] font-bold mr-0.5 tabular-nums">
                                {toPersianDigits(sortIdx + 1)}
                              </sup>
                            )}
                          </span>
                        ) : (
                          <ArrowUpDown className="w-3 h-3 text-slate-300" />
                        )}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={visibleColumns.length + 1}
                    className="px-6 py-12 text-center text-slate-400"
                  >
                    <p className="text-sm font-medium text-slate-600">رکوردی با فیلترهای انتخاب‌شده یافت نشد.</p>
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={handleResetAll}
                        className="mt-2 text-xs font-semibold text-teal-700 hover:underline"
                      >
                        پاک‌سازی فیلترها و نمایش همه داده‌ها
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                pagedRows.map((row, rIdx) => {
                  const rowNum = pageSize === 0 ? rIdx + 1 : (safePage - 1) * pageSize + rIdx + 1;
                  return (
                    <tr
                      key={row.__id}
                      className="hover:bg-teal-50/30 transition-colors"
                    >
                      <td className="px-3 py-2.5 text-center text-slate-400 tabular-nums">
                        {toPersianDigits(rowNum)}
                      </td>
                      {visibleColumns.map((col) => (
                        <td key={col.key} className="px-3 py-2.5 whitespace-nowrap">
                          {renderCell(row, col)}
                        </td>
                      ))}
                    </tr>
                  );
                })
              )}
            </tbody>
            {hasAnySummable && processedRows.length > 0 && (
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-900">
                <tr>
                  <td className="px-3 py-3 text-center text-slate-500">—</td>
                  {visibleColumns.map((col, idx) => (
                    <td key={col.key} className="px-3 py-3 whitespace-nowrap tabular-nums">
                      {idx === 0 && !col.summable
                        ? 'جمع کل'
                        : col.summable
                          ? formatReportCellPlain(totals[col.key] ?? 0, col)
                          : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination Footer */}
        {processedRows.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
            <div className="flex items-center gap-2 text-slate-600 tabular-nums">
              <span>تعداد در صفحه:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="px-2 py-1 bg-white border border-slate-200 rounded-md text-xs font-medium"
              >
                <option value={25}>۲۵</option>
                <option value={50}>۵۰</option>
                <option value={100}>۱۰۰</option>
                <option value={0}>همه</option>
              </select>
              <span className="text-slate-400 mr-2">
                مجموع {formatNumber(processedRows.length)} ردیف
              </span>
            </div>

            {pageSize > 0 && totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 bg-white border border-slate-200 rounded-md disabled:opacity-40 hover:bg-slate-100"
                >
                  قبلی
                </button>
                <span className="px-2 text-slate-600 tabular-nums">
                  صفحه {toPersianDigits(safePage)} از {toPersianDigits(totalPages)}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 bg-white border border-slate-200 rounded-md disabled:opacity-40 hover:bg-slate-100"
                >
                  بعدی
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Custom Print Footer (visible only when printing) */}
      {reportLayout.footerText && reportLayout.enabledSections.includes('footer') && (
        <div className="hidden print:block text-center text-xs text-slate-600 pt-3 mt-4 border-t border-slate-300">
          {reportLayout.footerText}
        </div>
      )}
    </div>
  );
};
