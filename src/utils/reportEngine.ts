import * as XLSX from 'xlsx';
import type {
  FilterMatchMode,
  FilterOperator,
  ReportCellValue,
  ReportColumn,
  ReportFilterRule,
  ReportKpiConfig,
  ReportRow,
  ReportSortRule,
} from '../types/reports';
import { Decimal, sumDecimals } from '../../shared/decimal';
import { formatJalaliDate, toPersianDigits } from './format';

const PERSIAN_TO_LATIN: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

export function normalizeSearchText(input: unknown): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_TO_LATIN[ch] ?? ch)
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function parseNumericInput(input: string | number | null | undefined): number {
  if (typeof input === 'number') return Number.isFinite(input) ? input : NaN;
  if (input === null || input === undefined) return NaN;
  const normalized = normalizeSearchText(input).replace(/[,،\s]/g, '');
  if (!normalized) return NaN;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : NaN;
}

export const OPERATOR_LABELS: Record<FilterOperator, string> = {
  contains: 'شامل است',
  not_contains: 'شامل نیست',
  eq: 'برابر است با',
  neq: 'مخالف است با',
  starts_with: 'شروع می‌شود با',
  gt: 'بزرگ‌تر از',
  gte: 'بزرگ‌تر یا مساوی',
  lt: 'کوچک‌تر از',
  lte: 'کوچک‌تر یا مساوی',
  between: 'در بازه (بین)',
  empty: 'خالی باشد',
  not_empty: 'خالی نباشد',
};

export function getOperatorsForColumnType(type: ReportColumn['type']): FilterOperator[] {
  if (type === 'number' || type === 'currency' || type === 'percent') {
    return ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'not_empty'];
  }
  if (type === 'date') {
    return ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'not_empty'];
  }
  return ['contains', 'not_contains', 'eq', 'neq', 'starts_with', 'empty', 'not_empty'];
}

export function evaluateFilterRule(
  row: ReportRow,
  rule: ReportFilterRule,
  colMap: Map<string, ReportColumn>
): boolean {
  const col = colMap.get(rule.columnKey);
  if (!col) return true;
  const raw = row[rule.columnKey];
  const isEmpty = raw === null || raw === undefined || String(raw).trim() === '';

  if (rule.operator === 'empty') return isEmpty;
  if (rule.operator === 'not_empty') return !isEmpty;

  if (rule.value.trim() === '' && rule.operator !== 'between') return true;
  if (
    rule.operator === 'between' &&
    rule.value.trim() === '' &&
    (!rule.valueTo || rule.valueTo.trim() === '')
  ) {
    return true;
  }

  if (col.type === 'number' || col.type === 'currency' || col.type === 'percent') {
    const rowNum = Number(raw);
    if (!Number.isFinite(rowNum)) return false;
    const v1 = parseNumericInput(rule.value);
    const v2 = parseNumericInput(rule.valueTo);
    switch (rule.operator) {
      case 'eq':
        return Number.isFinite(v1) ? rowNum === v1 : true;
      case 'neq':
        return Number.isFinite(v1) ? rowNum !== v1 : true;
      case 'gt':
        return Number.isFinite(v1) ? rowNum > v1 : true;
      case 'gte':
        return Number.isFinite(v1) ? rowNum >= v1 : true;
      case 'lt':
        return Number.isFinite(v1) ? rowNum < v1 : true;
      case 'lte':
        return Number.isFinite(v1) ? rowNum <= v1 : true;
      case 'between': {
        const minOk = Number.isFinite(v1) ? rowNum >= v1 : true;
        const maxOk = Number.isFinite(v2) ? rowNum <= v2 : true;
        return minOk && maxOk;
      }
      default:
        return true;
    }
  }

  if (col.type === 'date') {
    const dateVal = String(raw ?? '').slice(0, 10);
    if (!dateVal) return false;
    const v1 = rule.value.trim();
    const v2 = (rule.valueTo ?? '').trim();
    switch (rule.operator) {
      case 'eq':
        return dateVal === v1;
      case 'neq':
        return dateVal !== v1;
      case 'gt':
        return dateVal > v1;
      case 'gte':
        return dateVal >= v1;
      case 'lt':
        return dateVal < v1;
      case 'lte':
        return dateVal <= v1;
      case 'between': {
        const minOk = v1 ? dateVal >= v1 : true;
        const maxOk = v2 ? dateVal <= v2 : true;
        return minOk && maxOk;
      }
      default:
        return true;
    }
  }

  const hay = normalizeSearchText(raw);
  const needle = normalizeSearchText(rule.value);
  switch (rule.operator) {
    case 'contains':
      return hay.includes(needle);
    case 'not_contains':
      return !hay.includes(needle);
    case 'eq':
      return hay === needle;
    case 'neq':
      return hay !== needle;
    case 'starts_with':
      return hay.startsWith(needle);
    default:
      return true;
  }
}

