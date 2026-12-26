import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type sql from 'mssql';
import { resolveMizanConfigDir } from './sqlConfigStore.ts';
import {
  ALL_MIZAN_ERROR_CODES,
  MIZAN_ERROR_CATALOG,
  type MizanErrorCode,
  type MizanStructuredError,
  redactSensitiveText,
} from '../shared/mizanErrors.ts';

export type ErrorLogSource = 'server' | 'client';
export type ErrorPersistenceTarget = 'sql' | 'file';

export interface PersistedErrorLogRecord {
  id: string;
  code: MizanErrorCode;
  displayCode: string;
  title: string;
  stage: string;
  cause: string;
  steps: string[];
  technicalDetail: string;
  source: ErrorLogSource;
  persistedTo: ErrorPersistenceTarget;
  occurredAt: string;
  userId?: string;
  userName?: string;
  clientId?: string;
  documentId?: string;
  operationId?: string;
}

export interface ErrorLogSqlAdapter {
  isConnected(): boolean;
  insertErrorLog(record: Omit<PersistedErrorLogRecord, 'persistedTo'>): Promise<void>;
  listErrorLogs(limit: number): Promise<Array<Omit<PersistedErrorLogRecord, 'persistedTo'>>>;
}

export interface ErrorLogServiceOptions {
  sqlAdapter?: ErrorLogSqlAdapter;
  getPool?: () => sql.ConnectionPool | null;
  sqlLib?: typeof sql;
  configDir?: string;
}

function sanitizeOptionalField(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = redactSensitiveText(value).slice(0, maxLen).trim();
  return cleaned || undefined;
}

function normalizeErrorRecord(
  raw: Partial<MizanStructuredError> & { source?: ErrorLogSource },
  source: ErrorLogSource
): Omit<PersistedErrorLogRecord, 'persistedTo'> {
  const candidateCode = String(raw.code || 'UNKNOWN_ERROR') as MizanErrorCode;
  const code: MizanErrorCode = ALL_MIZAN_ERROR_CODES.includes(candidateCode)
    ? candidateCode
    : 'UNKNOWN_ERROR';
  const entry = MIZAN_ERROR_CATALOG[code];

  const rawId = typeof raw.id === 'string' ? raw.id.trim().replace(/[^a-zA-Z0-9_-]/g, '') : '';
  const id = (rawId || `err-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`).slice(0, 64);

  const occurredAtCandidate = typeof raw.occurredAt === 'string' ? Date.parse(raw.occurredAt) : NaN;
  const occurredAt = Number.isFinite(occurredAtCandidate)
    ? new Date(occurredAtCandidate).toISOString()
    : new Date().toISOString();

  return {
    id,
    code,
    displayCode: entry.displayCode,
    title: entry.title,
    stage: redactSensitiveText(raw.stage || entry.defaultStage).slice(0, 120) || entry.defaultStage,
    cause: redactSensitiveText(raw.cause || entry.cause).slice(0, 500) || entry.cause,
    steps: [...entry.steps],
    technicalDetail: redactSensitiveText(raw.technicalDetail || entry.title).slice(0, 1000),
    source: source === 'client' ? 'client' : 'server',
    occurredAt,
    userId: sanitizeOptionalField(raw.userId, 64),
    userName: sanitizeOptionalField(raw.userName, 160),
    clientId: sanitizeOptionalField(raw.clientId, 100),
    documentId: sanitizeOptionalField(raw.documentId, 120),
    operationId: sanitizeOptionalField(raw.operationId, 120),
  };
}

class MssqlErrorLogAdapter implements ErrorLogSqlAdapter {
  private getPool: () => sql.ConnectionPool | null;
  private sqlLib: typeof sql;

  constructor(getPool: () => sql.ConnectionPool | null, sqlLib: typeof sql) {
    this.getPool = getPool;
    this.sqlLib = sqlLib;
  }

