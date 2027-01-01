import type sql from 'mssql';
import { Decimal, sumDecimals } from '../shared/decimal.ts';
import { toIsoDateOnly } from './documentSettingsSnapshot.ts';

/**
 * Exact Decimal Financial Reports & Locked Tax Snapshot Service (Phase 05).
 *
 * Guarantees (Rules 8, 15, 16, 17):
 * - Zero floating-point arithmetic: every balance, P&L figure, and VAT amount uses exact `Decimal`.
 * - Strictly reads posted (non-draft) documents; drafts are counted separately and never pollute ledgers.
 * - VAT/Tax breakdown reads `settings_snapshot_json` locked on each invoice at commit time,
 *   so future tax rate updates NEVER alter historical VAT reports.
 */

export interface RawJournalLineForReport {
  voucherId: string;
  voucherDate: string;
  documentStatus: string;
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
}

export interface RawInvoiceForVatReport {
  id: string;
  invoiceNumber: string;
  invoiceType: 'sale' | 'purchase';
  invoiceDate: string;
  documentStatus: string;
  subtotal: string;
  discount: string;
  taxPercent: string;
  taxAmount: string;
  totalAmount: string;
  settingsSnapshotJson: string | null;
}

export type ReportAccountCategory = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface ExactReportDataSource {
  loadJournalLines(dateFrom?: string, dateTo?: string): Promise<RawJournalLineForReport[]>;
  loadInvoices(dateFrom?: string, dateTo?: string): Promise<RawInvoiceForVatReport[]>;
  loadAccountCategories?(): Promise<Map<string, ReportAccountCategory>>;
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  totalDebit: string;
  totalCredit: string;
  debitBalance: string;
  creditBalance: string;
}

export interface ProfitLossRow {
  accountCode: string;
  accountName: string;
  amount: string;
}

export interface VatRateBreakdownRow {
  taxRuleCode: string;
  vatPercent: string;
  saleCount: number;
  taxableSales: string;
  outputVat: string;
  purchaseCount: number;
  taxablePurchases: string;
  inputVat: string;
  netVat: string;
}

export interface BalanceSheetRow {
  accountCode: string;
  accountName: string;
  balance: string;
}

export interface ExactFinancialSummaryReport {
  ok: true;
  dateFrom: string | null;
  dateTo: string | null;
  generatedAt: string;
  postedJournalCount: number;
  excludedDraftJournalCount: number;
  postedInvoiceCount: number;
  excludedDraftInvoiceCount: number;
  classificationSource: 'chart_of_accounts' | 'prefix_fallback' | 'mixed';
  trialBalance: {
    rows: TrialBalanceRow[];
    grandTotalDebit: string;
    grandTotalCredit: string;
    difference: string;
    isBalanced: boolean;
  };
  profitAndLoss: {
    revenueRows: ProfitLossRow[];
    expenseRows: ProfitLossRow[];
    totalRevenue: string;
    totalExpense: string;
    netProfit: string;
  };
  balanceSheet: {
    assetRows: BalanceSheetRow[];
    liabilityRows: BalanceSheetRow[];
    equityRows: BalanceSheetRow[];
    totalAssets: string;
    totalLiabilities: string;
    totalEquity: string;
    currentPeriodNetProfit: string;
    totalLiabilitiesAndEquity: string;
    difference: string;
    isBalanced: boolean;
  };
  vatReport: {
    taxableSales: string;
    outputVat: string;
    taxablePurchases: string;
    inputVat: string;
    netVatPayable: string;
    byRate: VatRateBreakdownRow[];
    snapshotCoverageCount: number;
    legacyFallbackCount: number;
  };
}

