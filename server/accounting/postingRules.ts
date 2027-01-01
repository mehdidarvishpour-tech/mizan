import { Decimal } from '../../shared/decimal.ts';
import { assertJournalBalanced } from '../../shared/accountingInvariants.ts';
import {
  ACCOUNTING_RULE_VERSION,
  DEFAULT_CHART_ACCOUNTS,
  type AccountingChartAccounts,
  type AccountingPostingInput,
  type AccountingPostingLine,
  type BuiltAccountingEntry,
  type InventoryAccountingMethod,
  type PaymentChannel,
  type PurchasePostingInput,
  type SalePostingInput,
  type ReceiptPostingInput,
  type PaymentPostingInput,
  type ContactPostingInput,
  type InventoryPostingInput,
} from './postingTypes.ts';

function dec(val: unknown): Decimal {
  if (val === undefined || val === null || val === '') return Decimal.ZERO;
  return Decimal.from(val as string | number | Decimal | bigint).round(0, 'HALF_UP');
}

function resolveChart(overrides?: Partial<AccountingChartAccounts>): AccountingChartAccounts {
  return { ...DEFAULT_CHART_ACCOUNTS, ...(overrides ?? {}) };
}

function resolveChannelAccount(
  chart: AccountingChartAccounts,
  channel: PaymentChannel,
  direction: 'receipt' | 'payment',
  overrideCode?: string,
  overrideName?: string
): { code: string; name: string } {
  if (overrideCode && overrideName) return { code: overrideCode, name: overrideName };
  switch (channel) {
    case 'cash':
      return chart.cash;
    case 'bank':
      return chart.bank;
    case 'pos':
      return chart.posBank;
    case 'check':
      return direction === 'receipt' ? chart.notesReceivable : chart.notesPayable;
    case 'credit':
      return direction === 'receipt' ? chart.accountsReceivable : chart.accountsPayable;
  }
}

function pushLine(
  lines: AccountingPostingLine[],
  account: { code: string; name: string },
  debit: Decimal,
  credit: Decimal,
  description: string,
  meta: { contactId?: string | null; branchId?: string | null; warehouseId?: string | null }
): void {
  const d = debit.round(0, 'HALF_UP');
  const c = credit.round(0, 'HALF_UP');
  if (d.isZero() && c.isZero()) return;
  if (d.isNegative() || c.isNegative()) {
    throw new Error(`مبلغ منفی در آرتیکل حساب «${account.code}» مجاز نیست.`);
  }
  lines.push({
    accountCode: account.code,
    accountName: account.name,
    debit: d.toSQLDecimal19_0(),
    credit: c.toSQLDecimal19_0(),
    description,
    contactId: meta.contactId ?? null,
    branchId: meta.branchId ?? null,
    warehouseId: meta.warehouseId ?? null,
  });
}

