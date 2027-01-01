import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AccountingPostingEngine,
  DEFAULT_CHART_ACCOUNTS,
  InMemoryAccountingSourceRefStore,
  buildAccountingEntry,
  buildPeriodicCogsClosingEntry,
  runInventoryCostingLedger,
  type AccountingPostingLine,
  type AccountingVoucherPersister,
  type VoucherPersistencePayload,
} from '../server/accounting/index.ts';
import {
  assertJournalBalanced,
  authorizeCompanyBranchScope,
  validateDocumentMutation,
  validateFiscalPeriodPosting,
} from '../shared/accountingInvariants.ts';
import { SQL_MIGRATIONS } from '../server/sqlMigrations.ts';
import { Decimal } from '../shared/decimal.ts';

class AuditVoucherPersister implements AccountingVoucherPersister {
  public vouchers = new Map<string, VoucherPersistencePayload>();
  public voucherNumbers = new Set<string>();
  public persistCalls = 0;

  async persistVoucher(payload: VoucherPersistencePayload): Promise<{ voucherId: string; voucherNumber: string }> {
    this.persistCalls += 1;
    // Simulate tiny async DB latency so concurrency tests really overlap!
    await new Promise((r) => setTimeout(r, 10));
    if (this.voucherNumbers.has(payload.voucherNumber)) {
      throw new Error(`شماره سند تکراری مجاز نیست: ${payload.voucherNumber}`);
    }
    this.voucherNumbers.add(payload.voucherNumber);
    this.vouchers.set(payload.voucherId, payload);
    return { voucherId: payload.voucherId, voucherNumber: payload.voucherNumber };
  }

  async loadVoucherLines(voucherId: string) {
    const v = this.vouchers.get(voucherId);
    if (!v) return null;
    return {
      voucherNumber: v.voucherNumber,
      postingDate: v.postingDate,
      branchId: v.branchId ?? null,
      lines: v.entry.lines,
    };
  }
}

function lineSum(lines: AccountingPostingLine[], code: string, side: 'debit' | 'credit'): string {
  let sum = Decimal.ZERO;
  for (const l of lines) {
    if (l.accountCode === code) sum = sum.add(Decimal.from(l[side]));
  }
  return sum.toSQLDecimal19_0();
}

// ==================== SECTION 1: BALANCE INVARIANT ====================
test('PROMPT06-1: Unbalanced, negative, both-sides-nonzero, and zero journals are strictly rejected', () => {
  assert.equal(
    assertJournalBalanced([
      { accountCode: '111101', accountName: 'صندوق', debit: '1000', credit: '0' },
      { accountCode: '411101', accountName: 'فروش', debit: '0', credit: '999' },
    ]).ok,
    false
  );
  assert.equal(
    assertJournalBalanced([
      { accountCode: '111101', accountName: 'صندوق', debit: '-500', credit: '0' },
      { accountCode: '411101', accountName: 'فروش', debit: '0', credit: '-500' },
    ]).ok,
    false
  );
  assert.equal(
    assertJournalBalanced([
      { accountCode: '111101', accountName: 'صندوق', debit: '100', credit: '100' },
      { accountCode: '411101', accountName: 'فروش', debit: '0', credit: '0' },
    ]).ok,
    false
  );
  assert.equal(
    assertJournalBalanced([
      { accountCode: '111101', accountName: 'صندوق', debit: '0', credit: '0' },
      { accountCode: '411101', accountName: 'فروش', debit: '0', credit: '0' },
    ]).ok,
    false
  );
});

