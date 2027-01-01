import crypto from 'node:crypto';
import type sql from 'mssql';
import type {
  AccountingSourceReferenceRecord,
  PostingStatus,
  SourceModule,
} from './postingTypes.ts';

export interface AccountingSourceRefStore {
  get(
    sourceModule: SourceModule,
    sourceDocumentId: string,
    ruleVersion: string
  ): Promise<AccountingSourceReferenceRecord | null>;
  upsertPending(params: {
    sourceModule: SourceModule;
    sourceDocumentId: string;
    ruleVersion: string;
    companyId?: string | null;
    branchId?: string | null;
    postingDate?: string | null;
  }): Promise<AccountingSourceReferenceRecord>;
  markPosted(params: {
    id: string;
    accountingDocumentId: string;
    postingDate: string;
  }): Promise<AccountingSourceReferenceRecord>;
  markFailed(params: {
    id: string;
    errorMessage: string;
  }): Promise<AccountingSourceReferenceRecord>;
  markReversed(params: {
    id: string;
    reversingDocumentId?: string | null;
    reason: string;
  }): Promise<AccountingSourceReferenceRecord>;
  list(filters?: {
    sourceModule?: SourceModule;
    postingStatus?: PostingStatus;
    companyId?: string;
    limit?: number;
  }): Promise<AccountingSourceReferenceRecord[]>;
}

function makeKey(sourceModule: SourceModule, sourceDocumentId: string, ruleVersion: string): string {
  return `${sourceModule}::${sourceDocumentId}::${ruleVersion}`;
}

/**
 * In-memory AccountingSourceReferences store for unit tests & offline dry-runs.
 */
export class InMemoryAccountingSourceRefStore implements AccountingSourceRefStore {
  private byKey = new Map<string, AccountingSourceReferenceRecord>();
  private byId = new Map<string, AccountingSourceReferenceRecord>();

  async get(
    sourceModule: SourceModule,
    sourceDocumentId: string,
    ruleVersion: string
  ): Promise<AccountingSourceReferenceRecord | null> {
    return this.byKey.get(makeKey(sourceModule, sourceDocumentId, ruleVersion)) ?? null;
  }

  async upsertPending(params: {
    sourceModule: SourceModule;
    sourceDocumentId: string;
    ruleVersion: string;
    companyId?: string | null;
    branchId?: string | null;
    postingDate?: string | null;
  }): Promise<AccountingSourceReferenceRecord> {
    const key = makeKey(params.sourceModule, params.sourceDocumentId, params.ruleVersion);
    const now = new Date().toISOString();
    const existing = this.byKey.get(key);
    if (existing) {
      const updated: AccountingSourceReferenceRecord = {
        ...existing,
        PostingStatus: 'pending_posting',
        PostingDate: params.postingDate ?? existing.PostingDate,
        CompanyID: params.companyId ?? existing.CompanyID,
        BranchID: params.branchId ?? existing.BranchID,
        ErrorMessage: null,
        updatedAt: now,
      };
      this.byKey.set(key, updated);
      this.byId.set(updated.id, updated);
      return updated;
    }
    const created: AccountingSourceReferenceRecord = {
      id: `asr-${crypto.randomBytes(6).toString('hex')}`,
      SourceModule: params.sourceModule,
      SourceDocumentID: params.sourceDocumentId,
      AccountingDocumentID: null,
      CompanyID: params.companyId ?? null,
      BranchID: params.branchId ?? null,
      PostingStatus: 'pending_posting',
      PostingDate: params.postingDate ?? null,
      RuleVersion: params.ruleVersion,
      RetryCount: 0,
      ErrorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    this.byKey.set(key, created);
    this.byId.set(created.id, created);
    return created;
  }

  async markPosted(params: {
    id: string;
    accountingDocumentId: string;
    postingDate: string;
  }): Promise<AccountingSourceReferenceRecord> {
    const existing = this.byId.get(params.id);
    if (!existing) throw new Error('AccountingSourceReference record not found');
    const updated: AccountingSourceReferenceRecord = {
      ...existing,
      AccountingDocumentID: params.accountingDocumentId,
      PostingStatus: 'posted',
      PostingDate: params.postingDate,
      ErrorMessage: null,
      updatedAt: new Date().toISOString(),
    };
    this.byKey.set(makeKey(updated.SourceModule, updated.SourceDocumentID, updated.RuleVersion), updated);
    this.byId.set(updated.id, updated);
    return updated;
  }

  async markFailed(params: {
    id: string;
    errorMessage: string;
  }): Promise<AccountingSourceReferenceRecord> {
    const existing = this.byId.get(params.id);
    if (!existing) throw new Error('AccountingSourceReference record not found');
    const updated: AccountingSourceReferenceRecord = {
      ...existing,
      PostingStatus: 'failed',
      RetryCount: existing.RetryCount + 1,
      ErrorMessage: params.errorMessage.slice(0, 1000),
      updatedAt: new Date().toISOString(),
    };
    this.byKey.set(makeKey(updated.SourceModule, updated.SourceDocumentID, updated.RuleVersion), updated);
    this.byId.set(updated.id, updated);
    return updated;
  }

  async markReversed(params: {
    id: string;
    reversingDocumentId?: string | null;
    reason: string;
  }): Promise<AccountingSourceReferenceRecord> {
    const existing = this.byId.get(params.id);
    if (!existing) throw new Error('AccountingSourceReference record not found');
    const updated: AccountingSourceReferenceRecord = {
      ...existing,
      PostingStatus: 'reversed',
      ErrorMessage: params.reason ? `معکوس‌شده: ${params.reason}`.slice(0, 1000) : null,
      updatedAt: new Date().toISOString(),
    };
    this.byKey.set(makeKey(updated.SourceModule, updated.SourceDocumentID, updated.RuleVersion), updated);
    this.byId.set(updated.id, updated);
    return updated;
  }

  async list(filters?: {
    sourceModule?: SourceModule;
    postingStatus?: PostingStatus;
    companyId?: string;
    limit?: number;
  }): Promise<AccountingSourceReferenceRecord[]> {
    let items = Array.from(this.byId.values());
    if (filters?.sourceModule) {
      items = items.filter((i) => i.SourceModule === filters.sourceModule);
    }
    if (filters?.postingStatus) {
      items = items.filter((i) => i.PostingStatus === filters.postingStatus);
    }
    if (filters?.companyId) {
      items = items.filter((i) => i.CompanyID === filters.companyId);
    }
    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return items.slice(0, filters?.limit ?? 200);
  }
}

function mapSqlRow(r: Record<string, unknown>): AccountingSourceReferenceRecord {
  const toIso = (v: unknown) =>
    v instanceof Date ? v.toISOString() : v ? String(v) : new Date().toISOString();
  const toDateOnly = (v: unknown) => {
    if (!v) return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v).slice(0, 10);
  };
  return {
    id: String(r.id),
    SourceModule: String(r.SourceModule) as SourceModule,
    SourceDocumentID: String(r.SourceDocumentID),
    AccountingDocumentID: r.AccountingDocumentID ? String(r.AccountingDocumentID) : null,
    CompanyID: r.CompanyID ? String(r.CompanyID) : null,
    BranchID: r.BranchID ? String(r.BranchID) : null,
    PostingStatus: String(r.PostingStatus) as PostingStatus,
    PostingDate: toDateOnly(r.PostingDate),
    RuleVersion: String(r.RuleVersion),
    RetryCount: Number(r.RetryCount ?? 0),
    ErrorMessage: r.ErrorMessage ? String(r.ErrorMessage) : null,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
}

/**
 * Parameterized MSSQL store backed by dbo.AccountingSourceReferences (Migration v9).
 */
export class MssqlAccountingSourceRefStore implements AccountingSourceRefStore {
  private getPool: () => sql.ConnectionPool | null;
  private sqlLib: typeof sql;

