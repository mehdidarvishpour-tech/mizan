import crypto from 'node:crypto';
import type sql from 'mssql';
import { Decimal } from '../../shared/decimal.ts';
import { assertJournalBalanced } from '../../shared/accountingInvariants.ts';
import { buildAccountingEntry } from './postingRules.ts';
import {
  ACCOUNTING_RULE_VERSION,
  type AccountingOperationType,
  type AccountingPostingInput,
  type InventoryAccountingMethod,
  type SourceModule,
} from './postingTypes.ts';
import {
  evaluateSafeCondition,
  evaluateSafeFormula,
  validateOperationRuleBeforeActivation,
  type ConfigAccountDto,
  type ConfigCostingMethod,
  type OperationRuleDto,
  type OperationRuleLineDto,
} from './configManagementService.ts';

// ==================== Shared Types ====================

export type RuleVersionStatus =
  | 'draft'
  | 'pending_approval'
  | 'active'
  | 'deprecated'
  | 'rolled_back';

export const RULE_VERSION_STATUS_LABELS: Record<RuleVersionStatus, string> = {
  draft: 'پیش‌نویس',
  pending_approval: 'در انتظار تأیید مدیر مالی',
  active: 'فعال',
  deprecated: 'منقضی / جایگزین‌شده',
  rolled_back: 'برگشت‌داده‌شده',
};

export type ReconciliationType =
  | 'contacts'
  | 'inventory'
  | 'cash'
  | 'bank'
  | 'notes_receivable'
  | 'notes_payable';

export const RECONCILIATION_TYPE_LABELS: Record<ReconciliationType, string> = {
  contacts: 'اشخاص (مشتریان و تأمین‌کنندگان)',
  inventory: 'موجودی کالا و انبار',
  cash: 'صندوق نقدی',
  bank: 'بانک و صورت‌حساب بانکی',
  notes_receivable: 'اسناد دریافتنی (چک‌های دریافتی)',
  notes_payable: 'اسناد پرداختنی (چک‌های پرداختی)',
};

export type ReconciliationStatus =
  | 'matched'
  | 'mismatched'
  | 'investigating'
  | 'resolved'
  | 'pending_approval'
  | 'unresolved';

export const RECONCILIATION_STATUS_LABELS: Record<ReconciliationStatus, string> = {
  matched: 'بدون مغایرت',
  mismatched: 'دارای مغایرت',
  investigating: 'در حال بررسی',
  resolved: 'اصلاح‌شده',
  pending_approval: 'نیازمند تأیید',
  unresolved: 'مغایرت حل‌نشده',
};

export type ReconciliationDiffClassification =
  | 'none'
  | 'period_end_expected'
  | 'external_statement_diff'
  | 'internal_posting_diff'
  | 'operational_vs_gl_diff';

// ==================== Section 1: Accounting Simulation Engine ====================

export interface SimulationLineOutput {
  rowNo: number;
  accountCode: string;
  accountName: string;
  detail: string;
  description: string;
  debit: string;
  credit: string;
  calculationSource: string;
  ruleVersion: string;
}

export interface SimulationRequestInput {
  title?: string;
  companyId?: string;
  branchId?: string;
  fiscalPeriodId?: string;
  sourceModule: SourceModule;
  operation: AccountingOperationType;
  postingDate: string;
  inventoryMethod: InventoryAccountingMethod;
  costingMethod?: ConfigCostingMethod;
  goodsAmount?: number;
  discountAmount?: number;
  freightAmount?: number;
  incidentalAmount?: number;
  vatAmount?: number;
  costOfGoodsSold?: number;
  amount?: number;
  interestAmount?: number;
  varianceAmount?: number;
  contactId?: string;
  contactName?: string;
  warehouseId?: string;
  description?: string;
  isPriorReceivableSettlement?: boolean;
  isPriorPayableSettlement?: boolean;
  customRule?: OperationRuleDto;
  ruleVersionOverride?: string;
  inactiveAccountCodes?: string[];
  postedVoucherImmutableCheck?: boolean;
}

export interface SimulationResult {
  ok: boolean;
  isolated: true;
  mutatedRealData: false;
  consumedVoucherNumber: false;
  alteredInventory: false;
  companyId: string;
  branchId: string;
  fiscalPeriodId: string;
  sourceModule: SourceModule;
  operation: AccountingOperationType;
  inventoryMethod: InventoryAccountingMethod;
  costingMethod: ConfigCostingMethod;
  ruleVersion: string;
  rows: SimulationLineOutput[];
  totalDebit: string;
  totalCredit: string;
  difference: string;
  isBalanced: boolean;
  deferredCogsForPeriodEnd: boolean;
  warnings: string[];
  errors: string[];
}

export interface SimulationComparisonResult {
  ok: boolean;
  operation: AccountingOperationType;
  sourceModule: SourceModule;
  perpetual: SimulationResult;
  periodic: SimulationResult;
  differences: Array<{
    aspect: string;
    perpetualValue: string;
    periodicValue: string;
    explanation: string;
  }>;
}

export interface SavedSimulationScenario {
  id: string;
  companyId: string;
  branchId: string;
  fiscalPeriodId: string | null;
  title: string;
  sourceModule: SourceModule;
  operationCode: string;
  inventoryMethod: InventoryAccountingMethod;
  costingMethod: ConfigCostingMethod;
  input: SimulationRequestInput;
  result: SimulationResult;
  ruleVersion: string;
  createdBy: string;
  createdAt: string;
}

function formatRialStr(value: number | Decimal): string {
  const d = value instanceof Decimal ? value : Decimal.from(value);
  return d.round(0, 'HALF_UP').toSQLDecimal19_0();
}

function buildPostingInputFromSimulation(req: SimulationRequestInput): AccountingPostingInput {
  const base = {
    sourceDocumentId: `SIM-${crypto.randomUUID().slice(0, 8)}`,
    postingDate: req.postingDate || new Date().toISOString().slice(0, 10),
    companyId: req.companyId || 'default',
    branchId: req.branchId || 'default',
    fiscalPeriodId: req.fiscalPeriodId || 'current',
    contactId: req.contactId || null,
    contactName: req.contactName || 'طرف حساب آزمایشی',
    warehouseId: req.warehouseId || null,
    description: req.description || `[شبیه‌سازی] ${req.operation}`,
    inventoryMethod: req.inventoryMethod,
    ruleVersion: req.ruleVersionOverride || ACCOUNTING_RULE_VERSION,
    inactiveAccountCodes: req.inactiveAccountCodes,
  };

  if (req.sourceModule === 'purchases') {
    return {
      ...base,
      sourceModule: 'purchases',
      operation: req.operation as Extract<AccountingPostingInput, { sourceModule: 'purchases' }>['operation'],
      goodsAmount: req.goodsAmount ?? req.amount ?? 0,
      discountAmount: req.discountAmount ?? 0,
      freightAmount: req.freightAmount ?? 0,
      incidentalAmount: req.incidentalAmount ?? 0,
      vatAmount: req.vatAmount ?? 0,
    };
  }
  if (req.sourceModule === 'sales') {
    return {
      ...base,
      sourceModule: 'sales',
      operation: req.operation as Extract<AccountingPostingInput, { sourceModule: 'sales' }>['operation'],
      goodsAmount: req.goodsAmount ?? req.amount ?? 0,
      discountAmount: req.discountAmount ?? 0,
      vatAmount: req.vatAmount ?? 0,
      costOfGoodsSold: req.costOfGoodsSold ?? 0,
    };
  }
  if (req.sourceModule === 'receipts') {
    return {
      ...base,
      sourceModule: 'receipts',
      operation: req.operation as Extract<AccountingPostingInput, { sourceModule: 'receipts' }>['operation'],
      amount: req.amount ?? req.goodsAmount ?? 0,
      isPriorReceivableSettlement: req.isPriorReceivableSettlement,
    };
  }
  if (req.sourceModule === 'payments') {
    return {
      ...base,
      sourceModule: 'payments',
      operation: req.operation as Extract<AccountingPostingInput, { sourceModule: 'payments' }>['operation'],
      amount: req.amount ?? req.goodsAmount ?? 0,
      interestAmount: req.interestAmount ?? 0,
      isPriorPayableSettlement: req.isPriorPayableSettlement,
    };
  }
  if (req.sourceModule === 'contacts') {
    return {
      ...base,
      sourceModule: 'contacts',
      operation: req.operation as Extract<AccountingPostingInput, { sourceModule: 'contacts' }>['operation'],
      amount: req.amount ?? req.goodsAmount ?? 0,
    };
  }
  return {
    ...base,
    sourceModule: 'inventory',
    operation: req.operation as Extract<AccountingPostingInput, { sourceModule: 'inventory' }>['operation'],
    amount: req.amount ?? req.goodsAmount ?? 0,
    varianceAmount: req.varianceAmount,
  };
}

/**
 * Pure, strictly isolated simulation engine.
 * NEVER touches database tables, voucher sequences, or warehouse stock.
 */
