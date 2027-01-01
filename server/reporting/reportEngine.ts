import type { PublicUserDto } from '../authService.ts';
import { ReportCalculationEngine } from './reportCalculationEngine.ts';
import { ReportFilterEngine } from './reportFilterEngine.ts';
import { ReportPermissionService } from './reportPermissionService.ts';
import { ReportRegistry } from './reportRegistry.ts';
import {
  ReportEngineError,
  type ReportDataProviderContract,
  type ReportErrorLogger,
  type ServerReportErrorResponse,
  type ServerReportExecutionRequest,
  type ServerReportExecutionResponse,
  type ServerReportPublicMeta,
} from './reportTypes.ts';
import { ReportValidationEngine } from './reportValidationEngine.ts';

export interface ReportEngineOptions {
  registry: ReportRegistry;
  provider: ReportDataProviderContract;
  permissionService?: ReportPermissionService;
  validationEngine?: ReportValidationEngine;
  filterEngine?: ReportFilterEngine;
  calculationEngine?: ReportCalculationEngine;
  errorLogger?: ReportErrorLogger;
  defaultMaxRows?: number;
  defaultTimeoutMs?: number;
}

const DEFAULT_MAX_ROWS = 5_000;
const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Central Report Engine orchestrating:
 * Registry → RBAC Permission → Validation → Concurrency Guard → Timeout →
 * Data Provider / Query Service → Filter & Sort Engine → Exact Decimal Calculations →
 * Pagination → Unified Error Handling & Logging.
 */
export class ReportEngine {
  readonly registry: ReportRegistry;
  readonly provider: ReportDataProviderContract;
  readonly permissionService: ReportPermissionService;
  readonly validationEngine: ReportValidationEngine;
  readonly filterEngine: ReportFilterEngine;
  readonly calculationEngine: ReportCalculationEngine;
  private errorLogger?: ReportErrorLogger;
  private defaultMaxRows: number;
  private defaultTimeoutMs: number;

