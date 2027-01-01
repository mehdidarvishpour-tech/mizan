import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CHART_ACCOUNTS,
  buildFiscalPeriodClosingAndOpening,
  buildLedgerReportsFromPosted,
  getModuleIntegrationMatrix,
  reconcileAllControlAccounts,
  type PostedJournalEntryInput,
} from '../server/accounting/index.ts';
import { BackupDrillService, buildSafeBackupPlan } from '../server/backupDrillService.ts';
import type { PublicUserDto } from '../server/authService.ts';

test('PROMPT08-1: All 11 required modules are connected to the central accounting engine', () => {
  const matrix = getModuleIntegrationMatrix();
  assert.equal(matrix.length, 11);
  assert.ok(matrix.every((m) => m.connectedToCentralEngine));
  const ids = new Set(matrix.map((m) => m.moduleId));
  for (const required of [
    'accounting_coding',
    'purchases',
    'sales',
    'receipts',
    'payments',
    'contacts',
    'inventory',
    'cash',
    'bank',
    'journal_vouchers',
    'financial_reports',
  ]) {
    assert.ok(ids.has(required), `Missing required module in integration matrix: ${required}`);
  }
});

test('PROMPT08-2: Control-account reconciliation verifies all 7 pairs and flags exact mismatches', () => {
  const okReport = reconcileAllControlAccounts({
    customersGl: '1500000',
    customersSubledger: '1500000',
    suppliersGl: '900000',
    suppliersSubledger: '900000',
    inventoryGl: '3200000',
    inventoryValuation: '3200000',
    cashGl: '450000',
    cashOperational: '450000',
    bankGl: '5100000',
    bankOperational: '5100000',
    notesReceivableGl: '800000',
    openReceivedChecks: '800000',
    notesPayableGl: '600000',
    openIssuedChecks: '600000',
  });
  assert.equal(okReport.rows.length, 7);
  assert.equal(okReport.allReconciled, true);
  assert.equal(okReport.mismatchCount, 0);

  const mismatchReport = reconcileAllControlAccounts({
    customersGl: '1500000',
    customersSubledger: '1450000',
    suppliersGl: '900000',
    suppliersSubledger: '900000',
    inventoryGl: '3200000',
    inventoryValuation: '3100000',
    cashGl: '450000',
    cashOperational: '450000',
    bankGl: '5100000',
    bankOperational: '5100000',
    notesReceivableGl: '800000',
    openReceivedChecks: '800000',
    notesPayableGl: '600000',
    openIssuedChecks: '600000',
  });
  assert.equal(mismatchReport.allReconciled, false);
  assert.equal(mismatchReport.mismatchCount, 2);
  assert.equal(mismatchReport.rows.find((r) => r.key === 'customers')?.diff, '50000');
  assert.equal(mismatchReport.rows.find((r) => r.key === 'inventory')?.diff, '100000');
});