  isConnected(): boolean {
    const pool = this.getPool();
    return Boolean(pool && pool.connected);
  }

  private async runInsert(
    pool: sql.ConnectionPool,
    record: Omit<PersistedErrorLogRecord, 'persistedTo'>,
    userIdOverride: string | null
  ): Promise<void> {
    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), record.id);
    req.input('error_code', this.sqlLib.NVarChar(40), record.code);
    req.input('display_code', this.sqlLib.NVarChar(24), record.displayCode);
    req.input('stage', this.sqlLib.NVarChar(120), record.stage);
    req.input('cause', this.sqlLib.NVarChar(500), record.cause);
    req.input('technical_detail', this.sqlLib.NVarChar(1000), record.technicalDetail || null);
    req.input('source', this.sqlLib.NVarChar(24), record.source);
    req.input('user_id', this.sqlLib.NVarChar(64), userIdOverride);
    req.input('user_name', this.sqlLib.NVarChar(160), record.userName ?? null);
    req.input('client_id', this.sqlLib.NVarChar(100), record.clientId ?? null);
    req.input('document_id', this.sqlLib.NVarChar(120), record.documentId ?? null);
    req.input('operation_id', this.sqlLib.NVarChar(120), record.operationId ?? null);
    req.input('created_at', this.sqlLib.DateTime2, new Date(record.occurredAt));

    await req.query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.error_logs WHERE id = @id)
        INSERT INTO dbo.error_logs (
          id, error_code, display_code, stage, cause, technical_detail,
          source, user_id, user_name, client_id, document_id, operation_id, created_at
        )
        VALUES (
          @id, @error_code, @display_code, @stage, @cause, @technical_detail,
          @source, @user_id, @user_name, @client_id, @document_id, @operation_id, @created_at
        );
    `);
  }

  async insertErrorLog(record: Omit<PersistedErrorLogRecord, 'persistedTo'>): Promise<void> {
    const pool = this.getPool();
    if (!pool || !pool.connected) {
      throw new Error('SQL Server disconnected');
    }
    try {
      await this.runInsert(pool, record, record.userId ?? null);
    } catch (err) {
      // If FK_error_logs_user rejects a stale/unknown user_id, preserve the log with null FK and user_name intact
      const errNum = (err as { number?: number; originalError?: { number?: number } })?.number
        ?? (err as { originalError?: { number?: number } })?.originalError?.number;
      if (record.userId && errNum === 547) {
        await this.runInsert(pool, record, null);
        return;
      }
      throw err;
    }
  }

  async listErrorLogs(limit: number): Promise<Array<Omit<PersistedErrorLogRecord, 'persistedTo'>>> {
    const pool = this.getPool();
    if (!pool || !pool.connected) return [];
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit) || 100));
    const req = pool.request();
    req.input('limit', this.sqlLib.Int, safeLimit);
    const res = await req.query(`
      SELECT TOP (@limit)
        id, error_code, display_code, stage, cause, technical_detail,
        source, user_id, user_name, client_id, document_id, operation_id, created_at
      FROM dbo.error_logs
      ORDER BY created_at DESC;
    `);

    return (res.recordset as Array<Record<string, unknown>>).map((row) => {
      const codeRaw = String(row.error_code || 'UNKNOWN_ERROR') as MizanErrorCode;
      const code: MizanErrorCode = ALL_MIZAN_ERROR_CODES.includes(codeRaw)
        ? codeRaw
        : 'UNKNOWN_ERROR';
      const entry = MIZAN_ERROR_CATALOG[code];
      return {
        id: String(row.id),
        code,
        displayCode: String(row.display_code || entry.displayCode),
        title: entry.title,
        stage: String(row.stage || entry.defaultStage),
        cause: String(row.cause || entry.cause),
        steps: [...entry.steps],
        technicalDetail: redactSensitiveText(row.technical_detail || ''),
        source: row.source === 'client' ? 'client' : 'server',
        occurredAt:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : String(row.created_at || new Date().toISOString()),
        userId: row.user_id ? String(row.user_id) : undefined,
        userName: row.user_name ? String(row.user_name) : undefined,
        clientId: row.client_id ? String(row.client_id) : undefined,
        documentId: row.document_id ? String(row.document_id) : undefined,
        operationId: row.operation_id ? String(row.operation_id) : undefined,
      };
    });
  }
}

export class ErrorLogService {
  private sqlAdapter?: ErrorLogSqlAdapter;
  private configDir: string;
  private fallbackDir: string;
  private fallbackFilePath: string;

  constructor(options: ErrorLogServiceOptions = {}) {
    this.configDir = resolveMizanConfigDir(options.configDir);
    this.fallbackDir = path.resolve(path.join(this.configDir, 'logs'));
    this.fallbackFilePath = path.resolve(path.join(this.fallbackDir, 'error-fallback.jsonl'));

    if (!this.fallbackFilePath.startsWith(this.fallbackDir + path.sep)) {
      throw new Error('مسیر فایل گزارش خطا نامعتبر است.');
    }

    if (options.sqlAdapter) {
      this.sqlAdapter = options.sqlAdapter;
    } else if (options.getPool && options.sqlLib) {
      this.sqlAdapter = new MssqlErrorLogAdapter(options.getPool, options.sqlLib);
    }
  }

  getFallbackFilePath(): string {
    return this.fallbackFilePath;
  }

  private ensureFallbackDir(): void {
    fs.mkdirSync(this.fallbackDir, { recursive: true, mode: 0o700 });
  }

  private appendFallbackRecord(record: Omit<PersistedErrorLogRecord, 'persistedTo'>): void {
    this.ensureFallbackDir();
    // Re-redact strictly before writing to disk
    const safeLine = JSON.stringify({
      id: record.id,
      code: record.code,
      displayCode: record.displayCode,
      title: record.title,
      stage: redactSensitiveText(record.stage),
      cause: redactSensitiveText(record.cause),
      technicalDetail: redactSensitiveText(record.technicalDetail),
      source: record.source,
      occurredAt: record.occurredAt,
      userId: record.userId ? redactSensitiveText(record.userId) : undefined,
      userName: record.userName ? redactSensitiveText(record.userName) : undefined,
      clientId: record.clientId ? redactSensitiveText(record.clientId) : undefined,
      documentId: record.documentId ? redactSensitiveText(record.documentId) : undefined,
      operationId: record.operationId ? redactSensitiveText(record.operationId) : undefined,
    });
    fs.appendFileSync(this.fallbackFilePath, safeLine + '\n', {
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  private readFallbackRecords(): Array<Omit<PersistedErrorLogRecord, 'persistedTo'>> {
    if (!fs.existsSync(this.fallbackFilePath)) return [];
    try {
      const content = fs.readFileSync(this.fallbackFilePath, 'utf8');
      const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const records: Array<Omit<PersistedErrorLogRecord, 'persistedTo'>> = [];
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as Partial<PersistedErrorLogRecord>;
          records.push(
            normalizeErrorRecord(parsed, parsed.source === 'client' ? 'client' : 'server')
          );
        } catch {
          // Skip malformed partial lines without crashing
        }
      }
      return records;
    } catch {
      return [];
    }
  }

  private writeFallbackRecords(records: Array<Omit<PersistedErrorLogRecord, 'persistedTo'>>): void {
    if (records.length === 0) {
      if (fs.existsSync(this.fallbackFilePath)) {
        fs.rmSync(this.fallbackFilePath, { force: true });
      }
      return;
    }
    this.ensureFallbackDir();
    const tmpPath = `${this.fallbackFilePath}.tmp`;
    const body =
      records
        .map((r) =>
          JSON.stringify({
            id: r.id,
            code: r.code,
            displayCode: r.displayCode,
            title: r.title,
            stage: redactSensitiveText(r.stage),
            cause: redactSensitiveText(r.cause),
            technicalDetail: redactSensitiveText(r.technicalDetail),
            source: r.source,
            occurredAt: r.occurredAt,
            userId: r.userId ? redactSensitiveText(r.userId) : undefined,
            userName: r.userName ? redactSensitiveText(r.userName) : undefined,
            clientId: r.clientId ? redactSensitiveText(r.clientId) : undefined,
            documentId: r.documentId ? redactSensitiveText(r.documentId) : undefined,
            operationId: r.operationId ? redactSensitiveText(r.operationId) : undefined,
          })
        )
        .join('\n') + '\n';
    fs.writeFileSync(tmpPath, body, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.fallbackFilePath);
  }

  async recordError(
    error: Partial<MizanStructuredError>,
    source: ErrorLogSource = 'server'
  ): Promise<{ ok: true; id: string; persistedTo: ErrorPersistenceTarget }> {
    const normalized = normalizeErrorRecord(error, source);

    if (this.sqlAdapter?.isConnected()) {
      try {
        await this.sqlAdapter.insertErrorLog(normalized);
        return { ok: true, id: normalized.id, persistedTo: 'sql' };
      } catch {
        // Fall through to temporary file log whenever SQL insert fails
      }
    }

    this.appendFallbackRecord(normalized);
    return { ok: true, id: normalized.id, persistedTo: 'file' };
  }

  countFallbackEntries(): number {
    return this.readFallbackRecords().length;
  }

  async listRecentErrors(limit = 100): Promise<{
    logs: PersistedErrorLogRecord[];
    fallbackCount: number;
  }> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit) || 100));
    const fallbackEntries = this.readFallbackRecords().map((r) => ({
      ...r,
      persistedTo: 'file' as const,
    }));

    let sqlEntries: PersistedErrorLogRecord[] = [];
    if (this.sqlAdapter?.isConnected()) {
      try {
        const rows = await this.sqlAdapter.listErrorLogs(safeLimit);
        sqlEntries = rows.map((r) => ({
          ...r,
          persistedTo: 'sql' as const,
        }));
      } catch {
        sqlEntries = [];
      }
    }

    // Deduplicate by id (prefer SQL record if already flushed)
    const byId = new Map<string, PersistedErrorLogRecord>();
    for (const r of fallbackEntries) {
      byId.set(r.id, r);
    }
    for (const r of sqlEntries) {
      byId.set(r.id, r);
    }

    const merged = Array.from(byId.values())
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .slice(0, safeLimit);

    return {
      logs: merged,
      fallbackCount: fallbackEntries.length,
    };
  }

  async flushFallbackToSql(): Promise<{
    ok: boolean;
    flushed: number;
    remaining: number;
    error?: string;
  }> {
    const entries = this.readFallbackRecords();
    if (entries.length === 0) {
      return { ok: true, flushed: 0, remaining: 0 };
    }
    if (!this.sqlAdapter?.isConnected()) {
      return {
        ok: false,
        flushed: 0,
        remaining: entries.length,
        error: 'اتصال SQL Server برقرار نیست؛ گزارش‌های خطا موقتاً در فایل نگهداری می‌شوند.',
      };
    }

    const remaining: Array<Omit<PersistedErrorLogRecord, 'persistedTo'>> = [];
    let flushed = 0;

    for (const rec of entries) {
      try {
        await this.sqlAdapter.insertErrorLog(rec);
        flushed += 1;
      } catch {
        remaining.push(rec);
      }
    }

    this.writeFallbackRecords(remaining);
    return {
      ok: remaining.length === 0,
      flushed,
      remaining: remaining.length,
      ...(remaining.length > 0
        ? { error: `${remaining.length} رکورد خطا به دلیل خطای SQL در فایل موقت باقی ماند.` }
        : {}),
    };
  }
}
