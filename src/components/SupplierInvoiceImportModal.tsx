import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  ImagePlus,
  Loader2,
  PackagePlus,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type { Contact, DocumentAttachment, Product } from '../types/store';
import type { BotDraftRecord } from '../../shared/botTypes';
import { formatJalaliDate, formatTimeFa, formatToman, toPersianDigits } from '../utils/format';
import { ProductEditorModal } from './ProductEditorModal';

type SourceTab = 'upload' | 'bale';
type Step = 'source' | 'review';

interface ParsedItemApi {
  productId: string | null;
  rawName: string;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;
  lineDiscount: number | null;
  barcode: string | null;
  sku: string | null;
  confidence: 'high' | 'medium' | 'low';
  matchReason: string | null;
}

interface ParsedResultApi {
  transcriptOrSummary: string;
  contactId: string | null;
  contactNameHint: string | null;
  supplierInvoiceNumber: string | null;
  rawInvoiceDate: string | null;
  discountAmount: number | null;
  taxAmount: number | null;
  totalAmount: number | null;
  notes: string | null;
  items: ParsedItemApi[];
}

interface ReviewLine {
  uid: string;
  included: boolean;
  productId: string;
  rawName: string;
  barcode: string;
  sku: string;
  unitHint: string;
  quantity: string;
  unitPrice: string;
  lineDiscount: string;
  confidence: 'high' | 'medium' | 'low';
  matchReason: string;
}

export interface SupplierInvoiceApplyPayload {
  contactId: string | null;
  items: Array<{
    product: Product;
    quantity: number;
    unitPrice: number;
    lineDiscount: number;
  }>;
  discountAmount: number;
  taxPercent: number | null;
  notes: string;
  supplierInvoiceNumber: string | null;
  attachment: DocumentAttachment | null;
  sourceLabel: string;
  baleDraftCode?: string;
}

interface SupplierInvoiceImportModalProps {
  open: boolean;
  products: Product[];
  contacts: Contact[];
  onClose: () => void;
  onCreateProduct: (data: Omit<Product, 'id' | 'createdAt'>) => Product;
  onCreateContact: (data: {
    name: string;
    phone: string;
    role: 'seller';
    address: string;
    nationalId: string;
    notes: string;
  }) => Contact;
  onApply: (payload: SupplierInvoiceApplyPayload) => void;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_INLINE_ATTACH_BYTES = 2.5 * 1024 * 1024; // keep localStorage/SQL doc size safe

const ALLOWED_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

function normalizeDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/,/g, '')
    .trim();
}

function parseNum(input: string, fallback = 0): number {
  const n = Number(normalizeDigits(input));
  return Number.isFinite(n) ? n : fallback;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('خواندن فایل ناموفق بود.'));
    reader.readAsDataURL(file);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تبدیل فایل پیوست ناموفق بود.'));
    reader.readAsDataURL(blob);
  });
}

function formatBytesFa(bytes: number): string {
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toPersianDigits((bytes / 1024).toFixed(0))} کیلوبایت`;
  return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(1))} مگابایت`;
}

function isPdfMimeOrName(mime: string, name: string): boolean {
  return mime.toLowerCase().includes('pdf') || /\.pdf$/i.test(name);
}

