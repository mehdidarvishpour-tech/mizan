import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beginCrashRecoverySession,
  CRASH_RECOVERY_STORAGE_KEY,
  clearCrashDraftsForUser,
  formatRecoveryTimestamp,
  getCrashDraftsForUser,
  heartbeatCrashSession,
  markCrashSessionCleanExit,
  readCrashRecoveryStore,
  removeAllDraftsForTab,
  removeCrashDraft,
  sanitizeDraftData,
  saveCrashDraft,
  type StorageLike,
} from '../src/utils/crashRecovery';

function createMemoryStorage(options?: { failSetWhenLargerThan?: number }): StorageLike & {
  map: Map<string, string>;
} {
  const map = new Map<string, string>();
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key, value) {
      if (
        options?.failSetWhenLargerThan !== undefined &&
        value.length > options.failSetWhenLargerThan
      ) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(key, value);
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

test('saves, reads, and removes unsaved form drafts safely', () => {
  const storage = createMemoryStorage();
  const res = saveCrashDraft(
    {
      userId: 'u-1',
      dbId: 'main',
      tabKey: 'sales',
      view: 'sales',
      formId: 'invoice_builder',
      label: 'فرم فاکتور فروش',
      summary: '۲ ردیف کالا',
      data: { notes: 'تحویل فوری', lines: [{ productId: 'p1', quantity: 2 }] },
      now: 1700000000000,
    },
    storage
  );
  assert.equal(res.ok, true);
  assert.equal(res.compacted, false);

  const drafts = getCrashDraftsForUser('u-1', 'main', storage);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].label, 'فرم فاکتور فروش');
  assert.equal((drafts[0].data as { notes: string }).notes, 'تحویل فوری');

  removeCrashDraft('sales', 'invoice_builder', storage);
  assert.equal(getCrashDraftsForUser('u-1', 'main', storage).length, 0);
});

test('detects unclean shutdown after sudden crash or Windows freeze and preserves drafts', () => {
  const storage = createMemoryStorage();
  const first = beginCrashRecoverySession(
    'u-1',
    'main',
    [
      { key: 'dashboard', view: 'dashboard', label: 'پیشخوان' },
      { key: 'sales', view: 'sales', label: 'فروش' },
    ],
    'sales',
    storage,
    1700000000000
  );
  assert.equal(first.recovery, null);

  saveCrashDraft(
    {
      userId: 'u-1',
      dbId: 'main',
      tabKey: 'sales',
      view: 'sales',
      formId: 'invoice_builder',
      label: 'فرم فاکتور فروش',
      summary: '۱ ردیف کالا',
      data: { notes: 'قبل از قطع برق', total: 450000 },
      now: 1700000005000,
    },
    storage
  );
  heartbeatCrashSession(
    first.sessionId,
    'u-1',
    'main',
    [
      { key: 'dashboard', view: 'dashboard', label: 'پیشخوان' },
      { key: 'sales', view: 'sales', label: 'فروش' },
    ],
    'sales',
    storage,
    1700000006000
  );

  // Reopen app WITHOUT markCrashSessionCleanExit (simulating power cut / Windows freeze)
  const second = beginCrashRecoverySession(
    'u-1',
    'main',
    [{ key: 'dashboard', view: 'dashboard', label: 'پیشخوان' }],
    'dashboard',
    storage,
    1700000020000
  );
  assert.ok(second.recovery);
  assert.equal(second.recovery.reason, 'unclean_shutdown');
  assert.equal(second.recovery.openTabs.length, 2);
  assert.equal(second.recovery.drafts.length, 1);
  assert.equal((second.recovery.drafts[0].data as { notes: string }).notes, 'قبل از قطع برق');
});

test('does not show recovery prompt after clean logout with no drafts', () => {
  const storage = createMemoryStorage();
  const s1 = beginCrashRecoverySession(
    'u-1',
    'main',
    [
      { key: 'dashboard', view: 'dashboard', label: 'پیشخوان' },
      { key: 'treasury', view: 'treasury', label: 'خزانه‌داری' },
    ],
    'treasury',
    storage,
    1000
  );
  markCrashSessionCleanExit(s1.sessionId, storage, 2000);

  const s2 = beginCrashRecoverySession(
    'u-1',
    'main',
    [{ key: 'dashboard', view: 'dashboard', label: 'پیشخوان' }],
    'dashboard',
    storage,
    3000
  );
  assert.equal(s2.recovery, null);
});

