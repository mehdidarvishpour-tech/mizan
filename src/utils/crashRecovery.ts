/**
 * Crash-Recovery & Temporary Draft Storage Engine (framework-free)
 *
 * Keeps open workspace tab metadata and unsaved form drafts inside client-side
 * `localStorage` so that sudden power loss, browser crashes, Windows freezes,
 * or unexpected closes never discard active work.
 *
 * Security & Reliability Rules:
 * - Never persists passwords, tokens, PINs, or API secrets inside drafts.
 * - Never throws on QuotaExceededError or corrupted JSON payloads.
 * - Supports storage compaction (strips oversized binary dataUrl strings if
 *   over budget while keeping every business field intact).
 * - Pure module with injectable StorageLike for deterministic Node.js tests.
 */

export const CRASH_RECOVERY_STORAGE_KEY = 'mizan_crash_recovery_v1';
export const MAX_RECOVERY_PAYLOAD_BYTES = 1_500_000;
export const MAX_SINGLE_DRAFT_BYTES = 350_000;
export const HEARTBEAT_INTERVAL_MS = 4_000;
const MAX_DATA_URL_PRESERVE_LEN = 4_096;

const SENSITIVE_FIELD_RE =
  /^(password|passwordhash|secret|token|apikey|accesstoken|refreshtoken|pin|authorization)$/i;

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface RecoveredTabDescriptor {
  key: string;
  view: string;
  label: string;
  reportCategory?: string;
  reportId?: string;
  checkTab?: string;
  settingsTab?: string;
  settingsJumpKey?: number;
}

export interface RecoveredFormDraft<T = unknown> {
  id: string;
  userId: string;
  dbId: string;
  tabKey: string;
  view: string;
  formId: string;
  label: string;
  summary?: string;
  data: T;
  updatedAt: number;
  compacted?: boolean;
}

export interface CrashRecoveryStore {
  version: 1;
  sessionId: string;
  userId: string;
  dbId: string;
  cleanExit: boolean;
  lastHeartbeatAt: number;
  openTabs: RecoveredTabDescriptor[];
  activeTabKey: string;
  drafts: Record<string, RecoveredFormDraft>;
}

export interface RecoveryDetectionResult {
  reason: 'unclean_shutdown' | 'unsaved_drafts';
  lastHeartbeatAt: number;
  openTabs: RecoveredTabDescriptor[];
  activeTabKey: string;
  drafts: RecoveredFormDraft[];
}

export interface SaveCrashDraftInput<T = unknown> {
  userId: string;
  dbId: string;
  tabKey: string;
  view: string;
  formId: string;
  label: string;
  summary?: string;
  data: T;
  now?: number;
}

export function makeDraftStorageId(tabKey: string, formId: string): string {
  return `${tabKey}::${formId}`;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function estimateUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length * 2;
}

function generateSessionId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `sess_${Date.now()}_${rand}`;
}

function sanitizeDraftValue(
  value: unknown,
  options: { stripLargeDataUrls: boolean },
  state: { compacted: boolean },
  depth = 0
): unknown {
  if (depth > 10 || value === null || value === undefined) return value;
  const kind = typeof value;
  if (kind === 'string') {
    const str = value as string;
    if (
      options.stripLargeDataUrls &&
      str.startsWith('data:') &&
      str.length > MAX_DATA_URL_PRESERVE_LEN
    ) {
      state.compacted = true;
      return '';
    }
    return str;
  }
  if (kind === 'number' || kind === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeDraftValue(item, options, state, depth + 1));
  }
  if (kind === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_FIELD_RE.test(k)) continue;
      if (typeof v === 'function' || typeof v === 'symbol') continue;
      out[k] = sanitizeDraftValue(v, options, state, depth + 1);
    }
    return out;
  }
  return undefined;
}

export function sanitizeDraftData<T>(
  data: T,
  stripLargeDataUrls = false
): { data: T; compacted: boolean } {
  const state = { compacted: false };
  const cleaned = sanitizeDraftValue(data, { stripLargeDataUrls }, state, 0) as T;
  return { data: cleaned, compacted: state.compacted };
}

