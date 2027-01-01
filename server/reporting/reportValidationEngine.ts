import { toIsoDateOnly } from '../documentSettingsSnapshot.ts';
import {
  ReportEngineError,
  type ServerFilterMatchMode,
  type ServerFilterOperator,
  type ServerReportColumnDef,
  type ServerReportDefinition,
  type ServerReportExecutionRequest,
  type ServerReportFilterRule,
  type ServerReportSortRule,
  type ValidatedReportRequest,
} from './reportTypes.ts';

const VALID_OPERATORS = new Set<ServerFilterOperator>([
  'eq',
  'neq',
  'contains',
  'not_contains',
  'starts_with',
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
  'empty',
  'not_empty',
]);

const NUMERIC_TYPES = new Set<ServerReportColumnDef['type']>(['number', 'currency', 'percent']);
const REPORT_ID_RE = /^[a-z0-9_]{2,64}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DAY_MS = 86_400_000;

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 500;
export const MAX_FILTER_RULES = 20;
export const MAX_SORT_RULES = 5;
export const MAX_SEARCH_LENGTH = 160;
export const DEFAULT_HEAVY_MAX_SPAN_DAYS = 370;

function parseDateParam(raw: unknown, label: string): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') {
    throw new ReportEngineError(400, 'INVALID_DATE', `${label} نامعتبر است.`);
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const iso = toIsoDateOnly(trimmed);
    if (!ISO_DATE_RE.test(iso)) {
      throw new ReportEngineError(400, 'INVALID_DATE', `قالب ${label} باید YYYY-MM-DD باشد.`);
    }
    return iso;
  } catch {
    throw new ReportEngineError(400, 'INVALID_DATE', `قالب ${label} معتبر نیست.`);
  }
}

function getAllowedOperators(colType: ServerReportColumnDef['type']): Set<ServerFilterOperator> {
  if (NUMERIC_TYPES.has(colType) || colType === 'date') {
    return new Set<ServerFilterOperator>([
      'eq',
      'neq',
      'gt',
      'gte',
      'lt',
      'lte',
      'between',
      'empty',
      'not_empty',
    ]);
  }
  return new Set<ServerFilterOperator>([
    'contains',
    'not_contains',
    'eq',
    'neq',
    'starts_with',
    'empty',
    'not_empty',
  ]);
}

function sanitizeParamScalar(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new ReportEngineError(400, 'INVALID_PARAM', 'مقدار عددی پارامتر گزارش نامعتبر است.');
    }
    return value;
  }
  if (typeof value === 'string') return value.trim().slice(0, 200);
  throw new ReportEngineError(400, 'INVALID_PARAM', 'نوع پارامتر ارسالی پشتیبانی نمی‌شود.');
}

/**
 * Validates every report request parameter BEFORE any query hits the database.
 */
export class ReportValidationEngine {
  validateReportId(reportId: unknown): string {
    if (typeof reportId !== 'string' || !REPORT_ID_RE.test(reportId.trim())) {
      throw new ReportEngineError(400, 'INVALID_REPORT_ID', 'شناسه گزارش نامعتبر است.');
    }
    return reportId.trim();
  }

