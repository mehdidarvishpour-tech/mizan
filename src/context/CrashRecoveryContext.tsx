import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  beginCrashRecoverySession,
  clearCrashDraftsForUser,
  getCrashDraftsForUser,
  HEARTBEAT_INTERVAL_MS,
  heartbeatCrashSession,
  markCrashSessionCleanExit,
  type RecoveredFormDraft,
  type RecoveredTabDescriptor,
  type RecoveryDetectionResult,
  removeAllDraftsForTab,
  removeCrashDraft,
  saveCrashDraft,
} from '../utils/crashRecovery';

const AUTO_SAVE_DEBOUNCE_MS = 450;

export const TabKeyContext = createContext<string>('dashboard');

export function useCrashTabKey(fallback = 'dashboard'): string {
  return useContext(TabKeyContext) || fallback;
}

export interface RegisteredFormEntry {
  tabKey: string;
  view: string;
  formId: string;
  label: string;
  summary?: string;
  isDirty: boolean;
  getSnapshot: () => unknown;
}

export interface DirtyFormInfo {
  tabKey: string;
  view: string;
  formId: string;
  label: string;
  summary?: string;
}

interface CrashRecoveryContextValue {
  dirtyTabKeys: Set<string>;
  dirtyForms: DirtyFormInfo[];
  pendingRecovery: RecoveryDetectionResult | null;
  savedDraftsCount: number;
  recoveryModalOpen: boolean;
  setRecoveryModalOpen: (open: boolean) => void;
  hydrationToken: number;
  syncSessionContext: (
    userId: string | null,
    dbId: string,
    openTabs: RecoveredTabDescriptor[],
    activeTabKey: string
  ) => void;
  registerForm: (entry: RegisteredFormEntry) => void;
  unregisterForm: (tabKey: string, formId: string) => void;
  saveFormSnapshotNow: (
    tabKey: string,
    formId: string,
    meta: { view: string; label: string; summary?: string; data: unknown }
  ) => boolean;
  clearDraft: (tabKey: string, formId: string) => void;
  clearTabDrafts: (tabKey: string) => void;
  flushTabDrafts: (tabKey: string) => number;
  flushAllDrafts: () => number;
  peekRecoveredDraft: <T = unknown>(tabKey: string, formId: string) => RecoveredFormDraft<T> | null;
  consumeRecoveredDraft: <T = unknown>(tabKey: string, formId: string) => RecoveredFormDraft<T> | null;
  activateDraftRecoveryForSession: (drafts: RecoveredFormDraft[]) => void;
  dismissRecovery: (clearAllDrafts: boolean) => void;
  openRecoveryModalFromStoredDrafts: () => void;
  refreshSavedDraftsCount: () => void;
  markCleanExit: () => void;
}

const CrashRecoveryContext = createContext<CrashRecoveryContextValue | null>(null);

