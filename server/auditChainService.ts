import crypto from 'node:crypto';

/**
 * Tamper-evident SHA-256 hash-chained Audit Log service (Rules 7, 13, 16, 20).
 *
 * - Redacts sensitive fields (passwords, tokens, secrets, connection strings) from before/after JSON.
 * - Chains each record deterministically to the previous record's hash.
 * - Verifies full chain integrity to detect any unauthorized edit, delete, or reorder.
 */

export const GENESIS_AUDIT_HASH = '0'.repeat(64);

const SENSITIVE_KEY_PATTERN = /(password|passwd|secret|token|apikey|api_key|connectionstring|connection_string|encrypted|salt|hash|authorization)/i;

export interface ChainedAuditInput {
  companyId?: string | null;
  branchId?: string | null;
  actorUserId?: string | null;
  clientId?: string | null;
  correlationId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  ipAddress?: string | null;
  before?: unknown;
  after?: unknown;
  createdAt?: string;
}

export interface ChainedAuditRecord {
  companyId: string | null;
  branchId: string | null;
  actorUserId: string | null;
  clientId: string | null;
  correlationId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  ipAddress: string | null;
  beforeJson: string | null;
  afterJson: string | null;
  createdAt: string;
  prevHash: string;
  entryHash: string;
}

function sanitizeValueForAudit(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 200).map((item) => sanitizeValueForAudit(item, depth + 1));
  }
  const src = value as Record<string, unknown>;
  const sortedKeys = Object.keys(src).sort();
  const out: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = sanitizeValueForAudit(src[key], depth + 1);
    }
  }
  return out;
}

export function canonicalAuditJson(value: unknown): string | null {
  if (value === undefined) return null;
  return JSON.stringify(sanitizeValueForAudit(value));
}

export function computeAuditEntryHash(
  record: Omit<ChainedAuditRecord, 'entryHash'>
): string {
  const canonicalPayload = JSON.stringify([
    record.prevHash,
    record.createdAt,
    record.companyId,
    record.branchId,
    record.actorUserId,
    record.clientId,
    record.correlationId,
    record.action,
    record.entityType,
    record.entityId,
    record.summary,
    record.ipAddress,
    record.beforeJson,
    record.afterJson,
  ]);
  return crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

export function buildChainedAuditRecord(
  input: ChainedAuditInput,
  prevHash: string = GENESIS_AUDIT_HASH
): ChainedAuditRecord {
  const base: Omit<ChainedAuditRecord, 'entryHash'> = {
    companyId: input.companyId ?? null,
    branchId: input.branchId ?? null,
    actorUserId: input.actorUserId ?? null,
    clientId: input.clientId ?? null,
    correlationId: input.correlationId ?? null,
    action: String(input.action || '').trim().slice(0, 80),
    entityType: String(input.entityType || '').trim().slice(0, 64),
    entityId: input.entityId ?? null,
    summary: String(input.summary || '').trim().slice(0, 500),
    ipAddress: input.ipAddress ?? null,
    beforeJson: canonicalAuditJson(input.before),
    afterJson: canonicalAuditJson(input.after),
    createdAt: input.createdAt || new Date().toISOString(),
    prevHash: prevHash && /^[0-9a-f]{64}$/i.test(prevHash) ? prevHash.toLowerCase() : GENESIS_AUDIT_HASH,
  };
  return {
    ...base,
    entryHash: computeAuditEntryHash(base),
  };
}

export interface AuditChainVerificationResult {
  ok: boolean;
  checkedCount: number;
  brokenAtIndex?: number;
  reason?: 'PREV_HASH_MISMATCH' | 'ENTRY_HASH_MISMATCH';
}

export function verifyAuditChain(
  records: ChainedAuditRecord[],
  expectedInitialPrevHash: string = GENESIS_AUDIT_HASH
): AuditChainVerificationResult {
  let expectedPrev = expectedInitialPrevHash.toLowerCase();
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if ((rec.prevHash || '').toLowerCase() !== expectedPrev) {
      return {
        ok: false,
        checkedCount: i,
        brokenAtIndex: i,
        reason: 'PREV_HASH_MISMATCH',
      };
    }
    const { entryHash, ...base } = rec;
    const recomputed = computeAuditEntryHash(base);
    if ((entryHash || '').toLowerCase() !== recomputed) {
      return {
        ok: false,
        checkedCount: i,
        brokenAtIndex: i,
        reason: 'ENTRY_HASH_MISMATCH',
      };
    }
    expectedPrev = entryHash.toLowerCase();
  }
  return { ok: true, checkedCount: records.length };
}