export function simulateAccountingPosting(
  input: SimulationRequestInput,
  accountsLookup?: Map<string, { name: string; isActive: boolean }>
): SimulationResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  const companyId = input.companyId || 'default';
  const branchId = input.branchId || 'default';
  const fiscalPeriodId = input.fiscalPeriodId || 'current';
  const costingMethod: ConfigCostingMethod = input.costingMethod || 'weighted_avg';
  const ruleVersion = input.customRule
    ? `${input.customRule.operationCode}-v${input.customRule.versionNumber}`
    : input.ruleVersionOverride || ACCOUNTING_RULE_VERSION;

  const rows: SimulationLineOutput[] = [];
  let deferredCogsForPeriodEnd = false;

  try {
    // Path A: Simulate using an explicit custom versioned rule (safe formula engine)
    if (input.customRule) {
      const rule = input.customRule;
      const goodsAmount = Number(input.goodsAmount ?? input.amount ?? 0);
      const discountAmount = Number(input.discountAmount ?? 0);
      const freightAmount = Number(input.freightAmount ?? 0);
      const incidentalAmount = Number(input.incidentalAmount ?? 0);
      const vatAmount = Number(input.vatAmount ?? 0);
      const costOfGoodsSold = Number(input.costOfGoodsSold ?? 0);
      const amount = Number(input.amount ?? goodsAmount);
      const totalAmount = goodsAmount - discountAmount + freightAmount + incidentalAmount + vatAmount;
      const vars = {
        goodsAmount,
        discountAmount,
        freightAmount,
        incidentalAmount,
        vatAmount,
        costOfGoodsSold,
        totalAmount,
        amount,
      };

      if (rule.inventoryMethod !== 'both' && rule.inventoryMethod !== input.inventoryMethod) {
        warnings.push(
          `قانون انتخاب‌شده برای روش «${rule.inventoryMethod === 'perpetual' ? 'دائمی' : 'ادواری'}» تعریف شده است ولی شبیه‌سازی روی روش «${input.inventoryMethod === 'perpetual' ? 'دائمی' : 'ادواری'}» اجرا شد.`
        );
      }

      let rowNo = 1;
      for (const line of rule.lines) {
        if (!evaluateSafeCondition(line.conditionExpr, vars)) continue;
        const val = evaluateSafeFormula(line.formulaExpr || line.amountSource, vars);
        if (val.lte(Decimal.ZERO)) continue;
        const valStr = formatRialStr(val);
        const drAcc = accountsLookup?.get(line.debitAccountCode);
        const crAcc = accountsLookup?.get(line.creditAccountCode);
        if (drAcc && !drAcc.isActive) errors.push(`حساب بدهکار ${line.debitAccountCode} غیرفعال است.`);
        if (crAcc && !crAcc.isActive) errors.push(`حساب بستانکار ${line.creditAccountCode} غیرفعال است.`);
        if (input.inactiveAccountCodes?.includes(line.debitAccountCode)) {
          errors.push(`حساب بدهکار ${line.debitAccountCode} در وضعیت غیرفعال قرار دارد.`);
        }
        if (input.inactiveAccountCodes?.includes(line.creditAccountCode)) {
          errors.push(`حساب بستانکار ${line.creditAccountCode} در وضعیت غیرفعال قرار دارد.`);
        }

        const formulaLabel = line.formulaExpr || line.amountSource;
        const desc = line.descriptionTemplate || rule.title;
        rows.push({
          rowNo: rowNo++,
          accountCode: line.debitAccountCode,
          accountName: drAcc?.name || `حساب ${line.debitAccountCode}`,
          detail: input.contactName || input.warehouseId || '—',
          description: desc,
          debit: valStr,
          credit: '0',
          calculationSource: `فرمول: ${formulaLabel}`,
          ruleVersion,
        });
        rows.push({
          rowNo: rowNo++,
          accountCode: line.creditAccountCode,
          accountName: crAcc?.name || `حساب ${line.creditAccountCode}`,
          detail: input.contactName || input.warehouseId || '—',
          description: desc,
          debit: '0',
          credit: valStr,
          calculationSource: `فرمول: ${formulaLabel}`,
          ruleVersion,
        });
      }
      if (input.inventoryMethod === 'periodic' && input.sourceModule === 'sales') {
        deferredCogsForPeriodEnd = true;
        warnings.push('در روش ادواری، ثبت بهای تمام‌شده کالای فروش‌رفته (COGS) به فرآیند پایان دوره منتقل می‌شود.');
      }
    } else {
      // Path B: Simulate using central AccountingPostingEngine rules
      const postingInput = buildPostingInputFromSimulation(input);
      const entry = buildAccountingEntry(postingInput);
      deferredCogsForPeriodEnd = entry.deferredCogsForPeriodEnd;

      entry.lines.forEach((line, idx) => {
        if (input.inactiveAccountCodes?.includes(line.accountCode)) {
          errors.push(`حساب ${line.accountCode} غیرفعال است.`);
        }
        const looked = accountsLookup?.get(line.accountCode);
        if (looked && !looked.isActive) {
          errors.push(`حساب ${line.accountCode} (${looked.name}) غیرفعال است.`);
        }
        rows.push({
          rowNo: idx + 1,
          accountCode: line.accountCode,
          accountName: looked?.name || line.accountName,
          detail: line.contactId ? input.contactName || line.contactId : line.warehouseId || '—',
          description: line.description,
          debit: line.debit,
          credit: line.credit,
          calculationSource: `موتور مرکزی · ${entry.operation} (${entry.inventoryMethod === 'perpetual' ? 'دائمی' : 'ادواری'} · ${costingMethod})`,
          ruleVersion: entry.ruleVersion,
        });
      });

      if (deferredCogsForPeriodEnd) {
        warnings.push('در روش ادواری، سند بهای تمام‌شده (COGS) در زمان فروش صادر نمی‌شود و در پایان دوره محاسبه خواهد شد.');
      }
      if (
        input.sourceModule === 'sales' &&
        input.inventoryMethod === 'perpetual' &&
        (!input.costOfGoodsSold || input.costOfGoodsSold <= 0) &&
        input.operation !== 'sale_discount' &&
        input.operation !== 'sale_post_discount'
      ) {
        warnings.push('بهای تمام‌شده (COGS) برای روش دائمی وارد نشده است؛ در ثبت واقعی بر اساس روش بهای تمام‌شده محاسبه می‌شود.');
      }
    }

    let totalDebit = Decimal.ZERO;
    let totalCredit = Decimal.ZERO;
    for (const r of rows) {
      totalDebit = totalDebit.add(r.debit);
      totalCredit = totalCredit.add(r.credit);
    }
    const diff = totalDebit.sub(totalCredit).abs();
    const isBalanced = totalDebit.eq(totalCredit);

    if (rows.length === 0) {
      errors.push('هیچ ردیف سندی از این ورودی تولید نشد؛ مبالغ یا شرط قانون را بررسی کنید.');
    } else if (!isBalanced) {
      errors.push(`سند شبیه‌سازی‌شده متوازن نیست (بدهکار: ${totalDebit.toSQLDecimal19_0()}، بستانکار: ${totalCredit.toSQLDecimal19_0()}).`);
    } else {
      assertJournalBalanced(
        rows.map((r) => ({
          accountCode: r.accountCode,
          accountName: r.accountName,
          debit: r.debit,
          credit: r.credit,
        }))
      );
    }

    return {
      ok: errors.length === 0 && isBalanced && rows.length > 0,
      isolated: true,
      mutatedRealData: false,
      consumedVoucherNumber: false,
      alteredInventory: false,
      companyId,
      branchId,
      fiscalPeriodId,
      sourceModule: input.sourceModule,
      operation: input.operation,
      inventoryMethod: input.inventoryMethod,
      costingMethod,
      ruleVersion,
      rows,
      totalDebit: totalDebit.toSQLDecimal19_0(),
      totalCredit: totalCredit.toSQLDecimal19_0(),
      difference: diff.toSQLDecimal19_0(),
      isBalanced,
      deferredCogsForPeriodEnd,
      warnings,
      errors,
    };
  } catch (err) {
    return {
      ok: false,
      isolated: true,
      mutatedRealData: false,
      consumedVoucherNumber: false,
      alteredInventory: false,
      companyId,
      branchId,
      fiscalPeriodId,
      sourceModule: input.sourceModule,
      operation: input.operation,
      inventoryMethod: input.inventoryMethod,
      costingMethod,
      ruleVersion,
      rows: [],
      totalDebit: '0',
      totalCredit: '0',
      difference: '0',
      isBalanced: false,
      deferredCogsForPeriodEnd: false,
      warnings,
      errors: [err instanceof Error ? err.message : 'خطا در اجرای شبیه‌ساز سند.'],
    };
  }
}

