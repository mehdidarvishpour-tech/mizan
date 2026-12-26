import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  type CommitStepState,
  DOCUMENT_COMMIT_STEPS_META,
  type DocumentCommitInput,
  type DocumentCommitResult,
  DocumentCommitService,
  type DocumentCommitStore,
  type VerifiedCommitSummary,
  markStep,
  markTransactionRolledBack,
} from '../server/documentCommitService.ts';
import { formatOfficialDocNumber } from '../server/syncQueueProcessor.ts';
import { SQL_MIGRATIONS } from '../server/sqlMigrations.ts';
import type { PublicUserDto } from '../server/authService.ts';
import {
  type DocumentCommitTransport,
  type DocumentCommitUiState,
  STEP_STATUS_LABELS,
  runDocumentCommitPipeline,
} from '../src/utils/documentCommitClient.ts';

const TEST_USER: PublicUserDto = {
  id: 'usr-1',
  username: 'cashier',
  fullName: 'علی رضایی',
  groupId: 'grp-admin',
  groupName: 'مدیر سیستم',
  deviceMode: 'desktop',
  permissionMode: 'group',
  isAdmin: true,
  isActive: true,
  mustChangePassword: false,
  lastLoginAt: null,
  rowVersionHex: '0000000000000001',
  permissions: {},
};

class InMemoryAtomicCommitStore implements DocumentCommitStore {
  products = new Map<string, { id: string; name: string; stock: number; salePrice: number; purchasePrice: number }>();
  receipts = new Map<string, VerifiedCommitSummary>();
  invoices: string[] = [];
  invVouchers: string[] = [];
  journalVouchers: string[] = [];
  payments: string[] = [];
  saleSeq = 2001;
  invSeq = 1001;
  jvSeq = 1001;
  paySeq = 1001;
  failAtStep: 'write_inventory_voucher' | 'write_journal_voucher' | 'write_payment' | null = null;

  constructor() {
    this.products.set('p1', {
      id: 'p1',
      name: 'چای لاهیجان',
      stock: 10,
      salePrice: 500000,
      purchasePrice: 350000,
    });
  }

  async findVerifiedReceiptByOperationId(
    operationId: string
  ): Promise<VerifiedCommitSummary | null> {
    const r = this.receipts.get(operationId);
    return r ? { ...r, verifiedFromSql: true } : null;
  }

