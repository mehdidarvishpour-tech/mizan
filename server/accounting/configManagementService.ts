import crypto from 'node:crypto';
import type sql from 'mssql';
import { Decimal } from '../../shared/decimal.ts';
import { assertJournalBalanced } from '../../shared/accountingInvariants.ts';
import { DEFAULT_CHART_ACCOUNTS, type SourceModule } from './postingTypes.ts';

export type ConfigInventoryMethod = 'perpetual' | 'periodic';
export type ConfigCostingMethod = 'fifo' | 'weighted_avg' | 'moving_avg' | 'specific_id' | 'standard';
export type ConfigApprovalLevel = 'none' | 'accountant' | 'manager' | 'dual';
export type ConfigRuleInventoryMethod = 'perpetual' | 'periodic' | 'both';
export type ConfigRuleStatus = 'active' | 'inactive';

export interface AutoPostPolicy {
  purchases: boolean;
  sales: boolean;
  receipts: boolean;
  payments: boolean;
  inventory: boolean;
  periodEndClosing: boolean;
}

export interface GeneralAccountingConfig {
  id: string;
  companyId: string;
  branchId: string;
  inventoryMethod: ConfigInventoryMethod;
  costingMethod: ConfigCostingMethod;
  defaultAccounts: Record<string, string>;
  autoPostPolicy: AutoPostPolicy;
  approvalLevel: ConfigApprovalLevel;
  versionNumber: number;
  changeReason?: string | null;
  effectiveDate?: string | null;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface OperationRuleLineDto {
  id?: string;
  lineOrder: number;
  debitAccountCode: string;
  creditAccountCode: string;
  amountSource: string;
  conditionExpr?: string;
  formulaExpr: string;
  descriptionTemplate?: string;
}

export interface OperationRuleDto {
  id: string;
  operationCode: string;
  title: string;
  module: SourceModule;
  inventoryMethod: ConfigRuleInventoryMethod;
  status: ConfigRuleStatus;
  approvalLevel: ConfigApprovalLevel;
  versionNumber: number;
  previousVersion: number | null;
  changeReason?: string | null;
  effectiveDate?: string | null;
  createdBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  lines: OperationRuleLineDto[];
}

export interface ConfigAccountDto {
  id: string;
  code: string;
  name: string;
  level: number;
  category: string;
  nature: string;
  parentId: string | null;
  isSystem: boolean;
  isActive: boolean;
  description?: string;
}

export interface ConfigVersionDto {
  id: string;
  entityType: 'general_config' | 'operation_rule' | 'account';
  entityId: string;
  versionNumber: number;
  previousVersion: number | null;
  changeReason: string;
  effectiveDate: string | null;
  createdBy: string;
  createdAt: string;
  snapshotJson: string;
}

export interface AccountingStatusDashboardDto {
  autoPostedCount: number;
  failedCount: number;
  missingRuleOperationsCount: number;
  pendingApprovalCount: number;
  adjustingVouchersCount: number;
  inactiveRulesCount: number;
  totalActiveRulesCount: number;
  totalAccountsCount: number;
  inactiveAccountsCount: number;
}

export interface FormulaVariables {
  goodsAmount: number;
  discountAmount: number;
  freightAmount: number;
  incidentalAmount: number;
  vatAmount: number;
  costOfGoodsSold: number;
  totalAmount: number;
  amount: number;
}

export const ALLOWED_FORMULA_VARIABLES = new Set<keyof FormulaVariables>([
  'goodsAmount',
  'discountAmount',
  'freightAmount',
  'incidentalAmount',
  'vatAmount',
  'costOfGoodsSold',
  'totalAmount',
  'amount',
]);

export const AMOUNT_SOURCE_LABELS: Record<keyof FormulaVariables, string> = {
  goodsAmount: 'مبلغ کالا / خدمات',
  discountAmount: 'مبلغ تخفیف',
  freightAmount: 'هزینه حمل',
  incidentalAmount: 'هزینه‌های جانبی',
  vatAmount: 'مالیات و عوارض ارزش افزوده',
  costOfGoodsSold: 'بهای تمام‌شده کالای فروش‌رفته',
  totalAmount: 'مبلغ کل فاکتور',
  amount: 'مبلغ عملیات (دریافت/پرداخت/انبار)',
};

// ==================== Safe Recursive-Descent Formula Evaluator (NO eval / NO new Function) ====================

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'ident'; name: string }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' | '(' | ')' };

function tokenizeFormula(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if ('+-*/()'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch as '+' | '-' | '*' | '/' | '(' | ')' });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let raw = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        raw += expr[i];
        i += 1;
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) throw new Error(`عدد نامعتبر در فرمول: «${raw}»`);
      tokens.push({ kind: 'num', value: num });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[A-Za-z0-9_]/.test(expr[i])) {
        ident += expr[i];
        i += 1;
      }
      if (!ALLOWED_FORMULA_VARIABLES.has(ident as keyof FormulaVariables)) {
        throw new Error(`متغیر غیرمجاز در فرمول محاسبه: «${ident}»`);
      }
      tokens.push({ kind: 'ident', name: ident });
      continue;
    }
    throw new Error(`کاراکتر غیرمجاز در فرمول محاسبه: «${ch}»`);
  }
  return tokens;
}

