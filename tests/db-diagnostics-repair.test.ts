import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_MASTER_TABLES,
  REQUIRED_V7_TABLES,
  REQUIRED_V8_PERIOD_LOCK_TRIGGERS,
  REQUIRED_V8_TABLES,
  executeApprovedDbRepairs,
  runLiveDbDiagnostics,
  type DbDiagnosticsProbe,
  type DbRepairExecutor,
} from '../server/dbDiagnosticsRepairService.ts';
import { REQUIRED_SECURITY_TRIGGERS } from '../server/sqlReadinessService.ts';
import {
  SQL_MIGRATIONS,
  computeMigrationChecksum,
  getLatestSchemaVersion,
} from '../server/sqlMigrations.ts';
import { SQL_COLLECTION_TABLES } from '../shared/sqlSchema.ts';
import { GENESIS_AUDIT_HASH, buildChainedAuditRecord } from '../server/auditChainService.ts';

function createHealthyMockProbe(): DbDiagnosticsProbe {
  const validAudit = buildChainedAuditRecord(
    {
      action: 'TEST',
      entityType: 'system',
      summary: 'بررسی سلامت دیتابیس',
      createdAt: '2026-06-01T00:00:00.000Z',
    },
    GENESIS_AUDIT_HASH
  );
  const allTables = [
    ...REQUIRED_V7_TABLES,
    ...REQUIRED_V8_TABLES,
    ...REQUIRED_MASTER_TABLES,
    'mizan_sync_meta',
    ...SQL_COLLECTION_TABLES.map((d) => d.tableName),
  ];

  return {
    databaseName: 'Mizan_Co_MAIN_FY1405',
    serverName: 'localhost\\SQLEXPRESS',
    async ping() {
      return { ok: true, latencyMs: 12, serverVersion: '16.0' };
    },
    async getAppliedMigrations() {
      return SQL_MIGRATIONS.map((m) => ({
        version: m.version,
        name: m.name,
        checksum: computeMigrationChecksum(m),
      }));
    },
    async getCurrentSqlLogin() {
      return 'mizan_app';
    },
    async getTriggers() {
      return [
        ...REQUIRED_SECURITY_TRIGGERS.map((name) => ({ name, isDisabled: false })),
        ...REQUIRED_V8_PERIOD_LOCK_TRIGGERS.map((name) => ({ name, isDisabled: false })),
      ];
    },
    async getExistingTables() {
      return allTables;
    },
    async getCoreDefaultsStatus() {
      return { hasBranch: true, hasWarehouse: true, hasAdminGroup: true, hasCounters: true };
    },
    async getDbMetadataStatus() {
      return { exists: true, schemaVersion: getLatestSchemaVersion() };
    },
    async getDataFilePath() {
      return 'D:\\MizanData\\Mizan_Co_MAIN_FY1405.mdf';
    },
    async getUnbalancedVoucherCount() {
      return 0;
    },
    async getAuditRecords() {
      return [validAudit];
    },
    async getMissingV8Columns() {
      return [];
    },
    async getAuditRelationalStats() {
      return {
        accountsCount: 12,
        mizanAccountsCount: 12,
        categoriesCount: 4,
        productsMissingCategoryId: 0,
        orphanReturnsCount: 0,
        orphanInvoiceFiscalPeriods: 0,
        orphanJournalFiscalPeriods: 0,
      };
    },
  };
}

test('REQUIRED_SECURITY_TRIGGERS matches the exact triggers created by Migration v6', () => {
  const mig6 = SQL_MIGRATIONS.find((m) => m.version === 6);
  assert.ok(mig6, 'Migration v6 must exist');
  const created = mig6.statements
    .map((s) => s.match(/CREATE TRIGGER\s+dbo\.(TR_[A-Za-z0-9_]+)/i)?.[1])
    .filter((x): x is string => Boolean(x))
    .sort();
  const required = [...REQUIRED_SECURITY_TRIGGERS].sort();
  assert.deepEqual(required, created);
});

test('REQUIRED_V8_PERIOD_LOCK_TRIGGERS matches the exact triggers created by Migration v8', () => {
  const mig8 = SQL_MIGRATIONS.find((m) => m.version === 8);
  assert.ok(mig8, 'Migration v8 must exist');
  const created = mig8.statements
    .map((s) => s.match(/CREATE TRIGGER\s+dbo\.(TR_[A-Za-z0-9_]+)/i)?.[1])
    .filter((x): x is string => Boolean(x))
    .sort();
  const required = [...REQUIRED_V8_PERIOD_LOCK_TRIGGERS].sort();
  assert.deepEqual(required, created);
});