function buildPurchaseLines(
  input: PurchasePostingInput,
  chart: AccountingChartAccounts,
  method: InventoryAccountingMethod
): { lines: AccountingPostingLine[]; summary: string } {
  const meta = { contactId: input.contactId, branchId: input.branchId, warehouseId: input.warehouseId };
  const ref = input.documentNumber || input.sourceDocumentId;
  const label = input.contactName ? `${ref} - ${input.contactName}` : ref;
  const goods = dec(input.goodsAmount);
  const discount = dec(input.discountAmount);
  const freight = dec(input.freightAmount);
  const incidental = dec(input.incidentalAmount);
  const vat = input.operation === 'purchase_no_vat' ? Decimal.ZERO : dec(input.vatAmount);
  const lines: AccountingPostingLine[] = [];

  const mainPurchaseAcc = method === 'perpetual' ? chart.inventory : chart.purchases;
  const freightAcc = method === 'perpetual' ? chart.inventory : chart.purchaseFreight;
  const incidentalAcc = method === 'perpetual' ? chart.inventory : chart.purchaseIncidental;

  if (input.operation === 'purchase_return') {
    const netReturn = goods.sub(discount);
    if (!netReturn.isPositive()) throw new Error('مبلغ برگشت از خرید باید بزرگ‌تر از صفر باشد.');
    const creditAcc = method === 'perpetual' ? chart.inventory : chart.purchaseReturns;
    const totalCredit = netReturn.add(vat);
    pushLine(lines, chart.accountsPayable, totalCredit, Decimal.ZERO, `کاهش بدهی برگشت از خرید ${label}`, meta);
    pushLine(lines, creditAcc, Decimal.ZERO, netReturn, `برگشت از خرید ${label}`, meta);
    if (vat.isPositive()) {
      pushLine(lines, chart.vatInput, Decimal.ZERO, vat, `کاهش ارزش افزوده برگشت از خرید ${label}`, meta);
    }
    return { lines, summary: `سند برگشت از خرید ${label} (${method === 'perpetual' ? 'دائمی' : 'ادواری'})` };
  }

  if (input.operation === 'purchase_discount') {
    const amt = discount.isPositive() ? discount : goods;
    if (!amt.isPositive()) throw new Error('مبلغ تخفیف خرید باید بزرگ‌تر از صفر باشد.');
    pushLine(lines, chart.accountsPayable, amt, Decimal.ZERO, `کاهش بدهی بابت تخفیف خرید ${label}`, meta);
    pushLine(lines, method === 'perpetual' ? chart.inventory : chart.purchaseDiscounts, Decimal.ZERO, amt, `تخفیف خرید ${label}`, meta);
    return { lines, summary: `سند تخفیف خرید ${label}` };
  }

  if (input.operation === 'purchase_freight') {
    const amt = freight.isPositive() ? freight : goods;
    if (!amt.isPositive()) throw new Error('مبلغ هزینه حمل خرید باید بزرگ‌تر از صفر باشد.');
    const payAcc = resolveChannelAccount(chart, 'cash', 'payment', input.channelAccountCode, input.channelAccountName);
    pushLine(lines, freightAcc, amt, Decimal.ZERO, `هزینه حمل خرید ${label}`, meta);
    pushLine(lines, vat.isPositive() ? chart.vatInput : payAcc, vat, Decimal.ZERO, `مالیات هزینه حمل ${label}`, meta);
    pushLine(lines, payAcc, Decimal.ZERO, amt.add(vat), `پرداخت حمل خرید ${label}`, meta);
    return { lines, summary: `سند هزینه حمل خرید ${label}` };
  }

  if (input.operation === 'purchase_incidental') {
    const amt = incidental.isPositive() ? incidental : goods;
    if (!amt.isPositive()) throw new Error('مبلغ هزینه جانبی خرید باید بزرگ‌تر از صفر باشد.');
    const payAcc = resolveChannelAccount(chart, 'bank', 'payment', input.channelAccountCode, input.channelAccountName);
    pushLine(lines, incidentalAcc, amt, Decimal.ZERO, `هزینه‌های جانبی خرید ${label}`, meta);
    if (vat.isPositive()) {
      pushLine(lines, chart.vatInput, vat, Decimal.ZERO, `مالیات هزینه‌های جانبی خرید ${label}`, meta);
    }
    pushLine(lines, payAcc, Decimal.ZERO, amt.add(vat), `پرداخت هزینه جانبی خرید ${label}`, meta);
    return { lines, summary: `سند هزینه‌های جانبی خرید ${label}` };
  }

  // Standard purchase operations: cash, credit, check, bank_card, vat, no_vat
  const grossTotal = goods.sub(discount).add(freight).add(incidental).add(vat);
  if (!grossTotal.isPositive()) throw new Error('مبلغ کل فاکتور خرید باید بزرگ‌تر از صفر باشد.');

  if (method === 'perpetual') {
    // Net goods cost + freight + incidental capitalize into inventory
    const capCost = goods.sub(discount).add(freight).add(incidental);
    pushLine(lines, mainPurchaseAcc, capCost, Decimal.ZERO, `ورود موجودی کالا — خرید ${label}`, meta);
  } else {
    pushLine(lines, mainPurchaseAcc, goods, Decimal.ZERO, `خرید کالا (ادواری) ${label}`, meta);
    if (discount.isPositive()) {
      pushLine(lines, chart.purchaseDiscounts, Decimal.ZERO, discount, `تخفیف خرید ${label}`, meta);
    }
    if (freight.isPositive()) {
      pushLine(lines, freightAcc, freight, Decimal.ZERO, `هزینه حمل خرید ${label}`, meta);
    }
    if (incidental.isPositive()) {
      pushLine(lines, incidentalAcc, incidental, Decimal.ZERO, `هزینه‌های جانبی خرید ${label}`, meta);
    }
  }
  if (vat.isPositive()) {
    pushLine(lines, chart.vatInput, vat, Decimal.ZERO, `مالیات و عوارض ارزش افزوده خرید ${label}`, meta);
  }

  const defaultChannel: PaymentChannel =
    input.operation === 'purchase_cash'
      ? 'cash'
      : input.operation === 'purchase_bank_card'
        ? 'bank'
        : input.operation === 'purchase_check'
          ? 'check'
          : 'credit';

  if (input.settlements && input.settlements.length > 0) {
    let settled = Decimal.ZERO;
    for (const s of input.settlements) {
      const a = dec(s.amount);
      if (!a.isPositive()) continue;
      settled = settled.add(a);
      const acc = resolveChannelAccount(chart, s.channel, 'payment', s.accountCode, s.accountName);
      pushLine(lines, acc, Decimal.ZERO, a, `تسویه خرید ${label}`, meta);
    }
    const remainder = grossTotal.sub(settled);
    if (remainder.isPositive()) {
      pushLine(lines, chart.accountsPayable, Decimal.ZERO, remainder, `مانده نسیه خرید ${label}`, meta);
    } else if (remainder.isNegative()) {
      throw new Error('جمع تسویه‌های خرید نمی‌تواند از مبلغ کل فاکتور بیشتر باشد.');
    }
  } else {
    const payAcc = resolveChannelAccount(
      chart,
      defaultChannel,
      'payment',
      input.channelAccountCode,
      input.channelAccountName
    );
    pushLine(lines, payAcc, Decimal.ZERO, grossTotal, `بستانکار خرید ${label}`, meta);
  }

  return { lines, summary: input.description || `سند خرید ${label} (${method === 'perpetual' ? 'دائمی' : 'ادواری'})` };
}