export function compareSimulationMethods(
  input: Omit<SimulationRequestInput, 'inventoryMethod'>,
  accountsLookup?: Map<string, { name: string; isActive: boolean }>
): SimulationComparisonResult {
  const perpetual = simulateAccountingPosting({ ...input, inventoryMethod: 'perpetual' }, accountsLookup);
  const periodic = simulateAccountingPosting({ ...input, inventoryMethod: 'periodic' }, accountsLookup);

  const differences: SimulationComparisonResult['differences'] = [
    {
      aspect: 'جمع بدهکار / بستانکار',
      perpetualValue: `${perpetual.totalDebit} / ${perpetual.totalCredit}`,
      periodicValue: `${periodic.totalDebit} / ${periodic.totalCredit}`,
      explanation:
        perpetual.totalDebit !== periodic.totalDebit
          ? 'تفاوت ناشی از ثبت لحظه‌ای بهای تمام‌شده (COGS) در روش دائمی است.'
          : 'جمع کل اسناد در هر دو روش یکسان است.',
    },
    {
      aspect: 'تعداد ردیف‌های سند',
      perpetualValue: String(perpetual.rows.length),
      periodicValue: String(periodic.rows.length),
      explanation:
        perpetual.rows.length !== periodic.rows.length
          ? 'در روش دائمی ردیف‌های موجودی کالا و بهای تمام‌شده هم‌زمان ثبت می‌شوند.'
          : 'تعداد ردیف‌ها برابر است.',
    },
    {
      aspect: 'زمان شناسایی COGS',
      perpetualValue: perpetual.deferredCogsForPeriodEnd ? 'پایان دوره' : 'لحظه‌ای (همزمان با فروش)',
      periodicValue: periodic.deferredCogsForPeriodEnd ? 'موکول به پایان دوره' : 'ندارد / غیرمستقیم',
      explanation: 'در روش ادواری خرید در حساب «خرید کالا» ثبت شده و بهای تمام‌شده در پایان دوره محاسبه می‌شود.',
    },
  ];

  const perpAccounts = Array.from(new Set(perpetual.rows.map((r) => r.accountCode))).sort().join(', ');
  const perAccounts = Array.from(new Set(periodic.rows.map((r) => r.accountCode))).sort().join(', ');
  if (perpAccounts !== perAccounts) {
    differences.push({
      aspect: 'حساب‌های درگیر',
      perpetualValue: perpAccounts || '—',
      periodicValue: perAccounts || '—',
      explanation: 'دائمی از حساب موجودی کالا (113001) و COGS (511101) و ادواری از خرید/برگشت خرید (512101) استفاده می‌کند.',
    });
  }

  return {
    ok: perpetual.ok || periodic.ok,
    operation: input.operation,
    sourceModule: input.sourceModule,
    perpetual,
    periodic,
    differences,
  };
}

// ==================== Section 2: Rule Versioning & Governance ====================

export interface VersionedRuleRecord {
  RuleID: string;
  RuleCode: string;
  RuleName: string;
  Module: SourceModule;
  VersionNumber: number;
  CompanyID: string;
  InventoryMethod: 'perpetual' | 'periodic' | 'both';
  EffectiveFrom: string; // YYYY-MM-DD
  EffectiveTo: string | null; // YYYY-MM-DD | null (open-ended)
  CreatedBy: string;
  CreatedAt: string;
  ApprovedBy: string | null;
  ApprovedAt: string | null;
  ChangeReason: string;
  PreviousVersionID: string | null;
  RuleStatus: RuleVersionStatus;
  IsUsedByPostedVoucher: boolean;
  Lines: OperationRuleLineDto[];
}

export interface RuleFieldDiff {
  lineOrder: number;
  field: 'debitAccountCode' | 'creditAccountCode' | 'formulaExpr' | 'conditionExpr' | 'inventoryMethod' | 'effectiveFrom' | 'effectiveTo';
  fieldLabel: string;
  previousValue: string;
  newValue: string;
}

export interface RuleDiffSummary {
  previousVersionId: string | null;
  previousVersionNumber: number | null;
  newVersionId: string;
  newVersionNumber: number;
  hasSensitiveChanges: boolean;
  changes: RuleFieldDiff[];
  summaryText: string;
}

export interface RuleChangeHistoryRow {
  operationName: string;
  ruleCode: string;
  previousVersion: string;
  newVersion: string;
  changesMade: string;
  changedBy: string;
  changeDate: string;
  reason: string;
  approvalStatus: RuleVersionStatus;
  approvalStatusLabel: string;
  approvedBy: string | null;
}

function datesOverlap(
  aFrom: string,
  aTo: string | null,
  bFrom: string,
  bTo: string | null
): boolean {
  const endA = aTo || '9999-12-31';
  const endB = bTo || '9999-12-31';
  return aFrom <= endB && bFrom <= endA;
}

export function detectEffectiveDateOverlap(
  candidate: {
    RuleID?: string;
    RuleCode: string;
    CompanyID: string;
    InventoryMethod: 'perpetual' | 'periodic' | 'both';
    EffectiveFrom: string;
    EffectiveTo: string | null;
  },
  existingVersions: VersionedRuleRecord[]
): VersionedRuleRecord[] {
  return existingVersions.filter((v) => {
    if (candidate.RuleID && v.RuleID === candidate.RuleID) return false;
    if (v.RuleStatus !== 'active') return false;
    if (v.CompanyID !== candidate.CompanyID) return false;
    if (v.RuleCode !== candidate.RuleCode) return false;
    const methodConflict =
      v.InventoryMethod === 'both' ||
      candidate.InventoryMethod === 'both' ||
      v.InventoryMethod === candidate.InventoryMethod;
    if (!methodConflict) return false;
    return datesOverlap(candidate.EffectiveFrom, candidate.EffectiveTo, v.EffectiveFrom, v.EffectiveTo);
  });
}

export function diffRuleVersions(
  prev: VersionedRuleRecord | null,
  next: VersionedRuleRecord
): RuleDiffSummary {
  const changes: RuleFieldDiff[] = [];
  if (!prev) {
    return {
      previousVersionId: null,
      previousVersionNumber: null,
      newVersionId: next.RuleID,
      newVersionNumber: next.VersionNumber,
      hasSensitiveChanges: true,
      changes: [],
      summaryText: 'ایجاد نسخه اولیه قانون حسابداری',
    };
  }

  if (prev.InventoryMethod !== next.InventoryMethod) {
    changes.push({
      lineOrder: 0,
      field: 'inventoryMethod',
      fieldLabel: 'روش موجودی',
      previousValue: prev.InventoryMethod === 'perpetual' ? 'دائمی' : prev.InventoryMethod === 'periodic' ? 'ادواری' : 'مشترک',
      newValue: next.InventoryMethod === 'perpetual' ? 'دائمی' : next.InventoryMethod === 'periodic' ? 'ادواری' : 'مشترک',
    });
  }
  if (prev.EffectiveFrom !== next.EffectiveFrom) {
    changes.push({
      lineOrder: 0,
      field: 'effectiveFrom',
      fieldLabel: 'شروع اعتبار',
      previousValue: prev.EffectiveFrom,
      newValue: next.EffectiveFrom,
    });
  }
  if ((prev.EffectiveTo ?? '') !== (next.EffectiveTo ?? '')) {
    changes.push({
      lineOrder: 0,
      field: 'effectiveTo',
      fieldLabel: 'پایان اعتبار',
      previousValue: prev.EffectiveTo ?? 'نامحدود',
      newValue: next.EffectiveTo ?? 'نامحدود',
    });
  }

  const maxLines = Math.max(prev.Lines.length, next.Lines.length);
  for (let i = 0; i < maxLines; i++) {
    const pLine = prev.Lines[i];
    const nLine = next.Lines[i];
    const order = nLine?.lineOrder ?? pLine?.lineOrder ?? i + 1;
    if ((pLine?.debitAccountCode ?? '—') !== (nLine?.debitAccountCode ?? '—')) {
      changes.push({
        lineOrder: order,
        field: 'debitAccountCode',
        fieldLabel: 'حساب بدهکار',
        previousValue: pLine?.debitAccountCode ?? 'حذف‌شده',
        newValue: nLine?.debitAccountCode ?? 'حذف‌شده',
      });
    }
    if ((pLine?.creditAccountCode ?? '—') !== (nLine?.creditAccountCode ?? '—')) {
      changes.push({
        lineOrder: order,
        field: 'creditAccountCode',
        fieldLabel: 'حساب بستانکار',
        previousValue: pLine?.creditAccountCode ?? 'حذف‌شده',
        newValue: nLine?.creditAccountCode ?? 'حذف‌شده',
      });
    }
    if ((pLine?.formulaExpr ?? '—') !== (nLine?.formulaExpr ?? '—')) {
      changes.push({
        lineOrder: order,
        field: 'formulaExpr',
        fieldLabel: 'فرمول مبلغ',
        previousValue: pLine?.formulaExpr ?? '—',
        newValue: nLine?.formulaExpr ?? '—',
      });
    }
    if ((pLine?.conditionExpr ?? '') !== (nLine?.conditionExpr ?? '')) {
      changes.push({
        lineOrder: order,
        field: 'conditionExpr',
        fieldLabel: 'شرط اجرا',
        previousValue: pLine?.conditionExpr || 'بدون شرط',
        newValue: nLine?.conditionExpr || 'بدون شرط',
      });
    }
  }

  const sensitiveFields = new Set(['debitAccountCode', 'creditAccountCode', 'formulaExpr', 'inventoryMethod']);
  const hasSensitiveChanges = changes.some((c) => sensitiveFields.has(c.field));
  const summaryText =
    changes.length === 0
      ? 'بدون تغییر ساختاری'
      : changes
          .map((c) => `${c.fieldLabel}${c.lineOrder > 0 ? ` (ردیف ${c.lineOrder})` : ''}: ${c.previousValue} ← ${c.newValue}`)
          .join(' | ');

  return {
    previousVersionId: prev.RuleID,
    previousVersionNumber: prev.VersionNumber,
    newVersionId: next.RuleID,
    newVersionNumber: next.VersionNumber,
    hasSensitiveChanges,
    changes,
    summaryText,
  };
}

export class RuleVersioningManager {
  private versions = new Map<string, VersionedRuleRecord>();

  constructor(initial: VersionedRuleRecord[] = []) {
    for (const v of initial) this.versions.set(v.RuleID, { ...v, Lines: v.Lines.map((l) => ({ ...l })) });
  }

  list(companyId?: string, ruleCode?: string): VersionedRuleRecord[] {
    return Array.from(this.versions.values())
      .filter((v) => (!companyId || v.CompanyID === companyId) && (!ruleCode || v.RuleCode === ruleCode))
      .sort((a, b) => b.CreatedAt.localeCompare(a.CreatedAt) || b.VersionNumber - a.VersionNumber);
  }

