import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SQL_MIGRATIONS,
  computeMigrationChecksum,
  getLatestSchemaVersion,
} from '../server/sqlMigrations.ts';
import {
  AccountingPostingEngine,
  DEFAULT_CHART_ACCOUNTS,
  InMemoryAccountingSourceRefStore,
  POSTING_STATUS_LABELS,
  buildAccountingEntry,
  buildContactControlSummary,
  buildPeriodicCogsClosingEntry,
  type AccountingVoucherPersister,
  type BuiltAccountingEntry,
  type InventoryOperationType,
  type PaymentOperationType,
  type PurchaseOperationType,
  type ReceiptOperationType,
  type SaleOperationType,
  type VoucherPersistencePayload,
} from '../server/accounting/index.ts';

function assertBalanced(entry: BuiltAccountingEntry, label: string): void {
  assert.equal(
    entry.totalDebit,
    entry.totalCredit,
    `${label}: debit (${entry.totalDebit}) must equal credit (${entry.totalCredit})`
  );
  assert.ok(entry.lines.length >= 2, `${label}: entry must have at least 2 lines`);
  assert.ok(BigInt(entry.totalDebit) > 0n, `${label}: totalDebit must be > 0`);
}

class MockVoucherPersister implements AccountingVoucherPersister {
  public vouchers = new Map<string, VoucherPersistencePayload>();
  public failNextWith: Error | null = null;
  public persistCalls = 0;

  async persistVoucher(payload: VoucherPersistencePayload): Promise<{ voucherId: string; voucherNumber: string }> {
    this.persistCalls += 1;
    if (this.failNextWith) {
      const err = this.failNextWith;
      this.failNextWith = null;
      throw err;
    }
    this.vouchers.set(payload.voucherId, payload);
    return { voucherId: payload.voucherId, voucherNumber: payload.voucherNumber };
  }

  async loadVoucherLines(voucherId: string) {
    const found = this.vouchers.get(voucherId);
    if (!found) return null;
    return {
      voucherNumber: found.voucherNumber,
      postingDate: found.postingDate,
      branchId: found.branchId ?? null,
      lines: found.entry.lines,
    };
  }
}

test('Migration v9 defines AccountingSourceReferences with all required columns, statuses, and valid checksums', () => {
  assert.ok(getLatestSchemaVersion() >= 9, 'latest schema version must be >= 9');

  const versions = SQL_MIGRATIONS.map((m) => m.version);
  assert.equal(new Set(versions).size, versions.length, 'migration versions must be unique');

  const m9 = SQL_MIGRATIONS.find((m) => m.version === 9);
  assert.ok(m9, 'migration v9 must exist');
  assert.equal(m9.name, '009_accounting_source_references');
  assert.match(computeMigrationChecksum(m9), /^[a-f0-9]{64}$/);

  const sqlText = m9.statements.join('\n');
  assert.match(sqlText, /dbo\.AccountingSourceReferences/i);

  const requiredColumns = [
    'SourceModule',
    'SourceDocumentID',
    'AccountingDocumentID',
    'CompanyID',
    'BranchID',
    'PostingStatus',
    'PostingDate',
    'RuleVersion',
    'RetryCount',
    'ErrorMessage',
  ];
  for (const col of requiredColumns) {
    assert.ok(sqlText.includes(col), `Migration v9 missing column ${col}`);
  }

  const requiredStatuses = ['unposted', 'pending_posting', 'posted', 'failed', 'reversed'];
  for (const status of requiredStatuses) {
    assert.ok(sqlText.includes(`N'${status}'`), `Migration v9 missing status ${status}`);
  }
});

