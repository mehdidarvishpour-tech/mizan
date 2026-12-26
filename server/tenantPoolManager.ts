import {
  authorizeCompanyBranchScope,
  type TenantAuthorizationContext,
} from '../shared/accountingInvariants.ts';
import {
  type CompanyDatabaseConnectionSpec,
  validateCompanyDbSpec,
} from './masterRegistry.ts';

/**
 * Abstract pool interface so TenantPoolManager can be unit-tested cleanly
 * without requiring a live SQL Server instance in CI.
 */
export interface ManagedTenantPool {
  readonly databaseName: string;
  readonly companyId: string;
  close(): Promise<void>;
}

export interface TenantPoolFactory<TPool extends ManagedTenantPool> {
  createAndConnect(spec: CompanyDatabaseConnectionSpec): Promise<TPool>;
}

export interface TenantSpecResolver {
  getCompanyDbSpec(companyId: string): Promise<CompanyDatabaseConnectionSpec | null>;
}

/**
 * Isolated per-company SQL Server Connection Pool Manager.
 *
 * Guarantees (Rule 9 & Rule 19):
 * - Every pool lookup strictly enforces company + branch authorization FIRST.
 * - One independent pool cache entry per companyId — never shares database context across tenants.
 * - Validates DB spec strictly (blocks `sa`, system DBs, invalid identifiers).
 */
export class TenantPoolManager<TPool extends ManagedTenantPool> {
  private resolver: TenantSpecResolver;
  private factory: TenantPoolFactory<TPool>;
  private pools = new Map<string, TPool>();
  private inFlight = new Map<string, Promise<TPool>>();

  constructor(params: {
    resolver: TenantSpecResolver;
    factory: TenantPoolFactory<TPool>;
  }) {
    this.resolver = params.resolver;
    this.factory = params.factory;
  }

  async getAuthorizedPool(
    authCtx: TenantAuthorizationContext,
    companyId: string,
    branchId?: string
  ): Promise<TPool> {
    const scopeCheck = authorizeCompanyBranchScope(authCtx, companyId, branchId);
    if (!scopeCheck.ok) {
      const err = new Error(scopeCheck.error) as Error & { code?: string; httpStatus?: number };
      err.code = scopeCheck.code;
      err.httpStatus = 403;
      throw err;
    }

    const existing = this.pools.get(companyId);
    if (existing) {
      return existing;
    }

    const pending = this.inFlight.get(companyId);
    if (pending) {
      return pending;
    }

    const loadPromise = (async () => {
      const spec = await this.resolver.getCompanyDbSpec(companyId);
      if (!spec) {
        const err = new Error('پیکربندی دیتابیس برای این شرکت یافت نشد.') as Error & {
          code?: string;
          httpStatus?: number;
        };
        err.code = 'COMPANY_DB_NOT_FOUND';
        err.httpStatus = 404;
        throw err;
      }
      const valid = validateCompanyDbSpec(spec);
      if (!valid.ok) {
        const err = new Error(valid.error) as Error & { code?: string; httpStatus?: number };
        err.code = 'INVALID_TENANT_DB_SPEC';
        err.httpStatus = 400;
        throw err;
      }
      const pool = await this.factory.createAndConnect(spec);
      this.pools.set(companyId, pool);
      return pool;
    })().finally(() => {
      this.inFlight.delete(companyId);
    });

    this.inFlight.set(companyId, loadPromise);
    return loadPromise;
  }

  hasCachedPool(companyId: string): boolean {
    return this.pools.has(companyId);
  }

  listCachedCompanyIds(): string[] {
    return Array.from(this.pools.keys());
  }

  async evictCompany(companyId: string): Promise<void> {
    const pool = this.pools.get(companyId);
    if (!pool) return;
    this.pools.delete(companyId);
    await pool.close().catch(() => undefined);
  }

  async closeAll(): Promise<void> {
    const all = Array.from(this.pools.values());
    this.pools.clear();
    await Promise.all(all.map((p) => p.close().catch(() => undefined)));
  }
}