test('runLiveDbDiagnostics returns offline status when SQL Server is disconnected', async () => {
  const report = await runLiveDbDiagnostics(null);
  assert.equal(report.ok, false);
  assert.equal(report.connected, false);
  assert.equal(report.overallStatus, 'skipped_offline');
  assert.equal(report.repairableActionIds.length, 0);
});

test('runLiveDbDiagnostics reports healthy database with zero failures or warnings', async () => {
  const report = await runLiveDbDiagnostics(createHealthyMockProbe());
  assert.equal(report.ok, true);
  assert.equal(report.connected, true);
  assert.equal(report.overallStatus, 'pass');
  assert.equal(report.summary.failed, 0);
  assert.equal(report.summary.warnings, 0);
  assert.equal(report.summary.repairableCount, 0);
});

test('runLiveDbDiagnostics detects issues and enforces confirmation and allowlist on repairs', async () => {
  let state = {
    hasV7: false,
    triggersEnabled: false,
    hasMirror: false,
    hasMaster: false,
    hasDefaults: false,
    metaVersion: 5,
    auditCalls: 0,
    executed: [] as string[],
  };

  const probe: DbDiagnosticsProbe = {
    ...createHealthyMockProbe(),
    async getAppliedMigrations() {
      return SQL_MIGRATIONS.filter((m) => (state.hasV7 ? true : m.version < 7)).map((m) => ({
        version: m.version,
        name: m.name,
        checksum: computeMigrationChecksum(m),
      }));
    },
    async getCurrentSqlLogin() {
      return 'sa';
    },
    async getTriggers() {
      return state.triggersEnabled
        ? [
            ...REQUIRED_SECURITY_TRIGGERS.map((name) => ({ name, isDisabled: false })),
            ...REQUIRED_V8_PERIOD_LOCK_TRIGGERS.map((name) => ({ name, isDisabled: false })),
          ]
        : [{ name: 'TR_invoices_no_delete', isDisabled: true }];
    },
    async getExistingTables() {
      const list: string[] = [];
      if (state.hasV7) list.push(...REQUIRED_V7_TABLES, ...REQUIRED_V8_TABLES);
      if (state.hasMaster) list.push(...REQUIRED_MASTER_TABLES);
      if (state.hasMirror) {
        list.push('mizan_sync_meta', ...SQL_COLLECTION_TABLES.map((d) => d.tableName));
      }
      return list;
    },
    async getCoreDefaultsStatus() {
      return {
        hasBranch: state.hasDefaults,
        hasWarehouse: state.hasDefaults,
        hasAdminGroup: state.hasDefaults,
        hasCounters: state.hasDefaults,
      };
    },
    async getDbMetadataStatus() {
      return { exists: true, schemaVersion: state.metaVersion };
    },
    async getDataFilePath() {
      return 'C:\\SQLData\\Mizan_Co_MAIN_FY1405.mdf';
    },
    async getUnbalancedVoucherCount() {
      return 2;
    },
  };

  const executor: DbRepairExecutor = {
    async runPendingMigrations() {
      state.executed.push('run_pending_migrations');
      state.hasV7 = true;
      return { currentVersion: getLatestSchemaVersion(), appliedCount: 1 };
    },
    async reapplySecurityTriggers() {
      state.executed.push('reapply_security_triggers');
      state.triggersEnabled = true;
      return { restored: ['TR_invoices_immutable'], enabled: ['TR_invoices_no_delete'] };
    },
    async ensureMirrorTables() {
      state.executed.push('ensure_mirror_tables');
      state.hasMirror = true;
      return { tableCount: SQL_COLLECTION_TABLES.length + 1 };
    },
    async ensureMasterRegistry() {
      state.executed.push('ensure_master_registry');
      state.hasMaster = true;
      return { appliedCount: 1 };
    },
    async seedCoreDefaults() {
      state.executed.push('seed_core_defaults');
      state.hasDefaults = true;
      return { seeded: ['شعبه مرکزی', 'انبار مرکزی'] };
    },
    async ensureDbMetadata(version) {
      state.executed.push('ensure_db_metadata');
      state.metaVersion = version;
    },
    async testWriteReadCleanup() {
      state.executed.push('test_write_read_cleanup');
      return { latencyMs: 5, testCode: 'TEST-1234' };
    },
    async recordRepairAudit() {
      state.auditCalls += 1;
      return true;
    },
  };

  // 1. Detect all issues accurately; ensure manual-only items are NOT marked auto-repairable
  const initialReport = await runLiveDbDiagnostics(probe);
  assert.equal(initialReport.ok, false);
  assert.equal(initialReport.checks.find((c) => c.id === 'least_privilege_login')?.canAutoRepair, false);
  assert.equal(initialReport.checks.find((c) => c.id === 'storage_drive')?.canAutoRepair, false);
  assert.equal(initialReport.checks.find((c) => c.id === 'unbalanced_vouchers')?.canAutoRepair, false);
  assert.ok(initialReport.repairableActionIds.includes('run_pending_migrations'));
  assert.ok(initialReport.repairableActionIds.includes('reapply_security_triggers'));
  assert.ok(initialReport.repairableActionIds.includes('ensure_mirror_tables'));

  // 2. Reject without explicit confirmation
  const unconfirmed = await executeApprovedDbRepairs(probe, executor, {
    confirmed: false,
    actionIds: initialReport.repairableActionIds,
    actorUserId: 'u-1',
    actorName: 'مدیر',
  });
  assert.equal(unconfirmed.ok, false);
  assert.equal(unconfirmed.status, 400);
  assert.equal(unconfirmed.code, 'CONFIRMATION_REQUIRED');
  assert.equal(state.executed.length, 0);

  // 3. Reject unknown / injected action IDs
  const invalidAction = await executeApprovedDbRepairs(probe, executor, {
    confirmed: true,
    actionIds: ['run_pending_migrations', 'DROP_TABLES'],
    actorUserId: 'u-1',
    actorName: 'مدیر',
  });
  assert.equal(invalidAction.ok, false);
  assert.equal(invalidAction.status, 400);
  assert.equal(invalidAction.code, 'INVALID_REPAIR_ACTIONS');
  assert.equal(state.executed.length, 0);

  // 4. Execute approved allowlisted repairs and verify post-repair report + audit log
  const repaired = await executeApprovedDbRepairs(probe, executor, {
    confirmed: true,
    actionIds: initialReport.repairableActionIds,
    actorUserId: 'u-1',
    actorName: 'مدیر سیستم',
  });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.status, 200);
  assert.equal(repaired.auditLogged, true);
  assert.equal(state.auditCalls, 1);
  assert.equal(repaired.report.repairableActionIds.length, 0);
  assert.equal(repaired.report.checks.find((c) => c.id === 'schema_version')?.status, 'pass');
  assert.equal(repaired.report.checks.find((c) => c.id === 'security_triggers')?.status, 'pass');
  assert.equal(repaired.report.checks.find((c) => c.id === 'mirror_tables')?.status, 'pass');
  assert.equal(repaired.report.checks.find((c) => c.id === 'v7_tables')?.status, 'pass');
  // Unbalanced vouchers remain reported for manual accounting review (never silently altered)
  assert.equal(repaired.report.checks.find((c) => c.id === 'unbalanced_vouchers')?.status, 'fail');
});