test('Purchases module supports all 10 operations in both perpetual and periodic methods', () => {
  const ops: PurchaseOperationType[] = [
    'purchase_cash',
    'purchase_credit',
    'purchase_check',
    'purchase_bank_card',
    'purchase_return',
    'purchase_discount',
    'purchase_freight',
    'purchase_incidental',
    'purchase_vat',
    'purchase_no_vat',
  ];

  for (const method of ['perpetual', 'periodic'] as const) {
    for (const op of ops) {
      const entry = buildAccountingEntry({
        sourceModule: 'purchases',
        sourceDocumentId: `pur-${method}-${op}`,
        postingDate: '2027-01-01',
        inventoryMethod: method,
        operation: op,
        goodsAmount: '1000000',
        discountAmount: op === 'purchase_discount' || op === 'purchase_vat' ? '50000' : '0',
        freightAmount: op === 'purchase_freight' ? '80000' : '20000',
        incidentalAmount: op === 'purchase_incidental' ? '30000' : '10000',
        vatAmount: op === 'purchase_no_vat' ? '90000' : op === 'purchase_vat' ? '95000' : '0',
      });
      assertBalanced(entry, `purchases/${method}/${op}`);

      if (op === 'purchase_no_vat') {
        assert.ok(
          !entry.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.vatInput.code),
          'purchase_no_vat must not post VAT input'
        );
      }
      if (op === 'purchase_vat') {
        assert.ok(
          entry.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.vatInput.code),
          'purchase_vat must post VAT input'
        );
        if (method === 'perpetual') {
          assert.ok(
            entry.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.inventory.code),
            'perpetual purchase must capitalize into inventory'
          );
        } else {
          assert.ok(
            entry.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.purchases.code),
            'periodic purchase must debit purchases account'
          );
          assert.ok(
            entry.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.purchaseDiscounts.code),
            'periodic purchase must record purchase discounts separately'
          );
        }
      }
    }
  }
});

test('Sales module supports all 9 operations; COGS emitted only in perpetual, deferred in periodic', () => {
  const ops: SaleOperationType[] = [
    'sale_cash',
    'sale_credit',
    'sale_pos',
    'sale_check',
    'sale_mixed',
    'sale_return',
    'sale_discount',
    'sale_post_discount',
    'sale_vat',
  ];

  for (const op of ops) {
    const perp = buildAccountingEntry({
      sourceModule: 'sales',
      sourceDocumentId: `sale-perp-${op}`,
      postingDate: '2027-01-01',
      inventoryMethod: 'perpetual',
      operation: op,
      goodsAmount: '2000000',
      discountAmount: op === 'sale_discount' || op === 'sale_post_discount' ? '100000' : '0',
      vatAmount: op === 'sale_vat' ? '200000' : '0',
      costOfGoodsSold: '1200000',
      settlements:
        op === 'sale_mixed'
          ? [
              { channel: 'cash', amount: '500000' },
              { channel: 'pos', amount: '1000000' },
            ]
          : undefined,
    });
    assertBalanced(perp, `sales/perpetual/${op}`);

    const per = buildAccountingEntry({
      sourceModule: 'sales',
      sourceDocumentId: `sale-per-${op}`,
      postingDate: '2027-01-01',
      inventoryMethod: 'periodic',
      operation: op,
      goodsAmount: '2000000',
      discountAmount: op === 'sale_discount' || op === 'sale_post_discount' ? '100000' : '0',
      vatAmount: op === 'sale_vat' ? '200000' : '0',
      costOfGoodsSold: '1200000',
    });
    assertBalanced(per, `sales/periodic/${op}`);

    if (op === 'sale_credit' || op === 'sale_cash' || op === 'sale_pos' || op === 'sale_return') {
      assert.equal(perp.deferredCogsForPeriodEnd, false);
      assert.ok(perp.cogsLines && perp.cogsLines.length === 2, `perpetual ${op} must emit COGS lines`);
      assert.equal(per.deferredCogsForPeriodEnd, true);
      assert.equal(per.cogsLines, undefined, `periodic ${op} must defer COGS to period-end`);
    }
  }

  // Verify periodic period-end COGS closing entry: 500 + 1800 - 400 = 1900
  const closing = buildPeriodicCogsClosingEntry({
    periodCode: '1405-10',
    beginningInventory: '500000',
    netPurchases: '1800000',
    endingInventory: '400000',
  });
  assert.equal(closing.cogsAmount, '1900000');
  assert.ok(closing.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.cogs.code && l.debit === '1900000'));
});