function buildSaleLines(
  input: SalePostingInput,
  chart: AccountingChartAccounts,
  method: InventoryAccountingMethod
): { lines: AccountingPostingLine[]; cogsLines?: AccountingPostingLine[]; deferredCogs: boolean; summary: string } {
  const meta = { contactId: input.contactId, branchId: input.branchId, warehouseId: input.warehouseId };
  const ref = input.documentNumber || input.sourceDocumentId;
  const label = input.contactName ? `${ref} - ${input.contactName}` : ref;
  const goods = dec(input.goodsAmount);
  const discount = dec(input.discountAmount);
  const vat = dec(input.vatAmount);
  const cogs = dec(input.costOfGoodsSold);
  const lines: AccountingPostingLine[] = [];
  const cogsLines: AccountingPostingLine[] = [];
  let deferredCogs = false;

  if (input.operation === 'sale_return') {
    const netReturn = goods.sub(discount);
    if (!netReturn.isPositive()) throw new Error('مبلغ برگشت از فروش باید بزرگ‌تر از صفر باشد.');
    pushLine(lines, chart.salesReturnsAndDiscounts, netReturn, Decimal.ZERO, `برگشت از فروش ${label}`, meta);
    if (vat.isPositive()) {
      pushLine(lines, chart.vatOutput, vat, Decimal.ZERO, `کاهش مالیات ارزش افزوده برگشت فروش ${label}`, meta);
    }
    pushLine(lines, chart.accountsReceivable, Decimal.ZERO, netReturn.add(vat), `کاهش مطالبات برگشت از فروش ${label}`, meta);

    if (method === 'perpetual' && cogs.isPositive()) {
      pushLine(cogsLines, chart.inventory, cogs, Decimal.ZERO, `برگشت موجودی به انبار — ${label}`, meta);
      pushLine(cogsLines, chart.cogs, Decimal.ZERO, cogs, `کاهش بهای تمام‌شده — برگشت ${label}`, meta);
      lines.push(...cogsLines);
    } else if (method === 'periodic') {
      deferredCogs = true;
    }
    return { lines, cogsLines: cogsLines.length ? cogsLines : undefined, deferredCogs, summary: `سند برگشت از فروش ${label}` };
  }

  if (input.operation === 'sale_discount' || input.operation === 'sale_post_discount') {
    const amt = discount.isPositive() ? discount : goods;
    if (!amt.isPositive()) throw new Error('مبلغ تخفیف فروش باید بزرگ‌تر از صفر باشد.');
    const desc = input.operation === 'sale_post_discount' ? `تخفیف پس از فروش ${label}` : `تخفیف فروش ${label}`;
    pushLine(lines, chart.salesReturnsAndDiscounts, amt, Decimal.ZERO, desc, meta);
    if (vat.isPositive()) {
      pushLine(lines, chart.vatOutput, vat, Decimal.ZERO, `اصلاح مالیات ${desc}`, meta);
    }
    pushLine(lines, chart.accountsReceivable, Decimal.ZERO, amt.add(vat), `کاهش مانده مشتری بابت ${desc}`, meta);
    return { lines, deferredCogs: false, summary: desc };
  }

  // Standard sales: cash, credit, pos, check, mixed, vat
  const totalAmount = goods.sub(discount).add(vat);
  if (!totalAmount.isPositive()) throw new Error('مبلغ کل فاکتور فروش باید بزرگ‌تر از صفر باشد.');

  const defaultChannel: PaymentChannel =
    input.operation === 'sale_cash'
      ? 'cash'
      : input.operation === 'sale_pos'
        ? 'pos'
        : input.operation === 'sale_check'
          ? 'check'
          : 'credit';

  if (input.settlements && input.settlements.length > 0) {
    let settled = Decimal.ZERO;
    for (const s of input.settlements) {
      const a = dec(s.amount);
      if (!a.isPositive()) continue;
      settled = settled.add(a);
      const acc = resolveChannelAccount(chart, s.channel, 'receipt', s.accountCode, s.accountName);
      pushLine(lines, acc, a, Decimal.ZERO, `دریافت بابت فروش ${label}`, meta);
    }
    const remainder = totalAmount.sub(settled);
    if (remainder.isPositive()) {
      pushLine(lines, chart.accountsReceivable, remainder, Decimal.ZERO, `مانده نسیه فروش ${label}`, meta);
    } else if (remainder.isNegative()) {
      throw new Error('جمع پرداخت‌های فاکتور فروش نمی‌تواند از مبلغ کل بیشتر باشد.');
    }
  } else {
    const recAcc = resolveChannelAccount(
      chart,
      defaultChannel,
      'receipt',
      input.channelAccountCode,
      input.channelAccountName
    );
    pushLine(lines, recAcc, totalAmount, Decimal.ZERO, `بدهکار فروش ${label}`, meta);
  }

  if (discount.isPositive()) {
    pushLine(lines, chart.salesReturnsAndDiscounts, discount, Decimal.ZERO, `تخفیف فاکتور فروش ${label}`, meta);
  }
  pushLine(lines, chart.salesRevenue, Decimal.ZERO, goods, `درآمد فروش کالا ${label}`, meta);
  if (vat.isPositive()) {
    pushLine(lines, chart.vatOutput, Decimal.ZERO, vat, `مالیات و عوارض ارزش افزوده فروش ${label}`, meta);
  }

  // COGS strictly tied to inventory accounting method
  if (method === 'perpetual' && cogs.isPositive()) {
    pushLine(cogsLines, chart.cogs, cogs, Decimal.ZERO, `بهای تمام‌شده کالای فروش‌رفته ${label}`, meta);
    pushLine(cogsLines, chart.inventory, Decimal.ZERO, cogs, `خروج موجودی کالا بابت فروش ${label}`, meta);
    lines.push(...cogsLines);
  } else if (method === 'periodic') {
    deferredCogs = true;
  }

  return {
    lines,
    cogsLines: cogsLines.length ? cogsLines : undefined,
    deferredCogs,
    summary: input.description || `سند فروش ${label} (${method === 'perpetual' ? 'دائمی' : 'ادواری'})`,
  };
}

