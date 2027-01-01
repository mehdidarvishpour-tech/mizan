import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Clock,
  Eye,
  FileText,
  History,
  ImagePlus,
  Mic,
  PackagePlus,
  Paperclip,
  PencilLine,
  Plus,
  RotateCcw,
  ScanBarcode,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  DocumentAttachment,
  Invoice,
  InvoiceSettlementLine,
  InvoiceType,
  JournalVoucher,
  PaymentMethod,
  Product,
  SalesScreenMode,
  TransactionType,
} from '../types/store';
import {
  formatJalaliDate,
  formatTimeFa,
  formatToman,
  getInvoiceSettlementStatus,
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { getPendingDeleteIdSet } from '../utils/pendingDeletions';
import {
  findProductBySerialOrVariantBarcode,
  getAvailableSerialsForProduct,
  getVariantStockEntry,
  hasVariantAttributes,
  normalizeVariantToken,
  parseSerialList,
} from '../utils/productVariants';
import { Modal } from './Modal';
import { JalaliDatePicker } from './JalaliDatePicker';
import { LiveClockBadge } from './LiveClockBadge';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import {
  InvoiceSettlementModal,
  type PendingInvoiceDraft,
} from './InvoiceSettlementModal';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { HypermarketSaleBuilder, RestaurantSaleBuilder } from './SalesModeBuilders';
import { AttachmentManager } from './AttachmentManager';
import { DocumentCommitModal } from './DocumentCommitModal';
import { UnifiedErrorCard } from './UnifiedErrorCard';
import { classifyAndBuildMizanError } from '../../shared/mizanErrors';
import {
  type DocumentCommitPayload,
  createBrowserDocumentCommitTransport,
  createOperationIdForDocument,
} from '../utils/documentCommitClient';
import type { OfflineSyncCoordinator } from '../utils/offlineQueueDb';
import {
  SmartMediaEntryModal,
  type SmartMediaApplyPayload,
  type SmartMediaMode,
} from './SmartMediaEntryModal';
import { ProductEditorModal } from './ProductEditorModal';
import { UnknownBarcodeModal } from './UnknownBarcodeModal';
import {
  SupplierInvoiceImportModal,
  type SupplierInvoiceApplyPayload,
} from './SupplierInvoiceImportModal';
import { InvoiceReturnModal } from './InvoiceReturnModal';
import {
  MultiPriceSelectorModal,
  type MultiPriceApplySelection,
} from './MultiPriceSelectorModal';
import {
  buildSampleMultiPriceProduct,
  getMultiPriceSummary,
  hasMultipleActivePrices,
  validateMultiPriceSaleLine,
} from '../utils/multiPriceBatches';

type SettlementFilter = 'all' | 'settled' | 'partial' | 'unpaid';

interface DraftLine {
  uid: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  lineDiscount: number;
  size?: string;
  color?: string;
  serialNumbers?: string[];
  consumerPrice?: number;
  salePrice?: number;
  priceBatchId?: string;
  priceBatchLabel?: string;
  priceBatchVerified?: boolean;
}

interface InvoicesViewProps {
  invoiceType: InvoiceType;
  externalOpenCreate?: boolean;
  preselectedProductId?: string | null;
  onExternalCreateHandled?: () => void;
  onQuickTransaction: (contactId: string, type: TransactionType, suggestedAmount?: number) => void;
  offlineCoordinator?: OfflineSyncCoordinator;
}

function normalizeSearchDigits(value: string | number | undefined): string {
  if (value === undefined || value === null) return '';
  return String(value)
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .trim()
    .toLowerCase();
}

function normalizeCompact(value: string | number | undefined): string {
  return normalizeSearchDigits(value).replace(/[\s\-_]+/g, '');
}

export const InvoicesView: React.FC<InvoicesViewProps> = ({
  invoiceType,
  externalOpenCreate,
  preselectedProductId,
  onExternalCreateHandled,
  onQuickTransaction,
  offlineCoordinator,
}) => {
  const {
    state,
    createInvoice,
    updateInvoice,
    deleteInvoice,
    createInvoiceReturn,
    addContact,
    addProduct,
    updateProduct,
    pendingDeletions,
  } = useStore();
  const isSale = invoiceType === 'sale';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<SettlementFilter>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | PaymentMethod | 'credit'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [settlementModalOpen, setSettlementModalOpen] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<PendingInvoiceDraft | null>(null);
  const [settlementError, setSettlementError] = useState('');
  const [commitModalOpen, setCommitModalOpen] = useState(false);
  const [commitPayload, setCommitPayload] = useState<DocumentCommitPayload | null>(null);
  const pendingSettlementRef = useRef<{
    settlementLines: InvoiceSettlementLine[];
    primaryPaymentMethod: PaymentMethod;
    totalPaid: number;
  } | null>(null);
  const commitTransport = useMemo(
    () => createBrowserDocumentCommitTransport(offlineCoordinator),
    [offlineCoordinator]
  );

  // Invoice builder state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [activeMode, setActiveMode] = useState<SalesScreenMode>(
    state.settings.salesScreenMode ?? 'simple'
  );
  const [date, setDate] = useState(todayISODate());
  const [contactId, setContactId] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [discount, setDiscount] = useState('0');
  const [taxPercent, setTaxPercent] = useState<number>(0);
  const [settlementMode, setSettlementMode] = useState<'full' | 'credit' | 'partial'>('full');
  const [partialPaid, setPartialPaid] = useState('');
  const [multiPriceTarget, setMultiPriceTarget] = useState<{
    uid: string;
    product: Product;
    requestedQty: number;
    initialBatchId?: string;
  } | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pos');
  const [notes, setNotes] = useState('');
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [draftAttachments, setDraftAttachments] = useState<DocumentAttachment[]>([]);
  const [builderError, setBuilderError] = useState('');
  const [smartMediaOpen, setSmartMediaOpen] = useState(false);
  const [smartMediaMode, setSmartMediaMode] = useState<SmartMediaMode>('voice');
  const [supplierImportOpen, setSupplierImportOpen] = useState(false);
  const [returnTargetInvoice, setReturnTargetInvoice] = useState<Invoice | null>(null);
  const [productEditorOpen, setProductEditorOpen] = useState(false);
  const [createInitialBarcode, setCreateInitialBarcode] = useState('');
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [serialDrafts, setSerialDrafts] = useState<Record<string, string>>({});
  const [expandedVariantUids, setExpandedVariantUids] = useState<Record<string, boolean>>({});

  // Inline quick contact creator inside invoice builder
  const [quickContactOpen, setQuickContactOpen] = useState(false);
  const [quickContactName, setQuickContactName] = useState('');
  const [quickContactPhone, setQuickContactPhone] = useState('');
  const [quickContactNationalId, setQuickContactNationalId] = useState('');
  const [quickContactAddress, setQuickContactAddress] = useState('');

  // Searchable customer picker state
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const customerBoxRef = useRef<HTMLDivElement>(null);

  // Barcode scan & product search state
  const [productQuery, setProductQuery] = useState('');
  const [productDropdownOpen, setProductDropdownOpen] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const productBoxRef = useRef<HTMLDivElement>(null);
  const barcodeInputRef = useRef<HTMLInputElement>(null);

  const eligibleContacts = useMemo(() => {
    const preferred = state.contacts.filter((c) =>
      isSale ? c.role === 'buyer' || c.role === 'both' : c.role === 'seller' || c.role === 'both'
    );
    return preferred.length > 0 ? preferred : state.contacts;
  }, [state.contacts, isSale]);

  const selectedContact = useMemo(
    () => state.contacts.find((c) => c.id === contactId) ?? null,
    [state.contacts, contactId]
  );

  const filteredContacts = useMemo(() => {
    const q = normalizeSearchDigits(customerSearch);
    const qCompact = normalizeCompact(customerSearch);
    if (!q) return eligibleContacts;
    return eligibleContacts.filter((c) => {
      const code = normalizeSearchDigits(c.code);
      const codeCompact = normalizeCompact(c.code);
      const name = normalizeSearchDigits(c.name);
      const phone = normalizeSearchDigits(c.phone);
      const phoneCompact = normalizeCompact(c.phone);
      const nationalId = normalizeCompact(c.nationalId);
      const address = normalizeSearchDigits(c.address);
      const notesText = normalizeSearchDigits(c.notes);
      return (
        code.includes(q) ||
        codeCompact.includes(qCompact) ||
        name.includes(q) ||
        phone.includes(q) ||
        phoneCompact.includes(qCompact) ||
        (qCompact.length > 0 && nationalId.includes(qCompact)) ||
        address.includes(q) ||
        notesText.includes(q)
      );
    });
  }, [eligibleContacts, customerSearch]);

  const filteredProductsForScan = useMemo(() => {
    const q = normalizeSearchDigits(productQuery);
    const qCompact = normalizeCompact(productQuery);
    if (!q) return [];
    return state.products
      .filter((p) => {
        const name = normalizeSearchDigits(p.name);
        const sku = normalizeCompact(p.sku);
        const barcode = normalizeCompact(p.barcode);
        const plu = normalizeCompact(p.pluCode);
        const category = normalizeSearchDigits(p.category);
        const subCategory = normalizeSearchDigits(p.subCategory);
        const altMatch = (p.alternateBarcodes ?? []).some((b) =>
          normalizeCompact(b).includes(qCompact)
        );
        const variantMatch =
          (p.sizes ?? []).some((s) => normalizeSearchDigits(s).includes(q)) ||
          (p.colors ?? []).some((c) => normalizeSearchDigits(c).includes(q)) ||
          (p.serialNumbers ?? []).some((s) => normalizeCompact(s.serial).includes(qCompact)) ||
          (p.variantStocks ?? []).some(
            (v) => v.barcode && normalizeCompact(v.barcode).includes(qCompact)
          );
        return (
          name.includes(q) ||
          (qCompact.length > 0 &&
            (sku.includes(qCompact) || barcode.includes(qCompact) || plu.includes(qCompact))) ||
          altMatch ||
          variantMatch ||
          category.includes(q) ||
          subCategory.includes(q)
        );
      })
      .sort((a, b) => Number(b.isActive !== false) - Number(a.isActive !== false))
      .slice(0, 12);
  }, [state.products, productQuery]);

  useEffect(() => {
    if (!customerDropdownOpen && !productDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (customerBoxRef.current && !customerBoxRef.current.contains(target)) {
        setCustomerDropdownOpen(false);
      }
      if (productBoxRef.current && !productBoxRef.current.contains(target)) {
        setProductDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [customerDropdownOpen, productDropdownOpen]);

  useEffect(() => {
    if (!scanFeedback) return;
    const timer = window.setTimeout(() => setScanFeedback(null), 2600);
    return () => window.clearTimeout(timer);
  }, [scanFeedback]);

  const openNewInvoiceBuilder = (initialProductId?: string | null) => {
    const defaultContact = eligibleContacts[0]?.id ?? '';
    const targetProduct =
      (initialProductId ? state.products.find((p) => p.id === initialProductId) : null) ??
      (isSale
        ? state.products.find((p) => p.stock > 0) ?? state.products[0]
        : state.products[0]);

    setDate(todayISODate());
    setContactId(defaultContact);
    setLines(
      targetProduct
        ? [
            {
              uid: `ln-${Date.now()}`,
              productId: targetProduct.id,
              quantity: isSale ? 1 : Math.max(1, targetProduct.minStock),
              unitPrice: isSale
                ? Number(targetProduct.salePrice) || 0
                : Number(targetProduct.purchasePrice) || 0,
              lineDiscount: 0,
            },
          ]
        : []
    );
    setDiscount('0');
    setTaxPercent(state.settings.taxEnabled !== false ? state.settings.defaultTaxPercent ?? 0 : 0);
    setSettlementMode(
      isSale
        ? state.settings.defaultSaleSettlement ?? 'full'
        : state.settings.defaultPurchaseSettlement ?? 'full'
    );
    setActiveMode(state.settings.salesScreenMode ?? 'simple');
    setPartialPaid('');
    setPaymentMethod(isSale ? 'pos' : 'bank_transfer');
    setNotes('');
    setEditingInvoiceId(null);
    setDraftAttachments([]);
    setBuilderError('');
    setSerialDrafts({});
    setExpandedVariantUids({});
    setQuickContactOpen(false);
    setQuickContactName('');
    setQuickContactPhone('');
    setQuickContactNationalId('');
    setQuickContactAddress('');
    setCustomerSearch('');
    setCustomerDropdownOpen(false);
    setProductQuery('');
    setProductDropdownOpen(false);
    setScanFeedback(null);
    setBuilderOpen(true);
  };

  const openEditInvoiceBuilder = (inv: Invoice) => {
    setEditingInvoiceId(inv.id);
    setActiveMode('simple');
    setDate(inv.date);
    setContactId(inv.contactId);
    setLines(
      inv.items.map((item, idx) => ({
        uid: `ln-edit-${inv.id}-${idx}`,
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineDiscount: item.lineDiscount ?? 0,
        size: item.size,
        color: item.color,
        serialNumbers: item.serialNumbers ? [...item.serialNumbers] : undefined,
      }))
    );
    setDiscount(String(inv.discount ?? 0));
    setTaxPercent(inv.taxPercent ?? 0);
    if (inv.paidAmount <= 0) {
      setSettlementMode('credit');
      setPartialPaid('');
    } else if (inv.paidAmount < inv.totalAmount) {
      setSettlementMode('partial');
      setPartialPaid(String(inv.paidAmount));
    } else {
      setSettlementMode('full');
      setPartialPaid('');
    }
    setPaymentMethod(inv.paymentMethod ?? (isSale ? 'pos' : 'bank_transfer'));
    setNotes(inv.notes ?? '');
    setDraftAttachments(inv.attachments ? [...inv.attachments] : []);
    setBuilderError('');
    setSerialDrafts({});
    setExpandedVariantUids({});
    setQuickContactOpen(false);
    setCustomerSearch('');
    setCustomerDropdownOpen(false);
    setProductQuery('');
    setProductDropdownOpen(false);
    setScanFeedback(null);
    setBuilderOpen(true);
  };

  const isInvoiceDraftDirty =
    builderOpen &&
    (lines.length > 0 ||
      notes.trim().length > 0 ||
      Number(discount) > 0 ||
      draftAttachments.length > 0 ||
      Boolean(editingInvoiceId));

  const invoiceDraftPayload = useMemo(
    () => ({
      editingInvoiceId,
      activeMode,
      date,
      contactId,
      lines,
      discount,
      taxPercent,
      settlementMode,
      partialPaid,
      paymentMethod,
      notes,
      customerSearch,
      draftAttachments,
    }),
    [
      editingInvoiceId,
      activeMode,
      date,
      contactId,
      lines,
      discount,
      taxPercent,
      settlementMode,
      partialPaid,
      paymentMethod,
      notes,
      customerSearch,
      draftAttachments,
    ]
  );

  const { clearSavedDraft: clearInvoiceSavedDraft } = useFormCrashDraft<typeof invoiceDraftPayload>({
    formId: 'invoice_builder',
    view: isSale ? 'sales' : 'purchases',
    label: isSale ? 'فرم فاکتور فروش' : 'فرم فاکتور خرید',
    summary: `${toPersianDigits(lines.length)} ردیف کالا${notes.trim() ? ' • یادداشت ثبت شده' : ''}`,
    isDirty: isInvoiceDraftDirty,
    data: invoiceDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setEditingInvoiceId(d.editingInvoiceId ?? null);
      setActiveMode(d.activeMode ?? 'simple');
      setDate(d.date || todayISODate());
      setContactId(d.contactId || '');
      setLines(Array.isArray(d.lines) ? d.lines : []);
      setDiscount(typeof d.discount === 'string' ? d.discount : '0');
      setTaxPercent(typeof d.taxPercent === 'number' ? d.taxPercent : 0);
      setSettlementMode(d.settlementMode ?? 'full');
      setPartialPaid(typeof d.partialPaid === 'string' ? d.partialPaid : '');
      setPaymentMethod(d.paymentMethod ?? (isSale ? 'pos' : 'bank_transfer'));
      setNotes(typeof d.notes === 'string' ? d.notes : '');
      setCustomerSearch(typeof d.customerSearch === 'string' ? d.customerSearch : '');
      setDraftAttachments(Array.isArray(d.draftAttachments) ? d.draftAttachments : []);
      setBuilderError('');
      setBuilderOpen(true);
    },
  });

  useEffect(() => {
    if (externalOpenCreate) {
      openNewInvoiceBuilder(preselectedProductId);
      onExternalCreateHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenCreate, preselectedProductId]);

  const pendingDeleteInvoiceIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'invoice'),
    [pendingDeletions]
  );

  const typedInvoices = useMemo(
    () =>
      state.invoices.filter(
        (inv) => inv.type === invoiceType && !pendingDeleteInvoiceIds.has(inv.id)
      ),
    [state.invoices, invoiceType, pendingDeleteInvoiceIds]
  );

  const summary = useMemo(() => {
    let total = 0;
    let paid = 0;
    let remaining = 0;
    for (const inv of typedInvoices) {
      total += inv.totalAmount;
      paid += inv.paidAmount;
      remaining += Math.max(0, inv.totalAmount - inv.paidAmount);
    }
    return { count: typedInvoices.length, total, paid, remaining };
  }, [typedInvoices]);

  const filteredInvoices = useMemo(() => {
    const q = normalizeSearchDigits(search);
    const qCompact = normalizeCompact(search);
    return typedInvoices.filter((inv) => {
      const st = getInvoiceSettlementStatus(inv);
      if (statusFilter !== 'all' && st.tone !== statusFilter) return false;
      if (dateFrom && inv.date < dateFrom) return false;
      if (dateTo && inv.date > dateTo) return false;
      if (methodFilter !== 'all') {
        if (methodFilter === 'credit') {
          if (inv.paidAmount > 0 && st.remaining === 0) return false;
        } else {
          const matchedLine = inv.settlementLines?.some((s) => s.method === methodFilter);
          if (inv.paymentMethod !== methodFilter && !matchedLine) return false;
        }
      }
      if (!q) return true;
      const contact = state.contacts.find((c) => c.id === inv.contactId);
      const voucherNum =
        inv.journalVoucherNumber ??
        state.journalVouchers.find((v) => v.linkedInvoiceId === inv.id)?.voucherNumber ??
        '';

      return (
        normalizeSearchDigits(inv.invoiceNumber).includes(q) ||
        normalizeCompact(inv.invoiceNumber).includes(qCompact) ||
        normalizeSearchDigits(inv.contactName).includes(q) ||
        normalizeSearchDigits(contact?.code).includes(q) ||
        normalizeCompact(contact?.phone).includes(qCompact) ||
        normalizeCompact(contact?.nationalId).includes(qCompact) ||
        normalizeSearchDigits(inv.notes).includes(q) ||
        normalizeSearchDigits(inv.financialAccountName).includes(q) ||
        normalizeSearchDigits(voucherNum).includes(q) ||
        inv.items.some((item) => {
          const prod = state.products.find((p) => p.id === item.productId);
          return (
            normalizeSearchDigits(item.productName).includes(q) ||
            normalizeCompact(item.sku).includes(qCompact) ||
            normalizeSearchDigits(item.size).includes(q) ||
            normalizeSearchDigits(item.color).includes(q) ||
            (item.serialNumbers ?? []).some((s) => normalizeCompact(s).includes(qCompact)) ||
            (qCompact.length > 0 && normalizeCompact(prod?.barcode).includes(qCompact))
          );
        })
      );
    });
  }, [
    typedInvoices,
    search,
    statusFilter,
    methodFilter,
    dateFrom,
    dateTo,
    state.contacts,
    state.products,
    state.journalVouchers,
  ]);

  // Live invoice calculation
  const calc = useMemo(() => {
    const subtotal = lines.reduce((sum, l) => {
      const raw = Math.max(0, l.quantity) * Math.max(0, l.unitPrice);
      const disc = Math.min(Math.max(0, l.lineDiscount), raw);
      return sum + (raw - disc);
    }, 0);
    const invDiscount = Math.min(Math.max(0, Number(discount) || 0), subtotal);
    const afterDiscount = subtotal - invDiscount;
    const taxAmount = Math.round((afterDiscount * taxPercent) / 100);
    const totalAmount = afterDiscount + taxAmount;
    const paidAmount =
      settlementMode === 'full'
        ? totalAmount
        : settlementMode === 'credit'
          ? 0
          : Math.min(Math.max(0, Number(partialPaid) || 0), totalAmount);

    return { subtotal, invDiscount, taxAmount, totalAmount, paidAmount };
  }, [lines, discount, taxPercent, settlementMode, partialPaid]);

  const handleAddLine = () => {
    const fallbackProduct = isSale
      ? state.products.find((p) => p.stock > 0) ?? state.products[0]
      : state.products[0];
    if (!fallbackProduct) return;
    const uid = `ln-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const isMp = isSale && hasMultipleActivePrices(fallbackProduct);
    setLines((prev) => [
      ...prev,
      {
        uid,
        productId: fallbackProduct.id,
        quantity: 1,
        unitPrice: isSale
          ? Number(fallbackProduct.salePrice) || 0
          : Number(fallbackProduct.purchasePrice) || 0,
        lineDiscount: 0,
        consumerPrice: Number(fallbackProduct.consumerPrice) || Number(fallbackProduct.salePrice) || 0,
        salePrice: Number(fallbackProduct.salePrice) || 0,
      },
    ]);
    if (isMp) {
      setScanFeedback({
        tone: 'error',
        text: `کالای «${fallbackProduct.name}» چندقیمتی است! لطفاً قیمت مصرف‌کننده و فروش را بررسی و سری موردنظر را انتخاب کنید.`,
      });
      setMultiPriceTarget({ uid, product: fallbackProduct, requestedQty: 1 });
    }
  };

  const handleProductChange = (uid: string, newProductId: string) => {
    const prod = state.products.find((p) => p.id === newProductId);
    const isMp = Boolean(isSale && prod && hasMultipleActivePrices(prod));
    setLines((prev) =>
      prev.map((l) =>
        l.uid === uid
          ? {
              ...l,
              productId: newProductId,
              unitPrice: prod
                ? isSale
                  ? Number(prod.salePrice) || 0
                  : Number(prod.purchasePrice) || 0
                : l.unitPrice,
              consumerPrice: prod ? Number(prod.consumerPrice) || Number(prod.salePrice) || 0 : undefined,
              salePrice: prod ? Number(prod.salePrice) || 0 : undefined,
              priceBatchId: undefined,
              priceBatchLabel: undefined,
              priceBatchVerified: false,
              size: undefined,
              color: undefined,
              serialNumbers: undefined,
            }
          : l
      )
    );
    setSerialDrafts((prev) => ({ ...prev, [uid]: '' }));
    if (isMp && prod) {
      const currentQty = lines.find((x) => x.uid === uid)?.quantity ?? 1;
      setScanFeedback({
        tone: 'error',
        text: `کالای چندقیمتی شناسایی شد: «${prod.name}». قیمت مصرف‌کننده و فروش را بررسی و انتخاب کنید.`,
      });
      setMultiPriceTarget({ uid, product: prod, requestedQty: currentQty });
    }
  };

  const addOrIncrementProduct = (prod: Product) => {
    const isMp = isSale && hasMultipleActivePrices(prod);
    const duplicatePolicy = isSale
      ? state.settings.saleDuplicateItemPolicy ?? 'merge'
      : state.settings.purchaseDuplicateItemPolicy ?? 'merge';
    const existing =
      !isMp && duplicatePolicy === 'merge' ? lines.find((l) => l.productId === prod.id) : undefined;
    if (existing) {
      setLines((prev) =>
        prev.map((l) => (l.uid === existing.uid ? { ...l, quantity: l.quantity + 1 } : l))
      );
      setScanFeedback({ tone: 'success', text: `تعداد «${prod.name}» افزایش یافت.` });
    } else {
      const uid = `ln-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      setLines((prev) => [
        ...prev,
        {
          uid,
          productId: prod.id,
          quantity: 1,
          unitPrice: isSale ? Number(prod.salePrice) || 0 : Number(prod.purchasePrice) || 0,
          lineDiscount: 0,
          consumerPrice: Number(prod.consumerPrice) || Number(prod.salePrice) || 0,
          salePrice: Number(prod.salePrice) || 0,
          priceBatchVerified: false,
        },
      ]);
      if (isMp) {
        setScanFeedback({
          tone: 'error',
          text: `هشدار کالای چندقیمتی: «${prod.name}» دارای موجودی با قیمت قدیم و جدید است. لطفاً قیمت مصرف‌کننده و فروش را بررسی و انتخاب کنید.`,
        });
        setMultiPriceTarget({ uid, product: prod, requestedQty: 1 });
      } else {
        setScanFeedback({ tone: 'success', text: `«${prod.name}» به فاکتور اضافه شد.` });
      }
    }
    setProductQuery('');
    setProductDropdownOpen(false);
    if (!isMp) barcodeInputRef.current?.focus();
  };

  const handleApplyMultiPriceSelection = (selection: MultiPriceApplySelection) => {
    if (!multiPriceTarget) return;
    const { uid, product } = multiPriceTarget;
    if (selection.mode === 'fifo_split' && selection.selections.length > 1) {
      setLines((prev) => {
        const idx = prev.findIndex((l) => l.uid === uid);
        if (idx === -1) return prev;
        const base = prev[idx];
        const expanded: DraftLine[] = selection.selections.map((s, i) => ({
          ...base,
          uid: i === 0 ? uid : `ln-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          quantity: s.quantity,
          unitPrice: s.salePrice,
          consumerPrice: s.consumerPrice,
          salePrice: s.salePrice,
          priceBatchId: s.batch.id,
          priceBatchLabel: s.batch.label,
          priceBatchVerified: true,
        }));
        return [...prev.slice(0, idx), ...expanded, ...prev.slice(idx + 1)];
      });
      setScanFeedback({
        tone: 'success',
        text: `تعداد «${product.name}» بین سری‌های قدیم و جدید تقسیم و قیمت مصرف‌کننده و فروش تأیید شد.`,
      });
    } else {
      const chosen = selection.selections[0];
      if (!chosen) return;
      setLines((prev) =>
        prev.map((l) =>
          l.uid === uid
            ? {
                ...l,
                quantity: chosen.quantity,
                unitPrice: chosen.salePrice,
                consumerPrice: chosen.consumerPrice,
                salePrice: chosen.salePrice,
                priceBatchId: chosen.batch.id,
                priceBatchLabel: chosen.batch.label,
                priceBatchVerified: true,
              }
            : l
        )
      );
      setScanFeedback({
        tone: 'success',
        text: `قیمت «${product.name}» از «${chosen.batch.label || 'سری انتخاب‌شده'}» (مصرف‌کننده: ${formatToman(chosen.consumerPrice)} · فروش: ${formatToman(chosen.salePrice)}) انتخاب و تأیید شد.`,
      });
    }
    setMultiPriceTarget(null);
    setBuilderError('');
  };

  const handleLoadMultiPriceScenario = () => {
    let mp = state.products.find((p) => hasMultipleActivePrices(p));
    if (!mp) {
      const sample = buildSampleMultiPriceProduct(date);
      const created = addProduct({
        sku: sample.sku,
        barcode: sample.barcode,
        alternateBarcodes: sample.alternateBarcodes,
        name: sample.name,
        category: sample.category,
        subCategory: sample.subCategory,
        unit: sample.unit,
        majorUnit: sample.majorUnit,
        unitConversionRatio: sample.unitConversionRatio,
        isActive: sample.isActive,
        isWeighted: sample.isWeighted,
        purchasePrice: sample.purchasePrice,
        salePrice: sample.salePrice,
        consumerPrice: sample.consumerPrice,
        stock: sample.stock,
        minStock: sample.minStock,
        isTaxable: sample.isTaxable,
        taxRate: sample.taxRate,
        warehouseNumber: sample.warehouseNumber,
        aisleNumber: sample.aisleNumber,
        shelfNumber: sample.shelfNumber,
        priceBatches: sample.priceBatches,
        notes: sample.notes,
      });
      mp = created;
    }
    if (mp) {
      addOrIncrementProduct(mp);
    }
  };

  const handleBarcodeOrSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setProductDropdownOpen(false);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const raw = productQuery.trim();
    if (!raw) return;
    const compact = normalizeCompact(raw);

    const exactMatch =
      state.products.find((p) => {
        if (p.isActive === false) return false;
        const barcode = normalizeCompact(p.barcode);
        const sku = normalizeCompact(p.sku);
        const plu = normalizeCompact(p.pluCode);
        const altMatch = (p.alternateBarcodes ?? []).some(
          (b) => normalizeCompact(b) === compact
        );
        return (
          (compact.length > 0 &&
            (barcode === compact || sku === compact || plu === compact)) ||
          altMatch
        );
      }) ??
      state.products.find((p) => {
        const barcode = normalizeCompact(p.barcode);
        const sku = normalizeCompact(p.sku);
        const plu = normalizeCompact(p.pluCode);
        const altMatch = (p.alternateBarcodes ?? []).some(
          (b) => normalizeCompact(b) === compact
        );
        return (
          (compact.length > 0 &&
            (barcode === compact || sku === compact || plu === compact)) ||
          altMatch
        );
      });

    const variantHit = findProductBySerialOrVariantBarcode(state.products, raw);
    if (variantHit?.matchedSerial) {
      const { product: prod, matchedSerial } = variantHit;
      if (isSale && matchedSerial.status === 'sold') {
        setScanFeedback({
          tone: 'error',
          text: `سریال «${matchedSerial.serial}» (${prod.name}) قبلاً فروخته شده است.`,
        });
        return;
      }
      if (!isSale && matchedSerial.status === 'in_stock') {
        setScanFeedback({
          tone: 'error',
          text: `سریال «${matchedSerial.serial}» (${prod.name}) هم‌اکنون در انبار موجود است.`,
        });
        return;
      }
      const serNorm = normalizeVariantToken(matchedSerial.serial);
      const alreadySelected = lines.some(
        (l) =>
          l.productId === prod.id &&
          (l.serialNumbers ?? []).some((s) => normalizeVariantToken(s) === serNorm)
      );
      if (alreadySelected) {
        setScanFeedback({
          tone: 'error',
          text: `سریال «${matchedSerial.serial}» قبلاً در این فاکتور انتخاب شده است.`,
        });
        return;
      }
      const targetLine = lines.find(
        (l) =>
          l.productId === prod.id &&
          normalizeVariantToken(l.size) === normalizeVariantToken(matchedSerial.size) &&
          normalizeVariantToken(l.color) === normalizeVariantToken(matchedSerial.color)
      );
      if (targetLine) {
        const nextSerials = [...(targetLine.serialNumbers ?? []), matchedSerial.serial];
        setLines((prev) =>
          prev.map((l) =>
            l.uid === targetLine.uid
              ? { ...l, serialNumbers: nextSerials, quantity: nextSerials.length }
              : l
          )
        );
      } else {
        setLines((prev) => [
          ...prev,
          {
            uid: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            productId: prod.id,
            quantity: 1,
            unitPrice: isSale ? prod.salePrice : prod.purchasePrice,
            lineDiscount: 0,
            size: matchedSerial.size,
            color: matchedSerial.color,
            serialNumbers: [matchedSerial.serial],
          },
        ]);
      }
      setScanFeedback({
        tone: 'success',
        text: `سریال «${matchedSerial.serial}» از «${prod.name}» به فاکتور اضافه شد.`,
      });
      setProductQuery('');
      setProductDropdownOpen(false);
      barcodeInputRef.current?.focus();
      return;
    }

    if (variantHit?.matchedVariant) {
      const { product: prod, matchedVariant } = variantHit;
      const existing = lines.find(
        (l) =>
          l.productId === prod.id &&
          normalizeVariantToken(l.size) === normalizeVariantToken(matchedVariant.size) &&
          normalizeVariantToken(l.color) === normalizeVariantToken(matchedVariant.color) &&
          !(l.serialNumbers && l.serialNumbers.length > 0)
      );
      if (existing) {
        setLines((prev) =>
          prev.map((l) => (l.uid === existing.uid ? { ...l, quantity: l.quantity + 1 } : l))
        );
      } else {
        setLines((prev) => [
          ...prev,
          {
            uid: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            productId: prod.id,
            quantity: 1,
            unitPrice: isSale
              ? matchedVariant.priceOverride ?? prod.salePrice
              : prod.purchasePrice,
            lineDiscount: 0,
            size: matchedVariant.size,
            color: matchedVariant.color,
          },
        ]);
      }
      const label = [matchedVariant.size, matchedVariant.color].filter(Boolean).join(' / ');
      setScanFeedback({
        tone: 'success',
        text: `«${prod.name}»${label ? ` (${label})` : ''} به فاکتور اضافه شد.`,
      });
      setProductQuery('');
      setProductDropdownOpen(false);
      barcodeInputRef.current?.focus();
      return;
    }

    if (exactMatch) {
      addOrIncrementProduct(exactMatch);
      return;
    }

    if (filteredProductsForScan.length === 1) {
      addOrIncrementProduct(filteredProductsForScan[0]);
      return;
    }

    if (filteredProductsForScan.length === 0) {
      setScanFeedback({
        tone: 'error',
        text: 'کالایی با این بارکد یا مشخصات یافت نشد.',
      });
      setProductDropdownOpen(false);
      setUnknownBarcode(raw);
      return;
    }

    setProductDropdownOpen(true);
  };

  const handleCreateQuickContact = () => {
    if (!quickContactName.trim() || !quickContactPhone.trim()) return;
    const created = addContact({
      name: quickContactName.trim(),
      phone: quickContactPhone.trim(),
      nationalId: quickContactNationalId.trim() || undefined,
      address: quickContactAddress.trim() || undefined,
      role: isSale ? 'buyer' : 'seller',
      openingBalance: 0,
    });
    setContactId(created.id);
    setCustomerSearch('');
    setCustomerDropdownOpen(false);
    setQuickContactName('');
    setQuickContactPhone('');
    setQuickContactNationalId('');
    setQuickContactAddress('');
    setQuickContactOpen(false);
  };

  const handleSubmitInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    setBuilderError('');
    setSettlementError('');

    if (!contactId) {
      setBuilderError(isSale ? 'لطفاً خریدار را انتخاب کنید.' : 'لطفاً فروشنده را انتخاب کنید.');
      return;
    }
    if (lines.length === 0) {
      setBuilderError('حداقل یک ردیف کالا اضافه کنید.');
      return;
    }

    for (const l of lines) {
      const prod = state.products.find((p) => p.id === l.productId);
      if (l.serialNumbers && l.serialNumbers.length > 0 && l.serialNumbers.length !== l.quantity) {
        setBuilderError(
          `تعداد سریال‌های «${prod?.name ?? 'کالا'}» (${toPersianDigits(l.serialNumbers.length)}) باید با تعداد فاکتور (${toPersianDigits(l.quantity)}) برابر باشد.`
        );
        return;
      }
      if (isSale && prod && hasMultipleActivePrices(prod) && !l.priceBatchVerified) {
        setBuilderError(
          `کالای «${prod.name}» چندقیمتی است؛ لطفاً پیش از ثبت فاکتور فروش، قیمت مصرف‌کننده و قیمت فروش را بررسی و سری موردنظر را انتخاب کنید.`
        );
        setMultiPriceTarget({
          uid: l.uid,
          product: prod,
          requestedQty: l.quantity,
          initialBatchId: l.priceBatchId,
        });
        return;
      }
    }

    if (editingInvoiceId) {
      const existing = state.invoices.find((i) => i.id === editingInvoiceId);
      const res = updateInvoice(editingInvoiceId, {
        type: invoiceType,
        date,
        contactId,
        items: lines.map((l) => ({
          productId: l.productId,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          lineDiscount: l.lineDiscount,
          size: l.size?.trim() || undefined,
          color: l.color?.trim() || undefined,
          serialNumbers: l.serialNumbers && l.serialNumbers.length > 0 ? l.serialNumbers : undefined,
          consumerPrice: l.consumerPrice,
          salePrice: l.salePrice,
          priceBatchId: l.priceBatchId,
          priceBatchLabel: l.priceBatchLabel,
          priceBatchVerified: l.priceBatchVerified,
        })),
        discount: calc.invDiscount,
        taxPercent,
        paidAmount: calc.paidAmount,
        paymentMethod,
        settlementLines: existing?.settlementLines,
        notes,
        attachments: draftAttachments,
      });
      if (!res.ok) {
        setBuilderError(res.error ?? 'خطا در ثبت تغییرات فاکتور.');
        return;
      }
      clearInvoiceSavedDraft();
      setEditingInvoiceId(null);
      setBuilderOpen(false);
      if (res.invoice) {
        setPreviewInvoice(res.invoice);
      }
      return;
    }

    const contact = state.contacts.find((c) => c.id === contactId);
    setPendingDraft({
      invoiceType,
      date,
      contactId,
      contactName: contact?.name ?? '—',
      itemCount: lines.length,
      subtotal: calc.subtotal,
      discount: calc.invDiscount,
      taxPercent,
      taxAmount: calc.taxAmount,
      totalAmount: calc.totalAmount,
      initialSettlementMode: settlementMode,
      initialPaymentMethod: paymentMethod,
      initialPaidAmount: calc.paidAmount,
    });
    setSettlementModalOpen(true);
  };

  const handleConfirmSettlementAndSave = (payload: {
    settlementLines: InvoiceSettlementLine[];
    primaryPaymentMethod: PaymentMethod;
    totalPaid: number;
  }) => {
    setSettlementError('');
    pendingSettlementRef.current = payload;

    const opPayload: DocumentCommitPayload = {
      operationId: createOperationIdForDocument(),
      docType: invoiceType === 'sale' ? 'sale_invoice' : 'purchase_invoice',
      date,
      contactId,
      financialAccountId: payload.settlementLines.find((l) => l.financialAccountId)?.financialAccountId,
      paymentMethod: payload.primaryPaymentMethod,
      discount: calc.invDiscount,
      taxPercent,
      paidAmount: payload.totalPaid,
      notes,
      items: lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        lineDiscount: l.lineDiscount,
      })),
    };

    setSettlementModalOpen(false);
    setCommitPayload(opPayload);
    setCommitModalOpen(true);
  };

  const handleCommitSucceeded = () => {
    const settlement = pendingSettlementRef.current;
    if (!settlement) return;
    pendingSettlementRef.current = null;
    const result = createInvoice({
      type: invoiceType,
      date,
      contactId,
      items: lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        lineDiscount: l.lineDiscount,
        size: l.size?.trim() || undefined,
        color: l.color?.trim() || undefined,
        serialNumbers: l.serialNumbers && l.serialNumbers.length > 0 ? l.serialNumbers : undefined,
        consumerPrice: l.consumerPrice,
        salePrice: l.salePrice,
        priceBatchId: l.priceBatchId,
        priceBatchLabel: l.priceBatchLabel,
        priceBatchVerified: l.priceBatchVerified,
      })),
      discount: calc.invDiscount,
      taxPercent,
      paidAmount: settlement.totalPaid,
      paymentMethod: settlement.primaryPaymentMethod,
      settlementLines: settlement.settlementLines,
      notes,
      attachments: draftAttachments,
    });
    if (result.ok && result.invoice) {
      clearInvoiceSavedDraft();
      setPendingDraft(null);
      setBuilderOpen(false);
      setPreviewInvoice(result.invoice);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">
            {isSale ? 'تعداد فاکتورهای فروش' : 'تعداد فاکتورهای خرید'}
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(summary.count)}{' '}
            <span className="text-xs font-normal text-slate-500">فاکتور</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">
            {isSale ? 'مجموع فروش کل' : 'مجموع خرید کل'}
          </div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(summary.total)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">
            {isSale ? 'دریافتی پای فاکتور' : 'پرداختی پای فاکتور'}
          </div>
          <div className="mt-2 text-xl font-bold text-emerald-700 tabular-nums">
            {formatToman(summary.paid)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">مانده تسویه‌نشده فاکتورها</div>
          <div className="mt-2 text-xl font-bold text-amber-700 tabular-nums">
            {formatToman(summary.remaining)}
          </div>
        </div>
      </div>

      {/* Invoices Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  ['all', 'همه فاکتورها'],
                  ['settled', 'تسویه شده'],
                  ['partial', 'تسویه جزئی'],
                  ['unpaid', 'نسیه'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isSale && (
                <button
                  type="button"
                  onClick={() => setSupplierImportOpen(true)}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-sm font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FileText className="w-4 h-4" />
                  <span>ثبت از عکس / PDF / بله</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => openNewInvoiceBuilder(null)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{isSale ? 'صدور فاکتور فروش' : 'ثبت فاکتور خرید'}</span>
              </button>
            </div>
          </div>

          {/* Enhanced search & Jalali date range + method filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجو شماره فاکتور، سند حسابداری، مشتری/کد/موبایل، کالا/بارکد یا حساب..."
                className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>

            <select
              value={methodFilter}
              onChange={(e) =>
                setMethodFilter(e.target.value as 'all' | PaymentMethod | 'credit')
              }
              className="px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
            >
              <option value="all">همه روش‌های تسویه</option>
              <option value="cash">نقدی</option>
              <option value="pos">کارتی (پوز)</option>
              <option value="card_to_card">کارت به کارت</option>
              <option value="bank_transfer">واریز شبا</option>
              <option value="barter">تهاتر</option>
              <option value="check">چک</option>
              <option value="credit">دارای مانده نسیه</option>
            </select>

            <div className="w-36">
              <JalaliDatePicker
                value={dateFrom}
                onChange={setDateFrom}
                allowClear
                compact
                placeholder="از تاریخ"
              />
            </div>
            <div className="w-36">
              <JalaliDatePicker
                value={dateTo}
                onChange={setDateTo}
                allowClear
                compact
                align="left"
                placeholder="تا تاریخ"
              />
            </div>

            {(search || statusFilter !== 'all' || methodFilter !== 'all' || dateFrom || dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                  setMethodFilter('all');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>پاک‌سازی</span>
              </button>
            )}
          </div>
        </div>

        {filteredInvoices.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-sm font-medium text-slate-700">
              {isSale ? 'هنوز فاکتور فروشی با این شرایط ثبت نشده است.' : 'هنوز فاکتور خریدی با این شرایط ثبت نشده است.'}
            </p>
            <button
              type="button"
              onClick={() => openNewInvoiceBuilder(null)}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{isSale ? 'ثبت اولین فاکتور فروش' : 'ثبت اولین فاکتور خرید'}</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">شماره فاکتور</th>
                  <th className="py-3 px-4 whitespace-nowrap">تاریخ و ساعت</th>
                  <th className="py-3 px-4">{isSale ? 'خریدار' : 'فروشنده'}</th>
                  <th className="py-3 px-4 whitespace-nowrap">سند حسابداری</th>
                  <th className="py-3 px-4 whitespace-nowrap">تسویه / حساب</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">مبلغ کل</th>
                  <th className="py-3 px-4 whitespace-nowrap">وضعیت تسویه</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredInvoices.map((inv) => {
                  const st = getInvoiceSettlementStatus(inv);
                  const stColor =
                    st.tone === 'settled'
                      ? 'text-emerald-700'
                      : st.tone === 'partial'
                        ? 'text-amber-700'
                        : 'text-red-700';
                  const linkedVoucher =
                    (inv.journalVoucherId
                      ? state.journalVouchers.find((v) => v.id === inv.journalVoucherId)
                      : undefined) ??
                    state.journalVouchers.find((v) => v.linkedInvoiceId === inv.id) ??
                    null;

                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setPreviewInvoice(inv)}
                          className="hover:text-teal-700 transition-colors"
                        >
                          {inv.invoiceNumber}
                        </button>
                        <div className="text-[11px] font-normal text-slate-400 flex items-center gap-2 mt-0.5">
                          <span>{toPersianDigits(inv.items.length)} ردیف کالا</span>
                          {(inv.attachments?.length ?? 0) > 0 && (
                            <span
                              className="inline-flex items-center gap-0.5 text-teal-700"
                              title="دارای پیوست تصویری/فایلی"
                            >
                              <Paperclip className="w-3 h-3" />
                              {toPersianDigits(inv.attachments?.length ?? 0)}
                            </span>
                          )}
                          {(inv.auditHistory?.length ?? 0) > 1 && (
                            <span
                              className="inline-flex items-center gap-0.5 text-amber-700"
                              title="ویرایش‌شده (دارای لاگ تغییر قبل و بعد)"
                            >
                              <History className="w-3 h-3" />
                              {toPersianDigits((inv.auditHistory?.length ?? 1) - 1)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                        <div>{formatJalaliDate(inv.date)}</div>
                        {inv.createdAt && formatTimeFa(inv.createdAt, true) !== '—' && (
                          <div dir="ltr" className="text-[11px] text-slate-400 text-right mt-0.5">
                            {formatTimeFa(inv.createdAt, true)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">{inv.contactName}</td>
                      <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                        {linkedVoucher ? (
                          <button
                            type="button"
                            onClick={() => setPreviewVoucher(linkedVoucher)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
                            title="مشاهده سند حسابداری"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>{linkedVoucher.voucherNumber}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-[200px]">
                        <div className="font-medium text-slate-800">
                          {inv.paymentMethod ? getPaymentMethodLabel(inv.paymentMethod) : 'نسیه'}
                        </div>
                        {inv.financialAccountName && (
                          <div className="text-[11px] text-slate-500 truncate">
                            {inv.financialAccountName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        <div>{formatToman(inv.totalAmount)}</div>
                        <div className="text-[11px] font-normal text-slate-500">
                          پرداختی: {formatToman(inv.paidAmount)}
                        </div>
                      </td>
                      <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${stColor}`}>
                        {st.label}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewInvoice(inv)}
                            className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                            title="مشاهده و چاپ فاکتور"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditInvoiceBuilder(inv)}
                            className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                            title="ویرایش فاکتور (ثبت لاگ قبل و بعد)"
                          >
                            <PencilLine className="w-4 h-4" />
                          </button>
                          {linkedVoucher && (
                            <button
                              type="button"
                              onClick={() => setPreviewVoucher(linkedVoucher)}
                              className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                              title="مشاهده سند حسابداری"
                            >
                              <BookOpen className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setReturnTargetInvoice(inv)}
                            className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-md transition-colors"
                            title={isSale ? 'ثبت برگشت از فروش (فاکتور یا کالا)' : 'ثبت برگشت از خرید (فاکتور یا کالا)'}
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteInvoice(inv.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                            title="ابطال فاکتور و سند مرتبط (بازگشت موجودی)"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Invoice Builder Modal */}
      <Modal
        open={builderOpen}
        onClose={() => setBuilderOpen(false)}
        title={
          editingInvoiceId
            ? `ویرایش ${isSale ? 'فاکتور فروش' : 'فاکتور خرید'}`
            : isSale
              ? activeMode === 'restaurant'
                ? 'ثبت سفارش و فاکتور فروش — مدل رستورانی'
                : activeMode === 'hypermarket'
                  ? 'صندوق فروش سریع — مدل هایپرمارکتی'
                  : 'صدور فاکتور فروش — مدل ساده'
              : 'ثبت فاکتور خرید از فروشنده'
        }
        subtitle={
          editingInvoiceId
            ? 'تمام تغییرات این فاکتور با مقدار قبل و بعد به‌صورت خودکار در لاگ تغییرات ذخیره می‌شود.'
            : isSale
              ? 'مدل پیش‌فرض در «اطلاعات اولیه / تنظیمات نرم‌افزار / تنظیمات فروش» قابل تغییر است.'
              : 'با ثبت فاکتور خرید، موجودی انبار افزایش یافته و آخرین قیمت خرید کالا بروزرسانی می‌شود.'
        }
        size={isSale && !editingInvoiceId && (activeMode === 'restaurant' || activeMode === 'hypermarket') ? '2xl' : 'xl'}
      >
        {isSale && !editingInvoiceId && (
          <div className="mb-4 flex items-center justify-between gap-3 flex-wrap pb-3 border-b border-slate-200">
            <span className="text-xs font-medium text-slate-500">تغییر سریع نمای فروش:</span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['simple', 'ساده'],
                  ['restaurant', 'رستورانی'],
                  ['hypermarket', 'هایپرمارکتی'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setActiveMode(m)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                    activeMode === m
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {isSale && activeMode === 'restaurant' ? (
          <RestaurantSaleBuilder
            onCancel={() => setBuilderOpen(false)}
            onSuccess={(inv) => {
              setBuilderOpen(false);
              setPreviewInvoice(inv);
            }}
          />
        ) : isSale && activeMode === 'hypermarket' ? (
          <HypermarketSaleBuilder
            onCancel={() => setBuilderOpen(false)}
            onSuccess={(inv) => {
              setBuilderOpen(false);
              setPreviewInvoice(inv);
            }}
          />
        ) : (
        <form onSubmit={handleSubmitInvoice} className="space-y-5">
          {builderError && (
            <UnifiedErrorCard
              error={classifyAndBuildMizanError(builderError, {
                stage: 'اعتبارسنجی فرم فاکتور',
                documentId: editingInvoiceId || undefined,
              })}
              onEditDocument={() => setBuilderError('')}
              editLabel="اصلاح سند"
              showFormPreservedNotice
            />
          )}

          {/* Header fields: Searchable Customer + Quick Create Icon + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2" ref={customerBoxRef}>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isSale ? 'خریدار (مشتری) *' : 'فروشنده (تأمین‌کننده) *'}
              </label>
              <div className="flex items-start gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={
                      customerDropdownOpen
                        ? customerSearch
                        : selectedContact
                          ? `کد ${toPersianDigits(selectedContact.code)} · ${selectedContact.name} (${toPersianDigits(selectedContact.phone)})`
                          : customerSearch
                    }
                    onFocus={() => {
                      setCustomerDropdownOpen(true);
                      setCustomerSearch('');
                    }}
                    onChange={(e) => {
                      setCustomerSearch(e.target.value);
                      setCustomerDropdownOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setCustomerDropdownOpen(false);
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (filteredContacts.length > 0) {
                          setContactId(filteredContacts[0].id);
                          setCustomerSearch('');
                          setCustomerDropdownOpen(false);
                        }
                      }
                    }}
                    placeholder={
                      isSale
                        ? 'جستجو با کد مشتری، نام، شماره همراه، کد ملی یا آدرس...'
                        : 'جستجو با کد، نام، شماره همراه یا آدرس...'
                    }
                    className="w-full pr-9 pl-9 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                  {(selectedContact || customerSearch) && (
                    <button
                      type="button"
                      onClick={() => {
                        setContactId('');
                        setCustomerSearch('');
                        setCustomerDropdownOpen(true);
                      }}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 rounded"
                      title="پاک کردن انتخاب"
                      aria-label="پاک کردن انتخاب"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}

                  {customerDropdownOpen && (
                    <div className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-60 overflow-y-auto divide-y divide-slate-100">
                      {filteredContacts.length === 0 ? (
                        <div className="p-3 text-xs text-slate-500 text-center">
                          طرف‌حسابی با این مشخصات یافت نشد. برای تعریف سریع از آیکن کنار کادر
                          استفاده کنید.
                        </div>
                      ) : (
                        filteredContacts.map((c) => {
                          const isSelected = c.id === contactId;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setContactId(c.id);
                                setCustomerSearch('');
                                setCustomerDropdownOpen(false);
                              }}
                              className={`w-full px-3 py-2 text-right flex items-center justify-between gap-2 transition-colors ${
                                isSelected ? 'bg-teal-50' : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                                  <span className="text-teal-800 tabular-nums shrink-0">
                                    کد {toPersianDigits(c.code)}
                                  </span>
                                  <span className="truncate">{c.name}</span>
                                </div>
                                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500 tabular-nums truncate">
                                  <span>{toPersianDigits(c.phone)}</span>
                                  {c.nationalId && (
                                    <span>· کد ملی: {toPersianDigits(c.nationalId)}</span>
                                  )}
                                  {c.address && <span className="truncate">· {c.address}</span>}
                                </div>
                              </div>
                              {isSelected && (
                                <Check className="w-4 h-4 text-teal-700 shrink-0" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setQuickContactOpen((v) => !v)}
                  title={isSale ? 'تعریف سریع مشتری جدید' : 'تعریف سریع فروشنده جدید'}
                  aria-label={isSale ? 'تعریف سریع مشتری جدید' : 'تعریف سریع فروشنده جدید'}
                  className={`w-[38px] h-[38px] shrink-0 inline-flex items-center justify-center rounded-lg border transition-colors ${
                    quickContactOpen
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100'
                  }`}
                >
                  <UserPlus className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  تاریخ فاکتور (شمسی)
                </label>
                {editingInvoiceId ? (
                  (() => {
                    const savedTime = formatTimeFa(
                      state.invoices.find((i) => i.id === editingInvoiceId)?.createdAt,
                      true
                    );
                    return savedTime !== '—' ? (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600 text-[10px] font-semibold tabular-nums"
                        title="ساعت ثبت اولیه فاکتور"
                      >
                        <Clock className="w-3 h-3 text-slate-500" />
                        <span>ثبت:</span>
                        <span dir="ltr">{savedTime}</span>
                      </span>
                    ) : (
                      <LiveClockBadge variant="inline" label="ساعت" className="py-0.5 px-1.5 text-[10px]" />
                    );
                  })()
                ) : (
                  <LiveClockBadge variant="inline" label="ساعت" className="py-0.5 px-1.5 text-[10px]" />
                )}
              </div>
              <JalaliDatePicker value={date} onChange={setDate} align="left" />
            </div>
          </div>

          {/* Inline quick contact box */}
          {quickContactOpen && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  تعریف سریع {isSale ? 'مشتری جدید' : 'فروشنده جدید'}
                </span>
                <button
                  type="button"
                  onClick={() => setQuickContactOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                  aria-label="بستن"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    نام و نام خانوادگی *
                  </label>
                  <input
                    type="text"
                    value={quickContactName}
                    onChange={(e) => setQuickContactName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateQuickContact();
                      }
                    }}
                    placeholder="نام مشتری یا شرکت"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    شماره همراه *
                  </label>
                  <input
                    type="text"
                    value={quickContactPhone}
                    onChange={(e) => setQuickContactPhone(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateQuickContact();
                      }
                    }}
                    placeholder="۰۹۱۲..."
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    کد ملی (اختیاری)
                  </label>
                  <input
                    type="text"
                    value={quickContactNationalId}
                    onChange={(e) => setQuickContactNationalId(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateQuickContact();
                      }
                    }}
                    placeholder="۱۰ رقمی"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    آدرس (اختیاری)
                  </label>
                  <input
                    type="text"
                    value={quickContactAddress}
                    onChange={(e) => setQuickContactAddress(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateQuickContact();
                      }
                    }}
                    placeholder="شهر، خیابان..."
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleCreateQuickContact}
                  disabled={!quickContactName.trim() || !quickContactPhone.trim()}
                  className="px-4 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors disabled:opacity-50"
                >
                  ثبت و انتخاب {isSale ? 'مشتری' : 'فروشنده'}
                </button>
              </div>
            </div>
          )}

          {/* Items table */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="text-xs font-semibold text-slate-700">اقلام فاکتور</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSmartMediaMode('voice');
                    setSmartMediaOpen(true);
                  }}
                  disabled={state.products.length === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md transition-colors disabled:opacity-50"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>ورود با ویس</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSmartMediaMode('photo');
                    setSmartMediaOpen(true);
                  }}
                  disabled={state.products.length === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md transition-colors disabled:opacity-50"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>ورود با عکس</span>
                </button>
                {!isSale && (
                  <button
                    type="button"
                    onClick={() => setSupplierImportOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>عکس / PDF / بله</span>
                  </button>
                )}
                {isSale && (
                  <button
                    type="button"
                    onClick={handleLoadMultiPriceScenario}
                    title="افزودن کالای نمونه چندقیمتی (سری قدیم و جدید) برای بررسی و انتخاب قیمت"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-md transition-colors"
                  >
                    <span>سناریوی چندقیمتی</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCreateInitialBarcode('');
                    setProductEditorOpen(true);
                  }}
                  title="ایجاد کالای جدید و افزودن به فاکتور"
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
                >
                  <PackagePlus className="w-3.5 h-3.5" />
                  <span>ایجاد کالا</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddLine}
                  disabled={state.products.length === 0}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md transition-colors disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>افزودن ردیف دستی</span>
                </button>
              </div>
            </div>

            {/* Barcode Scanner & Live Product Search Bar */}
            <div className="relative" ref={productBoxRef}>
              <div className="relative flex items-center">
                <ScanBarcode className="w-4 h-4 text-teal-700 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={barcodeInputRef}
                  type="text"
                  value={productQuery}
                  onChange={(e) => {
                    setProductQuery(e.target.value);
                    setProductDropdownOpen(true);
                    if (scanFeedback) setScanFeedback(null);
                  }}
                  onFocus={() => {
                    if (productQuery.trim()) setProductDropdownOpen(true);
                  }}
                  onKeyDown={handleBarcodeOrSearchKeyDown}
                  placeholder="بارکد کالا را اسکن کنید (Enter) یا نام، کد کالا و گروه را جستجو نمایید..."
                  className="w-full pr-10 pl-9 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 transition-colors"
                />
                {productQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setProductQuery('');
                      setProductDropdownOpen(false);
                      barcodeInputRef.current?.focus();
                    }}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    aria-label="پاک کردن جستجوی کالا"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {scanFeedback && (
                <div
                  className={`mt-1.5 text-[11px] font-medium ${
                    scanFeedback.tone === 'success' ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {scanFeedback.text}
                </div>
              )}

              {productDropdownOpen && productQuery.trim() !== '' && (
                <div className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-64 overflow-y-auto divide-y divide-slate-100">
                  {filteredProductsForScan.length === 0 ? (
                    <div className="p-3 text-xs text-slate-500 text-center">
                      کالایی با این نام، کد یا بارکد یافت نشد.
                    </div>
                  ) : (
                    filteredProductsForScan.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => addOrIncrementProduct(p)}
                        className="w-full px-3 py-2 text-right hover:bg-teal-50/70 transition-colors flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                            <span className="truncate">{p.name}</span>
                            {hasMultipleActivePrices(p) && (
                              <span className="text-[10px] font-bold text-amber-800 shrink-0">
                                چندقیمتی ({toPersianDigits(getMultiPriceSummary(p).distinctPriceTierCount)} قیمت)
                              </span>
                            )}
                            {p.isActive === false && (
                              <span className="text-[10px] font-medium text-red-600">
                                (غیرفعال)
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                            <span>کد: {toPersianDigits(p.sku)}</span>
                            {p.barcode && <span>· بارکد: {toPersianDigits(p.barcode)}</span>}
                            <span>· {p.category}</span>
                            <span>
                              · موجودی: {toPersianDigits(p.stock)} {p.unit}
                            </span>
                            {p.consumerPrice && (
                              <span className="text-amber-800">
                                · مصرف‌کننده: {formatToman(p.consumerPrice)}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-left shrink-0">
                          <div className="text-xs font-bold text-teal-800 tabular-nums">
                            {formatToman(isSale ? p.salePrice : p.purchasePrice)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            افزودن / +۱
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2.5 px-3 min-w-[210px]">انتخاب کالا</th>
                    <th className="py-2.5 px-2 w-24">تعداد</th>
                    <th className="py-2.5 px-2 w-36">فی واحد (تومان)</th>
                    <th className="py-2.5 px-2 w-32">تخفیف ردیف</th>
                    <th className="py-2.5 px-3 text-left whitespace-nowrap">جمع ردیف</th>
                    <th className="py-2.5 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {lines.map((line) => {
                    const selectedProd = state.products.find((p) => p.id === line.productId);
                    const rawTotal = Math.max(0, line.quantity) * Math.max(0, line.unitPrice);
                    const netTotal = Math.max(0, rawTotal - Math.max(0, line.lineDiscount));
                    const stockExceeded =
                      isSale && selectedProd ? line.quantity > selectedProd.stock : false;
                    const showVariantControls =
                      hasVariantAttributes(selectedProd) ||
                      Boolean(expandedVariantUids[line.uid]) ||
                      Boolean(line.size) ||
                      Boolean(line.color) ||
                      Boolean(line.serialNumbers && line.serialNumbers.length > 0);
                    const variantEntry = selectedProd
                      ? getVariantStockEntry(selectedProd, line.size, line.color)
                      : undefined;
                    const otherSelectedSerials = new Set(
                      lines
                        .filter((other) => other.uid !== line.uid && other.productId === line.productId)
                        .flatMap((other) => other.serialNumbers ?? [])
                        .map((s) => normalizeVariantToken(s))
                    );
                    const currentSerialSet = new Set(
                      (line.serialNumbers ?? []).map((s) => normalizeVariantToken(s))
                    );
                    const availableSerials =
                      selectedProd && isSale
                        ? getAvailableSerialsForProduct(selectedProd, line.size, line.color).filter(
                            (rec) => !otherSelectedSerials.has(normalizeVariantToken(rec.serial))
                          )
                        : [];

                    const addSerialsToLine = (raw: string) => {
                      if (!selectedProd) return;
                      const parsed = parseSerialList(raw);
                      if (parsed.length === 0) return;
                      const nextSerials = [...(line.serialNumbers ?? [])];
                      const nextSet = new Set(nextSerials.map((s) => normalizeVariantToken(s)));
                      for (const ser of parsed) {
                        const norm = normalizeVariantToken(ser);
                        if (nextSet.has(norm) || otherSelectedSerials.has(norm)) continue;
                        const rec = (selectedProd.serialNumbers ?? []).find(
                          (r) => normalizeVariantToken(r.serial) === norm
                        );
                        if (isSale && rec?.status === 'sold') {
                          setBuilderError(`سریال «${ser}» قبلاً فروخته شده است.`);
                          continue;
                        }
                        if (!isSale && rec?.status === 'in_stock') {
                          setBuilderError(`سریال «${ser}» هم‌اکنون در انبار موجود است.`);
                          continue;
                        }
                        nextSet.add(norm);
                        nextSerials.push(ser);
                      }
                      setLines((prev) =>
                        prev.map((item) =>
                          item.uid === line.uid
                            ? {
                                ...item,
                                serialNumbers: nextSerials.length > 0 ? nextSerials : undefined,
                                quantity:
                                  nextSerials.length > 0 ? nextSerials.length : item.quantity,
                              }
                            : item
                        )
                      );
                      setSerialDrafts((prev) => ({ ...prev, [line.uid]: '' }));
                    };

                    const toggleSaleSerial = (serial: string) => {
                      const norm = normalizeVariantToken(serial);
                      const prevSerials = line.serialNumbers ?? [];
                      const exists = prevSerials.some((s) => normalizeVariantToken(s) === norm);
                      const nextSerials = exists
                        ? prevSerials.filter((s) => normalizeVariantToken(s) !== norm)
                        : [...prevSerials, serial];
                      setLines((prev) =>
                        prev.map((item) =>
                          item.uid === line.uid
                            ? {
                                ...item,
                                serialNumbers: nextSerials.length > 0 ? nextSerials : undefined,
                                quantity: nextSerials.length > 0 ? nextSerials.length : 1,
                              }
                            : item
                        )
                      );
                    };

                    return (
                      <tr key={line.uid} className="align-top">
                        <td className="py-2 px-3">
                          <select
                            value={line.productId}
                            onChange={(e) => handleProductChange(line.uid, e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
                          >
                            {state.products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} — موجودی: {toPersianDigits(p.stock)} {p.unit}
                              </option>
                            ))}
                          </select>

                          {!showVariantControls && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedVariantUids((prev) => ({ ...prev, [line.uid]: true }))
                              }
                              className="mt-1 text-[11px] font-medium text-teal-700 hover:text-teal-900"
                            >
                              + افزودن سریال / سایز / رنگ
                            </button>
                          )}

                          {showVariantControls && selectedProd && (
                            <div className="mt-2 p-2 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                              <div className="grid grid-cols-2 gap-1.5">
                                <div>
                                  <label className="block text-[10px] text-slate-500 mb-0.5">
                                    سایز
                                  </label>
                                  {selectedProd.sizes && selectedProd.sizes.length > 0 ? (
                                    <select
                                      value={line.size ?? ''}
                                      onChange={(e) => {
                                        const nextSize = e.target.value || undefined;
                                        const ve = getVariantStockEntry(
                                          selectedProd,
                                          nextSize,
                                          line.color
                                        );
                                        setLines((prev) =>
                                          prev.map((item) =>
                                            item.uid === line.uid
                                              ? {
                                                  ...item,
                                                  size: nextSize,
                                                  unitPrice:
                                                    isSale && ve?.priceOverride
                                                      ? ve.priceOverride
                                                      : item.unitPrice,
                                                }
                                              : item
                                          )
                                        );
                                      }}
                                      className="w-full px-1.5 py-1 text-[11px] bg-white border border-slate-300 rounded"
                                    >
                                      <option value="">انتخاب سایز</option>
                                      {selectedProd.sizes.map((s) => (
                                        <option key={s} value={s}>
                                          {s}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      type="text"
                                      value={line.size ?? ''}
                                      placeholder="مثلاً: L"
                                      onChange={(e) =>
                                        setLines((prev) =>
                                          prev.map((item) =>
                                            item.uid === line.uid
                                              ? { ...item, size: e.target.value || undefined }
                                              : item
                                          )
                                        )
                                      }
                                      className="w-full px-1.5 py-1 text-[11px] bg-white border border-slate-300 rounded"
                                    />
                                  )}
                                </div>
                                <div>
                                  <label className="block text-[10px] text-slate-500 mb-0.5">
                                    رنگ
                                  </label>
                                  {selectedProd.colors && selectedProd.colors.length > 0 ? (
                                    <select
                                      value={line.color ?? ''}
                                      onChange={(e) => {
                                        const nextColor = e.target.value || undefined;
                                        const ve = getVariantStockEntry(
                                          selectedProd,
                                          line.size,
                                          nextColor
                                        );
                                        setLines((prev) =>
                                          prev.map((item) =>
                                            item.uid === line.uid
                                              ? {
                                                  ...item,
                                                  color: nextColor,
                                                  unitPrice:
                                                    isSale && ve?.priceOverride
                                                      ? ve.priceOverride
                                                      : item.unitPrice,
                                                }
                                              : item
                                          )
                                        );
                                      }}
                                      className="w-full px-1.5 py-1 text-[11px] bg-white border border-slate-300 rounded"
                                    >
                                      <option value="">انتخاب رنگ</option>
                                      {selectedProd.colors.map((c) => (
                                        <option key={c} value={c}>
                                          {c}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      type="text"
                                      value={line.color ?? ''}
                                      placeholder="مثلاً: مشکی"
                                      onChange={(e) =>
                                        setLines((prev) =>
                                          prev.map((item) =>
                                            item.uid === line.uid
                                              ? { ...item, color: e.target.value || undefined }
                                              : item
                                          )
                                        )
                                      }
                                      className="w-full px-1.5 py-1 text-[11px] bg-white border border-slate-300 rounded"
                                    />
                                  )}
                                </div>
                              </div>

                              {variantEntry && (
                                <div className="text-[10px] text-teal-800 tabular-nums">
                                  موجودی ترکیب انتخابی: {toPersianDigits(variantEntry.stock)}{' '}
                                  {selectedProd.unit}
                                </div>
                              )}

                              <div className="space-y-1.5">
                                <div className="flex gap-1">
                                  <input
                                    type="text"
                                    dir="ltr"
                                    value={serialDrafts[line.uid] ?? ''}
                                    onChange={(e) =>
                                      setSerialDrafts((prev) => ({
                                        ...prev,
                                        [line.uid]: e.target.value,
                                      }))
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        addSerialsToLine(serialDrafts[line.uid] ?? '');
                                      }
                                    }}
                                    placeholder={
                                      isSale
                                        ? 'اسکن یا ورود سریال برای فروش...'
                                        : 'ورود سریال / IMEI (جدا با کاما)...'
                                    }
                                    className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono text-left bg-white border border-slate-300 rounded"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => addSerialsToLine(serialDrafts[line.uid] ?? '')}
                                    className="px-2 py-1 text-[10px] font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded whitespace-nowrap"
                                  >
                                    ثبت
                                  </button>
                                </div>

                                {isSale && availableSerials.length > 0 && (
                                  <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                                    {availableSerials.map((rec) => {
                                      const selected = currentSerialSet.has(
                                        normalizeVariantToken(rec.serial)
                                      );
                                      return (
                                        <button
                                          key={rec.serial}
                                          type="button"
                                          onClick={() => toggleSaleSerial(rec.serial)}
                                          className={`px-1.5 py-0.5 text-[10px] font-mono rounded border tabular-nums ${
                                            selected
                                              ? 'bg-teal-700 text-white border-teal-700 font-semibold'
                                              : 'bg-white text-slate-700 border-slate-300 hover:border-teal-600'
                                          }`}
                                          dir="ltr"
                                        >
                                          {rec.serial}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}

                                {line.serialNumbers && line.serialNumbers.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {line.serialNumbers.map((ser) => (
                                      <span
                                        key={ser}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono bg-teal-50 text-teal-900 border border-teal-200 rounded"
                                        dir="ltr"
                                      >
                                        <span>{ser}</span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const next = (line.serialNumbers ?? []).filter(
                                              (x) => x !== ser
                                            );
                                            setLines((prev) =>
                                              prev.map((item) =>
                                                item.uid === line.uid
                                                  ? {
                                                      ...item,
                                                      serialNumbers:
                                                        next.length > 0 ? next : undefined,
                                                      quantity: next.length > 0 ? next.length : 1,
                                                    }
                                                  : item
                                              )
                                            );
                                          }}
                                          className="text-teal-700 hover:text-red-700"
                                          aria-label="حذف سریال"
                                        >
                                          <X className="w-2.5 h-2.5" />
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {stockExceeded && selectedProd && (
                            <div className="text-[11px] text-red-600 mt-1">
                              بیشتر از موجودی انبار ({toPersianDigits(selectedProd.stock)}{' '}
                              {selectedProd.unit})
                            </div>
                          )}

                          {/* Multi-price batch indicator & verification button (Sale) */}
                          {isSale && selectedProd && hasMultipleActivePrices(selectedProd) && (() => {
                            const check = validateMultiPriceSaleLine({
                              product: selectedProd,
                              quantity: line.quantity,
                              unitPrice: line.unitPrice,
                              consumerPrice: line.consumerPrice,
                              priceBatchId: line.priceBatchId,
                              priceBatchVerified: line.priceBatchVerified,
                            });
                            return (
                              <div className="mt-1.5 p-2 rounded-lg border text-[11px] space-y-1 bg-amber-50/70 border-amber-200">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-semibold text-amber-900">
                                    {line.priceBatchVerified
                                      ? `سری انتخاب‌شده: ${line.priceBatchLabel || 'تأییدشده'} · مصرف‌کننده: ${formatToman(line.consumerPrice || line.unitPrice)}`
                                      : 'کالای چندقیمتی شناسایی شد — نیازمند بررسی و انتخاب قیمت'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setMultiPriceTarget({
                                        uid: line.uid,
                                        product: selectedProd,
                                        requestedQty: line.quantity,
                                        initialBatchId: line.priceBatchId,
                                      })
                                    }
                                    className="px-2 py-0.5 text-[10px] font-semibold text-teal-900 bg-white border border-teal-300 hover:bg-teal-50 rounded"
                                  >
                                    {line.priceBatchVerified ? 'تغییر / بررسی قیمت' : 'انتخاب قیمت'}
                                  </button>
                                </div>
                                {check.warnings.map((w, i) => (
                                  <div key={i} className="text-rose-700">{w}</div>
                                ))}
                              </div>
                            );
                          })()}

                          {/* Purchase: allow recording new Consumer & Sale price as a distinct price batch */}
                          {!isSale && selectedProd && (
                            <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[10px] bg-slate-50 border border-slate-200 rounded-lg p-1.5">
                              <label className="space-y-0.5">
                                <span className="text-slate-600 block">مصرف‌کننده جدید (تومان)</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={line.consumerPrice ?? selectedProd.consumerPrice ?? selectedProd.salePrice ?? ''}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((item) =>
                                        item.uid === line.uid
                                          ? { ...item, consumerPrice: Math.max(0, Number(e.target.value) || 0) }
                                          : item
                                      )
                                    )
                                  }
                                  className="w-full px-1.5 py-1 bg-white border border-slate-300 rounded tabular-nums"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="text-slate-600 block">فروش جدید (تومان)</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={line.salePrice ?? selectedProd.salePrice ?? ''}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((item) =>
                                        item.uid === line.uid
                                          ? { ...item, salePrice: Math.max(0, Number(e.target.value) || 0) }
                                          : item
                                      )
                                    )
                                  }
                                  className="w-full px-1.5 py-1 bg-white border border-slate-300 rounded tabular-nums"
                                />
                              </label>
                              {((line.consumerPrice ?? 0) > 0 &&
                                line.consumerPrice !== (selectedProd.consumerPrice ?? selectedProd.salePrice)) ||
                              ((line.salePrice ?? 0) > 0 && line.salePrice !== selectedProd.salePrice) ? (
                                <div className="col-span-2 text-teal-800 font-medium">
                                  سری قیمتی جدید ایجاد می‌شود؛ موجودی قبلی با قیمت قدیم محفوظ می‌ماند.
                                </div>
                              ) : null}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="number"
                            min={1}
                            value={line.quantity}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((item) =>
                                  item.uid === line.uid
                                    ? { ...item, quantity: Math.max(1, Number(e.target.value) || 1) }
                                    : item
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md tabular-nums"
                          />
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="number"
                            min={0}
                            value={line.unitPrice}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((item) =>
                                  item.uid === line.uid
                                    ? { ...item, unitPrice: Math.max(0, Number(e.target.value) || 0) }
                                    : item
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md tabular-nums"
                          />
                          {isSale &&
                            selectedProd &&
                            (Number(selectedProd.salePrice) || 0) > 0 &&
                            line.unitPrice !== (Number(selectedProd.salePrice) || 0) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((item) =>
                                      item.uid === line.uid
                                        ? {
                                            ...item,
                                            unitPrice: Number(selectedProd.salePrice) || 0,
                                          }
                                        : item
                                    )
                                  )
                                }
                                className="mt-1 text-[10px] text-teal-700 hover:underline tabular-nums block text-right"
                              >
                                درج قیمت پایه ({formatToman(selectedProd.salePrice)})
                              </button>
                            )}
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="number"
                            min={0}
                            value={line.lineDiscount}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((item) =>
                                  item.uid === line.uid
                                    ? {
                                        ...item,
                                        lineDiscount: Math.max(0, Number(e.target.value) || 0),
                                      }
                                    : item
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md tabular-nums"
                          />
                        </td>
                        <td className="py-2 px-3 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatToman(netTotal)}
                        </td>
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setLines((prev) => prev.filter((item) => item.uid !== line.uid))
                            }
                            disabled={lines.length === 1}
                            className="p-1 text-slate-400 hover:text-red-700 disabled:opacity-30"
                            aria-label="حذف ردیف"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Settlement + Totals */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-3 border-t border-slate-200">
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  نحوه تسویه پای فاکتور
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { key: 'cash', label: 'نقدی', isCredit: false },
                      { key: 'pos', label: 'کارتی', isCredit: false },
                      { key: 'card_to_card', label: 'کارت به کارت', isCredit: false },
                      { key: 'credit', label: 'نسیه', isCredit: true },
                      { key: 'barter', label: 'تهاتر', isCredit: false },
                    ] as const
                  ).map((opt) => {
                    const active = opt.isCredit
                      ? settlementMode === 'credit'
                      : settlementMode !== 'credit' && paymentMethod === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          if (opt.isCredit) {
                            setSettlementMode('credit');
                          } else {
                            if (settlementMode === 'credit') setSettlementMode('full');
                            setPaymentMethod(opt.key);
                          }
                        }}
                        className={`py-1.5 px-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-teal-800 shadow-xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {/* Extra methods & partial payment toggle */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        ['bank_transfer', 'واریز شبا'],
                        ['check', 'چک'],
                      ] as const
                    ).map(([m, label]) => {
                      const active = settlementMode !== 'credit' && paymentMethod === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            if (settlementMode === 'credit') setSettlementMode('full');
                            setPaymentMethod(m);
                          }}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                            active
                              ? 'bg-teal-50 text-teal-800 border-teal-300'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  {settlementMode !== 'credit' && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={settlementMode === 'partial'}
                        onChange={(e) => setSettlementMode(e.target.checked ? 'partial' : 'full')}
                        className="accent-teal-700 rounded"
                      />
                      <span>تسویه جزئی (پرداخت بخشی از مبلغ)</span>
                    </label>
                  )}
                </div>
              </div>

              {settlementMode === 'partial' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    مبلغ {isSale ? 'دریافتی' : 'پرداختی'} الان (تومان)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={calc.totalAmount}
                    value={partialPaid}
                    onChange={(e) => setPartialPaid(e.target.value)}
                    placeholder="مثلاً: ۵۰۰۰۰۰۰"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              )}

              {settlementMode !== 'credit' && paymentMethod === 'barter' && (
                <div className="p-2.5 text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-lg">
                  تسویه تهاتری مانده حساب طرف‌حساب را تسویه می‌کند اما موجودی نقدی صندوق و بانک را
                  تغییر نمی‌دهد.
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  یادداشت فاکتور
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="شرایط ارسال، شماره چک یا توضیحات..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <AttachmentManager
                attachments={draftAttachments}
                onChange={setDraftAttachments}
                compact
                title="پیوست تصویری و فایلی فاکتور"
              />
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>جمع کل اقلام:</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {formatToman(calc.subtotal)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-4">
                <label className="text-slate-600 shrink-0">تخفیف کل فاکتور (تومان):</label>
                <input
                  type="number"
                  min={0}
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className="w-36 px-2.5 py-1 text-left bg-white border border-slate-300 rounded-md tabular-nums"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-600">مالیات بر ارزش افزوده:</span>
                <div className="flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-md">
                  {[0, 10].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setTaxPercent(pct)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                        taxPercent === pct
                          ? 'bg-teal-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {pct === 0 ? 'بدون مالیات' : '۱۰٪'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-sm font-bold text-slate-900">
                <span>مبلغ نهایی فاکتور:</span>
                <span className="tabular-nums text-teal-800">{formatToman(calc.totalAmount)}</span>
              </div>

              <div className="flex items-center justify-between text-slate-600">
                <span>{isSale ? 'دریافتی همزمان:' : 'پرداختی همزمان:'}</span>
                <span className="font-semibold text-emerald-700 tabular-nums">
                  {formatToman(calc.paidAmount)}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>مانده در حساب طرف‌حساب:</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {formatToman(Math.max(0, calc.totalAmount - calc.paidAmount))}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setBuilderOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              {editingInvoiceId
                ? 'ثبت تغییرات و ذخیره لاگ قبل و بعد'
                : isSale
                  ? 'ذخیره فاکتور و انتخاب حساب تسویه'
                  : 'ثبت فاکتور خرید و انتخاب حساب تسویه'}
            </button>
          </div>
        </form>
        )}
      </Modal>

      {/* Settlement Account & Live Double-Entry Voucher Confirmation Modal */}
      <InvoiceSettlementModal
        open={settlementModalOpen}
        draft={pendingDraft}
        onClose={() => setSettlementModalOpen(false)}
        onConfirm={handleConfirmSettlementAndSave}
        error={settlementError}
      />

      {/* Printable Invoice Preview */}
      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onSettleRemaining={onQuickTransaction}
        onEditInvoice={openEditInvoiceBuilder}
      />

      {/* Printable Journal Voucher Preview */}
      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
      />

      {/* Real 8-step Atomic SQL Document Commit Modal */}
      <DocumentCommitModal
        open={commitModalOpen}
        title={isSale ? 'ثبت فاکتور فروش' : 'ثبت فاکتور خرید'}
        payload={commitPayload}
        transport={commitTransport}
        onCommitted={() => {
          handleCommitSucceeded();
        }}
        onQueuedOffline={() => {
          clearInvoiceSavedDraft();
          setPendingDraft(null);
          setBuilderOpen(false);
        }}
        onClose={() => {
          setCommitModalOpen(false);
          setCommitPayload(null);
        }}
      />

      {/* Voice & Photo Smart Invoice Data Entry Modal */}
      <SmartMediaEntryModal
        open={smartMediaOpen}
        initialMode={smartMediaMode}
        invoiceType={invoiceType}
        products={state.products}
        contacts={eligibleContacts}
        allowNegativeStock={state.settings.allowNegativeStock}
        onClose={() => setSmartMediaOpen(false)}
        onApply={(payload: SmartMediaApplyPayload) => {
          setLines((prev) => {
            const next = [...prev];
            for (const item of payload.items) {
              const targetPrice =
                typeof item.unitPrice === 'number' && item.unitPrice > 0
                  ? item.unitPrice
                  : isSale
                    ? item.product.salePrice
                    : item.product.purchasePrice;
              const existingIdx = next.findIndex(
                (l) => l.productId === item.product.id && l.unitPrice === targetPrice
              );
              if (existingIdx >= 0) {
                next[existingIdx] = {
                  ...next[existingIdx],
                  quantity: Number((next[existingIdx].quantity + item.quantity).toFixed(3)),
                };
              } else {
                next.push({
                  uid: `ln-ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  productId: item.product.id,
                  quantity: item.quantity,
                  unitPrice: targetPrice,
                  lineDiscount: 0,
                });
              }
            }
            return next;
          });
          if (payload.contactId) setContactId(payload.contactId);
          if (payload.discountAmount && payload.discountAmount > 0) {
            setDiscount(String(payload.discountAmount));
          }
          if (payload.note) {
            setNotes((prev) => (prev.trim() ? `${prev.trim()} · ${payload.note}` : payload.note!));
          }
          setScanFeedback({
            tone: 'success',
            text: `${toPersianDigits(payload.items.length)} قلم از ورودی هوشمند به فاکتور اضافه شد.`,
          });
        }}
      />

      {/* Unrecognized Barcode Modal */}
      <UnknownBarcodeModal
        open={Boolean(unknownBarcode)}
        barcode={unknownBarcode ?? ''}
        products={state.products}
        onClose={() => setUnknownBarcode(null)}
        onCreateNew={(bc) => {
          setUnknownBarcode(null);
          setCreateInitialBarcode(bc);
          setProductEditorOpen(true);
        }}
        onAssignToProduct={(product, bc) => {
          const existing = product.alternateBarcodes ?? [];
          const nextAlts =
            bc && bc !== product.barcode && !existing.includes(bc)
              ? [...existing, bc]
              : existing;
          if (nextAlts !== existing) {
            updateProduct(product.id, { alternateBarcodes: nextAlts });
          }
          setUnknownBarcode(null);
          addOrIncrementProduct(product);
        }}
      />

      {/* Quick Create Product Modal inside Invoice Builder */}
      <ProductEditorModal
        open={productEditorOpen}
        onClose={() => {
          setProductEditorOpen(false);
          setCreateInitialBarcode('');
        }}
        editingProduct={null}
        suggestedSku={`P-${1001 + state.products.length}`}
        initialBarcode={createInitialBarcode}
        onSave={(data) => {
          const created = addProduct(data);
          addOrIncrementProduct(created);
          setCreateInitialBarcode('');
        }}
      />

      {/* Supplier Purchase Invoice Import Modal (Image / PDF / Bale Bot) */}
      {!isSale && (
        <SupplierInvoiceImportModal
          open={supplierImportOpen}
          products={state.products}
          contacts={eligibleContacts}
          onClose={() => setSupplierImportOpen(false)}
          onCreateProduct={(data) => addProduct(data)}
          onCreateContact={(data) =>
            addContact({
              name: data.name,
              phone: data.phone,
              role: 'seller',
              address: data.address || undefined,
              nationalId: data.nationalId || undefined,
              notes: data.notes || undefined,
              openingBalance: 0,
            })
          }
          onApply={(payload: SupplierInvoiceApplyPayload) => {
            const wasClosed = !builderOpen;
            if (wasClosed) {
              setEditingInvoiceId(null);
              setDate(todayISODate());
              setActiveMode('simple');
              setSettlementMode(state.settings.defaultPurchaseSettlement ?? 'full');
              setPartialPaid('');
              setPaymentMethod('bank_transfer');
              setBuilderError('');
              setSerialDrafts({});
              setExpandedVariantUids({});
              setQuickContactOpen(false);
              setCustomerSearch('');
              setCustomerDropdownOpen(false);
              setProductQuery('');
              setProductDropdownOpen(false);
              setTaxPercent(
                state.settings.taxEnabled !== false ? state.settings.defaultTaxPercent ?? 0 : 0
              );
              setDraftAttachments(payload.attachment ? [payload.attachment] : []);
              setLines(
                payload.items.map((item, idx) => ({
                  uid: `ln-sup-${Date.now()}-${idx}`,
                  productId: item.product.id,
                  quantity: item.quantity,
                  unitPrice: item.unitPrice,
                  lineDiscount: item.lineDiscount,
                }))
              );
              setContactId(payload.contactId || eligibleContacts[0]?.id || '');
              setDiscount(String(payload.discountAmount || 0));
              setNotes(payload.notes || '');
              setBuilderOpen(true);
            } else {
              setLines((prev) => [
                ...prev,
                ...payload.items.map((item, idx) => ({
                  uid: `ln-sup-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
                  productId: item.product.id,
                  quantity: item.quantity,
                  unitPrice: item.unitPrice,
                  lineDiscount: item.lineDiscount,
                })),
              ]);
              if (payload.contactId) setContactId(payload.contactId);
              if (payload.discountAmount > 0) {
                setDiscount(String(payload.discountAmount));
              }
              if (payload.notes) {
                setNotes((prev) =>
                  prev.trim() ? `${prev.trim()} · ${payload.notes}` : payload.notes
                );
              }
              if (payload.attachment) {
                setDraftAttachments((prev) => [...prev, payload.attachment!]);
              }
            }
            if (payload.taxPercent !== null && payload.taxPercent > 0) {
              setTaxPercent(payload.taxPercent);
            }
            setScanFeedback({
              tone: 'success',
              text: `${toPersianDigits(payload.items.length)} قلم از «${payload.sourceLabel}» پس از بررسی در فاکتور خرید درج شد. اکنون می‌توانید تسویه و ثبت نهایی را ادامه دهید.`,
            });
          }}
        />
      )}
      {/* Sales / Purchase Return Modal */}
      <InvoiceReturnModal
        open={Boolean(returnTargetInvoice)}
        invoice={returnTargetInvoice}
        priorReturns={state.invoiceReturns ?? []}
        financialAccounts={state.financialAccounts}
        onClose={() => setReturnTargetInvoice(null)}
        onSubmit={(input) => createInvoiceReturn(input)}
      />

      {/* Multi-price Batch Detection & Selection Modal */}
      <MultiPriceSelectorModal
        open={Boolean(multiPriceTarget)}
        product={multiPriceTarget?.product ?? null}
        requestedQty={multiPriceTarget?.requestedQty ?? 1}
        initialBatchId={multiPriceTarget?.initialBatchId}
        onClose={() => setMultiPriceTarget(null)}
        onApply={handleApplyMultiPriceSelection}
      />

      {/* Issued Returns History Strip */}
      {(() => {
        const retType = isSale ? 'sale_return' : 'purchase_return';
        const myReturns = (state.invoiceReturns ?? []).filter((r) => r.type === retType);
        if (myReturns.length === 0) return null;
        return (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-amber-50/70 border-b border-amber-200 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
                <RotateCcw className="w-4 h-4 text-amber-700" />
                <span>
                  {isSale ? 'اسناد برگشت از فروش صادرشده' : 'اسناد برگشت از خرید صادرشده'} (
                  {toPersianDigits(myReturns.length)})
                </span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs min-w-[680px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="p-2.5">شماره برگشتی</th>
                    <th className="p-2.5">فاکتور مرجع</th>
                    <th className="p-2.5">طرف‌حساب</th>
                    <th className="p-2.5">نوع</th>
                    <th className="p-2.5">سند حسابداری</th>
                    <th className="p-2.5">رسید/حواله انبار</th>
                    <th className="p-2.5">مبلغ برگشتی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myReturns.map((ret) => (
                    <tr key={ret.id} className="hover:bg-slate-50/70">
                      <td className="p-2.5 font-mono font-semibold text-slate-900">
                        {ret.returnNumber}
                      </td>
                      <td className="p-2.5 font-mono text-teal-800">{ret.sourceInvoiceNumber}</td>
                      <td className="p-2.5">{ret.contactName}</td>
                      <td className="p-2.5">{ret.mode === 'full' ? 'کل فاکتور' : 'انتخابی کالا'}</td>
                      <td className="p-2.5 font-mono text-slate-700">
                        {ret.journalVoucherNumber || '—'}
                      </td>
                      <td className="p-2.5 font-mono text-slate-700">
                        {ret.inventoryVoucherNumber || '—'}
                      </td>
                      <td className="p-2.5 tabular-nums font-bold text-amber-800">
                        {formatToman(ret.totalAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
