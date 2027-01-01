import { Decimal, sumDecimals, type DecimalInput } from '../../shared/decimal.ts';
import { assertJournalBalanced } from '../../shared/accountingInvariants.ts';
import { DEFAULT_CHART_ACCOUNTS, type AccountingPostingLine } from './postingTypes.ts';

// ==================== 1. Module Integration Readiness ====================

export interface ModuleIntegrationStatus {
  moduleId: string;
  label: string;
  connectedToCentralEngine: boolean;
  mechanism: string;
}

export function getModuleIntegrationMatrix(): ModuleIntegrationStatus[] {
  return [
    { moduleId: 'accounting_coding', label: 'کدینگ حسابداری', connectedToCentralEngine: true, mechanism: 'dbo.accounts + ConfigAccountsTreeTab + کنترل حساب غیرفعال' },
    { moduleId: 'purchases', label: 'خرید و برگشت از خرید', connectedToCentralEngine: true, mechanism: 'AccountingPostingEngine (perpetual/periodic) + AccountingSourceReferences' },
    { moduleId: 'sales', label: 'فروش و برگشت از فروش', connectedToCentralEngine: true, mechanism: 'AccountingPostingEngine (COGS خودکار در دائمی) + AccountingSourceReferences' },
    { moduleId: 'receipts', label: 'دریافت', connectedToCentralEngine: true, mechanism: 'AccountingPostingEngine (منع ثبت مجدد درآمد روی مطالبات قبلی)' },
    { moduleId: 'payments', label: 'پرداخت', connectedToCentralEngine: true, mechanism: 'AccountingPostingEngine (منع ثبت مجدد هزینه روی بدهی قبلی)' },
    { moduleId: 'contacts', label: 'اشخاص', connectedToCentralEngine: true, mechanism: 'AccountingPostingEngine + buildContactControlSummary' },
    { moduleId: 'inventory', label: 'انبار و بهای تمام‌شده', connectedToCentralEngine: true, mechanism: 'AccountingPostingEngine + inventoryCostingEngine (FIFO/Weighted Avg)' },
    { moduleId: 'cash', label: 'صندوق', connectedToCentralEngine: true, mechanism: 'fund_transfer + کنترل حساب 111101' },
    { moduleId: 'bank', label: 'بانک', connectedToCentralEngine: true, mechanism: 'fund_transfer + کنترل حساب 111102/111103' },
    { moduleId: 'journal_vouchers', label: 'اسناد حسابداری', connectedToCentralEngine: true, mechanism: 'journal_vouchers + journal_voucher_lines + تریگرهای ضدحذف/ضدویرایش' },
    { moduleId: 'financial_reports', label: 'گزارش‌های مالی', connectedToCentralEngine: true, mechanism: 'ReportEngine + ExactFinancialReportsService + finalizationService' },
  ];
}

// ==================== 2. Control-Account Reconciliation (7 Core Pairs) ====================

export interface ControlAccountCheckInput {
  customersGl: DecimalInput;
  customersSubledger: DecimalInput;
  suppliersGl: DecimalInput;
  suppliersSubledger: DecimalInput;
  inventoryGl: DecimalInput;
  inventoryValuation: DecimalInput;
  cashGl: DecimalInput;
  cashOperational: DecimalInput;
  bankGl: DecimalInput;
  bankOperational: DecimalInput;
  notesReceivableGl: DecimalInput;
  openReceivedChecks: DecimalInput;
  notesPayableGl: DecimalInput;
  openIssuedChecks: DecimalInput;
}

export interface ControlAccountReconciliationRow {
  key: string;
  title: string;
  accountCode: string;
  glBalance: string;
  operationalBalance: string;
  diff: string;
  isReconciled: boolean;
}

export interface ControlAccountReconciliationReport {
  allReconciled: boolean;
  mismatchCount: number;
  rows: ControlAccountReconciliationRow[];
}