  getById(ruleId: string): VersionedRuleRecord | null {
    return this.versions.get(ruleId) ?? null;
  }

  /**
   * Prevents overwriting any previously used version; always emits a NEW immutable version record.
   * Sensitive changes automatically start in `pending_approval` unless explicitly approved by a manager.
   */
  createNewVersion(params: {
    previousVersionId?: string | null;
    targetOverwriteRuleId?: string | null;
    ruleCode: string;
    ruleName: string;
    module: SourceModule;
    companyId: string;
    inventoryMethod: 'perpetual' | 'periodic' | 'both';
    effectiveFrom: string;
    effectiveTo?: string | null;
    lines: OperationRuleLineDto[];
    changeReason: string;
    createdBy: string;
    accounts: ConfigAccountDto[];
    activateImmediately?: boolean;
    approverIsFinancialManager?: boolean;
    approvedBy?: string;
  }): { ok: boolean; record?: VersionedRuleRecord; diff?: RuleDiffSummary; errorCode?: string; error?: string } {
    // Hard guard: never allow overwriting a used version
    if (params.targetOverwriteRuleId) {
      const target = this.versions.get(params.targetOverwriteRuleId);
      if (target && target.IsUsedByPostedVoucher) {
        return {
          ok: false,
          errorCode: 'IMMUTABLE_USED_VERSION',
          error: 'این نسخه قانون در اسناد قطعی گذشته استفاده شده است و بازنویسی آن مجاز نیست؛ نسخه جدید بسازید.',
        };
      }
    }

    if (!params.changeReason || params.changeReason.trim().length < 3) {
      return { ok: false, errorCode: 'REASON_REQUIRED', error: 'ثبت دلیل تغییر برای نسخه‌گذاری قانون الزامی است.' };
    }
    if (!params.effectiveFrom) {
      return { ok: false, errorCode: 'EFFECTIVE_DATE_REQUIRED', error: 'تاریخ شروع اعتبار قانون الزامی است.' };
    }
    if (params.effectiveTo && params.effectiveTo < params.effectiveFrom) {
      return { ok: false, errorCode: 'INVALID_DATE_RANGE', error: 'تاریخ پایان اعتبار نمی‌تواند قبل از تاریخ شروع باشد.' };
    }

    const prev = params.previousVersionId ? this.versions.get(params.previousVersionId) ?? null : null;
    const sameSeries = Array.from(this.versions.values()).filter(
      (v) => v.CompanyID === params.companyId && v.RuleCode === params.ruleCode
    );
    const maxVersion = sameSeries.reduce((m, v) => Math.max(m, v.VersionNumber), 0);
    const nextVersionNumber = maxVersion + 1;

    // Run 5-check pre-activation validator from configManagementService
    const candidateRuleDto: OperationRuleDto = {
      id: `rule-ver-${crypto.randomUUID().slice(0, 8)}`,
      operationCode: params.ruleCode,
      title: params.ruleName,
      module: params.module,
      inventoryMethod: params.inventoryMethod,
      status: 'active',
      approvalLevel: 'manager',
      versionNumber: nextVersionNumber,
      previousVersion: prev?.VersionNumber ?? null,
      changeReason: params.changeReason.trim(),
      effectiveDate: params.effectiveFrom,
      createdBy: params.createdBy,
      lines: params.lines,
    };

    const validation = validateOperationRuleBeforeActivation({
      rule: candidateRuleDto,
      existingRules: [],
      accounts: params.accounts,
    });
    if (!validation.ok) {
      const firstFail = validation.checks.find((c) => !c.passed);
      return {
        ok: false,
        errorCode: 'VALIDATION_FAILED',
        error: `اعتبارسنجی قانون پیش از فعال‌سازی ناموفق بود: ${firstFail?.detail ?? 'خطا در ساختار قانون'}`,
      };
    }

    // Check overlapping effective dates with active rules
    const effectiveTo = params.effectiveTo ?? null;
    const overlaps = detectEffectiveDateOverlap(
      {
        RuleCode: params.ruleCode,
        CompanyID: params.companyId,
        InventoryMethod: params.inventoryMethod,
        EffectiveFrom: params.effectiveFrom,
        EffectiveTo: effectiveTo,
      },
      Array.from(this.versions.values())
    );

    const draftRecord: VersionedRuleRecord = {
      RuleID: candidateRuleDto.id,
      RuleCode: params.ruleCode,
      RuleName: params.ruleName,
      Module: params.module,
      VersionNumber: nextVersionNumber,
      CompanyID: params.companyId,
      InventoryMethod: params.inventoryMethod,
      EffectiveFrom: params.effectiveFrom,
      EffectiveTo: effectiveTo,
      CreatedBy: params.createdBy,
      CreatedAt: new Date().toISOString(),
      ApprovedBy: null,
      ApprovedAt: null,
      ChangeReason: params.changeReason.trim(),
      PreviousVersionID: prev?.RuleID ?? null,
      RuleStatus: 'pending_approval',
      IsUsedByPostedVoucher: false,
      Lines: params.lines.map((l) => ({ ...l })),
    };

    const diff = diffRuleVersions(prev, draftRecord);

    // If activating immediately, reject unauthorized overlaps and require financial manager for sensitive changes
    if (params.activateImmediately) {
      if (diff.hasSensitiveChanges && !params.approverIsFinancialManager) {
        return {
          ok: false,
          errorCode: 'MANAGER_APPROVAL_REQUIRED',
          error: 'تغییرات حساس (حساب بدهکار/بستانکار، فرمول یا روش موجودی) نیازمند تأیید مدیر مالی است.',
        };
      }
      if (overlaps.length > 0) {
        return {
          ok: false,
          errorCode: 'DATE_OVERLAP',
          error: `بازه تاریخ اعتبار با نسخه فعال شماره ${overlaps[0].VersionNumber} (${overlaps[0].EffectiveFrom} تا ${overlaps[0].EffectiveTo ?? 'نامحدود'}) هم‌پوشانی دارد.`,
        };
      }
      draftRecord.RuleStatus = 'active';
      draftRecord.ApprovedBy = params.approvedBy || params.createdBy;
      draftRecord.ApprovedAt = new Date().toISOString();
    } else if (diff.hasSensitiveChanges) {
      draftRecord.RuleStatus = 'pending_approval';
    } else {
      draftRecord.RuleStatus = 'draft';
    }

    this.versions.set(draftRecord.RuleID, draftRecord);
    return { ok: true, record: draftRecord, diff };
  }

  approveVersion(params: {
    ruleId: string;
    approvedBy: string;
    isFinancialManager: boolean;
  }): { ok: boolean; record?: VersionedRuleRecord; errorCode?: string; error?: string } {
    if (!params.isFinancialManager) {
      return {
        ok: false,
        errorCode: 'FORBIDDEN_APPROVAL',
        error: 'فقط مدیر مالی یا مدیر سیستم مجاز به تأیید و فعال‌سازی نسخه قانون حسابداری است.',
      };
    }
    const target = this.versions.get(params.ruleId);
    if (!target) {
      return { ok: false, errorCode: 'NOT_FOUND', error: 'نسخه قانون یافت نشد.' };
    }
    if (target.RuleStatus === 'active') {
      return { ok: true, record: target };
    }
    const overlaps = detectEffectiveDateOverlap(target, Array.from(this.versions.values()));
    if (overlaps.length > 0) {
      return {
        ok: false,
        errorCode: 'DATE_OVERLAP',
        error: `فعال‌سازی ممکن نیست؛ هم‌پوشانی با نسخه فعال ${overlaps[0].VersionNumber} شناسایی شد.`,
      };
    }
    target.RuleStatus = 'active';
    target.ApprovedBy = params.approvedBy;
    target.ApprovedAt = new Date().toISOString();
    return { ok: true, record: target };
  }

  /**
   * Safe forward rollback: creates a NEW version restoring target version's logic for future dates.
   * Past posted vouchers and old versions remain 100% untouched.
   */
  rollbackToVersion(params: {
    targetVersionId: string;
    effectiveFrom: string;
    reason: string;
    actorName: string;
    isFinancialManager: boolean;
    accounts: ConfigAccountDto[];
  }): { ok: boolean; record?: VersionedRuleRecord; errorCode?: string; error?: string } {
    if (!params.isFinancialManager) {
      return {
        ok: false,
        errorCode: 'FORBIDDEN_ROLLBACK',
        error: 'بازگردانی نسخه قانون فقط با مجوز مدیر مالی یا مدیر سیستم امکان‌پذیر است.',
      };
    }
    const target = this.versions.get(params.targetVersionId);
    if (!target) {
      return { ok: false, errorCode: 'NOT_FOUND', error: 'نسخه مبنا برای بازگردانی یافت نشد.' };
    }
    // Close active open-ended version strictly the day before new effectiveFrom (never alter past dates!)
    const dayBefore = (() => {
      const d = new Date(`${params.effectiveFrom}T00:00:00Z`);
      if (Number.isNaN(d.getTime())) return null;
      d.setUTCDate(d.getUTCDate() - 1);
      return d.toISOString().slice(0, 10);
    })();
    for (const v of this.versions.values()) {
      if (
        v.CompanyID === target.CompanyID &&
        v.RuleCode === target.RuleCode &&
        v.RuleStatus === 'active' &&
        !v.EffectiveTo &&
        dayBefore &&
        v.EffectiveFrom <= dayBefore
      ) {
        v.EffectiveTo = dayBefore;
        v.RuleStatus = 'deprecated';
      }
    }
    const created = this.createNewVersion({
      previousVersionId: target.RuleID,
      ruleCode: target.RuleCode,
      ruleName: target.RuleName,
      module: target.Module,
      companyId: target.CompanyID,
      inventoryMethod: target.InventoryMethod,
      effectiveFrom: params.effectiveFrom,
      effectiveTo: null,
      lines: target.Lines,
      changeReason: `[بازگشت به نسخه ${target.VersionNumber}] ${params.reason}`,
      createdBy: params.actorName,
      accounts: params.accounts,
      activateImmediately: true,
      approverIsFinancialManager: true,
      approvedBy: params.actorName,
    });
    return created;
  }