const CONFIDENCE_META: Record<'high' | 'medium' | 'low', { label: string; className: string }> = {
  high: { label: 'تطابق دقیق', className: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  medium: { label: 'تطابق احتمالی', className: 'text-amber-700 bg-amber-50 border-amber-200' },
  low: { label: 'نیاز به بررسی', className: 'text-rose-700 bg-rose-50 border-rose-200' },
};

const DRAFT_STATUS_LABELS: Record<string, string> = {
  draft: 'در انتظار بررسی',
  needs_edit: 'نیاز به اصلاح',
  approved: 'تأیید شده',
  rejected: 'رد شده',
};

export const SupplierInvoiceImportModal: React.FC<SupplierInvoiceImportModalProps> = ({
  open,
  products,
  contacts,
  onClose,
  onCreateProduct,
  onCreateContact,
  onApply,
}) => {
  const [sourceTab, setSourceTab] = useState<SourceTab>('upload');
  const [step, setStep] = useState<Step>('source');

  // Upload state
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    mimeType: string;
    sizeBytes: number;
    dataUrl: string;
    isPdf: boolean;
  } | null>(null);
  const [extraHint, setExtraHint] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  // Bale bot state
  const [baleDrafts, setBaleDrafts] = useState<BotDraftRecord[]>([]);
  const [baleLoading, setBaleLoading] = useState(false);
  const [balePolling, setBalePolling] = useState(false);
  const [baleError, setBaleError] = useState<string | null>(null);
  const [activeBaleDraft, setActiveBaleDraft] = useState<BotDraftRecord | null>(null);
  const [baleAttachmentMeta, setBaleAttachmentMeta] = useState<{
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  } | null>(null);
  const [parsingBaleId, setParsingBaleId] = useState<string | null>(null);

  // Shared processing & error state
  const [extracting, setExtracting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Review state
  const [showPreview, setShowPreview] = useState(true);
  const [summaryText, setSummaryText] = useState('');
  const [contactId, setContactId] = useState('');
  const [contactNameHint, setContactNameHint] = useState('');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [rawInvoiceDate, setRawInvoiceDate] = useState('');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [taxAmount, setTaxAmount] = useState('0');
  const [applyComputedTaxPercent, setApplyComputedTaxPercent] = useState(true);
  const [extractedTotal, setExtractedTotal] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [attachSourceFile, setAttachSourceFile] = useState(true);
  const [attachingLoading, setAttachingLoading] = useState(false);
  const [reviewLines, setReviewLines] = useState<ReviewLine[]>([]);

  // Inline quick seller creator
  const [quickSellerOpen, setQuickSellerOpen] = useState(false);
  const [quickSellerName, setQuickSellerName] = useState('');
  const [quickSellerPhone, setQuickSellerPhone] = useState('');

  // Inline quick product creator
  const [creatingProductForUid, setCreatingProductForUid] = useState<string | null>(null);
  const [creatingInitialBarcode, setCreatingInitialBarcode] = useState('');

  const resetAll = useCallback(() => {
    setSourceTab('upload');
    setStep('source');
    setSelectedFile(null);
    setExtraHint('');
    setDragActive(false);
    setActiveBaleDraft(null);
    setBaleAttachmentMeta(null);
    setParsingBaleId(null);
    setExtracting(false);
    setErrorMsg('');
    setBaleError(null);
    setShowPreview(true);
    setSummaryText('');
    setContactId('');
    setContactNameHint('');
    setSupplierInvoiceNumber('');
    setRawInvoiceDate('');
    setDiscountAmount('0');
    setTaxAmount('0');
    setApplyComputedTaxPercent(true);
    setExtractedTotal(null);
    setNotes('');
    setAttachSourceFile(true);
    setAttachingLoading(false);
    setReviewLines([]);
    setQuickSellerOpen(false);
    setQuickSellerName('');
    setQuickSellerPhone('');
    setCreatingProductForUid(null);
    setCreatingInitialBarcode('');
  }, []);

  useEffect(() => {
    if (!open) {
      resetAll();
    }
  }, [open, resetAll]);

  const buildCompactCatalog = useCallback(
    () =>
      products.slice(0, 300).map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        barcode: p.barcode,
        alternateBarcodes: p.alternateBarcodes,
        pluCode: p.pluCode,
        unit: p.unit,
        salePrice: p.salePrice,
        purchasePrice: p.purchasePrice,
      })),
    [products]
  );

  const buildCompactContacts = useCallback(
    () =>
      contacts.slice(0, 150).map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        code: c.code,
      })),
    [contacts]
  );

  const loadBaleDrafts = useCallback(async () => {
    setBaleLoading(true);
    setBaleError(null);
    try {
      const resp = await fetch('/api/bot/drafts?platform=bale&status=all', {
        credentials: 'include',
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        drafts?: BotDraftRecord[];
        error?: string;
      };
      if (resp.status === 401 || resp.status === 403 || resp.status === 503) {
        setBaleError(
          json.error ||
            'برای دریافت پیش‌نویس‌های ربات بله ابتدا با حساب کاربری سرور SQL وارد شوید و مجوز ربات را بررسی کنید.'
        );
        setBaleDrafts([]);
        return;
      }
      if (!resp.ok || !json.ok) {
        setBaleError(json.error || 'دریافت فهرست پیام‌های ربات بله ناموفق بود.');
        return;
      }
      const relevant = (json.drafts ?? []).filter(
        (d) =>
          (d.type === 'receipt_image' && d.hasAttachment) || d.type === 'purchase_invoice'
      );
      setBaleDrafts(relevant);
    } catch {
      setBaleError('ارتباط با سرور برای خواندن پیام‌های ربات بله برقرار نشد.');
    } finally {
      setBaleLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && sourceTab === 'bale' && step === 'source') {
      void loadBaleDrafts();
    }
  }, [open, sourceTab, step, loadBaleDrafts]);

  const handlePollBale = async () => {
    setBalePolling(true);
    setBaleError(null);
    try {
      const resp = await fetch('/api/bot/poll/bale', {
        method: 'POST',
        credentials: 'include',
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        processed?: number;
        error?: string;
      };
      if (!resp.ok || !json.ok) {
        setBaleError(
          json.error ||
            'دریافت دستی پیام‌های جدید بله ممکن نیست (احتمالاً توکن ربات تنظیم نشده یا نیاز به دسترسی مدیر است).'
        );
      }
      await loadBaleDrafts();
    } catch {
      setBaleError('خطا در ارتباط با سرور هنگام بررسی پیام‌های جدید بله.');
    } finally {
      setBalePolling(false);
    }
  };

  const applyParsedResultToReview = (
    data: ParsedResultApi,
    sourceFileInfo?: { sizeBytes: number; name: string; mimeType: string } | null
  ) => {
    setSummaryText(data.transcriptOrSummary || '');
    setContactId(data.contactId || '');
    setContactNameHint(data.contactNameHint || '');
    setQuickSellerName(data.contactNameHint || '');
    setSupplierInvoiceNumber(data.supplierInvoiceNumber || '');
    setRawInvoiceDate(data.rawInvoiceDate || '');
    setDiscountAmount(data.discountAmount && data.discountAmount > 0 ? String(data.discountAmount) : '0');
    setTaxAmount(data.taxAmount && data.taxAmount > 0 ? String(data.taxAmount) : '0');
    setApplyComputedTaxPercent(Boolean(data.taxAmount && data.taxAmount > 0));
    setExtractedTotal(data.totalAmount && data.totalAmount > 0 ? data.totalAmount : null);
    setNotes(data.notes || '');
    setAttachSourceFile(
      Boolean(sourceFileInfo && sourceFileInfo.sizeBytes <= MAX_INLINE_ATTACH_BYTES)
    );
    setReviewLines(
      (data.items ?? []).map((item, idx) => {
        const matchedProduct = item.productId
          ? products.find((p) => p.id === item.productId)
          : undefined;
        const defaultPrice =
          typeof item.unitPrice === 'number' && item.unitPrice >= 0
            ? item.unitPrice
            : matchedProduct?.purchasePrice ?? 0;
        return {
          uid: `imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          included: true,
          productId: matchedProduct?.id ?? '',
          rawName: item.rawName,
          barcode: item.barcode || '',
          sku: item.sku || '',
          unitHint: item.unit || matchedProduct?.unit || '',
          quantity: String(item.quantity > 0 ? item.quantity : 1),
          unitPrice: String(defaultPrice),
          lineDiscount: item.lineDiscount && item.lineDiscount > 0 ? String(item.lineDiscount) : '0',
          confidence: matchedProduct ? item.confidence : 'low',
          matchReason: item.matchReason || '',
        };
      })
    );
    setShowPreview(true);
    setErrorMsg('');
    setStep('review');
  };

  const handleLoadStructuredBaleDraft = (draft: BotDraftRecord) => {
    setErrorMsg('');
    setActiveBaleDraft(draft);
    setSelectedFile(null);
    setBaleAttachmentMeta(null);
    const payload = draft.payload || {};
    const matchedContact = payload.contactId
      ? contacts.find((c) => c.id === payload.contactId)
      : payload.contactName
        ? contacts.find((c) => c.name.trim() === payload.contactName!.trim())
        : undefined;

    const structuredItems = (payload.items ?? []).map((it, idx): ReviewLine => {
      const matched = products.find((p) => p.id === it.productId);
      return {
        uid: `bale-${draft.id}-${idx}`,
        included: true,
        productId: matched?.id ?? '',
        rawName: it.productName || matched?.name || 'کالا',
        barcode: matched?.barcode || '',
        sku: it.sku || matched?.sku || '',
        unitHint: it.unit || matched?.unit || '',
        quantity: String(it.quantity > 0 ? it.quantity : 1),
        unitPrice: String(it.unitPrice ?? matched?.purchasePrice ?? 0),
        lineDiscount: '0',
        confidence: matched ? 'high' : 'low',
        matchReason: matched ? 'ثبت‌شده در ربات بله' : 'کالا در کاتالوگ یافت نشد',
      };
    });

    setSummaryText(draft.summary || `پیش‌نویس فاکتور خرید از ربات بله (${draft.draftCode})`);
    setContactId(matchedContact?.id || '');
    setContactNameHint(payload.contactName || '');
    setQuickSellerName(payload.contactName || '');
    setSupplierInvoiceNumber('');
    setRawInvoiceDate(payload.date || '');
    setDiscountAmount(payload.discount && payload.discount > 0 ? String(payload.discount) : '0');
    setTaxAmount('0');
    setApplyComputedTaxPercent(false);
    setExtractedTotal(payload.totalAmount && payload.totalAmount > 0 ? payload.totalAmount : null);
    setNotes(payload.notes || '');
    setAttachSourceFile(false);
    setReviewLines(structuredItems);
    setStep('review');
  };

  const handleParseBaleAttachmentDraft = async (draft: BotDraftRecord) => {
    setErrorMsg('');
    setBaleError(null);
    setParsingBaleId(draft.id);
    setActiveBaleDraft(draft);
    setSelectedFile(null);
    try {
      const resp = await fetch(`/api/bot/drafts/${encodeURIComponent(draft.id)}/parse-invoice`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textInput: draft.payload?.caption || draft.payload?.notes || '',
          catalog: buildCompactCatalog(),
          contacts: buildCompactContacts(),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: ParsedResultApi;
        error?: string;
        attachmentMeta?: { fileName: string; mimeType: string; sizeBytes: number };
      };
      if (!resp.ok || !json.ok || !json.data) {
        setBaleError(json.error || 'استخراج اطلاعات از فایل ربات بله ناموفق بود.');
        return;
      }
      const meta = json.attachmentMeta || {
        fileName: draft.payload?.attachmentFileName || 'bale-invoice',
        mimeType: draft.payload?.attachmentMimeType || 'image/jpeg',
        sizeBytes: draft.payload?.attachmentSize || 0,
      };
      setBaleAttachmentMeta(meta);
      applyParsedResultToReview(json.data, {
        name: meta.fileName,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
      });
    } catch {
      setBaleError('ارتباط با سرور هنگام پردازش فایل ربات بله قطع شد.');
    } finally {
      setParsingBaleId(null);
    }
  };

  const processSelectedFile = async (file: File) => {
    setErrorMsg('');
    const mimeRaw = (file.type || '').split(';')[0].trim().toLowerCase();
    const isPdf = isPdfMimeOrName(mimeRaw, file.name);
    const resolvedMime = isPdf
      ? 'application/pdf'
      : mimeRaw === 'image/jpg'
        ? 'image/jpeg'
        : mimeRaw || (/\.png$/i.test(file.name) ? 'image/png' : /\.webp$/i.test(file.name) ? 'image/webp' : 'image/jpeg');

    if (!ALLOWED_UPLOAD_MIMES.has(resolvedMime)) {
      setErrorMsg('فرمت فایل پشتیبانی نمی‌شود. لطفاً تصویر (JPG، PNG، WEBP) یا فایل PDF انتخاب کنید.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg('حجم فایل بیش از ۱۰ مگابایت است. لطفاً فایل کم‌حجم‌تری انتخاب کنید.');
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setActiveBaleDraft(null);
      setBaleAttachmentMeta(null);
      setSelectedFile({
        name: file.name || (isPdf ? 'invoice.pdf' : 'invoice.jpg'),
        mimeType: resolvedMime,
        sizeBytes: file.size,
        dataUrl,
        isPdf,
      });
    } catch {
      setErrorMsg('خواندن فایل انتخاب‌شده ناموفق بود.');
    }
  };

  const handleExtractUpload = async () => {
    if (!selectedFile) {
      setErrorMsg('ابتدا تصویر یا فایل PDF فاکتور تأمین‌کننده را انتخاب کنید.');
      return;
    }
    setExtracting(true);
    setErrorMsg('');
    try {
      const commaIdx = selectedFile.dataUrl.indexOf('base64,');
      const dataBase64 = commaIdx >= 0 ? selectedFile.dataUrl.slice(commaIdx + 7) : selectedFile.dataUrl;
      const resp = await fetch('/api/ai/parse-invoice-input', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: selectedFile.isPdf ? 'pdf' : 'photo',
          invoiceType: 'purchase',
          mimeType: selectedFile.mimeType,
          dataBase64,
          textInput: extraHint.trim() || undefined,
          catalog: buildCompactCatalog(),
          contacts: buildCompactContacts(),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: ParsedResultApi;
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.data) {
        setErrorMsg(json.error || 'استخراج اطلاعات از فایل فاکتور ناموفق بود.');
        return;
      }
      applyParsedResultToReview(json.data, {
        name: selectedFile.name,
        mimeType: selectedFile.mimeType,
        sizeBytes: selectedFile.sizeBytes,
      });
    } catch {
      setErrorMsg('خطا در ارتباط با سرور جهت پردازش فایل فاکتور.');
    } finally {
      setExtracting(false);
    }
  };

  const totals = useMemo(() => {
    let gross = 0;
    let lineDiscs = 0;
    let includedCount = 0;
    let unmappedCount = 0;
    for (const row of reviewLines) {
      if (!row.included) continue;
      includedCount += 1;
      if (!row.productId) unmappedCount += 1;
      const q = Math.max(0, parseNum(row.quantity, 0));
      const p = Math.max(0, parseNum(row.unitPrice, 0));
      const d = Math.max(0, parseNum(row.lineDiscount, 0));
      gross += q * p;
      lineDiscs += Math.min(d, q * p);
    }
    const invDisc = Math.max(0, parseNum(discountAmount, 0));
    const taxable = Math.max(0, gross - lineDiscs - invDisc);
    const tax = Math.max(0, parseNum(taxAmount, 0));
    const computedTotal = Math.round(taxable + tax);
    const computedTaxPercent =
      taxable > 0 && tax > 0 ? Number(((tax / taxable) * 100).toFixed(2)) : 0;
    const diff = extractedTotal !== null ? computedTotal - extractedTotal : null;
    return {
      gross: Math.round(gross),
      lineDiscs: Math.round(lineDiscs),
      invDisc: Math.round(invDisc),
      taxable: Math.round(taxable),
      tax: Math.round(tax),
      computedTotal,
      computedTaxPercent,
      includedCount,
      unmappedCount,
      diff,
    };
  }, [reviewLines, discountAmount, taxAmount, extractedTotal]);

  const updateRow = (uid: string, patch: Partial<ReviewLine>) => {
    setReviewLines((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  };

  const handleAddManualRow = () => {
    setReviewLines((prev) => [
      ...prev,
      {
        uid: `imp-man-${Date.now()}`,
        included: true,
        productId: '',
        rawName: 'قلم جدید',
        barcode: '',
        sku: '',
        unitHint: 'عدد',
        quantity: '1',
        unitPrice: '0',
        lineDiscount: '0',
        confidence: 'low',
        matchReason: 'افزوده‌شده دستی',
      },
    ]);
  };

  const handleQuickCreateSeller = () => {
    const cleanName = quickSellerName.trim();
    const cleanPhone = quickSellerPhone.trim();
    if (!cleanName || !cleanPhone) {
      setErrorMsg('برای ثبت فروشنده جدید، نام و شماره تماس را وارد کنید.');
      return;
    }
    const created = onCreateContact({
      name: cleanName,
      phone: cleanPhone,
      role: 'seller',
      address: '',
      nationalId: '',
      notes: 'ثبت‌شده هنگام بررسی فاکتور خرید دریافتی',
    });
    setContactId(created.id);
    setQuickSellerOpen(false);
    setQuickSellerName('');
    setQuickSellerPhone('');
    setErrorMsg('');
  };

  const handleConfirm = async () => {
    setErrorMsg('');
    const included = reviewLines.filter((r) => r.included);
    if (included.length === 0) {
      setErrorMsg('حداقل یک ردیف باید برای درج در فاکتور خرید انتخاب شده باشد.');
      return;
    }
    const missingProduct = included.find((r) => !r.productId);
    if (missingProduct) {
      setErrorMsg(
        `برای قلم «${missingProduct.rawName}» کالای متناظر انتخاب نشده است. از منو انتخاب کنید یا روی «ایجاد کالا» بزنید.`
      );
      return;
    }
    const itemsToApply: SupplierInvoiceApplyPayload['items'] = [];
    for (const row of included) {
      const product = products.find((p) => p.id === row.productId);
      if (!product) {
        setErrorMsg(`کالای انتخاب‌شده برای «${row.rawName}» در کاتالوگ یافت نشد.`);
        return;
      }
      const qty = parseNum(row.quantity, 0);
      if (qty <= 0) {
        setErrorMsg(`تعداد قلم «${row.rawName}» باید بزرگ‌تر از صفر باشد.`);
        return;
      }
      const unitPrice = Math.max(0, Math.round(parseNum(row.unitPrice, 0)));
      const lineDiscount = Math.max(0, Math.round(parseNum(row.lineDiscount, 0)));
      itemsToApply.push({ product, quantity: qty, unitPrice, lineDiscount });
    }

    let attachment: DocumentAttachment | null = null;
    if (attachSourceFile) {
      if (selectedFile && selectedFile.sizeBytes <= MAX_INLINE_ATTACH_BYTES) {
        attachment = {
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: selectedFile.name,
          mimeType: selectedFile.mimeType,
          sizeBytes: selectedFile.sizeBytes,
          dataUrl: selectedFile.dataUrl,
          uploadedAt: new Date().toISOString(),
        };
      } else if (
        activeBaleDraft?.hasAttachment &&
        baleAttachmentMeta &&
        baleAttachmentMeta.sizeBytes <= MAX_INLINE_ATTACH_BYTES
      ) {
        try {
          setAttachingLoading(true);
          const resp = await fetch(
            `/api/bot/drafts/${encodeURIComponent(activeBaleDraft.id)}/attachment`,
            { credentials: 'include' }
          );
          if (resp.ok) {
            const blob = await resp.blob();
            if (blob.size <= MAX_INLINE_ATTACH_BYTES) {
              const dataUrl = await blobToDataUrl(blob);
              attachment = {
                id: `att-bale-${Date.now()}`,
                name: baleAttachmentMeta.fileName,
                mimeType: baleAttachmentMeta.mimeType,
                sizeBytes: blob.size,
                dataUrl,
                uploadedAt: new Date().toISOString(),
              };
            }
          }
        } catch {
          // Non-fatal: still insert invoice lines
        } finally {
          setAttachingLoading(false);
        }
      }
    }

    const noteParts: string[] = [];
    if (supplierInvoiceNumber.trim()) {
      noteParts.push(`شماره فاکتور تأمین‌کننده: ${supplierInvoiceNumber.trim()}`);
    }
    if (rawInvoiceDate.trim()) {
      noteParts.push(`تاریخ درج‌شده روی سند: ${rawInvoiceDate.trim()}`);
    }
    if (activeBaleDraft) {
      noteParts.push(`دریافت‌شده از ربات بله (${activeBaleDraft.draftCode})`);
    }
    if (notes.trim()) {
      noteParts.push(notes.trim());
    }

    onApply({
      contactId: contactId || null,
      items: itemsToApply,
      discountAmount: Math.round(Math.max(0, parseNum(discountAmount, 0))),
      taxPercent:
        applyComputedTaxPercent && totals.computedTaxPercent > 0
          ? totals.computedTaxPercent
          : null,
      notes: noteParts.join(' · '),
      supplierInvoiceNumber: supplierInvoiceNumber.trim() || null,
      attachment,
      sourceLabel: activeBaleDraft ? `ربات بله (${activeBaleDraft.draftCode})` : selectedFile?.name || 'فایل تأمین‌کننده',
      baleDraftCode: activeBaleDraft?.draftCode,
    });
    onClose();
  };

  if (!open) return null;

  const previewUrl = selectedFile
    ? selectedFile.dataUrl
    : activeBaleDraft?.hasAttachment
      ? `/api/bot/drafts/${encodeURIComponent(activeBaleDraft.id)}/attachment`
      : null;
  const previewIsPdf = selectedFile
    ? selectedFile.isPdf
    : Boolean(
        baleAttachmentMeta && isPdfMimeOrName(baleAttachmentMeta.mimeType, baleAttachmentMeta.fileName)
      );
  const sourceFileSize = selectedFile?.sizeBytes ?? baleAttachmentMeta?.sizeBytes ?? 0;
  const canInlineAttach = Boolean(previewUrl && sourceFileSize > 0 && sourceFileSize <= MAX_INLINE_ATTACH_BYTES);

  return (
    <>
      <div
        className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-3 sm:p-5"
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-label="ثبت فاکتور خرید از عکس، PDF یا ربات بله"
      >
        <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                  {step === 'source'
                    ? 'دریافت فاکتور خرید از عکس، PDF یا ربات بله'
                    : 'بررسی، تطبیق اقلام و تأیید نهایی پیش از درج در فاکتور خرید'}
                </h2>
                <p className="text-[11px] text-slate-500 truncate">
                  {step === 'source'
                    ? 'استخراج هوشمند اقلام، مبالغ، مالیات و تأمین‌کننده با امکان ویرایش کامل پیش از ثبت'
                    : 'مقادیر استخراج‌شده را بررسی و در صورت نیاز اصلاح کنید؛ پس از تأیید، وارد فرم فاکتور خرید می‌شوید.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
              aria-label="بستن"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {errorMsg && (
              <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{errorMsg}</span>
              </div>
            )}

            {step === 'source' ? (
              <>
                {/* Source tabs */}
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl max-w-md">
                  <button
                    type="button"
                    onClick={() => {
                      setSourceTab('upload');
                      setErrorMsg('');
                    }}
                    className={`inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-lg transition-colors ${
                      sourceTab === 'upload'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <ImagePlus className="w-4 h-4" />
                    <span>آپلود عکس یا PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSourceTab('bale');
                      setErrorMsg('');
                    }}
                    className={`inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-lg transition-colors ${
                      sourceTab === 'bale'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Bot className="w-4 h-4" />
                    <span>دریافت از ربات بله</span>
                  </button>
                </div>

                {sourceTab === 'upload' ? (
                  <div className="space-y-4">
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        const dropped = e.dataTransfer.files?.[0];
                        if (dropped) void processSelectedFile(dropped);
                      }}
                      className={`border-2 border-dashed rounded-2xl p-6 text-center transition-colors ${
                        dragActive
                          ? 'border-teal-600 bg-teal-50/70'
                          : 'border-slate-300 bg-slate-50/60 hover:border-teal-500'
                      }`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void processSelectedFile(f);
                          e.target.value = '';
                        }}
                      />
                      <input
                        ref={cameraInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void processSelectedFile(f);
                          e.target.value = '';
                        }}
                      />
                      <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 flex items-center justify-center mx-auto mb-3 text-teal-700">
                        <Upload className="w-6 h-6" />
                      </div>
                      <p className="text-sm font-semibold text-slate-800">
                        عکس یا فایل PDF فاکتور تأمین‌کننده را اینجا رها کنید
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        فرمت‌های مجاز: JPG، PNG، WEBP و PDF — حداکثر حجم ۱۰ مگابایت
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                        >
                          <Upload className="w-4 h-4" />
                          <span>انتخاب فایل (عکس / PDF)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => cameraInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                        >
                          <Camera className="w-4 h-4" />
                          <span>گرفتن عکس با دوربین</span>
                        </button>
                      </div>
                    </div>

                    {selectedFile && (
                      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                        <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 border-b border-slate-200">
                          <div className="flex items-center gap-2 min-w-0">
                            {selectedFile.isPdf ? (
                              <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                            ) : (
                              <ImagePlus className="w-4 h-4 text-teal-700 shrink-0" />
                            )}
                            <span className="text-xs font-semibold text-slate-800 truncate">
                              {selectedFile.name}
                            </span>
                            <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                              ({formatBytesFa(selectedFile.sizeBytes)})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedFile(null)}
                            className="text-xs text-rose-600 hover:text-rose-800 font-medium shrink-0"
                          >
                            حذف فایل
                          </button>
                        </div>
                        <div className="p-3 bg-slate-100/60 flex items-center justify-center max-h-72 overflow-hidden">
                          {selectedFile.isPdf ? (
                            <iframe
                              title="پیش‌نمایش PDF فاکتور"
                              src={selectedFile.dataUrl}
                              className="w-full h-64 rounded-lg border border-slate-200 bg-white"
                            />
                          ) : (
                            <img
                              src={selectedFile.dataUrl}
                              alt="پیش‌نمایش فاکتور تأمین‌کننده"
                              className="max-h-64 w-auto rounded-lg border border-slate-200 object-contain bg-white"
                            />
                          )}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700">
                        توضیح یا راهنمای تکمیلی برای استخراج (اختیاری)
                      </label>
                      <input
                        type="text"
                        value={extraHint}
                        onChange={(e) => setExtraHint(e.target.value)}
                        placeholder="مثلاً: مبالغ به ریال چاپ شده‌اند، یا فقط اقلام صفحه اول استخراج شود..."
                        className="w-full px-3.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                      <p className="text-xs text-slate-600 leading-relaxed">
                        تصاویر و فایل‌های PDF ارسال‌شده به <span className="font-semibold text-slate-900">ربات بله</span> یا فاکتورهای خرید پیش‌نویس ربات در این بخش نمایش داده می‌شوند.
                      </p>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handlePollBale()}
                          disabled={balePolling}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors disabled:opacity-60"
                        >
                          {balePolling ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          <span>دریافت پیام‌های جدید بله</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void loadBaleDrafts()}
                          disabled={baleLoading}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                          title="بروزرسانی فهرست"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${baleLoading ? 'animate-spin' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {baleError && (
                      <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span className="leading-relaxed">{baleError}</span>
                      </div>
                    )}

                    {baleLoading && baleDrafts.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
                        <span>در حال دریافت پیام‌های ربات بله...</span>
                      </div>
                    ) : baleDrafts.length === 0 && !baleError ? (
                      <div className="py-12 px-4 text-center border border-dashed border-slate-300 rounded-xl bg-slate-50/40">
                        <Bot className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                        <p className="text-xs font-semibold text-slate-700">
                          هنوز فایل یا پیش‌نویس فاکتور خریدی از ربات بله دریافت نشده است
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500 max-w-md mx-auto leading-relaxed">
                          کافی است عکس یا فایل PDF فاکتور تأمین‌کننده را مستقیماً برای ربات بله متصل‌شده ارسال کنید و سپس دکمه «دریافت پیام‌های جدید بله» را بزنید.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
                        {baleDrafts.map((draft) => {
                          const isAttachment = draft.type === 'receipt_image';
                          const isPdf = isAttachment && isPdfMimeOrName(draft.payload?.attachmentMimeType || '', draft.payload?.attachmentFileName || '');
                          const isBusy = parsingBaleId === draft.id;
                          return (
                            <div
                              key={draft.id}
                              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <div
                                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                                    isAttachment
                                      ? isPdf
                                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                                        : 'bg-teal-50 border-teal-200 text-teal-700'
                                      : 'bg-indigo-50 border-indigo-200 text-indigo-700'
                                  }`}
                                >
                                  {isAttachment ? (
                                    isPdf ? <FileText className="w-4 h-4" /> : <ImagePlus className="w-4 h-4" />
                                  ) : (
                                    <Bot className="w-4 h-4" />
                                  )}
                                </div>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-bold text-slate-900">
                                      {draft.summary || draft.draftCode}
                                    </span>
                                    <span className="text-[11px] font-mono text-slate-500">
                                      {draft.draftCode}
                                    </span>
                                    <span className="text-[10px] font-medium px-2 py-0.5 rounded border border-slate-200 bg-slate-100 text-slate-700">
                                      {DRAFT_STATUS_LABELS[draft.status] || draft.status}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                                    <span>فرستنده: {draft.senderExternalName || draft.mizanFullName}</span>
                                    <span className="tabular-nums">
                                      {formatJalaliDate(draft.createdAt.slice(0, 10))} — {formatTimeFa(draft.createdAt)}
                                    </span>
                                    {isAttachment && draft.payload?.attachmentFileName && (
                                      <span className="truncate max-w-[200px]">
                                        فایل: {draft.payload.attachmentFileName}
                                      </span>
                                    )}
                                    {!isAttachment && draft.payload?.items && (
                                      <span>
                                        {toPersianDigits(draft.payload.items.length)} قلم کالا
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {isAttachment && (
                                  <a
                                    href={`/api/bot/drafts/${encodeURIComponent(draft.id)}/attachment`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                                  >
                                    مشاهده فایل
                                  </a>
                                )}
                                <button
                                  type="button"
                                  disabled={Boolean(parsingBaleId)}
                                  onClick={() =>
                                    isAttachment
                                      ? void handleParseBaleAttachmentDraft(draft)
                                      : handleLoadStructuredBaleDraft(draft)
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-60"
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {isBusy
                                      ? 'در حال استخراج...'
                                      : isAttachment
                                        ? 'استخراج و بررسی'
                                        : 'بارگذاری برای بررسی'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              /* Step 2: Review, Edit, Reconcile & Confirm */
              <div className="space-y-4">
                {/* Summary & Preview Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-teal-50/70 border border-teal-200">
                  <div className="text-xs text-teal-950 leading-relaxed">
                    <span className="font-bold">خلاصه استخراج: </span>
                    <span>{summaryText || 'اطلاعات فاکتور برای بررسی آماده است.'}</span>
                  </div>
                  {previewUrl && (
                    <button
                      type="button"
                      onClick={() => setShowPreview((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-white border border-teal-200 hover:bg-teal-100 rounded-lg shrink-0"
                    >
                      {showPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{showPreview ? 'مخفی‌سازی سند اصلی' : 'نمایش سند اصلی'}</span>
                    </button>
                  )}
                </div>

                {/* Collapsible Original Document Preview */}
                {previewUrl && showPreview && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-100/70 p-2 flex items-center justify-center max-h-64">
                    {previewIsPdf ? (
                      <iframe
                        title="سند PDF تأمین‌کننده"
                        src={previewUrl}
                        className="w-full h-56 rounded-lg border border-slate-200 bg-white"
                      />
                    ) : (
                      <img
                        src={previewUrl}
                        alt="تصویر فاکتور تأمین‌کننده"
                        className="max-h-56 w-auto rounded-lg border border-slate-200 object-contain bg-white"
                      />
                    )}
                  </div>
                )}

                {/* Supplier & Metadata */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/50">
                  <div className="lg:col-span-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-semibold text-slate-700">
                        تأمین‌کننده (فروشنده)
                      </label>
                      <button
                        type="button"
                        onClick={() => setQuickSellerOpen((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-900"
                      >
                        <UserPlus className="w-3 h-3" />
                        <span>فروشنده جدید</span>
                      </button>
                    </div>
                    <select
                      value={contactId}
                      onChange={(e) => setContactId(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                    >
                      <option value="">— انتخاب یا حفظ تأمین‌کننده فعلی —</option>
                      {contacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.phone ? `(${c.phone})` : ''}
                        </option>
                      ))}
                    </select>
                    {contactNameHint && (
                      <p className="text-[10px] text-slate-500">
                        نام خوانده‌شده از فاکتور: <span className="font-semibold text-slate-700">{contactNameHint}</span>
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-700">
                      شماره فاکتور تأمین‌کننده
                    </label>
                    <input
                      type="text"
                      value={supplierInvoiceNumber}
                      onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
                      placeholder="در صورت درج روی سند"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 tabular-nums"
                    />
                    {rawInvoiceDate && (
                      <p className="text-[10px] text-slate-500">
                        تاریخ روی سند: <span className="font-semibold text-slate-700">{rawInvoiceDate}</span>
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700">
                        تخفیف کل (تومان)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={discountAmount}
                        onChange={(e) => setDiscountAmount(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700">
                        مالیات (تومان)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={taxAmount}
                        onChange={(e) => setTaxAmount(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 tabular-nums"
                      />
                    </div>
                    {totals.computedTaxPercent > 0 && (
                      <label className="col-span-2 flex items-center gap-1.5 text-[10px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={applyComputedTaxPercent}
                          onChange={(e) => setApplyComputedTaxPercent(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>
                          اعمال درصد مالیات معادل ({toPersianDigits(totals.computedTaxPercent)}٪) در فاکتور خرید
                        </span>
                      </label>
                    )}
                  </div>

                  {quickSellerOpen && (
                    <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200">
                      <input
                        type="text"
                        value={quickSellerName}
                        onChange={(e) => setQuickSellerName(e.target.value)}
                        placeholder="نام فروشنده / شرکت تأمین‌کننده"
                        className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                      <input
                        type="text"
                        value={quickSellerPhone}
                        onChange={(e) => setQuickSellerPhone(e.target.value)}
                        placeholder="شماره تماس"
                        className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={handleQuickCreateSeller}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                      >
                        ثبت و انتخاب فروشنده
                      </button>
                    </div>
                  )}
                </div>

                {/* Editable Items Table */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-800">
                      اقلام استخراج‌شده ({toPersianDigits(reviewLines.length)} ردیف)
                      {totals.unmappedCount > 0 && (
                        <span className="mr-2 text-[11px] font-medium text-rose-700">
                          — {toPersianDigits(totals.unmappedCount)} قلم نیازمند انتخاب یا ایجاد کالا
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleAddManualRow}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>افزودن ردیف</span>
                    </button>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
                    <table className="w-full text-right border-collapse min-w-[780px]">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                          <th className="p-2.5 w-9 text-center">درج</th>
                          <th className="p-2.5">شرح در سند</th>
                          <th className="p-2.5 min-w-[230px]">کالای متناظر در سیستم</th>
                          <th className="p-2.5 w-20">تعداد</th>
                          <th className="p-2.5 w-28">فی واحد (تومان)</th>
                          <th className="p-2.5 w-24">تخفیف ردیف</th>
                          <th className="p-2.5 w-28">جمع ردیف</th>
                          <th className="p-2.5 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {reviewLines.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="p-6 text-center text-slate-500">
                              قلمی استخراج نشد. می‌توانید با دکمه «افزودن ردیف» اقلام را دستی اضافه کنید یا فایل واضح‌تری آپلود نمایید.
                            </td>
                          </tr>
                        ) : (
                          reviewLines.map((row) => {
                            const q = Math.max(0, parseNum(row.quantity, 0));
                            const p = Math.max(0, parseNum(row.unitPrice, 0));
                            const d = Math.max(0, parseNum(row.lineDiscount, 0));
                            const lineNet = Math.max(0, Math.round(q * p - d));
                            const conf = CONFIDENCE_META[row.confidence];
                            return (
                              <tr
                                key={row.uid}
                                className={row.included ? 'hover:bg-slate-50/70' : 'opacity-50 bg-slate-50/40'}
                              >
                                <td className="p-2 text-center">
                                  <input
                                    type="checkbox"
                                    checked={row.included}
                                    onChange={(e) => updateRow(row.uid, { included: e.target.checked })}
                                    className="rounded border-slate-300 text-teal-700"
                                  />
                                </td>
                                <td className="p-2 align-top">
                                  <div className="font-semibold text-slate-800">{row.rawName}</div>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                    <span className={`px-1.5 py-0.5 rounded border ${conf.className}`}>
                                      {conf.label}
                                    </span>
                                    {row.barcode && (
                                      <span className="text-slate-500 font-mono">
                                        بارکد: {row.barcode}
                                      </span>
                                    )}
                                    {row.sku && (
                                      <span className="text-slate-500 font-mono">کد: {row.sku}</span>
                                    )}
                                  </div>
                                </td>
                                <td className="p-2 align-top space-y-1">
                                  <div className="flex items-center gap-1">
                                    <select
                                      value={row.productId}
                                      onChange={(e) => {
                                        const nextId = e.target.value;
                                        const prod = products.find((x) => x.id === nextId);
                                        updateRow(row.uid, {
                                          productId: nextId,
                                          confidence: nextId ? 'high' : 'low',
                                          unitPrice:
                                            parseNum(row.unitPrice, 0) > 0
                                              ? row.unitPrice
                                              : prod
                                                ? String(prod.purchasePrice)
                                                : row.unitPrice,
                                        });
                                      }}
                                      className={`flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border rounded-lg focus:outline-none focus:border-teal-700 ${
                                        row.included && !row.productId
                                          ? 'border-rose-400 bg-rose-50/30'
                                          : 'border-slate-300'
                                      }`}
                                    >
                                      <option value="">— انتخاب کالا —</option>
                                      {products.map((prod) => (
                                        <option key={prod.id} value={prod.id}>
                                          {prod.name} ({prod.sku})
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCreatingProductForUid(row.uid);
                                        setCreatingInitialBarcode(row.barcode || '');
                                      }}
                                      title="ایجاد کالای جدید برای این ردیف"
                                      className="p-1.5 text-teal-700 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg shrink-0"
                                    >
                                      <PackagePlus className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                  {row.matchReason && (
                                    <p className="text-[10px] text-slate-500">{row.matchReason}</p>
                                  )}
                                </td>
                                <td className="p-2 align-top">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={row.quantity}
                                    onChange={(e) => updateRow(row.uid, { quantity: e.target.value })}
                                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-teal-700"
                                  />
                                  {row.unitHint && (
                                    <div className="text-[10px] text-slate-400 mt-0.5">{row.unitHint}</div>
                                  )}
                                </td>
                                <td className="p-2 align-top">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={row.unitPrice}
                                    onChange={(e) => updateRow(row.uid, { unitPrice: e.target.value })}
                                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-teal-700"
                                  />
                                </td>
                                <td className="p-2 align-top">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={row.lineDiscount}
                                    onChange={(e) => updateRow(row.uid, { lineDiscount: e.target.value })}
                                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-teal-700"
                                  />
                                </td>
                                <td className="p-2 align-top font-semibold text-slate-900 tabular-nums whitespace-nowrap pt-3">
                                  {formatToman(lineNet)}
                                </td>
                                <td className="p-2 align-top text-center pt-2.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReviewLines((prev) => prev.filter((x) => x.uid !== row.uid))
                                    }
                                    className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                    title="حذف ردیف"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Reconciliation Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                  <div>
                    <div className="text-[11px] text-slate-500">جمع محاسبه‌شده اقلام تأییدشده</div>
                    <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                      {formatToman(totals.computedTotal)}
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                      ناخالص: {formatToman(totals.gross)} · تخفیف: {formatToman(totals.lineDiscs + totals.invDisc)} · مالیات: {formatToman(totals.tax)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">جمع کل درج‌شده روی سند تأمین‌کننده</div>
                    <div className="mt-1 text-base font-bold text-slate-800 tabular-nums">
                      {extractedTotal !== null ? formatToman(extractedTotal) : 'تشخیص داده نشد'}
                    </div>
                  </div>
                  <div className="flex items-center">
                    {totals.diff === null ? (
                      <div className="text-[11px] text-slate-600 leading-relaxed">
                        جمع کل سند روی فایل مشخص نبود؛ لطفاً اقلام و مبالغ را قبل از تأیید بازبینی کنید.
                      </div>
                    ) : totals.diff === 0 ? (
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 w-full">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>مطابقت کامل با جمع کل فاکتور تأمین‌کننده</span>
                      </div>
                    ) : (
                      <div className="flex items-start gap-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 w-full">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>
                          اختلاف {formatToman(Math.abs(totals.diff))} ({totals.diff > 0 ? 'بیشتر از' : 'کمتر از'} سند)؛ لطفاً تخفیف، مالیات یا قیمت واحد را بررسی کنید.
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Notes & Attach Source File */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-700">
                      یادداشت فاکتور خرید
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="توضیحات تکمیلی جهت ثبت در فاکتور خرید..."
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                  </div>
                  {canInlineAttach ? (
                    <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={attachSourceFile}
                        onChange={(e) => setAttachSourceFile(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      <span>پیوست کردن فایل فاکتور تأمین‌کننده به سند خرید ({formatBytesFa(sourceFileSize)})</span>
                    </label>
                  ) : sourceFileSize > MAX_INLINE_ATTACH_BYTES ? (
                    <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                      حجم فایل ({formatBytesFa(sourceFileSize)}) از حد مجاز پیوست داخلی (۲.۵ مگابایت) بیشتر است؛ اقلام بدون کپی فایل درج می‌شوند.
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 shrink-0">
            {step === 'source' ? (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  انصراف
                </button>
                {sourceTab === 'upload' && (
                  <button
                    type="button"
                    disabled={!selectedFile || extracting}
                    onClick={() => void handleExtractUpload()}
                    className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-50"
                  >
                    {extracting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileText className="w-4 h-4" />
                    )}
                    <span>{extracting ? 'در حال استخراج اطلاعات...' : 'استخراج اطلاعات فاکتور'}</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setStep('source');
                    setErrorMsg('');
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  بازگشت به انتخاب فایل
                </button>
                <button
                  type="button"
                  disabled={attachingLoading || totals.includedCount === 0}
                  onClick={() => void handleConfirm()}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-50"
                >
                  {attachingLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    تأیید و درج {toPersianDigits(totals.includedCount)} قلم در فاکتور خرید
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Quick Create Product Modal for an unmapped row */}
      <ProductEditorModal
        open={Boolean(creatingProductForUid)}
        onClose={() => {
          setCreatingProductForUid(null);
          setCreatingInitialBarcode('');
        }}
        editingProduct={null}
        suggestedSku={`P-${1001 + products.length}`}
        initialBarcode={creatingInitialBarcode}
        onSave={(data) => {
          const created = onCreateProduct(data);
          if (creatingProductForUid) {
            updateRow(creatingProductForUid, {
              productId: created.id,
              confidence: 'high',
              matchReason: 'کالای جدید ایجاد شد',
            });
          }
          setCreatingProductForUid(null);
          setCreatingInitialBarcode('');
        }}
      />
    </>
  );
};