export const CrashRecoveryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const sessionIdRef = useRef<string>('');
  const userIdRef = useRef<string | null>(null);
  const dbIdRef = useRef<string>('main');
  const openTabsRef = useRef<RecoveredTabDescriptor[]>([]);
  const activeTabKeyRef = useRef<string>('dashboard');
  const initializedForKeyRef = useRef<string | null>(null);

  const formsRef = useRef<Map<string, RegisteredFormEntry>>(new Map());
  const readyToHydrateDraftsRef = useRef<Map<string, RecoveredFormDraft>>(new Map());

  const [dirtyForms, setDirtyForms] = useState<DirtyFormInfo[]>([]);
  const [pendingRecovery, setPendingRecovery] = useState<RecoveryDetectionResult | null>(null);
  const [savedDraftsCount, setSavedDraftsCount] = useState<number>(0);
  const [recoveryModalOpen, setRecoveryModalOpen] = useState<boolean>(false);
  const [hydrationToken, setHydrationToken] = useState<number>(0);

  const dirtyTabKeys = useMemo(() => {
    const set = new Set<string>();
    for (const f of dirtyForms) set.add(f.tabKey);
    return set;
  }, [dirtyForms]);

  const rebuildDirtyForms = useCallback(() => {
    const next: DirtyFormInfo[] = [];
    for (const entry of formsRef.current.values()) {
      if (entry.isDirty) {
        next.push({
          tabKey: entry.tabKey,
          view: entry.view,
          formId: entry.formId,
          label: entry.label,
          summary: entry.summary,
        });
      }
    }
    setDirtyForms((prev) => {
      if (prev.length !== next.length) return next;
      for (let i = 0; i < prev.length; i++) {
        if (
          prev[i].tabKey !== next[i].tabKey ||
          prev[i].formId !== next[i].formId ||
          prev[i].label !== next[i].label ||
          prev[i].summary !== next[i].summary
        ) {
          return next;
        }
      }
      return prev;
    });
  }, []);

  const refreshSavedDraftsCount = useCallback(() => {
    if (!userIdRef.current) {
      setSavedDraftsCount(0);
      return;
    }
    const list = getCrashDraftsForUser(userIdRef.current, dbIdRef.current);
    setSavedDraftsCount(list.length);
  }, []);

  const syncSessionContext = useCallback(
    (
      userId: string | null,
      dbId: string,
      openTabs: RecoveredTabDescriptor[],
      activeTabKey: string
    ) => {
      userIdRef.current = userId;
      dbIdRef.current = dbId || 'main';
      openTabsRef.current = openTabs;
      activeTabKeyRef.current = activeTabKey;

      if (!userId) {
        initializedForKeyRef.current = null;
        setPendingRecovery(null);
        setRecoveryModalOpen(false);
        setSavedDraftsCount(0);
        return;
      }

      const initKey = `${userId}::${dbIdRef.current}`;
      if (initializedForKeyRef.current !== initKey) {
        initializedForKeyRef.current = initKey;
        const { sessionId, recovery } = beginCrashRecoverySession(
          userId,
          dbIdRef.current,
          openTabs,
          activeTabKey
        );
        sessionIdRef.current = sessionId;
        if (recovery) {
          setPendingRecovery(recovery);
          setRecoveryModalOpen(true);
          setSavedDraftsCount(recovery.drafts.length);
        } else {
          setPendingRecovery(null);
          setRecoveryModalOpen(false);
          setSavedDraftsCount(getCrashDraftsForUser(userId, dbIdRef.current).length);
        }
      } else if (sessionIdRef.current) {
        heartbeatCrashSession(
          sessionIdRef.current,
          userId,
          dbIdRef.current,
          openTabs,
          activeTabKey
        );
      }
    },
    []
  );

  const saveFormSnapshotNow = useCallback(
    (
      tabKey: string,
      formId: string,
      meta: { view: string; label: string; summary?: string; data: unknown }
    ): boolean => {
      const userId = userIdRef.current;
      if (!userId) return false;
      const res = saveCrashDraft({
        userId,
        dbId: dbIdRef.current,
        tabKey,
        view: meta.view,
        formId,
        label: meta.label,
        summary: meta.summary,
        data: meta.data,
      });
      refreshSavedDraftsCount();
      return res.ok;
    },
    [refreshSavedDraftsCount]
  );

  const flushTabDrafts = useCallback(
    (tabKey: string): number => {
      const userId = userIdRef.current;
      if (!userId) return 0;
      let count = 0;
      for (const entry of formsRef.current.values()) {
        if (entry.tabKey === tabKey && entry.isDirty) {
          try {
            const snapshot = entry.getSnapshot();
            saveCrashDraft({
              userId,
              dbId: dbIdRef.current,
              tabKey: entry.tabKey,
              view: entry.view,
              formId: entry.formId,
              label: entry.label,
              summary: entry.summary,
              data: snapshot,
            });
            count += 1;
          } catch {
            // ignore snapshot errors
          }
        }
      }
      if (count > 0) refreshSavedDraftsCount();
      return count;
    },
    [refreshSavedDraftsCount]
  );

  const flushAllDrafts = useCallback((): number => {
    const userId = userIdRef.current;
    if (!userId) return 0;
    let count = 0;
    for (const entry of formsRef.current.values()) {
      if (entry.isDirty) {
        try {
          const snapshot = entry.getSnapshot();
          saveCrashDraft({
            userId,
            dbId: dbIdRef.current,
            tabKey: entry.tabKey,
            view: entry.view,
            formId: entry.formId,
            label: entry.label,
            summary: entry.summary,
            data: snapshot,
          });
          count += 1;
        } catch {
          // ignore snapshot errors
        }
      }
    }
    if (sessionIdRef.current) {
      heartbeatCrashSession(
        sessionIdRef.current,
        userId,
        dbIdRef.current,
        openTabsRef.current,
        activeTabKeyRef.current
      );
    }
    if (count > 0) refreshSavedDraftsCount();
    return count;
  }, [refreshSavedDraftsCount]);

  const registerForm = useCallback(
    (entry: RegisteredFormEntry) => {
      const key = `${entry.tabKey}::${entry.formId}`;
      formsRef.current.set(key, entry);
      rebuildDirtyForms();
    },
    [rebuildDirtyForms]
  );

  const unregisterForm = useCallback(
    (tabKey: string, formId: string) => {
      const key = `${tabKey}::${formId}`;
      if (formsRef.current.delete(key)) {
        rebuildDirtyForms();
      }
    },
    [rebuildDirtyForms]
  );

  const clearDraft = useCallback(
    (tabKey: string, formId: string) => {
      removeCrashDraft(tabKey, formId);
      readyToHydrateDraftsRef.current.delete(`${tabKey}::${formId}`);
      refreshSavedDraftsCount();
    },
    [refreshSavedDraftsCount]
  );

  const clearTabDrafts = useCallback(
    (tabKey: string) => {
      removeAllDraftsForTab(tabKey);
      for (const k of Array.from(readyToHydrateDraftsRef.current.keys())) {
        if (k.startsWith(`${tabKey}::`)) {
          readyToHydrateDraftsRef.current.delete(k);
        }
      }
      refreshSavedDraftsCount();
    },
    [refreshSavedDraftsCount]
  );

  const activateDraftRecoveryForSession = useCallback((drafts: RecoveredFormDraft[]) => {
    for (const d of drafts) {
      readyToHydrateDraftsRef.current.set(`${d.tabKey}::${d.formId}`, d);
    }
    setHydrationToken((prev) => prev + 1);
  }, []);

  const peekRecoveredDraft = useCallback(
    <T = unknown,>(tabKey: string, formId: string): RecoveredFormDraft<T> | null => {
      const key = `${tabKey}::${formId}`;
      const found = readyToHydrateDraftsRef.current.get(key);
      return found ? (found as RecoveredFormDraft<T>) : null;
    },
    []
  );

  const consumeRecoveredDraft = useCallback(
    <T = unknown,>(tabKey: string, formId: string): RecoveredFormDraft<T> | null => {
      const key = `${tabKey}::${formId}`;
      const found = readyToHydrateDraftsRef.current.get(key);
      if (!found) return null;
      readyToHydrateDraftsRef.current.delete(key);
      return found as RecoveredFormDraft<T>;
    },
    []
  );

  const dismissRecovery = useCallback(
    (clearAllDrafts: boolean) => {
      if (clearAllDrafts && userIdRef.current) {
        clearCrashDraftsForUser(userIdRef.current, dbIdRef.current);
        readyToHydrateDraftsRef.current.clear();
        setSavedDraftsCount(0);
      }
      setPendingRecovery(null);
      setRecoveryModalOpen(false);
    },
    []
  );

  const openRecoveryModalFromStoredDrafts = useCallback(() => {
    const userId = userIdRef.current;
    if (!userId) return;
    const drafts = getCrashDraftsForUser(userId, dbIdRef.current);
    if (drafts.length === 0) {
      setSavedDraftsCount(0);
      setPendingRecovery(null);
      setRecoveryModalOpen(false);
      return;
    }
    setPendingRecovery({
      reason: 'unsaved_drafts',
      lastHeartbeatAt: drafts[0].updatedAt,
      openTabs: [],
      activeTabKey: activeTabKeyRef.current,
      drafts,
    });
    setSavedDraftsCount(drafts.length);
    setRecoveryModalOpen(true);
  }, []);

  const markCleanExit = useCallback(() => {
    flushAllDrafts();
    if (sessionIdRef.current) {
      markCrashSessionCleanExit(sessionIdRef.current);
    }
  }, [flushAllDrafts]);

  // Periodic heartbeat to preserve live tab state during sudden shutdown / freeze
  useEffect(() => {
    const timer = window.setInterval(() => {
      const userId = userIdRef.current;
      if (!userId || !sessionIdRef.current) return;
      flushAllDrafts();
    }, HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [flushAllDrafts]);

  // Flush drafts on unexpected exit, sleep, hide, and warn user if tabs/drafts are open
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      flushAllDrafts();
      const hasDirty = Array.from(formsRef.current.values()).some((f) => f.isDirty);
      const hasMultiTabs = openTabsRef.current.length > 1;
      if (hasDirty || hasMultiTabs) {
        e.preventDefault();
        e.returnValue = 'تغییرات ذخیره‌نشده یا چندین تب باز وجود دارد. آیا از بستن صفحه مطمئن هستید؟';
      }
    };

    const handlePageHide = () => {
      flushAllDrafts();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushAllDrafts();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [flushAllDrafts]);

  const value = useMemo<CrashRecoveryContextValue>(
    () => ({
      dirtyTabKeys,
      dirtyForms,
      pendingRecovery,
      savedDraftsCount,
      recoveryModalOpen,
      setRecoveryModalOpen,
      hydrationToken,
      syncSessionContext,
      registerForm,
      unregisterForm,
      saveFormSnapshotNow,
      clearDraft,
      clearTabDrafts,
      flushTabDrafts,
      flushAllDrafts,
      peekRecoveredDraft,
      consumeRecoveredDraft,
      activateDraftRecoveryForSession,
      dismissRecovery,
      openRecoveryModalFromStoredDrafts,
      refreshSavedDraftsCount,
      markCleanExit,
    }),
    [
      dirtyTabKeys,
      dirtyForms,
      pendingRecovery,
      savedDraftsCount,
      recoveryModalOpen,
      hydrationToken,
      syncSessionContext,
      registerForm,
      unregisterForm,
      saveFormSnapshotNow,
      clearDraft,
      clearTabDrafts,
      flushTabDrafts,
      flushAllDrafts,
      peekRecoveredDraft,
      consumeRecoveredDraft,
      activateDraftRecoveryForSession,
      dismissRecovery,
      openRecoveryModalFromStoredDrafts,
      refreshSavedDraftsCount,
      markCleanExit,
    ]
  );

  return <CrashRecoveryContext.Provider value={value}>{children}</CrashRecoveryContext.Provider>;
};