  markUsedByVoucher(ruleId: string): void {
    const rec = this.versions.get(ruleId);
    if (rec) rec.IsUsedByPostedVoucher = true;
  }

  buildChangeHistoryReport(companyId?: string): RuleChangeHistoryRow[] {
    const list = this.list(companyId);
    return list.map((v) => {
      const prev = v.PreviousVersionID ? this.versions.get(v.PreviousVersionID) ?? null : null;
      const diff = diffRuleVersions(prev, v);
      return {
        operationName: v.RuleName,
        ruleCode: v.RuleCode,
        previousVersion: prev ? `v${prev.VersionNumber}` : '—',
        newVersion: `v${v.VersionNumber}`,
        changesMade: diff.summaryText,
        changedBy: v.CreatedBy,
        changeDate: v.CreatedAt.slice(0, 10),
        reason: v.ChangeReason,
        approvalStatus: v.RuleStatus,
        approvalStatusLabel: RULE_VERSION_STATUS_LABELS[v.RuleStatus],
        approvedBy: v.ApprovedBy,
      };
    });
  }
}

// ==================== Section 3 & 4: Reconciliation Engine & Manager ====================

export interface ReconciliationResultRecord {
  ReconciliationID: string;
  CompanyID: string;
  BranchID: string;
  ReconciliationType: ReconciliationType;
  AccountID: string;
  SourceModule: SourceModule | 'treasury' | 'subledger';
  SourceBalance: string;
  AccountingBalance: string;
  DifferenceAmount: string;
  ReconciliationDate: string;
  Status: ReconciliationStatus;
  StatusLabel: string;
  Description: string;
  ResolutionType: string | null;
  ResolvedBy: string | null;
  ResolvedAt: string | null;
  accountantNote?: string;
  diffClassification: ReconciliationDiffClassification;
  isDuplicate: boolean;
  correctionVoucherId?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  sourceRefs: string[];
  breakdown?: {
    externalStatementBalance?: string;
    externalStatementDiff?: string;
    internalPostingDiff?: string;
    expectedEndingInventory?: string;
    inventoryMethod?: InventoryAccountingMethod;
  };
}

export interface AdvancedReconciliationInput {
  companyId: string;
  branchId: string;
  reconciliationDate: string;
  inventoryMethod: InventoryAccountingMethod;
  contacts?: {
    accountId?: string;
    customerSubledgerBalance: string | number;
    supplierSubledgerBalance: string | number;
    customerControlGlBalance: string | number;
    supplierControlGlBalance: string | number;
    openInvoiceRefs?: string[];
  };
  inventory?: {
    accountId?: string;
    warehouseValuation: string | number;
    inventoryGlBalance: string | number;
    periodEndExpectedEndingInventory?: string | number;
    movementRefs?: string[];
  };
  cash?: {
    accountId?: string;
    registerBalance: string | number;
    cashGlBalance: string | number;
    txRefs?: string[];
  };
  bank?: {
    accountId?: string;
    internalOperationalBankBalance: string | number;
    bankGlBalance: string | number;
    externalBankStatementBalance?: string | number;
    bankRefs?: string[];
  };
  notesReceivable?: {
    accountId?: string;
    activeChecksTotal: string | number;
    notesReceivableGlBalance: string | number;
    checkRefs?: string[];
  };
  notesPayable?: {
    accountId?: string;
    activeIssuedChecksTotal: string | number;
    notesPayableGlBalance: string | number;
    checkRefs?: string[];
  };
}