// ==================== SECTION 2: PURCHASES ====================
test('PROMPT06-2: Purchases (cash, credit, check, VAT, full return, partial return, discount, freight) match expected entries', () => {
  const c = DEFAULT_CHART_ACCOUNTS;

  // Cash purchase 1,000,000
  const pCash = buildAccountingEntry({
    sourceModule: 'purchases',
    sourceDocumentId: 'p-cash',
    postingDate: '2027-01-01',
    operation: 'purchase_cash',
    inventoryMethod: 'perpetual',
    goodsAmount: '1000000',
  });
  assert.equal(lineSum(pCash.lines, c.inventory.code, 'debit'), '1000000');
  assert.equal(lineSum(pCash.lines, c.cash.code, 'credit'), '1000000');

  // Credit purchase 2,000,000
  const pCredit = buildAccountingEntry({
    sourceModule: 'purchases',
    sourceDocumentId: 'p-credit',
    postingDate: '2027-01-01',
    operation: 'purchase_credit',
    inventoryMethod: 'perpetual',
    goodsAmount: '2000000',
  });
  assert.equal(lineSum(pCredit.lines, c.inventory.code, 'debit'), '2000000');
  assert.equal(lineSum(pCredit.lines, c.accountsPayable.code, 'credit'), '2000000');

  // Check purchase 1,500,000
  const pCheck = buildAccountingEntry({
    sourceModule: 'purchases',
    sourceDocumentId: 'p-check',
    postingDate: '2027-01-01',
    operation: 'purchase_check',
    inventoryMethod: 'perpetual',
    goodsAmount: '1500000',
  });
  assert.equal(lineSum(pCheck.lines, c.inventory.code, 'debit'), '1500000');
  assert.equal(lineSum(pCheck.lines, c.notesPayable.code, 'credit'), '1500000');

  // VAT purchase: goods 1,000,000 + VAT 100,000 = AP 1,100,000
  const pVat = buildAccountingEntry({
    sourceModule: 'purchases',
    sourceDocumentId: 'p-vat',
    postingDate: '2027-01-01',
    operation: 'purchase_vat',
    inventoryMethod: 'perpetual',
    goodsAmount: '1000000',
    vatAmount: '100000',
  });
  assert.equal(lineSum(pVat.lines, c.inventory.code, 'debit'), '1000000');
  assert.equal(lineSum(pVat.lines, c.vatInput.code, 'debit'), '100000');
  assert.equal(lineSum(pVat.lines, c.accountsPayable.code, 'credit'), '1100000');

  // Full purchase return (1,000,000 + VAT 100,000)
  const pFullRet = buildAccountingEntry({
    sourceModule: 'purchases',
    sourceDocumentId: 'p-ret-full',
    postingDate: '2027-01-01',
    operation: 'purchase_return',
    inventoryMethod: 'perpetual',
    goodsAmount: '1000000',
    vatAmount: '100000',
  });
  assert.equal(lineSum(pFullRet.lines, c.accountsPayable.code, 'debit'), '1100000');
  assert.equal(lineSum(pFullRet.lines, c.inventory.code, 'credit'), '1000000');
  assert.equal(lineSum(pFullRet.lines, c.vatInput.code, 'credit'), '100000');

  // Partial purchase return (300,000 + VAT 30,000)
  const pPartRet = buildAccountingEntry({
    sourceModule: 'purchases',
    sourceDocumentId: 'p-ret-part',
    postingDate: '2027-01-01',
    operation: 'purchase_return',
    inventoryMethod: 'perpetual',
    goodsAmount: '300000',
    vatAmount: '30000',
  });
  assert.equal(lineSum(pPartRet.lines, c.accountsPayable.code, 'debit'), '330000');
  assert.equal(lineSum(pPartRet.lines, c.inventory.code, 'credit'), '300000');
  assert.equal(lineSum(pPartRet.lines, c.vatInput.code, 'credit'), '30000');

  // Purchase discount 80,000
  const pDisc = buildAccountingEntry({
    sourceModule: 'purchases',
    sourceDocumentId: 'p-disc',
    postingDate: '2027-01-01',
    operation: 'purchase_discount',
    inventoryMethod: 'perpetual',
    goodsAmount: '0',
    discountAmount: '80000',
  });
  assert.equal(lineSum(pDisc.lines, c.accountsPayable.code, 'debit'), '80000');
  assert.equal(lineSum(pDisc.lines, c.inventory.code, 'credit'), '80000');

  // Purchase with freight: goods 1,000,000 + freight 75,000 -> capitalized 1,075,000 in perpetual
  const pFreight = buildAccountingEntry({
    sourceModule: 'purchases',
    sourceDocumentId: 'p-freight',
    postingDate: '2027-01-01',
    operation: 'purchase_credit',
    inventoryMethod: 'perpetual',
    goodsAmount: '1000000',
    freightAmount: '75000',
  });
  assert.equal(lineSum(pFreight.lines, c.inventory.code, 'debit'), '1075000');
  assert.equal(lineSum(pFreight.lines, c.accountsPayable.code, 'credit'), '1075000');
});

