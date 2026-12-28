import {
  SQL_COLLECTION_TABLES,
  SQL_SINGLETON_KEYS,
  type SqlBatchChange,
  type SqlConnectionStatus,
  type SqlDiagnosticError,
} from '../../shared/sqlSchema';
import type { StoreState } from '../types/store';
import { getAuthHeaders } from './sqlApiClient';
import { recordTableSavesBatch } from './systemDiagnostics';

const SQL_OUTBOX_KEY = 'mizan_sql_outbox_v1';
const SQL_META_KEY = 'mizan_sql_meta_v1';

export const SQL_STATUS_CHANGED_EVENT = 'mizan:sql-status-changed';

export function emitSqlStatusChanged(status: SqlConnectionStatus): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<SqlConnectionStatus>(SQL_STATUS_CHANGED_EVENT, { detail: status }));
}

export interface SqlSyncMeta {
  lastSyncAt: string | null;
  recordsSyncedTotal: number;
  lastError: string | null;
}

export interface SqlSyncSnapshot {
  connected: boolean;
  engine?: SqlConnectionStatus['engine'];
  serverName?: string;
  databaseName?: string;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  recordsSyncedTotal: number;
}

function hashQuick(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36) + ':' + str.length.toString(36);
}

function loadOutboxMap(): Record<string, SqlBatchChange> {
  try {
    const raw = localStorage.getItem(SQL_OUTBOX_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SqlBatchChange>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveOutboxMap(map: Record<string, SqlBatchChange>): void {
  try {
    localStorage.setItem(SQL_OUTBOX_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota failures; local store save diagnostics already alert the user
  }
}

function loadMeta(): SqlSyncMeta {
  try {
    const raw = localStorage.getItem(SQL_META_KEY);
    if (!raw) return { lastSyncAt: null, recordsSyncedTotal: 0, lastError: null };
    const p = JSON.parse(raw) as Partial<SqlSyncMeta>;
    return {
      lastSyncAt: typeof p.lastSyncAt === 'string' ? p.lastSyncAt : null,
      recordsSyncedTotal: Number(p.recordsSyncedTotal) || 0,
      lastError: typeof p.lastError === 'string' ? p.lastError : null,
    };
  } catch {
    return { lastSyncAt: null, recordsSyncedTotal: 0, lastError: null };
  }
}

function saveMeta(meta: SqlSyncMeta): void {
  try {
    localStorage.setItem(SQL_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

export function getSqlSyncMetaSnapshot(): {
  pendingCount: number;
  lastSyncAt: string | null;
  recordsSyncedTotal: number;
  lastError: string | null;
} {
  const outbox = loadOutboxMap();
  const meta = loadMeta();
  return {
    pendingCount: Object.keys(outbox).length,
    lastSyncAt: meta.lastSyncAt,
    recordsSyncedTotal: meta.recordsSyncedTotal,
    lastError: meta.lastError,
  };
}

export function clearSqlSyncError(): void {
  const meta = loadMeta();
  if (meta.lastError) {
    meta.lastError = null;
    saveMeta(meta);
  }
}

export function clearSqlOutbox(): void {
  try {
    localStorage.removeItem(SQL_OUTBOX_KEY);
  } catch {
    // ignore
  }
  clearSqlSyncError();
}

export function listSqlOutboxItems(): Array<{ key: string; change: SqlBatchChange }> {
  const outbox = loadOutboxMap();
  return Object.entries(outbox).map(([key, change]) => ({ key, change }));
}

export function buildSqlFingerprints(state: StoreState): Map<string, string> {
  const fp = new Map<string, string>();
  const raw = state as unknown as Record<string, unknown>;
  for (const def of SQL_COLLECTION_TABLES) {
    const val = raw[def.collectionKey];
    if (SQL_SINGLETON_KEYS.has(def.collectionKey) && val && typeof val === 'object' && !Array.isArray(val)) {
      fp.set(`${def.collectionKey}::main`, hashQuick(JSON.stringify(val)));
    } else if (Array.isArray(val)) {
      for (const row of val) {
        if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') {
          fp.set(`${def.collectionKey}::${row.id}`, hashQuick(JSON.stringify(row)));
        }
      }
    }
  }
  return fp;
}

export function diffStateIntoSqlOutbox(
  prevFp: Map<string, string>,
  nextState: StoreState,
  updatedBy: string
): { nextFp: Map<string, string>; queuedChanges: number } {
  const nextFp = buildSqlFingerprints(nextState);
  const outbox = loadOutboxMap();
  const raw = nextState as unknown as Record<string, unknown>;
  let queued = 0;

  // Detect upserts
  for (const def of SQL_COLLECTION_TABLES) {
    const val = raw[def.collectionKey];
    if (SQL_SINGLETON_KEYS.has(def.collectionKey) && val && typeof val === 'object' && !Array.isArray(val)) {
      const key = `${def.collectionKey}::main`;
      if (prevFp.get(key) !== nextFp.get(key)) {
        outbox[key] = {
          collectionKey: def.collectionKey,
          recordId: 'main',
          op: 'upsert',
          payload: val as Record<string, unknown>,
          updatedBy,
        };
        queued += 1;
      }
    } else if (Array.isArray(val)) {
      for (const row of val) {
        if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') {
          const key = `${def.collectionKey}::${row.id}`;
          if (prevFp.get(key) !== nextFp.get(key)) {
            outbox[key] = {
              collectionKey: def.collectionKey,
              recordId: row.id,
              op: 'upsert',
              payload: row as Record<string, unknown>,
              updatedBy,
            };
            queued += 1;
          }
        }
      }
    }
  }

  // Detect deletes
  for (const key of prevFp.keys()) {
    if (!nextFp.has(key)) {
      const sepIdx = key.indexOf('::');
      if (sepIdx <= 0) continue;
      const collectionKey = key.slice(0, sepIdx) as SqlBatchChange['collectionKey'];
      const recordId = key.slice(sepIdx + 2);
      if (!recordId || SQL_SINGLETON_KEYS.has(collectionKey)) continue;
      outbox[key] = {
        collectionKey,
        recordId,
        op: 'delete',
        updatedBy,
      };
      queued += 1;
    }
  }

  if (queued > 0) {
    saveOutboxMap(outbox);
  }
  return { nextFp, queuedChanges: queued };
}

export function enqueueFullSqlWorkspace(state: StoreState, updatedBy: string): number {
  const outbox = loadOutboxMap();
  const raw = state as unknown as Record<string, unknown>;
  let queued = 0;

  for (const def of SQL_COLLECTION_TABLES) {
    const val = raw[def.collectionKey];
    if (SQL_SINGLETON_KEYS.has(def.collectionKey) && val && typeof val === 'object' && !Array.isArray(val)) {
      outbox[`${def.collectionKey}::main`] = {
        collectionKey: def.collectionKey,
        recordId: 'main',
        op: 'upsert',
        payload: val as Record<string, unknown>,
        updatedBy,
      };
      queued += 1;
    } else if (Array.isArray(val)) {
      for (const row of val) {
        if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') {
          outbox[`${def.collectionKey}::${row.id}`] = {
            collectionKey: def.collectionKey,
            recordId: row.id,
            op: 'upsert',
            payload: row as Record<string, unknown>,
            updatedBy,
          };
          queued += 1;
        }
      }
    }
  }

  saveOutboxMap(outbox);
  return queued;
}

export async function flushSqlOutbox(options?: { keepalive?: boolean }): Promise<{
  flushed: number;
  remaining: number;
  status?: number;
  error?: string;
  diagnosis?: SqlDiagnosticError;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const count = Object.keys(loadOutboxMap()).length;
    return { flushed: 0, remaining: count, error: 'شبکه قطع است؛ تغییرات در صف ذخیره محلی SQL باقی ماند.' };
  }

  const outbox = loadOutboxMap();
  const keys = Object.keys(outbox);
  if (keys.length === 0) {
    return { flushed: 0, remaining: 0 };
  }

  const meta = loadMeta();
  let totalFlushed = 0;
  const chunkSize = 200;

  for (let i = 0; i < keys.length; i += chunkSize) {
    const chunkKeys = keys.slice(i, i + chunkSize);
    const changes = chunkKeys.map((k) => outbox[k]);
    try {
      const bodyStr = JSON.stringify({ changes });
      const canKeepalive = Boolean(options?.keepalive && bodyStr.length < 55_000);
      const resp = await fetch('/api/sql/sync', {
        method: 'POST',
        credentials: 'include',
        keepalive: canKeepalive,
        headers: getAuthHeaders(),
        body: bodyStr,
      });
      const data = (await resp.json()) as {
        ok: boolean;
        applied?: number;
        lastSyncAt?: string;
        diagnosis?: SqlDiagnosticError;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        const msg = data.diagnosis?.title || data.error || 'خطا در ذخیره خودکار اطلاعات در دیتابیس SQL';
        if (resp.status !== 401) {
          meta.lastError = msg;
          saveMeta(meta);
        }
        saveOutboxMap(outbox);
        return {
          flushed: totalFlushed,
          remaining: Object.keys(outbox).length,
          status: resp.status,
          error: msg,
          diagnosis: data.diagnosis,
        };
      }
      for (const k of chunkKeys) {
        delete outbox[k];
      }
      saveOutboxMap(outbox);
      // Record per-table SQL save audit entry for Control Room
      const byCol = new Map<string, { count: number; bytes: number; op: 'upsert' | 'delete' }>();
      for (const ch of changes) {
        const cur = byCol.get(ch.collectionKey) ?? { count: 0, bytes: 0, op: 'upsert' };
        cur.count += 1;
        cur.op = ch.op === 'delete' ? 'delete' : 'upsert';
        try {
          cur.bytes += ch.payload ? JSON.stringify(ch.payload).length * 2 : 0;
        } catch {
          // ignore
        }
        byCol.set(ch.collectionKey, cur);
      }
      if (byCol.size > 0) {
        recordTableSavesBatch(
          Array.from(byCol.entries()).map(([collectionKey, info]) => ({
            collectionKey,
            operation: info.count > 20 ? 'sync' : info.op,
            destination: 'sql' as const,
            changedCount: info.count,
            recordCount: info.count,
            bytes: info.bytes,
            operator: changes[0]?.updatedBy || 'سیستم',
          }))
        );
      }
      const appliedNow = Number(data.applied) || chunkKeys.length;
      totalFlushed += appliedNow;
      meta.lastSyncAt = data.lastSyncAt || new Date().toISOString();
      meta.recordsSyncedTotal += appliedNow;
      meta.lastError = null;
      saveMeta(meta);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'قطع ارتباط با سرور برنامه هنگام ذخیره در SQL';
      meta.lastError = msg;
      saveMeta(meta);
      saveOutboxMap(outbox);
      return {
        flushed: totalFlushed,
        remaining: Object.keys(outbox).length,
        error: msg,
      };
    }
  }

  return { flushed: totalFlushed, remaining: Object.keys(outbox).length };
}

export async function pullSqlSnapshot(): Promise<{
  ok: boolean;
  status: number;
  data?: Record<string, unknown>;
  rowCounts?: Record<string, number>;
  totalRecords: number;
  lastSyncAt?: string | null;
  error?: string;
}> {
  try {
    const resp = await fetch('/api/sql/pull', {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders(),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      data?: Record<string, unknown>;
      rowCounts?: Record<string, number>;
      totalRecords?: number;
      lastSyncAt?: string | null;
      error?: string;
      diagnosis?: SqlDiagnosticError;
    };
    if (!resp.ok || !json.ok) {
      return {
        ok: false,
        status: resp.status,
        totalRecords: 0,
        error: json.diagnosis?.title || json.error || 'خطا در بازیابی اطلاعات از دیتابیس SQL',
      };
    }
    const counts = json.rowCounts ?? {};
    const computedTotal =
      typeof json.totalRecords === 'number'
        ? json.totalRecords
        : Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
    if (json.lastSyncAt) {
      const meta = loadMeta();
      meta.lastSyncAt = json.lastSyncAt;
      meta.lastError = null;
      saveMeta(meta);
    }
    return {
      ok: true,
      status: resp.status,
      data: json.data ?? {},
      rowCounts: counts,
      totalRecords: computedTotal,
      lastSyncAt: json.lastSyncAt ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      totalRecords: 0,
      error: err instanceof Error ? err.message : 'قطع ارتباط با سرور هنگام خواندن اطلاعات از SQL',
    };
  }
}