function buildReceiptLines(
  input: ReceiptPostingInput,
  chart: AccountingChartAccounts
): { lines: AccountingPostingLine[]; summary: string } {
  const meta = { contactId: input.contactId, branchId: input.branchId, warehouseId: input.warehouseId };
  const ref = input.documentNumber || input.sourceDocumentId;
  const label = input.contactName ? `${ref} - ${input.contactName}` : ref;
  const amount = dec(input.amount);
  if (!amount.isPositive()) throw new Error('مبلغ دریافت باید بزرگ‌تر از صفر باشد.');

  const lines: AccountingPostingLine[] = [];
  let debitAcc = chart.cash;
  let creditAcc = chart.accountsReceivable;

  switch (input.operation) {
    case 'receipt_cash':
      debitAcc = resolveChannelAccount(chart, 'cash', 'receipt', input.channelAccountCode, input.channelAccountName);
      break;
    case 'receipt_bank':
      debitAcc = resolveChannelAccount(chart, 'bank', 'receipt', input.channelAccountCode, input.channelAccountName);
      break;
    case 'receipt_pos':
      debitAcc = resolveChannelAccount(chart, 'pos', 'receipt', input.channelAccountCode, input.channelAccountName);
      break;
    case 'receipt_check':
      debitAcc = resolveChannelAccount(chart, 'check', 'receipt', input.channelAccountCode, input.channelAccountName);
      break;
    case 'check_cleared':
      debitAcc = resolveChannelAccount(chart, 'bank', 'receipt', input.channelAccountCode, input.channelAccountName);
      creditAcc = chart.notesReceivable;
      break;
    case 'check_bounced':
      debitAcc = chart.accountsReceivable;
      creditAcc = chart.notesReceivable;
      break;
    case 'receipt_advance':
      debitAcc = resolveChannelAccount(chart, 'bank', 'receipt', input.channelAccountCode, input.channelAccountName);
      creditAcc = chart.customerAdvances;
      break;
    case 'receipt_customer':
    case 'receipt_contact':
      debitAcc = resolveChannelAccount(chart, 'bank', 'receipt', input.channelAccountCode, input.channelAccountName);
      creditAcc = chart.accountsReceivable;
      break;
  }

  if (input.targetAccountCode && input.targetAccountName) {
    creditAcc = { code: input.targetAccountCode, name: input.targetAccountName };
  }

  // CRITICAL ACCOUNTING RULE: Collecting prior receivables MUST NEVER re-credit revenue (4xxx)
  if (input.isPriorReceivableSettlement !== false && input.operation !== 'receipt_advance') {
    if (creditAcc.code.startsWith('4')) {
      throw new Error('خطای کنترل حسابداری: دریافت وجه بابت مطالبات قبلی نباید مجدداً حساب درآمد (۴xxx) را بستانکار کند.');
    }
  }

  pushLine(lines, debitAcc, amount, Decimal.ZERO, `دریافت ${label}`, meta);
  pushLine(lines, creditAcc, Decimal.ZERO, amount, `تسویه طرف‌حساب ${label}`, meta);
  return { lines, summary: input.description || `سند دریافت (${input.operation}) ${label}` };
}