test('Receipts module supports all 9 operations and blocks re-crediting revenue on prior receivable collection', () => {
  const ops: ReceiptOperationType[] = [
    'receipt_customer',
    'receipt_cash',
    'receipt_bank',
    'receipt_pos',
    'receipt_check',
    'check_cleared',
    'check_bounced',
    'receipt_contact',
    'receipt_advance',
  ];

  for (const op of ops) {
    const entry = buildAccountingEntry({
      sourceModule: 'receipts',
      sourceDocumentId: `rec-${op}`,
      postingDate: '2027-01-01',
      operation: op,
      amount: '750000',
    });
    assertBalanced(entry, `receipts/${op}`);
    assert.ok(
      !entry.lines.some((l) => l.accountCode.startsWith('4') && BigInt(l.credit) > 0n),
      `${op} must never credit revenue (4xxx)`
    );
  }

  // Explicit guard test: trying to force a 4xxx credit on a prior receivable collection must throw
  assert.throws(() => {
    buildAccountingEntry({
      sourceModule: 'receipts',
      sourceDocumentId: 'rec-bad-rev',
      postingDate: '2027-01-01',
      operation: 'receipt_customer',
      amount: '500000',
      isPriorReceivableSettlement: true,
      targetAccountCode: '411101',
      targetAccountName: 'درآمد فروش کالا',
    });
  }, /درآمد/);
});

test('Payments module supports all 9 operations and blocks re-debiting expense on prior payable settlement', () => {
  const ops: PaymentOperationType[] = [
    'payment_supplier',
    'payment_cash',
    'payment_bank',
    'check_issued',
    'payment_expense',
    'payment_prepayment',
    'payment_payroll',
    'payment_installment',
    'debt_settlement',
  ];

  for (const op of ops) {
    const entry = buildAccountingEntry({
      sourceModule: 'payments',
      sourceDocumentId: `pay-${op}`,
      postingDate: '2027-01-01',
      operation: op,
      amount: '600000',
      interestAmount: op === 'payment_installment' ? '45000' : '0',
      isPriorPayableSettlement: op === 'debt_settlement' || op === 'payment_supplier',
    });
    assertBalanced(entry, `payments/${op}`);
    if (op === 'debt_settlement' || op === 'payment_supplier') {
      assert.ok(
        !entry.lines.some((l) => (l.accountCode.startsWith('5') || l.accountCode.startsWith('6')) && BigInt(l.debit) > 0n),
        `${op} must never debit expense (5xxx/6xxx)`
      );
    }
  }

  // Prior payroll settlement must debit payrollPayable (214101), not payrollExpense (612101)
  const payrollSettlement = buildAccountingEntry({
    sourceModule: 'payments',
    sourceDocumentId: 'pay-payroll-prior',
    postingDate: '2027-01-01',
    operation: 'payment_payroll',
    amount: '3000000',
    isPriorPayableSettlement: true,
  });
  assert.ok(
    payrollSettlement.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.payrollPayable.code),
    'prior payroll settlement must clear liability 214101'
  );
  assert.ok(
    !payrollSettlement.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.payrollExpense.code),
    'prior payroll settlement must not re-debit payrollExpense'
  );

  // Explicit guard test: trying to force expense debit on debt_settlement must throw
  assert.throws(() => {
    buildAccountingEntry({
      sourceModule: 'payments',
      sourceDocumentId: 'pay-bad-exp',
      postingDate: '2027-01-01',
      operation: 'payment_payroll',
      amount: '500000',
      isPriorPayableSettlement: true,
      expenseAccountCode: '612101',
      expenseAccountName: 'هزینه حقوق',
    });
  });
});