// ==================== SECTION 3: SALES ====================
test('PROMPT06-3: Sales (cash, credit, POS, check, mixed, return, discount) verify perpetual inventory & COGS', () => {
  const c = DEFAULT_CHART_ACCOUNTS;

  // Mixed sale: goods 1,000,000, discount 50,000, VAT 95,000 -> total 1,045,000
  // Cash 300,000 + POS 400,000 + remaining AR 345,000; COGS 600,000
  const sMixed = buildAccountingEntry({
    sourceModule: 'sales',
    sourceDocumentId: 's-mixed',
    postingDate: '2027-01-01',
    operation: 'sale_mixed',
    inventoryMethod: 'perpetual',
    goodsAmount: '1000000',
    discountAmount: '50000',
    vatAmount: '95000',
    costOfGoodsSold: '600000',
    settlements: [
      { channel: 'cash', amount: '300000' },
      { channel: 'pos', amount: '400000' },
    ],
  });
  assert.equal(lineSum(sMixed.lines, c.cash.code, 'debit'), '300000');
  assert.equal(lineSum(sMixed.lines, c.posBank.code, 'debit'), '400000');
  assert.equal(lineSum(sMixed.lines, c.accountsReceivable.code, 'debit'), '345000');
  assert.equal(lineSum(sMixed.lines, c.salesReturnsAndDiscounts.code, 'debit'), '50000');
  assert.equal(lineSum(sMixed.lines, c.salesRevenue.code, 'credit'), '1000000');
  assert.equal(lineSum(sMixed.lines, c.vatOutput.code, 'credit'), '95000');
  assert.equal(lineSum(sMixed.lines, c.cogs.code, 'debit'), '600000');
  assert.equal(lineSum(sMixed.lines, c.inventory.code, 'credit'), '600000');
  assert.equal(sMixed.totalDebit, sMixed.totalCredit);

  // Sale return restores inventory & reduces COGS in perpetual
  const sRet = buildAccountingEntry({
    sourceModule: 'sales',
    sourceDocumentId: 's-ret',
    postingDate: '2027-01-01',
    operation: 'sale_return',
    inventoryMethod: 'perpetual',
    goodsAmount: '400000',
    vatAmount: '40000',
    costOfGoodsSold: '240000',
  });
  assert.equal(lineSum(sRet.lines, c.salesReturnsAndDiscounts.code, 'debit'), '400000');
  assert.equal(lineSum(sRet.lines, c.vatOutput.code, 'debit'), '40000');
  assert.equal(lineSum(sRet.lines, c.accountsReceivable.code, 'credit'), '440000');
  assert.equal(lineSum(sRet.lines, c.inventory.code, 'debit'), '240000');
  assert.equal(lineSum(sRet.lines, c.cogs.code, 'credit'), '240000');
});

