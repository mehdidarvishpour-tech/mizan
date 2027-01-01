import type sql from 'mssql';
import { ExactFinancialReportsService, MssqlExactReportDataSource } from '../exactFinancialReportsService.ts';
import { MssqlReportQueryService, type ReportQueryServiceOptions } from './reportQueryService.ts';
import type { ReportDataProviderContract } from './reportTypes.ts';

/**
 * Production MSSQL Report Data Provider.
 * Reuses existing MssqlExactReportDataSource & ExactFinancialReportsService
 * so accounting statements have a single source of truth.
 */
export class MssqlReportDataProvider implements ReportDataProviderContract {
  private getPool: () => sql.ConnectionPool | null;
  private sqlLib: typeof sql;
  readonly queryService: MssqlReportQueryService;

  constructor(
    getPool: () => sql.ConnectionPool | null,
    sqlLib: typeof sql,
    options?: ReportQueryServiceOptions
  ) {
    this.getPool = getPool;
    this.sqlLib = sqlLib;
    this.queryService = new MssqlReportQueryService(getPool, sqlLib, options);
  }

  isSqlConnected(): boolean {
    return this.queryService.isConnected();
  }

  async runExactFinancialSummary(dateFrom?: string, dateTo?: string) {
    const pool = this.getPool();
    if (!pool || !pool.connected) return null;
    const svc = new ExactFinancialReportsService(new MssqlExactReportDataSource(pool, this.sqlLib));
    return svc.buildExactFinancialSummary({ dateFrom, dateTo });
  }

  async loadAuditRecords(limit = 500): Promise<unknown[]> {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)));
    const hasAudit = await this.queryService.tableExists('audit_logs');
    if (!hasAudit) return [];
    const hasHash = await this.queryService.columnExists('audit_logs', 'entry_hash');
    const selectSql = hasHash
      ? `SELECT TOP (@lim)
           id, actor_user_id, action, entity_type, entity_id, summary,
           ip_address, company_id, branch_id, client_id, correlation_id,
           before_json, after_json, prev_hash, entry_hash, created_at
         FROM dbo.audit_logs
         ORDER BY id ASC;`
      : `SELECT TOP (@lim)
           id, actor_user_id, action, entity_type, entity_id, summary,
           ip_address, created_at
         FROM dbo.audit_logs
         ORDER BY id ASC;`;
    const { rows } = await this.queryService.query<Record<string, unknown>>(
      selectSql,
      { lim: { type: 'int', value: safeLimit } },
      { label: 'audit_system_chain' }
    );
    return rows;
  }
}