  constructor(getPool: () => sql.ConnectionPool | null, sqlLib: typeof sql) {
    this.getPool = getPool;
    this.sqlLib = sqlLib;
  }

  private requirePool(): sql.ConnectionPool {
    const pool = this.getPool();
    if (!pool || !pool.connected) {
      throw new Error('اتصال SQL Server برقرار نیست.');
    }
    return pool;
  }

  async get(
    sourceModule: SourceModule,
    sourceDocumentId: string,
    ruleVersion: string
  ): Promise<AccountingSourceReferenceRecord | null> {
    const pool = this.requirePool();
    const req = pool.request();
    req.input('mod', this.sqlLib.NVarChar(40), sourceModule);
    req.input('docId', this.sqlLib.NVarChar(64), sourceDocumentId.slice(0, 64));
    req.input('rv', this.sqlLib.NVarChar(32), ruleVersion.slice(0, 32));
    const res = await req.query(`
      SELECT TOP 1 *
      FROM dbo.AccountingSourceReferences
      WHERE SourceModule = @mod AND SourceDocumentID = @docId AND RuleVersion = @rv;
    `);
    if (!res.recordset?.length) return null;
    return mapSqlRow(res.recordset[0] as Record<string, unknown>);
  }

  async upsertPending(params: {
    sourceModule: SourceModule;
    sourceDocumentId: string;
    ruleVersion: string;
    companyId?: string | null;
    branchId?: string | null;
    postingDate?: string | null;
  }): Promise<AccountingSourceReferenceRecord> {
    const pool = this.requirePool();
    const existing = await this.get(params.sourceModule, params.sourceDocumentId, params.ruleVersion);
    if (existing) {
      const req = pool.request();
      req.input('id', this.sqlLib.NVarChar(64), existing.id);
      req.input('companyId', this.sqlLib.NVarChar(64), params.companyId ?? existing.CompanyID ?? null);
      req.input('branchId', this.sqlLib.NVarChar(64), params.branchId ?? existing.BranchID ?? null);
      req.input(
        'postingDate',
        this.sqlLib.Date,
        params.postingDate ? new Date(`${params.postingDate.slice(0, 10)}T00:00:00.000Z`) : null
      );
      const res = await req.query(`
        UPDATE dbo.AccountingSourceReferences
        SET PostingStatus = N'pending_posting',
            CompanyID = @companyId,
            BranchID = @branchId,
            PostingDate = COALESCE(@postingDate, PostingDate),
            ErrorMessage = NULL,
            updated_at = SYSUTCDATETIME()
        OUTPUT INSERTED.*
        WHERE id = @id;
      `);
      return mapSqlRow(res.recordset[0] as Record<string, unknown>);
    }

    const id = `asr-${crypto.randomBytes(6).toString('hex')}`;
    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), id);
    req.input('mod', this.sqlLib.NVarChar(40), params.sourceModule);
    req.input('docId', this.sqlLib.NVarChar(64), params.sourceDocumentId.slice(0, 64));
    req.input('companyId', this.sqlLib.NVarChar(64), params.companyId ?? null);
    req.input('branchId', this.sqlLib.NVarChar(64), params.branchId ?? null);
    req.input(
      'postingDate',
      this.sqlLib.Date,
      params.postingDate ? new Date(`${params.postingDate.slice(0, 10)}T00:00:00.000Z`) : null
    );
    req.input('rv', this.sqlLib.NVarChar(32), params.ruleVersion.slice(0, 32));
    const res = await req.query(`
      INSERT INTO dbo.AccountingSourceReferences
        (id, SourceModule, SourceDocumentID, CompanyID, BranchID, PostingStatus, PostingDate, RuleVersion, RetryCount)
      OUTPUT INSERTED.*
      VALUES (@id, @mod, @docId, @companyId, @branchId, N'pending_posting', @postingDate, @rv, 0);
    `);
    return mapSqlRow(res.recordset[0] as Record<string, unknown>);
  }

  async markPosted(params: {
    id: string;
    accountingDocumentId: string;
    postingDate: string;
  }): Promise<AccountingSourceReferenceRecord> {
    const pool = this.requirePool();
    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), params.id);
    req.input('accId', this.sqlLib.NVarChar(64), params.accountingDocumentId.slice(0, 64));
    req.input('postingDate', this.sqlLib.Date, new Date(`${params.postingDate.slice(0, 10)}T00:00:00.000Z`));
    const res = await req.query(`
      UPDATE dbo.AccountingSourceReferences
      SET AccountingDocumentID = @accId,
          PostingStatus = N'posted',
          PostingDate = @postingDate,
          ErrorMessage = NULL,
          updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.*
      WHERE id = @id;
    `);
    return mapSqlRow(res.recordset[0] as Record<string, unknown>);
  }

  async markFailed(params: {
    id: string;
    errorMessage: string;
  }): Promise<AccountingSourceReferenceRecord> {
    const pool = this.requirePool();
    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), params.id);
    req.input('err', this.sqlLib.NVarChar(1000), params.errorMessage.slice(0, 1000));
    const res = await req.query(`
      UPDATE dbo.AccountingSourceReferences
      SET PostingStatus = N'failed',
          RetryCount = RetryCount + 1,
          ErrorMessage = @err,
          updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.*
      WHERE id = @id;
    `);
    return mapSqlRow(res.recordset[0] as Record<string, unknown>);
  }

  async markReversed(params: {
    id: string;
    reversingDocumentId?: string | null;
    reason: string;
  }): Promise<AccountingSourceReferenceRecord> {
    const pool = this.requirePool();
    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), params.id);
    req.input('err', this.sqlLib.NVarChar(1000), params.reason ? `معکوس‌شده: ${params.reason}`.slice(0, 1000) : null);
    const res = await req.query(`
      UPDATE dbo.AccountingSourceReferences
      SET PostingStatus = N'reversed',
          ErrorMessage = @err,
          updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.*
      WHERE id = @id;
    `);
    return mapSqlRow(res.recordset[0] as Record<string, unknown>);
  }

  async list(filters?: {
    sourceModule?: SourceModule;
    postingStatus?: PostingStatus;
    companyId?: string;
    limit?: number;
  }): Promise<AccountingSourceReferenceRecord[]> {
    const pool = this.requirePool();
    const req = pool.request();
    const clauses: string[] = [];
    if (filters?.sourceModule) {
      req.input('mod', this.sqlLib.NVarChar(40), filters.sourceModule);
      clauses.push('SourceModule = @mod');
    }
    if (filters?.postingStatus) {
      req.input('st', this.sqlLib.NVarChar(24), filters.postingStatus);
      clauses.push('PostingStatus = @st');
    }
    if (filters?.companyId) {
      req.input('cid', this.sqlLib.NVarChar(64), filters.companyId);
      clauses.push('CompanyID = @cid');
    }
    const safeLimit = Math.max(1, Math.min(500, Math.floor(filters?.limit ?? 200)));
    req.input('lim', this.sqlLib.Int, safeLimit);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await req.query(`
      SELECT TOP (@lim) *
      FROM dbo.AccountingSourceReferences
      ${whereSql}
      ORDER BY updated_at DESC;
    `);
    return (res.recordset as Array<Record<string, unknown>>).map(mapSqlRow);
  }
}
