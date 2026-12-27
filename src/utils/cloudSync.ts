import { signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleSyncProvider,
  handleFirestoreError,
  OperationType,
  WORKSPACE_ID,
} from '../firebase';
import type { StoreState } from '../types/store';
import { appendDiagnosticLog } from './systemDiagnostics';

export const SYNCED_COLLECTIONS = [
  'settings',
  'accounts',
  'branches',
  'warehouses',
  'warehouseTransfers',
  'checks',
  'financialAccounts',
  'userGroups',
  'users',
  'journalVouchers',
  'contacts',
  'products',
  'invoices',
  'transactions',
  'stockMovements',
  'cashierShifts',
] as const;

export type SyncedCollectionName = (typeof SYNCED_COLLECTIONS)[number];

export interface OutboxItem {
  key: string; // `${collectionName}::${recordId}`
  collectionName: SyncedCollectionName;
  recordId: string;
  op: 'upsert' | 'delete';
  payload?: Record<string, unknown>;
  clientRev: number;
  updatedByName: string;
  queuedAt: string;
}

export type CloudSyncStateMode =
  | 'offline'
  | 'unlinked'
  | 'connecting'
  | 'syncing'
  | 'synced'
  | 'pending'
  | 'error';

export interface CloudSyncSnapshot {
  mode: CloudSyncStateMode;
  isOnline: boolean;
  firebaseUser: {
    uid: string;
    email: string | null;
    displayName: string | null;
  } | null;
  pendingCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  activeListeners: number;
  remoteUpdatesReceived: number;
  recordsSyncedTotal: number;
}

const OUTBOX_STORAGE_KEY = 'mizan_cloud_outbox_v1';
const META_STORAGE_KEY = 'mizan_cloud_sync_meta_v1';
const ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

export function sanitizeRecordId(raw: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 120);
  return cleaned && ID_REGEX.test(cleaned) ? cleaned : `rec_${Date.now()}`;
}

/**
 * Removes undefined values recursively (Firestore forbids undefined)
 * and strips oversized base64 data URLs so documents never breach the 1MB limit.
 */
export function sanitizePayloadForFirestore(input: unknown, depth = 0): unknown {
  if (depth > 8) return null;
  if (input === null || input === undefined) return null;
  if (typeof input === 'string') {
    if (input.startsWith('data:image/') && input.length > 150_000) {
      return '';
    }
    return input;
  }
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : 0;
  }
  if (typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input
      .filter((item) => item !== undefined)
      .map((item) => sanitizePayloadForFirestore(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = sanitizePayloadForFirestore(v, depth + 1);
    }
    return out;
  }
  return String(input);
}

export function loadOutbox(): Record<string, OutboxItem> {
  try {
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, OutboxItem>) : {};
  } catch {
    return {};
  }
}

