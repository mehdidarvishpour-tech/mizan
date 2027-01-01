import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SQL_MIGRATIONS,
  computeMigrationChecksum,
  getLatestSchemaVersion,
} from '../server/sqlMigrations.ts';
import {
  DEFAULT_CHART_ACCOUNTS,
  buildDefaultOperationRules,
  evaluateSafeCondition,
  evaluateSafeFormula,
  previewOperationRule,
  validateOperationRuleBeforeActivation,
  type FormulaVariables,
} from '../server/accounting/index.ts';

const SAMPLE_VARS: FormulaVariables = {
  goodsAmount: 1_000_000,
  discountAmount: 50_000,
  freightAmount: 80_000,
  incidentalAmount: 20_000,
  vatAmount: 95_000,
  costOfGoodsSold: 600_000,
  totalAmount: 1_045_000,
  amount: 750_000,
};

const SAMPLE_ACCOUNTS = Object.values(DEFAULT_CHART_ACCOUNTS).map((a) => ({
  code: a.code,
  name: a.name,
  isActive: true,
}));

test('Migration v10 defines all 4 accounting configuration panel tables with valid checksum', () => {
  assert.ok(getLatestSchemaVersion() >= 10);
  const m10 = SQL_MIGRATIONS.find((m) => m.version === 10);
  assert.ok(m10, 'Migration v10 must exist');
  assert.equal(m10.name, '010_accounting_configuration_panel');
  assert.match(computeMigrationChecksum(m10), /^[a-f0-9]{64}$/);
  const sqlText = m10.statements.join('\n');
  for (const tbl of [
    'dbo.accounting_engine_config',
    'dbo.accounting_operation_rules',
    'dbo.accounting_operation_rule_lines',
    'dbo.accounting_config_versions',
  ]) {
    assert.ok(sqlText.includes(tbl), `Migration v10 missing table ${tbl}`);
  }
});

test('Safe formula evaluator computes accurate expressions and blocks code injection', () => {
  assert.equal(
    evaluateSafeFormula('goodsAmount - discountAmount + freightAmount + incidentalAmount', SAMPLE_VARS).toSQLDecimal19_0(),
    '1050000'
  );
  assert.equal(
    evaluateSafeFormula('(goodsAmount - discountAmount) * 0.1', SAMPLE_VARS).toSQLDecimal19_0(),
    '95000'
  );
  assert.equal(
    evaluateSafeFormula('goodsAmount - (discountAmount + freightAmount)', SAMPLE_VARS).toSQLDecimal19_0(),
    '870000'
  );
  assert.throws(() => evaluateSafeFormula('goodsAmount / 0', SAMPLE_VARS), /صفر/);
  assert.throws(() => evaluateSafeFormula('process.exit(1)', SAMPLE_VARS), /غیرمجاز/);
  assert.throws(() => evaluateSafeFormula('eval("1+1")', SAMPLE_VARS), /غیرمجاز/);
  assert.throws(() => evaluateSafeFormula('unknownVar + 10', SAMPLE_VARS), /غیرمجاز/);
});

test('Safe condition evaluator handles comparisons and blocks invalid syntax', () => {
  assert.equal(evaluateSafeCondition('', SAMPLE_VARS), true);
  assert.equal(evaluateSafeCondition('always', SAMPLE_VARS), true);
  assert.equal(evaluateSafeCondition('vatAmount > 0', SAMPLE_VARS), true);
  assert.equal(evaluateSafeCondition('discountAmount > 100000', SAMPLE_VARS), false);
  assert.equal(evaluateSafeCondition('vatAmount == 95000', SAMPLE_VARS), true);
  assert.throws(() => evaluateSafeCondition('constructor.prototype', SAMPLE_VARS), /نامعتبر/);
});

test('Pre-activation validator passes valid default rules and blocks bad accounts, conflicts, or incomplete lines', () => {
  const defaults = buildDefaultOperationRules();
  const saleRule = defaults.find((r) => r.operationCode === 'sale_credit')!;
  const okReport = validateOperationRuleBeforeActivation({
    rule: saleRule,
    existingRules: defaults,
    accounts: SAMPLE_ACCOUNTS,
  });
  assert.equal(okReport.ok, true);
  assert.equal(okReport.samplePreview.balanced, true);
  assert.equal(okReport.samplePreview.totalDebit, '1645000'); // (1,000,000 - 50,000) + 95,000 + 600,000

  // Inactive account must fail
  const inactiveAccounts = SAMPLE_ACCOUNTS.map((a) =>
    a.code === DEFAULT_CHART_ACCOUNTS.salesRevenue.code ? { ...a, isActive: false } : a
  );
  const badAccReport = validateOperationRuleBeforeActivation({
    rule: saleRule,
    existingRules: [],
    accounts: inactiveAccounts,
  });
  assert.equal(badAccReport.ok, false);
  assert.equal(badAccReport.checks.find((c) => c.id === 'accounts_valid')?.passed, false);

  // Conflict with existing active rule of same operationCode & inventoryMethod
  const conflictCopy = { ...saleRule, id: 'rule-conflict-copy' };
  const conflictReport = validateOperationRuleBeforeActivation({
    rule: conflictCopy,
    existingRules: defaults,
    accounts: SAMPLE_ACCOUNTS,
  });
  assert.equal(conflictReport.ok, false);
  assert.equal(conflictReport.checks.find((c) => c.id === 'rule_conflicts')?.passed, false);

  // Same debit & credit account must fail completeness check
  const sameAccRule = {
    ...saleRule,
    id: 'rule-same-acc',
    lines: [{ ...saleRule.lines[0], creditAccountCode: saleRule.lines[0].debitAccountCode }],
  };
  const sameAccReport = validateOperationRuleBeforeActivation({
    rule: sameAccRule,
    existingRules: [],
    accounts: SAMPLE_ACCOUNTS,
  });
  assert.equal(sameAccReport.ok, false);
  assert.equal(sameAccReport.checks.find((c) => c.id === 'lines_complete')?.passed, false);

  // Preview skips conditional zero lines cleanly
  const previewNoVat = previewOperationRule({
    rule: saleRule,
    vars: { ...SAMPLE_VARS, vatAmount: 0, costOfGoodsSold: 0 },
    accountsByCode: new Map(SAMPLE_ACCOUNTS.map((a) => [a.code, { name: a.name, isActive: a.isActive }])),
  });
  assert.equal(previewNoVat.ok, true);
  assert.equal(previewNoVat.totalDebit, '950000');
  assert.equal(previewNoVat.lines.length, 2);
});