export function reconcileAllControlAccounts(
  input: ControlAccountCheckInput
): ControlAccountReconciliationReport {
  const c = DEFAULT_CHART_ACCOUNTS;
  const pairs: Array<{
    key: string;
    title: string;
    accountCode: string;
    gl: DecimalInput;
    op: DecimalInput;
  }> = [
    { key: 'customers', title: 'حساب مشتریان در برابر تفصیلی مشتریان', accountCode: c.accountsReceivable.code, gl: input.customersGl, op: input.customersSubledger },
    { key: 'suppliers', title: 'حساب تأمین‌کنندگان در برابر تفصیلی تأمین‌کنندگان', accountCode: c.accountsPayable.code, gl: input.suppliersGl, op: input.suppliersSubledger },
    { key: 'inventory', title: 'حساب موجودی کالا در برابر ارزش موجودی انبار', accountCode: c.inventory.code, gl: input.inventoryGl, op: input.inventoryValuation },
    { key: 'cash', title: 'حساب صندوق در برابر گردش صندوق', accountCode: c.cash.code, gl: input.cashGl, op: input.cashOperational },
    { key: 'bank', title: 'حساب بانک در برابر گردش بانک', accountCode: `${c.bank.code}/${c.posBank.code}`, gl: input.bankGl, op: input.bankOperational },
    { key: 'notes_receivable', title: 'اسناد دریافتنی در برابر وضعیت چک‌های دریافتی', accountCode: c.notesReceivable.code, gl: input.notesReceivableGl, op: input.openReceivedChecks },
    { key: 'notes_payable', title: 'اسناد پرداختنی در برابر وضعیت چک‌های پرداختی', accountCode: c.notesPayable.code, gl: input.notesPayableGl, op: input.openIssuedChecks },
  ];

  const rows: ControlAccountReconciliationRow[] = pairs.map((p) => {
    const gl = Decimal.from(p.gl).round(0, 'HALF_UP');
    const op = Decimal.from(p.op).round(0, 'HALF_UP');
    const diff = gl.sub(op);
    return {
      key: p.key,
      title: p.title,
      accountCode: p.accountCode,
      glBalance: gl.toSQLDecimal19_0(),
      operationalBalance: op.toSQLDecimal19_0(),
      diff: diff.toSQLDecimal19_0(),
      isReconciled: diff.isZero(),
    };
  });

  const mismatchCount = rows.filter((r) => !r.isReconciled).length;
  return {
    allReconciled: mismatchCount === 0,
    mismatchCount,
    rows,
  };
}

// ==================== 3. Posted Ledger & Financial Statement Builders ====================

export interface PostedJournalEntryInput {
  voucherId: string;
  voucherNumber: string;
  postingDate: string; // YYYY-MM-DD
  description: string;
  lines: Array<{
    accountCode: string;
    accountName: string;
    debit: DecimalInput;
    credit: DecimalInput;
    description?: string;
    contactId?: string | null;
    costCenterId?: string | null;
  }>;
}

export interface LedgerTurnoverRow {
  accountCode: string;
  accountName: string;
  totalDebit: string;
  totalCredit: string;
  netDebitBalance: string;
  netCreditBalance: string;
}

/**
 * Generates chronological Journal Ledger (دفتر روزنامه) + General/Subsidiary/Detail
 * turnovers directly from posted journal entries using exact Decimal math.
 */
