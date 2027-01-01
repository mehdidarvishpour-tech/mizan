import type { PublicUserDto } from '../authService.ts';
import type { MizanErrorCode } from '../../shared/mizanErrors.ts';

export type ServerReportDomain =
  | 'sales'
  | 'purchases'
  | 'receipts'
  | 'payments'
  | 'contacts'
  | 'treasury'
  | 'accounting'
  | 'tax'
  | 'inventory'
  | 'management'
  | 'audit';

export type ServerReportColumnType = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'status';

export type ServerFilterOperator =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'empty'
  | 'not_empty';

export type ServerFilterMatchMode = 'all' | 'any';

export type ServerSortDirection = 'asc' | 'desc';

export type ServerExclusionPolicy = 'EX-ACC' | 'EX-OP' | 'EX-RET' | 'EX-AUD';

export interface ServerReportColumnDef {
  key: string;
  label: string;
  type: ServerReportColumnType;
  sqlColumn?: string;
  filterable?: boolean;
  sortable?: boolean;
  summable?: boolean;
  suffix?: string;
  drillDownKey?: string;
}

export interface ServerReportKpiDef {
  id: string;
  label: string;
  agg: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'margin' | 'diff';
  columnKey?: string;
  numeratorKey?: string;
  denominatorKey?: string;
  unit?: 'currency' | 'number' | 'percent';
}

export interface ServerReportFilterRule {
  columnKey: string;
  operator: ServerFilterOperator;
  value?: string | number | null;
  valueTo?: string | number | null;
}

export interface ServerReportSortRule {
  columnKey: string;
  direction: ServerSortDirection;
}

export interface ServerReportPaginationInput {
  page?: number;
  pageSize?: number;
}

export interface ServerReportExecutionRequest {
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  filterMatchMode?: ServerFilterMatchMode;
  filters?: ServerReportFilterRule[];
  sorts?: ServerReportSortRule[];
  pagination?: ServerReportPaginationInput;
  params?: Record<string, string | number | boolean | null>;
}

export interface ValidatedReportRequest {
  reportId: string;
  dateFrom?: string;
  dateTo?: string;
  search: string;
  filterMatchMode: ServerFilterMatchMode;
  filters: ServerReportFilterRule[];
  sorts: ServerReportSortRule[];
  page: number;
  pageSize: number;
  params: Record<string, string | number | boolean | null>;
}

export type ServerReportCellValue = string | number | boolean | null | undefined;
export type ServerReportRow = Record<string, ServerReportCellValue>;

export interface ServerReportKpiResult {
  id: string;
  label: string;
  value: string;
  unit?: 'currency' | 'number' | 'percent';
}

export interface ServerReportPaginationMeta {
  page: number;
  pageSize: number;
  totalRows: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface ServerReportHeavyConfig {
  isHeavy?: boolean;
  maxRows?: number;
  maxDateSpanDays?: number;
  timeoutMs?: number;
}

export interface ServerReportContext {
  user: PublicUserDto;
  request: ValidatedReportRequest;
  provider: ReportDataProviderContract;
  queryService: ReportQueryServiceContract;
  maxRows: number;
  timeoutMs: number;
}

export interface ServerReportFetchOutput {
  rows: ServerReportRow[];
  /** Set true when provider already applied filtering & sorting in SQL */
  preFiltered?: boolean;
  /** Set true when provider already applied sorting in SQL */
  preSorted?: boolean;
  /** Set true if rows hit maxRows safety cap */
  truncated?: boolean;
  /** Optional metadata for specialized reports (e.g. exact financial summary or hash chain status) */
  meta?: Record<string, unknown>;
  /** Optional custom KPI override calculated directly from exact domain logic */
  kpisOverride?: ServerReportKpiResult[];
  /** Optional exclusion counters for audit transparency */
  excludedCount?: number;
}

export interface ServerReportDefinition {
  id: string;
  title: string;
  description: string;
  domain: ServerReportDomain;
  exclusionPolicy: ServerExclusionPolicy;
  requiredAnyPermissions: string[];
  allowAdminOverride?: boolean;
  dateColumnKey?: string;
  defaultSort?: ServerReportSortRule[];
  columns: ServerReportColumnDef[];
  kpis?: ServerReportKpiDef[];
  heavy?: ServerReportHeavyConfig;
  requiresSql?: boolean;
  run: (ctx: ServerReportContext) => Promise<ServerReportFetchOutput>;
}

export interface ServerReportPublicMeta {
  id: string;
  title: string;
  description: string;
  domain: ServerReportDomain;
  exclusionPolicy: ServerExclusionPolicy;
  dateColumnKey?: string;
  columns: Array<Omit<ServerReportColumnDef, 'sqlColumn'>>;
  kpis: ServerReportKpiDef[];
  isHeavy: boolean;
  maxDateSpanDays?: number;
  requiresSql: boolean;
}

export interface ServerReportExecutionResponse {
  ok: true;
  report: ServerReportPublicMeta;
  rows: ServerReportRow[];
  totals: Record<string, string>;
  kpis: ServerReportKpiResult[];
  pagination: ServerReportPaginationMeta;
  meta: {
    generatedAt: string;
    durationMs: number;
    truncated: boolean;
    excludedCount: number;
    dateFrom: string | null;
    dateTo: string | null;
    extra?: Record<string, unknown>;
  };
}

export interface ServerReportErrorResponse {
  ok: false;
  status: number;
  code: string;
  mizanCode?: MizanErrorCode;
  error: string;
}

export interface SqlParamValue {
  type: 'nvarchar' | 'int' | 'bigint' | 'date' | 'decimal';
  value: string | number | Date | null;
  length?: number;
}

export interface ReportQueryServiceContract {
  isConnected(): boolean;
  query<T = Record<string, unknown>>(
    sqlText: string,
    params?: Record<string, SqlParamValue>,
    options?: { timeoutMs?: number; maxRows?: number; label?: string }
  ): Promise<{ rows: T[]; truncated: boolean }>;
  tableExists(tableName: string): Promise<boolean>;
  columnExists(tableName: string, columnName: string): Promise<boolean>;
  acquireSlot(isHeavy: boolean): () => void;
}

export interface ReportDataProviderContract {
  isSqlConnected(): boolean;
  runExactFinancialSummary?(dateFrom?: string, dateTo?: string): Promise<unknown>;
  loadAuditRecords?(limit?: number): Promise<unknown[]>;
  queryService: ReportQueryServiceContract;
}

export interface ReportErrorLogger {
  log(entry: {
    code: MizanErrorCode;
    stage: string;
    cause: string;
    technicalDetail?: string;
    userId?: string;
    userName?: string;
    documentId?: string;
  }): Promise<void>;
}

export class ReportEngineError extends Error {
  readonly status: number;
  readonly code: string;
  readonly mizanCode: MizanErrorCode;

  constructor(status: number, code: string, message: string, mizanCode: MizanErrorCode = 'UNKNOWN_ERROR') {
    super(message);
    this.name = 'ReportEngineError';
    this.status = status;
    this.code = code;
    this.mizanCode = mizanCode;
  }
}
