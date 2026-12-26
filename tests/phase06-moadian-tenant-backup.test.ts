import test from 'node:test';
import assert from 'node:assert/strict';
import type { PublicUserDto } from '../server/authService.ts';
import {
  MoadianService,
  buildDeterministicTaxId,
  buildMoadianPayloadFromInvoice,
  type MoadianInvoiceSnapshotInput,
  type MoadianQueueRecord,
  type MoadianStore,
} from '../server/moadianService.ts';
import {
  BackupDrillService,
  buildSafeBackupPlan,
} from '../server/backupDrillService.ts';

function makeUser(isAdmin: boolean, permissions: Record<string, boolean> = {}): PublicUserDto {
  return {
    id: isAdmin ? 'u-admin' : 'u-user',
    username: isAdmin ? 'admin' : 'user',
    fullName: isAdmin ? 'مدیر سیستم' : 'کاربر',
    groupId: isAdmin ? 'g-admin' : 'g-user',
    groupName: isAdmin ? 'مدیران' : 'کاربران',
    deviceMode: 'desktop',
    permissionMode: 'group',
    isAdmin,
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: null,
    rowVersionHex: '0000000000000001',
    permissions,
  };
}

class InMemoryMoadianStore implements MoadianStore {
  invoices = new Map<string, MoadianInvoiceSnapshotInput>();
  queue: MoadianQueueRecord[] = [];

  async loadInvoiceForMoadian(invoiceId: string) {
    return this.invoices.get(invoiceId) ?? null;
  }

  async findByInvoiceId(invoiceId: string) {
    return this.queue.find((q) => q.invoiceId === invoiceId) ?? null;
  }

  async listQueue(limit: number) {
    return this.queue.slice(0, limit);
  }

  async insertQueueItem(rec: MoadianQueueRecord) {
    this.queue.push(rec);
  }

  async updateQueueStatus(params: {
    id: string;
    status: MoadianQueueRecord['status'];
    responseRef?: string | null;
    errorCause?: string | null;
    recoveryHint?: string | null;
    incrementAttempt?: boolean;
  }) {
    const idx = this.queue.findIndex((q) => q.id === params.id);
    if (idx < 0) return null;
    const prev = this.queue[idx];
    const next: MoadianQueueRecord = {
      ...prev,
      status: params.status,
      responseRef: params.responseRef ?? prev.responseRef,
      errorCause: params.errorCause ?? null,
      recoveryHint: params.recoveryHint ?? null,
      attemptCount: params.incrementAttempt ? prev.attemptCount + 1 : prev.attemptCount,
      updatedAt: '2026-06-01T12:05:00.000Z',
    };
    this.queue[idx] = next;
    return next;
  }
}

test('buildMoadianPayloadFromInvoice uses exact Decimal math and locked settings_snapshot_json rate', () => {
  const taxId1 = buildDeterministicTaxId('AB1234', '2026-04-01', 'inv-100');
  const taxId2 = buildDeterministicTaxId('AB1234', '2026-04-01', 'inv-100');
  assert.equal(taxId1, taxId2);
  assert.equal(taxId1.length, 22);

  const built = buildMoadianPayloadFromInvoice(
    {
      invoiceId: 'inv-100',
      invoiceNumber: 'INV-100',
      invoiceDate: '2026-04-01',
      documentStatus: 'posted',
      subtotal: '2000000',
      discount: '200000',
      taxPercent: '10', // mutated live column — MUST be overridden by snapshot
      taxAmount: '162000',
      totalAmount: '1962000',
      buyerName: 'فروشگاه نمونه',
      settingsSnapshotJson: JSON.stringify({ appliedVatPercent: '9', taxRuleCode: 'VAT_1402_9' }),
    },
    'AB1234'
  );

  assert.equal(built.taxableAmount, '1800000');
  assert.equal(built.vatPercent, '9');
  assert.equal(built.taxRuleCode, 'VAT_1402_9');
  assert.equal(built.vatAmount, '162000');
  assert.equal(built.totalAmount, '1962000');
  const parsed = JSON.parse(built.payloadJson);
  assert.equal(parsed.header.vra, '9');
  assert.equal(parsed.meta.snapshotLocked, true);
});