export function buildLedgerReportsFromPosted(entries: PostedJournalEntryInput[]) {
  const sorted = [...entries].sort(
    (a, b) => a.postingDate.localeCompare(b.postingDate) || a.voucherNumber.localeCompare(b.voucherNumber)
  );

  // Journal Ledger (دفتر روزنامه)
  const journalLedger = sorted.flatMap((v) =>
    v.lines.map((l, idx) => ({
      voucherId: v.voucherId,
      voucherNumber: v.voucherNumber,
      postingDate: v.postingDate,
      rowNo: idx + 1,
      accountCode: l.accountCode,
      accountName: l.accountName,
      description: l.description || v.description,
      debit: Decimal.from(l.debit).round(0, 'HALF_UP').toSQLDecimal19_0(),
      credit: Decimal.from(l.credit).round(0, 'HALF_UP').toSQLDecimal19_0(),
    }))
  );

  // Aggregate by 2-digit Kol (دفتر کل), 4/6-digit Moin (دفتر معین), and Contact (دفتر تفصیلی)
  const byKol = new Map<string, { name: string; d: Decimal; c: Decimal }>();
  const byAccount = new Map<string, { name: string; d: Decimal; c: Decimal }>();
  const byDetail = new Map<string, { name: string; d: Decimal; c: Decimal }>();
  const byCostCenter = new Map<string, { revenue: Decimal; expense: Decimal }>();

  for (const v of sorted) {
    for (const l of v.lines) {
      const d = Decimal.from(l.debit).round(0, 'HALF_UP');
      const c = Decimal.from(l.credit).round(0, 'HALF_UP');

      const kol = l.accountCode.slice(0, 2);
      const kolRec = byKol.get(kol) ?? { name: `حساب کل ${kol}`, d: Decimal.ZERO, c: Decimal.ZERO };
      kolRec.d = kolRec.d.add(d);
      kolRec.c = kolRec.c.add(c);
      byKol.set(kol, kolRec);

      const accRec = byAccount.get(l.accountCode) ?? { name: l.accountName, d: Decimal.ZERO, c: Decimal.ZERO };
      accRec.d = accRec.d.add(d);
      accRec.c = accRec.c.add(c);
      byAccount.set(l.accountCode, accRec);

      if (l.contactId) {
        const key = `${l.accountCode}::${l.contactId}`;
        const detRec = byDetail.get(key) ?? { name: `${l.accountName} (${l.contactId})`, d: Decimal.ZERO, c: Decimal.ZERO };
        detRec.d = detRec.d.add(d);
        detRec.c = detRec.c.add(c);
        byDetail.set(key, detRec);
      }

      if (l.costCenterId) {
        const ccRec = byCostCenter.get(l.costCenterId) ?? { revenue: Decimal.ZERO, expense: Decimal.ZERO };
        if (l.accountCode.startsWith('4')) {
          ccRec.revenue = ccRec.revenue.add(c.sub(d));
        } else if (l.accountCode.startsWith('5') || l.accountCode.startsWith('6')) {
          ccRec.expense = ccRec.expense.add(d.sub(c));
        }
        byCostCenter.set(l.costCenterId, ccRec);
      }
    }
  }

  const toRows = (map: Map<string, { name: string; d: Decimal; c: Decimal }>): LedgerTurnoverRow[] =>
    Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, r]) => {
        const net = r.d.sub(r.c);
        return {
          accountCode: code,
          accountName: r.name,
          totalDebit: r.d.toSQLDecimal19_0(),
          totalCredit: r.c.toSQLDecimal19_0(),
          netDebitBalance: net.isPositive() ? net.toSQLDecimal19_0() : '0',
          netCreditBalance: net.isNegative() ? net.abs().toSQLDecimal19_0() : '0',
        };
      });

  const costCenterReport = Array.from(byCostCenter.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([costCenterId, r]) => ({
      costCenterId,
      totalRevenue: r.revenue.toSQLDecimal19_0(),
      totalExpense: r.expense.toSQLDecimal19_0(),
      netPerformance: r.revenue.sub(r.expense).toSQLDecimal19_0(),
    }));

  // Direct-method Cash Flow Statement across cash & bank accounts (111xxx)
  let operatingInflow = Decimal.ZERO;
  let operatingOutflow = Decimal.ZERO;
  let financingInflow = Decimal.ZERO;
  let financingOutflow = Decimal.ZERO;
  let investingInflow = Decimal.ZERO;
  let investingOutflow = Decimal.ZERO;

  for (const v of sorted) {
    const cashLines = v.lines.filter((l) => l.accountCode.startsWith('111'));
    if (!cashLines.length) continue;
    const netCash = sumDecimals(
      cashLines.map((l) => Decimal.from(l.debit).sub(Decimal.from(l.credit)))
    );
    if (netCash.isZero()) continue;
    const nonCashCodes = v.lines
      .filter((l) => !l.accountCode.startsWith('111'))
      .map((l) => l.accountCode);

    const isFinancing = nonCashCodes.some((c) => c.startsWith('213') || c.startsWith('31'));
    const isInvesting = nonCashCodes.some((c) => c.startsWith('12'));
    if (isFinancing) {
      if (netCash.isPositive()) financingInflow = financingInflow.add(netCash);
      else financingOutflow = financingOutflow.add(netCash.abs());
    } else if (isInvesting) {
      if (netCash.isPositive()) investingInflow = investingInflow.add(netCash);
      else investingOutflow = investingOutflow.add(netCash.abs());
    } else {
      if (netCash.isPositive()) operatingInflow = operatingInflow.add(netCash);
      else operatingOutflow = operatingOutflow.add(netCash.abs());
    }
  }

  const operatingNet = operatingInflow.sub(operatingOutflow);
  const investingNet = investingInflow.sub(investingOutflow);
  const financingNet = financingInflow.sub(financingOutflow);

  return {
    journalLedger,
    generalLedger: toRows(byKol),
    subsidiaryLedger: toRows(byAccount),
    detailLedger: toRows(byDetail),
    costCenterReport,
    cashFlowStatement: {
      operatingInflow: operatingInflow.round(0, 'HALF_UP').toSQLDecimal19_0(),
      operatingOutflow: operatingOutflow.round(0, 'HALF_UP').toSQLDecimal19_0(),
      operatingNet: operatingNet.round(0, 'HALF_UP').toSQLDecimal19_0(),
      investingNet: investingNet.round(0, 'HALF_UP').toSQLDecimal19_0(),
      financingNet: financingNet.round(0, 'HALF_UP').toSQLDecimal19_0(),
      netCashChange: operatingNet.add(investingNet).add(financingNet).round(0, 'HALF_UP').toSQLDecimal19_0(),
    },
  };
}