  constructor(options: ReportEngineOptions) {
    this.registry = options.registry;
    this.provider = options.provider;
    this.permissionService = options.permissionService ?? new ReportPermissionService();
    this.validationEngine = options.validationEngine ?? new ReportValidationEngine();
    this.filterEngine = options.filterEngine ?? new ReportFilterEngine();
    this.calculationEngine = options.calculationEngine ?? new ReportCalculationEngine();
    this.errorLogger = options.errorLogger;
    this.defaultMaxRows = options.defaultMaxRows ?? DEFAULT_MAX_ROWS;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  listAccessibleReports(user: PublicUserDto | null | undefined): ServerReportPublicMeta[] {
    const allowed = this.permissionService.filterAccessible(user, this.registry.list());
    return allowed.map((def) => this.registry.toPublicMeta(def));
  }

  async execute(
    user: PublicUserDto | null | undefined,
    rawReportId: string,
    rawRequest?: ServerReportExecutionRequest | null
  ): Promise<ServerReportExecutionResponse | ServerReportErrorResponse> {
    const startedAt = Date.now();
    let releaseSlot: (() => void) | null = null;
    let resolvedReportId = rawReportId;

    try {
      // 1. Validate report ID & lookup in Registry
      resolvedReportId = this.validationEngine.validateReportId(rawReportId);
      const def = this.registry.get(resolvedReportId);
      if (!def) {
        throw new ReportEngineError(
          404,
          'REPORT_NOT_FOUND',
          `گزارش با شناسه «${resolvedReportId}» در موتور گزارش‌گیری ثبت نشده است.`
        );
      }

      // 2. Enforce server-side RBAC permissions
      this.permissionService.assertCanAccess(user, def);
      const activeUser = user as PublicUserDto;

      // 3. Validate dates, filters, sorts, pagination & heavy-report window
      const validated = this.validationEngine.validateRequest(def, rawRequest);

      // 4. Check SQL connectivity if required by the report
      if (def.requiresSql !== false && !this.provider.isSqlConnected()) {
        throw new ReportEngineError(
          503,
          'SQL_UNAVAILABLE',
          'اتصال SQL Server برقرار نیست. لطفاً ابتدا اتصال دیتابیس را برقرار کنید.',
          'SQL_DISCONNECTED'
        );
      }

      // 5. Acquire concurrency slot (heavy reports guarded separately)
      const isHeavy = Boolean(def.heavy?.isHeavy);
      releaseSlot = this.provider.queryService.acquireSlot(isHeavy);

      const maxRows = def.heavy?.maxRows ?? this.defaultMaxRows;
      const timeoutMs = def.heavy?.timeoutMs ?? this.defaultTimeoutMs;

      // 6. Execute report fetcher with timeout guardrail
      let timer: NodeJS.Timeout | undefined;
      const fetchOutput = await (async () => {
        try {
          return await Promise.race([
            def.run({
              user: activeUser,
              request: validated,
              provider: this.provider,
              queryService: this.provider.queryService,
              maxRows,
              timeoutMs,
            }),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                reject(
                  new ReportEngineError(
                    504,
                    'REPORT_TIMEOUT',
                    `اجرای گزارش «${def.title}» بیش از حد مجاز طول کشید و متوقف شد.`,
                    'REQUEST_TIMEOUT'
                  )
                );
              }, timeoutMs);
            }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      })();

      // 7. Apply unified filtering & sorting (if not already performed in SQL)
      const filteredRows = this.filterEngine.applyInMemory({
        rows: fetchOutput.rows,
        columns: def.columns,
        search: validated.search,
        dateColumnKey: def.dateColumnKey,
        dateFrom: validated.dateFrom,
        dateTo: validated.dateTo,
        filters: validated.filters,
        filterMatchMode: validated.filterMatchMode,
        sorts: validated.sorts,
        skipFiltering: fetchOutput.preFiltered,
        skipSorting: fetchOutput.preSorted,
      });

      // 8. Calculate exact Decimal totals & KPIs over full filtered result set
      const totals = this.calculationEngine.computeTotals(filteredRows, def.columns);
      const kpis =
        fetchOutput.kpisOverride ??
        this.calculationEngine.computeKpis(filteredRows, def.kpis ?? []);

      // 9. Paginate safely
      const totalRows = filteredRows.length;
      const totalPages = Math.max(1, Math.ceil(totalRows / validated.pageSize));
      const safePage = Math.min(validated.page, totalPages);
      const offset = (safePage - 1) * validated.pageSize;
      const pageRows = filteredRows.slice(offset, offset + validated.pageSize);

      return {
        ok: true,
        report: this.registry.toPublicMeta(def),
        rows: pageRows,
        totals,
        kpis,
        pagination: {
          page: safePage,
          pageSize: validated.pageSize,
          totalRows,
          totalPages,
          hasNextPage: safePage < totalPages,
          hasPrevPage: safePage > 1,
        },
        meta: {
          generatedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAt,
          truncated: Boolean(fetchOutput.truncated),
          excludedCount: fetchOutput.excludedCount ?? 0,
          dateFrom: validated.dateFrom ?? null,
          dateTo: validated.dateTo ?? null,
          extra: fetchOutput.meta,
        },
      };
    } catch (err) {
      const status = err instanceof ReportEngineError ? err.status : 500;
      const code = err instanceof ReportEngineError ? err.code : 'REPORT_EXECUTION_FAILED';
      const mizanCode = err instanceof ReportEngineError ? err.mizanCode : 'UNKNOWN_ERROR';
      const message =
        err instanceof Error ? err.message : 'خطای غیرمنتظره در اجرای گزارش رخ داد.';

      // Log server/timeout/unexpected failures cleanly via injected ErrorLogService
      if (this.errorLogger && (status >= 500 || status === 429)) {
        void this.errorLogger
          .log({
            code: mizanCode,
            stage: `موتور گزارش‌گیری (${resolvedReportId})`,
            cause: message,
            technicalDetail: err instanceof Error ? err.stack || err.message : String(err),
            userId: user?.id,
            userName: user?.fullName,
            documentId: resolvedReportId,
          })
          .catch(() => {
            // Never mask the report error with a logging error
          });
      }

      return {
        ok: false,
        status,
        code,
        mizanCode,
        error: message,
      };
    } finally {
      if (releaseSlot) releaseSlot();
    }
  }
}
