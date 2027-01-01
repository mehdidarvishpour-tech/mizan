import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SQL_MIGRATIONS, getLatestSchemaVersion } from '../server/sqlMigrations.ts';
import {
  ReconciliationManager,
  RuleVersioningManager,
  buildControlDashboardSummary,
  compareSimulationMethods,
  detectEffectiveDateOverlap,
  diffRuleVersions,
  runAdvancedReconciliation,
  simulateAccountingPosting,
  type ConfigAccountDto,
} from '../server/accounting/index.ts';

const SAMPLE_ACCOUNTS: ConfigAccountDto[] = [
  { id: '1', code: '111101', name: 'صندوق نقدی', level: 3, category: 'asset', nature: 'debit', parentId: null, isSystem: true, isActive: true },
  { id: '2', code: '111102', name: 'بانک و حساب جاری', level: 3, category: 'asset', nature: 'debit', parentId: null, isSystem: true, isActive: true },
  { id: '3', code: '112101', name: 'حساب‌های دریافتنی تجاری', level: 3, category: 'asset', nature: 'debit', parentId: null, isSystem: true, isActive: true },
  { id: '4', code: '113001', name: 'موجودی کالای انبار', level: 3, category: 'asset', nature: 'debit', parentId: null, isSystem: true, isActive: true },
  { id: '5', code: '211101', name: 'حساب‌های پرداختنی تجاری', level: 3, category: 'liability', nature: 'credit', parentId: null, isSystem: true, isActive: true },
  { id: '6', code: '411101', name: 'درآمد فروش کالا', level: 3, category: 'revenue', nature: 'credit', parentId: null, isSystem: true, isActive: true },
  { id: '7', code: '412101', name: 'برگشت از فروش و تخفیفات', level: 3, category: 'revenue', nature: 'debit', parentId: null, isSystem: true, isActive: true },
  { id: '8', code: '511101', name: 'بهای تمام‌شده کالای فروش‌رفته', level: 3, category: 'expense', nature: 'debit', parentId: null, isSystem: true, isActive: true },
  { id: '9', code: '512101', name: 'خرید کالا (ادواری)', level: 3, category: 'expense', nature: 'debit', parentId: null, isSystem: true, isActive: true },
  { id: '10', code: '611101', name: 'هزینه‌های عملیاتی و عمومی', level: 3, category: 'expense', nature: 'debit', parentId: null, isSystem: true, isActive: true },
];

describe('PROMPT 09 — Migration v11 Schema Extensions', () => {
  it('extends existing v10 rule tables cleanly without duplicates and creates isolated scenario + reconciliation tables', () => {
    assert.ok(getLatestSchemaVersion() >= 11);
    const m11 = SQL_MIGRATIONS.find((m) => m.version === 11);
    assert.ok(m11, 'Migration v11 must exist');
    assert.equal(m11.name, '011_advanced_accounting_control');
    const joined = m11.statements.join('\n');
    // Extends existing tables
    assert.match(joined, /ALTER TABLE dbo\.accounting_operation_rules/);
    assert.match(joined, /ALTER TABLE dbo\.accounting_config_versions/);
    // Creates isolated simulation table & reconciliation table with all 15 required columns
    assert.match(joined, /CREATE TABLE dbo\.AccountingSimulationScenarios/);
    assert.match(joined, /CREATE TABLE dbo\.ReconciliationResults/);
    for (const col of [
      'ReconciliationID',
      'CompanyID',
      'BranchID',
      'ReconciliationType',
      'AccountID',
      'SourceModule',
      'SourceBalance',
      'AccountingBalance',
      'DifferenceAmount',
      'ReconciliationDate',
      'Status',
      'Description',
      'ResolutionType',
      'ResolvedBy',
      'ResolvedAt',
    ]) {
      assert.ok(joined.includes(col), `Missing required column ${col} in ReconciliationResults`);
    }
    for (const status of ['matched', 'mismatched', 'investigating', 'resolved', 'pending_approval', 'unresolved']) {
      assert.ok(joined.includes(`N'${status}'`), `Missing required status ${status}`);
    }
  });
});