export function evaluateSafeFormula(expr: string, vars: FormulaVariables): Decimal {
  const trimmed = String(expr || '').trim();
  if (!trimmed) throw new Error('فرمول محاسبه نمی‌تواند خالی باشد.');
  if (trimmed.length > 300) throw new Error('طول فرمول بیش از حد مجاز است.');
  const tokens = tokenizeFormula(trimmed);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    let left = parseTerm();
    while (peek()?.kind === 'op' && ((peek() as { value: string }).value === '+' || (peek() as { value: string }).value === '-')) {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseFactor();
    while (peek()?.kind === 'op' && ((peek() as { value: string }).value === '*' || (peek() as { value: string }).value === '/')) {
      const op = (consume() as { value: string }).value;
      const right = parseFactor();
      if (op === '/') {
        if (right === 0) throw new Error('تقسیم بر صفر در فرمول محاسبه مجاز نیست.');
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseFactor(): number {
    const tok = peek();
    if (!tok) throw new Error('پایان غیرمنتظره فرمول محاسبه.');
    if (tok.kind === 'op' && tok.value === '+') {
      consume();
      return parseFactor();
    }
    if (tok.kind === 'op' && tok.value === '-') {
      consume();
      return -parseFactor();
    }
    if (tok.kind === 'op' && tok.value === '(') {
      consume();
      const val = parseExpression();
      const close = consume();
      if (!close || close.kind !== 'op' || close.value !== ')') {
        throw new Error('پرانتز بسته در فرمول محاسبه یافت نشد.');
      }
      return val;
    }
    if (tok.kind === 'num') {
      consume();
      return tok.value;
    }
    if (tok.kind === 'ident') {
      consume();
      return Number(vars[tok.name as keyof FormulaVariables] ?? 0);
    }
    throw new Error('ساختار فرمول محاسبه نامعتبر است.');
  }

  const result = parseExpression();
  if (pos < tokens.length) {
    throw new Error('توکن اضافی یا نامعتبر در انتهای فرمول محاسبه وجود دارد.');
  }
  if (!Number.isFinite(result)) {
    throw new Error('نتیجه فرمول محاسبه عدد معتبر نیست.');
  }
  return Decimal.from(Math.round(result)).round(0, 'HALF_UP');
}

export function evaluateSafeCondition(conditionExpr: string | undefined, vars: FormulaVariables): boolean {
  const raw = (conditionExpr ?? '').trim();
  if (!raw || raw.toLowerCase() === 'always' || raw === 'همیشه') return true;
  const match = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|!=|==|>|<)\s*(-?[0-9]+(?:\.[0-9]+)?)$/);
  if (!match) {
    throw new Error(`شرط ثبت نامعتبر است: «${raw}». نمونه معتبر: vatAmount > 0`);
  }
  const [, ident, op, numStr] = match;
  if (!ALLOWED_FORMULA_VARIABLES.has(ident as keyof FormulaVariables)) {
    throw new Error(`متغیر غیرمجاز در شرط ثبت: «${ident}»`);
  }
  const left = Number(vars[ident as keyof FormulaVariables] ?? 0);
  const right = Number(numStr);
  switch (op) {
    case '>': return left > right;
    case '<': return left < right;
    case '>=': return left >= right;
    case '<=': return left <= right;
    case '==': return left === right;
    case '!=': return left !== right;
    default: return false;
  }
}

// ==================== Preview & Pre-Activation Validation ====================

export interface RulePreviewLine {
  lineOrder: number;
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
  description: string;
  sourceFormula: string;
}

export interface RulePreviewResult {
  ok: boolean;
  balanced: boolean;
  totalDebit: string;
  totalCredit: string;
  difference: string;
  lines: RulePreviewLine[];
  error?: string;
}

export function previewOperationRule(params: {
  rule: Pick<OperationRuleDto, 'title' | 'operationCode' | 'lines'>;
  vars: FormulaVariables;
  accountsByCode: Map<string, { name: string; isActive: boolean }>;
}): RulePreviewResult {
  const expanded: RulePreviewLine[] = [];
  try {
    for (const line of [...params.rule.lines].sort((a, b) => a.lineOrder - b.lineOrder)) {
      if (!evaluateSafeCondition(line.conditionExpr, params.vars)) continue;
      const amt = evaluateSafeFormula(line.formulaExpr || line.amountSource, params.vars);
      if (amt.isNegative()) {
        return {
          ok: false,
          balanced: false,
          totalDebit: '0',
          totalCredit: '0',
          difference: '0',
          lines: [],
          error: `مبلغ منفی در ردیف ${line.lineOrder} مجاز نیست.`,
        };
      }
      if (amt.isZero()) continue;
      const dAcc = params.accountsByCode.get(line.debitAccountCode);
      const cAcc = params.accountsByCode.get(line.creditAccountCode);
      const desc = (line.descriptionTemplate || params.rule.title).slice(0, 300);

      expanded.push({
        lineOrder: line.lineOrder,
        accountCode: line.debitAccountCode,
        accountName: dAcc?.name ?? line.debitAccountCode,
        debit: amt.toSQLDecimal19_0(),
        credit: '0',
        description: desc,
        sourceFormula: line.formulaExpr || line.amountSource,
      });
      expanded.push({
        lineOrder: line.lineOrder,
        accountCode: line.creditAccountCode,
        accountName: cAcc?.name ?? line.creditAccountCode,
        debit: '0',
        credit: amt.toSQLDecimal19_0(),
        description: desc,
        sourceFormula: line.formulaExpr || line.amountSource,
      });
    }

    if (expanded.length === 0) {
      return {
        ok: true,
        balanced: true,
        totalDebit: '0',
        totalCredit: '0',
        difference: '0',
        lines: [],
      };
    }

    const bal = assertJournalBalanced(
      expanded.map((l) => ({
        accountCode: l.accountCode,
        accountName: l.accountName,
        debit: l.debit,
        credit: l.credit,
        description: l.description,
      }))
    );

    return {
      ok: bal.ok,
      balanced: bal.ok,
      totalDebit: bal.totalDebit,
      totalCredit: bal.totalCredit,
      difference: bal.difference,
      lines: expanded,
      error: bal.error,
    };
  } catch (err) {
    return {
      ok: false,
      balanced: false,
      totalDebit: '0',
      totalCredit: '0',
      difference: '0',
      lines: [],
      error: err instanceof Error ? err.message : 'خطا در ارزیابی پیش‌نمایش الگو.',
    };
  }
}

export interface RuleValidationCheckItem {
  id: 'accounts_valid' | 'lines_complete' | 'balance_scenarios' | 'boundary_conditions' | 'rule_conflicts';
  title: string;
  passed: boolean;
  detail: string;
}

export interface RuleValidationReport {
  ok: boolean;
  checks: RuleValidationCheckItem[];
  samplePreview: RulePreviewResult;
}

export function validateOperationRuleBeforeActivation(params: {
  rule: OperationRuleDto;
  existingRules: OperationRuleDto[];
  accounts: Array<{ code: string; name: string; isActive: boolean }>;
}): RuleValidationReport {
  const { rule, existingRules, accounts } = params;
  const accountsByCode = new Map(accounts.map((a) => [a.code, { name: a.name, isActive: a.isActive }]));
  const checks: RuleValidationCheckItem[] = [];

  // 1. Account validity check (exists & active)
  const badAccounts: string[] = [];
  for (const line of rule.lines) {
    const dAcc = accountsByCode.get(line.debitAccountCode);
    const cAcc = accountsByCode.get(line.creditAccountCode);
    if (!dAcc) badAccounts.push(`حساب بدهکار «${line.debitAccountCode}» وجود ندارد`);
    else if (!dAcc.isActive) badAccounts.push(`حساب بدهکار «${line.debitAccountCode}» غیرفعال است`);
    if (!cAcc) badAccounts.push(`حساب بستانکار «${line.creditAccountCode}» وجود ندارد`);
    else if (!cAcc.isActive) badAccounts.push(`حساب بستانکار «${line.creditAccountCode}» غیرفعال است`);
  }
  checks.push({
    id: 'accounts_valid',
    title: 'اعتبار و فعال بودن حساب‌ها',
    passed: badAccounts.length === 0,
    detail: badAccounts.length === 0 ? 'تمام حساب‌های بدهکار و بستانکار معتبر و فعال هستند.' : badAccounts.join('؛ '),
  });

  // 2. Completeness of lines
  const incomplete: string[] = [];
  if (!rule.lines.length) incomplete.push('حداقل یک ردیف سند باید تعریف شود');
  for (const line of rule.lines) {
    if (!line.debitAccountCode?.trim() || !line.creditAccountCode?.trim()) {
      incomplete.push(`ردیف ${line.lineOrder}: انتخاب حساب بدهکار و بستانکار الزامی است`);
    }
    if (line.debitAccountCode === line.creditAccountCode) {
      incomplete.push(`ردیف ${line.lineOrder}: حساب بدهکار و بستانکار نمی‌توانند یکسان باشند`);
    }
    if (!line.formulaExpr?.trim() && !line.amountSource?.trim()) {
      incomplete.push(`ردیف ${line.lineOrder}: منبع مبلغ یا فرمول الزامی است`);
    }
  }
  checks.push({
    id: 'lines_complete',
    title: 'کامل بودن ردیف‌های سند',
    passed: incomplete.length === 0,
    detail: incomplete.length === 0 ? `${rule.lines.length} ردیف سند به‌صورت کامل تعریف شده‌اند.` : incomplete.join('؛ '),
  });

  // 3. Normal sample scenario balance check
  const normalVars: FormulaVariables = {
    goodsAmount: 1_000_000,
    discountAmount: 50_000,
    freightAmount: 80_000,
    incidentalAmount: 20_000,
    vatAmount: 95_000,
    costOfGoodsSold: 600_000,
    totalAmount: 1_045_000,
    amount: 750_000,
  };
  const samplePreview = previewOperationRule({ rule, vars: normalVars, accountsByCode });
  checks.push({
    id: 'balance_scenarios',
    title: 'تراز بودن سناریوی نمونه',
    passed: samplePreview.ok && samplePreview.balanced && samplePreview.lines.length > 0,
    detail:
      samplePreview.ok && samplePreview.lines.length > 0
        ? `تراز کامل: جمع بدهکار و بستانکار ${samplePreview.totalDebit} ریال.`
        : samplePreview.error || 'سناریوی نمونه هیچ آرتیکلی تولید نکرد.',
  });

  // 4. Boundary scenarios (zero VAT / zero discount + high value)
  const zeroBoundaryVars: FormulaVariables = {
    goodsAmount: 500_000,
    discountAmount: 0,
    freightAmount: 0,
    incidentalAmount: 0,
    vatAmount: 0,
    costOfGoodsSold: 300_000,
    totalAmount: 500_000,
    amount: 500_000,
  };
  const highBoundaryVars: FormulaVariables = {
    goodsAmount: 100_000_000,
    discountAmount: 10_000_000,
    freightAmount: 2_500_000,
    incidentalAmount: 500_000,
    vatAmount: 9_000_000,
    costOfGoodsSold: 62_000_000,
    totalAmount: 99_000_000,
    amount: 99_000_000,
  };
  const b1 = previewOperationRule({ rule, vars: zeroBoundaryVars, accountsByCode });
  const b2 = previewOperationRule({ rule, vars: highBoundaryVars, accountsByCode });
  checks.push({
    id: 'boundary_conditions',
    title: 'تست شرایط مرزی (صفر و مبالغ بالا)',
    passed: b1.ok && b2.ok,
    detail:
      b1.ok && b2.ok
        ? 'در حالت بدون مالیات/تخفیف و مبالغ بزرگ هیچ خطا یا عدم توازنی رخ نداد.'
        : b1.error || b2.error || 'عدم توازن در شرایط مرزی.',
  });

  // 5. Conflict detection against other active rules
  const conflicts = existingRules.filter(
    (r) =>
      r.id !== rule.id &&
      r.status === 'active' &&
      r.operationCode === rule.operationCode &&
      (r.inventoryMethod === rule.inventoryMethod || r.inventoryMethod === 'both' || rule.inventoryMethod === 'both')
  );
  checks.push({
    id: 'rule_conflicts',
    title: 'بررسی تداخل با الگوهای فعال قبلی',
    passed: conflicts.length === 0,
    detail:
      conflicts.length === 0
        ? 'هیچ تداخلی با الگوهای فعال موجود یافت نشد.'
        : `تداخل با الگوی فعال «${conflicts.map((c) => `${c.title} (${c.operationCode})`).join('، ')}».`,
  });

  return {
    ok: checks.every((c) => c.passed),
    checks,
    samplePreview,
  };
}

// ==================== Standard Seed Rules (used when table empty) ====================

export function buildDefaultOperationRules(): OperationRuleDto[] {
  const c = DEFAULT_CHART_ACCOUNTS;
  return [
    {
      id: 'rule-pur-credit-perp',
      operationCode: 'purchase_credit',
      title: 'خرید نسیه کالا (دائمی)',
      module: 'purchases',
      inventoryMethod: 'perpetual',
      status: 'active',
      approvalLevel: 'accountant',
      versionNumber: 1,
      previousVersion: null,
      changeReason: 'الگوی پایه استاندارد سیستم',
      lines: [
        { lineOrder: 1, debitAccountCode: c.inventory.code, creditAccountCode: c.accountsPayable.code, amountSource: 'goodsAmount', conditionExpr: 'goodsAmount > 0', formulaExpr: 'goodsAmount - discountAmount + freightAmount + incidentalAmount', descriptionTemplate: 'خرید نسیه کالا و سرمایه‌گذاری حمل' },
        { lineOrder: 2, debitAccountCode: c.vatInput.code, creditAccountCode: c.accountsPayable.code, amountSource: 'vatAmount', conditionExpr: 'vatAmount > 0', formulaExpr: 'vatAmount', descriptionTemplate: 'مالیات ارزش افزوده خرید' },
      ],
    },
    {
      id: 'rule-pur-credit-per',
      operationCode: 'purchase_credit',
      title: 'خرید نسیه کالا (ادواری)',
      module: 'purchases',
      inventoryMethod: 'periodic',
      status: 'active',
      approvalLevel: 'accountant',
      versionNumber: 1,
      previousVersion: null,
      changeReason: 'الگوی پایه استاندارد سیستم',
      lines: [
        { lineOrder: 1, debitAccountCode: c.purchases.code, creditAccountCode: c.accountsPayable.code, amountSource: 'goodsAmount', conditionExpr: 'goodsAmount > 0', formulaExpr: 'goodsAmount', descriptionTemplate: 'خرید کالا (ادواری)' },
        { lineOrder: 2, debitAccountCode: c.vatInput.code, creditAccountCode: c.accountsPayable.code, amountSource: 'vatAmount', conditionExpr: 'vatAmount > 0', formulaExpr: 'vatAmount', descriptionTemplate: 'مالیات ارزش افزوده خرید' },
      ],
    },
    {
      id: 'rule-sale-credit-perp',
      operationCode: 'sale_credit',
      title: 'فروش نسیه کالا (دائمی + COGS)',
      module: 'sales',
      inventoryMethod: 'perpetual',
      status: 'active',
      approvalLevel: 'accountant',
      versionNumber: 1,
      previousVersion: null,
      changeReason: 'الگوی پایه استاندارد سیستم',
      lines: [
        { lineOrder: 1, debitAccountCode: c.accountsReceivable.code, creditAccountCode: c.salesRevenue.code, amountSource: 'goodsAmount', conditionExpr: 'goodsAmount > 0', formulaExpr: 'goodsAmount - discountAmount', descriptionTemplate: 'درآمد فروش نسیه کالا' },
        { lineOrder: 2, debitAccountCode: c.accountsReceivable.code, creditAccountCode: c.vatOutput.code, amountSource: 'vatAmount', conditionExpr: 'vatAmount > 0', formulaExpr: 'vatAmount', descriptionTemplate: 'مالیات ارزش افزوده فروش' },
        { lineOrder: 3, debitAccountCode: c.cogs.code, creditAccountCode: c.inventory.code, amountSource: 'costOfGoodsSold', conditionExpr: 'costOfGoodsSold > 0', formulaExpr: 'costOfGoodsSold', descriptionTemplate: 'بهای تمام‌شده کالای فروش‌رفته' },
      ],
    },
    {
      id: 'rule-receipt-customer',
      operationCode: 'receipt_customer',
      title: 'دریافت وجه از مشتری (تسویه مطالبات)',
      module: 'receipts',
      inventoryMethod: 'both',
      status: 'active',
      approvalLevel: 'none',
      versionNumber: 1,
      previousVersion: null,
      changeReason: 'الگوی پایه استاندارد سیستم',
      lines: [
        { lineOrder: 1, debitAccountCode: c.bank.code, creditAccountCode: c.accountsReceivable.code, amountSource: 'amount', conditionExpr: 'amount > 0', formulaExpr: 'amount', descriptionTemplate: 'دریافت بانکی بابت مطالبات مشتری' },
      ],
    },
    {
      id: 'rule-payment-supplier',
      operationCode: 'payment_supplier',
      title: 'پرداخت به تأمین‌کننده (تسویه بدهی)',
      module: 'payments',
      inventoryMethod: 'both',
      status: 'active',
      approvalLevel: 'manager',
      versionNumber: 1,
      previousVersion: null,
      changeReason: 'الگوی پایه استاندارد سیستم',
      lines: [
        { lineOrder: 1, debitAccountCode: c.accountsPayable.code, creditAccountCode: c.bank.code, amountSource: 'amount', conditionExpr: 'amount > 0', formulaExpr: 'amount', descriptionTemplate: 'پرداخت بانکی بابت تسویه بدهی تأمین‌کننده' },
      ],
    },
    {
      id: 'rule-fund-transfer',
      operationCode: 'fund_transfer',
      title: 'انتقال بین صندوق و بانک',
      module: 'payments',
      inventoryMethod: 'both',
      status: 'active',
      approvalLevel: 'accountant',
      versionNumber: 1,
      previousVersion: null,
      changeReason: 'الگوی پایه استاندارد سیستم',
      lines: [
        { lineOrder: 1, debitAccountCode: c.bank.code, creditAccountCode: c.cash.code, amountSource: 'amount', conditionExpr: 'amount > 0', formulaExpr: 'amount', descriptionTemplate: 'واریز نقدی از صندوق به حساب بانکی' },
      ],
    },
    {
      id: 'rule-inv-shortage',
      operationCode: 'inv_shortage',
      title: 'ثبت کسری انبار',
      module: 'inventory',
      inventoryMethod: 'perpetual',
      status: 'active',
      approvalLevel: 'manager',
      versionNumber: 1,
      previousVersion: null,
      changeReason: 'الگوی پایه استاندارد سیستم',
      lines: [
        { lineOrder: 1, debitAccountCode: c.inventoryShortageLoss.code, creditAccountCode: c.inventory.code, amountSource: 'amount', conditionExpr: 'amount > 0', formulaExpr: 'amount', descriptionTemplate: 'شناسایی هزینه کسری انبار' },
      ],
    },
  ];
}

// ==================== MSSQL Service (All forms backed by real SQL Server) ====================

const EXPECTED_CORE_OPERATIONS = [
  'purchase_cash',
  'purchase_credit',
  'purchase_check',
  'purchase_return',
  'sale_cash',
  'sale_credit',
  'sale_pos',
  'sale_return',
  'receipt_customer',
  'check_cleared',
  'check_bounced',
  'payment_supplier',
  'fund_transfer',
  'inv_receipt',
  'inv_issue',
  'inv_shortage',
  'inv_surplus',
];

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  try {
    return raw ? (JSON.parse(String(raw)) as T) : fallback;
  } catch {
    return fallback;
  }
}