export function applyReportPipeline(params: {
  rows: ReportRow[];
  columns: ReportColumn[];
  search: string;
  dateColumnKey?: string;
  dateFrom?: string;
  dateTo?: string;
  quickFilterValues: Record<string, string>;
  quickFilterColumnMap: Record<string, string>;
  filterRules: ReportFilterRule[];
  filterMatchMode: FilterMatchMode;
  sortRules: ReportSortRule[];
}): ReportRow[] {
  const {
    rows,
    columns,
    search,
    dateColumnKey,
    dateFrom,
    dateTo,
    quickFilterValues,
    quickFilterColumnMap,
    filterRules,
    filterMatchMode,
    sortRules,
  } = params;

  const colMap = new Map<string, ReportColumn>();
  for (const c of columns) colMap.set(c.key, c);

  const normalizedQuery = normalizeSearchText(search);
  const activeQuickEntries = Object.entries(quickFilterValues).filter(
    ([, val]) => val && val !== '__all__'
  );

  const filtered = rows.filter((row) => {
    // 1. Date range filter
    if (dateColumnKey && (dateFrom || dateTo)) {
      const dateVal = String(row[dateColumnKey] ?? '').slice(0, 10);
      if (!dateVal) return false;
      if (dateFrom && dateVal < dateFrom) return false;
      if (dateTo && dateVal > dateTo) return false;
    }

    // 2. Quick dropdown filters
    for (const [filterKey, selectedVal] of activeQuickEntries) {
      const targetCol = quickFilterColumnMap[filterKey];
      if (!targetCol) continue;
      if (String(row[targetCol] ?? '') !== selectedVal) return false;
    }

    // 3. Advanced condition rules (AND / OR)
    if (filterRules.length > 0) {
      if (filterMatchMode === 'all') {
        for (const rule of filterRules) {
          if (!evaluateFilterRule(row, rule, colMap)) return false;
        }
      } else {
        const anyMatch = filterRules.some((rule) => evaluateFilterRule(row, rule, colMap));
        if (!anyMatch) return false;
      }
    }

    // 4. Smart global search (including formatted Jalali dates)
    if (normalizedQuery) {
      const matchesAny = columns.some((col) => {
        const raw = row[col.key];
        if (raw === null || raw === undefined) return false;
        if (normalizeSearchText(raw).includes(normalizedQuery)) return true;
        if (col.type === 'date' && typeof raw === 'string') {
          return normalizeSearchText(formatJalaliDate(raw)).includes(normalizedQuery);
        }
        return false;
      });
      if (!matchesAny) return false;
    }

    return true;
  });

  if (sortRules.length === 0) return filtered;

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    for (const rule of sortRules) {
      const col = colMap.get(rule.columnKey);
      if (!col) continue;
      const av = a[rule.columnKey];
      const bv = b[rule.columnKey];
      let cmp = 0;

      if (col.type === 'number' || col.type === 'currency' || col.type === 'percent') {
        const an = Number(av ?? 0);
        const bn = Number(bv ?? 0);
        cmp = (Number.isFinite(an) ? an : 0) - (Number.isFinite(bn) ? bn : 0);
      } else if (col.type === 'date') {
        cmp = String(av ?? '').localeCompare(String(bv ?? ''));
      } else {
        cmp = String(av ?? '').localeCompare(String(bv ?? ''), 'fa', { numeric: true });
      }

      if (cmp !== 0) {
        return rule.direction === 'asc' ? cmp : -cmp;
      }
    }
    return 0;
  });

  return sorted;
}

