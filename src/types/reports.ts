import type { ReportCategory } from './store';

export type ReportColumnType = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'status';

export type ReportCellValue = string | number | null | undefined;

export type ReportRow = Record<string, ReportCellValue> & {
  __id: string;
  __invoiceId?: string;
  __voucherId?: string;
  __contactId?: string;
  __checkId?: string;
  __productId?: string;
  __txId?: string;
};

export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
  align?: 'right' | 'left' | 'center';
  /** Allow summing this column in footer totals */
  summable?: boolean;
  /** Default visibility in table */
  defaultVisible?: boolean;
  /** Show as clickable link to preview modal */
  linkKind?: 'invoice' | 'voucher' | 'check';
  /** Optional tone map for status badges */
  statusTones?: Record<string, 'emerald' | 'amber' | 'red' | 'sky' | 'slate' | 'teal'>;
  /** Optional suffix for plain numbers, e.g. 'روز' or 'قلم' */
  suffix?: string;
  /** Minimum width hint in pixels */
  minWidth?: number;
}

export type FilterOperator =
  | 'contains'
  | 'not_contains'
  | 'eq'
  | 'neq'
  | 'starts_with'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'empty'
  | 'not_empty';

export interface ReportFilterRule {
  id: string;
  columnKey: string;
  operator: FilterOperator;
  value: string;
  valueTo?: string;
}

export type FilterMatchMode = 'all' | 'any';

export interface ReportSortRule {
  id: string;
  columnKey: string;
  direction: 'asc' | 'desc';
}

export interface ReportQuickFilterOption {
  value: string;
  label: string;
}

export interface ReportQuickFilter {
  key: string;
  label: string;
  columnKey: string;
  options: ReportQuickFilterOption[];
}

export interface ReportKpiConfig {
  label: string;
  columnKey?: string;
  agg: 'sum' | 'avg' | 'count' | 'max' | 'min' | 'margin';
  format: 'currency' | 'number' | 'percent';
  tone?: 'default' | 'teal' | 'emerald' | 'amber' | 'red';
  /** Used when agg === 'margin' (numerator / denominator) */
  numeratorKey?: string;
  denominatorKey?: string;
}

export interface BuiltInReportDef {
  id: string;
  category: Exclude<ReportCategory, 'builder'>;
  title: string;
  description: string;
  dateColumnKey?: string;
  columns: ReportColumn[];
  quickFilters?: ReportQuickFilter[];
  defaultSort?: { columnKey: string; direction: 'asc' | 'desc' }[];
  kpis?: ReportKpiConfig[];
  rows: ReportRow[];
}

export type BuilderDataSourceId =
  | 'invoices'
  | 'invoice_items'
  | 'contacts'
  | 'products'
  | 'transactions'
  | 'checks'
  | 'journal_lines'
  | 'stock_movements';

export type BuilderAggregateOp = 'none' | 'sum' | 'avg' | 'count' | 'min' | 'max';

export interface CustomReportAggregate {
  columnKey: string;
  op: Exclude<BuilderAggregateOp, 'none'>;
}

export interface CustomReportTemplate {
  id: string;
  title: string;
  description: string;
  dataSource: BuilderDataSourceId;
  selectedColumnKeys: string[];
  groupByKey?: string;
  aggregates: CustomReportAggregate[];
  filters: ReportFilterRule[];
  filterMatchMode: FilterMatchMode;
  sorts: ReportSortRule[];
  dateColumnKey?: string;
  createdAt: string;
  updatedAt: string;
}