test('PROMPT08-3 & 4: Full fiscal lifecycle (opening -> ops -> adjusting -> closing -> next opening) & ledgers/cash-flow/cost-centers', () => {
  const c = DEFAULT_CHART_ACCOUNTS;
  const entries: PostedJournalEntryInput[] = [
    // Opening entry
    {
      voucherId: 'v-open',
      voucherNumber: 'JV-001',
      postingDate: '2026-03-21',
      description: 'سند افتتاحیه دوره ۱۴۰۵',
      lines: [
        { accountCode: c.cash.code, accountName: c.cash.name, debit: '1000000', credit: '0' },
        { accountCode: c.inventory.code, accountName: c.inventory.name, debit: '2000000', credit: '0' },
        { accountCode: c.openingEquity.code, accountName: c.openingEquity.name, debit: '0', credit: '3000000' },
      ],
    },
    // Sale + COGS
    {
      voucherId: 'v-sale',
      voucherNumber: 'JV-002',
      postingDate: '2026-05-01',
      description: 'فروش کالا',
      lines: [
        { accountCode: c.accountsReceivable.code, accountName: c.accountsReceivable.name, debit: '1500000', credit: '0', contactId: 'cust-1' },
        { accountCode: c.salesRevenue.code, accountName: c.salesRevenue.name, debit: '0', credit: '1500000', costCenterId: 'cc-sales' },
        { accountCode: c.cogs.code, accountName: c.cogs.name, debit: '800000', credit: '0', costCenterId: 'cc-sales' },
        { accountCode: c.inventory.code, accountName: c.inventory.name, debit: '0', credit: '800000' },
      ],
    },
    // Receipt from customer
    {
      voucherId: 'v-rec',
      voucherNumber: 'JV-003',
      postingDate: '2026-05-10',
      description: 'دریافت از مشتری',
      lines: [
        { accountCode: c.bank.code, accountName: c.bank.name, debit: '1000000', credit: '0' },
        { accountCode: c.accountsReceivable.code, accountName: c.accountsReceivable.name, debit: '0', credit: '1000000', contactId: 'cust-1' },
      ],
    },
    // Adjusting expense entry
    {
      voucherId: 'v-adj',
      voucherNumber: 'JV-004',
      postingDate: '2027-03-20',
      description: 'سند تعدیل هزینه اجاره',
      lines: [
        { accountCode: c.operatingExpense.code, accountName: c.operatingExpense.name, debit: '200000', credit: '0', costCenterId: 'cc-admin' },
        { accountCode: c.cash.code, accountName: c.cash.name, debit: '0', credit: '200000' },
      ],
    },
  ];

  // Verify ledgers, cash flow & cost center performance
  const ledgers = buildLedgerReportsFromPosted(entries);
  assert.equal(ledgers.journalLedger.length, 11);
  assert.ok(ledgers.generalLedger.length >= 4);
  assert.equal(ledgers.detailLedger.length, 1);
  assert.equal(ledgers.detailLedger[0].netDebitBalance, '500000'); // 1,500,000 - 1,000,000
  assert.equal(ledgers.cashFlowStatement.operatingInflow, '1000000');
  assert.equal(ledgers.cashFlowStatement.operatingOutflow, '200000');
  assert.equal(ledgers.cashFlowStatement.operatingNet, '800000');
  assert.equal(ledgers.cashFlowStatement.financingNet, '1000000');
  assert.equal(ledgers.cashFlowStatement.netCashChange, '1800000');
  assert.equal(ledgers.costCenterReport.find((r) => r.costCenterId === 'cc-sales')?.netPerformance, '700000');
  assert.equal(ledgers.costCenterReport.find((r) => r.costCenterId === 'cc-admin')?.netPerformance, '-200000');

  // Verify closing & opening carry-forward: Net Profit = 1,500,000 - 800,000 - 200,000 = 500,000
  const closing = buildFiscalPeriodClosingAndOpening({
    closingPeriodCode: '1405',
    nextPeriodCode: '1406',
    closingDate: '2027-03-20',
    nextOpeningDate: '2027-03-21',
    postedEntries: entries,
    failedSourceRefCount: 0,
  });
  assert.equal(closing.ok, true);
  assert.equal(closing.netProfitLoss, '500000');
  // Assets = Cash 800k + Bank 1M + AR 500k + Inv 1.2M = 3.5M; Equity = Capital 3M + Retained 500k = 3.5M
  assert.equal(closing.openingTotalDebit, '3500000');

  // Closing MUST be blocked if there are failed AccountingSourceReferences
  const blocked = buildFiscalPeriodClosingAndOpening({
    closingPeriodCode: '1405',
    nextPeriodCode: '1406',
    closingDate: '2027-03-20',
    nextOpeningDate: '2027-03-21',
    postedEntries: entries,
    failedSourceRefCount: 2,
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? '', /خطای ثبت حسابداری/);
});

test('PROMPT08-5: Backup & restore verification plan blocks unsafe paths/system DBs and tracks drill history', async () => {
  // Unsafe DB name & C: drive & path traversal blocked
  assert.equal(buildSafeBackupPlan({ databaseName: 'master', backupDir: 'D:\\MizanBackups' }).ok, false);
  assert.equal(buildSafeBackupPlan({ databaseName: 'MizanDB', backupDir: 'C:\\Backups' }).ok, false);
  assert.equal(buildSafeBackupPlan({ databaseName: 'MizanDB', backupDir: 'D:\\Mizan\\..\\hack' }).ok, false);

  const safePlan = buildSafeBackupPlan({
    databaseName: 'Mizan_TestDB',
    backupDir: 'D:\\MizanBackups',
    timestampIso: '2027-01-01T10:00:00.000Z',
  });
  assert.equal(safePlan.ok, true);
  if (safePlan.ok) {
    assert.match(safePlan.plan.backupSql, /WITH CHECKSUM/);
    assert.match(safePlan.plan.verifySql, /RESTORE VERIFYONLY/);
  }

  // Simulated backup drill with checksum verification + history log
  const drill = new BackupDrillService({
    async executeBackupAndVerify() {
      return { ok: true };
    },
  });
  const adminUser = {
    id: 'u-admin',
    username: 'admin',
    fullName: 'مدیر سیستم',
    isAdmin: true,
    isActive: true,
    permissions: [],
    createdAt: '2027-01-01T00:00:00.000Z',
  } as unknown as PublicUserDto;

  const nonAdmin = { ...adminUser, id: 'u-staff', isAdmin: false } as unknown as PublicUserDto;
  const denied = await drill.runDrill(nonAdmin, { databaseName: 'Mizan_TestDB', backupDir: 'D:\\MizanBackups' });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);

  const ok = await drill.runDrill(adminUser, {
    databaseName: 'Mizan_TestDB',
    backupDir: 'D:\\MizanBackups',
    executeLive: true,
  });
  assert.equal(ok.ok, true);
  assert.equal(drill.listHistory().length, 1);
  assert.equal(drill.listHistory()[0].checksumVerified, true);
});