export function runAdvancedReconciliation(input: AdvancedReconciliationInput): ReconciliationResultRecord[] {
  const results: ReconciliationResultRecord[] = [];
  const makeId = (type: ReconciliationType, acc: string) =>
    `REC-${type.toUpperCase()}-${acc}-${input.reconciliationDate.replaceAll('-', '')}`;

  // 1. Contacts (Customer & Supplier subledger vs control GL)
  if (input.contacts) {
    const custSub = Decimal.from(input.contacts.customerSubledgerBalance).round(0, 'HALF_UP');
    const custGl = Decimal.from(input.contacts.customerControlGlBalance).round(0, 'HALF_UP');
    const custDiff = custSub.sub(custGl);
    const suppSub = Decimal.from(input.contacts.supplierSubledgerBalance).round(0, 'HALF_UP');
    const suppGl = Decimal.from(input.contacts.supplierControlGlBalance).round(0, 'HALF_UP');
    const suppDiff = suppSub.sub(suppGl);
    const totalSub = custSub.sub(suppSub);
    const totalGl = custGl.sub(suppGl);
    const totalDiff = totalSub.sub(totalGl);
    const hasMismatch = !custDiff.isZero() || !suppDiff.isZero();

    results.push({
      ReconciliationID: makeId('contacts', input.contacts.accountId || '112101-211101'),
      CompanyID: input.companyId,
      BranchID: input.branchId,
      ReconciliationType: 'contacts',
      AccountID: input.contacts.accountId || '112101-211101',
      SourceModule: 'contacts',
      SourceBalance: totalSub.toSQLDecimal19_0(),
      AccountingBalance: totalGl.toSQLDecimal19_0(),
      DifferenceAmount: totalDiff.toSQLDecimal19_0(),
      ReconciliationDate: input.reconciliationDate,
      Status: hasMismatch ? 'mismatched' : 'matched',
      StatusLabel: RECONCILIATION_STATUS_LABELS[hasMismatch ? 'mismatched' : 'matched'],
      Description: hasMismatch
        ? `اختلاف مشتریان: ${custDiff.toSQLDecimal19_0()} ریال · اختلاف تأمین‌کنندگان: ${suppDiff.toSQLDecimal19_0()} ریال`
        : 'مانده تفصیلی اشخاص با حساب‌های کنترلی کل/معین کاملاً منطبق است.',
      ResolutionType: null,
      ResolvedBy: null,
      ResolvedAt: null,
      diffClassification: hasMismatch ? 'operational_vs_gl_diff' : 'none',
      isDuplicate: false,
      sourceRefs: input.contacts.openInvoiceRefs ?? [],
    });
  }

  // 2. Inventory (perpetual checks direct match; periodic does NOT flag structural diff as error!)
  if (input.inventory) {
    const whVal = Decimal.from(input.inventory.warehouseValuation).round(0, 'HALF_UP');
    const invGl = Decimal.from(input.inventory.inventoryGlBalance).round(0, 'HALF_UP');
    const diff = whVal.sub(invGl);

    if (input.inventoryMethod === 'periodic') {
      const expectedEnd = input.inventory.periodEndExpectedEndingInventory !== undefined
        ? Decimal.from(input.inventory.periodEndExpectedEndingInventory).round(0, 'HALF_UP')
        : whVal;
      const periodEndVariance = expectedEnd.sub(whVal);
      const hasRealPeriodVariance = !periodEndVariance.isZero();
      const status: ReconciliationStatus = hasRealPeriodVariance ? 'investigating' : 'matched';
      results.push({
        ReconciliationID: makeId('inventory', input.inventory.accountId || '113001'),
        CompanyID: input.companyId,
        BranchID: input.branchId,
        ReconciliationType: 'inventory',
        AccountID: input.inventory.accountId || '113001',
        SourceModule: 'inventory',
        SourceBalance: whVal.toSQLDecimal19_0(),
        AccountingBalance: invGl.toSQLDecimal19_0(),
        DifferenceAmount: diff.toSQLDecimal19_0(),
        ReconciliationDate: input.reconciliationDate,
        Status: status,
        StatusLabel: RECONCILIATION_STATUS_LABELS[status],
        Description: hasRealPeriodVariance
          ? `روش ادواری: اختلاف با موجودی پایان دوره مورد انتظار (${periodEndVariance.toSQLDecimal19_0()} ریال) نیازمند بررسی انبارگردانی است.`
          : 'روش ادواری: تفاوت ساختاری میان گردش انبار و دفتر کل موجودی تا بستن پایان دوره عادی است و به‌عنوان خطا ثبت نمی‌شود.',
        ResolutionType: null,
        ResolvedBy: null,
        ResolvedAt: null,
        diffClassification: hasRealPeriodVariance ? 'operational_vs_gl_diff' : 'period_end_expected',
        isDuplicate: false,
        sourceRefs: input.inventory.movementRefs ?? [],
        breakdown: {
          inventoryMethod: 'periodic',
          expectedEndingInventory: expectedEnd.toSQLDecimal19_0(),
        },
      });
    } else {
      const isDiff = !diff.isZero();
      results.push({
        ReconciliationID: makeId('inventory', input.inventory.accountId || '113001'),
        CompanyID: input.companyId,
        BranchID: input.branchId,
        ReconciliationType: 'inventory',
        AccountID: input.inventory.accountId || '113001',
        SourceModule: 'inventory',
        SourceBalance: whVal.toSQLDecimal19_0(),
        AccountingBalance: invGl.toSQLDecimal19_0(),
        DifferenceAmount: diff.toSQLDecimal19_0(),
        ReconciliationDate: input.reconciliationDate,
        Status: isDiff ? 'mismatched' : 'matched',
        StatusLabel: RECONCILIATION_STATUS_LABELS[isDiff ? 'mismatched' : 'matched'],
        Description: isDiff
          ? `روش دائمی: مغایرت ${diff.toSQLDecimal19_0()} ریال میان ارزش موجودی انبار و مانده حساب کل 113001.`
          : 'روش دائمی: ارزش موجودی انبار با مانده حساب کل موجودی کالا کاملاً منطبق است.',
        ResolutionType: null,
        ResolvedBy: null,
        ResolvedAt: null,
        diffClassification: isDiff ? 'operational_vs_gl_diff' : 'none',
        isDuplicate: false,
        sourceRefs: input.inventory.movementRefs ?? [],
        breakdown: {
          inventoryMethod: 'perpetual',
        },
      });
    }
  }

  // 3. Cash
  if (input.cash) {
    const regBal = Decimal.from(input.cash.registerBalance).round(0, 'HALF_UP');
    const glBal = Decimal.from(input.cash.cashGlBalance).round(0, 'HALF_UP');
    const diff = regBal.sub(glBal);
    const isDiff = !diff.isZero();
    results.push({
      ReconciliationID: makeId('cash', input.cash.accountId || '111101'),
      CompanyID: input.companyId,
      BranchID: input.branchId,
      ReconciliationType: 'cash',
      AccountID: input.cash.accountId || '111101',
      SourceModule: 'treasury',
      SourceBalance: regBal.toSQLDecimal19_0(),
      AccountingBalance: glBal.toSQLDecimal19_0(),
      DifferenceAmount: diff.toSQLDecimal19_0(),
      ReconciliationDate: input.reconciliationDate,
      Status: isDiff ? 'mismatched' : 'matched',
      StatusLabel: RECONCILIATION_STATUS_LABELS[isDiff ? 'mismatched' : 'matched'],
      Description: isDiff
        ? `مغایرت ${diff.toSQLDecimal19_0()} ریال بین گردش صندوق عملیاتی و حساب کل صندوق.`
        : 'موجودی صندوق نقدی با حساب کل منطبق است.',
      ResolutionType: null,
      ResolvedBy: null,
      ResolvedAt: null,
      diffClassification: isDiff ? 'internal_posting_diff' : 'none',
      isDuplicate: false,
      sourceRefs: input.cash.txRefs ?? [],
    });
  }

  // 4. Bank (separates external bank statement diff from internal posting diff!)
  if (input.bank) {
    const opsBal = Decimal.from(input.bank.internalOperationalBankBalance).round(0, 'HALF_UP');
    const glBal = Decimal.from(input.bank.bankGlBalance).round(0, 'HALF_UP');
    const internalDiff = opsBal.sub(glBal);
    const hasExt = input.bank.externalBankStatementBalance !== undefined;
    const extBal = hasExt ? Decimal.from(input.bank.externalBankStatementBalance!).round(0, 'HALF_UP') : opsBal;
    const extDiff = extBal.sub(glBal);

    const hasInternal = !internalDiff.isZero();
    const hasExternal = hasExt && !extDiff.isZero();
    const classification: ReconciliationDiffClassification = hasInternal
      ? 'internal_posting_diff'
      : hasExternal
        ? 'external_statement_diff'
        : 'none';
    const isDiff = hasInternal || hasExternal;

    const descParts: string[] = [];
    if (hasInternal) {
      descParts.push(`مغایرت داخلی ثبت سند (عملیات در برابر دفتر کل): ${internalDiff.toSQLDecimal19_0()} ریال`);
    }
    if (hasExternal) {
      descParts.push(`مغایرت صورت‌حساب بانکی خارجی (بانک در برابر دفتر کل): ${extDiff.toSQLDecimal19_0()} ریال`);
    }

    results.push({
      ReconciliationID: makeId('bank', input.bank.accountId || '111102'),
      CompanyID: input.companyId,
      BranchID: input.branchId,
      ReconciliationType: 'bank',
      AccountID: input.bank.accountId || '111102',
      SourceModule: 'treasury',
      SourceBalance: opsBal.toSQLDecimal19_0(),
      AccountingBalance: glBal.toSQLDecimal19_0(),
      DifferenceAmount: (hasInternal ? internalDiff : extDiff).toSQLDecimal19_0(),
      ReconciliationDate: input.reconciliationDate,
      Status: isDiff ? 'mismatched' : 'matched',
      StatusLabel: RECONCILIATION_STATUS_LABELS[isDiff ? 'mismatched' : 'matched'],
      Description: isDiff ? descParts.join(' · ') : 'موجودی بانک، صورت‌حساب خارجی و حساب کل کاملاً منطبق است.',
      ResolutionType: null,
      ResolvedBy: null,
      ResolvedAt: null,
      diffClassification: classification,
      isDuplicate: false,
      sourceRefs: input.bank.bankRefs ?? [],
      breakdown: {
        internalPostingDiff: internalDiff.toSQLDecimal19_0(),
        externalStatementBalance: hasExt ? extBal.toSQLDecimal19_0() : undefined,
        externalStatementDiff: hasExt ? extDiff.toSQLDecimal19_0() : undefined,
      },
    });
  }

  // 5. Notes Receivable
  if (input.notesReceivable) {
    const src = Decimal.from(input.notesReceivable.activeChecksTotal).round(0, 'HALF_UP');
    const gl = Decimal.from(input.notesReceivable.notesReceivableGlBalance).round(0, 'HALF_UP');
    const diff = src.sub(gl);
    const isDiff = !diff.isZero();
    results.push({
      ReconciliationID: makeId('notes_receivable', input.notesReceivable.accountId || '112102'),
      CompanyID: input.companyId,
      BranchID: input.branchId,
      ReconciliationType: 'notes_receivable',
      AccountID: input.notesReceivable.accountId || '112102',
      SourceModule: 'treasury',
      SourceBalance: src.toSQLDecimal19_0(),
      AccountingBalance: gl.toSQLDecimal19_0(),
      DifferenceAmount: diff.toSQLDecimal19_0(),
      ReconciliationDate: input.reconciliationDate,
      Status: isDiff ? 'mismatched' : 'matched',
      StatusLabel: RECONCILIATION_STATUS_LABELS[isDiff ? 'mismatched' : 'matched'],
      Description: isDiff
        ? `مغایرت ${diff.toSQLDecimal19_0()} ریال بین چک‌های دریافتی فعال/درجریان وصول و حساب کل اسناد دریافتنی.`
        : 'اسناد دریافتنی با وضعیت واقعی چک‌ها منطبق است.',
      ResolutionType: null,
      ResolvedBy: null,
      ResolvedAt: null,
      diffClassification: isDiff ? 'operational_vs_gl_diff' : 'none',
      isDuplicate: false,
      sourceRefs: input.notesReceivable.checkRefs ?? [],
    });
  }

  // 6. Notes Payable
  if (input.notesPayable) {
    const src = Decimal.from(input.notesPayable.activeIssuedChecksTotal).round(0, 'HALF_UP');
    const gl = Decimal.from(input.notesPayable.notesPayableGlBalance).round(0, 'HALF_UP');
    const diff = src.sub(gl);
    const isDiff = !diff.isZero();
    results.push({
      ReconciliationID: makeId('notes_payable', input.notesPayable.accountId || '211202'),
      CompanyID: input.companyId,
      BranchID: input.branchId,
      ReconciliationType: 'notes_payable',
      AccountID: input.notesPayable.accountId || '211202',
      SourceModule: 'treasury',
      SourceBalance: src.toSQLDecimal19_0(),
      AccountingBalance: gl.toSQLDecimal19_0(),
      DifferenceAmount: diff.toSQLDecimal19_0(),
      ReconciliationDate: input.reconciliationDate,
      Status: isDiff ? 'mismatched' : 'matched',
      StatusLabel: RECONCILIATION_STATUS_LABELS[isDiff ? 'mismatched' : 'matched'],
      Description: isDiff
        ? `مغایرت ${diff.toSQLDecimal19_0()} ریال بین چک‌های پرداختی پاس‌نشده و حساب کل اسناد پرداختنی.`
        : 'اسناد پرداختنی با وضعیت واقعی چک‌های صادره منطبق است.',
      ResolutionType: null,
      ResolvedBy: null,
      ResolvedAt: null,
      diffClassification: isDiff ? 'operational_vs_gl_diff' : 'none',
      isDuplicate: false,
      sourceRefs: input.notesPayable.checkRefs ?? [],
    });
  }

  return results;
}

export class ReconciliationManager {
  private items = new Map<string, ReconciliationResultRecord>();

  recordBatch(batch: ReconciliationResultRecord[]): {
    saved: ReconciliationResultRecord[];
    duplicates: ReconciliationResultRecord[];
  } {
    const saved: ReconciliationResultRecord[] = [];
    const duplicates: ReconciliationResultRecord[] = [];
    for (const r of batch) {
      const existing = this.items.get(r.ReconciliationID);
      if (existing) {
        const dup = { ...r, isDuplicate: true };
        duplicates.push(dup);
        continue;
      }
      this.items.set(r.ReconciliationID, { ...r });
      saved.push(r);
    }
    return { saved, duplicates };
  }