function parseLockedTaxSnapshot(inv: RawInvoiceForVatReport): {
  vatPercent: string;
  taxRuleCode: string;
  hasLockedSnapshot: boolean;
} {
  if (inv.settingsSnapshotJson) {
    try {
      const parsed = JSON.parse(inv.settingsSnapshotJson) as Record<string, unknown>;
      const rawRate = parsed.appliedVatPercent ?? parsed.vatPercent ?? inv.taxPercent ?? '0';
      const ruleCode = String(parsed.taxRuleCode || 'LOCKED_SNAPSHOT').trim() || 'LOCKED_SNAPSHOT';
      const normalized = Decimal.from(String(rawRate)).round(2, 'HALF_UP').toString();
      return { vatPercent: normalized, taxRuleCode: ruleCode, hasLockedSnapshot: true };
    } catch {
      // Fallback below if malformed historical JSON
    }
  }
  let normalizedFallback = '0';
  try {
    normalizedFallback = Decimal.from(inv.taxPercent || '0').round(2, 'HALF_UP').toString();
  } catch {
    normalizedFallback = '0';
  }
  return {
    vatPercent: normalizedFallback,
    taxRuleCode: 'LEGACY_COLUMN',
    hasLockedSnapshot: false,
  };
}

export class ExactFinancialReportsService {
  private source: ExactReportDataSource;

  constructor(source: ExactReportDataSource) {
    this.source = source;
  }