test('surfaces explicitly saved drafts even after clean exit', () => {
  const storage = createMemoryStorage();
  const s1 = beginCrashRecoverySession(
    'u-1',
    'main',
    [{ key: 'checks', view: 'checks', label: 'چک‌ها' }],
    'checks',
    storage,
    1000
  );
  saveCrashDraft(
    {
      userId: 'u-1',
      dbId: 'main',
      tabKey: 'checks',
      view: 'checks',
      formId: 'check_form',
      label: 'فرم ثبت چک',
      data: { serialNumber: '987654' },
      now: 1500,
    },
    storage
  );
  markCrashSessionCleanExit(s1.sessionId, storage, 2000);

  const s2 = beginCrashRecoverySession(
    'u-1',
    'main',
    [{ key: 'dashboard', view: 'dashboard', label: 'پیشخوان' }],
    'dashboard',
    storage,
    3000
  );
  assert.ok(s2.recovery);
  assert.equal(s2.recovery.reason, 'unsaved_drafts');
  assert.equal(s2.recovery.drafts.length, 1);
  assert.equal((s2.recovery.drafts[0].data as { serialNumber: string }).serialNumber, '987654');
});

test('strips sensitive fields from persisted drafts', () => {
  const cleaned = sanitizeDraftData({
    notes: 'امن',
    password: 'secret-password',
    token: 'abc-token',
    apiKey: 'AIza-secret',
    nested: { pin: '1234', bankName: 'ملت' },
  });
  assert.equal(cleaned.data.notes, 'امن');
  assert.equal('password' in cleaned.data, false);
  assert.equal('token' in cleaned.data, false);
  assert.equal('apiKey' in cleaned.data, false);
  assert.equal('pin' in cleaned.data.nested, false);
  assert.equal(cleaned.data.nested.bankName, 'ملت');
});

test('compacts large dataUrl attachments on QuotaExceededError without losing form data', () => {
  const storage = createMemoryStorage({ failSetWhenLargerThan: 1200 });
  const bigDataUrl = `data:image/png;base64,${'A'.repeat(6000)}`;
  const res = saveCrashDraft(
    {
      userId: 'u-1',
      dbId: 'main',
      tabKey: 'sales',
      view: 'sales',
      formId: 'invoice_builder',
      label: 'فرم فاکتور فروش',
      data: {
        notes: 'مبلغ حیاتی محفوظ بماند',
        attachments: [{ id: 'a1', name: 'receipt.png', dataUrl: bigDataUrl }],
      },
      now: 5000,
    },
    storage
  );
  assert.equal(res.ok, true);
  assert.equal(res.compacted, true);

  const saved = getCrashDraftsForUser('u-1', 'main', storage);
  assert.equal(saved.length, 1);
  const data = saved[0].data as {
    notes: string;
    attachments: Array<{ dataUrl: string }>;
  };
  assert.equal(data.notes, 'مبلغ حیاتی محفوظ بماند');
  assert.equal(data.attachments[0].dataUrl, '');
});

test('removeAllDraftsForTab and clearCrashDraftsForUser isolate users and databases', () => {
  const storage = createMemoryStorage();
  saveCrashDraft(
    { userId: 'u-1', dbId: 'main', tabKey: 'sales', view: 'sales', formId: 'f1', label: 'A', data: {} },
    storage
  );
  saveCrashDraft(
    { userId: 'u-1', dbId: 'main', tabKey: 'treasury', view: 'treasury', formId: 'f2', label: 'B', data: {} },
    storage
  );
  saveCrashDraft(
    { userId: 'u-2', dbId: 'main', tabKey: 'checks', view: 'checks', formId: 'f3', label: 'C', data: {} },
    storage
  );

  removeAllDraftsForTab('sales', storage);
  assert.equal(getCrashDraftsForUser('u-1', 'main', storage).length, 1);
  assert.equal(getCrashDraftsForUser('u-2', 'main', storage).length, 1);

  clearCrashDraftsForUser('u-1', 'main', storage);
  assert.equal(getCrashDraftsForUser('u-1', 'main', storage).length, 0);
  assert.equal(getCrashDraftsForUser('u-2', 'main', storage).length, 1);
});

test('resists corrupted JSON in localStorage and formats Jalali recovery timestamp', () => {
  const storage = createMemoryStorage();
  storage.setItem(CRASH_RECOVERY_STORAGE_KEY, '{corrupted json');
  assert.equal(readCrashRecoveryStore(storage), null);

  const tsLabel = formatRecoveryTimestamp(1700000000000);
  assert.ok(tsLabel.includes('ساعت'));
  assert.equal(formatRecoveryTimestamp(Number.NaN), 'نامشخص');
});