function buildPaymentLines(
  input: PaymentPostingInput,
  chart: AccountingChartAccounts
): { lines: AccountingPostingLine[]; summary: string } {
  const meta = { contactId: input.contactId, branchId: input.branchId, warehouseId: input.warehouseId };
  const ref = input.documentNumber || input.sourceDocumentId;
  const label = input.contactName ? `${ref} - ${input.contactName}` : ref;
  const amount = dec(input.amount);
  const interest = dec(input.interestAmount);
  if (!amount.isPositive()) throw new Error('مبلغ پرداخت باید بزرگ‌تر از صفر باشد.');

  const lines: AccountingPostingLine[] = [];
  let creditAcc = resolveChannelAccount(chart, 'bank', 'payment', input.channelAccountCode, input.channelAccountName);
  let debitAcc = chart.accountsPayable;

  switch (input.operation) {
    case 'payment_cash':
      creditAcc = resolveChannelAccount(chart, 'cash', 'payment', input.channelAccountCode, input.channelAccountName);
      break;
    case 'payment_bank':
    case 'payment_supplier':
    case 'debt_settlement':
      creditAcc = resolveChannelAccount(chart, 'bank', 'payment', input.channelAccountCode, input.channelAccountName);
      break;
    case 'check_issued':
      creditAcc = resolveChannelAccount(chart, 'check', 'payment', input.channelAccountCode, input.channelAccountName);
      break;
    case 'payment_prepayment':
      debitAcc = chart.supplierPrepayments;
      break;
    case 'payment_expense':
      debitAcc = input.expenseAccountCode && input.expenseAccountName
        ? { code: input.expenseAccountCode, name: input.expenseAccountName }
        : chart.operatingExpense;
      break;
    case 'payment_payroll':
      debitAcc = input.isPriorPayableSettlement ? chart.payrollPayable : chart.payrollExpense;
      break;
    case 'payment_installment':
      debitAcc = chart.loansPayable;
      break;
    case 'fund_transfer':
      debitAcc =
        input.toAccountCode && input.toAccountName
          ? { code: input.toAccountCode, name: input.toAccountName }
          : chart.bank;
      creditAcc =
        input.fromAccountCode && input.fromAccountName
          ? { code: input.fromAccountCode, name: input.fromAccountName }
          : chart.cash;
      if (
        debitAcc.code.startsWith('4') ||
        debitAcc.code.startsWith('5') ||
        debitAcc.code.startsWith('6') ||
        creditAcc.code.startsWith('4') ||
        creditAcc.code.startsWith('5') ||
        creditAcc.code.startsWith('6')
      ) {
        throw new Error(
          'خطای کنترل حسابداری: انتقال بین صندوق و بانک نباید حساب‌های درآمد یا هزینه را درگیر کند.'
        );
      }
      if (debitAcc.code === creditAcc.code) {
        throw new Error('حساب مبدأ و مقصد در انتقال بین صندوق و بانک نمی‌توانند یکسان باشند.');
      }
      break;
  }

  // CRITICAL ACCOUNTING RULE: Settling prior payables MUST NEVER re-debit expense (5xxx/6xxx)
  if (
    input.isPriorPayableSettlement === true ||
    input.operation === 'debt_settlement' ||
    input.operation === 'payment_supplier'
  ) {
    const requestedExpCode = input.expenseAccountCode?.trim() ?? '';
    if (
      debitAcc.code.startsWith('5') ||
      debitAcc.code.startsWith('6') ||
      requestedExpCode.startsWith('5') ||
      requestedExpCode.startsWith('6')
    ) {
      throw new Error('خطای کنترل حسابداری: پرداخت بابت بدهی قبلی نباید مجدداً حساب هزینه (۵xxx یا ۶xxx) را بدهکار کند.');
    }
  }

  pushLine(lines, debitAcc, amount, Decimal.ZERO, `پرداخت ${label}`, meta);
  if (interest.isPositive() && input.operation === 'payment_installment') {
    pushLine(lines, chart.interestExpense, interest, Decimal.ZERO, `سود و کارمزد قسط ${label}`, meta);
  }
  pushLine(lines, creditAcc, Decimal.ZERO, amount.add(input.operation === 'payment_installment' ? interest : Decimal.ZERO), `خروج وجه / صدور چک ${label}`, meta);
  return { lines, summary: input.description || `سند پرداخت (${input.operation}) ${label}` };
}