describe('PROMPT 09 — All 12 Mandatory Advanced Control & Audit Scenarios', () => {
  it('1. Change debit account in a new rule version and track diff', () => {
    const mgr = new RuleVersioningManager();
    const v1 = mgr.createNewVersion({
      ruleCode: 'purchase_cash',
      ruleName: 'خرید نقدی',
      module: 'purchases',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-12-31',
      lines: [
        { lineOrder: 1, debitAccountCode: '113001', creditAccountCode: '111101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'نسخه اولیه',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    assert.equal(v1.ok, true);

    const v2 = mgr.createNewVersion({
      previousVersionId: v1.record!.RuleID,
      ruleCode: 'purchase_cash',
      ruleName: 'خرید نقدی',
      module: 'purchases',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2027-01-01',
      effectiveTo: null,
      lines: [
        { lineOrder: 1, debitAccountCode: '512101', creditAccountCode: '111101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'تغییر حساب بدهکار برای سال جدید',
      createdBy: 'حسابدار ارشد',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: false,
    });
    assert.equal(v2.ok, true);
    assert.equal(v2.record!.VersionNumber, 2);
    assert.equal(v2.record!.RuleStatus, 'pending_approval'); // Sensitive change needs approval
    assert.equal(v2.diff!.hasSensitiveChanges, true);
    assert.ok(v2.diff!.changes.some((c) => c.field === 'debitAccountCode' && c.previousValue === '113001' && c.newValue === '512101'));

    // Non-manager cannot approve
    const denied = mgr.approveVersion({ ruleId: v2.record!.RuleID, approvedBy: 'کاربر عادی', isFinancialManager: false });
    assert.equal(denied.ok, false);
    assert.equal(denied.errorCode, 'FORBIDDEN_APPROVAL');

    // Financial manager approves cleanly
    const approved = mgr.approveVersion({ ruleId: v2.record!.RuleID, approvedBy: 'مدیر مالی', isFinancialManager: true });
    assert.equal(approved.ok, true);
    assert.equal(approved.record!.RuleStatus, 'active');
  });

  it('2. Change credit account in a new rule version', () => {
    const mgr = new RuleVersioningManager();
    const v1 = mgr.createNewVersion({
      ruleCode: 'purchase_credit',
      ruleName: 'خرید نسیه',
      module: 'purchases',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-06-30',
      lines: [
        { lineOrder: 1, debitAccountCode: '113001', creditAccountCode: '211101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'نسخه اولیه خرید نسیه',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    const v2 = mgr.createNewVersion({
      previousVersionId: v1.record!.RuleID,
      ruleCode: 'purchase_credit',
      ruleName: 'خرید نسیه',
      module: 'purchases',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
      lines: [
        { lineOrder: 1, debitAccountCode: '113001', creditAccountCode: '111102', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'تسویه مستقیم از حساب بانک',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    assert.equal(v2.ok, true);
    assert.ok(v2.diff!.changes.some((c) => c.field === 'creditAccountCode' && c.previousValue === '211101' && c.newValue === '111102'));
  });

  it('3. Change amount calculation formula and verify simulation output', () => {
    const mgr = new RuleVersioningManager();
    const v1 = mgr.createNewVersion({
      ruleCode: 'sale_credit',
      ruleName: 'فروش نسیه',
      module: 'sales',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-12-31',
      lines: [
        { lineOrder: 1, debitAccountCode: '112101', creditAccountCode: '411101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'ثبت ناخالص فروش',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    const v2 = mgr.createNewVersion({
      previousVersionId: v1.record!.RuleID,
      ruleCode: 'sale_credit',
      ruleName: 'فروش نسیه',
      module: 'sales',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2027-01-01',
      effectiveTo: null,
      lines: [
        { lineOrder: 1, debitAccountCode: '112101', creditAccountCode: '411101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount - discountAmount' },
      ],
      changeReason: 'کسر تخفیف در فرمول فروش خالص',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    assert.equal(v2.ok, true);
    const diff = diffRuleVersions(v1.record!, v2.record!);
    assert.ok(diff.changes.some((c) => c.field === 'formulaExpr'));

    const sim = simulateAccountingPosting({
      sourceModule: 'sales',
      operation: 'sale_credit',
      postingDate: '2027-02-01',
      inventoryMethod: 'perpetual',
      goodsAmount: 10000000,
      discountAmount: 500000,
      customRule: {
        id: v2.record!.RuleID,
        operationCode: v2.record!.RuleCode,
        title: v2.record!.RuleName,
        module: v2.record!.Module,
        inventoryMethod: v2.record!.InventoryMethod,
        status: 'active',
        approvalLevel: 'manager',
        versionNumber: v2.record!.VersionNumber,
        previousVersion: 1,
        lines: v2.record!.Lines,
      },
    });
    assert.equal(sim.ok, true);
    assert.equal(sim.totalDebit, '9500000');
    assert.equal(sim.totalCredit, '9500000');
    assert.equal(sim.isBalanced, true);
  });

  it('4. Change inventory method periodic -> perpetual on valid future date and block overlapping dates', () => {
    const mgr = new RuleVersioningManager();
    const v1 = mgr.createNewVersion({
      ruleCode: 'purchase_cash',
      ruleName: 'خرید نقدی',
      module: 'purchases',
      companyId: 'co-1',
      inventoryMethod: 'periodic',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-12-31',
      lines: [
        { lineOrder: 1, debitAccountCode: '512101', creditAccountCode: '111101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'روش ادواری سال ۱۴۰۵',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    assert.equal(v1.ok, true);

    // Overlapping date MUST be rejected
    const overlapping = mgr.createNewVersion({
      previousVersionId: v1.record!.RuleID,
      ruleCode: 'purchase_cash',
      ruleName: 'خرید نقدی',
      module: 'purchases',
      companyId: 'co-1',
      inventoryMethod: 'both',
      effectiveFrom: '2026-10-01',
      effectiveTo: null,
      lines: [
        { lineOrder: 1, debitAccountCode: '113001', creditAccountCode: '111101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'تغییر هم‌پوشان غیرمجاز',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    assert.equal(overlapping.ok, false);
    assert.equal(overlapping.errorCode, 'DATE_OVERLAP');
    assert.equal(
      detectEffectiveDateOverlap(
        {
          RuleCode: 'purchase_cash',
          CompanyID: 'co-1',
          InventoryMethod: 'both',
          EffectiveFrom: '2026-10-01',
          EffectiveTo: null,
        },
        mgr.list('co-1')
      ).length,
      1
    );

    // Non-overlapping valid future date succeeds
    const v2 = mgr.createNewVersion({
      previousVersionId: v1.record!.RuleID,
      ruleCode: 'purchase_cash',
      ruleName: 'خرید نقدی',
      module: 'purchases',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2027-01-01',
      effectiveTo: null,
      lines: [
        { lineOrder: 1, debitAccountCode: '113001', creditAccountCode: '111101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'تغییر به روش دائمی از ابتدای سال ۱۴۰۶',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    assert.equal(v2.ok, true);
    assert.ok(v2.diff!.changes.some((c) => c.field === 'inventoryMethod'));
  });

  it('5. Simulate cash & credit purchase strictly isolated from live data', () => {
    const cashSim = simulateAccountingPosting({
      sourceModule: 'purchases',
      operation: 'purchase_cash',
      postingDate: '2027-01-01',
      inventoryMethod: 'perpetual',
      goodsAmount: 4000000,
    });
    assert.equal(cashSim.ok, true);
    assert.equal(cashSim.isolated, true);
    assert.equal(cashSim.mutatedRealData, false);
    assert.equal(cashSim.consumedVoucherNumber, false);
    assert.equal(cashSim.alteredInventory, false);
    assert.equal(cashSim.isBalanced, true);
    assert.equal(cashSim.totalDebit, '4000000');

    const creditSim = simulateAccountingPosting({
      sourceModule: 'purchases',
      operation: 'purchase_credit',
      postingDate: '2027-01-01',
      inventoryMethod: 'periodic',
      goodsAmount: 7500000,
      vatAmount: 750000,
    });
    assert.equal(creditSim.ok, true);
    assert.equal(creditSim.isBalanced, true);
    assert.equal(creditSim.totalDebit, '8250000');
    assert.ok(creditSim.rows.some((r) => r.accountCode === '512101')); // periodic purchases account
  });

  it('6. Simulate sale & sale return and compare perpetual vs periodic side-by-side', () => {
    const comp = compareSimulationMethods({
      sourceModule: 'sales',
      operation: 'sale_credit',
      postingDate: '2027-01-01',
      goodsAmount: 10000000,
      vatAmount: 1000000,
      costOfGoodsSold: 6000000,
    });
    assert.equal(comp.ok, true);
    assert.equal(comp.perpetual.totalDebit, '17000000'); // 11M AR + 6M COGS
    assert.equal(comp.periodic.totalDebit, '11000000'); // No COGS at sale time
    assert.equal(comp.periodic.deferredCogsForPeriodEnd, true);
    assert.ok(comp.differences.length >= 3);

    const retSim = simulateAccountingPosting({
      sourceModule: 'sales',
      operation: 'sale_return',
      postingDate: '2027-01-02',
      inventoryMethod: 'perpetual',
      goodsAmount: 2000000,
      costOfGoodsSold: 1200000,
    });
    assert.equal(retSim.ok, true);
    assert.equal(retSim.isBalanced, true);
    assert.ok(retSim.rows.some((r) => r.accountCode === '412101'));
  });

  it('7. Detect inventory discrepancy in perpetual and avoid false errors in periodic', () => {
    const perp = runAdvancedReconciliation({
      companyId: 'co-1',
      branchId: 'br-1',
      reconciliationDate: '2027-01-01',
      inventoryMethod: 'perpetual',
      inventory: { warehouseValuation: 90000000, inventoryGlBalance: 85000000 },
    });
    assert.equal(perp[0].Status, 'mismatched');
    assert.equal(perp[0].DifferenceAmount, '5000000');
    assert.equal(perp[0].diffClassification, 'operational_vs_gl_diff');

    const per = runAdvancedReconciliation({
      companyId: 'co-1',
      branchId: 'br-1',
      reconciliationDate: '2027-01-01',
      inventoryMethod: 'periodic',
      inventory: { warehouseValuation: 90000000, inventoryGlBalance: 20000000 },
    });
    // Structural periodic difference is NOT falsely flagged as mismatched error!
    assert.equal(per[0].Status, 'matched');
    assert.equal(per[0].diffClassification, 'period_end_expected');
  });

  it('8. Detect contacts discrepancy', () => {
    const res = runAdvancedReconciliation({
      companyId: 'co-1',
      branchId: 'br-1',
      reconciliationDate: '2027-01-01',
      inventoryMethod: 'perpetual',
      contacts: {
        customerSubledgerBalance: 55000000,
        customerControlGlBalance: 50000000,
        supplierSubledgerBalance: 20000000,
        supplierControlGlBalance: 20000000,
      },
    });
    assert.equal(res[0].ReconciliationType, 'contacts');
    assert.equal(res[0].Status, 'mismatched');
    assert.equal(res[0].DifferenceAmount, '5000000');
  });

  it('9. Detect cash discrepancy', () => {
    const res = runAdvancedReconciliation({
      companyId: 'co-1',
      branchId: 'br-1',
      reconciliationDate: '2027-01-01',
      inventoryMethod: 'perpetual',
      cash: { registerBalance: 12000000, cashGlBalance: 11250000 },
    });
    assert.equal(res[0].ReconciliationType, 'cash');
    assert.equal(res[0].Status, 'mismatched');
    assert.equal(res[0].DifferenceAmount, '750000');
  });

  it('10. Detect bank discrepancy separating external statement diff from internal posting diff', () => {
    // External bank statement difference only (internal ops == GL)
    const extOnly = runAdvancedReconciliation({
      companyId: 'co-1',
      branchId: 'br-1',
      reconciliationDate: '2027-01-01',
      inventoryMethod: 'perpetual',
      bank: {
        internalOperationalBankBalance: 100000000,
        bankGlBalance: 100000000,
        externalBankStatementBalance: 102500000,
      },
    });
    assert.equal(extOnly[0].Status, 'mismatched');
    assert.equal(extOnly[0].diffClassification, 'external_statement_diff');
    assert.equal(extOnly[0].breakdown?.internalPostingDiff, '0');
    assert.equal(extOnly[0].breakdown?.externalStatementDiff, '2500000');

    // Internal posting diff
    const internal = runAdvancedReconciliation({
      companyId: 'co-1',
      branchId: 'br-1',
      reconciliationDate: '2027-01-02',
      inventoryMethod: 'perpetual',
      bank: {
        internalOperationalBankBalance: 98000000,
        bankGlBalance: 100000000,
        externalBankStatementBalance: 100000000,
      },
    });
    assert.equal(internal[0].diffClassification, 'internal_posting_diff');
    assert.equal(internal[0].breakdown?.internalPostingDiff, '-2000000');
  });

  it('11. Prevent overwriting used rule versions (protect past posted vouchers) and allow forward rollback', () => {
    const mgr = new RuleVersioningManager();
    const v1 = mgr.createNewVersion({
      ruleCode: 'sale_cash',
      ruleName: 'فروش نقدی',
      module: 'sales',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      lines: [
        { lineOrder: 1, debitAccountCode: '111101', creditAccountCode: '411101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'نسخه اولیه فروش نقدی',
      createdBy: 'مدیر مالی',
      accounts: SAMPLE_ACCOUNTS,
      activateImmediately: true,
      approverIsFinancialManager: true,
    });
    mgr.markUsedByVoucher(v1.record!.RuleID);

    const overwriteAttempt = mgr.createNewVersion({
      targetOverwriteRuleId: v1.record!.RuleID,
      ruleCode: 'sale_cash',
      ruleName: 'فروش نقدی',
      module: 'sales',
      companyId: 'co-1',
      inventoryMethod: 'perpetual',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      lines: [
        { lineOrder: 1, debitAccountCode: '111102', creditAccountCode: '411101', amountSource: 'goodsAmount', formulaExpr: 'goodsAmount' },
      ],
      changeReason: 'تلاش برای بازنویسی غیرمجاز',
      createdBy: 'حسابدار',
      accounts: SAMPLE_ACCOUNTS,
    });
    assert.equal(overwriteAttempt.ok, false);
    assert.equal(overwriteAttempt.errorCode, 'IMMUTABLE_USED_VERSION');

    // Forward rollback creates a NEW version without modifying v1's posted content
    const rollback = mgr.rollbackToVersion({
      targetVersionId: v1.record!.RuleID,
      effectiveFrom: '2027-01-01',
      reason: 'بازگشت کنترل‌شده برای سال آینده',
      actorName: 'مدیر مالی',
      isFinancialManager: true,
      accounts: SAMPLE_ACCOUNTS,
    });
    assert.equal(rollback.ok, true);
    assert.equal(rollback.record!.VersionNumber, 2);
    assert.equal(mgr.getById(v1.record!.RuleID)!.Lines[0].debitAccountCode, '111101');
    const history = mgr.buildChangeHistoryReport('co-1');
    assert.equal(history.length, 2);
    assert.equal(history[0].previousVersion, 'v1');
    assert.equal(history[0].newVersion, 'v2');
  });

  it('12. Block unapproved adjusting entries, prevent duplicate runs, and block re-executing already-resolved corrections', () => {
    const recMgr = new ReconciliationManager();
    const batch = runAdvancedReconciliation({
      companyId: 'co-1',
      branchId: 'br-1',
      reconciliationDate: '2027-01-01',
      inventoryMethod: 'perpetual',
      cash: { registerBalance: 10000000, cashGlBalance: 9000000 },
    });
    const firstSave = recMgr.recordBatch(batch);
    assert.equal(firstSave.saved.length, 1);
    assert.equal(firstSave.duplicates.length, 0);

    // Duplicate run detected
    const dupSave = recMgr.recordBatch(batch);
    assert.equal(dupSave.saved.length, 0);
    assert.equal(dupSave.duplicates.length, 1);

    const recId = batch[0].ReconciliationID;
    // Unapproved adjusting entry MUST be blocked and moved to pending_approval
    const blocked = recMgr.resolve({
      reconciliationId: recId,
      resolutionType: 'adjusting_entry',
      note: 'درخواست اصلاح صندوق',
      actorName: 'کاربر عادی',
      explicitlyApproved: false,
      hasApprovalPermission: false,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.errorCode, 'APPROVAL_REQUIRED');
    assert.equal(recMgr.list()[0].Status, 'pending_approval');

    // Authorized resolution succeeds
    const resolved = recMgr.resolve({
      reconciliationId: recId,
      resolutionType: 'adjusting_entry',
      note: 'تأیید و ثبت سند اصلاحی صندوق',
      actorName: 'مدیر مالی',
      explicitlyApproved: true,
      hasApprovalPermission: true,
    });
    assert.equal(resolved.ok, true);
    assert.equal(resolved.record!.Status, 'resolved');

    // Re-executing already-resolved correction MUST be blocked
    const replay = recMgr.resolve({
      reconciliationId: recId,
      resolutionType: 'adjusting_entry',
      note: 'اجرای مجدد اشتباه',
      actorName: 'مدیر مالی',
      explicitlyApproved: true,
      hasApprovalPermission: true,
    });
    assert.equal(replay.ok, false);
    assert.equal(replay.errorCode, 'ALREADY_RESOLVED');

    // Control dashboard aggregates all 10 required metrics
    const summary = buildControlDashboardSummary({
      companyId: 'co-1',
      branchId: 'br-1',
      fiscalPeriodId: '1406',
      simulatedOperationsCount: 5,
      activeRulesCount: 28,
      newRuleVersionsCount: 3,
      failedVouchersCount: 1,
      unmappedOperationsCount: 0,
      reconciliations: recMgr.list(),
    });
    assert.equal(summary.simulatedOperationsCount, 5);
    assert.equal(summary.openReconciliationsCount, 0);
    assert.equal(summary.cashBankReconciliationStatus, 'resolved');
  });
});