test('Contacts module postings and buildContactControlSummary reconciliation', () => {
  for (const op of ['contact_opening_balance', 'contact_advance_applied', 'contact_prepayment_applied', 'contact_settlement'] as const) {
    const entry = buildAccountingEntry({
      sourceModule: 'contacts',
      sourceDocumentId: `cnt-${op}`,
      postingDate: '2027-01-01',
      operation: op,
      amount: '400000',
      contactId: 'c-100',
    });
    assertBalanced(entry, `contacts/${op}`);
  }

  // net = opening(100) + rec(500) + prep(50) - pay(200) - adv(150) = 300
  const okSummary = buildContactControlSummary({
    contactId: 'c-100',
    contactName: 'مشتری نمونه',
    detailAccountCode: '112101-100',
    openingBalance: '100',
    receivables: '500',
    payables: '200',
    notesReceivable: '80',
    notesPayable: '20',
    advancesReceived: '150',
    prepaymentsPaid: '50',
    ledgerBalance: '300',
  });
  assert.equal(okSummary.netBalance, '300');
  assert.equal(okSummary.reconciliationDiff, '0');
  assert.equal(okSummary.isReconciled, true);
  assert.equal(okSummary.side, 'بدهکار');

  const diffSummary = buildContactControlSummary({
    contactId: 'c-101',
    contactName: 'تأمین‌کننده نمونه',
    detailAccountCode: '211101-101',
    openingBalance: '0',
    receivables: '0',
    payables: '400',
    notesReceivable: '0',
    notesPayable: '100',
    advancesReceived: '0',
    prepaymentsPaid: '50',
    ledgerBalance: '-300',
  });
  assert.equal(diffSummary.netBalance, '-350');
  assert.equal(diffSummary.reconciliationDiff, '-50');
  assert.equal(diffSummary.isReconciled, false);
  assert.equal(diffSummary.side, 'بستانکار');
});

test('Inventory module supports all 10 operations including positive/negative stocktaking and adjustment', () => {
  const ops: InventoryOperationType[] = [
    'inv_receipt',
    'inv_issue',
    'inv_transfer',
    'inv_return_in',
    'inv_return_out',
    'inv_shortage',
    'inv_surplus',
    'inv_waste',
    'inv_adjustment',
    'inv_stocktaking',
  ];

  for (const op of ops) {
    const entry = buildAccountingEntry({
      sourceModule: 'inventory',
      sourceDocumentId: `inv-${op}`,
      postingDate: '2027-01-01',
      operation: op,
      amount: '250000',
      varianceAmount: op === 'inv_stocktaking' ? '250000' : undefined,
      fromWarehouseId: 'wh-1',
      toWarehouseId: 'wh-2',
    });
    assertBalanced(entry, `inventory/${op}`);
  }

  // Negative stocktaking variance => shortage loss
  const negStock = buildAccountingEntry({
    sourceModule: 'inventory',
    sourceDocumentId: 'inv-stock-neg',
    postingDate: '2027-01-01',
    operation: 'inv_stocktaking',
    amount: '0',
    varianceAmount: '-120000',
  });
  assertBalanced(negStock, 'inventory/inv_stocktaking negative');
  assert.ok(negStock.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.inventoryShortageLoss.code));

  // Negative adjustment => shortage loss
  const negAdj = buildAccountingEntry({
    sourceModule: 'inventory',
    sourceDocumentId: 'inv-adj-neg',
    postingDate: '2027-01-01',
    operation: 'inv_adjustment',
    amount: '-90000',
  });
  assertBalanced(negAdj, 'inventory/inv_adjustment negative');
  assert.ok(negAdj.lines.some((l) => l.accountCode === DEFAULT_CHART_ACCOUNTS.inventoryShortageLoss.code));
});