  list(filters?: {
    companyId?: string;
    branchId?: string;
    dateFrom?: string;
    dateTo?: string;
    accountSearch?: string;
    status?: ReconciliationStatus;
  }): ReconciliationResultRecord[] {
    const q = filters?.accountSearch?.trim().toLowerCase() ?? '';
    return Array.from(this.items.values())
      .filter((r) => {
        if (filters?.companyId && r.CompanyID !== filters.companyId) return false;
        if (filters?.branchId && r.BranchID !== filters.branchId) return false;
        if (filters?.dateFrom && r.ReconciliationDate < filters.dateFrom) return false;
        if (filters?.dateTo && r.ReconciliationDate > filters.dateTo) return false;
        if (filters?.status && r.Status !== filters.status) return false;
        if (q && !r.AccountID.toLowerCase().includes(q) && !r.Description.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.ReconciliationDate.localeCompare(a.ReconciliationDate));
  }

  resolve(params: {
    reconciliationId: string;
    resolutionType: 'adjusting_entry' | 'source_corrected' | 'timing_difference_accepted' | 'note_only';
    note: string;
    actorName: string;
    explicitlyApproved: boolean;
    hasApprovalPermission: boolean;
    correctionVoucherId?: string;
  }): { ok: boolean; record?: ReconciliationResultRecord; errorCode?: string; error?: string } {
    const rec = this.items.get(params.reconciliationId);
    if (!rec) {
      return { ok: false, errorCode: 'NOT_FOUND', error: 'رکورد مغایرت‌گیری یافت نشد.' };
    }
    // Hard safeguard: prevent re-executing an already resolved correction!
    if (rec.Status === 'resolved' && params.resolutionType === 'adjusting_entry') {
      return {
        ok: false,
        errorCode: 'ALREADY_RESOLVED',
        error: 'این مغایرت قبلاً اصلاح و بسته شده است؛ اجرای مجدد سند اصلاحی مجاز نیست.',
      };
    }
    if (params.resolutionType === 'note_only') {
      rec.accountantNote = params.note;
      if (rec.Status === 'mismatched') {
        rec.Status = 'investigating';
        rec.StatusLabel = RECONCILIATION_STATUS_LABELS.investigating;
      }
      return { ok: true, record: rec };
    }
    // Hard safeguard: NEVER auto-post adjusting entry without explicit approval & permission
    if (params.resolutionType === 'adjusting_entry') {
      if (!params.explicitlyApproved || !params.hasApprovalPermission) {
        rec.Status = 'pending_approval';
        rec.StatusLabel = RECONCILIATION_STATUS_LABELS.pending_approval;
        rec.accountantNote = params.note;
        return {
          ok: false,
          errorCode: 'APPROVAL_REQUIRED',
          error: 'صدور سند اصلاحی بدون تأیید صریح و مجوز مدیر مالی مجاز نیست؛ وضعیت به «نیازمند تأیید» تغییر یافت.',
        };
      }
      rec.approvedBy = params.actorName;
      rec.approvedAt = new Date().toISOString();
      rec.correctionVoucherId = params.correctionVoucherId || `ADJ-${crypto.randomUUID().slice(0, 8)}`;
    }
    rec.Status = 'resolved';
    rec.StatusLabel = RECONCILIATION_STATUS_LABELS.resolved;
    rec.ResolutionType = params.resolutionType;
    rec.ResolvedBy = params.actorName;
    rec.ResolvedAt = new Date().toISOString();
    rec.accountantNote = params.note;
    return { ok: true, record: rec };
  }
}

// ==================== Section 5: Management Control Dashboard ====================

export interface ControlDashboardSummary {
  companyId: string;
  branchId: string;
  fiscalPeriodId: string;
  simulatedOperationsCount: number;
  activeRulesCount: number;
  newRuleVersionsCount: number;
  failedVouchersCount: number;
  openReconciliationsCount: number;
  totalDiscrepancyValue: string;
  unmappedOperationsCount: number;
  inventoryReconciliationStatus: ReconciliationStatus | 'not_run';
  contactsReconciliationStatus: ReconciliationStatus | 'not_run';
  cashBankReconciliationStatus: ReconciliationStatus | 'not_run';
}

export function buildControlDashboardSummary(params: {
  companyId?: string;
  branchId?: string;
  fiscalPeriodId?: string;
  simulatedOperationsCount: number;
  activeRulesCount: number;
  newRuleVersionsCount: number;
  failedVouchersCount: number;
  unmappedOperationsCount: number;
  reconciliations: ReconciliationResultRecord[];
}): ControlDashboardSummary {
  const openItems = params.reconciliations.filter(
    (r) => r.Status === 'mismatched' || r.Status === 'investigating' || r.Status === 'pending_approval' || r.Status === 'unresolved'
  );
  const totalDiff = openItems.reduce(
    (sum, r) => sum.add(Decimal.from(r.DifferenceAmount).abs()),
    Decimal.ZERO
  );
  const pickStatus = (types: ReconciliationType[]): ReconciliationStatus | 'not_run' => {
    const matched = params.reconciliations.filter((r) => types.includes(r.ReconciliationType));
    if (matched.length === 0) return 'not_run';
    if (matched.some((r) => r.Status === 'mismatched' || r.Status === 'unresolved')) return 'mismatched';
    if (matched.some((r) => r.Status === 'pending_approval')) return 'pending_approval';
    if (matched.some((r) => r.Status === 'investigating')) return 'investigating';
    if (matched.every((r) => r.Status === 'resolved')) return 'resolved';
    return 'matched';
  };

  return {
    companyId: params.companyId || 'all',
    branchId: params.branchId || 'all',
    fiscalPeriodId: params.fiscalPeriodId || 'all',
    simulatedOperationsCount: params.simulatedOperationsCount,
    activeRulesCount: params.activeRulesCount,
    newRuleVersionsCount: params.newRuleVersionsCount,
    failedVouchersCount: params.failedVouchersCount,
    openReconciliationsCount: openItems.length,
    totalDiscrepancyValue: totalDiff.toSQLDecimal19_0(),
    unmappedOperationsCount: params.unmappedOperationsCount,
    inventoryReconciliationStatus: pickStatus(['inventory']),
    contactsReconciliationStatus: pickStatus(['contacts']),
    cashBankReconciliationStatus: pickStatus(['cash', 'bank']),
  };
}

// ==================== MSSQL Persistence Repository (Parameterized) ====================

export class MssqlAdvancedControlStore {
  constructor(
    private readonly getPool: () => sql.ConnectionPool | null,
    private readonly sqlLib: typeof sql
  ) {}

  private requirePool(): sql.ConnectionPool {
    const pool = this.getPool();
    if (!pool) throw new Error('اتصال SQL Server برقرار نیست.');
    return pool;
  }

  async saveScenario(scenario: SavedSimulationScenario): Promise<SavedSimulationScenario> {
    const pool = this.requirePool();
    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), scenario.id);
    req.input('company_id', this.sqlLib.NVarChar(64), scenario.companyId);
    req.input('branch_id', this.sqlLib.NVarChar(64), scenario.branchId);
    req.input('fiscal_period_id', this.sqlLib.NVarChar(64), scenario.fiscalPeriodId);
    req.input('title', this.sqlLib.NVarChar(200), scenario.title.slice(0, 200));
    req.input('source_module', this.sqlLib.NVarChar(32), scenario.sourceModule);
    req.input('operation_code', this.sqlLib.NVarChar(64), scenario.operationCode);
    req.input('inventory_method', this.sqlLib.NVarChar(16), scenario.inventoryMethod);
    req.input('costing_method', this.sqlLib.NVarChar(24), scenario.costingMethod);
    req.input('input_json', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify(scenario.input));
    req.input('result_json', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify(scenario.result));
    req.input('rule_version', this.sqlLib.NVarChar(64), scenario.ruleVersion);
    req.input('created_by', this.sqlLib.NVarChar(120), scenario.createdBy.slice(0, 120));
    await req.query(`
      INSERT INTO dbo.AccountingSimulationScenarios
        (id, company_id, branch_id, fiscal_period_id, title, source_module, operation_code, inventory_method, costing_method, input_json, result_json, rule_version, created_by)
      VALUES
        (@id, @company_id, @branch_id, @fiscal_period_id, @title, @source_module, @operation_code, @inventory_method, @costing_method, @input_json, @result_json, @rule_version, @created_by);
    `);
    return scenario;
  }