function normalizeStore(raw: unknown): CrashRecoveryStore | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) return null;
  if (typeof obj.userId !== 'string' || typeof obj.dbId !== 'string') return null;

  const openTabs: RecoveredTabDescriptor[] = Array.isArray(obj.openTabs)
    ? obj.openTabs.filter(
        (t): t is RecoveredTabDescriptor =>
          Boolean(t) &&
          typeof t === 'object' &&
          typeof (t as RecoveredTabDescriptor).key === 'string' &&
          typeof (t as RecoveredTabDescriptor).view === 'string' &&
          typeof (t as RecoveredTabDescriptor).label === 'string'
      )
    : [];

  const drafts: Record<string, RecoveredFormDraft> = {};
  if (obj.drafts && typeof obj.drafts === 'object') {
    for (const [k, val] of Object.entries(obj.drafts as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const d = val as RecoveredFormDraft;
      if (
        typeof d.tabKey === 'string' &&
        typeof d.formId === 'string' &&
        typeof d.view === 'string' &&
        typeof d.label === 'string'
      ) {
        drafts[k] = d;
      }
    }
  }

  return {
    version: 1,
    sessionId: typeof obj.sessionId === 'string' ? obj.sessionId : generateSessionId(),
    userId: obj.userId,
    dbId: obj.dbId,
    cleanExit: Boolean(obj.cleanExit),
    lastHeartbeatAt: typeof obj.lastHeartbeatAt === 'number' ? obj.lastHeartbeatAt : Date.now(),
    openTabs,
    activeTabKey: typeof obj.activeTabKey === 'string' ? obj.activeTabKey : openTabs[0]?.key ?? 'dashboard',
    drafts,
  };
}