  async buildExactFinancialSummary(raw?: {
    dateFrom?: string;
    dateTo?: string;
  }): Promise<ExactFinancialSummaryReport> {
    const dateFrom = raw?.dateFrom ? toIsoDateOnly(raw.dateFrom) : undefined;
    const dateTo = raw?.dateTo ? toIsoDateOnly(raw.dateTo) : undefined;
    if (dateFrom && dateTo && dateTo < dateFrom) {
      throw new Error('تاریخ پایان گزارش نمی‌تواند قبل از تاریخ شروع باشد.');
    }

    const [allJournalLines, allInvoices, accountCategories] = await Promise.all([
      this.source.loadJournalLines(dateFrom, dateTo),
      this.source.loadInvoices(dateFrom, dateTo),
      this.source.loadAccountCategories
        ? this.source.loadAccountCategories().catch(() => new Map<string, ReportAccountCategory>())
        : Promise.resolve(new Map<string, ReportAccountCategory>()),
    ]);

    // 1. Trial Balance & P&L strictly from non-draft journals
    const postedVoucherIds = new Set<string>();
    const draftVoucherIds = new Set<string>();
    const accountMap = new Map<
      string,
      { accountCode: string; accountName: string; debits: Decimal[]; credits: Decimal[] }
    >();

    for (const line of allJournalLines) {
      const status = String(line.documentStatus || 'posted').toLowerCase();
      if (status === 'draft') {
        draftVoucherIds.add(line.voucherId);
        continue;
      }
      postedVoucherIds.add(line.voucherId);
      const code = String(line.accountCode || '').trim();
      if (!code) continue;
      let bucket = accountMap.get(code);
      if (!bucket) {
        bucket = {
          accountCode: code,
          accountName: String(line.accountName || code).trim() || code,
          debits: [],
          credits: [],
        };
        accountMap.set(code, bucket);
      }
      bucket.debits.push(Decimal.from(line.debit || '0'));
      bucket.credits.push(Decimal.from(line.credit || '0'));
    }

    const trialRows: TrialBalanceRow[] = [];
    const grandDebits: Decimal[] = [];
    const grandCredits: Decimal[] = [];
    const revenueRows: ProfitLossRow[] = [];
    const expenseRows: ProfitLossRow[] = [];
    const revenueTotals: Decimal[] = [];
    const expenseTotals: Decimal[] = [];
    const assetRows: BalanceSheetRow[] = [];
    const liabilityRows: BalanceSheetRow[] = [];
    const equityRows: BalanceSheetRow[] = [];
    const assetTotals: Decimal[] = [];
    const liabilityTotals: Decimal[] = [];
    const equityTotals: Decimal[] = [];
    let coaHits = 0;
    let prefixHits = 0;

    const resolveCategory = (code: string): ReportAccountCategory | null => {
      const normalized = code.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776)).trim();
      const fromCoa = accountCategories.get(code) ?? accountCategories.get(normalized);
      if (fromCoa) {
        coaHits += 1;
        return fromCoa;
      }
      // Prefix fallback (standard Iranian chart of accounts)
      const first = normalized[0];
      if (first === '1') { prefixHits += 1; return 'asset'; }
      if (first === '2') { prefixHits += 1; return 'liability'; }
      if (first === '3') { prefixHits += 1; return 'equity'; }
      if (first === '4') { prefixHits += 1; return 'revenue'; }
      if (first === '5' || first === '6') { prefixHits += 1; return 'expense'; }
      return null;
    };

    const sortedCodes = Array.from(accountMap.keys()).sort((a, b) => a.localeCompare(b));
    for (const code of sortedCodes) {
      const b = accountMap.get(code)!;
      const totalDebit = sumDecimals(b.debits);
      const totalCredit = sumDecimals(b.credits);
      grandDebits.push(totalDebit);
      grandCredits.push(totalCredit);

      const diff = totalDebit.sub(totalCredit);
      const debitBalance = diff.isPositive() ? diff : Decimal.ZERO;
      const creditBalance = diff.isNegative() ? diff.neg() : Decimal.ZERO;

      trialRows.push({
        accountCode: b.accountCode,
        accountName: b.accountName,
        totalDebit: totalDebit.toString(),
        totalCredit: totalCredit.toString(),
        debitBalance: debitBalance.toString(),
        creditBalance: creditBalance.toString(),
      });

      const cat = resolveCategory(b.accountCode);
      if (cat === 'asset') {
        const netAsset = totalDebit.sub(totalCredit);
        assetRows.push({ accountCode: b.accountCode, accountName: b.accountName, balance: netAsset.toString() });
        assetTotals.push(netAsset);
      } else if (cat === 'liability') {
        const netLiab = totalCredit.sub(totalDebit);
        liabilityRows.push({ accountCode: b.accountCode, accountName: b.accountName, balance: netLiab.toString() });
        liabilityTotals.push(netLiab);
      } else if (cat === 'equity') {
        const netEq = totalCredit.sub(totalDebit);
        equityRows.push({ accountCode: b.accountCode, accountName: b.accountName, balance: netEq.toString() });
        equityTotals.push(netEq);
      } else if (cat === 'revenue') {
        const netRevenue = totalCredit.sub(totalDebit);
        revenueRows.push({
          accountCode: b.accountCode,
          accountName: b.accountName,
          amount: netRevenue.toString(),
        });
        revenueTotals.push(netRevenue);
      } else if (cat === 'expense') {
        const netExpense = totalDebit.sub(totalCredit);
        expenseRows.push({
          accountCode: b.accountCode,
          accountName: b.accountName,
          amount: netExpense.toString(),
        });
        expenseTotals.push(netExpense);
      }
    }

    const grandTotalDebit = sumDecimals(grandDebits);
    const grandTotalCredit = sumDecimals(grandCredits);
    const trialDiff = grandTotalDebit.sub(grandTotalCredit);

    const totalRevenue = sumDecimals(revenueTotals);
    const totalExpense = sumDecimals(expenseTotals);
    const netProfit = totalRevenue.sub(totalExpense);

    const totalAssets = sumDecimals(assetTotals);
    const totalLiabilities = sumDecimals(liabilityTotals);
    const totalEquity = sumDecimals(equityTotals);
    const totalLiabilitiesAndEquity = totalLiabilities.add(totalEquity).add(netProfit);
    const balanceSheetDiff = totalAssets.sub(totalLiabilitiesAndEquity);
    const classificationSource: ExactFinancialSummaryReport['classificationSource'] =
      coaHits > 0 && prefixHits === 0
        ? 'chart_of_accounts'
        : coaHits > 0 && prefixHits > 0
          ? 'mixed'
          : 'prefix_fallback';

    // 2. VAT / Tax Report strictly from posted invoices & locked settings_snapshot_json
    let postedInvoiceCount = 0;
    let excludedDraftInvoiceCount = 0;
    let snapshotCoverageCount = 0;
    let legacyFallbackCount = 0;

    const taxableSalesArr: Decimal[] = [];
    const outputVatArr: Decimal[] = [];
    const taxablePurchasesArr: Decimal[] = [];
    const inputVatArr: Decimal[] = [];

    const byRateMap = new Map<
      string,
      {
        taxRuleCode: string;
        vatPercent: string;
        saleCount: number;
        taxableSales: Decimal[];
        outputVat: Decimal[];
        purchaseCount: number;
        taxablePurchases: Decimal[];
        inputVat: Decimal[];
      }
    >();

    for (const inv of allInvoices) {
      const status = String(inv.documentStatus || 'posted').toLowerCase();
      if (status === 'draft') {
        excludedDraftInvoiceCount += 1;
        continue;
      }
      postedInvoiceCount += 1;

      const snapshot = parseLockedTaxSnapshot(inv);
      if (snapshot.hasLockedSnapshot) snapshotCoverageCount += 1;
      else legacyFallbackCount += 1;

      const taxable = Decimal.from(inv.subtotal || '0').sub(Decimal.from(inv.discount || '0'));
      const taxAmt = Decimal.from(inv.taxAmount || '0');

      const rateKey = `${snapshot.taxRuleCode}::${snapshot.vatPercent}`;
      let rateBucket = byRateMap.get(rateKey);
      if (!rateBucket) {
        rateBucket = {
          taxRuleCode: snapshot.taxRuleCode,
          vatPercent: snapshot.vatPercent,
          saleCount: 0,
          taxableSales: [],
          outputVat: [],
          purchaseCount: 0,
          taxablePurchases: [],
          inputVat: [],
        };
        byRateMap.set(rateKey, rateBucket);
      }

      if (inv.invoiceType === 'sale') {
        taxableSalesArr.push(taxable);
        outputVatArr.push(taxAmt);
        rateBucket.saleCount += 1;
        rateBucket.taxableSales.push(taxable);
        rateBucket.outputVat.push(taxAmt);
      } else {
        taxablePurchasesArr.push(taxable);
        inputVatArr.push(taxAmt);
        rateBucket.purchaseCount += 1;
        rateBucket.taxablePurchases.push(taxable);
        rateBucket.inputVat.push(taxAmt);
      }
    }

    const totalTaxableSales = sumDecimals(taxableSalesArr);
    const totalOutputVat = sumDecimals(outputVatArr);
    const totalTaxablePurchases = sumDecimals(taxablePurchasesArr);
    const totalInputVat = sumDecimals(inputVatArr);
    const netVatPayable = totalOutputVat.sub(totalInputVat);

    const byRate: VatRateBreakdownRow[] = Array.from(byRateMap.values())
      .map((rb) => {
        const outV = sumDecimals(rb.outputVat);
        const inV = sumDecimals(rb.inputVat);
        return {
          taxRuleCode: rb.taxRuleCode,
          vatPercent: rb.vatPercent,
          saleCount: rb.saleCount,
          taxableSales: sumDecimals(rb.taxableSales).toString(),
          outputVat: outV.toString(),
          purchaseCount: rb.purchaseCount,
          taxablePurchases: sumDecimals(rb.taxablePurchases).toString(),
          inputVat: inV.toString(),
          netVat: outV.sub(inV).toString(),
        };
      })
      .sort((a, b) => a.vatPercent.localeCompare(b.vatPercent));

    return {
      ok: true,
      dateFrom: dateFrom ?? null,
      dateTo: dateTo ?? null,
      generatedAt: new Date().toISOString(),
      postedJournalCount: postedVoucherIds.size,
      excludedDraftJournalCount: draftVoucherIds.size,
      postedInvoiceCount,
      excludedDraftInvoiceCount,
      classificationSource,
      trialBalance: {
        rows: trialRows,
        grandTotalDebit: grandTotalDebit.toString(),
        grandTotalCredit: grandTotalCredit.toString(),
        difference: trialDiff.toString(),
        isBalanced: trialDiff.isZero(),
      },
      profitAndLoss: {
        revenueRows,
        expenseRows,
        totalRevenue: totalRevenue.toString(),
        totalExpense: totalExpense.toString(),
        netProfit: netProfit.toString(),
      },
      balanceSheet: {
        assetRows,
        liabilityRows,
        equityRows,
        totalAssets: totalAssets.toString(),
        totalLiabilities: totalLiabilities.toString(),
        totalEquity: totalEquity.toString(),
        currentPeriodNetProfit: netProfit.toString(),
        totalLiabilitiesAndEquity: totalLiabilitiesAndEquity.toString(),
        difference: balanceSheetDiff.toString(),
        isBalanced: balanceSheetDiff.isZero(),
      },
      vatReport: {
        taxableSales: totalTaxableSales.toString(),
        outputVat: totalOutputVat.toString(),
        taxablePurchases: totalTaxablePurchases.toString(),
        inputVat: totalInputVat.toString(),
        netVatPayable: netVatPayable.toString(),
        byRate,
        snapshotCoverageCount,
        legacyFallbackCount,
      },
    };
  }
}