  async listScenarios(limit = 50): Promise<SavedSimulationScenario[]> {
    const pool = this.requirePool();
    const req = pool.request();
    req.input('limit', this.sqlLib.Int, Math.min(200, Math.max(1, Math.trunc(limit))));
    const res = await req.query(`
      SELECT TOP (@limit) * FROM dbo.AccountingSimulationScenarios ORDER BY created_at DESC;
    `);
    return (res.recordset as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      companyId: String(row.company_id),
      branchId: String(row.branch_id),
      fiscalPeriodId: row.fiscal_period_id ? String(row.fiscal_period_id) : null,
      title: String(row.title),
      sourceModule: String(row.source_module) as SourceModule,
      operationCode: String(row.operation_code),
      inventoryMethod: String(row.inventory_method) as InventoryAccountingMethod,
      costingMethod: String(row.costing_method) as ConfigCostingMethod,
      input: JSON.parse(String(row.input_json || '{}')) as SimulationRequestInput,
      result: JSON.parse(String(row.result_json || '{}')) as SimulationResult,
      ruleVersion: String(row.rule_version),
      createdBy: String(row.created_by),
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    }));
  }

  async saveReconciliationResults(
    records: ReconciliationResultRecord[]
  ): Promise<{ inserted: number; duplicates: number }> {
    const pool = this.requirePool();
    let inserted = 0;
    let duplicates = 0;
    for (const r of records) {
      const checkReq = pool.request();
      checkReq.input('id', this.sqlLib.NVarChar(64), r.ReconciliationID);
      const exists = await checkReq.query(
        `SELECT ReconciliationID FROM dbo.ReconciliationResults WHERE ReconciliationID = @id;`
      );
      if (exists.recordset.length > 0) {
        duplicates += 1;
        continue;
      }
      const req = pool.request();
      req.input('ReconciliationID', this.sqlLib.NVarChar(64), r.ReconciliationID);
      req.input('CompanyID', this.sqlLib.NVarChar(64), r.CompanyID);
      req.input('BranchID', this.sqlLib.NVarChar(64), r.BranchID);
      req.input('ReconciliationType', this.sqlLib.NVarChar(32), r.ReconciliationType);
      req.input('AccountID', this.sqlLib.NVarChar(64), r.AccountID);
      req.input('SourceModule', this.sqlLib.NVarChar(32), r.SourceModule);
      req.input('SourceBalance', this.sqlLib.Decimal(19, 0), Number(r.SourceBalance));
      req.input('AccountingBalance', this.sqlLib.Decimal(19, 0), Number(r.AccountingBalance));
      req.input('DifferenceAmount', this.sqlLib.Decimal(19, 0), Number(r.DifferenceAmount));
      req.input('ReconciliationDate', this.sqlLib.Date, r.ReconciliationDate);
      req.input('Status', this.sqlLib.NVarChar(24), r.Status);
      req.input('Description', this.sqlLib.NVarChar(1000), r.Description.slice(0, 1000));
      req.input('diff_classification', this.sqlLib.NVarChar(40), r.diffClassification);
      req.input('source_refs_json', this.sqlLib.NVarChar(this.sqlLib.MAX), JSON.stringify(r.sourceRefs));
      await req.query(`
        INSERT INTO dbo.ReconciliationResults
          (ReconciliationID, CompanyID, BranchID, ReconciliationType, AccountID, SourceModule, SourceBalance, AccountingBalance, DifferenceAmount, ReconciliationDate, Status, Description, diff_classification, source_refs_json)
        VALUES
          (@ReconciliationID, @CompanyID, @BranchID, @ReconciliationType, @AccountID, @SourceModule, @SourceBalance, @AccountingBalance, @DifferenceAmount, @ReconciliationDate, @Status, @Description, @diff_classification, @source_refs_json);
      `);
      inserted += 1;
    }
    return { inserted, duplicates };
  }

  async listReconciliationResults(filters?: {
    companyId?: string;
    branchId?: string;
    accountSearch?: string;
    status?: ReconciliationStatus;
  }): Promise<ReconciliationResultRecord[]> {
    const pool = this.requirePool();
    const req = pool.request();
    const where: string[] = ['1=1'];
    if (filters?.companyId) {
      req.input('companyId', this.sqlLib.NVarChar(64), filters.companyId);
      where.push('CompanyID = @companyId');
    }
    if (filters?.branchId) {
      req.input('branchId', this.sqlLib.NVarChar(64), filters.branchId);
      where.push('BranchID = @branchId');
    }
    if (filters?.status) {
      req.input('status', this.sqlLib.NVarChar(24), filters.status);
      where.push('Status = @status');
    }
    if (filters?.accountSearch) {
      req.input('search', this.sqlLib.NVarChar(120), `%${filters.accountSearch.trim()}%`);
      where.push('(AccountID LIKE @search OR Description LIKE @search)');
    }
    const res = await req.query(`
      SELECT TOP (200) * FROM dbo.ReconciliationResults
      WHERE ${where.join(' AND ')}
      ORDER BY ReconciliationDate DESC, updated_at DESC;
    `);
    return (res.recordset as Array<Record<string, unknown>>).map((row) => ({
      ReconciliationID: String(row.ReconciliationID),
      CompanyID: String(row.CompanyID),
      BranchID: String(row.BranchID),
      ReconciliationType: String(row.ReconciliationType) as ReconciliationType,
      AccountID: String(row.AccountID),
      SourceModule: String(row.SourceModule) as SourceModule | 'treasury' | 'subledger',
      SourceBalance: String(row.SourceBalance ?? '0'),
      AccountingBalance: String(row.AccountingBalance ?? '0'),
      DifferenceAmount: String(row.DifferenceAmount ?? '0'),
      ReconciliationDate: row.ReconciliationDate instanceof Date
        ? row.ReconciliationDate.toISOString().slice(0, 10)
        : String(row.ReconciliationDate),
      Status: String(row.Status) as ReconciliationStatus,
      StatusLabel: RECONCILIATION_STATUS_LABELS[String(row.Status) as ReconciliationStatus] ?? String(row.Status),
      Description: String(row.Description ?? ''),
      ResolutionType: row.ResolutionType ? String(row.ResolutionType) : null,
      ResolvedBy: row.ResolvedBy ? String(row.ResolvedBy) : null,
      ResolvedAt: row.ResolvedAt ? String(row.ResolvedAt) : null,
      accountantNote: row.accountant_note ? String(row.accountant_note) : undefined,
      diffClassification: (String(row.diff_classification ?? 'none') as ReconciliationDiffClassification),
      isDuplicate: Boolean(row.is_duplicate),
      correctionVoucherId: row.correction_voucher_id ? String(row.correction_voucher_id) : null,
      approvedBy: row.approved_by ? String(row.approved_by) : null,
      approvedAt: row.approved_at ? String(row.approved_at) : null,
      sourceRefs: JSON.parse(String(row.source_refs_json || '[]')) as string[],
    }));
  }

  async resolveReconciliation(params: {
    reconciliationId: string;
    resolutionType: 'adjusting_entry' | 'source_corrected' | 'timing_difference_accepted' | 'note_only';
    note: string;
    actorName: string;
    explicitlyApproved: boolean;
    hasApprovalPermission: boolean;
  }): Promise<{ ok: boolean; errorCode?: string; error?: string; status?: ReconciliationStatus }> {
    const pool = this.requirePool();
    const checkReq = pool.request();
    checkReq.input('id', this.sqlLib.NVarChar(64), params.reconciliationId);
    const cur = await checkReq.query(`SELECT Status FROM dbo.ReconciliationResults WHERE ReconciliationID = @id;`);
    if (cur.recordset.length === 0) {
      return { ok: false, errorCode: 'NOT_FOUND', error: 'رکورد مغایرت‌گیری یافت نشد.' };
    }
    const currentStatus = String(cur.recordset[0].Status) as ReconciliationStatus;
    if (currentStatus === 'resolved' && params.resolutionType === 'adjusting_entry') {
      return { ok: false, errorCode: 'ALREADY_RESOLVED', error: 'این مغایرت قبلاً اصلاح شده است؛ اجرای مجدد مجاز نیست.' };
    }

    const req = pool.request();
    req.input('id', this.sqlLib.NVarChar(64), params.reconciliationId);
    req.input('note', this.sqlLib.NVarChar(1000), params.note.slice(0, 1000));
    req.input('actor', this.sqlLib.NVarChar(120), params.actorName.slice(0, 120));

    if (params.resolutionType === 'note_only') {
      const nextStatus: ReconciliationStatus = currentStatus === 'mismatched' ? 'investigating' : currentStatus;
      req.input('status', this.sqlLib.NVarChar(24), nextStatus);
      await req.query(`
        UPDATE dbo.ReconciliationResults
        SET accountant_note = @note, Status = @status, updated_at = SYSUTCDATETIME()
        WHERE ReconciliationID = @id;
      `);
      return { ok: true, status: nextStatus };
    }

    if (params.resolutionType === 'adjusting_entry' && (!params.explicitlyApproved || !params.hasApprovalPermission)) {
      await req.query(`
        UPDATE dbo.ReconciliationResults
        SET accountant_note = @note, Status = N'pending_approval', updated_at = SYSUTCDATETIME()
        WHERE ReconciliationID = @id;
      `);
      return {
        ok: false,
        errorCode: 'APPROVAL_REQUIRED',
        error: 'صدور سند اصلاحی بدون تأیید صریح و مجوز مدیر مالی مجاز نیست.',
        status: 'pending_approval',
      };
    }

    req.input('resType', this.sqlLib.NVarChar(48), params.resolutionType);
    const correctionId = params.resolutionType === 'adjusting_entry' ? `ADJ-${crypto.randomUUID().slice(0, 8)}` : null;
    req.input('corrId', this.sqlLib.NVarChar(64), correctionId);
    await req.query(`
      UPDATE dbo.ReconciliationResults
      SET Status = N'resolved',
          ResolutionType = @resType,
          ResolvedBy = @actor,
          ResolvedAt = SYSUTCDATETIME(),
          approved_by = CASE WHEN @resType = N'adjusting_entry' THEN @actor ELSE approved_by END,
          approved_at = CASE WHEN @resType = N'adjusting_entry' THEN SYSUTCDATETIME() ELSE approved_at END,
          correction_voucher_id = COALESCE(@corrId, correction_voucher_id),
          accountant_note = @note,
          updated_at = SYSUTCDATETIME()
      WHERE ReconciliationID = @id;
    `);
    return { ok: true, status: 'resolved' };
  }
}