export function saveOutbox(outbox: Record<string, OutboxItem>): void {
  try {
    localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(outbox));
  } catch (err) {
    appendDiagnosticLog({
      level: 'warning',
      source: 'storage',
      message: 'ذخیره صف همگام‌سازی آفلاین با محدودیت فضا مواجه شد',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

function loadMeta(): { lastSyncAt: string | null; clientRev: number; recordsSyncedTotal: number } {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return { lastSyncAt: null, clientRev: 1, recordsSyncedTotal: 0 };
    const parsed = JSON.parse(raw);
    return {
      lastSyncAt: typeof parsed?.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
      clientRev: Number.isFinite(parsed?.clientRev) && parsed.clientRev >= 1 ? parsed.clientRev : 1,
      recordsSyncedTotal: Number.isFinite(parsed?.recordsSyncedTotal) ? parsed.recordsSyncedTotal : 0,
    };
  } catch {
    return { lastSyncAt: null, clientRev: 1, recordsSyncedTotal: 0 };
  }
}

function saveMeta(meta: { lastSyncAt: string | null; clientRev: number; recordsSyncedTotal: number }): void {
  try {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

/**
 * Extracts normalized records map for diffing against previous state or pushing to Firestore.
 */
export function extractCollectionRecords(
  state: StoreState,
  col: SyncedCollectionName
): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  if (col === 'settings') {
    const clean = sanitizePayloadForFirestore(state.settings) as Record<string, unknown>;
    map.set('main', clean);
    return map;
  }
  const arr = (state[col] as unknown as Array<{ id?: string }> | undefined) ?? [];
  for (const item of arr) {
    if (!item || typeof item !== 'object' || !item.id) continue;
    const id = sanitizeRecordId(item.id);
    const clean = sanitizePayloadForFirestore(item) as Record<string, unknown>;
    map.set(id, clean);
  }
  return map;
}

export function buildFingerprints(state: StoreState): Map<string, string> {
  const fp = new Map<string, string>();
  for (const col of SYNCED_COLLECTIONS) {
    const records = extractCollectionRecords(state, col);
    records.forEach((payload, id) => {
      fp.set(`${col}::${id}`, JSON.stringify(payload));
    });
  }
  return fp;
}

export function diffStateIntoOutbox(
  prevFp: Map<string, string>,
  nextState: StoreState,
  updatedByName: string
): { nextFp: Map<string, string>; queuedChanges: number } {
  const nextFp = buildFingerprints(nextState);
  const outbox = loadOutbox();
  const meta = loadMeta();
  let queuedChanges = 0;
  const now = new Date().toISOString();

  // Upserts & updates
  nextFp.forEach((json, key) => {
    if (prevFp.get(key) !== json) {
      const [colStr, recordId] = key.split('::');
      const collectionName = colStr as SyncedCollectionName;
      meta.clientRev += 1;
      outbox[key] = {
        key,
        collectionName,
        recordId,
        op: 'upsert',
        payload: JSON.parse(json) as Record<string, unknown>,
        clientRev: meta.clientRev,
        updatedByName: (updatedByName || 'اپراتور').slice(0, 120),
        queuedAt: now,
      };
      queuedChanges += 1;
    }
  });

  // Deletes
  prevFp.forEach((_json, key) => {
    if (!nextFp.has(key)) {
      const [colStr, recordId] = key.split('::');
      const collectionName = colStr as SyncedCollectionName;
      meta.clientRev += 1;
      outbox[key] = {
        key,
        collectionName,
        recordId,
        op: 'delete',
        clientRev: meta.clientRev,
        updatedByName: (updatedByName || 'اپراتور').slice(0, 120),
        queuedAt: now,
      };
      queuedChanges += 1;
    }
  });

  if (queuedChanges > 0) {
    saveOutbox(outbox);
    saveMeta(meta);
  }
  return { nextFp, queuedChanges };
}

export function enqueueFullWorkspace(state: StoreState, updatedByName: string): number {
  const outbox = loadOutbox();
  const meta = loadMeta();
  const now = new Date().toISOString();
  let count = 0;

  for (const col of SYNCED_COLLECTIONS) {
    const records = extractCollectionRecords(state, col);
    records.forEach((payload, recordId) => {
      const key = `${col}::${recordId}`;
      meta.clientRev += 1;
      outbox[key] = {
        key,
        collectionName: col,
        recordId,
        op: 'upsert',
        payload,
        clientRev: meta.clientRev,
        updatedByName: (updatedByName || 'مدیر سیستم').slice(0, 120),
        queuedAt: now,
      };
      count += 1;
    });
  }
  saveOutbox(outbox);
  saveMeta(meta);
  return count;
}

export async function ensureWorkspaceDocumentExists(user: User, workspaceName: string): Promise<boolean> {
  const wsPath = `workspaces/${WORKSPACE_ID}`;
  const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
  try {
    const snap = await getDoc(wsRef);
    if (snap.exists()) return true;
    await setDoc(wsRef, {
      workspaceId: WORKSPACE_ID,
      name: (workspaceName || 'فروشگاه میزان').slice(0, 160),
      ownerId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      appendDiagnosticLog({
        level: 'warning',
        source: 'backup',
        message: 'دستگاه متصل شد اما این حساب هنوز مجوز دسترسی به دیتابیس مشترک فروشگاه را ندارد.',
        detail: msg,
      });
    }
    try {
      handleFirestoreError(err, OperationType.WRITE, wsPath);
    } catch {
      // handled & logged
    }
    return false;
  }
}

export interface FlushResult {
  flushed: number;
  remaining: number;
  error?: string;
}

export async function flushOutboxToFirestore(
  user: User,
  workspaceName: string,
  knownRemoteKeys: Set<string>
): Promise<FlushResult> {
  if (!navigator.onLine) {
    return { flushed: 0, remaining: Object.keys(loadOutbox()).length };
  }

  const outbox = loadOutbox();
  const keys = Object.keys(outbox);
  if (keys.length === 0) {
    return { flushed: 0, remaining: 0 };
  }

  const wsReady = await ensureWorkspaceDocumentExists(user, workspaceName);
  if (!wsReady) {
    return {
      flushed: 0,
      remaining: keys.length,
      error: 'عدم دسترسی به دیتابیس سرور یا اختلال در ایجاد فضای کاری.',
    };
  }

  let flushed = 0;
  let lastError: string | undefined;

  for (const key of keys) {
    const item = outbox[key];
    if (!item) continue;
    const docPath = `workspaces/${WORKSPACE_ID}/${item.collectionName}/${item.recordId}`;
    const ref = doc(db, 'workspaces', WORKSPACE_ID, item.collectionName, item.recordId);
    try {
      if (item.op === 'delete') {
        await deleteDoc(ref);
        knownRemoteKeys.delete(key);
      } else if (item.payload) {
        const alreadyExists = knownRemoteKeys.has(key);
        if (alreadyExists) {
          await updateDoc(ref, {
            payload: item.payload,
            clientRev: item.clientRev,
            updatedByUid: user.uid,
            updatedByName: item.updatedByName,
            updatedAt: serverTimestamp(),
          });
        } else {
          // Probe once to avoid overwriting immutable createdAt on existing remote doc
          const existingSnap = await getDoc(ref);
          if (existingSnap.exists()) {
            await updateDoc(ref, {
              payload: item.payload,
              clientRev: item.clientRev,
              updatedByUid: user.uid,
              updatedByName: item.updatedByName,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(ref, {
              id: item.recordId,
              workspaceId: WORKSPACE_ID,
              collectionName: item.collectionName,
              payload: item.payload,
              clientRev: item.clientRev,
              updatedByUid: user.uid,
              updatedByName: item.updatedByName,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          knownRemoteKeys.add(key);
        }
      }
      delete outbox[key];
      flushed += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('quota')) {
        lastError = 'سهمیه روزانه نوشتن در دیتابیس سرور به پایان رسیده است.';
      } else if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        lastError = 'این حساب کاربری مجوز نوشتن در دیتابیس مشترک فروشگاه را ندارد.';
      } else if (msg.toLowerCase().includes('offline') || msg.toLowerCase().includes('network')) {
        lastError = 'ارتباط با سرور قطع شد؛ باقی‌مانده در صف آفلاین محفوظ است.';
      } else {
        lastError = `خطا در ارسال ${item.collectionName}/${item.recordId}: ${msg}`;
      }
      appendDiagnosticLog({
        level: 'warning',
        source: 'backup',
        message: lastError,
        detail: docPath,
      });
      // Stop on quota/permission/offline errors so queue stays intact
      break;
    }
  }

  saveOutbox(outbox);
  const meta = loadMeta();
  if (flushed > 0) {
    meta.lastSyncAt = new Date().toISOString();
    meta.recordsSyncedTotal += flushed;
    saveMeta(meta);
  }
  return {
    flushed,
    remaining: Object.keys(outbox).length,
    error: lastError,
  };
}

export interface RemoteDelta {
  collectionName: SyncedCollectionName;
  upserts: Map<string, Record<string, unknown>>;
  deletes: string[];
}

export function subscribeWorkspaceCollections(
  onDelta: (delta: RemoteDelta) => void,
  knownRemoteKeys: Set<string>,
  onError: (msg: string) => void
): Unsubscribe[] {
  const unsubs: Unsubscribe[] = [];

  for (const col of SYNCED_COLLECTIONS) {
    const colPath = `workspaces/${WORKSPACE_ID}/${col}`;
    const q = query(
      collection(db, 'workspaces', WORKSPACE_ID, col),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(500)
    );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const currentOutbox = loadOutbox();
        const upserts = new Map<string, Record<string, unknown>>();
        const deletes: string[] = [];

        snapshot.docChanges().forEach((change) => {
          const id = change.doc.id;
          const key = `${col}::${id}`;
          if (change.type === 'removed') {
            knownRemoteKeys.delete(key);
            // Never clobber a pending local offline edit
            if (!currentOutbox[key]) {
              deletes.push(id);
            }
            return;
          }
          knownRemoteKeys.add(key);
          // Skip remote updates that would overwrite an unsynced local change in outbox
          if (currentOutbox[key]) return;
          const data = change.doc.data();
          if (data && data['payload'] && typeof data['payload'] === 'object') {
            upserts.set(id, data['payload'] as Record<string, unknown>);
          }
        });

        if (upserts.size > 0 || deletes.length > 0) {
          onDelta({ collectionName: col, upserts, deletes });
        }
      },
      (error) => {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
          onError('حساب متصل‌شده مجوز خواندن دیتابیس مشترک فروشگاه را ندارد.');
        } else {
          onError(`اختلال در دریافت لحظه‌ای ${col}`);
        }
        try {
          handleFirestoreError(error, OperationType.LIST, colPath);
        } catch {
          // already logged via handleFirestoreError
        }
      }
    );
    unsubs.push(unsub);
  }

  return unsubs;
}

export async function connectServerSyncDevice(): Promise<{ ok: boolean; error?: string; user?: User }> {
  try {
    const res = await signInWithPopup(auth, googleSyncProvider);
    return { ok: true, user: res.user };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: msg.includes('popup-closed')
        ? 'پنجره اتصال بسته شد.'
        : 'اتصال دستگاه به دیتابیس سرور انجام نشد.',
    };
  }
}

export async function disconnectServerSyncDevice(): Promise<void> {
  await signOut(auth);
}

export function getSyncMetaSnapshot() {
  const meta = loadMeta();
  const pendingCount = Object.keys(loadOutbox()).length;
  return { ...meta, pendingCount };
}

export function listCloudOutboxItems(): OutboxItem[] {
  const outbox = loadOutbox();
  return Object.values(outbox).sort((a, b) => (b.queuedAt || '').localeCompare(a.queuedAt || ''));
}

export function clearCloudOutbox(): void {
  saveOutbox({});
}
