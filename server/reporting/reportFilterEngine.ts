import { Decimal } from '../../shared/decimal.ts';
import type {
  ServerFilterMatchMode,
  ServerReportColumnDef,
  ServerReportFilterRule,
  ServerReportRow,
  ServerReportSortRule,
  SqlParamValue,
} from './reportTypes.ts';

const PERSIAN_TO_LATIN: Record<string, string> = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

const NUMERIC_TYPES = new Set<ServerReportColumnDef['type']>(['number', 'currency', 'percent']);
const SAFE_SQL_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)?$/;

export function normalizeText(input: unknown): string {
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

function escapeLike(val: string): string {
  return val.replace(/[%_[\]\\]/g, '\\$&');
}

function toSafeDecimal(val: unknown): Decimal | null {
  if (val === null || val === undefined || val === '') return null;
  try {
    return Decimal.from(String(val));
  } catch {
    return null;
  }
}

/**
 * Unified Report Filter Engine supporting both:
 * 1. Parameterized T-SQL WHERE / ORDER BY compilation (never concatenates untrusted input)
 * 2. Deterministic in-memory filtering, search, and multi-column sorting
 */
export class ReportFilterEngine {
  buildSqlWhere(params: {
    columns: ServerReportColumnDef[];
    filters: ServerReportFilterRule[];
    filterMatchMode: ServerFilterMatchMode;
    dateColumnKey?: string;
    dateFrom?: string;
    dateTo?: string;
    paramPrefix?: string;
  }): { whereSql: string; sqlParams: Record<string, SqlParamValue>; allAppliedInSql: boolean } {
    const colMap = new Map<string, ServerReportColumnDef>();
    for (const c of params.columns) colMap.set(c.key, c);

    const prefix = params.paramPrefix ?? 'rf_';
    const sqlParams: Record<string, SqlParamValue> = {};
    const topClauses: string[] = [];
    let idx = 0;
    let allAppliedInSql = true;

    const nextName = () => `${prefix}${idx++}`;

    // Date range clause
    if (params.dateColumnKey && (params.dateFrom || params.dateTo)) {
      const dc = colMap.get(params.dateColumnKey);
      if (dc?.sqlColumn && SAFE_SQL_IDENT_RE.test(dc.sqlColumn)) {
        if (params.dateFrom) {
          const p = nextName();
          sqlParams[p] = { type: 'date', value: new Date(`${params.dateFrom}T00:00:00.000Z`) };
          topClauses.push(`${dc.sqlColumn} >= @${p}`);
        }
        if (params.dateTo) {
          const p = nextName();
          sqlParams[p] = { type: 'date', value: new Date(`${params.dateTo}T00:00:00.000Z`) };
          topClauses.push(`${dc.sqlColumn} <= @${p}`);
        }
      } else {
        allAppliedInSql = false;
      }
    }

    const ruleClauses: string[] = [];
    for (const rule of params.filters) {
      const col = colMap.get(rule.columnKey);
      if (!col?.sqlColumn || !SAFE_SQL_IDENT_RE.test(col.sqlColumn)) {
        allAppliedInSql = false;
        continue;
      }
      const sqlCol = col.sqlColumn;

      if (rule.operator === 'empty') {
        ruleClauses.push(
          NUMERIC_TYPES.has(col.type) || col.type === 'date'
            ? `${sqlCol} IS NULL`
            : `(${sqlCol} IS NULL OR LTRIM(RTRIM(${sqlCol})) = N'')`
        );
        continue;
      }
      if (rule.operator === 'not_empty') {
        ruleClauses.push(
          NUMERIC_TYPES.has(col.type) || col.type === 'date'
            ? `${sqlCol} IS NOT NULL`
            : `(${sqlCol} IS NOT NULL AND LTRIM(RTRIM(${sqlCol})) <> N'')`
        );
        continue;
      }

      const rawVal = rule.value === null || rule.value === undefined ? '' : String(rule.value).trim();
      const rawValTo = rule.valueTo === null || rule.valueTo === undefined ? '' : String(rule.valueTo).trim();
      if (!rawVal && rule.operator !== 'between') continue;
      if (rule.operator === 'between' && !rawVal && !rawValTo) continue;

      if (NUMERIC_TYPES.has(col.type)) {
        if (rule.operator === 'between') {
          const parts: string[] = [];
          if (rawVal) {
            const p = nextName();
            sqlParams[p] = { type: 'decimal', value: rawVal };
            parts.push(`${sqlCol} >= @${p}`);
          }
          if (rawValTo) {
            const p = nextName();
            sqlParams[p] = { type: 'decimal', value: rawValTo };
            parts.push(`${sqlCol} <= @${p}`);
          }
          if (parts.length) ruleClauses.push(`(${parts.join(' AND ')})`);
        } else {
          const opMap: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
          const sqlOp = opMap[rule.operator];
          if (sqlOp) {
            const p = nextName();
            sqlParams[p] = { type: 'decimal', value: rawVal };
            ruleClauses.push(`${sqlCol} ${sqlOp} @${p}`);
          }
        }
        continue;
      }

      if (col.type === 'date') {
        if (rule.operator === 'between') {
          const parts: string[] = [];
          if (rawVal) {
            const p = nextName();
            sqlParams[p] = { type: 'date', value: new Date(`${rawVal}T00:00:00.000Z`) };
            parts.push(`${sqlCol} >= @${p}`);
          }
          if (rawValTo) {
            const p = nextName();
            sqlParams[p] = { type: 'date', value: new Date(`${rawValTo}T00:00:00.000Z`) };
            parts.push(`${sqlCol} <= @${p}`);
          }
          if (parts.length) ruleClauses.push(`(${parts.join(' AND ')})`);
        } else {
          const opMap: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
          const sqlOp = opMap[rule.operator];
          if (sqlOp) {
            const p = nextName();
            sqlParams[p] = { type: 'date', value: new Date(`${rawVal}T00:00:00.000Z`) };
            ruleClauses.push(`${sqlCol} ${sqlOp} @${p}`);
          }
        }
        continue;
      }

      // Text/status columns
      const p = nextName();
      switch (rule.operator) {
        case 'eq':
          sqlParams[p] = { type: 'nvarchar', value: rawVal, length: 240 };
          ruleClauses.push(`${sqlCol} = @${p}`);
          break;
        case 'neq':
          sqlParams[p] = { type: 'nvarchar', value: rawVal, length: 240 };
          ruleClauses.push(`${sqlCol} <> @${p}`);
          break;
        case 'contains':
          sqlParams[p] = { type: 'nvarchar', value: `%${escapeLike(rawVal)}%`, length: 260 };
          ruleClauses.push(`${sqlCol} LIKE @${p} ESCAPE '\\'`);
          break;
        case 'not_contains':
          sqlParams[p] = { type: 'nvarchar', value: `%${escapeLike(rawVal)}%`, length: 260 };
          ruleClauses.push(`(${sqlCol} IS NULL OR ${sqlCol} NOT LIKE @${p} ESCAPE '\\')`);
          break;
        case 'starts_with':
          sqlParams[p] = { type: 'nvarchar', value: `${escapeLike(rawVal)}%`, length: 260 };
          ruleClauses.push(`${sqlCol} LIKE @${p} ESCAPE '\\'`);
          break;
      }
    }

    if (ruleClauses.length > 0 && allAppliedInSql) {
      const glue = params.filterMatchMode === 'any' ? ' OR ' : ' AND ';
      topClauses.push(`(${ruleClauses.join(glue)})`);
    } else if (ruleClauses.length > 0 && !allAppliedInSql) {
      // Fall back to in-memory rule matching to preserve exact OR/AND semantics
    }

    return {
      whereSql: topClauses.length > 0 ? topClauses.join(' AND ') : '',
      sqlParams,
      allAppliedInSql,
    };
  }

  buildSqlOrderBy(columns: ServerReportColumnDef[], sorts: ServerReportSortRule[]): string {
    const colMap = new Map<string, ServerReportColumnDef>();
    for (const c of columns) colMap.set(c.key, c);

    const parts: string[] = [];
    for (const s of sorts) {
      const col = colMap.get(s.columnKey);
      if (!col?.sqlColumn || !SAFE_SQL_IDENT_RE.test(col.sqlColumn)) continue;
      const dir = s.direction === 'asc' ? 'ASC' : 'DESC';
      parts.push(`${col.sqlColumn} ${dir}`);
    }
    return parts.join(', ');
  }

  evaluateRule(
    row: ServerReportRow,
    rule: ServerReportFilterRule,
    colMap: Map<string, ServerReportColumnDef>
  ): boolean {
    const col = colMap.get(rule.columnKey);
    if (!col) return true;
    const raw = row[rule.columnKey];
    const isEmpty = raw === null || raw === undefined || String(raw).trim() === '';

    if (rule.operator === 'empty') return isEmpty;
    if (rule.operator === 'not_empty') return !isEmpty;

    const v1Str = rule.value === null || rule.value === undefined ? '' : String(rule.value).trim();
    const v2Str = rule.valueTo === null || rule.valueTo === undefined ? '' : String(rule.valueTo).trim();
    if (!v1Str && rule.operator !== 'between') return true;
    if (rule.operator === 'between' && !v1Str && !v2Str) return true;

    if (NUMERIC_TYPES.has(col.type)) {
      const rowDec = toSafeDecimal(raw);
      if (!rowDec) return false;
      const d1 = toSafeDecimal(v1Str);
      const d2 = toSafeDecimal(v2Str);
      switch (rule.operator) {
        case 'eq': return d1 ? rowDec.eq(d1) : true;
        case 'neq': return d1 ? !rowDec.eq(d1) : true;
        case 'gt': return d1 ? rowDec.gt(d1) : true;
        case 'gte': return d1 ? rowDec.gte(d1) : true;
        case 'lt': return d1 ? rowDec.lt(d1) : true;
        case 'lte': return d1 ? rowDec.lte(d1) : true;
        case 'between':
          return (d1 ? rowDec.gte(d1) : true) && (d2 ? rowDec.lte(d2) : true);
        default:
          return true;
      }
    }

    if (col.type === 'date') {
      const dv = String(raw ?? '').slice(0, 10);
      if (!dv) return false;
      switch (rule.operator) {
        case 'eq': return dv === v1Str;
        case 'neq': return dv !== v1Str;
        case 'gt': return dv > v1Str;
        case 'gte': return dv >= v1Str;
        case 'lt': return dv < v1Str;
        case 'lte': return dv <= v1Str;
        case 'between':
          return (v1Str ? dv >= v1Str : true) && (v2Str ? dv <= v2Str : true);
        default:
          return true;
      }
    }

    const hay = normalizeText(raw);
    const needle = normalizeText(v1Str);
    switch (rule.operator) {
      case 'contains': return hay.includes(needle);
      case 'not_contains': return !hay.includes(needle);
      case 'eq': return hay === needle;
      case 'neq': return hay !== needle;
      case 'starts_with': return hay.startsWith(needle);
      default: return true;
    }
  }

  applyInMemory(params: {
    rows: ServerReportRow[];
    columns: ServerReportColumnDef[];
    search: string;
    dateColumnKey?: string;
    dateFrom?: string;
    dateTo?: string;
    filters: ServerReportFilterRule[];
    filterMatchMode: ServerFilterMatchMode;
    sorts: ServerReportSortRule[];
    skipFiltering?: boolean;
    skipSorting?: boolean;
  }): ServerReportRow[] {
    const colMap = new Map<string, ServerReportColumnDef>();
    for (const c of params.columns) colMap.set(c.key, c);

    const normalizedSearch = normalizeText(params.search);

    let out = params.skipFiltering
      ? params.rows
      : params.rows.filter((row) => {
          if (params.dateColumnKey && (params.dateFrom || params.dateTo)) {
            const dv = String(row[params.dateColumnKey] ?? '').slice(0, 10);
            if (!dv) return false;
            if (params.dateFrom && dv < params.dateFrom) return false;
            if (params.dateTo && dv > params.dateTo) return false;
          }

          if (params.filters.length > 0) {
            if (params.filterMatchMode === 'all') {
              for (const rule of params.filters) {
                if (!this.evaluateRule(row, rule, colMap)) return false;
              }
            } else if (!params.filters.some((rule) => this.evaluateRule(row, rule, colMap))) {
              return false;
            }
          }

          if (normalizedSearch) {
            const matched = params.columns.some((col) => {
              const raw = row[col.key];
              if (raw === null || raw === undefined) return false;
              return normalizeText(raw).includes(normalizedSearch);
            });
            if (!matched) return false;
          }

          return true;
        });

    if (params.skipFiltering && normalizedSearch) {
      out = out.filter((row) =>
        params.columns.some((col) => {
          const raw = row[col.key];
          return raw !== null && raw !== undefined && normalizeText(raw).includes(normalizedSearch);
        })
      );
    }

    if (params.skipSorting || params.sorts.length === 0) return out;

    return [...out].sort((a, b) => {
      for (const rule of params.sorts) {
        const col = colMap.get(rule.columnKey);
        if (!col) continue;
        const av = a[rule.columnKey];
        const bv = b[rule.columnKey];
        let cmp = 0;

        if (NUMERIC_TYPES.has(col.type)) {
          const ad = toSafeDecimal(av) ?? Decimal.ZERO;
          const bd = toSafeDecimal(bv) ?? Decimal.ZERO;
          cmp = ad.gt(bd) ? 1 : ad.lt(bd) ? -1 : 0;
        } else if (col.type === 'date') {
          cmp = String(av ?? '').localeCompare(String(bv ?? ''));
        } else {
          cmp = String(av ?? '').localeCompare(String(bv ?? ''), 'fa', { numeric: true });
        }

        if (cmp !== 0) return rule.direction === 'asc' ? cmp : -cmp;
      }
      return 0;
    });
  }
}