  validateRequest(
    def: ServerReportDefinition,
    raw: ServerReportExecutionRequest | null | undefined
  ): ValidatedReportRequest {
    const input = raw ?? {};
    const colMap = new Map<string, ServerReportColumnDef>();
    for (const col of def.columns) colMap.set(col.key, col);

    // 1. Date range & heavy-report window guard
    const dateFrom = parseDateParam(input.dateFrom, 'تاریخ شروع');
    const dateTo = parseDateParam(input.dateTo, 'تاریخ پایان');
    if (dateFrom && dateTo && dateTo < dateFrom) {
      throw new ReportEngineError(
        400,
        'INVALID_DATE_RANGE',
        'تاریخ پایان گزارش نمی‌تواند قبل از تاریخ شروع باشد.'
      );
    }
    if (def.heavy?.isHeavy && def.heavy.maxDateSpanDays && dateFrom && dateTo) {
      const span = Math.round(
        (Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / DAY_MS
      );
      const limit = def.heavy.maxDateSpanDays || DEFAULT_HEAVY_MAX_SPAN_DAYS;
      if (span > limit) {
        throw new ReportEngineError(
          400,
          'DATE_SPAN_TOO_LARGE',
          `برای کنترل بار سرور، بازه این گزارش سنگین حداکثر ${limit} روز مجاز است.`
        );
      }
    }

    // 2. Search text
    const search =
      typeof input.search === 'string' ? input.search.trim().slice(0, MAX_SEARCH_LENGTH) : '';

    // 3. Filter match mode
    const filterMatchMode: ServerFilterMatchMode =
      input.filterMatchMode === 'any' ? 'any' : 'all';

    // 4. Filter rules strictly allowlisted by column definition
    const rawFilters = Array.isArray(input.filters) ? input.filters : [];
    if (rawFilters.length > MAX_FILTER_RULES) {
      throw new ReportEngineError(
        400,
        'TOO_MANY_FILTERS',
        `حداکثر ${MAX_FILTER_RULES} شرط فیلتر در هر درخواست مجاز است.`
      );
    }
    const filters: ServerReportFilterRule[] = [];
    for (const rule of rawFilters) {
      if (!rule || typeof rule !== 'object') {
        throw new ReportEngineError(400, 'INVALID_FILTER', 'ساختار شرط فیلتر نامعتبر است.');
      }
      const col = colMap.get(String(rule.columnKey || '').trim());
      if (!col || col.filterable === false) {
        throw new ReportEngineError(
          400,
          'INVALID_FILTER_COLUMN',
          `ستون «${String(rule.columnKey || '')}» برای فیلتر مجاز نیست.`
        );
      }
      const op = String(rule.operator || '').trim() as ServerFilterOperator;
      if (!VALID_OPERATORS.has(op) || !getAllowedOperators(col.type).has(op)) {
        throw new ReportEngineError(
          400,
          'INVALID_FILTER_OPERATOR',
          `عملگر «${op}» برای ستون «${col.label}» مجاز نیست.`
        );
      }
      if (op !== 'empty' && op !== 'not_empty') {
        if (col.type === 'date') {
          if (rule.value !== undefined && rule.value !== null && String(rule.value).trim() !== '') {
            parseDateParam(String(rule.value), `مقدار فیلتر ${col.label}`);
          }
          if (rule.valueTo !== undefined && rule.valueTo !== null && String(rule.valueTo).trim() !== '') {
            parseDateParam(String(rule.valueTo), `مقدار دوم فیلتر ${col.label}`);
          }
        } else if (NUMERIC_TYPES.has(col.type)) {
          if (rule.value !== undefined && rule.value !== null && String(rule.value).trim() !== '') {
            if (!Number.isFinite(Number(rule.value))) {
              throw new ReportEngineError(
                400,
                'INVALID_FILTER_VALUE',
                `مقدار عددی فیلتر «${col.label}» نامعتبر است.`
              );
            }
          }
          if (rule.valueTo !== undefined && rule.valueTo !== null && String(rule.valueTo).trim() !== '') {
            if (!Number.isFinite(Number(rule.valueTo))) {
              throw new ReportEngineError(
                400,
                'INVALID_FILTER_VALUE',
                `مقدار عددی دوم فیلتر «${col.label}» نامعتبر است.`
              );
            }
          }
        }
      }
      filters.push({
        columnKey: col.key,
        operator: op,
        value: rule.value ?? null,
        valueTo: rule.valueTo ?? null,
      });
    }

    // 5. Sort rules strictly allowlisted by column definition
    const rawSorts = Array.isArray(input.sorts) ? input.sorts : [];
    if (rawSorts.length > MAX_SORT_RULES) {
      throw new ReportEngineError(
        400,
        'TOO_MANY_SORTS',
        `حداکثر ${MAX_SORT_RULES} قانون مرتب‌سازی مجاز است.`
      );
    }
    const sorts: ServerReportSortRule[] = [];
    for (const rule of rawSorts) {
      if (!rule || typeof rule !== 'object') {
        throw new ReportEngineError(400, 'INVALID_SORT', 'ساختار مرتب‌سازی نامعتبر است.');
      }
      const col = colMap.get(String(rule.columnKey || '').trim());
      if (!col || col.sortable === false) {
        throw new ReportEngineError(
          400,
          'INVALID_SORT_COLUMN',
          `ستون «${String(rule.columnKey || '')}» برای مرتب‌سازی مجاز نیست.`
        );
      }
      const dir = rule.direction === 'asc' ? 'asc' : rule.direction === 'desc' ? 'desc' : null;
      if (!dir) {
        throw new ReportEngineError(400, 'INVALID_SORT_DIRECTION', 'جهت مرتب‌سازی باید asc یا desc باشد.');
      }
      sorts.push({ columnKey: col.key, direction: dir });
    }
    if (sorts.length === 0 && def.defaultSort?.length) {
      for (const s of def.defaultSort) {
        if (colMap.has(s.columnKey)) sorts.push(s);
      }
    }

    // 6. Pagination bounds
    const rawPage = input.pagination?.page;
    const rawSize = input.pagination?.pageSize;
    const page = rawPage === undefined ? 1 : Number(rawPage);
    const pageSize = rawSize === undefined ? DEFAULT_PAGE_SIZE : Number(rawSize);
    if (!Number.isInteger(page) || page < 1) {
      throw new ReportEngineError(400, 'INVALID_PAGE', 'شماره صفحه باید یک عدد صحیح بزرگ‌تر از صفر باشد.');
    }
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
      throw new ReportEngineError(
        400,
        'INVALID_PAGE_SIZE',
        `اندازه صفحه باید بین ۱ تا ${MAX_PAGE_SIZE} باشد.`
      );
    }

    // 7. Extra scalar params
    const params: Record<string, string | number | boolean | null> = {};
    if (input.params && typeof input.params === 'object' && !Array.isArray(input.params)) {
      const entries = Object.entries(input.params).slice(0, 20);
      for (const [k, v] of entries) {
        if (/^[a-zA-Z0-9_]{1,40}$/.test(k)) {
          params[k] = sanitizeParamScalar(v);
        }
      }
    }

    return {
      reportId: def.id,
      dateFrom,
      dateTo,
      search,
      filterMatchMode,
      filters,
      sorts,
      page,
      pageSize,
      params,
    };
  }
}