  async executeAtomicCommit(
    actor: PublicUserDto,
    input: DocumentCommitInput,
    steps: CommitStepState[]
  ): Promise<DocumentCommitResult> {
    // Snapshot for atomic rollback simulation
    const stockBackup = new Map(
      Array.from(this.products.entries()).map(([k, v]) => [k, { ...v }])
    );
    const invLen = this.invoices.length;
    const ivLen = this.invVouchers.length;
    const jvLen = this.journalVouchers.length;
    const payLen = this.payments.length;

    const rollbackAll = () => {
      this.products = stockBackup;
      this.invoices.length = invLen;
      this.invVouchers.length = ivLen;
      this.journalVouchers.length = jvLen;
      this.payments.length = payLen;
    };

    try {
      const invoiceNumber =
        input.docType === 'sale_invoice' || input.docType === 'purchase_invoice'
          ? formatOfficialDocNumber(input.docType === 'sale_invoice' ? 'ف' : 'خ', this.saleSeq++)
          : undefined;
      const invVoucherNumber =
        input.docType === 'sale_invoice' || input.docType === 'purchase_invoice'
          ? formatOfficialDocNumber(input.docType === 'sale_invoice' ? 'ح' : 'ر', this.invSeq++)
          : undefined;
      const journalVoucherNumber = formatOfficialDocNumber('س', this.jvSeq++);
      markStep(steps, 'allocate_number', 'succeeded', 'شماره موقت رزروشده تا تأیید نهایی');

      if (input.docType === 'sale_invoice' || input.docType === 'purchase_invoice') {
        const isSale = input.docType === 'sale_invoice';
        this.invoices.push(invoiceNumber!);
        markStep(steps, 'write_invoice', 'succeeded', `ثبت فاکتور ${invoiceNumber}`);

        if (this.failAtStep === 'write_inventory_voucher') {
          throw Object.assign(new Error('خطای آزمایشی در صدور حواله انبار'), {
            step: 'write_inventory_voucher',
          });
        }
        for (const it of input.items ?? []) {
          const p = this.products.get(it.productId);
          if (!p) {
            throw Object.assign(new Error('کالا یافت نشد.'), { step: 'write_invoice' });
          }
          if (isSale && p.stock < it.quantity) {
            throw Object.assign(new Error(`موجودی کالای «${p.name}» کافی نیست.`), {
              step: 'write_inventory_voucher',
            });
          }
          p.stock += isSale ? -it.quantity : it.quantity;
        }
        this.invVouchers.push(invVoucherNumber!);
        markStep(steps, 'write_inventory_voucher', 'succeeded', `سند انبار ${invVoucherNumber}`);
      } else {
        markStep(steps, 'write_invoice', 'succeeded');
        markStep(steps, 'write_inventory_voucher', 'succeeded');
      }

      if (this.failAtStep === 'write_journal_voucher') {
        throw Object.assign(new Error('عدم تراز یا خطای صدور سند حسابداری'), {
          step: 'write_journal_voucher',
        });
      }
      this.journalVouchers.push(journalVoucherNumber);
      markStep(steps, 'write_journal_voucher', 'succeeded', `سند حسابداری ${journalVoucherNumber}`);

      let paymentNumber: string | undefined;
      if ((input.paidAmount ?? 0) > 0) {
        if (this.failAtStep === 'write_payment') {
          throw Object.assign(new Error('خطای ثبت دریافت/پرداخت در خزانه'), {
            step: 'write_payment',
          });
        }
        paymentNumber = formatOfficialDocNumber('در', this.paySeq++);
        this.payments.push(paymentNumber);
        markStep(steps, 'write_payment', 'succeeded', `تراکنش ${paymentNumber}`);
      } else {
        markStep(steps, 'write_payment', 'succeeded', 'بدون دریافت/پرداخت نقدی');
      }

      const verified: VerifiedCommitSummary = {
        operationId: input.operationId,
        docType: input.docType,
        invoiceId: invoiceNumber ? `inv-${this.invoices.length}` : undefined,
        invoiceNumber,
        inventoryVoucherId: invVoucherNumber ? `iv-${this.invVouchers.length}` : undefined,
        inventoryVoucherNumber: invVoucherNumber,
        journalVoucherId: `jv-${this.journalVouchers.length}`,
        journalVoucherNumber,
        paymentTxId: paymentNumber ? `tt-${this.payments.length}` : undefined,
        paymentNumber,
        totalAmount: 1000000,
        paidAmount: input.paidAmount ?? 0,
        committedByUserId: actor.id,
        committedByName: actor.fullName,
        committedAt: new Date().toISOString(),
        verifiedFromSql: true,
      };
      this.receipts.set(input.operationId, verified);

      // Re-read post-commit verification (step 8)
      const reread = await this.findVerifiedReceiptByOperationId(input.operationId);
      assert.ok(reread);
      markStep(steps, 'allocate_number', 'succeeded', `شماره قطعی: ${reread.invoiceNumber || reread.journalVoucherNumber}`);
      markStep(steps, 'verify_sql', 'succeeded', 'ذخیره در SQL Server تأیید شد.');

      return {
        ok: true,
        operationId: input.operationId,
        status: 'committed',
        rolledBack: false,
        numbersFinalized: true,
        steps,
        verified: reread,
      };
    } catch (err) {
      rollbackAll();
      const failedStep =
        (err && typeof err === 'object' && 'step' in err
          ? (err as { step?: CommitStepState['id'] }).step
          : undefined) ?? 'write_inventory_voucher';
      const msg = err instanceof Error ? err.message : 'خطا';
      markTransactionRolledBack(steps, failedStep, msg);
      return {
        ok: false,
        operationId: input.operationId,
        status: 'failed',
        rolledBack: true,
        numbersFinalized: false,
        steps,
        errorCode: 'TX_ROLLED_BACK',
        error: msg,
      };
    }
  }
}