export class MssqlExactReportDataSource implements ExactReportDataSource {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  private async hasPendingDeletionsTable(): Promise<boolean> {
    try {
      const checkRes = await this.pool.request().query(`
        SELECT CASE WHEN OBJECT_ID(N'dbo.pending_deletions', N'U') IS NOT NULL THEN 1 ELSE 0 END AS has_tbl;
      `);
      return Number(checkRes.recordset?.[0]?.has_tbl) === 1;
    } catch {
      return false;
    }
  }

  async loadJournalLines(dateFrom?: string, dateTo?: string): Promise<RawJournalLineForReport[]> {
    const hasPending = await this.hasPendingDeletionsTable();
    const req = this.pool.request();
    const clauses: string[] = [];
    if (dateFrom) {
      req.input('dateFrom', this.sqlLib.Date, new Date(`${dateFrom}T00:00:00.000Z`));
      clauses.push('v.voucher_date >= @dateFrom');
    }
    if (dateTo) {
      req.input('dateTo', this.sqlLib.Date, new Date(`${dateTo}T00:00:00.000Z`));
      clauses.push('v.voucher_date <= @dateTo');
    }
    if (hasPending) {
      clauses.push(
        `NOT EXISTS (SELECT 1 FROM dbo.pending_deletions pd WHERE pd.status = N'pending_approval' AND pd.entity_type = N'journal_voucher' AND pd.entity_id = v.id)`
      );
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await req.query(`
      SELECT
        v.id AS voucher_id,
        CONVERT(VARCHAR(10), v.voucher_date, 23) AS voucher_date,
        ISNULL(v.document_status, N'posted') AS document_status,
        l.account_code,
        l.account_name,
        CONVERT(NVARCHAR(64), l.debit) AS debit,
        CONVERT(NVARCHAR(64), l.credit) AS credit
      FROM dbo.journal_vouchers v
      INNER JOIN dbo.journal_voucher_lines l ON l.voucher_id = v.id
      ${whereSql}
      ORDER BY v.voucher_date ASC, l.account_code ASC;
    `);
    return res.recordset.map((r) => ({
      voucherId: String(r.voucher_id),
      voucherDate: String(r.voucher_date),
      documentStatus: String(r.document_status || 'posted'),
      accountCode: String(r.account_code),
      accountName: String(r.account_name || r.account_code),
      debit: String(r.debit ?? '0'),
      credit: String(r.credit ?? '0'),
    }));
  }

  async loadInvoices(dateFrom?: string, dateTo?: string): Promise<RawInvoiceForVatReport[]> {
    const hasPending = await this.hasPendingDeletionsTable();
    const req = this.pool.request();
    const clauses: string[] = [];
    if (dateFrom) {
      req.input('dateFrom', this.sqlLib.Date, new Date(`${dateFrom}T00:00:00.000Z`));
      clauses.push('invoice_date >= @dateFrom');
    }
    if (dateTo) {
      req.input('dateTo', this.sqlLib.Date, new Date(`${dateTo}T00:00:00.000Z`));
      clauses.push('invoice_date <= @dateTo');
    }
    if (hasPending) {
      clauses.push(
        `NOT EXISTS (SELECT 1 FROM dbo.pending_deletions pd WHERE pd.status = N'pending_approval' AND pd.entity_type = N'invoice' AND pd.entity_id = dbo.invoices.id)`
      );
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await req.query(`
      SELECT
        id,
        invoice_number,
        invoice_type,
        CONVERT(VARCHAR(10), invoice_date, 23) AS invoice_date,
        ISNULL(document_status, N'posted') AS document_status,
        CONVERT(NVARCHAR(64), subtotal) AS subtotal,
        CONVERT(NVARCHAR(64), discount) AS discount,
        CONVERT(NVARCHAR(32), tax_percent) AS tax_percent,
        CONVERT(NVARCHAR(64), tax_amount) AS tax_amount,
        CONVERT(NVARCHAR(64), total_amount) AS total_amount,
        settings_snapshot_json
      FROM dbo.invoices
      ${whereSql}
      ORDER BY invoice_date ASC, invoice_number ASC;
    `);
    return res.recordset.map((r) => ({
      id: String(r.id),
      invoiceNumber: String(r.invoice_number),
      invoiceType: r.invoice_type === 'purchase' ? 'purchase' : 'sale',
      invoiceDate: String(r.invoice_date),
      documentStatus: String(r.document_status || 'posted'),
      subtotal: String(r.subtotal ?? '0'),
      discount: String(r.discount ?? '0'),
      taxPercent: String(r.tax_percent ?? '0'),
      taxAmount: String(r.tax_amount ?? '0'),
      totalAmount: String(r.total_amount ?? '0'),
      settingsSnapshotJson: r.settings_snapshot_json ? String(r.settings_snapshot_json) : null,
    }));
  }

  async loadAccountCategories(): Promise<Map<string, ReportAccountCategory>> {
    const map = new Map<string, ReportAccountCategory>();
    const valid = new Set<ReportAccountCategory>(['asset', 'liability', 'equity', 'revenue', 'expense']);
    const normalizeCode = (raw: string) =>
      raw.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776)).trim();

    // 1. Prefer normalized relational dbo.accounts (Migration v8)
    try {
      const checkRel = await this.pool.request().query(`
        SELECT CASE WHEN OBJECT_ID(N'dbo.accounts', N'U') IS NOT NULL THEN 1 ELSE 0 END AS has_tbl;
      `);
      if (Number(checkRel.recordset?.[0]?.has_tbl) === 1) {
        const res = await this.pool.request().query(`
          SELECT code, category FROM dbo.accounts WHERE is_active = 1;
        `);
        for (const row of res.recordset as Array<{ code?: string; category?: string }>) {
          const code = String(row.code ?? '').trim();
          const cat = String(row.category ?? '').trim() as ReportAccountCategory;
          if (code && valid.has(cat)) {
            map.set(code, cat);
            map.set(normalizeCode(code), cat);
          }
        }
      }
    } catch {
      // safe fallback below
    }

    // 2. Supplement any missing codes from dbo.mizan_accounts JSON mirror
    try {
      const checkRes = await this.pool.request().query(`
        SELECT CASE WHEN OBJECT_ID(N'dbo.mizan_accounts', N'U') IS NOT NULL THEN 1 ELSE 0 END AS has_tbl;
      `);
      if (Number(checkRes.recordset?.[0]?.has_tbl) !== 1) return map;

      const res = await this.pool.request().query(`
        SELECT payload FROM dbo.mizan_accounts;
      `);
      for (const row of res.recordset as Array<{ payload?: string }>) {
        if (!row.payload) continue;
        try {
          const acc = JSON.parse(row.payload) as { code?: string; category?: string };
          const code = String(acc.code ?? '').trim();
          const cat = String(acc.category ?? '').trim() as ReportAccountCategory;
          if (code && valid.has(cat) && !map.has(code)) {
            map.set(code, cat);
            map.set(normalizeCode(code), cat);
          }
        } catch {
          // ignore malformed row
        }
      }
    } catch {
      // safe fallback to prefix convention if table or column unavailable
    }
    return map;
  }
}
