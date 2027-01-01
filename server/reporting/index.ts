import type sql from 'mssql';
import type { ErrorLogService } from '../errorLogService.ts';
import { BUILT_IN_SERVER_REPORTS } from './builtInReports.ts';
import { MssqlReportDataProvider } from './reportDataProvider.ts';
import { ReportEngine } from './reportEngine.ts';
import { ReportRegistry } from './reportRegistry.ts';

export * from './reportTypes.ts';
export * from './reportPermissionService.ts';
export * from './reportValidationEngine.ts';
export * from './reportFilterEngine.ts';
export * from './reportCalculationEngine.ts';
export * from './reportQueryService.ts';
export * from './reportRegistry.ts';
export * from './reportDataProvider.ts';
export * from './reportEngine.ts';
export { BUILT_IN_SERVER_REPORTS } from './builtInReports.ts';

export function createDefaultReportEngine(params: {
  getPool: () => sql.ConnectionPool | null;
  sqlLib: typeof sql;
  errorLogService?: ErrorLogService;
}): ReportEngine {
  const registry = new ReportRegistry();
  registry.registerAll(BUILT_IN_SERVER_REPORTS);

  const provider = new MssqlReportDataProvider(params.getPool, params.sqlLib, {
    maxConcurrent: 8,
    maxConcurrentHeavy: 2,
    defaultTimeoutMs: 15_000,
    defaultMaxRows: 10_000,
  });

  return new ReportEngine({
    registry,
    provider,
    errorLogger: params.errorLogService
      ? {
          async log(entry) {
            await params.errorLogService!.recordError(
              {
                code: entry.code,
                stage: entry.stage,
                cause: entry.cause,
                technicalDetail: entry.technicalDetail,
                userId: entry.userId,
                userName: entry.userName,
                documentId: entry.documentId,
              },
              'server'
            );
          },
        }
      : undefined,
  });
}