// ==================== 4. Fiscal Period Closing & Opening Carry-Forward ====================

export interface FiscalPeriodClosingInput {
  closingPeriodCode: string;
  nextPeriodCode: string;
  closingDate: string;
  nextOpeningDate: string;
  postedEntries: PostedJournalEntryInput[];
  failedSourceRefCount: number;
  retainedEarningsAccount?: { code: string; name: string };
  openingBalanceEquityAccount?: { code: string; name: string };
}

export interface FiscalPeriodClosingResult {
  ok: boolean;
  error?: string;
  netProfitLoss: string;
  closingEntryLines: AccountingPostingLine[];
  nextOpeningEntryLines: AccountingPostingLine[];
  closingTotalDebit: string;
  openingTotalDebit: string;
}

/**
 * Generates exact balanced Closing Entry (سند اختتامیه) closing 4xxx/5xxx/6xxx into
 * Retained Earnings, plus Opening Carry-Forward Entry (سند افتتاحیه دوره بعد) for
 * real Balance Sheet accounts (1xxx/2xxx/3xxx).
 * Never mutates source posted entries.
 */
export function buildFiscalPeriodClosingAndOpening(
  input: FiscalPeriodClosingInput
): FiscalPeriodClosingResult {
  if (input.failedSourceRefCount > 0) {
    return {
      ok: false,
      error: `امکان بستن دوره مالی وجود ندارد: ${input.failedSourceRefCount} عملیات دارای خطای ثبت حسابداری (failed) در AccountingSourceReferences وجود دارد.`,
      netProfitLoss: '0',
      closingEntryLines: [],
      nextOpeningEntryLines: [],
      closingTotalDebit: '0',
      openingTotalDebit: '0',
    };
  }

  // Verify every posted voucher in the period is balanced
  for (const v of input.postedEntries) {
    const chk = assertJournalBalanced(
      v.lines.map((l) => ({
        accountCode: l.accountCode,
        accountName: l.accountName,
        debit: l.debit,
        credit: l.credit,
      }))
    );
    if (!chk.ok) {
      return {
        ok: false,
        error: `سند قطعی «${v.voucherNumber}» نامتوازن است؛ بستن دوره مالی تا رفع مغایرت مجاز نیست.`,
        netProfitLoss: '0',
        closingEntryLines: [],
        nextOpeningEntryLines: [],
        closingTotalDebit: '0',
        openingTotalDebit: '0',
      };
    }
  }

  const retained = input.retainedEarningsAccount ?? { code: '312101', name: 'سود (زیان) انباشته' };
  const balances = new Map<string, { name: string; netDebit: Decimal }>();

  for (const v of input.postedEntries) {
    for (const l of v.lines) {
      const rec = balances.get(l.accountCode) ?? { name: l.accountName, netDebit: Decimal.ZERO };
      rec.netDebit = rec.netDebit.add(Decimal.from(l.debit).sub(Decimal.from(l.credit)));
      balances.set(l.accountCode, rec);
    }
  }

  const closingLines: AccountingPostingLine[] = [];
  let netIncome = Decimal.ZERO; // credit - debit on 4xxx, 5xxx, 6xxx

  for (const [code, rec] of Array.from(balances.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    if (!code.startsWith('4') && !code.startsWith('5') && !code.startsWith('6')) continue;
    const net = rec.netDebit.round(0, 'HALF_UP');
    if (net.isZero()) continue;
    // netIncome += (credit - debit) = -netDebit
    netIncome = netIncome.sub(net);
    if (net.isNegative()) {
      // Credit balance (e.g., revenue) -> debit to close
      closingLines.push({
        accountCode: code,
        accountName: rec.name,
        debit: net.abs().toSQLDecimal19_0(),
        credit: '0',
        description: `بستن حساب موقت دوره ${input.closingPeriodCode}`,
      });
    } else {
      // Debit balance (e.g., expense / COGS / sales returns) -> credit to close
      closingLines.push({
        accountCode: code,
        accountName: rec.name,
        debit: '0',
        credit: net.toSQLDecimal19_0(),
        description: `بستن حساب موقت دوره ${input.closingPeriodCode}`,
      });
    }
  }

  if (netIncome.isPositive()) {
    closingLines.push({
      accountCode: retained.code,
      accountName: retained.name,
      debit: '0',
      credit: netIncome.toSQLDecimal19_0(),
      description: `انتقال سود خالص دوره ${input.closingPeriodCode} به سود انباشته`,
    });
  } else if (netIncome.isNegative()) {
    closingLines.push({
      accountCode: retained.code,
      accountName: retained.name,
      debit: netIncome.abs().toSQLDecimal19_0(),
      credit: '0',
      description: `انتقال زیان خالص دوره ${input.closingPeriodCode} به زیان انباشته`,
    });
  }

  // Merge net income into retained earnings for next period opening carry-forward
  const retainedRec = balances.get(retained.code) ?? { name: retained.name, netDebit: Decimal.ZERO };
  retainedRec.netDebit = retainedRec.netDebit.sub(netIncome);
  balances.set(retained.code, retainedRec);

  // Build next-period opening entry (1xxx, 2xxx, 3xxx real accounts)
  const openingLines: AccountingPostingLine[] = [];
  for (const [code, rec] of Array.from(balances.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    if (!code.startsWith('1') && !code.startsWith('2') && !code.startsWith('3')) continue;
    const net = rec.netDebit.round(0, 'HALF_UP');
    if (net.isZero()) continue;
    openingLines.push({
      accountCode: code,
      accountName: rec.name,
      debit: net.isPositive() ? net.toSQLDecimal19_0() : '0',
      credit: net.isNegative() ? net.abs().toSQLDecimal19_0() : '0',
      description: `مانده افتتاحیه دوره ${input.nextPeriodCode} از ${input.closingPeriodCode}`,
    });
  }

  const closeCheck = closingLines.length >= 2 ? assertJournalBalanced(closingLines) : { ok: true, totalDebit: '0', totalCredit: '0', difference: '0' };
  if (!closeCheck.ok) {
    return {
      ok: false,
      error: `سند اختتامیه تراز نشد: ${closeCheck.error}`,
      netProfitLoss: netIncome.toSQLDecimal19_0(),
      closingEntryLines: [],
      nextOpeningEntryLines: [],
      closingTotalDebit: '0',
      openingTotalDebit: '0',
    };
  }

  const openCheck = openingLines.length >= 2 ? assertJournalBalanced(openingLines) : { ok: true, totalDebit: '0', totalCredit: '0', difference: '0' };
  if (!openCheck.ok) {
    return {
      ok: false,
      error: `سند افتتاحیه دوره بعد تراز نشد: ${openCheck.error}`,
      netProfitLoss: netIncome.toSQLDecimal19_0(),
      closingEntryLines: closingLines,
      nextOpeningEntryLines: [],
      closingTotalDebit: closeCheck.totalDebit,
      openingTotalDebit: '0',
    };
  }

  return {
    ok: true,
    netProfitLoss: netIncome.toSQLDecimal19_0(),
    closingEntryLines: closingLines,
    nextOpeningEntryLines: openingLines,
    closingTotalDebit: closeCheck.totalDebit,
    openingTotalDebit: openCheck.totalDebit,
  };
}
