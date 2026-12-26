import type sql from 'mssql';
import { Decimal, type RoundingMode } from '../shared/decimal.ts';
import {
  type EffectiveTaxRuleConfig,
  type FiscalPeriodStatus,
  resolveEffectiveTaxRule,
  validateFiscalPeriodPosting,
} from '../shared/accountingInvariants.ts';

/**
 * Immutable financial settings & tax snapshot locked into every committed
 * invoice or journal voucher (`settings_snapshot_json`).
 *
 * Guarantees Rule 17: Historical documents and prior fiscal periods are NEVER
 * retroactively affected when tax rates or accounting rules change later.
 */
export interface TaxRuleSnapshotEntry {
  id: string;
  ruleCode?: string;
  effectiveFrom: string;
  effectiveTo?: string;
  vatPercent: string;
  verifiedByAdmin: boolean;
  referenceNote?: string;
}

export interface DocumentSettingsSnapshot {
  schemaVersion: number;
  capturedAt: string;
  documentDateIso: string;
  currency: 'IRR';
  roundingMode: RoundingMode;
  allowNegativeStock: boolean;
  effectiveTaxRule: TaxRuleSnapshotEntry | null;
  appliedTaxPercent: string;
  taxSource: 'effective_rule' | 'explicit_input' | 'default_zero';
}

export interface TaxRuleWithCode extends EffectiveTaxRuleConfig {
  ruleCode?: string;
}

export interface ResolvedTaxSnapshot {
  taxPercent: Decimal;
  snapshot: DocumentSettingsSnapshot;
  snapshotJson: string;
}

/**
 * Normalizes any date value into an ISO YYYY-MM-DD string.
 */
export function toIsoDateOnly(input?: string | Date | null): string {
  if (!input) {
    return new Date().toISOString().slice(0, 10);
  }
  if (input instanceof Date) {
    return Number.isNaN(input.getTime())
      ? new Date().toISOString().slice(0, 10)
      : input.toISOString().slice(0, 10);
  }
  const s = String(input).trim();
  const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString().slice(0, 10)
    : parsed.toISOString().slice(0, 10);
}

/**
 * Pure resolver: chooses the effective tax rate for `documentDateIso` and
 * produces an immutable `settings_snapshot_json` payload.
 *
 * Precedence:
 * 1. If the caller explicitly provided a numeric/string `explicitTaxPercent`
 *    (e.g., invoice-level override or legacy offline invoice), keep that exact
 *    Decimal rate and still record the active `effectiveTaxRule` for auditability.
 * 2. Otherwise, apply the latest effective-dated rule from `taxRules`.
 * 3. Otherwise, default strictly to `0`.
 */
export function resolveAndSnapshotTaxContext(params: {
  documentDateIso: string;
  taxRules: TaxRuleWithCode[];
  explicitTaxPercent?: Decimal | string | number | null;
  allowNegativeStock?: boolean;
  roundingMode?: RoundingMode;
  capturedAt?: string;
}): ResolvedTaxSnapshot {
  const docDateIso = toIsoDateOnly(params.documentDateIso);
  const effective = resolveEffectiveTaxRule(params.taxRules, docDateIso) as TaxRuleWithCode | null;
  const roundingMode: RoundingMode = params.roundingMode ?? 'HALF_UP';

  let taxPercent = Decimal.ZERO;
  let taxSource: DocumentSettingsSnapshot['taxSource'] = 'default_zero';

  if (
    params.explicitTaxPercent !== undefined &&
    params.explicitTaxPercent !== null &&
    String(params.explicitTaxPercent).trim() !== ''
  ) {
    const parsed = Decimal.from(params.explicitTaxPercent);
    if (parsed.isNegative() || parsed.gt(100)) {
      throw new Error('نرخ مالیات باید عددی بین ۰ تا ۱۰۰ درصد باشد.');
    }
    taxPercent = parsed;
    taxSource = 'explicit_input';
  } else if (effective) {
    const parsed = Decimal.from(effective.vatPercent);
    if (parsed.isNegative() || parsed.gt(100)) {
      throw new Error('نرخ مالیات مؤثر در تنظیمات نامعتبر است.');
    }
    taxPercent = parsed;
    taxSource = 'effective_rule';
  }

  const snapshot: DocumentSettingsSnapshot = {
    schemaVersion: 6,
    capturedAt: params.capturedAt ?? new Date().toISOString(),
    documentDateIso: docDateIso,
    currency: 'IRR',
    roundingMode,
    allowNegativeStock: Boolean(params.allowNegativeStock),
    effectiveTaxRule: effective
      ? {
          id: effective.id,
          ruleCode: effective.ruleCode,
          effectiveFrom: effective.effectiveFrom,
          effectiveTo: effective.effectiveTo,
          vatPercent: Decimal.from(effective.vatPercent).toString(),
          verifiedByAdmin: effective.verifiedByAdmin,
          referenceNote: effective.referenceNote,
        }
      : null,
    appliedTaxPercent: taxPercent.toString(),
    taxSource,
  };

  return {
    taxPercent,
    snapshot,
    snapshotJson: JSON.stringify(snapshot),
  };
}

