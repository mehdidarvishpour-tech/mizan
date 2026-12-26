const CHANNEL_NAME = 'mizan_single_tab_lock_v1';
const LOCK_KEY = 'mizan_active_editor_tab_v1';
const HEARTBEAT_MS = 2000;
const STALE_LEASE_MS = 6000;

interface TabLease {
  tabId: string;
  updatedAt: number;
}

type LockMessage =
  | { type: 'claim'; tabId: string; ts: number }
  | { type: 'takeover'; tabId: string; ts: number }
  | { type: 'release'; tabId: string };

export interface TabEditLockController {
  tabId: string;
  isEditor: () => boolean;
  takeOver: () => void;
  dispose: () => void;
}

function readLease(): TabLease | null {
  try {
    const raw = localStorage.getItem(LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TabLease>;
    if (typeof parsed.tabId === 'string' && typeof parsed.updatedAt === 'number') {
      return { tabId: parsed.tabId, updatedAt: parsed.updatedAt };
    }
    return null;
  } catch {
    return null;
  }
}

function writeLease(tabId: string): void {
  try {
    localStorage.setItem(LOCK_KEY, JSON.stringify({ tabId, updatedAt: Date.now() }));
  } catch {
    // ignore storage errors
  }
}

function clearLeaseIfOwned(tabId: string): void {
  try {
    const current = readLease();
    if (current && current.tabId === tabId) {
      localStorage.removeItem(LOCK_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Ensures only ONE browser tab has edit & persistence permission at a time.
 * Secondary tabs enter read-only mode to prevent overwriting localStorage state.
 */
export function createTabEditLock(
  onStatusChange: (isEditor: boolean) => void
): TabEditLockController {
  const tabId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let hasLock = false;
  let disposed = false;

  const channel =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

  const setLock = (next: boolean) => {
    if (hasLock !== next) {
      hasLock = next;
      if (!disposed) onStatusChange(next);
    }
  };

  const tryAcquire = (force = false) => {
    const existing = readLease();
    const now = Date.now();
    const expired = !existing || now - existing.updatedAt > STALE_LEASE_MS;
    if (force || expired || existing.tabId === tabId) {
      writeLease(tabId);
      setLock(true);
      channel?.postMessage({ type: force ? 'takeover' : 'claim', tabId, ts: now } satisfies LockMessage);
    } else {
      setLock(false);
    }
  };

  const handleMessage = (ev: MessageEvent<LockMessage>) => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object' || msg.tabId === tabId) return;
    if (msg.type === 'takeover') {
      setLock(false);
    } else if (msg.type === 'claim' && hasLock) {
      // Remind the new tab that we are actively holding the lock
      writeLease(tabId);
    } else if (msg.type === 'release' && !hasLock) {
      tryAcquire(false);
    }
  };

  const handleStorage = (ev: StorageEvent) => {
    if (ev.key !== LOCK_KEY) return;
    const current = readLease();
    if (!current || Date.now() - current.updatedAt > STALE_LEASE_MS) {
      if (!hasLock) tryAcquire(false);
    } else if (current.tabId !== tabId) {
      setLock(false);
    }
  };

  const handleBeforeUnload = () => {
    if (hasLock) {
      clearLeaseIfOwned(tabId);
      channel?.postMessage({ type: 'release', tabId } satisfies LockMessage);
    }
  };

  channel?.addEventListener('message', handleMessage);
  window.addEventListener('storage', handleStorage);
  window.addEventListener('beforeunload', handleBeforeUnload);

  tryAcquire(false);
  onStatusChange(hasLock);

  const timer = window.setInterval(() => {
    if (disposed) return;
    if (hasLock) {
      const current = readLease();
      if (current && current.tabId !== tabId && Date.now() - current.updatedAt <= STALE_LEASE_MS) {
        setLock(false);
      } else {
        writeLease(tabId);
      }
    } else {
      const current = readLease();
      if (!current || Date.now() - current.updatedAt > STALE_LEASE_MS) {
        tryAcquire(false);
      }
    }
  }, HEARTBEAT_MS);

  return {
    tabId,
    isEditor: () => hasLock,
    takeOver: () => {
      tryAcquire(true);
    },
    dispose: () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (hasLock) {
        clearLeaseIfOwned(tabId);
        channel?.postMessage({ type: 'release', tabId } satisfies LockMessage);
      }
      channel?.removeEventListener('message', handleMessage);
      channel?.close();
    },
  };
}