test('AccountingPostingEngine lifecycle: post, idempotency, failure/retry tracking, and reverse', async () => {
  const store = new InMemoryAccountingSourceRefStore();
  const persister = new MockVoucherPersister();
  const loggedErrors: Array<{ stage: string; cause: string; documentId?: string }> = [];
  const engine = new AccountingPostingEngine({
    sourceRefStore: store,
    persister,
    errorLogger: {
      async logError(entry) {
        loggedErrors.push(entry);
      },
    },
  });

  // 1. Successful post
  const first = await engine.post({
    sourceModule: 'sales',
    sourceDocumentId: 'inv-500',
    postingDate: '2027-01-01',
    companyId: 'comp-1',
    branchId: 'br-1',
    operation: 'sale_credit',
    goodsAmount: '1000000',
    costOfGoodsSold: '600000',
    inventoryMethod: 'perpetual',
  });
  assert.equal(first.ok, true);
  assert.equal(first.status, 'posted');
  assert.equal(first.statusLabel, POSTING_STATUS_LABELS.posted);
  assert.ok(first.accountingDocumentId);
  assert.equal(persister.persistCalls, 1);

  // 2. Idempotent replay does NOT write a duplicate voucher
  const replay = await engine.post({
    sourceModule: 'sales',
    sourceDocumentId: 'inv-500',
    postingDate: '2027-01-01',
    companyId: 'comp-1',
    branchId: 'br-1',
    operation: 'sale_credit',
    goodsAmount: '1000000',
    costOfGoodsSold: '600000',
    inventoryMethod: 'perpetual',
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.accountingDocumentId, first.accountingDocumentId);
  assert.equal(persister.persistCalls, 1);

  // 3. Simulated DB failure tracks failed status, RetryCount, ErrorMessage, and calls errorLogger
  persister.failNextWith = new Error('Deadlock detected on journal_vouchers');
  const failed = await engine.post({
    sourceModule: 'purchases',
    sourceDocumentId: 'pur-700',
    postingDate: '2027-01-01',
    operation: 'purchase_credit',
    goodsAmount: '800000',
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.statusLabel, POSTING_STATUS_LABELS.failed);
  assert.equal(failed.sourceReference.RetryCount, 1);
  assert.match(failed.sourceReference.ErrorMessage ?? '', /Deadlock/);
  assert.equal(loggedErrors.length, 1);

  // 4. Retry succeeds and transitions failed -> posted
  const retried = await engine.post({
    sourceModule: 'purchases',
    sourceDocumentId: 'pur-700',
    postingDate: '2027-01-01',
    operation: 'purchase_credit',
    goodsAmount: '800000',
  });
  assert.equal(retried.ok, true);
  assert.equal(retried.status, 'posted');
  assert.equal(retried.sourceReference.ErrorMessage, null);

  // 5. Reverse creates a balanced mirror voucher and marks reference reversed
  const reversed = await engine.reverse({
    sourceModule: 'sales',
    sourceDocumentId: 'inv-500',
    reversalDate: '2027-01-02',
    reason: 'ابطال فاکتور توسط مدیر',
  });
  assert.equal(reversed.ok, true);
  assert.equal(reversed.status, 'reversed');
  assert.equal(reversed.statusLabel, POSTING_STATUS_LABELS.reversed);
  assert.ok(reversed.entry);
  assertBalanced(reversed.entry, 'reversing voucher');
  assert.equal(reversed.entry.totalDebit, first.entry!.totalCredit);

  // 6. Double reverse is idempotent
  const revReplay = await engine.reverse({
    sourceModule: 'sales',
    sourceDocumentId: 'inv-500',
    reversalDate: '2027-01-02',
    reason: 'تکرار',
  });
  assert.equal(revReplay.ok, true);
  assert.equal(revReplay.idempotentReplay, true);

  // 7. Filtering listSourceReferences works
  const postedList = await engine.listSourceReferences({ postingStatus: 'posted' });
  assert.equal(postedList.length, 1);
  assert.equal(postedList[0].SourceDocumentID, 'pur-700');

  const reversedList = await engine.listSourceReferences({ sourceModule: 'sales', postingStatus: 'reversed' });
  assert.equal(reversedList.length, 1);
  assert.equal(reversedList[0].SourceDocumentID, 'inv-500');
});
