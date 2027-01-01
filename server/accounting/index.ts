import type sql from 'mssql';
import type { ErrorLogService } from '../errorLogService.ts';
import {
  AccountingPostingEngine,
  MssqlAccountingVoucherPersister,
} from './accountingPostingEngine.ts';
import { MssqlAccountingSourceRefStore } from './accountingSourceRefStore.ts';

export * from './postingTypes.ts';
export * from './postingRules.ts';
export * from './accountingSourceRefStore.ts';
export * from './accountingPostingEngine.ts';
export * from './inventoryCostingEngine.ts';
export * from './configManagementService.ts';
export * from './finalizationService.ts';
export * from './advancedControlService.ts';

export function createDefaultAccountingPostingEngine(params: {
  getPool: () => sql.ConnectionPool | null;
  sqlLib: typeof sql;
  errorLogService?: ErrorLogService;
}): AccountingPostingEngine {
  return new AccountingPostingEngine({
    sourceRefStore: new MssqlAccountingSourceRefStore(params.getPool, params.sqlLib),
    persister: new MssqlAccountingVoucherPersister(params.getPool, params.sqlLib),
    errorLogger: params.errorLogService
      ? {
          async logError(entry) {
            await params.errorLogService!.recordError(
              {
                code: 'UNKNOWN_ERROR',
                stage: entry.stage,
                cause: entry.cause,
                userId: entry.userId ?? undefined,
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
