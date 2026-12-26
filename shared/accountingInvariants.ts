import { Decimal, sumDecimals, type DecimalInput } from './decimal.ts';

/**
 * Pure domain invariants enforcing the 20 non-negotiable accounting & security rules.
 * Designed to run in Backend services and verified with automated tests before SQL commits.
 */

export type DocumentLifecycleStatus = 'draft' | 'posted' | 'reversed' | 'voided';
export type FiscalPeriodStatus = 'open' | 'soft_closed' | 'closed';

export interface JournalLineInvariantInput {
  accountCode: string;
  accountName: string;
  debit: DecimalInput;
  credit: DecimalInput;
  description?: string;
}

export interface BalancedJournalCheckResult {
  ok: boolean;
  totalDebit: string;
  totalCredit: string;
  difference: string;
  error?: string;
  errorCode?: 'EMPTY_JOURNAL' | 'NEGATIVE_LINE' | 'BOTH_SIDES_NONZERO' | 'UNBALANCED_JOURNAL' | 'MISSING_ACCOUNT';
}

/**
 * Rule 8: تمام اسناد مالی باید تراز باشند.
 * Validates strictly with exact Decimal arithmetic (zero float rounding error).
 */
export function assertJournalBalanced(lines: JournalLineInvariantInput[]): BalancedJournalCheckResult {
  if (!Array.isArray(lines) || lines.length < 2) {
    return {
      ok: false,
      totalDebit: '0',
      totalCredit: '0',
      difference: '0',
      errorCode: 'EMPTY_JOURNAL',
      error: 'سند حسابداری باید حداقل شامل دو آرتیکل (بدهکار و بستانکار) باشد.',
    };
  }

  const debits: Decimal[] = [];
  const credits: Decimal[] = [];

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.accountCode?.trim() || !l.accountName?.trim()) {
      return {
        ok: false,
        totalDebit: '0',
        totalCredit: '0',
        difference: '0',
        errorCode: 'MISSING_ACCOUNT',
        error: `آرتیکل شماره ${i + 1} فاقد کد یا نام حساب معین است.`,
      };
    }
    const d = Decimal.from(l.debit).round(0, 'HALF_UP');
    const c = Decimal.from(l.credit).round(0, 'HALF_UP');
    if (d.isNegative() || c.isNegative()) {
      return {
        ok: false,
        totalDebit: '0',
        totalCredit: '0',
        difference: '0',
        errorCode: 'NEGATIVE_LINE',
        error: `مبلغ بدهکار یا بستانکار در آرتیکل شماره ${i + 1} نمی‌تواند منفی باشد.`,
      };
    }
    if (d.isPositive() && c.isPositive()) {
      return {
        ok: false,
        totalDebit: '0',
        totalCredit: '0',
        difference: '0',
        errorCode: 'BOTH_SIDES_NONZERO',
        error: `آرتیکل شماره ${i + 1} نمی‌تواند همزمان بدهکار و بستانکار غیرصفر داشته باشد.`,
      };
    }
    debits.push(d);
    credits.push(c);
  }

  const totalDebit = sumDecimals(debits);
  const totalCredit = sumDecimals(credits);
  const diff = totalDebit.sub(totalCredit);

  if (!diff.isZero() || totalDebit.isZero()) {
    return {
      ok: false,
      totalDebit: totalDebit.toSQLDecimal19_0(),
      totalCredit: totalCredit.toSQLDecimal19_0(),
      difference: diff.toSQLDecimal19_0(),
      errorCode: 'UNBALANCED_JOURNAL',
      error: totalDebit.isZero()
        ? 'مبلغ کل سند حسابداری نمی‌تواند صفر باشد.'
        : `سند حسابداری تراز نیست. اختلاف بدهکار و بستانکار: ${diff.abs().toSQLDecimal19_0()}`,
    };
  }

  return {
    ok: true,
    totalDebit: totalDebit.toSQLDecimal19_0(),
    totalCredit: totalCredit.toSQLDecimal19_0(),
    difference: '0',
  };
}

/**
 * Rules 1, 2, 5, 6:
 * - No physical delete of posted/reversed/voided financial documents.
 * - No direct edit or renumbering of posted documents.
 * - Corrections happen only via a new reversing/adjusting document.
 */
export function validateDocumentMutation(params: {
  currentStatus: DocumentLifecycleStatus;
  operation: 'edit' | 'physical_delete' | 'change_number' | 'reverse' | 'void';
  hasPrivilege: boolean;
  reason?: string;
}): { ok: true } | { ok: false; code: string; error: string } {
  const { currentStatus, operation, hasPrivilege, reason } = params;

  if (!hasPrivilege) {
    return {
      ok: false,
      code: 'PERMISSION_DENIED',
      error: 'کاربر فاقد مجوز لازم برای انجام این عملیات حساس روی سند مالی است.',
    };
  }

  if (currentStatus !== 'draft') {
    if (operation === 'physical_delete') {
      return {
        ok: false,
        code: 'IMMUTABLE_NO_DELETE',
        error: 'حذف فیزیکی اسناد مالی قطعی، ابطال‌شده یا معکوس‌شده ممنوع است.',
      };
    }
    if (operation === 'change_number') {
      return {
        ok: false,
        code: 'IMMUTABLE_NUMBER',
        error: 'تغییر شماره اسناد قطعی ممنوع است؛ مرتب‌سازی نمایشی نباید شماره واقعی را تغییر دهد.',
      };
    }
    if (operation === 'edit') {
      return {
        ok: false,
        code: 'IMMUTABLE_NO_EDIT',
        error: 'ویرایش مستقیم سند قطعی ممنوع است. اصلاح باید از طریق سند اصلاحی یا معکوس انجام شود.',
      };
    }
  }

  if (operation === 'reverse' || operation === 'void') {
    if (currentStatus === 'reversed' || currentStatus === 'voided') {
      return {
        ok: false,
        code: 'ALREADY_REVERSED',
        error: 'این سند قبلاً ابطال یا معکوس شده است.',
      };
    }
    if (!reason || reason.trim().length < 5) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        error: 'ثبت علت مشخص (حداقل ۵ کاراکتر) برای ابطال یا صدور سند معکوس الزامی است.',
      };
    }
  }

  return { ok: true };
}