describe('پنجره «روند ثبت سند» و تراکنش یکپارچه ۸ مرحله‌ای SQL', () => {
  it('ترتیب ۸ مرحله دقیق و جدول رسید Migration v4 رابطه‌ای بدون JSON payload هستند', () => {
    assert.deepEqual(
      DOCUMENT_COMMIT_STEPS_META.map((s) => s.label),
      [
        'اعتبارسنجی',
        'ارسال به سرور',
        'دریافت شماره سند',
        'ثبت فاکتور و اقلام',
        'صدور حواله یا رسید انبار',
        'صدور سند حسابداری',
        'ثبت دریافت/پرداخت',
        'تأیید ذخیره در SQL',
      ]
    );
    assert.equal(STEP_STATUS_LABELS.pending, 'در انتظار');
    assert.equal(STEP_STATUS_LABELS.in_progress, 'در حال انجام');
    assert.equal(STEP_STATUS_LABELS.succeeded, 'موفق');
    assert.equal(STEP_STATUS_LABELS.failed, 'ناموفق');
    assert.equal(STEP_STATUS_LABELS.rolled_back, 'لغوشده');
    assert.equal(STEP_STATUS_LABELS.queued, 'در صف ارسال');

    const v4 = SQL_MIGRATIONS.find((m) => m.version === 4);
    assert.ok(v4);
    const sqlText = v4.statements.join('\n');
    assert.match(sqlText, /document_commit_receipts/i);
    assert.equal(/\[payload\]|payload\s+NVARCHAR/i.test(sqlText), false);
    assert.match(sqlText, /total_amount\s+DECIMAL\(19,0\)/i);
  });

  it('ثبت موفق: همه ۸ مرحله از پاسخ سرور موفق می‌شوند و شماره فاکتور/حواله/سند/دریافت پس از بازخوانی SQL قطعی می‌شود', async () => {
    const store = new InMemoryAtomicCommitStore();
    const service = new DocumentCommitService(store);

    const res = await service.commitDocument(TEST_USER, {
      operationId: 'op-commit-success-001',
      docType: 'sale_invoice',
      contactId: 'cnt-1',
      paidAmount: 400000,
      items: [{ productId: 'p1', quantity: 2, unitPrice: 500000 }],
    });

    assert.equal(res.ok, true);
    assert.equal(res.status, 'committed');
    assert.equal(res.rolledBack, false);
    assert.equal(res.numbersFinalized, true);
    assert.equal(res.steps.every((s) => s.status === 'succeeded'), true);
    assert.ok(res.verified?.invoiceNumber);
    assert.ok(res.verified?.inventoryVoucherNumber);
    assert.ok(res.verified?.journalVoucherNumber);
    assert.ok(res.verified?.paymentNumber);
    assert.equal(res.verified?.committedByName, 'علی رضایی');
    assert.equal(res.verified?.verifiedFromSql, true);
    assert.equal(store.products.get('p1')!.stock, 8);
  });

  it('Rollback یکپارچه: اگر مرحله پرداخت یا سند حسابداری خطا دهد، همه رکوردها برمی‌گردند و مراحل قبلی «لغوشده» می‌شوند', async () => {
    const store = new InMemoryAtomicCommitStore();
    store.failAtStep = 'write_payment';
    const service = new DocumentCommitService(store);

    const res = await service.commitDocument(TEST_USER, {
      operationId: 'op-rollback-payment-001',
      docType: 'sale_invoice',
      contactId: 'cnt-1',
      paidAmount: 500000,
      items: [{ productId: 'p1', quantity: 3, unitPrice: 500000 }],
    });

    assert.equal(res.ok, false);
    assert.equal(res.rolledBack, true);
    assert.equal(res.numbersFinalized, false);
    assert.equal(res.verified, undefined);

    const stepStatus = (id: string) => res.steps.find((s) => s.id === id)?.status;
    assert.equal(stepStatus('validate'), 'succeeded');
    assert.equal(stepStatus('send_to_server'), 'succeeded');
    assert.equal(stepStatus('allocate_number'), 'rolled_back');
    assert.equal(stepStatus('write_invoice'), 'rolled_back');
    assert.equal(stepStatus('write_inventory_voucher'), 'rolled_back');
    assert.equal(stepStatus('write_journal_voucher'), 'rolled_back');
    assert.equal(stepStatus('write_payment'), 'failed');
    assert.equal(stepStatus('verify_sql'), 'pending');

    // Verify ZERO partial records persisted and stock completely untouched
    assert.equal(store.invoices.length, 0);
    assert.equal(store.invVouchers.length, 0);
    assert.equal(store.journalVouchers.length, 0);
    assert.equal(store.payments.length, 0);
    assert.equal(store.products.get('p1')!.stock, 10);
  });

  it('کلیک دوباره (شناسه یکتا): ثبت تکراری رخ نمی‌دهد و موجودی فقط یک‌بار کم می‌شود', async () => {
    const store = new InMemoryAtomicCommitStore();
    const service = new DocumentCommitService(store);
    const payload = {
      operationId: 'op-double-click-guard-1',
      docType: 'sale_invoice' as const,
      contactId: 'cnt-1',
      paidAmount: 100000,
      items: [{ productId: 'p1', quantity: 4, unitPrice: 500000 }],
    };

    const r1 = await service.commitDocument(TEST_USER, payload);
    const r2 = await service.commitDocument(TEST_USER, payload);

    assert.equal(r1.status, 'committed');
    assert.equal(r2.status, 'duplicate');
    assert.equal(r1.verified?.invoiceNumber, r2.verified?.invoiceNumber);
    assert.equal(store.invoices.length, 1);
    assert.equal(store.invVouchers.length, 1);
    assert.equal(store.journalVouchers.length, 1);
    assert.equal(store.payments.length, 1);
    assert.equal(store.products.get('p1')!.stock, 6);
  });

  it('پاسخ گم‌شده: قبل از ارسال دوباره وضعیت همان شناسه از SQL بررسی می‌شود و ارسال دوم انجام نمی‌شود', async () => {
    const store = new InMemoryAtomicCommitStore();
    const service = new DocumentCommitService(store);
    let sendCalls = 0;
    let statusCalls = 0;
    let dropResponseOnce = true;

    const transport: DocumentCommitTransport = {
      async checkHealth() {
        return { serverUp: true, dbConnected: true };
      },
      async checkStatus(operationId) {
        statusCalls += 1;
        const st = await service.getCommitStatus(operationId);
        return {
          found: st.found,
          status: st.status,
          result: st.result as unknown as {
            ok: boolean;
            operationId: string;
            status: 'committed' | 'duplicate' | 'failed';
            rolledBack: boolean;
            numbersFinalized: boolean;
            steps?: DocumentCommitUiState['steps'];
            verified?: DocumentCommitUiState['verified'];
          },
        };
      },
      async sendCommit(payload) {
        sendCalls += 1;
        const res = await service.commitDocument(TEST_USER, payload);
        if (dropResponseOnce) {
          dropResponseOnce = false;
          throw new Error('Network dropped after SQL commit');
        }
        return { httpStatus: 200, body: res };
      },
      async enqueueOffline() {
        throw new Error('Should not queue offline');
      },
    };

    const payload = {
      operationId: 'op-lost-response-001',
      docType: 'sale_invoice' as const,
      contactId: 'cnt-1',
      paidAmount: 200000,
      items: [{ productId: 'p1', quantity: 2, unitPrice: 500000 }],
    };

    const first = await runDocumentCommitPipeline({
      payload,
      transport,
      onStateChange: () => {},
    });
    assert.equal(first.outcome, 'response_lost');
    assert.equal(first.numbersFinalized, false);
    assert.equal(sendCalls, 1);

    // Retry with checkStatusFirst: true -> recovers from SQL without calling sendCommit again!
    const recovered = await runDocumentCommitPipeline({
      payload,
      transport,
      checkStatusFirst: true,
      onStateChange: () => {},
    });
    assert.equal(statusCalls, 1);
    assert.equal(sendCalls, 1, 'must NOT resend commit when status check proves it already committed');
    assert.equal(recovered.outcome, 'duplicate');
    assert.equal(recovered.checkedBeforeRetry, true);
    assert.equal(recovered.numbersFinalized, true);
    assert.equal(recovered.verified?.verifiedFromSql, true);
    assert.equal(store.invoices.length, 1);
  });

  it('حالت آفلاین: وضعیت «در صف ارسال» نمایش داده می‌شود و هرگز «ذخیره شد» یا شماره قطعی نشان نمی‌دهد', async () => {
    const transport: DocumentCommitTransport = {
      async checkHealth() {
        return { serverUp: true, dbConnected: false };
      },
      async checkStatus() {
        throw new Error('Offline');
      },
      async sendCommit() {
        throw new Error('Must not call sendCommit offline');
      },
      async enqueueOffline(payload) {
        return { tempNumber: 'TMP-TEST-20261225-001', operationId: payload.operationId };
      },
    };

    const result = await runDocumentCommitPipeline({
      payload: {
        operationId: 'op-offline-queue-001',
        docType: 'purchase_invoice',
        contactId: 'cnt-1',
        items: [{ productId: 'p1', quantity: 5, unitPrice: 350000 }],
      },
      transport,
      onStateChange: () => {},
    });

    assert.equal(result.outcome, 'queued_offline');
    assert.equal(result.numbersFinalized, false);
    assert.equal(result.tempNumber, 'TMP-TEST-20261225-001');
    assert.equal(result.steps.find((s) => s.id === 'validate')?.status, 'succeeded');
    assert.equal(result.steps.find((s) => s.id === 'send_to_server')?.status, 'queued');
    assert.equal(result.steps.find((s) => s.id === 'verify_sql')?.status, 'queued');
  });

  it('سند حسابداری نامتراز در مرحله ۱ رد می‌شود و سند تراز در SQL تأیید می‌گردد', async () => {
    const store = new InMemoryAtomicCommitStore();
    const service = new DocumentCommitService(store);

    const unbalanced = await service.commitDocument(TEST_USER, {
      operationId: 'op-jv-unbalanced-01',
      docType: 'journal_voucher',
      journalLines: [
        { accountCode: '1101', accountName: 'صندوق', debit: 500000, credit: 0 },
        { accountCode: '4101', accountName: 'فروش', debit: 0, credit: 400000 },
      ],
    });
    assert.equal(unbalanced.ok, false);
    assert.equal(unbalanced.errorCode, 'UNBALANCED_JOURNAL');
    assert.equal(unbalanced.steps.find((s) => s.id === 'validate')?.status, 'failed');
    assert.equal(store.journalVouchers.length, 0);

    const balanced = await service.commitDocument(TEST_USER, {
      operationId: 'op-jv-balanced-001',
      docType: 'journal_voucher',
      journalLines: [
        { accountCode: '1101', accountName: 'صندوق', debit: 500000, credit: 0 },
        { accountCode: '4101', accountName: 'فروش', debit: 0, credit: 500000 },
      ],
    });
    assert.equal(balanced.ok, true);
    assert.equal(balanced.numbersFinalized, true);
    assert.equal(balanced.verified?.verifiedFromSql, true);
    assert.equal(store.journalVouchers.length, 1);
  });
});