function buildContactLines(
  input: ContactPostingInput,
  chart: AccountingChartAccounts
): { lines: AccountingPostingLine[]; summary: string } {
  const meta = { contactId: input.contactId, branchId: input.branchId };
  const ref = input.documentNumber || input.sourceDocumentId;
  const label = input.contactName ? `${ref} - ${input.contactName}` : ref;
  const amount = dec(input.amount);
  if (!amount.isPositive()) throw new Error('مبلغ عملیات شخص باید بزرگ‌تر از صفر باشد.');
  const lines: AccountingPostingLine[] = [];

  switch (input.operation) {
    case 'contact_opening_balance':
      if ((input.direction ?? 'debit') === 'debit') {
        pushLine(lines, chart.accountsReceivable, amount, Decimal.ZERO, `افتتاحیه بدهکار شخص ${label}`, meta);
        pushLine(lines, chart.openingEquity, Decimal.ZERO, amount, `تراز افتتاحیه ${label}`, meta);
      } else {
        pushLine(lines, chart.openingEquity, amount, Decimal.ZERO, `تراز افتتاحیه ${label}`, meta);
        pushLine(lines, chart.accountsPayable, Decimal.ZERO, amount, `افتتاحیه بستانکار شخص ${label}`, meta);
      }
      break;
    case 'contact_advance_applied':
      pushLine(lines, chart.customerAdvances, amount, Decimal.ZERO, `اعمال پیش‌دریافت مشتری ${label}`, meta);
      pushLine(lines, chart.accountsReceivable, Decimal.ZERO, amount, `تهاتر پیش‌دریافت با مطالبات ${label}`, meta);
      break;
    case 'contact_prepayment_applied':
      pushLine(lines, chart.accountsPayable, amount, Decimal.ZERO, `اعمال پیش‌پرداخت تأمین‌کننده ${label}`, meta);
      pushLine(lines, chart.supplierPrepayments, Decimal.ZERO, amount, `تهاتر پیش‌پرداخت با بدهی ${label}`, meta);
      break;
    case 'contact_settlement': {
      const counter = input.counterAccountCode && input.counterAccountName
        ? { code: input.counterAccountCode, name: input.counterAccountName }
        : chart.bank;
      if ((input.direction ?? 'credit') === 'credit') {
        pushLine(lines, counter, amount, Decimal.ZERO, `تسویه حساب شخص ${label}`, meta);
        pushLine(lines, chart.accountsReceivable, Decimal.ZERO, amount, `تسویه مطالبات ${label}`, meta);
      } else {
        pushLine(lines, chart.accountsPayable, amount, Decimal.ZERO, `تسویه بدهی شخص ${label}`, meta);
        pushLine(lines, counter, Decimal.ZERO, amount, `پرداخت تسویه ${label}`, meta);
      }
      break;
    }
  }

  return { lines, summary: input.description || `سند حساب اشخاص (${input.operation}) ${label}` };
}

