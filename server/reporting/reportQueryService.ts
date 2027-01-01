import type sql from 'mssql';
import {
  ReportEngineError,
  type ReportQueryServiceContract,
  type SqlParamValue,
} from './reportTypes.ts';

export interface ReportQueryServiceOptions {
  maxConcurrent?: number;
  maxConcurrentHeavy?: number;
  defaultTimeoutMs?: number;
  defaultMaxRows?: number;
}

const DEFAULT_MAX_CONCURRENT = 8;
const DEFAULT_MAX_CONCURRENT_HEAVY = 2;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_ROWS = 10_000;
const SAFE_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

/**
 * Parameterized Report Query Service with concurrency & timeout guardrails
 * so heavy reports cannot exhaust SQL Server or crash the application.
 */
export class MssqlReportQueryService implements ReportQueryServiceContract {
  private getPool: () => sql.ConnectionPool | null;
  private sqlLib: typeof sql;
  private maxConcurrent: number;
  private maxConcurrentHeavy: number;
  private defaultTimeoutMs: number;
  private defaultMaxRows: number;
  private activeCount = 0;
  private activeHeavyCount = 0;

  constructor(
    getPool: () => sql.ConnectionPool | null,
    sqlLib: typeof sql,
    options?: ReportQueryServiceOptions
  ) {
    this.getPool = getPool;
    this.sqlLib = sqlLib;
    this.maxConcurrent = options?.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
    this.maxConcurrentHeavy = options?.maxConcurrentHeavy ?? DEFAULT_MAX_CONCURRENT_HEAVY;
    this.defaultTimeoutMs = options?.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.defaultMaxRows = options?.defaultMaxRows ?? DEFAULT_MAX_ROWS;
  }

  isConnected(): boolean {
    const pool = this.getPool();
    return Boolean(pool && pool.connected);
  }

  acquireSlot(isHeavy: boolean): () => void {
    if (this.activeCount >= this.maxConcurrent) {
      throw new ReportEngineError(
        429,
        'REPORT_BUSY',
        'تعداد گزارش‌های هم‌زمان به سقف مجاز رسیده است؛ لطفاً چند لحظه بعد دوباره تلاش کنید.',
        'REQUEST_TIMEOUT'
      );
    }
    if (isHeavy && this.activeHeavyCount >= this.maxConcurrentHeavy) {
      throw new ReportEngineError(
        429,
        'HEAVY_REPORT_BUSY',
        'یک یا چند گزارش سنگین در حال اجرا هستند؛ برای حفظ سرعت سیستم لطفاً پس از اتمام آن‌ها مجدداً اجرا کنید.',
        'REQUEST_TIMEOUT'
      );
    }
    this.activeCount += 1;
    if (isHeavy) this.activeHeavyCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeCount = Math.max(0, this.activeCount - 1);
      if (isHeavy) {
        this.activeHeavyCount = Math.max(0, this.activeHeavyCount - 1);
      }
    };
  }

  private bindParam(req: sql.Request, name: string, spec: SqlParamValue): void {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,48}$/.test(name)) {
      throw new ReportEngineError(400, 'INVALID_PARAM_NAME', 'نام پارامتر کوئری نامعتبر است.');
    }
    switch (spec.type) {
      case 'nvarchar':
        req.input(name, this.sqlLib.NVarChar(spec.length ?? 260), spec.value === null ? null : String(spec.value));
        break;
      case 'int':
        req.input(name, this.sqlLib.Int, spec.value === null ? null : Number(spec.value));
        break;
      case 'bigint':
        req.input(name, this.sqlLib.BigInt, spec.value === null ? null : String(spec.value));
        break;
      case 'date':
        req.input(name, this.sqlLib.Date, spec.value instanceof Date ? spec.value : spec.value ? new Date(String(spec.value)) : null);
        break;
      case 'decimal':
        req.input(name, this.sqlLib.Decimal(19, 4), spec.value === null ? null : Number(spec.value));
        break;
    }
  }

  async query<T = Record<string, unknown>>(
    sqlText: string,
    params?: Record<string, SqlParamValue>,
    options?: { timeoutMs?: number; maxRows?: number; label?: string }
  ): Promise<{ rows: T[]; truncated: boolean }> {
    const pool = this.getPool();
    if (!pool || !pool.connected) {
      throw new ReportEngineError(
        503,
        'SQL_UNAVAILABLE',
        'اتصال SQL Server برقرار نیست.',
        'SQL_DISCONNECTED'
      );
    }

    const req = pool.request();
    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const maxRows = options?.maxRows ?? this.defaultMaxRows;

    if (params) {
      for (const [k, spec] of Object.entries(params)) {
        this.bindParam(req, k, spec);
      }
    }

    let timer: NodeJS.Timeout | undefined;
    try {
      const execPromise = req.query(sqlText);
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new ReportEngineError(
              504,
              'REPORT_TIMEOUT',
              `اجرای گزارش «${options?.label || 'نامشخص'}» بیش از حد مجاز (${Math.round(timeoutMs / 1000)} ثانیه) طول کشید و متوقف شد. لطفاً بازه تاریخ را کوچک‌تر کنید.`,
              'REQUEST_TIMEOUT'
            )
          );
        }, timeoutMs);
      });

      const res = await Promise.race([execPromise, timeoutPromise]);
      const allRows = (res.recordset ?? []) as T[];
      if (allRows.length > maxRows) {
        return { rows: allRows.slice(0, maxRows), truncated: true };
      }
      return { rows: allRows, truncated: false };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async tableExists(tableName: string): Promise<boolean> {
    if (!SAFE_IDENT_RE.test(tableName)) return false;
    try {
      const { rows } = await this.query<{ ok: number }>(
        `SELECT CASE WHEN OBJECT_ID(N'dbo.' + @tbl, N'U') IS NOT NULL THEN 1 ELSE 0 END AS ok;`,
        { tbl: { type: 'nvarchar', value: tableName, length: 64 } },
        { timeoutMs: 4000, maxRows: 1, label: 'tableExists' }
      );
      return Number(rows[0]?.ok) === 1;
    } catch {
      return false;
    }
  }

  async columnExists(tableName: string, columnName: string): Promise<boolean> {
    if (!SAFE_IDENT_RE.test(tableName) || !SAFE_IDENT_RE.test(columnName)) return false;
    try {
      const { rows } = await this.query<{ ok: number }>(
        `SELECT CASE WHEN COL_LENGTH(N'dbo.' + @tbl, @col) IS NOT NULL THEN 1 ELSE 0 END AS ok;`,
        {
          tbl: { type: 'nvarchar', value: tableName, length: 64 },
          col: { type: 'nvarchar', value: columnName, length: 64 },
        },
        { timeoutMs: 4000, maxRows: 1, label: 'columnExists' }
      );
      return Number(rows[0]?.ok) === 1;
    } catch {
      return false;
    }
  }
}