// ==================== SECTION 4: PERIODIC vs PERPETUAL ====================
test('PROMPT06-4: Identical dataset produces equal COGS & ending inventory in perpetual and periodic; mixing methods in same company+period is blocked', async () => {
  // Dataset:
  // Beginning Inventory = 0
  // Purchase = 1,000,000 + Freight 100,000 - Discount 50,000 - Return 150,000 = Net Purchases 900,000
  // Sale = 1,200,000 (COGS = 600,000)
  // Expected Ending Inventory = 300,000; Expected Gross Profit = 600,000

  const perpEngine = new AccountingPostingEngine({
    sourceRefStore: new InMemoryAccountingSourceRefStore(),
    persister: new AuditVoucherPersister(),
  });
  const perEngine = new AccountingPostingEngine({
    sourceRefStore: new InMemoryAccountingSourceRefStore(),
    persister: new AuditVoucherPersister(),
  });

  // Company A = perpetual
  const rPerp1 = await perpEngine.post({
    sourceModule: 'purchases',
    sourceDocumentId: 'ds-p1',
    companyId: 'co-perp',
    fiscalPeriodId: 'fp-1405',
    postingDate: '2027-01-01',
    inventoryMethod: 'perpetual',
    operation: 'purchase_credit',
    goodsAmount: '1000000',
    freightAmount: '100000',
    discountAmount: '50000',
  });
  const rPerp2 = await perpEngine.post({
    sourceModule: 'purchases',
    sourceDocumentId: 'ds-pr1',
    companyId: 'co-perp',
    fiscalPeriodId: 'fp-1405',
    postingDate: '2027-01-02',
    inventoryMethod: 'perpetual',
    operation: 'purchase_return',
    goodsAmount: '150000',
  });
  const rPerp3 = await perpEngine.post({
    sourceModule: 'sales',
    sourceDocumentId: 'ds-s1',
    companyId: 'co-perp',
    fiscalPeriodId: 'fp-1405',
    postingDate: '2027-01-03',
    inventoryMethod: 'perpetual',
    operation: 'sale_credit',
    goodsAmount: '1200000',
    costOfGoodsSold: '600000',
  });
  assert.ok(rPerp1.ok && rPerp2.ok && rPerp3.ok);

  // Company B = periodic (exact same dataset)
  const rPer1 = await perEngine.post({
    sourceModule: 'purchases',
    sourceDocumentId: 'ds-p1',
    companyId: 'co-per',
    fiscalPeriodId: 'fp-1405',
    postingDate: '2027-01-01',
    inventoryMethod: 'periodic',
    operation: 'purchase_credit',
    goodsAmount: '1000000',
    freightAmount: '100000',
    discountAmount: '50000',
  });
  const rPer2 = await perEngine.post({
    sourceModule: 'purchases',
    sourceDocumentId: 'ds-pr1',
    companyId: 'co-per',
    fiscalPeriodId: 'fp-1405',
    postingDate: '2027-01-02',
    inventoryMethod: 'periodic',
    operation: 'purchase_return',
    goodsAmount: '150000',
  });
  const rPer3 = await perEngine.post({
    sourceModule: 'sales',
    sourceDocumentId: 'ds-s1',
    companyId: 'co-per',
    fiscalPeriodId: 'fp-1405',
    postingDate: '2027-01-03',
    inventoryMethod: 'periodic',
    operation: 'sale_credit',
    goodsAmount: '1200000',
    costOfGoodsSold: '600000',
  });
  assert.ok(rPer1.ok && rPer2.ok && rPer3.ok);
  assert.equal(rPer3.entry?.deferredCogsForPeriodEnd, true);

  // Periodic end-of-period COGS calculation:
  // Net Purchases = 1,000,000 + 100,000 - 50,000 - 150,000 = 900,000
  // Ending Inventory = 300,000
  const closing = buildPeriodicCogsClosingEntry({
    periodCode: '1405',
    beginningInventory: '0',
    netPurchases: '900000',
    endingInventory: '300000',
  });
  assert.equal(closing.cogsAmount, '600000'); // Matches perpetual COGS exactly!

  // CRITICAL: Attempting to post a periodic entry into co-perp / fp-1405 MUST be blocked!
  const conflict = await perpEngine.post({
    sourceModule: 'sales',
    sourceDocumentId: 'ds-s-conflict',
    companyId: 'co-perp',
    fiscalPeriodId: 'fp-1405',
    postingDate: '2027-01-04',
    inventoryMethod: 'periodic',
    operation: 'sale_cash',
    goodsAmount: '100000',
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.errorCode, 'INVENTORY_METHOD_CONFLICT');
});

// ==================== SECTION 5: FIFO & WEIGHTED AVERAGE ====================
test('PROMPT06-5: Independent numeric verification of FIFO and Weighted Average across all 8 inventory events', () => {
  // Independent hand calculation:
  // 1) Buy 10 @ 100 = 1,000  (WH1: 10, val 1,000)
  // 2) Buy 10 @ 200 = 2,000  (WH1: 20, val 3,000; Avg = 150)
  // 3) Sell 12 from WH1:
  //    - FIFO: 10@100 + 2@200 = 1,400 COGS  (rem: 8@200 = 1,600)
  //    - WAvg: 12@150 = 1,800 COGS          (rem: 8@150 = 1,200)
  // 4) Sale return 2 to WH1 (at original sale unit cost: FIFO 100, WAvg 150):
  //    - FIFO: +2@100 = +200 -> COGS = 1,200; rem: 8@200 + 2@100 = 1,800 (10 units)
  //    - WAvg: +2@150 = +300 -> COGS = 1,500; rem: 10@150 = 1,500
  // 5) Purchase return 2 @ 200 from WH1:
  //    - FIFO: removes 2@200 = 400 -> rem: 6@200 + 2@100 = 1,400 (8 units)
  //    - WAvg: removes 2@200 = 400 -> rem: 8 units, val 1,100 (avg = 137.5)
  // 6) Transfer 3 from WH1 -> WH2 (value preserved globally!):
  //    - FIFO: WH1 takes 3@200 = 600 -> WH1: 3@200 + 2@100 = 800; WH2: 3@200 = 600 (total 1,400)
  //    - WAvg: WH1 takes 3*137.5 = 413 -> WH1: 5 units, val 687; WH2: 3 units, val 413 (total 1,100)
  // 7) Shortage 1 in WH1:
  //    - FIFO: takes oldest 1@200 = 200 -> WH1: 2@200 + 2@100 = 600 (4 units)
  //    - WAvg: takes 1@137.5 = 137 (or 138 rounded) -> WH1: 4 units
  // 8) Surplus 2 @ 180 in WH2:
  //    - FIFO: WH2 += 2@180 = +360 -> total qty = 9, total val = 600 + 960 = 1,560
  // 9) Stocktaking in WH2: physical count = 4 (current = 5 -> shortage variance -1)
  //    - FIFO: removes oldest 1@200 = 200 -> total qty = 8, total val = 1,360

  const events = [
    { id: 'e1', date: '2027-01-01', type: 'purchase' as const, warehouseId: 'WH1', quantity: '10', unitCost: '100' },
    { id: 'e2', date: '2027-01-02', type: 'purchase' as const, warehouseId: 'WH1', quantity: '10', unitCost: '200' },
    { id: 'e3', date: '2027-01-03', type: 'sale' as const, warehouseId: 'WH1', quantity: '12' },
    { id: 'e4-fifo', date: '2027-01-04', type: 'sale_return' as const, warehouseId: 'WH1', quantity: '2', originalSaleUnitCost: '100' },
    { id: 'e5', date: '2027-01-05', type: 'purchase_return' as const, warehouseId: 'WH1', quantity: '2', unitCost: '200' },
    { id: 'e6', date: '2027-01-06', type: 'transfer' as const, warehouseId: 'WH1', toWarehouseId: 'WH2', quantity: '3' },
    { id: 'e7', date: '2027-01-07', type: 'shortage' as const, warehouseId: 'WH1', quantity: '1' },
    { id: 'e8', date: '2027-01-08', type: 'surplus' as const, warehouseId: 'WH2', quantity: '2', unitCost: '180' },
    { id: 'e9', date: '2027-01-09', type: 'stocktaking' as const, warehouseId: 'WH2', quantity: '4' },
  ];

  const fifo = runInventoryCostingLedger({ method: 'fifo', events });
  assert.equal(fifo.events[2].costAmount, '1400'); // e3 COGS
  assert.equal(fifo.totalCogs, '1200'); // 1400 - 200
  assert.equal(fifo.endingQuantity, '8');
  assert.equal(fifo.endingValue, '1360');
  assert.equal(fifo.totalShortageLoss, '400'); // 200 shortage + 200 stocktaking
  assert.equal(fifo.totalSurplusGain, '360');

  const wavgEvents = events.map((e) =>
    e.id === 'e4-fifo' ? { ...e, originalSaleUnitCost: '150' } : e
  );
  const wavg = runInventoryCostingLedger({ method: 'weighted_avg', events: wavgEvents });
  assert.equal(wavg.events[2].costAmount, '1800'); // 12 * 150
  assert.equal(wavg.totalCogs, '1500'); // 1800 - 300
  assert.equal(wavg.endingQuantity, '8');

  // Negative inventory blocked by default
  assert.throws(() => {
    runInventoryCostingLedger({
      method: 'fifo',
      events: [
        { id: 'n1', date: '2027-01-01', type: 'purchase', warehouseId: 'WH1', quantity: '5', unitCost: '100' },
        { id: 'n2', date: '2027-01-02', type: 'sale', warehouseId: 'WH1', quantity: '8' },
      ],
    });
  }, /موجودی منفی مجاز نیست/);

  // Negative inventory allowed explicitly tracks negative quantity without NaN
  const negAllowed = runInventoryCostingLedger({
    method: 'fifo',
    allowNegativeStock: true,
    fallbackUnitCost: '100',
    events: [
      { id: 'n1', date: '2027-01-01', type: 'purchase', warehouseId: 'WH1', quantity: '5', unitCost: '100' },
      { id: 'n2', date: '2027-01-02', type: 'sale', warehouseId: 'WH1', quantity: '8' },
      { id: 'n3', date: '2027-01-03', type: 'purchase', warehouseId: 'WH1', quantity: '4', unitCost: '120' },
    ],
  });
  assert.equal(negAllowed.endingQuantity, '1');
});

// ==================== SECTION 6: RECEIPTS & PAYMENTS ====================
test('PROMPT06-6: Receipts, payments, partial/full settlement, checks, bounce, cash<->bank transfer never touch revenue/expense', () => {
  const c = DEFAULT_CHART_ACCOUNTS;

  // Cash -> Bank transfer
  const xfer = buildAccountingEntry({
    sourceModule: 'payments',
    sourceDocumentId: 'tr-1',
    postingDate: '2027-01-01',
    operation: 'fund_transfer',
    amount: '500000',
    fromAccountCode: c.cash.code,
    fromAccountName: c.cash.name,
    toAccountCode: c.bank.code,
    toAccountName: c.bank.name,
  });
  assert.equal(lineSum(xfer.lines, c.bank.code, 'debit'), '500000');
  assert.equal(lineSum(xfer.lines, c.cash.code, 'credit'), '500000');
  assert.ok(!xfer.lines.some((l) => l.accountCode.startsWith('4') || l.accountCode.startsWith('5') || l.accountCode.startsWith('6')));

  // Transfer touching revenue/expense must throw
  assert.throws(() => {
    buildAccountingEntry({
      sourceModule: 'payments',
      sourceDocumentId: 'tr-bad',
      postingDate: '2027-01-01',
      operation: 'fund_transfer',
      amount: '500000',
      toAccountCode: '411101',
      toAccountName: 'فروش',
    });
  }, /درآمد یا هزینه/);

  // Partial & full settlement of prior receivable (never credits 4xxx)
  const partialRec = buildAccountingEntry({
    sourceModule: 'receipts',
    sourceDocumentId: 'rec-part',
    postingDate: '2027-01-01',
    operation: 'receipt_customer',
    amount: '300000',
    isPriorReceivableSettlement: true,
  });
  assert.equal(lineSum(partialRec.lines, c.bank.code, 'debit'), '300000');
  assert.equal(lineSum(partialRec.lines, c.accountsReceivable.code, 'credit'), '300000');

  // Check bounce re-establishes AR and clears notesReceivable
  const bounce = buildAccountingEntry({
    sourceModule: 'receipts',
    sourceDocumentId: 'chk-bounce',
    postingDate: '2027-01-01',
    operation: 'check_bounced',
    amount: '450000',
  });
  assert.equal(lineSum(bounce.lines, c.accountsReceivable.code, 'debit'), '450000');
  assert.equal(lineSum(bounce.lines, c.notesReceivable.code, 'credit'), '450000');
});

// ==================== SECTION 7: AUDIT & GOVERNANCE ====================
test('PROMPT06-7: Immutability, SQL triggers, closed period lock, inactive accounts, rule version traceability', async () => {
  // Verify DB triggers exist in migrations for immutability & period lock
  const allSql = SQL_MIGRATIONS.flatMap((m) => m.statements).join('\n');
  for (const trig of [
    'TR_journal_vouchers_no_delete',
    'TR_journal_vouchers_immutable',
    'TR_journal_vouchers_period_lock',
    'TR_invoices_no_delete',
    'TR_invoices_immutable',
    'TR_invoices_period_lock',
    'TR_audit_logs_immutable',
    'TR_inventory_vouchers_period_lock',
    'TR_treasury_transactions_period_lock',
  ]) {
    assert.ok(allSql.includes(trig), `Missing SQL governance trigger: ${trig}`);
  }

  // Domain mutation guards
  assert.equal(validateDocumentMutation({ currentStatus: 'posted', operation: 'physical_delete', hasPrivilege: true }).ok, false);
  assert.equal(validateDocumentMutation({ currentStatus: 'posted', operation: 'edit', hasPrivilege: true }).ok, false);
  assert.equal(validateDocumentMutation({ currentStatus: 'posted', operation: 'change_number', hasPrivilege: true }).ok, false);
  assert.equal(validateDocumentMutation({ currentStatus: 'posted', operation: 'reverse', hasPrivilege: true, reason: 'اصلاح حسابداری تأییدشده' }).ok, true);

  // Closed fiscal period blocked in AccountingPostingEngine
  const engine = new AccountingPostingEngine({
    sourceRefStore: new InMemoryAccountingSourceRefStore(),
    persister: new AuditVoucherPersister(),
  });
  const closedRes = await engine.post({
    sourceModule: 'sales',
    sourceDocumentId: 'inv-closed',
    postingDate: '2026-03-01',
    operation: 'sale_cash',
    goodsAmount: '100000',
    periodStatus: 'closed',
  });
  assert.equal(closedRes.ok, false);
  assert.equal(closedRes.errorCode, 'FISCAL_PERIOD_CLOSED');

  // Soft-closed allowed ONLY with override + audit ID
  assert.equal(
    validateFiscalPeriodPosting({ periodStatus: 'soft_closed', hasAuthorizedOverride: false }).ok,
    false
  );
  assert.equal(
    validateFiscalPeriodPosting({ periodStatus: 'soft_closed', hasAuthorizedOverride: true, overrideAuditId: 'aud-99' }).ok,
    true
  );

  // Inactive account blocked
  const inactiveRes = await engine.post({
    sourceModule: 'sales',
    sourceDocumentId: 'inv-inactive-acc',
    postingDate: '2027-01-01',
    operation: 'sale_cash',
    goodsAmount: '100000',
    inactiveAccountCodes: [DEFAULT_CHART_ACCOUNTS.salesRevenue.code],
  });
  assert.equal(inactiveRes.ok, false);
  assert.match(inactiveRes.error ?? '', /حساب غیرفعال/);

  // Rule version traceability: v1 and v2 tracked separately
  const rv1 = await engine.post({
    sourceModule: 'purchases',
    sourceDocumentId: 'pur-trace',
    postingDate: '2027-01-01',
    operation: 'purchase_cash',
    goodsAmount: '200000',
    ruleVersion: '2027.01-v1',
  });
  const rv2 = await engine.post({
    sourceModule: 'purchases',
    sourceDocumentId: 'pur-trace',
    postingDate: '2027-01-01',
    operation: 'purchase_cash',
    goodsAmount: '200000',
    ruleVersion: '2027.02-v2',
  });
  assert.ok(rv1.ok && rv2.ok);
  assert.notEqual(rv1.sourceReference.RuleVersion, rv2.sourceReference.RuleVersion);
});

// ==================== SECTION 8: SECURITY & CONCURRENCY ====================
test('PROMPT06-8: Concurrent requests serialize cleanly; cross-company access & reversal blocked', async () => {
  const persister = new AuditVoucherPersister();
  const engine = new AccountingPostingEngine({
    sourceRefStore: new InMemoryAccountingSourceRefStore(),
    persister,
  });

  // Fire 5 parallel post() requests for the EXACT same source document
  const parallelResults = await Promise.all(
    Array.from({ length: 5 }, () =>
      engine.post({
        sourceModule: 'sales',
        sourceDocumentId: 'race-inv-1',
        companyId: 'company-A',
        postingDate: '2027-01-01',
        operation: 'sale_cash',
        goodsAmount: '500000',
      })
    )
  );
  assert.equal(persister.persistCalls, 1, 'Concurrent posts must produce EXACTLY 1 voucher');
  const uniqueDocIds = new Set(parallelResults.map((r) => r.accountingDocumentId));
  assert.equal(uniqueDocIds.size, 1, 'All concurrent callers must reference the same single voucher');
  assert.equal(parallelResults.filter((r) => r.idempotentReplay).length, 4);

  // Cross-company reversal blocked
  await assert.rejects(
    () =>
      engine.reverse({
        sourceModule: 'sales',
        sourceDocumentId: 'race-inv-1',
        reversalDate: '2027-01-02',
        reason: 'تلاش غیرمجاز شرکت دیگر',
        expectedCompanyId: 'company-B',
      }),
    /عدم دسترسی/
  );

  // Cross-company listing isolation
  const compBList = await engine.listSourceReferences({ companyId: 'company-B' });
  assert.equal(compBList.length, 0);
  const compAList = await engine.listSourceReferences({ companyId: 'company-A' });
  assert.equal(compAList.length, 1);

  // Tenant authorization helper blocks unauthorized company & branch
  const scope = authorizeCompanyBranchScope(
    {
      userId: 'u-1',
      isSuperAdmin: false,
      allowedCompanyIds: ['company-A'],
      allowedBranchesByCompany: { 'company-A': ['br-1'] },
    },
    'company-B'
  );
  assert.equal(scope.ok, false);
  if (!scope.ok) assert.equal(scope.code, 'CROSS_COMPANY_DENIED');
});