function buildInventoryLines(
  input: InventoryPostingInput,
  chart: AccountingChartAccounts
): { lines: AccountingPostingLine[]; summary: string } {
  const ref = input.documentNumber || input.sourceDocumentId;
  const lines: AccountingPostingLine[] = [];
  const rawAmt = input.operation === 'inv_stocktaking' && input.varianceAmount !== undefined
    ? dec(input.varianceAmount)
    : dec(input.amount);
  const absAmt = rawAmt.abs();
  if (!absAmt.isPositive()) throw new Error('ارزش ریالی سند انبار باید بزرگ‌تر از صفر باشد.');

  const counter = input.counterAccountCode && input.counterAccountName
    ? { code: input.counterAccountCode, name: input.counterAccountName }
    : undefined;
  const meta = { branchId: input.branchId, warehouseId: input.warehouseId };

  switch (input.operation) {
    case 'inv_receipt':
      pushLine(lines, chart.inventory, absAmt, Decimal.ZERO, `رسید انبار ${ref}`, meta);
      pushLine(lines, counter ?? chart.accountsPayable, Decimal.ZERO, absAmt, `طرف حساب رسید انبار ${ref}`, meta);
      break;
    case 'inv_issue':
      pushLine(lines, counter ?? chart.cogs, absAmt, Decimal.ZERO, `حواله انبار ${ref}`, meta);
      pushLine(lines, chart.inventory, Decimal.ZERO, absAmt, `خروج موجودی انبار ${ref}`, meta);
      break;
    case 'inv_transfer':
      pushLine(lines, chart.inventory, absAmt, Decimal.ZERO, `ورود انتقال بین انبارها ${ref}`, { branchId: input.branchId, warehouseId: input.toWarehouseId });
      pushLine(lines, chart.inventory, Decimal.ZERO, absAmt, `خروج انتقال بین انبارها ${ref}`, { branchId: input.branchId, warehouseId: input.fromWarehouseId });
      break;
    case 'inv_return_in':
      pushLine(lines, chart.inventory, absAmt, Decimal.ZERO, `برگشت ورود به انبار ${ref}`, meta);
      pushLine(lines, counter ?? chart.cogs, Decimal.ZERO, absAmt, `اصلاح بها بابت برگشت ورود ${ref}`, meta);
      break;
    case 'inv_return_out':
      pushLine(lines, counter ?? chart.accountsPayable, absAmt, Decimal.ZERO, `برگشت خروج از انبار ${ref}`, meta);
      pushLine(lines, chart.inventory, Decimal.ZERO, absAmt, `کاهش موجودی بابت برگشت خروج ${ref}`, meta);
      break;
    case 'inv_shortage':
      pushLine(lines, chart.inventoryShortageLoss, absAmt, Decimal.ZERO, `هزینه کسری انبار ${ref}`, meta);
      pushLine(lines, chart.inventory, Decimal.ZERO, absAmt, `کاهش موجودی بابت کسری ${ref}`, meta);
      break;
    case 'inv_waste':
      pushLine(lines, chart.inventoryWasteLoss, absAmt, Decimal.ZERO, `هزینه ضایعات انبار ${ref}`, meta);
      pushLine(lines, chart.inventory, Decimal.ZERO, absAmt, `کاهش موجودی بابت ضایعات ${ref}`, meta);
      break;
    case 'inv_surplus':
      pushLine(lines, chart.inventory, absAmt, Decimal.ZERO, `اضافات انبار ${ref}`, meta);
      pushLine(lines, chart.inventorySurplusGain, Decimal.ZERO, absAmt, `درآمد اضافات انبار ${ref}`, meta);
      break;
    case 'inv_adjustment':
      if (rawAmt.isNegative()) {
        pushLine(lines, counter ?? chart.inventoryShortageLoss, absAmt, Decimal.ZERO, `اصلاح کاهشی موجودی ${ref}`, meta);
        pushLine(lines, chart.inventory, Decimal.ZERO, absAmt, `کاهش موجودی ${ref}`, meta);
      } else {
        pushLine(lines, chart.inventory, absAmt, Decimal.ZERO, `اصلاح افزایشی موجودی ${ref}`, meta);
        pushLine(lines, counter ?? chart.inventorySurplusGain, Decimal.ZERO, absAmt, `طرف حساب اصلاح افزایشی ${ref}`, meta);
      }
      break;
    case 'inv_stocktaking':
      if (rawAmt.isPositive()) {
        pushLine(lines, chart.inventory, absAmt, Decimal.ZERO, `اضافه انبارگردانی ${ref}`, meta);
        pushLine(lines, chart.inventorySurplusGain, Decimal.ZERO, absAmt, `درآمد اضافه انبارگردانی ${ref}`, meta);
      } else {
        pushLine(lines, chart.inventoryShortageLoss, absAmt, Decimal.ZERO, `کسری انبارگردانی ${ref}`, meta);
        pushLine(lines, chart.inventory, Decimal.ZERO, absAmt, `کاهش موجودی انبارگردانی ${ref}`, meta);
      }
      break;
  }

  return { lines, summary: input.description || `سند انبار (${input.operation}) ${ref}` };
}

/**
 * Pure Decimal double-entry journal builder for ALL 6 accounting modules.
 * Guarantees balanced entries via `assertJournalBalanced`.
 */