test('runLiveDbDiagnostics detects Migration v8 gaps, orphan refs, and runs approved backfill safely', async () => {
  let state = {
    hasV8: false,
    hasV8Triggers: false,
    hasBackfill: false,
    executed: [] as string[],
    auditCalls: 0,
  };

  const probe: DbDiagnosticsProbe = {
    ...createHealthyMockProbe(),
    async getAppliedMigrations() {
      return SQL_MIGRATIONS.filter((m) => (state.hasV8 ? true : m.version < 8)).map((m) => ({
        version: m.version,
        name: m.name,
        checksum: computeMigrationChecksum(m),
      }));
    },
    async getTriggers() {
      return [
        ...REQUIRED_SECURITY_TRIGGERS.map((name) => ({ name, isDisabled: false })),
        ...(state.hasV8Triggers
          ? REQUIRED_V8_PERIOD_LOCK_TRIGGERS.map((name) => ({ name, isDisabled: false }))
          : [{ name: 'TR_inventory_vouchers_period_lock', isDisabled: true }]),
      ];
    },
    async getExistingTables() {
      return [
        ...REQUIRED_V7_TABLES,
        ...(state.hasV8 ? REQUIRED_V8_TABLES : []),
        ...REQUIRED_MASTER_TABLES,
        'mizan_sync_meta',
        ...SQL_COLLECTION_TABLES.map((d) => d.tableName),
      ];
    },
    async getDbMetadataStatus() {
      return { exists: true, schemaVersion: state.hasV8 ? getLatestSchemaVersion() : 7 };
    },
    async getMissingV8Columns() {
      return state.hasV8 ? [] : ['checks.sayad_id', 'journal_voucher_lines.account_id'];
    },
    async getAuditRelationalStats() {
      return {
        accountsCount: state.hasBackfill ? 10 : 0,
        mizanAccountsCount: 10,
        categoriesCount: state.hasBackfill ? 3 : 0,
        productsMissingCategoryId: state.hasBackfill ? 0 : 4,
        orphanReturnsCount: 2,
        orphanInvoiceFiscalPeriods: 1,
        orphanJournalFiscalPeriods: 0,
      };
    },
  };

  const executor: DbRepairExecutor = {
    async runPendingMigrations() {
      state.executed.push('run_pending_migrations');
      state.hasV8 = true;
      return { currentVersion: getLatestSchemaVersion(), appliedCount: 1 };
    },
    async reapplySecurityTriggers() {
      state.executed.push('reapply_security_triggers');
      state.hasV8Triggers = true;
      return {
        restored: ['TR_treasury_transactions_period_lock'],
        enabled: ['TR_inventory_vouchers_period_lock'],
      };
    },
    async ensureMirrorTables() {
      return { tableCount: SQL_COLLECTION_TABLES.length + 1 };
    },
    async ensureMasterRegistry() {
      return { appliedCount: 0 };
    },
    async seedCoreDefaults() {
      return { seeded: [] };
    },
    async ensureDbMetadata() {
      state.executed.push('ensure_db_metadata');
    },
    async backfillAccountsAndCategories() {
      state.executed.push('backfill_accounts_and_categories');
      state.hasBackfill = true;
      return { accountsInserted: 10, categoriesCreated: 3, productsLinked: 4 };
    },
    async testWriteReadCleanup() {
      return { latencyMs: 4, testCode: 'TEST-9999' };
    },
    async recordRepairAudit() {
      state.auditCalls += 1;
      return true;
    },
  };

  const initial = await runLiveDbDiagnostics(probe);
  assert.equal(initial.checks.find((c) => c.id === 'v8_tables')?.status, 'fail');
  assert.equal(initial.checks.find((c) => c.id === 'v8_columns')?.status, 'fail');
  assert.equal(initial.checks.find((c) => c.id === 'v8_period_lock_triggers')?.status, 'fail');
  assert.equal(initial.checks.find((c) => c.id === 'accounts_and_categories_backfill')?.status, 'warn');
  assert.equal(initial.checks.find((c) => c.id === 'relational_orphans')?.status, 'warn');
  assert.equal(initial.checks.find((c) => c.id === 'relational_orphans')?.canAutoRepair, false);
  assert.ok(initial.repairableActionIds.includes('backfill_accounts_and_categories'));

  const blocked = await executeApprovedDbRepairs(probe, executor, {
    confirmed: false,
    actionIds: ['backfill_accounts_and_categories'],
    actorUserId: 'u-1',
    actorName: 'مدیر',
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'CONFIRMATION_REQUIRED');
  assert.equal(state.executed.length, 0);

  const repaired = await executeApprovedDbRepairs(probe, executor, {
    confirmed: true,
    actionIds: initial.repairableActionIds,
    actorUserId: 'u-1',
    actorName: 'مدیر سیستم',
  });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.auditLogged, true);
  assert.equal(state.auditCalls, 1);
  assert.ok(state.executed.includes('backfill_accounts_and_categories'));
  assert.equal(repaired.report.checks.find((c) => c.id === 'v8_tables')?.status, 'pass');
  assert.equal(repaired.report.checks.find((c) => c.id === 'v8_columns')?.status, 'pass');
  assert.equal(repaired.report.checks.find((c) => c.id === 'v8_period_lock_triggers')?.status, 'pass');
  assert.equal(repaired.report.checks.find((c) => c.id === 'accounts_and_categories_backfill')?.status, 'pass');
  // Relational orphans remain flagged for manual review (never silently deleted)
  assert.equal(repaired.report.checks.find((c) => c.id === 'relational_orphans')?.status, 'warn');
  assert.equal(repaired.report.checks.find((c) => c.id === 'relational_orphans')?.canAutoRepair, false);
});