export class MssqlAccountingConfigService {
  private getPool: () => sql.ConnectionPool | null;
  private sqlLib: typeof sql;

  constructor(getPool: () => sql.ConnectionPool | null, sqlLib: typeof sql) {
    this.getPool = getPool;
    this.sqlLib = sqlLib;
  }

  private requirePool(): sql.ConnectionPool {
    const pool = this.getPool();
    if (!pool || !pool.connected) {
      throw new Error('اتصال SQL Server برقرار نیست.');
    }
    return pool;
  }

  async getGeneralConfig(companyId = 'default', branchId = 'default'): Promise<GeneralAccountingConfig> {
    const pool = this.requirePool();
    const req = pool.request();
    req.input('cid', this.sqlLib.NVarChar(64), companyId);
    req.input('bid', this.sqlLib.NVarChar(64), branchId);
    const res = await req.query(`
      SELECT TOP 1 *
      FROM dbo.accounting_engine_config
      WHERE company_id = @cid AND branch_id = @bid;
    `);
    if (res.recordset?.length) {
      const r = res.recordset[0] as Record<string, unknown>;
      return {
        id: String(r.id),
        companyId: String(r.company_id),
        branchId: String(r.branch_id),
        inventoryMethod: String(r.inventory_method) as ConfigInventoryMethod,
        costingMethod: String(r.costing_method) as ConfigCostingMethod,
        defaultAccounts: safeJsonParse<Record<string, string>>(r.default_accounts_json, {}),
        autoPostPolicy: safeJsonParse<AutoPostPolicy>(r.auto_post_policy_json, {
          purchases: true,
          sales: true,
          receipts: true,
          payments: true,
          inventory: true,
          periodEndClosing: false,
        }),
        approvalLevel: String(r.approval_level) as ConfigApprovalLevel,
        versionNumber: Number(r.version_number ?? 1),
        changeReason: r.change_reason ? String(r.change_reason) : null,
        effectiveDate: r.effective_date ? String(r.effective_date).slice(0, 10) : null,
        updatedBy: r.updated_by ? String(r.updated_by) : null,
        updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : null,
      };
    }

    const defaultMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(DEFAULT_CHART_ACCOUNTS)) {
      defaultMap[k] = v.code;
    }
    return {
      id: `cfg-${companyId}-${branchId}`,
      companyId,
      branchId,
      inventoryMethod: 'perpetual',
      costingMethod: 'weighted_avg',
      defaultAccounts: defaultMap,
      autoPostPolicy: {
        purchases: true,
        sales: true,
        receipts: true,
        payments: true,
        inventory: true,
        periodEndClosing: false,
      },
      approvalLevel: 'manager',
      versionNumber: 0,
      changeReason: null,
      effectiveDate: null,
      updatedBy: null,
      updatedAt: null,
    };
  }

  async saveGeneralConfig(input: GeneralAccountingConfig, actorName: string): Promise<GeneralAccountingConfig> {
    const pool = this.requirePool();
    const tx = new this.sqlLib.Transaction(pool);
    await tx.begin();
    try {
      const existing = await this.getGeneralConfig(input.companyId, input.branchId);
      const nextVer = (existing.versionNumber || 0) + 1;
      const prevVer = existing.versionNumber || null;
      const reason = (input.changeReason || 'به‌روزرسانی تنظیمات عمومی موتور حسابداری').trim().slice(0, 500);
      const effDate = input.effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(input.effectiveDate)
        ? new Date(`${input.effectiveDate}T00:00:00.000Z`)
        : null;
      const id = existing.versionNumber > 0 ? existing.id : `cfg-${crypto.randomBytes(6).toString('hex')}`;

      const req = new this.sqlLib.Request(tx);
      req.input('id', this.sqlLib.NVarChar(64), id);
      req.input('cid', this.sqlLib.NVarChar(64), input.companyId);
      req.input('bid', this.sqlLib.NVarChar(64), input.branchId);
      req.input('invM', this.sqlLib.NVarChar(16), input.inventoryMethod);
      req.input('costM', this.sqlLib.NVarChar(24), input.costingMethod);
      req.input('defAcc', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify(input.defaultAccounts ?? {}));
      req.input('policy', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify(input.autoPostPolicy ?? {}));
      req.input('appr', this.sqlLib.NVarChar(24), input.approvalLevel);
      req.input('ver', this.sqlLib.Int, nextVer);
      req.input('reason', this.sqlLib.NVarChar(500), reason);
      req.input('effDate', this.sqlLib.Date, effDate);
      req.input('actor', this.sqlLib.NVarChar(120), actorName.slice(0, 120));

      if (existing.versionNumber > 0) {
        await req.query(`
          UPDATE dbo.accounting_engine_config
          SET inventory_method = @invM,
              costing_method = @costM,
              default_accounts_json = @defAcc,
              auto_post_policy_json = @policy,
              approval_level = @appr,
              version_number = @ver,
              change_reason = @reason,
              effective_date = @effDate,
              updated_by = @actor,
              updated_at = SYSUTCDATETIME()
          WHERE id = @id;
        `);
      } else {
        await req.query(`
          INSERT INTO dbo.accounting_engine_config
            (id, company_id, branch_id, inventory_method, costing_method, default_accounts_json,
             auto_post_policy_json, approval_level, version_number, change_reason, effective_date, updated_by)
          VALUES
            (@id, @cid, @bid, @invM, @costM, @defAcc, @policy, @appr, @ver, @reason, @effDate, @actor);
        `);
      }

      const vReq = new this.sqlLib.Request(tx);
      vReq.input('vid', this.sqlLib.NVarChar(64), `acv-${crypto.randomBytes(6).toString('hex')}`);
      vReq.input('etype', this.sqlLib.NVarChar(32), 'general_config');
      vReq.input('eid', this.sqlLib.NVarChar(64), id);
      vReq.input('ver', this.sqlLib.Int, nextVer);
      vReq.input('pver', this.sqlLib.Int, prevVer);
      vReq.input('reason', this.sqlLib.NVarChar(500), reason);
      vReq.input('effDate', this.sqlLib.Date, effDate);
      vReq.input('actor', this.sqlLib.NVarChar(120), actorName.slice(0, 120));
      vReq.input('snap', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify({ ...input, versionNumber: nextVer }));
      await vReq.query(`
        INSERT INTO dbo.accounting_config_versions
          (id, entity_type, entity_id, version_number, previous_version, change_reason, effective_date, created_by, snapshot_json)
        VALUES (@vid, @etype, @eid, @ver, @pver, @reason, @effDate, @actor, @snap);
      `);

      await tx.commit();
      return { ...input, id, versionNumber: nextVer, changeReason: reason, updatedBy: actorName, updatedAt: new Date().toISOString() };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  async listAccounts(): Promise<ConfigAccountDto[]> {
    const pool = this.requirePool();
    const res = await pool.request().query(`
      SELECT id, code, name, level, category, nature, parent_id, is_system, is_active, description
      FROM dbo.accounts
      ORDER BY code ASC;
    `);
    return (res.recordset as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      level: Number(r.level ?? 1),
      category: String(r.category ?? ''),
      nature: String(r.nature ?? 'both'),
      parentId: r.parent_id ? String(r.parent_id) : null,
      isSystem: Boolean(r.is_system),
      isActive: Boolean(r.is_active),
      description: r.description ? String(r.description) : '',
    }));
  }

  async createAccount(input: Omit<ConfigAccountDto, 'id' | 'isSystem'>, actorName: string): Promise<ConfigAccountDto> {
    const pool = this.requirePool();
    const id = `acc-${crypto.randomBytes(6).toString('hex')}`;
    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), id);
    req.input('code', this.sqlLib.NVarChar(40), input.code.trim());
    req.input('name', this.sqlLib.NVarChar(160), input.name.trim());
    req.input('level', this.sqlLib.Int, Math.max(1, Math.min(4, Number(input.level || 1))));
    req.input('cat', this.sqlLib.NVarChar(40), input.category || 'asset');
    req.input('nature', this.sqlLib.NVarChar(20), input.nature || 'both');
    req.input('parentId', this.sqlLib.NVarChar(64), input.parentId || null);
    req.input('active', this.sqlLib.Bit, input.isActive === false ? 0 : 1);
    req.input('desc', this.sqlLib.NVarChar(400), (input.description || '').slice(0, 400));
    await req.query(`
      INSERT INTO dbo.accounts (id, code, name, level, category, nature, parent_id, is_system, is_active, description)
      VALUES (@id, @code, @name, @level, @cat, @nature, @parentId, 0, @active, @desc);
    `);

    const vReq = pool.request();
    vReq.input('vid', this.sqlLib.NVarChar(64), `acv-${crypto.randomBytes(6).toString('hex')}`);
    vReq.input('eid', this.sqlLib.NVarChar(64), id);
    vReq.input('reason', this.sqlLib.NVarChar(500), `ایجاد حساب جدید ${input.code} - ${input.name}`);
    vReq.input('actor', this.sqlLib.NVarChar(120), actorName.slice(0, 120));
    vReq.input('snap', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify(input));
    await vReq.query(`
      INSERT INTO dbo.accounting_config_versions
        (id, entity_type, entity_id, version_number, previous_version, change_reason, effective_date, created_by, snapshot_json)
      VALUES (@vid, N'account', @eid, 1, NULL, @reason, CAST(SYSUTCDATETIME() AS DATE), @actor, @snap);
    `);

    return { ...input, id, isSystem: false };
  }

  async updateAccount(id: string, patch: { name: string; nature?: string; description?: string }, actorName: string): Promise<void> {
    const pool = this.requirePool();
    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), id);
    req.input('name', this.sqlLib.NVarChar(160), patch.name.trim());
    req.input('nature', this.sqlLib.NVarChar(20), patch.nature || null);
    req.input('desc', this.sqlLib.NVarChar(400), (patch.description ?? '').slice(0, 400));
    await req.query(`
      UPDATE dbo.accounts
      SET name = @name,
          nature = COALESCE(@nature, nature),
          description = @desc
      WHERE id = @id;
    `);
    const vReq = pool.request();
    vReq.input('vid', this.sqlLib.NVarChar(64), `acv-${crypto.randomBytes(6).toString('hex')}`);
    vReq.input('eid', this.sqlLib.NVarChar(64), id);
    vReq.input('reason', this.sqlLib.NVarChar(500), `ویرایش اطلاعات مجاز حساب (${patch.name})`);
    vReq.input('actor', this.sqlLib.NVarChar(120), actorName.slice(0, 120));
    vReq.input('snap', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify(patch));
    await vReq.query(`
      INSERT INTO dbo.accounting_config_versions
        (id, entity_type, entity_id, version_number, previous_version, change_reason, effective_date, created_by, snapshot_json)
      VALUES (@vid, N'account', @eid, 1, NULL, @reason, CAST(SYSUTCDATETIME() AS DATE), @actor, @snap);
    `);
  }

  async toggleAccountActive(id: string, isActive: boolean, reason: string, actorName: string): Promise<void> {
    const pool = this.requirePool();
    if (!isActive) {
      const check = pool.request();
      check.input('id', this.sqlLib.NVarChar(64), id);
      const res = await check.query(`SELECT is_system, code FROM dbo.accounts WHERE id = @id;`);
      if (!res.recordset?.length) throw new Error('حساب موردنظر یافت نشد.');
      if (Boolean(res.recordset[0].is_system)) {
        throw new Error('غیرفعال‌سازی حساب‌های سیستمی پایه مجاز نیست.');
      }
    }
    const upd = pool.request();
    upd.input('id', this.sqlLib.NVarChar(64), id);
    upd.input('active', this.sqlLib.Bit, isActive ? 1 : 0);
    await upd.query(`UPDATE dbo.accounts SET is_active = @active WHERE id = @id;`);

    const vReq = pool.request();
    vReq.input('vid', this.sqlLib.NVarChar(64), `acv-${crypto.randomBytes(6).toString('hex')}`);
    vReq.input('eid', this.sqlLib.NVarChar(64), id);
    vReq.input('reason', this.sqlLib.NVarChar(500), (reason || (isActive ? 'فعال‌سازی مجدد حساب' : 'غیرفعال‌سازی حساب')).slice(0, 500));
    vReq.input('actor', this.sqlLib.NVarChar(120), actorName.slice(0, 120));
    vReq.input('snap', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify({ id, isActive }));
    await vReq.query(`
      INSERT INTO dbo.accounting_config_versions
        (id, entity_type, entity_id, version_number, previous_version, change_reason, effective_date, created_by, snapshot_json)
      VALUES (@vid, N'account', @eid, 1, NULL, @reason, CAST(SYSUTCDATETIME() AS DATE), @actor, @snap);
    `);
  }

  async listOperationRules(): Promise<OperationRuleDto[]> {
    const pool = this.requirePool();
    const rulesRes = await pool.request().query(`
      SELECT * FROM dbo.accounting_operation_rules ORDER BY module ASC, operation_code ASC;
    `);
    const linesRes = await pool.request().query(`
      SELECT * FROM dbo.accounting_operation_rule_lines ORDER BY rule_id ASC, line_order ASC;
    `);

    const linesByRule = new Map<string, OperationRuleLineDto[]>();
    for (const r of linesRes.recordset as Array<Record<string, unknown>>) {
      const ruleId = String(r.rule_id);
      const arr = linesByRule.get(ruleId) ?? [];
      arr.push({
        id: String(r.id),
        lineOrder: Number(r.line_order ?? 1),
        debitAccountCode: String(r.debit_account_code),
        creditAccountCode: String(r.credit_account_code),
        amountSource: String(r.amount_source),
        conditionExpr: r.condition_expr ? String(r.condition_expr) : '',
        formulaExpr: String(r.formula_expr),
        descriptionTemplate: r.description_template ? String(r.description_template) : '',
      });
      linesByRule.set(ruleId, arr);
    }

    return (rulesRes.recordset as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      operationCode: String(r.operation_code),
      title: String(r.title),
      module: String(r.module) as SourceModule,
      inventoryMethod: String(r.inventory_method) as ConfigRuleInventoryMethod,
      status: String(r.status) as ConfigRuleStatus,
      approvalLevel: String(r.approval_level) as ConfigApprovalLevel,
      versionNumber: Number(r.version_number ?? 1),
      previousVersion: r.previous_version !== null && r.previous_version !== undefined ? Number(r.previous_version) : null,
      changeReason: r.change_reason ? String(r.change_reason) : null,
      effectiveDate: r.effective_date ? String(r.effective_date).slice(0, 10) : null,
      createdBy: r.created_by ? String(r.created_by) : null,
      createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : null,
      updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : null,
      lines: linesByRule.get(String(r.id)) ?? [],
    }));
  }

  async saveOperationRule(rule: OperationRuleDto, actorName: string): Promise<OperationRuleDto> {
    const pool = this.requirePool();
    const existingRules = await this.listOperationRules();
    const accounts = await this.listAccounts();

    if (rule.status === 'active') {
      const validation = validateOperationRuleBeforeActivation({ rule, existingRules, accounts });
      if (!validation.ok) {
        const msg = validation.checks.filter((c) => !c.passed).map((c) => c.detail).join(' | ');
        throw new Error(`فعال‌سازی الگو رد شد: ${msg}`);
      }
    }

    const existing = existingRules.find((r) => r.id === rule.id);
    const id = existing ? existing.id : rule.id || `rule-${crypto.randomBytes(6).toString('hex')}`;
    const prevVer = existing ? existing.versionNumber : null;
    const nextVer = existing ? existing.versionNumber + 1 : 1;
    const reason = (rule.changeReason || 'ثبت یا ویرایش الگوی عملیات حسابداری').trim().slice(0, 500);
    const effDate = rule.effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(rule.effectiveDate)
      ? new Date(`${rule.effectiveDate}T00:00:00.000Z`)
      : null;

    const tx = new this.sqlLib.Transaction(pool);
    await tx.begin();
    try {
      const req = new this.sqlLib.Request(tx);
      req.input('id', this.sqlLib.NVarChar(64), id);
      req.input('code', this.sqlLib.NVarChar(64), rule.operationCode.trim());
      req.input('title', this.sqlLib.NVarChar(160), rule.title.trim());
      req.input('mod', this.sqlLib.NVarChar(32), rule.module);
      req.input('invM', this.sqlLib.NVarChar(16), rule.inventoryMethod);
      req.input('st', this.sqlLib.NVarChar(16), rule.status);
      req.input('appr', this.sqlLib.NVarChar(24), rule.approvalLevel);
      req.input('ver', this.sqlLib.Int, nextVer);
      req.input('pver', this.sqlLib.Int, prevVer);
      req.input('reason', this.sqlLib.NVarChar(500), reason);
      req.input('effDate', this.sqlLib.Date, effDate);
      req.input('actor', this.sqlLib.NVarChar(120), actorName.slice(0, 120));

      if (existing) {
        await req.query(`
          UPDATE dbo.accounting_operation_rules
          SET title = @title,
              module = @mod,
              inventory_method = @invM,
              status = @st,
              approval_level = @appr,
              version_number = @ver,
              previous_version = @pver,
              change_reason = @reason,
              effective_date = @effDate,
              created_by = @actor,
              updated_at = SYSUTCDATETIME()
          WHERE id = @id;
        `);
        const del = new this.sqlLib.Request(tx);
        del.input('rid', this.sqlLib.NVarChar(64), id);
        await del.query(`DELETE FROM dbo.accounting_operation_rule_lines WHERE rule_id = @rid;`);
      } else {
        await req.query(`
          INSERT INTO dbo.accounting_operation_rules
            (id, operation_code, title, module, inventory_method, status, approval_level,
             version_number, previous_version, change_reason, effective_date, created_by)
          VALUES
            (@id, @code, @title, @mod, @invM, @st, @appr, @ver, @pver, @reason, @effDate, @actor);
        `);
      }

      for (let i = 0; i < rule.lines.length; i++) {
        const line = rule.lines[i];
        const lReq = new this.sqlLib.Request(tx);
        lReq.input('lid', this.sqlLib.NVarChar(64), `aorl-${crypto.randomBytes(6).toString('hex')}`);
        lReq.input('rid', this.sqlLib.NVarChar(64), id);
        lReq.input('ord', this.sqlLib.Int, i + 1);
        lReq.input('dr', this.sqlLib.NVarChar(40), line.debitAccountCode.trim());
        lReq.input('cr', this.sqlLib.NVarChar(40), line.creditAccountCode.trim());
        lReq.input('src', this.sqlLib.NVarChar(64), line.amountSource.trim());
        lReq.input('cond', this.sqlLib.NVarChar(200), (line.conditionExpr || '').slice(0, 200));
        lReq.input('form', this.sqlLib.NVarChar(300), line.formulaExpr.trim().slice(0, 300));
        lReq.input('desc', this.sqlLib.NVarChar(300), (line.descriptionTemplate || '').slice(0, 300));
        await lReq.query(`
          INSERT INTO dbo.accounting_operation_rule_lines
            (id, rule_id, line_order, debit_account_code, credit_account_code, amount_source, condition_expr, formula_expr, description_template)
          VALUES (@lid, @rid, @ord, @dr, @cr, @src, @cond, @form, @desc);
        `);
      }

      const vReq = new this.sqlLib.Request(tx);
      vReq.input('vid', this.sqlLib.NVarChar(64), `acv-${crypto.randomBytes(6).toString('hex')}`);
      vReq.input('eid', this.sqlLib.NVarChar(64), id);
      vReq.input('ver', this.sqlLib.Int, nextVer);
      vReq.input('pver', this.sqlLib.Int, prevVer);
      vReq.input('reason', this.sqlLib.NVarChar(500), reason);
      vReq.input('effDate', this.sqlLib.Date, effDate);
      vReq.input('actor', this.sqlLib.NVarChar(120), actorName.slice(0, 120));
      vReq.input('snap', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify({ ...rule, id, versionNumber: nextVer, previousVersion: prevVer }));
      await vReq.query(`
        INSERT INTO dbo.accounting_config_versions
          (id, entity_type, entity_id, version_number, previous_version, change_reason, effective_date, created_by, snapshot_json)
        VALUES (@vid, N'operation_rule', @eid, @ver, @pver, @reason, @effDate, @actor, @snap);
      `);

      await tx.commit();
      return {
        ...rule,
        id,
        versionNumber: nextVer,
        previousVersion: prevVer,
        changeReason: reason,
        createdBy: actorName,
        updatedAt: new Date().toISOString(),
      };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  async listVersions(limit = 100): Promise<ConfigVersionDto[]> {
    const pool = this.requirePool();
    const safeLimit = Math.max(1, Math.min(300, Math.floor(limit)));
    const req = pool.request();
    req.input('lim', this.sqlLib.Int, safeLimit);
    const res = await req.query(`
      SELECT TOP (@lim) *
      FROM dbo.accounting_config_versions
      ORDER BY created_at DESC;
    `);
    return (res.recordset as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      entityType: String(r.entity_type) as ConfigVersionDto['entityType'],
      entityId: String(r.entity_id),
      versionNumber: Number(r.version_number ?? 1),
      previousVersion: r.previous_version !== null && r.previous_version !== undefined ? Number(r.previous_version) : null,
      changeReason: String(r.change_reason ?? ''),
      effectiveDate: r.effective_date ? String(r.effective_date).slice(0, 10) : null,
      createdBy: String(r.created_by ?? ''),
      createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
      snapshotJson: String(r.snapshot_json ?? '{}'),
    }));
  }

  async getStatusDashboard(): Promise<AccountingStatusDashboardDto> {
    const pool = this.requirePool();
    const srcRes = await pool.request().query(`
      SELECT
        SUM(CASE WHEN PostingStatus = N'posted' THEN 1 ELSE 0 END) AS posted_cnt,
        SUM(CASE WHEN PostingStatus = N'failed' THEN 1 ELSE 0 END) AS failed_cnt,
        SUM(CASE WHEN PostingStatus = N'pending_posting' THEN 1 ELSE 0 END) AS pending_cnt,
        SUM(CASE WHEN PostingStatus = N'reversed' THEN 1 ELSE 0 END) AS reversed_cnt
      FROM dbo.AccountingSourceReferences;
    `);
    const adjRes = await pool.request().query(`
      SELECT COUNT(*) AS adj_cnt
      FROM dbo.journal_vouchers
      WHERE reversal_of_id IS NOT NULL;
    `);
    const ruleRes = await pool.request().query(`
      SELECT operation_code, status FROM dbo.accounting_operation_rules;
    `);
    const accRes = await pool.request().query(`
      SELECT
        COUNT(*) AS total_acc,
        SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END) AS inactive_acc
      FROM dbo.accounts;
    `);

    const activeCodes = new Set<string>();
    let inactiveRules = 0;
    let activeRules = 0;
    for (const r of ruleRes.recordset as Array<Record<string, unknown>>) {
      if (String(r.status) === 'active') {
        activeRules += 1;
        activeCodes.add(String(r.operation_code));
      } else {
        inactiveRules += 1;
      }
    }
    const missingOps = EXPECTED_CORE_OPERATIONS.filter((op) => !activeCodes.has(op)).length;
    const srcRow = (srcRes.recordset?.[0] ?? {}) as Record<string, unknown>;
    const accRow = (accRes.recordset?.[0] ?? {}) as Record<string, unknown>;

    return {
      autoPostedCount: Number(srcRow.posted_cnt ?? 0),
      failedCount: Number(srcRow.failed_cnt ?? 0),
      missingRuleOperationsCount: missingOps,
      pendingApprovalCount: Number(srcRow.pending_cnt ?? 0),
      adjustingVouchersCount: Number(adjRes.recordset?.[0]?.adj_cnt ?? 0) + Number(srcRow.reversed_cnt ?? 0),
      inactiveRulesCount: inactiveRules,
      totalActiveRulesCount: activeRules,
      totalAccountsCount: Number(accRow.total_acc ?? 0),
      inactiveAccountsCount: Number(accRow.inactive_acc ?? 0),
    };
  }
}