/**
 * Rule 6: Generates an exact balanced reversing entry swapping debit and credit.
 */
export function buildReversingJournalLines(
  originalLines: JournalLineInvariantInput[],
  reversalReference: string
): JournalLineInvariantInput[] {
  return originalLines.map((l) => ({
    accountCode: l.accountCode,
    accountName: l.accountName,
    debit: Decimal.from(l.credit).toSQLDecimal19_0(),
    credit: Decimal.from(l.debit).toSQLDecimal19_0(),
    description: `معکوس بابت ${reversalReference}${l.description ? ` — ${l.description}` : ''}`,
  }));
}

/**
 * Rule 10: دوره مالی بسته‌شده قابل تغییر نیست، مگر از مسیر مجاز و ثبت‌شده.
 */
export function validateFiscalPeriodPosting(params: {
  periodStatus: FiscalPeriodStatus;
  hasAuthorizedOverride: boolean;
  overrideAuditId?: string;
}): { ok: true } | { ok: false; code: string; error: string } {
  if (params.periodStatus === 'open') {
    return { ok: true };
  }
  if (params.periodStatus === 'soft_closed' && params.hasAuthorizedOverride && params.overrideAuditId?.trim()) {
    return { ok: true };
  }
  return {
    ok: false,
    code: 'FISCAL_PERIOD_CLOSED',
    error:
      params.periodStatus === 'closed'
        ? 'دوره مالی به‌صورت قطعی بسته شده و هیچ تغییری در آن مجاز نیست.'
        : 'دوره مالی موقتاً بسته است؛ ثبت یا اصلاح فقط با مجوز مدیر و شناسه ثبت ممیزی مجاز است.',
  };
}

/**
 * Rule 9: هیچ کاربری بدون مجوز به اطلاعات شرکت یا شعبه دیگر دسترسی ندارد.
 */
export interface TenantAuthorizationContext {
  userId: string;
  isSuperAdmin: boolean;
  allowedCompanyIds: string[];
  /** Key: companyId -> allowed branchIds (empty or containing '*' means all branches of that company) */
  allowedBranchesByCompany: Record<string, string[]>;
}

export function authorizeCompanyBranchScope(
  ctx: TenantAuthorizationContext,
  targetCompanyId: string,
  targetBranchId?: string
): { ok: true } | { ok: false; code: 'CROSS_COMPANY_DENIED' | 'CROSS_BRANCH_DENIED'; error: string } {
  if (ctx.isSuperAdmin) return { ok: true };

  if (!targetCompanyId || !ctx.allowedCompanyIds.includes(targetCompanyId)) {
    return {
      ok: false,
      code: 'CROSS_COMPANY_DENIED',
      error: 'عدم دسترسی: کاربر مجاز به دسترسی به اطلاعات این شرکت نیست.',
    };
  }

  if (targetBranchId) {
    const allowed = ctx.allowedBranchesByCompany[targetCompanyId];
    if (!allowed || (!allowed.includes('*') && !allowed.includes(targetBranchId))) {
      return {
        ok: false,
        code: 'CROSS_BRANCH_DENIED',
        error: 'عدم دسترسی: کاربر مجاز به دسترسی به اطلاعات این شعبه نیست.',
      };
    }
  }

  return { ok: true };
}

/**
 * Rules 17 & Tax Configurability:
 * Historical documents store an immutable snapshot of the effective tax/accounting settings
 * used at posting time so future rate/rule changes NEVER retroactively alter prior periods.
 */
export interface EffectiveTaxRuleConfig {
  id: string;
  effectiveFrom: string; // ISO YYYY-MM-DD
  effectiveTo?: string; // ISO YYYY-MM-DD
  vatPercent: string; // Exact decimal string (configurable, NOT hardcoded law)
  verifiedByAdmin: boolean;
  referenceNote?: string;
}

export function resolveEffectiveTaxRule(
  rules: EffectiveTaxRuleConfig[],
  documentDateIso: string
): EffectiveTaxRuleConfig | null {
  const candidates = rules
    .filter((r) => {
      if (r.effectiveFrom > documentDateIso) return false;
      if (r.effectiveTo && r.effectiveTo < documentDateIso) return false;
      return true;
    })
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return candidates[0] ?? null;
}

/**
 * Rule 18: Idempotency key validation (strict safe character set & bounded length).
 */
export function isValidIdempotencyKey(key: string): boolean {
  return typeof key === 'string' && /^[A-Za-z0-9_:\-]{12,120}$/.test(key.trim());
}
