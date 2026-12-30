import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { todayISODate, toPersianDigits } from '../utils/format';
import {
  extractStoreStateJson,
  serializeStoreSqlBackup,
} from '../utils/backupDestinations';
import {
  type DbDiagnosticsReportDto,
  type DbRepairActionIdDto,
  fetchDbDiagnosticsReportApi,
  fetchSqlSetupStatus,
  runApprovedDbRepairsApi,
  verifySqlWriteApi,
} from '../utils/sqlApiClient';
import { flushSqlOutbox, pullSqlSnapshot } from '../utils/sqlAutoSync';
import {
  createOperationIdForDocument,
} from '../utils/documentCommitClient';
import { Modal } from './Modal';

type QaSuiteId =
  | 'master'
  | 'purchase'
  | 'sales_all_modes'
  | 'inventory'
  | 'treasury_accounting'
  | 'reminders'
  | 'backup_sql'
  | 'sql_live'
  | 'db_audit_schema';

type StepStatus = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';

interface QaStepResult {
  id: string;
  suiteId: QaSuiteId;
  title: string;
  status: StepStatus;
  durationMs?: number;
  detail?: string;
  errorCause?: string;
  technicalDetail?: string;
}

interface TrackedQaArtifacts {
  runTag: string;
  startedAt: string;
  finishedAt?: string;
  contactIds: string[];
  productIds: string[];
  warehouseIds: string[];
  saleInvoiceIds: string[];
  purchaseInvoiceIds: string[];
  inventoryVoucherIds: string[];
  warehouseTransferIds: string[];
  stocktakingIds: string[];
  transactionIds: string[];
  checkIds: string[];
  journalVoucherIds: string[];
  reminderIds: string[];
  sqlAtomicCommittedRef?: string;
}

const QA_STORAGE_KEY = 'mizan_qa_bot_last_run_v1';

const SUITE_META: Array<{ id: QaSuiteId; label: string; desc: string }> = [
  {
    id: 'master',
    label: 'اطلاعات پایه و بارکد',
    desc: 'ایجاد مشتری، تأمین‌کننده، کالا با قیمت فروش، بارکد مشابه و انبار تستی',
  },
  {
    id: 'purchase',
    label: 'فاکتور خرید',
    desc: 'فاکتور خرید نقدی و نسیه + بررسی افزایش دقیق موجودی انبار',
  },
  {
    id: 'sales_all_modes',
    label: 'فاکتور فروش (همه مدل‌ها)',
    desc: 'ساده نقدی، ساده نسیه، ساده ترکیبی، هایپرمارکتی، رستورانی + ویرایش فاکتور و کسر موجودی',
  },
  {
    id: 'inventory',
    label: 'عملیات انبار',
    desc: 'تعدیل موجودی، حواله/رسید انبار، انتقال بین انبار و جلسه انبارگردانی',
  },
  {
    id: 'treasury_accounting',
    label: 'خزانه‌داری، چک و حسابداری',
    desc: 'دریافت/پرداخت مرتبط با فاکتور، چک دریافتی و کنترل تراز بدهکار و بستانکار اسناد',
  },
  {
    id: 'reminders',
    label: 'یادآوری و یادداشت‌ها',
    desc: 'ثبت، ویرایش وضعیت و افزودن پیگیری یادآوری',
  },
  {
    id: 'backup_sql',
    label: 'پشتیبان SQL و بازیابی',
    desc: 'تولید فایل پشتیبان SQL در حافظه و بررسی صحت خواندن مجدد داده‌ها',
  },
  {
    id: 'sql_live',
    label: 'تست زنده SQL Server',
    desc: 'بررسی اتصال، تست نوشتن/حذف ایمن، ارسال تغییرات و خواندن مجدد از دیتابیس',
  },
  {
    id: 'db_audit_schema',
    label: 'آزمون ساختار و ممیزی دیتابیس (PROMPT 02)',
    desc: 'بررسی خودکار جداول و ستون‌های نسخه ۸ (کدینگ حساب، گروه کالا، چک دیجیتال/صیاد، خزانه، برگشتی، شیفت، انبارگردانی)، تریگرهای قفل دوره، ارجاعات یتیم و اصلاح فقط با تأیید مدیر',
  },
];

function createEmptyArtifacts(runTag: string): TrackedQaArtifacts {
  return {
    runTag,
    startedAt: new Date().toISOString(),
    contactIds: [],
    productIds: [],
    warehouseIds: [],
    saleInvoiceIds: [],
    purchaseInvoiceIds: [],
    inventoryVoucherIds: [],
    warehouseTransferIds: [],
    stocktakingIds: [],
    transactionIds: [],
    checkIds: [],
    journalVoucherIds: [],
    reminderIds: [],
  };
}