export function buildAccountingEntry(input: AccountingPostingInput): BuiltAccountingEntry {
  const chart = resolveChart(input.customAccounts);
  const method: InventoryAccountingMethod = input.inventoryMethod ?? 'perpetual';
  const ruleVersion = input.ruleVersion || ACCOUNTING_RULE_VERSION;

  let lines: AccountingPostingLine[] = [];
  let summary = '';
  let cogsLines: AccountingPostingLine[] | undefined;
  let deferredCogsForPeriodEnd = false;

  switch (input.sourceModule) {
    case 'purchases': {
      const res = buildPurchaseLines(input, chart, method);
      lines = res.lines;
      summary = res.summary;
      break;
    }
    case 'sales': {
      const res = buildSaleLines(input, chart, method);
      lines = res.lines;
      cogsLines = res.cogsLines;
      deferredCogsForPeriodEnd = res.deferredCogs;
      summary = res.summary;
      break;
    }
    case 'receipts': {
      const res = buildReceiptLines(input, chart);
      lines = res.lines;
      summary = res.summary;
      break;
    }
    case 'payments': {
      const res = buildPaymentLines(input, chart);
      lines = res.lines;
      summary = res.summary;
      break;
    }
    case 'contacts': {
      const res = buildContactLines(input, chart);
      lines = res.lines;
      summary = res.summary;
      break;
    }
    case 'inventory': {
      const res = buildInventoryLines(input, chart);
      lines = res.lines;
      summary = res.summary;
      break;
    }
  }

  const check = assertJournalBalanced(
    lines.map((l) => ({
      accountCode: l.accountCode,
      accountName: l.accountName,
      debit: l.debit,
      credit: l.credit,
      description: l.description,
    }))
  );
  if (!check.ok) {
    throw new Error(check.error || 'سند حسابداری تولیدشده تراز نیست.');
  }

  if (Array.isArray(input.inactiveAccountCodes) && input.inactiveAccountCodes.length > 0) {
    const inactiveSet = new Set(input.inactiveAccountCodes.map((c) => c.trim()));
    const hit = lines.find((l) => inactiveSet.has(l.accountCode.trim()));
    if (hit) {
      throw new Error(`خطای کنترل حسابداری: استفاده از حساب غیرفعال «${hit.accountCode} - ${hit.accountName}» مجاز نیست.`);
    }
  }

  return {
    sourceModule: input.sourceModule,
    sourceDocumentId: input.sourceDocumentId,
    operation: input.operation,
    ruleVersion,
    inventoryMethod: method,
    summary,
    lines,
    totalDebit: check.totalDebit,
    totalCredit: check.totalCredit,
    cogsLines,
    deferredCogsForPeriodEnd,
  };
}

/**
 * Period-end COGS closing entry for the Periodic (ادواری) inventory method:
 * COGS = BeginningInventory + NetPurchases - EndingInventory
 */
export function buildPeriodicCogsClosingEntry(params: {
  periodCode: string;
  beginningInventory: string | number;
  netPurchases: string | number;
  endingInventory: string | number;
  customAccounts?: Partial<AccountingChartAccounts>;
}): { cogsAmount: string; lines: AccountingPostingLine[] } {
  const chart = resolveChart(params.customAccounts);
  const beg = dec(params.beginningInventory);
  const pur = dec(params.netPurchases);
  const end = dec(params.endingInventory);
  const cogs = beg.add(pur).sub(end);
  const lines: AccountingPostingLine[] = [];

  if (end.isPositive()) {
    pushLine(lines, chart.inventory, end, Decimal.ZERO, `ثبت موجودی پایان دوره ${params.periodCode}`, {});
  }
  if (cogs.isPositive()) {
    pushLine(lines, chart.cogs, cogs, Decimal.ZERO, `بهای تمام‌شده دوره ${params.periodCode} (ادواری)`, {});
  }
  if (beg.isPositive()) {
    pushLine(lines, chart.inventory, Decimal.ZERO, beg, `بستن موجودی اول دوره ${params.periodCode}`, {});
  }
  if (pur.isPositive()) {
    pushLine(lines, chart.purchases, Decimal.ZERO, pur, `بستن حساب خرید دوره ${params.periodCode}`, {});
  }

  const check = assertJournalBalanced(lines);
  if (!check.ok) {
    throw new Error(check.error || 'سند بستن بهای تمام‌شده ادواری تراز نیست.');
  }
  return { cogsAmount: cogs.toSQLDecimal19_0(), lines };
}

/**
 * Builds mirror reversing lines (swapping debit & credit) for any posted entry.
 */
export function buildReversingLines(lines: AccountingPostingLine[], reason: string): AccountingPostingLine[] {
  return lines.map((l) => ({
    ...l,
    debit: l.credit,
    credit: l.debit,
    description: `معکوس: ${reason} — ${l.description}`,
  }));
}