export function useCrashRecovery(): CrashRecoveryContextValue {
  const ctx = useContext(CrashRecoveryContext);
  if (!ctx) {
    throw new Error('useCrashRecovery must be used inside CrashRecoveryProvider');
  }
  return ctx;
}

export interface UseFormCrashDraftOptions<T> {
  formId: string;
  view: string;
  label: string;
  summary?: string;
  isDirty: boolean;
  data: T;
  tabKeyOverride?: string;
  onRestore: (draft: T, meta: { updatedAt: number; compacted?: boolean }) => void;
}

/**
 * Connects any form to crash-recovery auto-save and tab-close protection.
 * - Continuously debounces dirty snapshots into localStorage.
 * - Synchronously flushes on tab close, pagehide, visibilitychange, and beforeunload.
 * - Restores drafts when user triggers recovery from the startup CrashRecoveryModal.
 * - Returns clearSavedDraft() to call after successful commit or explicit reset.
 */
export function useFormCrashDraft<T>(options: UseFormCrashDraftOptions<T>): {
  clearSavedDraft: () => void;
} {
  const ctx = useContext(CrashRecoveryContext);
  const contextTabKey = useCrashTabKey('dashboard');
  const tabKey = options.tabKeyOverride ?? contextTabKey;

  const dataRef = useRef<T>(options.data);
  dataRef.current = options.data;
  const onRestoreRef = useRef(options.onRestore);
  onRestoreRef.current = options.onRestore;
  const wasDirtyRef = useRef<boolean>(false);
  const debounceRef = useRef<number | null>(null);

  const registerForm = ctx?.registerForm;
  const unregisterForm = ctx?.unregisterForm;
  const saveFormSnapshotNow = ctx?.saveFormSnapshotNow;
  const clearDraft = ctx?.clearDraft;
  const consumeRecoveredDraft = ctx?.consumeRecoveredDraft;
  const hydrationToken = ctx?.hydrationToken ?? 0;

  // Register live form state for dirty indicators & synchronous flush
  useEffect(() => {
    if (!registerForm || !unregisterForm) return;
    registerForm({
      tabKey,
      view: options.view,
      formId: options.formId,
      label: options.label,
      summary: options.summary,
      isDirty: options.isDirty,
      getSnapshot: () => dataRef.current,
    });
  }, [
    registerForm,
    unregisterForm,
    tabKey,
    options.view,
    options.formId,
    options.label,
    options.summary,
    options.isDirty,
  ]);

  // Unregister cleanly when component unmounts
  useEffect(() => {
    if (!unregisterForm) return;
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      unregisterForm(tabKey, options.formId);
    };
  }, [unregisterForm, tabKey, options.formId]);

  // Debounced auto-save to temporary memory while dirty
  const serializedKey = useMemo(() => {
    if (!options.isDirty) return '';
    try {
      return JSON.stringify(options.data);
    } catch {
      return String(Date.now());
    }
  }, [options.isDirty, options.data]);

  useEffect(() => {
    if (!saveFormSnapshotNow || !clearDraft) return;
    if (options.isDirty) {
      wasDirtyRef.current = true;
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        saveFormSnapshotNow(tabKey, options.formId, {
          view: options.view,
          label: options.label,
          summary: options.summary,
          data: dataRef.current,
        });
        debounceRef.current = null;
      }, AUTO_SAVE_DEBOUNCE_MS);
    } else if (wasDirtyRef.current) {
      // Transitioned from dirty -> clean (saved or closed/discarded)
      wasDirtyRef.current = false;
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      clearDraft(tabKey, options.formId);
    }
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [
    options.isDirty,
    serializedKey,
    saveFormSnapshotNow,
    clearDraft,
    tabKey,
    options.formId,
    options.view,
    options.label,
    options.summary,
  ]);

  // Restore draft when user approves recovery (on mount or when hydrationToken increments)
  useEffect(() => {
    if (!consumeRecoveredDraft || hydrationToken <= 0) return;
    const recovered = consumeRecoveredDraft<T>(tabKey, options.formId);
    if (!recovered) return;
    wasDirtyRef.current = true;
    onRestoreRef.current(recovered.data, {
      updatedAt: recovered.updatedAt,
      compacted: recovered.compacted,
    });
  }, [consumeRecoveredDraft, hydrationToken, tabKey, options.formId]);

  const clearSavedDraft = useCallback(() => {
    wasDirtyRef.current = false;
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    clearDraft?.(tabKey, options.formId);
  }, [clearDraft, tabKey, options.formId]);

  return { clearSavedDraft };
}