test('MoadianService rejects drafts, enforces idempotency, RBAC, and rejection error causes', async () => {
  const store = new InMemoryMoadianStore();
  store.invoices.set('inv-draft', {
    invoiceId: 'inv-draft',
    invoiceNumber: 'DR-1',
    invoiceDate: '2026-04-01',
    documentStatus: 'draft',
    subtotal: '1000',
    discount: '0',
    taxPercent: '10',
    taxAmount: '100',
    totalAmount: '1100',
  });
  store.invoices.set('inv-ok', {
    invoiceId: 'inv-ok',
    invoiceNumber: 'INV-500',
    invoiceDate: '2026-04-02',
    documentStatus: 'posted',
    subtotal: '1000000',
    discount: '0',
    taxPercent: '10',
    taxAmount: '100000',
    totalAmount: '1100000',
    settingsSnapshotJson: JSON.stringify({ appliedVatPercent: '10', taxRuleCode: 'VAT_10' }),
  });

  const svc = new MoadianService({ store, memoryId: 'MEM001', environment: 'sandbox' });
  const admin = makeUser(true);
  const viewerNoPerm = makeUser(false, {});

  // RBAC
  const denied = await svc.enqueueInvoice(viewerNoPerm, 'inv-ok');
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);

  // Draft blocked
  const draftRes = await svc.enqueueInvoice(admin, 'inv-draft');
  assert.equal(draftRes.ok, false);
  assert.equal(draftRes.status, 409);

  // First enqueue succeeds
  const first = await svc.enqueueInvoice(admin, 'inv-ok');
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.deduplicated, false);
  assert.equal(first.record.status, 'queued');

  // Second enqueue deduplicates (Rule 18)
  const second = await svc.enqueueInvoice(admin, 'inv-ok');
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.deduplicated, true);
  assert.equal(second.record.id, first.record.id);
  assert.equal(store.queue.length, 1);

  // Rejected requires errorCause
  const badReject = await svc.recordManualOrSandboxResult(admin, {
    queueId: first.record.id,
    status: 'rejected',
  });
  assert.equal(badReject.ok, false);
  assert.equal(badReject.status, 400);

  const rejected = await svc.recordManualOrSandboxResult(admin, {
    queueId: first.record.id,
    status: 'rejected',
    errorCause: 'کد اقتصادی خریدار نامعتبر است',
    recoveryHint: 'اطلاعات طرف‌حساب را اصلاح و مجدداً ارسال کنید',
  });
  assert.equal(rejected.ok, true);
  if (!rejected.ok) return;
  assert.equal(rejected.record.attemptCount, 1);
  assert.equal(rejected.record.status, 'rejected');
});

test('BackupDrillService blocks system DBs and path traversal, requires admin, and verifies CHECKSUM drills', async () => {
  const badSysDb = buildSafeBackupPlan({ databaseName: 'master', backupDir: 'C:\\MizanBackups' });
  assert.equal(badSysDb.ok, false);

  const badTraversal = buildSafeBackupPlan({ databaseName: 'Mizan_Co_PARS', backupDir: 'C:\\backups\\..\\windows' });
  assert.equal(badTraversal.ok, false);

  const okPlan = buildSafeBackupPlan({
    databaseName: 'Mizan_Co_PARS',
    backupDir: 'C:\\MizanBackups',
    timestampIso: '2026-06-01T12:00:00.000Z',
  });
  assert.equal(okPlan.ok, true);
  if (!okPlan.ok) return;
  assert.ok(okPlan.plan.backupSql.includes('WITH CHECKSUM'));
  assert.ok(okPlan.plan.verifySql.includes('RESTORE VERIFYONLY'));

  let executed = 0;
  const svc = new BackupDrillService({
    async executeBackupAndVerify(plan) {
      executed += 1;
      assert.equal(plan.databaseName, 'Mizan_Co_PARS');
      return { ok: true };
    },
  });

  const nonAdmin = makeUser(false, { settings_manage: true });
  const denied = await svc.runDrill(nonAdmin, { databaseName: 'Mizan_Co_PARS', executeLive: true });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);
  assert.equal(executed, 0);

  const admin = makeUser(true);
  const verified = await svc.runDrill(admin, {
    databaseName: 'Mizan_Co_PARS',
    backupDir: 'C:\\MizanBackups',
    executeLive: true,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.result?.status, 'verified');
  assert.equal(verified.result?.checksumVerified, true);
  assert.equal(executed, 1);
  assert.equal(svc.listHistory().length, 1);
});