export function readCrashRecoveryStore(storage?: StorageLike | null): CrashRecoveryStore | null {
  const target = storage ?? getDefaultStorage();
  if (!target) return null;
  try {
    const raw = target.getItem(CRASH_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return normalizeStore(parsed);
  } catch {
    return null;
  }
}

export function writeCrashRecoveryStore(
  store: CrashRecoveryStore,
  storage?: StorageLike | null
): { ok: boolean; compacted: boolean } {
  const target = storage ?? getDefaultStorage();
  if (!target) return { ok: false, compacted: false };

  let current: CrashRecoveryStore = store;
  let compacted = false;

  const trySerialize = (s: CrashRecoveryStore): string | null => {
    try {
      return JSON.stringify(s);
    } catch {
      return null;
    }
  };

  let serialized = trySerialize(current);
  if (serialized === null || estimateUtf8Bytes(serialized) > MAX_RECOVERY_PAYLOAD_BYTES) {
    // Pass 1: strip large inline dataUrl strings inside drafts
    const nextDrafts: Record<string, RecoveredFormDraft> = {};
    for (const [id, d] of Object.entries(current.drafts)) {
      const cleaned = sanitizeDraftData(d.data, true);
      nextDrafts[id] = {
        ...d,
        data: cleaned.data,
        compacted: Boolean(d.compacted || cleaned.compacted),
      };
    }
    compacted = true;
    current = { ...current, drafts: nextDrafts };
    serialized = trySerialize(current);
  }

  // Pass 2: if still over budget, drop oldest drafts until under budget
  while (serialized && estimateUtf8Bytes(serialized) > MAX_RECOVERY_PAYLOAD_BYTES) {
    const ids = Object.keys(current.drafts);
    if (ids.length === 0) break;
    ids.sort((a, b) => (current.drafts[a]?.updatedAt ?? 0) - (current.drafts[b]?.updatedAt ?? 0));
    const oldest = ids[0];
    const nextDrafts = { ...current.drafts };
    delete nextDrafts[oldest];
    compacted = true;
    current = { ...current, drafts: nextDrafts };
    serialized = trySerialize(current);
  }

  if (!serialized) return { ok: false, compacted };

  try {
    target.setItem(CRASH_RECOVERY_STORAGE_KEY, serialized);
    return { ok: true, compacted };
  } catch {
    // QuotaExceededError fallback: compact all drafts aggressively and retry
    try {
      const nextDrafts: Record<string, RecoveredFormDraft> = {};
      const entries = Object.entries(current.drafts).sort(
        (a, b) => b[1].updatedAt - a[1].updatedAt
      );
      for (const [id, d] of entries) {
        const cleaned = sanitizeDraftData(d.data, true);
        nextDrafts[id] = {
          ...d,
          data: cleaned.data,
          compacted: true,
        };
      }
      const fallbackStore: CrashRecoveryStore = { ...current, drafts: nextDrafts };
      target.setItem(CRASH_RECOVERY_STORAGE_KEY, JSON.stringify(fallbackStore));
      return { ok: true, compacted: true };
    } catch {
      // Last resort: drop oldest drafts one by one until write succeeds
      const entries = Object.entries(current.drafts).sort(
        (a, b) => b[1].updatedAt - a[1].updatedAt
      );
      for (let keep = entries.length - 1; keep >= 0; keep--) {
        try {
          const reduced: Record<string, RecoveredFormDraft> = {};
          for (let i = 0; i < keep; i++) {
            const [id, d] = entries[i];
            const cleaned = sanitizeDraftData(d.data, true);
            reduced[id] = { ...d, data: cleaned.data, compacted: true };
          }
          target.setItem(
            CRASH_RECOVERY_STORAGE_KEY,
            JSON.stringify({ ...current, drafts: reduced })
          );
          return { ok: true, compacted: true };
        } catch {
          // continue shrinking
        }
      }
      return { ok: false, compacted: true };
    }
  }
}

export function beginCrashRecoverySession(
  userId: string,
  dbId: string,
  openTabs: RecoveredTabDescriptor[],
  activeTabKey: string,
  storage?: StorageLike | null,
  now = Date.now()
): { sessionId: string; recovery: RecoveryDetectionResult | null } {
  const prev = readCrashRecoveryStore(storage);
  let recovery: RecoveryDetectionResult | null = null;

  if (prev && prev.userId === userId) {
    const matchingDrafts = Object.values(prev.drafts)
      .filter((d) => d.userId === userId && d.dbId === dbId)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    const sameDb = prev.dbId === dbId;
    const hadMultiTabsCrash = sameDb && !prev.cleanExit && prev.openTabs.length > 1;
    const hasDrafts = matchingDrafts.length > 0;

    if (hasDrafts || hadMultiTabsCrash) {
      recovery = {
        reason: prev.cleanExit ? 'unsaved_drafts' : 'unclean_shutdown',
        lastHeartbeatAt: prev.lastHeartbeatAt,
        openTabs: sameDb ? prev.openTabs : [],
        activeTabKey: sameDb ? prev.activeTabKey : activeTabKey,
        drafts: matchingDrafts,
      };
    }
  }

  const sessionId = generateSessionId();
  // Preserve existing drafts so user can review & restore them after mount.
  const preservedDrafts: Record<string, RecoveredFormDraft> = prev?.drafts ? { ...prev.drafts } : {};

  writeCrashRecoveryStore(
    {
      version: 1,
      sessionId,
      userId,
      dbId,
      cleanExit: false,
      lastHeartbeatAt: now,
      openTabs: recovery?.openTabs && recovery.openTabs.length > 0 ? recovery.openTabs : openTabs,
      activeTabKey: recovery?.activeTabKey || activeTabKey,
      drafts: preservedDrafts,
    },
    storage
  );

  return { sessionId, recovery };
}

export function heartbeatCrashSession(
  sessionId: string,
  userId: string,
  dbId: string,
  openTabs: RecoveredTabDescriptor[],
  activeTabKey: string,
  storage?: StorageLike | null,
  now = Date.now()
): void {
  const prev = readCrashRecoveryStore(storage);
  const next: CrashRecoveryStore = {
    version: 1,
    sessionId,
    userId,
    dbId,
    cleanExit: false,
    lastHeartbeatAt: now,
    openTabs,
    activeTabKey,
    drafts: prev?.drafts ? { ...prev.drafts } : {},
  };
  writeCrashRecoveryStore(next, storage);
}

export function markCrashSessionCleanExit(
  sessionId: string,
  storage?: StorageLike | null,
  now = Date.now()
): void {
  const prev = readCrashRecoveryStore(storage);
  if (!prev) return;
  if (sessionId && prev.sessionId !== sessionId) return;
  writeCrashRecoveryStore(
    {
      ...prev,
      cleanExit: true,
      lastHeartbeatAt: now,
    },
    storage
  );
}

export function saveCrashDraft<T>(
  input: SaveCrashDraftInput<T>,
  storage?: StorageLike | null
): { ok: boolean; compacted: boolean; draftId: string } {
  const draftId = makeDraftStorageId(input.tabKey, input.formId);
  const now = input.now ?? Date.now();
  const prev = readCrashRecoveryStore(storage);

  let sanitized = sanitizeDraftData(input.data, false);
  try {
    const rawSize = estimateUtf8Bytes(JSON.stringify(sanitized.data));
    if (rawSize > MAX_SINGLE_DRAFT_BYTES) {
      sanitized = sanitizeDraftData(input.data, true);
      sanitized.compacted = true;
    }
  } catch {
    sanitized = sanitizeDraftData(input.data, true);
  }

  const nextDraft: RecoveredFormDraft<T> = {
    id: draftId,
    userId: input.userId,
    dbId: input.dbId,
    tabKey: input.tabKey,
    view: input.view,
    formId: input.formId,
    label: input.label,
    summary: input.summary,
    data: sanitized.data,
    updatedAt: now,
    compacted: sanitized.compacted || undefined,
  };

  const base: CrashRecoveryStore = prev ?? {
    version: 1,
    sessionId: generateSessionId(),
    userId: input.userId,
    dbId: input.dbId,
    cleanExit: false,
    lastHeartbeatAt: now,
    openTabs: [],
    activeTabKey: input.tabKey,
    drafts: {},
  };

  const res = writeCrashRecoveryStore(
    {
      ...base,
      lastHeartbeatAt: now,
      drafts: {
        ...base.drafts,
        [draftId]: nextDraft,
      },
    },
    storage
  );

  return { ok: res.ok, compacted: res.compacted || sanitized.compacted, draftId };
}

export function removeCrashDraft(
  tabKey: string,
  formId: string,
  storage?: StorageLike | null
): void {
  const prev = readCrashRecoveryStore(storage);
  if (!prev) return;
  const draftId = makeDraftStorageId(tabKey, formId);
  if (!(draftId in prev.drafts)) return;
  const nextDrafts = { ...prev.drafts };
  delete nextDrafts[draftId];
  writeCrashRecoveryStore({ ...prev, drafts: nextDrafts }, storage);
}

export function removeAllDraftsForTab(
  tabKey: string,
  storage?: StorageLike | null
): void {
  const prev = readCrashRecoveryStore(storage);
  if (!prev) return;
  const nextDrafts: Record<string, RecoveredFormDraft> = {};
  let changed = false;
  for (const [id, d] of Object.entries(prev.drafts)) {
    if (d.tabKey === tabKey) {
      changed = true;
    } else {
      nextDrafts[id] = d;
    }
  }
  if (changed) {
    writeCrashRecoveryStore({ ...prev, drafts: nextDrafts }, storage);
  }
}

export function getCrashDraftsForUser(
  userId: string,
  dbId: string,
  storage?: StorageLike | null
): RecoveredFormDraft[] {
  const prev = readCrashRecoveryStore(storage);
  if (!prev) return [];
  return Object.values(prev.drafts)
    .filter((d) => d.userId === userId && d.dbId === dbId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function clearCrashDraftsForUser(
  userId: string,
  dbId: string,
  storage?: StorageLike | null
): void {
  const prev = readCrashRecoveryStore(storage);
  if (!prev) return;
  const nextDrafts: Record<string, RecoveredFormDraft> = {};
  for (const [id, d] of Object.entries(prev.drafts)) {
    if (d.userId !== userId || d.dbId !== dbId) {
      nextDrafts[id] = d;
    }
  }
  writeCrashRecoveryStore(
    {
      ...prev,
      drafts: nextDrafts,
      cleanExit: true,
    },
    storage
  );
}

export function formatRecoveryTimestamp(ts: number): string {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return 'نامشخص';
    const datePart = new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
    const timePart = new Intl.DateTimeFormat('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(d);
    return `${datePart} — ساعت ${timePart}`;
  } catch {
    return 'نامشخص';
  }
}