function loadSavedArtifacts(): TrackedQaArtifacts | null {
  try {
    const raw = localStorage.getItem(QA_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TrackedQaArtifacts;
    if (!parsed || typeof parsed.runTag !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveArtifacts(data: TrackedQaArtifacts | null): void {
  try {
    if (!data) {
      localStorage.removeItem(QA_STORAGE_KEY);
    } else {
      localStorage.setItem(QA_STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // ignore storage limits
  }
}

function countArtifacts(a: TrackedQaArtifacts | null): number {
  if (!a) return 0;
  return (
    a.contactIds.length +
    a.productIds.length +
    a.warehouseIds.length +
    a.saleInvoiceIds.length +
    a.purchaseInvoiceIds.length +
    a.inventoryVoucherIds.length +
    a.warehouseTransferIds.length +
    a.stocktakingIds.length +
    a.transactionIds.length +
    a.checkIds.length +
    a.journalVoucherIds.length +
    a.reminderIds.length
  );
}

function waitForStateFlush(ms = 90): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(() => {
      window.requestAnimationFrame(() => resolve());
    }, ms);
  });
}

function normalizeError(err: unknown): { cause: string; technical: string } {
  if (err && typeof err === 'object') {
    const anyErr = err as { cause?: string; message?: string; technicalDetail?: string };
    const cause = String(anyErr.cause || anyErr.message || 'خطای ناشناخته در اجرای مرحله تست');
    const technical = String(anyErr.technicalDetail || anyErr.message || JSON.stringify(err));
    return { cause, technical };
  }
  const text = String(err ?? 'خطای ناشناخته');
  return { cause: text, technical: text };
}

const QA_MARKER_RE = /(?:\[?عملیات تست ربات|\[?QA-(?:WH-|CHK-)?\d{6}\]?|\[عملیات تست)/i;

function qaDesc(runTag: string, label: string): string {
  return `عملیات تست ربات - ${label} [QA-${runTag}]`;
}

function hasQaMarker(text?: string | null): boolean {
  return Boolean(text && QA_MARKER_RE.test(text));
}

export const SystemQaBotPanel: React.FC = () => {
  const store = useStore();
  const storeRef = useRef(store);
  storeRef.current = store;

  const [selectedSuites, setSelectedSuites] = useState<QaSuiteId[]>([
    'master',
    'purchase',
    'sales_all_modes',
    'inventory',
    'treasury_accounting',
    'reminders',
    'backup_sql',
    'sql_live',
    'db_audit_schema',
  ]);
  const [includeRealSqlCommit, setIncludeRealSqlCommit] = useState(false);

  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<QaStepResult[]>([]);
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});
  const [artifacts, setArtifacts] = useState<TrackedQaArtifacts | null>(() => loadSavedArtifacts());
  const [cleanupPromptOpen, setCleanupPromptOpen] = useState(false);
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = useState(false);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [cleanupMessage, setCleanupMessage] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);
  const [runFinished, setRunFinished] = useState(false);
  const [dbAuditReport, setDbAuditReport] = useState<DbDiagnosticsReportDto | null>(null);
  const [dbRepairModalOpen, setDbRepairModalOpen] = useState(false);
  const [dbRepairAck, setDbRepairAck] = useState(false);
  const [dbRepairBusy, setDbRepairBusy] = useState(false);
  const [dbRepairSummary, setDbRepairSummary] = useState<string | null>(null);

  useEffect(() => {
    const saved = loadSavedArtifacts();
    if (saved && countArtifacts(saved) > 0) {
      setArtifacts(saved);
    }
  }, []);

  const toggleSuite = (id: QaSuiteId) => {
    if (running) return;
    setSelectedSuites((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const summary = useMemo(() => {
    const passed = steps.filter((s) => s.status === 'passed').length;
    const failed = steps.filter((s) => s.status === 'failed').length;
    const skipped = steps.filter((s) => s.status === 'skipped').length;
    const total = steps.length;
    const totalMs = steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
    return { passed, failed, skipped, total, totalMs };
  }, [steps]);

  const artifactTotal = countArtifacts(artifacts);

  const leftoverQaCount = useMemo(() => {
    const st = store.state;
    return (
      st.contacts.filter((c) => hasQaMarker(c.name) || hasQaMarker(c.notes)).length +
      st.products.filter((p) => hasQaMarker(p.name) || hasQaMarker(p.sku) || hasQaMarker(p.notes)).length +
      st.warehouses.filter((w) => !w.isDefault && (hasQaMarker(w.name) || hasQaMarker(w.code) || hasQaMarker(w.notes))).length +
      st.invoices.filter((i) => hasQaMarker(i.notes) || hasQaMarker(i.contactName)).length +
      st.transactions.filter((t) => hasQaMarker(t.description) || hasQaMarker(t.contactName)).length +
      (st.checks ?? []).filter((c) => hasQaMarker(c.description) || hasQaMarker(c.serialNumber)).length +
      st.journalVouchers.filter((j) => hasQaMarker(j.description) || hasQaMarker(j.contactName) || j.lines.some((l) => hasQaMarker(l.description))).length +
      (st.inventoryVouchers ?? []).filter((v) => hasQaMarker(v.notes) || hasQaMarker(v.reference)).length +
      (st.warehouseTransfers ?? []).filter((t) => hasQaMarker(t.notes)).length +
      (st.stocktakingSessions ?? []).filter((s) => hasQaMarker(s.title) || hasQaMarker(s.notes)).length +
      (st.reminders ?? []).filter((r) => hasQaMarker(r.title) || hasQaMarker(r.content)).length
    );
  }, [store.state]);

  const upsertStep = (next: QaStepResult) => {
    setSteps((prev) => {
      const idx = prev.findIndex((s) => s.id === next.id);
      if (idx === -1) return [...prev, next];
      const copy = [...prev];
      copy[idx] = next;
      return copy;
    });
  };

  const runStep = async (
    suiteId: QaSuiteId,
    id: string,
    title: string,
    fn: () => Promise<string | void> | string | void
  ): Promise<boolean> => {
    const started = performance.now();
    upsertStep({ id, suiteId, title, status: 'running' });
    try {
      const detail = await fn();
      const durationMs = Math.max(1, Math.round(performance.now() - started));
      upsertStep({
        id,
        suiteId,
        title,
        status: 'passed',
        durationMs,
        detail: detail || undefined,
      });
      return true;
    } catch (err) {
      const durationMs = Math.max(1, Math.round(performance.now() - started));
      const { cause, technical } = normalizeError(err);
      upsertStep({
        id,
        suiteId,
        title,
        status: 'failed',
        durationMs,
        errorCause: cause,
        technicalDetail: technical,
      });
      setExpandedStepIds((prev) => ({ ...prev, [id]: true }));
      return false;
    }
  };

  const handleRunBot = async () => {
    if (running || selectedSuites.length === 0) return;
    setRunning(true);
    setRunFinished(false);
    setCleanupMessage(null);
    setCleanupPromptOpen(false);
    setSteps([]);
    setExpandedStepIds({});

    const runTag = String(Date.now()).slice(-6);
    const tracked = createEmptyArtifacts(runTag);
    const persistTracked = () => {
      saveArtifacts({ ...tracked });
      setArtifacts({ ...tracked });
    };
    persistTracked();

    const date = todayISODate();
    let buyerId: string | null = null;
    let supplierId: string | null = null;
    let productId: string | null = null;
    let productBarcode = `999000${runTag}`;
    let productAltBarcode = `888000${runTag}`;
    let testWarehouseId: string | null = null;
    let primaryWarehouseId: string | null =
      storeRef.current.state.warehouses.find((w) => w.isDefault)?.id ??
      storeRef.current.state.warehouses[0]?.id ??
      null;
    let creditSaleInvoiceId: string | null = null;
    let creditSaleAmount = 0;
    let creditPurchaseInvoiceId: string | null = null;
    let creditPurchaseAmount = 0;
    let simpleCashSaleId: string | null = null;
    let totalPurchasedQty = 0;
    let totalSoldQty = 0;
    let stockAdjustDelta = 0;
    let anyFailed = false;

    const needsMaster =
      selectedSuites.includes('master') ||
      selectedSuites.includes('purchase') ||
      selectedSuites.includes('sales_all_modes') ||
      selectedSuites.includes('inventory') ||
      selectedSuites.includes('treasury_accounting') ||
      (selectedSuites.includes('sql_live') && includeRealSqlCommit);

    // ─── Suite 1: Master Data & Alternate Barcode ───
    if (needsMaster) {
      const okBuyer = await runStep('master', 'master_buyer', 'تعریف مشتری تستی', async () => {
        const created = storeRef.current.addContact({
          name: `مشتری [عملیات تست QA-${runTag}]`,
          role: 'buyer',
          phone: '09120000001',
          address: qaDesc(runTag, 'آدرس آزمایشی'),
          openingBalance: 0,
          notes: qaDesc(runTag, 'تعریف مشتری تستی'),
        });
        buyerId = created.id;
        tracked.contactIds.push(created.id);
        persistTracked();
        await waitForStateFlush();
        return `مشتری «${created.name}» با کد ${created.code} ایجاد شد.`;
      });
      if (!okBuyer) anyFailed = true;

      const okSupplier = await runStep('master', 'master_supplier', 'تعریف تأمین‌کننده تستی', async () => {
        const created = storeRef.current.addContact({
          name: `تأمین‌کننده [عملیات تست QA-${runTag}]`,
          role: 'seller',
          phone: '09120000002',
          openingBalance: 0,
          notes: qaDesc(runTag, 'تعریف تأمین‌کننده تستی'),
        });
        supplierId = created.id;
        tracked.contactIds.push(created.id);
        persistTracked();
        await waitForStateFlush();
        return `تأمین‌کننده «${created.name}» ایجاد شد.`;
      });
      if (!okSupplier) anyFailed = true;

      const okProd = await runStep('master', 'master_product', 'تعریف کالا و بررسی قیمت فروش پیش‌فرض', async () => {
        const created = storeRef.current.addProduct({
          sku: `QA-${runTag}`,
          barcode: productBarcode,
          alternateBarcodes: [],
          name: `کالا [عملیات تست QA-${runTag}]`,
          category: 'عملیات تست',
          unit: 'عدد',
          purchasePrice: 100000,
          salePrice: 150000,
          stock: 0,
          minStock: 2,
          isActive: true,
          isTaxable: true,
          taxRate: 10,
          notes: qaDesc(runTag, 'تعریف کالا تستی'),
        });
        if (!created || created.salePrice !== 150000) {
          throw {
            cause: 'قیمت فروش پیش‌فرض کالا به‌درستی ذخیره نشد.',
            technicalDetail: JSON.stringify(created),
          };
        }
        productId = created.id;
        tracked.productIds.push(created.id);
        persistTracked();
        await waitForStateFlush();
        const found = storeRef.current.state.products.find((p) => p.id === created.id);
        if (!found || Number(found.salePrice) !== 150000) {
          throw {
            cause: 'کالای ایجادشده یا قیمت فروش آن در حافظه برنامه پیدا نشد.',
            technicalDetail: `productId=${created.id}`,
          };
        }
        return `کالا با قیمت خرید ۱۰۰,۰۰۰ و قیمت فروش ۱۵۰,۰۰۰ تومان ثبت شد.`;
      });
      if (!okProd) anyFailed = true;

      const okAltBc = await runStep('master', 'master_alt_barcode', 'افزودن و شناسایی بارکد مشابه', async () => {
        if (!productId) throw new Error('کالای تستی ایجاد نشده است.');
        storeRef.current.updateProduct(productId, {
          alternateBarcodes: [productAltBarcode],
        });
        await waitForStateFlush();
        const matched = storeRef.current.state.products.find((p) =>
          (p.alternateBarcodes ?? []).includes(productAltBarcode)
        );
        if (!matched || matched.id !== productId) {
          throw {
            cause: 'بارکد مشابه به کالا متصل نشد یا در جستجو شناسایی نمی‌شود.',
            technicalDetail: `expected=${productAltBarcode}`,
          };
        }
        return `بارکد مشابه ${productAltBarcode} با موفقیت متصل و شناسایی شد.`;
      });
      if (!okAltBc) anyFailed = true;

      if (selectedSuites.includes('inventory')) {
        const okWh = await runStep('master', 'master_warehouse', 'تعریف انبار موقت برای تست انتقال', async () => {
          const whCode = `QA-WH-${runTag}`;
          const res = storeRef.current.addWarehouse({
            code: whCode,
            name: `انبار [عملیات تست QA-${runTag}]`,
            type: 'shop',
            isActive: true,
            notes: qaDesc(runTag, 'تعریف انبار موقت'),
          });
          if (!res.ok) {
            throw { cause: res.error || 'خطا در ایجاد انبار تستی', technicalDetail: JSON.stringify(res) };
          }
          await waitForStateFlush();
          const wh = storeRef.current.state.warehouses.find((w) => w.code === whCode);
          if (!wh) throw new Error('انبار تستی پس از ثبت در لیست یافت نشد.');
          testWarehouseId = wh.id;
          if (!primaryWarehouseId) primaryWarehouseId = wh.id;
          tracked.warehouseIds.push(wh.id);
          persistTracked();
          return `انبار «${wh.name}» ایجاد شد.`;
        });
        if (!okWh) anyFailed = true;
      }
    }

    // ─── Suite 2: Purchase Invoices ───
    if (selectedSuites.includes('purchase')) {
      const okPurFull = await runStep('purchase', 'pur_cash', 'ثبت فاکتور خرید نقدی (۲۰ عدد)', async () => {
        if (!supplierId || !productId) throw new Error('پیش‌نیاز تأمین‌کننده یا کالا موجود نیست.');
        const qty = 20;
        const unitPrice = 100000;
        const total = qty * unitPrice;
        const res = storeRef.current.createInvoice({
          type: 'purchase',
          date,
          contactId: supplierId,
          items: [{ productId, quantity: qty, unitPrice, lineDiscount: 0 }],
          discount: 0,
          taxPercent: 0,
          paidAmount: total,
          paymentMethod: 'bank_transfer',
          notes: qaDesc(runTag, 'فاکتور خرید نقدی'),
        });
        if (!res.ok || !res.invoice) {
          throw {
            cause: res.error || 'ثبت فاکتور خرید نقدی ناموفق بود.',
            technicalDetail: JSON.stringify(res),
          };
        }
        tracked.purchaseInvoiceIds.push(res.invoice.id);
        totalPurchasedQty += qty;
        persistTracked();
        await waitForStateFlush();
        const prodAfter = storeRef.current.state.products.find((p) => p.id === productId);
        if (!prodAfter || prodAfter.stock < totalPurchasedQty) {
          throw {
            cause: 'موجودی انبار پس از فاکتور خرید نقدی افزایش نیافت.',
            technicalDetail: `expected>=${totalPurchasedQty}, actual=${prodAfter?.stock}`,
          };
        }
        return `فاکتور خرید ${res.invoice.invoiceNumber} ثبت شد (موجودی: ${toPersianDigits(prodAfter.stock)}).`;
      });
      if (!okPurFull) anyFailed = true;

      const okPurCredit = await runStep('purchase', 'pur_credit', 'ثبت فاکتور خرید نسیه (۵ عدد)', async () => {
        if (!supplierId || !productId) throw new Error('پیش‌نیاز تأمین‌کننده یا کالا موجود نیست.');
        const qty = 5;
        const unitPrice = 100000;
        const res = storeRef.current.createInvoice({
          type: 'purchase',
          date,
          contactId: supplierId,
          items: [{ productId, quantity: qty, unitPrice, lineDiscount: 0 }],
          discount: 0,
          taxPercent: 0,
          paidAmount: 0,
          paymentMethod: 'bank_transfer',
          notes: qaDesc(runTag, 'فاکتور خرید نسیه'),
        });
        if (!res.ok || !res.invoice) {
          throw {
            cause: res.error || 'ثبت فاکتور خرید نسیه ناموفق بود.',
            technicalDetail: JSON.stringify(res),
          };
        }
        creditPurchaseInvoiceId = res.invoice.id;
        creditPurchaseAmount = res.invoice.totalAmount;
        tracked.purchaseInvoiceIds.push(res.invoice.id);
        totalPurchasedQty += qty;
        persistTracked();
        await waitForStateFlush();
        return `فاکتور خرید نسیه ${res.invoice.invoiceNumber} ثبت شد (مانده: ${toPersianDigits(creditPurchaseAmount)}).`;
      });
      if (!okPurCredit) anyFailed = true;
    }

    // Ensure enough stock exists before sales if purchase suite was unchecked
    if (
      selectedSuites.includes('sales_all_modes') &&
      !selectedSuites.includes('purchase') &&
      productId
    ) {
      const p = storeRef.current.state.products.find((x) => x.id === productId);
      if (p && p.stock < 15) {
        storeRef.current.adjustStock(productId, 20, qaDesc(runTag, 'تأمین موجودی اولیه'), date);
        stockAdjustDelta += 20;
        await waitForStateFlush();
      }
    }

    // ─── Suite 3: Sales Invoices in ALL Modes & Settlement Types ───
    if (selectedSuites.includes('sales_all_modes')) {
      const okSimpleCash = await runStep('sales_all_modes', 'sale_simple_cash', 'فروش ساده / استاندارد (نقدی)', async () => {
        if (!buyerId || !productId) throw new Error('پیش‌نیاز مشتری یا کالا موجود نیست.');
        const qty = 2;
        const unitPrice = 150000;
        const res = storeRef.current.createInvoice({
          type: 'sale',
          screenMode: 'simple',
          date,
          contactId: buyerId,
          items: [{ productId, quantity: qty, unitPrice, lineDiscount: 0 }],
          discount: 0,
          taxPercent: 0,
          paidAmount: qty * unitPrice,
          paymentMethod: 'pos',
          notes: qaDesc(runTag, 'فاکتور فروش ساده نقدی'),
        });
        if (!res.ok || !res.invoice) {
          throw { cause: res.error || 'خطا در فروش ساده نقدی', technicalDetail: JSON.stringify(res) };
        }
        simpleCashSaleId = res.invoice.id;
        tracked.saleInvoiceIds.push(res.invoice.id);
        totalSoldQty += qty;
        persistTracked();
        await waitForStateFlush();
        return `فاکتور ${res.invoice.invoiceNumber} (ساده نقدی) ثبت شد.`;
      });
      if (!okSimpleCash) anyFailed = true;

      const okSimpleCredit = await runStep('sales_all_modes', 'sale_simple_credit', 'فروش ساده / استاندارد (نسیه کامل)', async () => {
        if (!buyerId || !productId) throw new Error('پیش‌نیاز مشتری یا کالا موجود نیست.');
        const qty = 2;
        const unitPrice = 150000;
        const res = storeRef.current.createInvoice({
          type: 'sale',
          screenMode: 'simple',
          date,
          contactId: buyerId,
          items: [{ productId, quantity: qty, unitPrice, lineDiscount: 0 }],
          discount: 0,
          taxPercent: 0,
          paidAmount: 0,
          paymentMethod: 'cash',
          notes: qaDesc(runTag, 'فاکتور فروش ساده نسیه'),
        });
        if (!res.ok || !res.invoice) {
          throw { cause: res.error || 'خطا در فروش ساده نسیه', technicalDetail: JSON.stringify(res) };
        }
        creditSaleInvoiceId = res.invoice.id;
        creditSaleAmount = res.invoice.totalAmount;
        tracked.saleInvoiceIds.push(res.invoice.id);
        totalSoldQty += qty;
        persistTracked();
        await waitForStateFlush();
        return `فاکتور ${res.invoice.invoiceNumber} (نسیه کامل) ثبت شد.`;
      });
      if (!okSimpleCredit) anyFailed = true;

      const okSimplePartial = await runStep('sales_all_modes', 'sale_simple_partial', 'فروش ساده / استاندارد (پرداخت ترکیبی / جزئی)', async () => {
        if (!buyerId || !productId) throw new Error('پیش‌نیاز مشتری یا کالا موجود نیست.');
        const qty = 2;
        const unitPrice = 150000;
        const res = storeRef.current.createInvoice({
          type: 'sale',
          screenMode: 'simple',
          date,
          contactId: buyerId,
          items: [{ productId, quantity: qty, unitPrice, lineDiscount: 10000 }],
          discount: 5000,
          taxPercent: 0,
          paidAmount: 100000,
          paymentMethod: 'cash',
          notes: qaDesc(runTag, 'فاکتور فروش ترکیبی/جزئی'),
        });
        if (!res.ok || !res.invoice) {
          throw { cause: res.error || 'خطا در فروش ترکیبی/جزئی', technicalDetail: JSON.stringify(res) };
        }
        tracked.saleInvoiceIds.push(res.invoice.id);
        totalSoldQty += qty;
        persistTracked();
        await waitForStateFlush();
        return `فاکتور ${res.invoice.invoiceNumber} (جزئی) ثبت شد.`;
      });
      if (!okSimplePartial) anyFailed = true;

      const okHyper = await runStep('sales_all_modes', 'sale_hypermarket', 'فروش مدل هایپرمارکتی (POS)', async () => {
        if (!buyerId || !productId) throw new Error('پیش‌نیاز مشتری یا کالا موجود نیست.');
        const qty = 1;
        const unitPrice = 150000;
        const res = storeRef.current.createInvoice({
          type: 'sale',
          screenMode: 'hypermarket',
          date,
          contactId: buyerId,
          items: [{ productId, quantity: qty, unitPrice, lineDiscount: 0 }],
          discount: 0,
          taxPercent: 10,
          paidAmount: 165000,
          cashReceived: 200000,
          changeAmount: 35000,
          paymentMethod: 'cash',
          notes: qaDesc(runTag, 'فاکتور فروش هایپرمارکتی'),
        });
        if (!res.ok || !res.invoice) {
          throw { cause: res.error || 'خطا در فروش هایپرمارکتی', technicalDetail: JSON.stringify(res) };
        }
        tracked.saleInvoiceIds.push(res.invoice.id);
        totalSoldQty += qty;
        persistTracked();
        await waitForStateFlush();
        return `فاکتور ${res.invoice.invoiceNumber} (هایپرمارکت با مالیات ۱۰٪) ثبت شد.`;
      });
      if (!okHyper) anyFailed = true;

      const okRestaurant = await runStep('sales_all_modes', 'sale_restaurant', 'فروش مدل رستورانی (سالن و میز)', async () => {
        if (!buyerId || !productId) throw new Error('پیش‌نیاز مشتری یا کالا موجود نیست.');
        const qty = 1;
        const unitPrice = 150000;
        const res = storeRef.current.createInvoice({
          type: 'sale',
          screenMode: 'restaurant',
          orderType: 'dine_in',
          tableNumber: 99,
          guestCount: 2,
          serviceFee: 15000,
          packagingFee: 5000,
          date,
          contactId: buyerId,
          items: [{ productId, quantity: qty, unitPrice, lineDiscount: 0 }],
          discount: 0,
          taxPercent: 0,
          paidAmount: 170000,
          paymentMethod: 'pos',
          notes: qaDesc(runTag, 'فاکتور فروش رستورانی'),
        });
        if (!res.ok || !res.invoice) {
          throw { cause: res.error || 'خطا در فروش رستورانی', technicalDetail: JSON.stringify(res) };
        }
        tracked.saleInvoiceIds.push(res.invoice.id);
        totalSoldQty += qty;
        persistTracked();
        await waitForStateFlush();
        return `فاکتور ${res.invoice.invoiceNumber} (رستورانی میز ۹۹) ثبت شد.`;
      });
      if (!okRestaurant) anyFailed = true;

      const okEdit = await runStep('sales_all_modes', 'sale_edit', 'ویرایش فاکتور فروش ثبت‌شده', async () => {
        if (!simpleCashSaleId || !buyerId || !productId) {
          throw new Error('فاکتور فروش ساده نقدی برای ویرایش موجود نیست.');
        }
        const res = storeRef.current.updateInvoice(simpleCashSaleId, {
          type: 'sale',
          screenMode: 'simple',
          date,
          contactId: buyerId,
          items: [{ productId, quantity: 2, unitPrice: 150000, lineDiscount: 0 }],
          discount: 0,
          taxPercent: 0,
          paidAmount: 300000,
          paymentMethod: 'pos',
          notes: qaDesc(runTag, 'ویرایش فاکتور فروش ساده'),
        });
        if (!res.ok) {
          throw { cause: res.error || 'ویرایش فاکتور ناموفق بود.', technicalDetail: JSON.stringify(res) };
        }
        await waitForStateFlush();
        return 'ویرایش فاکتور و بازسازی سند مرتبط با موفقیت انجام شد.';
      });
      if (!okEdit) anyFailed = true;

      const okStockCheck = await runStep('sales_all_modes', 'sale_stock_verify', 'کنترل دقت موجودی کالا پس از خرید و فروش‌ها', async () => {
        if (!productId) throw new Error('کالای تستی یافت نشد.');
        const prod = storeRef.current.state.products.find((p) => p.id === productId);
        const expected = totalPurchasedQty + stockAdjustDelta - totalSoldQty;
        if (!prod || Math.abs(prod.stock - expected) > 0.001) {
          throw {
            cause: `عدم تطابق موجودی کالا! مقدار مورد انتظار ${expected} و مقدار واقعی ${prod?.stock}.`,
            technicalDetail: `purchased=${totalPurchasedQty}, adjust=${stockAdjustDelta}, sold=${totalSoldQty}, actual=${prod?.stock}`,
          };
        }
        return `موجودی دقیقاً برابر ${toPersianDigits(expected)} عدد است.`;
      });
      if (!okStockCheck) anyFailed = true;
    }

    // ─── Suite 4: Inventory Operations ───
    if (selectedSuites.includes('inventory')) {
      const okAdjust = await runStep('inventory', 'inv_adjust', 'تعدیل موجودی انبار (+۲ عدد)', async () => {
        if (!productId) throw new Error('کالای تستی موجود نیست.');
        const ok = storeRef.current.adjustStock(
          productId,
          2,
          qaDesc(runTag, 'تعدیل موجودی انبار'),
          date
        );
        if (!ok) throw new Error('ثبت تعدیل موجودی ناموفق بود.');
        stockAdjustDelta += 2;
        await waitForStateFlush();
        return 'تعدیل افزایش ۲ عددی ثبت شد.';
      });
      if (!okAdjust) anyFailed = true;

      const okVoucher = await runStep('inventory', 'inv_voucher', 'ثبت رسید انبار (Inventory Voucher)', async () => {
        if (!productId || !primaryWarehouseId) {
          throw new Error('کالا یا انبار پیش‌فرض برای صدور رسید موجود نیست.');
        }
        const res = storeRef.current.createInventoryVoucher({
          kind: 'receipt',
          date,
          warehouseId: primaryWarehouseId,
          items: [{ productId, quantity: 1, unitCost: 100000 }],
          reference: `QA-${runTag}`,
          notes: qaDesc(runTag, 'رسید انبار'),
          createJournalEntry: true,
        });
        if (!res.ok || !res.voucher) {
          throw { cause: res.error || 'خطا در صدور رسید انبار', technicalDetail: JSON.stringify(res) };
        }
        tracked.inventoryVoucherIds.push(res.voucher.id);
        persistTracked();
        await waitForStateFlush();
        return `رسید انبار ${res.voucher.voucherNumber} ثبت شد.`;
      });
      if (!okVoucher) anyFailed = true;

      const okTransfer = await runStep('inventory', 'inv_transfer', 'انتقال بین انبارها', async () => {
        if (!productId || !primaryWarehouseId || !testWarehouseId || primaryWarehouseId === testWarehouseId) {
          return 'انبار دوم برای انتقال در دسترس نبود (رد شد).';
        }
        const res = storeRef.current.createWarehouseTransfer({
          date,
          fromWarehouseId: primaryWarehouseId,
          toWarehouseId: testWarehouseId,
          reason: 'restock',
          status: 'completed',
          items: [{ productId, quantity: 1 }],
          affectsSellableStock: false,
          createJournalEntry: false,
          notes: qaDesc(runTag, 'انتقال بین انبارها'),
        });
        if (!res.ok || !res.transfer) {
          throw { cause: res.error || 'خطا در ثبت انتقال بین انبار', technicalDetail: JSON.stringify(res) };
        }
        tracked.warehouseTransferIds.push(res.transfer.id);
        persistTracked();
        await waitForStateFlush();
        return `حواله انتقال ${res.transfer.transferNumber} ثبت شد.`;
      });
      if (!okTransfer) anyFailed = true;

      const okStocktake = await runStep('inventory', 'inv_stocktake', 'ایجاد جلسه انبارگردانی', async () => {
        if (!productId || !primaryWarehouseId) throw new Error('کالا یا انبار موجود نیست.');
        const res = storeRef.current.createStocktakingSession({
          title: qaDesc(runTag, 'جلسه انبارگردانی'),
          date,
          warehouseId: primaryWarehouseId,
          counterName: 'ربات تست',
          productIds: [productId],
          notes: qaDesc(runTag, 'انبارگردانی آزمایشی'),
        });
        if (!res.ok || !res.session) {
          throw { cause: res.error || 'خطا در ایجاد انبارگردانی', technicalDetail: JSON.stringify(res) };
        }
        tracked.stocktakingIds.push(res.session.id);
        persistTracked();
        await waitForStateFlush();
        return `جلسه انبارگردانی ${res.session.sessionNumber} ایجاد شد.`;
      });
      if (!okStocktake) anyFailed = true;
    }

    // ─── Suite 5: Treasury, Checks & Accounting Balance ───
    if (selectedSuites.includes('treasury_accounting')) {
      const okReceipt = await runStep('treasury_accounting', 'tr_receipt', 'ثبت دریافت وجه (خزانه‌داری)', async () => {
        if (!buyerId) throw new Error('مشتری تستی موجود نیست.');
        const tx = storeRef.current.addTransaction({
          type: 'receipt',
          date,
          contactId: buyerId,
          amount: Math.min(50000, creditSaleAmount || 50000),
          method: 'cash',
          linkedInvoiceId: creditSaleInvoiceId ?? undefined,
          description: qaDesc(runTag, 'دریافت وجه خزانه‌داری'),
        });
        if (!tx) throw new Error('ثبت دریافت وجه ناموفق بود.');
        tracked.transactionIds.push(tx.id);
        persistTracked();
        await waitForStateFlush();
        return `تراکنش دریافت ${tx.referenceNumber || tx.id} ثبت شد.`;
      });
      if (!okReceipt) anyFailed = true;

      const okPayment = await runStep('treasury_accounting', 'tr_payment', 'ثبت پرداخت وجه (خزانه‌داری)', async () => {
        if (!supplierId) throw new Error('تأمین‌کننده تستی موجود نیست.');
        const tx = storeRef.current.addTransaction({
          type: 'payment',
          date,
          contactId: supplierId,
          amount: Math.min(50000, creditPurchaseAmount || 50000),
          method: 'bank_transfer',
          linkedInvoiceId: creditPurchaseInvoiceId ?? undefined,
          description: qaDesc(runTag, 'پرداخت وجه خزانه‌داری'),
        });
        if (!tx) throw new Error('ثبت پرداخت وجه ناموفق بود.');
        tracked.transactionIds.push(tx.id);
        persistTracked();
        await waitForStateFlush();
        return `تراکنش پرداخت ${tx.referenceNumber || tx.id} ثبت شد.`;
      });
      if (!okPayment) anyFailed = true;

      const okCheck = await runStep('treasury_accounting', 'tr_check', 'ثبت چک دریافتی و تغییر وضعیت', async () => {
        if (!buyerId) throw new Error('مشتری تستی موجود نیست.');
        const serial = `QA-CHK-${runTag}`;
        const res = storeRef.current.addCheck({
          serialNumber: serial,
          sayadId: `1234567890${runTag}`,
          type: 'received',
          status: 'in_hand',
          bankName: 'بانک ملی',
          amount: 100000,
          issueDate: date,
          dueDate: date,
          contactId: buyerId,
          contactName: `مشتری [عملیات تست QA-${runTag}]`,
          description: qaDesc(runTag, 'چک دریافتی'),
        });
        if (!res.ok) {
          throw { cause: res.error || 'خطا در ثبت چک دریافتی', technicalDetail: JSON.stringify(res) };
        }
        await waitForStateFlush();
        const chk = storeRef.current.state.checks.find((c) => c.serialNumber === serial);
        if (!chk) throw new Error('چک ثبت‌شده در فهرست چک‌ها یافت نشد.');
        tracked.checkIds.push(chk.id);
        persistTracked();
        storeRef.current.updateCheckStatus(chk.id, 'cleared');
        await waitForStateFlush();
        return `چک ${serial} ثبت و وضعیت آن به پاس‌شده تغییر کرد.`;
      });
      if (!okCheck) anyFailed = true;

      const okManualJv = await runStep('treasury_accounting', 'acc_manual_jv', 'ثبت سند حسابداری دستی تراز', async () => {
        const res = storeRef.current.addManualJournalVoucher({
          date,
          description: qaDesc(runTag, 'سند حسابداری دستی'),
          contactId: buyerId ?? undefined,
          lines: [
            {
              accountCode: '1101',
              accountName: 'صندوق',
              description: qaDesc(runTag, 'سطر بدهکار سند دستی'),
              debit: 50000,
              credit: 0,
            },
            {
              accountCode: '1103',
              accountName: 'حساب‌های دریافتنی',
              description: qaDesc(runTag, 'سطر بستانکار سند دستی'),
              debit: 0,
              credit: 50000,
            },
          ],
        });
        if (!res.ok || !res.voucher) {
          throw { cause: res.error || 'خطا در ثبت سند حسابداری دستی', technicalDetail: JSON.stringify(res) };
        }
        tracked.journalVoucherIds.push(res.voucher.id);
        persistTracked();
        await waitForStateFlush();
        return `سند ${res.voucher.voucherNumber} ثبت شد.`;
      });
      if (!okManualJv) anyFailed = true;

      const okBalance = await runStep('treasury_accounting', 'acc_balance_audit', 'کنترل تراز بدهکار و بستانکار تمام اسناد تستی', async () => {
        const testJvs = storeRef.current.state.journalVouchers.filter(
          (jv) =>
            tracked.journalVoucherIds.includes(jv.id) ||
            (jv.description ?? '').includes(`QA-${runTag}`) ||
            (jv.linkedInvoiceId &&
              (tracked.saleInvoiceIds.includes(jv.linkedInvoiceId) ||
                tracked.purchaseInvoiceIds.includes(jv.linkedInvoiceId)))
        );
        const unbalanced = testJvs.filter(
          (jv) => Math.abs((jv.totalDebit ?? 0) - (jv.totalCredit ?? 0)) > 1
        );
        if (unbalanced.length > 0) {
          throw {
            cause: `${toPersianDigits(unbalanced.length)} سند حسابداری نامتراز شناسایی شد.`,
            technicalDetail: unbalanced
              .map((jv) => `${jv.voucherNumber}: debit=${jv.totalDebit}, credit=${jv.totalCredit}`)
              .join(' | '),
          };
        }
        return `${toPersianDigits(testJvs.length)} سند بررسی شد؛ همه کاملاً تراز هستند.`;
      });
      if (!okBalance) anyFailed = true;
    }

    // ─── Suite 6: Reminders & Notes ───
    if (selectedSuites.includes('reminders')) {
      const okRem = await runStep('reminders', 'rem_crud', 'ثبت، ویرایش و پیگیری یادآوری و یادداشت', async () => {
        const created = storeRef.current.addReminder({
          kind: 'reminder',
          title: qaDesc(runTag, 'یادآوری'),
          content: qaDesc(runTag, 'بررسی عملکرد یادآوری و پیگیری در پیشخوان'),
          date,
          time: '12:00',
          priority: 'high',
          status: 'pending',
          showOnDashboard: true,
        });
        tracked.reminderIds.push(created.id);
        persistTracked();
        await waitForStateFlush();
        storeRef.current.updateReminder(created.id, { status: 'in_progress' });
        storeRef.current.addReminderFollowUp(created.id, qaDesc(runTag, 'پیگیری آزمایشی'), 'done', 'ربات تست');
        await waitForStateFlush();
        const found = (storeRef.current.state.reminders ?? []).find((r) => r.id === created.id);
        if (!found || found.status !== 'done' || (found.followUps?.length ?? 0) < 1) {
          throw {
            cause: 'وضعیت یا پیگیری یادآوری به‌درستی ذخیره نشد.',
            technicalDetail: JSON.stringify(found),
          };
        }
        return 'یادآوری ایجاد، ویرایش و پیگیری آن ثبت شد.';
      });
      if (!okRem) anyFailed = true;
    }

    // ─── Suite 7: SQL Backup Export & Round-trip Parse Verification ───
    if (selectedSuites.includes('backup_sql')) {
      const okBackup = await runStep('backup_sql', 'backup_sql_roundtrip', 'تولید پشتیبان SQL و تست خواندن مجدد', async () => {
        const { sql: sqlDump, sizeBytes } = serializeStoreSqlBackup(storeRef.current.state);
        if (!sqlDump || sqlDump.length < 100 || !/(INSERT\s+INTO|MERGE\s+\[dbo\])/i.test(sqlDump)) {
          throw {
            cause: 'خروجی پشتیبان SQL خالی یا ناقص تولید شد.',
            technicalDetail: `length=${sqlDump?.length ?? 0}`,
          };
        }
        const extracted = extractStoreStateJson(sqlDump);
        const parsed = JSON.parse(extracted) as { products?: Array<{ id: string }>; invoices?: Array<{ id: string }> };
        if (productId && !(parsed.products ?? []).some((p) => p.id === productId)) {
          throw {
            cause: 'کالای تستی در نسخه پشتیبان SQL بازخوانی نشد.',
            technicalDetail: `missing productId=${productId}`,
          };
        }
        return `پشتیبان SQL معتبر است (${toPersianDigits(Math.max(1, Math.round(sizeBytes / 1024)))} کیلوبایت) و بازیابی آن تأیید شد.`;
      });
      if (!okBackup) anyFailed = true;
    }

    // ─── Suite 8: Live SQL Server Verification ───
    if (selectedSuites.includes('sql_live')) {
      let sqlConnected = false;
      const okStatus = await runStep('sql_live', 'sql_status', 'بررسی وضعیت اتصال به SQL Server', async () => {
        const st = await fetchSqlSetupStatus();
        sqlConnected = Boolean(st.connected);
        if (!st.connected) {
          return 'اتصال فعال SQL Server برقرار نیست (سایر تست‌های لوکال انجام شدند).';
        }
        return `متصل به دیتابیس «${st.config?.database ?? '—'}» روی سرور «${st.config?.server ?? '—'}».`;
      });
      if (!okStatus) anyFailed = true;

      if (sqlConnected) {
        const okWrite = await runStep('sql_live', 'sql_write_verify', 'تست نوشتن، خواندن و حذف ایمن در SQL Server', async () => {
          const res = await verifySqlWriteApi({
            keepRow: false,
            note: qaDesc(runTag, 'تست نوشتن و حذف SQL'),
          });
          if (!res.ok) {
            throw {
              cause: res.error || 'نوشتن در جدول تست SQL Server ناموفق بود.',
              technicalDetail: JSON.stringify(res),
            };
          }
          return `عملیات Write/Read/Delete با موفقیت انجام شد (${toPersianDigits(res.latencyMs ?? 1)}ms).`;
        });
        if (!okWrite) anyFailed = true;

        const okSync = await runStep('sql_live', 'sql_sync_roundtrip', 'همگام‌سازی فوری با جداول SQL Server و بازیابی', async () => {
          const flushRes = await flushSqlOutbox();
          if (flushRes.error) {
            throw {
              cause: flushRes.error || 'ارسال تغییرات به SQL Server با خطا مواجه شد.',
              technicalDetail: JSON.stringify(flushRes),
            };
          }
          const pullRes = await pullSqlSnapshot();
          if (!pullRes.ok) {
            throw {
              cause: pullRes.error || 'خواندن مجدد داده‌ها از SQL Server با خطا مواجه شد.',
              technicalDetail: JSON.stringify(pullRes),
            };
          }
          return `ارسال و خواندن مجدد از SQL Server موفق بود (${toPersianDigits(pullRes.totalRecords ?? 0)} رکورد).`;
        });
        if (!okSync) anyFailed = true;

        if (includeRealSqlCommit && buyerId && productId) {
          const okCommit = await runStep(
            'sql_live',
            'sql_atomic_credit_commit',
            'ثبت اتمیک واقعی فاکتور فروش نسیه در SQL Server',
            async () => {
              const token = localStorage.getItem('mizan_auth_token') || '';
              const resp = await fetch('/api/documents/commit', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({
                  operationId: createOperationIdForDocument(),
                  docType: 'sale_invoice',
                  date,
                  contactId: buyerId,
                  paymentMethod: 'cash',
                  discount: 0,
                  taxPercent: 0,
                  paidAmount: 0,
                  notes: qaDesc(runTag, 'فاکتور فروش نسیه اتمیک SQL'),
                  items: [
                    {
                      productId,
                      quantity: 1,
                      unitPrice: 150000,
                      lineDiscount: 0,
                    },
                  ],
                }),
              });
              const data = (await resp.json().catch(() => ({}))) as {
                ok?: boolean;
                error?: string;
                code?: string;
                verified?: { invoiceNumber?: string };
              };
              if (!resp.ok || !data.ok) {
                throw {
                  cause: data.error || `خطا در ثبت اتمیک سرور (کد ${resp.status})`,
                  technicalDetail: JSON.stringify(data),
                };
              }
              tracked.sqlAtomicCommittedRef = data.verified?.invoiceNumber;
              persistTracked();
              return `فاکتور اتمیک نسیه ${data.verified?.invoiceNumber ?? ''} در SQL Server ثبت شد.`;
            }
          );
          if (!okCommit) anyFailed = true;
        }
      }
    }

    // ─── Suite 9: Database Structure Audit & Approved Repairs (PROMPT 02) ───
    if (selectedSuites.includes('db_audit_schema')) {
      setDbAuditReport(null);
      setDbRepairSummary(null);
      const okFetch = await runStep(
        'db_audit_schema',
        'db_audit_fetch',
        'اجرای ممیزی کامل ساختار و سلامت دیتابیس (SQL Server)',
        async () => {
          const report = await fetchDbDiagnosticsReportApi();
          setDbAuditReport(report);
          if (!report.connected) {
            return 'SQL Server متصل نیست؛ پس از اتصال، تمام آزمون‌های ساختار نسخه ۸، کدینگ، گروه کالا، چک دیجیتال/صیاد، خزانه و تریگرها به‌صورت خودکار بررسی می‌شوند.';
          }
          for (const chk of report.checks) {
            const mappedStatus: StepStatus =
              chk.status === 'pass'
                ? 'passed'
                : chk.status === 'skipped_offline'
                  ? 'skipped'
                  : 'failed';
            upsertStep({
              id: `db_chk_${chk.id}`,
              suiteId: 'db_audit_schema',
              title: chk.title,
              status: mappedStatus,
              detail: chk.status === 'pass' ? chk.detail : undefined,
              errorCause:
                chk.status === 'pass'
                  ? undefined
                  : `${chk.status === 'warn' ? '[هشدار] ' : ''}${chk.detail}`,
              technicalDetail:
                chk.status === 'pass'
                  ? undefined
                  : [
                      chk.impact ? `تأثیر: ${chk.impact}` : '',
                      chk.canAutoRepair && chk.repairLabel
                        ? `قابل اصلاح با تأیید مدیر: ${chk.repairLabel}`
                        : '',
                      chk.manualGuidance ? `راهنما: ${chk.manualGuidance}` : '',
                    ]
                      .filter(Boolean)
                      .join(' | ') || chk.detail,
            });
            if (chk.status === 'fail' || chk.status === 'warn') {
              anyFailed = anyFailed || chk.status === 'fail';
              setExpandedStepIds((prev) => ({ ...prev, [`db_chk_${chk.id}`]: true }));
            }
          }
          return `ممیزی انجام شد: ${toPersianDigits(report.summary.passed)} سالم، ${toPersianDigits(report.summary.warnings)} هشدار، ${toPersianDigits(report.summary.failed)} نیازمند اصلاح (نسخه اسکیما: v${toPersianDigits(report.schemaVersion)} از v${toPersianDigits(report.latestSchemaVersion)}).`;
        }
      );
      if (!okFetch) anyFailed = true;
    }

    tracked.finishedAt = new Date().toISOString();
    persistTracked();
    setRunning(false);
    setRunFinished(true);
    if (countArtifacts(tracked) > 0) {
      setCleanupPromptOpen(true);
    }
    storeRef.current.notify(
      anyFailed
        ? 'تست خودکار پایان یافت؛ برخی مراحل دارای خطا بودند.'
        : 'تمامی مراحل تست خودکار بدون خطا با موفقیت انجام شد!',
      anyFailed ? 'error' : 'success'
    );
  };

  const handleCleanupTestData = async (sweepAll = false) => {
    if ((!artifacts && !sweepAll) || cleanupBusy) return;
    setCleanupBusy(true);
    setCleanupMessage(null);

    try {
      const res = storeRef.current.purgeQaBotRecords({
        runTag: artifacts?.runTag,
        contactIds: artifacts?.contactIds,
        productIds: artifacts?.productIds,
        warehouseIds: artifacts?.warehouseIds,
        invoiceIds: [
          ...(artifacts?.saleInvoiceIds ?? []),
          ...(artifacts?.purchaseInvoiceIds ?? []),
        ],
        inventoryVoucherIds: artifacts?.inventoryVoucherIds,
        warehouseTransferIds: artifacts?.warehouseTransferIds,
        stocktakingIds: artifacts?.stocktakingIds,
        transactionIds: artifacts?.transactionIds,
        checkIds: artifacts?.checkIds,
        journalVoucherIds: artifacts?.journalVoucherIds,
        reminderIds: artifacts?.reminderIds,
        sweepAllQaMarkers: sweepAll || !artifacts?.runTag,
      });

      await waitForStateFlush(200);

      // Flush deletes to SQL Server immediately if connected
      let sqlNote = '';
      if (storeRef.current.sqlSync.connected) {
        const flushRes = await flushSqlOutbox();
        if (flushRes.error) {
          sqlNote = ` (هشدار همگام‌سازی حذف با SQL: ${flushRes.error})`;
        } else if (flushRes.flushed > 0) {
          sqlNote = ` (${toPersianDigits(flushRes.flushed)} تغییر حذف به SQL Server ارسال شد)`;
        }
      }

      const deletedCounts: string[] = [];
      if (res.counts.invoices) deletedCounts.push(`${toPersianDigits(res.counts.invoices)} فاکتور`);
      if (res.counts.journalVouchers) deletedCounts.push(`${toPersianDigits(res.counts.journalVouchers)} سند حسابداری`);
      if (res.counts.transactions) deletedCounts.push(`${toPersianDigits(res.counts.transactions)} تراکنش`);
      if (res.counts.checks) deletedCounts.push(`${toPersianDigits(res.counts.checks)} چک`);
      if (res.counts.inventoryVouchers) deletedCounts.push(`${toPersianDigits(res.counts.inventoryVouchers)} رسید/حواله`);
      if (res.counts.warehouseTransfers) deletedCounts.push(`${toPersianDigits(res.counts.warehouseTransfers)} انتقال انبار`);
      if (res.counts.stocktakingSessions) deletedCounts.push(`${toPersianDigits(res.counts.stocktakingSessions)} انبارگردانی`);
      if (res.counts.stockMovements) deletedCounts.push(`${toPersianDigits(res.counts.stockMovements)} گردش انبار`);
      if (res.counts.invoiceAuditLogs) deletedCounts.push(`${toPersianDigits(res.counts.invoiceAuditLogs)} لاگ فاکتور`);
      if (res.counts.reminders) deletedCounts.push(`${toPersianDigits(res.counts.reminders)} یادآوری`);
      if (res.counts.products) deletedCounts.push(`${toPersianDigits(res.counts.products)} کالا`);
      if (res.counts.contacts) deletedCounts.push(`${toPersianDigits(res.counts.contacts)} طرف‌حساب`);
      if (res.counts.warehouses) deletedCounts.push(`${toPersianDigits(res.counts.warehouses)} انبار`);

      if (res.remainingTaggedCount === 0) {
        saveArtifacts(null);
        setArtifacts(null);
        setCleanupPromptOpen(false);
        setCleanupConfirmOpen(false);
        setCleanupMessage(
          deletedCounts.length > 0
            ? `تمامی عملیات و اسناد تست به‌صورت کامل حذف شد: ${deletedCounts.join('، ')}.${sqlNote}`
            : 'هیچ رکورد یا سند تستی در سیستم باقی نمانده بود.'
        );
        storeRef.current.notify('تمامی رکوردها و اسناد آزمایشی ربات تست حذف شدند.', 'success');
      } else {
        setCleanupConfirmOpen(false);
        setCleanupMessage(
          `${deletedCounts.join('، ')} حذف شد، اما ${toPersianDigits(res.remainingTaggedCount)} مورد هنوز باقیمانده است.${sqlNote}`
        );
        storeRef.current.notify(
          `${toPersianDigits(res.remainingTaggedCount)} رکورد تستی هنوز باقی مانده است؛ مجدداً پاکسازی همه را بزنید.`,
          'error'
        );
      }
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleApplyApprovedDbRepairsFromBot = async () => {
    const actionIds: DbRepairActionIdDto[] = dbAuditReport?.repairableActionIds ?? [];
    if (!dbRepairAck || actionIds.length === 0 || dbRepairBusy) return;
    setDbRepairBusy(true);
    setDbRepairSummary(null);
    try {
      const res = await runApprovedDbRepairsApi({
        confirmed: true,
        actionIds,
      });
      setDbAuditReport(res.report);
      for (const chk of res.report.checks) {
        const mappedStatus: StepStatus =
          chk.status === 'pass'
            ? 'passed'
            : chk.status === 'skipped_offline'
              ? 'skipped'
              : 'failed';
        upsertStep({
          id: `db_chk_${chk.id}`,
          suiteId: 'db_audit_schema',
          title: chk.title,
          status: mappedStatus,
          detail: chk.status === 'pass' ? chk.detail : undefined,
          errorCause:
            chk.status === 'pass'
              ? undefined
              : `${chk.status === 'warn' ? '[هشدار] ' : ''}${chk.detail}`,
          technicalDetail:
            chk.status === 'pass'
              ? undefined
              : [
                  chk.impact ? `تأثیر: ${chk.impact}` : '',
                  chk.manualGuidance ? `راهنما: ${chk.manualGuidance}` : '',
                ]
                  .filter(Boolean)
                  .join(' | ') || chk.detail,
        });
      }
      setDbRepairModalOpen(false);
      setDbRepairAck(false);
      const msg = res.ok
        ? `تمامی اصلاحات تأییدشده با موفقیت اعمال و مجدداً آزمون شدند (${toPersianDigits(res.results.length)} اقدام${res.auditLogged ? ' · ثبت در زنجیره ممیزی' : ''}).`
        : res.error || 'برخی اصلاحات با خطا مواجه شدند؛ جزئیات در فهرست آزمون‌ها قابل مشاهده است.';
      setDbRepairSummary(msg);
      storeRef.current.notify(msg, res.ok ? 'success' : 'error');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'اجرای اصلاحات تأییدشده دیتابیس ناموفق بود.';
      setDbRepairSummary(msg);
      storeRef.current.notify(msg, 'error');
    } finally {
      setDbRepairBusy(false);
    }
  };

  const handleCopyReport = async () => {
    const lines = [
      `گزارش ربات تست خودکار سیستم میزان`,
      `زمان: ${new Date().toLocaleString('fa-IR')}`,
      `نتیجه: ${summary.passed} موفق | ${summary.failed} خطا | کل: ${summary.total}`,
      '---',
      ...steps.map((s) => {
        const icon = s.status === 'passed' ? '✅' : s.status === 'failed' ? '❌' : '•';
        let row = `${icon} [${s.suiteId}] ${s.title} (${s.durationMs ?? 0}ms)`;
        if (s.detail) row += `\n   توضیح: ${s.detail}`;
        if (s.errorCause) row += `\n   علت خطا: ${s.errorCause}`;
        if (s.technicalDetail) row += `\n   جزئیات فنی: ${s.technicalDetail}`;
        return row;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      storeRef.current.notify('امکان کپی گزارش در حافظه کلیپ‌بورد وجود نداشت.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 flex items-center justify-center shrink-0">
            <Bot className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              ربات تست خودکار تمامی مراحل سیستم
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-6">
              تمامی عملیات اصلی (کالا، بارکد مشابه، فاکتور خرید، فروش در تمام مدل‌ها، انبار، خزانه‌داری، چک، تراز اسناد، یادآوری، پشتیبان SQL و اتصال دیتابیس) را با داده‌های علامت‌گذاری‌شده اجرا می‌کند و در پایان گزینه حذف یکجای عملیات تست را نمایش می‌دهد.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {steps.length > 0 && (
            <button
              type="button"
              onClick={() => void handleCopyReport()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              {copiedReport ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
              <span>{copiedReport ? 'کپی شد' : 'کپی گزارش'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={running || selectedSuites.length === 0}
            onClick={() => void handleRunBot()}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs sm:text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            <span>{running ? 'در حال اجرای تست...' : 'شروع تست کامل'}</span>
          </button>
        </div>
      </div>

      {/* Post-Run Cleanup Prompt Banner */}
      {cleanupPromptOpen && artifactTotal > 0 && (
        <div
          className={`p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
            summary.failed === 0
              ? 'bg-emerald-50 border-emerald-300'
              : 'bg-amber-50 border-amber-300'
          }`}
        >
          <div className="flex items-start gap-3">
            {summary.failed === 0 ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <div
                className={`text-sm font-bold ${
                  summary.failed === 0 ? 'text-emerald-950' : 'text-amber-950'
                }`}
              >
                {summary.failed === 0
                  ? 'تمامی مراحل بدون خطا انجام شد! آیا عملیات انجام‌شده جهت تست حذف شوند؟'
                  : `تست با ${toPersianDigits(summary.failed)} خطا پایان یافت. پس از بررسی می‌توانید رکوردهای تست را حذف کنید.`}
              </div>
              <div
                className={`text-xs leading-5 ${
                  summary.failed === 0 ? 'text-emerald-800' : 'text-amber-900'
                }`}
              >
                مجموعاً <strong>{toPersianDigits(artifactTotal)} رکورد آزمایشی</strong> با برچسب{' '}
                <span dir="ltr" className="font-mono font-semibold">
                  QA-{artifacts?.runTag}
                </span>{' '}
                ثبت شده است. حذف این موارد به هیچ‌یک از داده‌های واقعی شما آسیبی نمی‌زند.
                {artifacts?.sqlAtomicCommittedRef && (
                  <span className="block mt-1 font-semibold">
                    توجه: فاکتور اتمیک SQL با شماره {artifacts.sqlAtomicCommittedRef} به‌دلیل قفل حسابداری دیتابیس اصلی باقی می‌ماند.
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCleanupPromptOpen(false)}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              فعلاً نگه‌دار
            </button>
            <button
              type="button"
              onClick={() => setCleanupConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
            >
              <Trash2 className="w-4 h-4" />
              <span>حذف عملیات تست</span>
            </button>
          </div>
        </div>
      )}

      {/* Existing leftover test records notice (scans live store even across earlier runs) */}
      {!cleanupPromptOpen && (artifactTotal > 0 || leftoverQaCount > 0) && !running && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-950">
            <strong>{toPersianDigits(Math.max(artifactTotal, leftoverQaCount))} رکورد/سند دارای برچسب «عملیات تست»</strong>{' '}
            در سیستم شناسایی شد
            {artifacts?.runTag ? (
              <>
                {' '}
                (آخرین اجرا:{' '}
                <span dir="ltr" className="font-mono font-semibold">
                  QA-{artifacts.runTag}
                </span>
                )
              </>
            ) : null}
            .
          </div>
          <button
            type="button"
            onClick={() => setCleanupConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white border border-rose-300 hover:bg-rose-50 rounded-lg"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>حذف کامل همه عملیات تست</span>
          </button>
        </div>
      )}

      {cleanupMessage && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{cleanupMessage}</span>
        </div>
      )}

      {/* Database Audit Repair Banner inside Test Robot */}
      {dbAuditReport?.connected && dbAuditReport.repairableActionIds.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5 leading-5">
              <strong className="block font-bold">
                {toPersianDigits(dbAuditReport.repairableActionIds.length)} مورد مشکل ساختاری دیتابیس با تأیید مدیر قابل اصلاح است
              </strong>
              <span>
                نسخه اسکیما: v{toPersianDigits(dbAuditReport.schemaVersion)} از v{toPersianDigits(dbAuditReport.latestSchemaVersion)} — تمامی اصلاحات غیرمخرب، افزایشی و بدون حذف داده‌های واقعی هستند.
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={dbRepairBusy}
            onClick={() => {
              setDbRepairAck(false);
              setDbRepairModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>بررسی و اصلاح با تأیید مدیر</span>
          </button>
        </div>
      )}

      {dbRepairSummary && (
        <div className="p-3.5 rounded-xl bg-teal-50 border border-teal-200 text-xs font-semibold text-teal-950 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
          <span>{dbRepairSummary}</span>
        </div>
      )}

      {/* Test Suite Picker */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-800">مراحل قابل انتخاب برای تست</h3>
          <button
            type="button"
            disabled={running}
            onClick={() =>
              setSelectedSuites((prev) =>
                prev.length === SUITE_META.length ? [] : SUITE_META.map((s) => s.id)
              )
            }
            className="text-[11px] font-semibold text-teal-700 hover:underline disabled:opacity-40"
          >
            {selectedSuites.length === SUITE_META.length ? 'لغو انتخاب همه' : 'انتخاب همه مراحل'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {SUITE_META.map((suite) => {
            const active = selectedSuites.includes(suite.id);
            return (
              <label
                key={suite.id}
                className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                  active
                    ? 'bg-teal-50/60 border-teal-300'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={active}
                  disabled={running}
                  onChange={() => toggleSuite(suite.id)}
                  className="mt-1 rounded border-slate-300 text-teal-700 focus:ring-teal-600/30"
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">{suite.label}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5 leading-5">{suite.desc}</div>
                </div>
              </label>
            );
          })}
        </div>

        {selectedSuites.includes('sql_live') && (
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-950 cursor-pointer">
            <input
              type="checkbox"
              checked={includeRealSqlCommit}
              disabled={running}
              onChange={(e) => setIncludeRealSqlCommit(e.target.checked)}
              className="mt-0.5 rounded border-amber-400 text-amber-700"
            />
            <span className="leading-5">
              <strong>تست ثبت اتمیک واقعی فاکتور فروش نسیه در SQL Server</strong> (اختیاری — ممکن است به‌دلیل قفل‌های ضدحذف دیتابیس اصلی، یک فاکتور تستی در جداول اصلی SQL باقی بماند)
            </span>
          </label>
        )}
      </div>

      {/* Live Progress & Summary Bar */}
      {steps.length > 0 && (
        <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4 text-xs font-semibold tabular-nums">
              <span className="text-slate-700">
                مجموع مراحل: {toPersianDigits(summary.total)}
              </span>
              <span className="text-emerald-700">
                موفق: {toPersianDigits(summary.passed)}
              </span>
              <span className={summary.failed > 0 ? 'text-rose-700' : 'text-slate-500'}>
                خطا: {toPersianDigits(summary.failed)}
              </span>
              <span className="text-slate-500">
                زمان: {toPersianDigits(summary.totalMs)} ms
              </span>
            </div>
            {runFinished && (
              <button
                type="button"
                onClick={() => void handleRunBot()}
                disabled={running}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>اجرای مجدد</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {steps.map((step) => {
              const expanded = Boolean(expandedStepIds[step.id]);
              const isFailed = step.status === 'failed';
              return (
                <div key={step.id} className={isFailed ? 'bg-rose-50/40' : ''}>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {step.status === 'running' && (
                        <Loader2 className="w-4 h-4 text-teal-700 animate-spin shrink-0" />
                      )}
                      {step.status === 'passed' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      )}
                      {step.status === 'failed' && (
                        <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {step.title}
                        </div>
                        {step.detail && !isFailed && (
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {step.detail}
                          </div>
                        )}
                        {isFailed && step.errorCause && (
                          <div className="text-[11px] font-medium text-rose-700 mt-0.5">
                            علت: {step.errorCause}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {step.durationMs !== undefined && (
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {toPersianDigits(step.durationMs)} ms
                        </span>
                      )}
                      {isFailed && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedStepIds((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-rose-700 bg-rose-100 hover:bg-rose-200 rounded"
                        >
                          <span>جزئیات</span>
                          {expanded ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {isFailed && expanded && (
                    <div className="px-4 pb-3 pt-1">
                      <div className="p-3 rounded-lg bg-white border border-rose-200 space-y-1.5 text-[11px]">
                        <div className="font-bold text-rose-800">علت خطا: {step.errorCause}</div>
                        <div
                          dir="ltr"
                          className="font-mono text-[10px] text-slate-600 bg-slate-50 p-2 rounded border border-slate-200 break-all"
                        >
                          {step.technicalDetail}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Safe Cleanup Confirmation Modal */}
      <Modal
        open={cleanupConfirmOpen}
        onClose={() => !cleanupBusy && setCleanupConfirmOpen(false)}
        title="تأیید حذف کامل عملیات آزمایشی ربات تست"
        subtitle="کلیه فاکتورها، اسناد حسابداری، تراکنش‌ها، چک‌ها، انبارگردانی و اطلاعات پایه دارای برچسب «عملیات تست / QA» به‌صورت کامل حذف می‌شوند."
        size="md"
      >
        <div className="space-y-4 text-xs text-slate-700 leading-6">
          <p>
            آیا از حذف یکجای{' '}
            <strong>{toPersianDigits(Math.max(artifactTotal, leftoverQaCount))} رکورد/سند آزمایشی</strong>{' '}
            و تمام اسناد حسابداری و گردش‌های انبار مرتبط با آن‌ها مطمئن هستید؟ هیچ فاکتور، کالا، طرف‌حساب یا سند واقعی شما تغییر نخواهد کرد.
          </p>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={cleanupBusy}
              onClick={() => setCleanupConfirmOpen(false)}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              disabled={cleanupBusy}
              onClick={() => void handleCleanupTestData(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
            >
              {cleanupBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
              <span>بله، همه تست‌ها حذف شوند</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Explicit Admin Approval Modal for DB Audit Repairs */}
      <Modal
        open={dbRepairModalOpen}
        onClose={() => !dbRepairBusy && setDbRepairModalOpen(false)}
        title="تأیید نهایی اصلاح مشکلات ساختار دیتابیس (ربات تست)"
        subtitle="هیچ داده مالی یا رکورد قبلی حذف یا بازنویسی نمی‌شود؛ تمام تغییرات در زنجیره ممیزی ثبت می‌شوند."
        size="lg"
      >
        <div className="space-y-4 text-xs text-slate-700 leading-6">
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {(dbAuditReport?.checks ?? [])
              .filter((c) => c.canAutoRepair && c.status !== 'pass')
              .map((chk) => (
                <div
                  key={chk.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1"
                >
                  <div className="font-bold text-slate-900">
                    {chk.title}
                    {chk.repairLabel ? (
                      <span className="text-[11px] font-semibold text-teal-800">
                        {' '}— {chk.repairLabel}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-slate-600">{chk.repairPreview || chk.detail}</p>
                </div>
              ))}
          </div>

          <label className="flex items-start gap-2 cursor-pointer font-bold text-slate-900">
            <input
              type="checkbox"
              checked={dbRepairAck}
              onChange={(e) => setDbRepairAck(e.target.checked)}
              className="mt-1 rounded border-slate-300 text-teal-700"
            />
            <span>
              توصیه گرفتن نسخه پشتیبان پیش از اصلاح را مطالعه کردم و اجرای کنترل‌شده این اصلاحات را روی دیتابیس متصل تأیید می‌کنم.
            </span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={dbRepairBusy}
              onClick={() => setDbRepairModalOpen(false)}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              disabled={!dbRepairAck || dbRepairBusy}
              onClick={() => void handleApplyApprovedDbRepairsFromBot()}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
            >
              {dbRepairBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>تأیید و اصلاح + آزمون مجدد</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