/**
 * Reads all effective-dated tax rule versions inside an active SQL transaction.
 * Safely returns an empty list if Migration v6 hasn't been applied on an older test DB.
 */
export async function loadActiveTaxRulesInTx(
  tx: sql.Transaction,
  sqlLib: typeof sql
): Promise<TaxRuleWithCode[]> {
  const req = new sqlLib.Request(tx);
  const res = await req.query(`
    IF OBJECT_ID(N'dbo.tax_rule_versions', N'U') IS NOT NULL
      SELECT id, rule_code, effective_from, effective_to, vat_percent, verified_by_admin, reference_note
      FROM dbo.tax_rule_versions
      ORDER BY effective_from DESC;
    ELSE
      SELECT TOP 0
        CAST(NULL AS NVARCHAR(64)) AS id,
        CAST(NULL AS NVARCHAR(48)) AS rule_code,
        CAST(NULL AS DATE) AS effective_from,
        CAST(NULL AS DATE) AS effective_to,
        CAST(0 AS DECIMAL(5,2)) AS vat_percent,
        CAST(0 AS BIT) AS verified_by_admin,
        CAST(NULL AS NVARCHAR(400)) AS reference_note;
  `);

  return (res.recordset as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    ruleCode: row.rule_code ? String(row.rule_code) : undefined,
    effectiveFrom: toIsoDateOnly(row.effective_from as Date | string),
    effectiveTo: row.effective_to ? toIsoDateOnly(row.effective_to as Date | string) : undefined,
    vatPercent: Decimal.from(String(row.vat_percent ?? '0')).toString(),
    verifiedByAdmin: Boolean(row.verified_by_admin),
    referenceNote: row.reference_note ? String(row.reference_note) : undefined,
  }));
}

export interface FiscalPeriodCheckResult {
  ok: boolean;
  fiscalPeriodId?: string;
  periodStatus?: FiscalPeriodStatus;
  code?: string;
  error?: string;
}

/**
 * Checks whether a document date falls into a closed or soft-closed fiscal period
 * inside an active SQL transaction (Rule 10).
 */
export async function checkFiscalPeriodInTx(
  tx: sql.Transaction,
  sqlLib: typeof sql,
  documentDateIso: string,
  options?: {
    hasAuthorizedOverride?: boolean;
    overrideAuditId?: string;
  }
): Promise<FiscalPeriodCheckResult> {
  const isoDate = toIsoDateOnly(documentDateIso);
  const req = new sqlLib.Request(tx);
  req.input('doc_date', sqlLib.Date, new Date(`${isoDate}T00:00:00.000Z`));
  const res = await req.query(`
    IF OBJECT_ID(N'dbo.fiscal_periods', N'U') IS NOT NULL
      SELECT TOP 1 id, status
      FROM dbo.fiscal_periods WITH (HOLDLOCK)
      WHERE @doc_date BETWEEN start_date AND end_date
      ORDER BY CASE status WHEN N'closed' THEN 1 WHEN N'soft_closed' THEN 2 ELSE 3 END;
    ELSE
      SELECT TOP 0 CAST(NULL AS NVARCHAR(64)) AS id, CAST(NULL AS NVARCHAR(24)) AS status;
  `);

  if (res.recordset.length === 0) {
    return { ok: true };
  }

  const row = res.recordset[0] as Record<string, unknown>;
  const fiscalPeriodId = String(row.id);
  const periodStatus = String(row.status) as FiscalPeriodStatus;

  const check = validateFiscalPeriodPosting({
    periodStatus,
    hasAuthorizedOverride: Boolean(options?.hasAuthorizedOverride),
    overrideAuditId: options?.overrideAuditId,
  });

  if (!check.ok) {
    return {
      ok: false,
      fiscalPeriodId,
      periodStatus,
      code: check.code,
      error: check.error,
    };
  }

  return {
    ok: true,
    fiscalPeriodId,
    periodStatus,
  };
}