export function computeKpiValue(rows: ReportRow[], kpi: ReportKpiConfig): number {
  if (kpi.agg === 'count') return rows.length;
  if (kpi.agg === 'margin') {
    const numKey = kpi.numeratorKey;
    const denKey = kpi.denominatorKey;
    if (!numKey || !denKey) return 0;
    const numSum = sumDecimals(rows.map((r) => (Number.isFinite(Number(r[numKey])) ? String(r[numKey] ?? 0) : '0')));
    const denSum = sumDecimals(rows.map((r) => (Number.isFinite(Number(r[denKey])) ? String(r[denKey] ?? 0) : '0')));
    if (!denSum.isPositive()) return 0;
    return Number(numSum.div(denSum, 8).mul(Decimal.from(100)).round(2, 'HALF_UP').toString());
  }

  const key = kpi.columnKey;
  if (!key || rows.length === 0) return 0;
  const nums = rows.map((r) => Number(r[key])).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return 0;

  switch (kpi.agg) {
    case 'sum':
      return Number(sumDecimals(nums.map((n) => String(n))).toString());
    case 'avg': {
      const total = sumDecimals(nums.map((n) => String(n)));
      return Number(total.div(Decimal.from(nums.length), 6).round(2, 'HALF_UP').toString());
    }
    case 'max':
      return Math.max(...nums);
    case 'min':
      return Math.min(...nums);
  }
}

export function formatReportCellPlain(value: ReportCellValue, col: ReportColumn): string {
  if (value === null || value === undefined || value === '') return '—';
  if (col.type === 'date' && typeof value === 'string') {
    return formatJalaliDate(value);
  }
  if (col.type === 'percent') {
    const num = Number(value);
    if (!Number.isFinite(num)) return '—';
    return `${toPersianDigits(num.toFixed(1))}٪`;
  }
  if (col.type === 'currency' || col.type === 'number') {
    const num = Number(value);
    if (!Number.isFinite(num)) return String(value);
    const base = new Intl.NumberFormat('fa-IR').format(Math.abs(Math.round(num)));
    const signed = num < 0 ? `${base}-` : base;
    return col.suffix ? `${signed} ${col.suffix}` : signed;
  }
  return String(value);
}

export function exportReportToExcel(params: {
  title: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  includeTotals?: boolean;
  meta?: {
    storeName?: string;
    headerTitle?: string;
    subtitle?: string;
    footer?: string;
    timestamp?: string;
  };
}) {
  const { title, columns, rows, includeTotals = true, meta } = params;
  const header = columns.map((c) => c.label);
  const body = rows.map((row) =>
    columns.map((col) => {
      const val = row[col.key];
      if (val === null || val === undefined) return '';
      if (col.type === 'date' && typeof val === 'string') return formatJalaliDate(val);
      if (col.type === 'percent') {
        const n = Number(val);
        return Number.isFinite(n) ? Number(n.toFixed(2)) : '';
      }
      if (col.type === 'currency' || col.type === 'number') {
        const n = Number(val);
        return Number.isFinite(n) ? Math.round(n * 100) / 100 : '';
      }
      return String(val);
    })
  );

  if (includeTotals && rows.length > 0 && columns.some((c) => c.summable)) {
    const totalRow = columns.map((col, idx) => {
      if (idx === 0) return 'جمع کل';
      if (!col.summable) return '';
      const values = rows.map((r) => {
        const n = Number(r[col.key]);
        return Number.isFinite(n) ? String(r[col.key] ?? 0) : '0';
      });
      return Number(sumDecimals(values).round(0, 'HALF_UP').toString());
    });
    body.push(totalRow);
  }

  const sheetRows: (string | number)[][] = [];
  if (meta?.storeName || meta?.headerTitle) {
    sheetRows.push([meta.storeName || '', meta.headerTitle || title].filter(Boolean));
  }
  if (meta?.subtitle) {
    sheetRows.push([meta.subtitle]);
  }
  if (meta?.timestamp) {
    sheetRows.push(['تاریخ و ساعت خروجی:', meta.timestamp]);
  }
  if (sheetRows.length > 0) sheetRows.push([]);
  sheetRows.push(header, ...body);
  if (meta?.footer) {
    sheetRows.push([]);
    sheetRows.push([meta.footer]);
  }

  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  ws['!cols'] = columns.map((c) => ({ wch: Math.max(14, c.label.length + 6) }));
  // Right-to-left sheet view for Persian Excel readability
  ws['!dir'] = 'rtl';

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  const safeSheetName = title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 30) || 'گزارش';
  XLSX.utils.book_append_sheet(wb, ws, safeSheetName);

  const safeFile = title.replace(/[\\/?*[\]:\s]+/g, '_').slice(0, 48) || 'report';
  XLSX.writeFile(wb, `${safeFile}.xlsx`);
}
