import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Mic,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Contact, InvoiceType, Product } from '../types/store';
import { formatToman, toPersianDigits } from '../utils/format';
import { getAuthHeaders } from '../utils/sqlApiClient';

export type SmartMediaMode = 'voice' | 'photo';

export interface SmartMediaMatchedLine {
  product: Product;
  quantity: number;
  unitPrice?: number;
}

export interface SmartMediaApplyPayload {
  items: SmartMediaMatchedLine[];
  contactId?: string;
  discountAmount?: number;
  note?: string;
}

interface SmartMediaEntryModalProps {
  open: boolean;
  initialMode?: SmartMediaMode;
  invoiceType: InvoiceType;
  products: Product[];
  contacts: Contact[];
  allowNegativeStock?: boolean;
  onClose: () => void;
  onApply: (payload: SmartMediaApplyPayload) => void;
}

interface ApiParsedItem {
  productId: string | null;
  rawName: string;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;
  confidence: 'high' | 'medium' | 'low';
  matchReason: string | null;
}

interface ApiParsedResponse {
  ok: boolean;
  error?: string;
  data?: {
    transcriptOrSummary: string;
    contactId: string | null;
    contactNameHint: string | null;
    discountAmount: number | null;
    notes: string | null;
    items: ApiParsedItem[];
  };
}

interface EditableReviewRow {
  uid: string;
  included: boolean;
  productId: string;
  rawName: string;
  quantity: string;
  unitPrice: string;
  priceSource: 'catalog' | 'extracted';
  confidence: 'high' | 'medium' | 'low';
  matchReason: string | null;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${toPersianDigits(String(m).padStart(2, '0'))}:${toPersianDigits(String(s).padStart(2, '0'))}`;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf('base64,');
      resolve(idx >= 0 ? result.slice(idx + 7) : result);
    };
    reader.onerror = () => reject(new Error('خواندن فایل ناموفق بود.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageToJpegBase64(
  source: Blob | HTMLVideoElement,
  maxEdge = 1600,
  quality = 0.84
): Promise<{ base64: string; mimeType: string; previewDataUrl: string }> {
  let width = 0;
  let height = 0;
  let drawSource: CanvasImageSource;

  let bitmap: ImageBitmap | null = null;
  if (source instanceof HTMLVideoElement) {
    width = source.videoWidth;
    height = source.videoHeight;
    drawSource = source;
  } else {
    bitmap = await createImageBitmap(source);
    width = bitmap.width;
    height = bitmap.height;
    drawSource = bitmap;
  }

  try {
    const scale = Math.min(1, maxEdge / Math.max(width || 1, height || 1));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('پردازش تصویر در این مرورگر پشتیبانی نمی‌شود.');
    ctx.drawImage(drawSource, 0, 0, targetW, targetH);
    const previewDataUrl = canvas.toDataURL('image/jpeg', quality);
    const idx = previewDataUrl.indexOf('base64,');
    return {
      base64: idx >= 0 ? previewDataUrl.slice(idx + 7) : previewDataUrl,
      mimeType: 'image/jpeg',
      previewDataUrl,
    };
  } finally {
    bitmap?.close();
  }
}

export const SmartMediaEntryModal: React.FC<SmartMediaEntryModalProps> = ({
  open,
  initialMode = 'voice',
  invoiceType,
  products,
  contacts,
  allowNegativeStock = false,
  onClose,
  onApply,
}) => {
  const isSale = invoiceType === 'sale';

  const [mode, setMode] = useState<SmartMediaMode>(initialMode);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null);
  const [audioPayload, setAudioPayload] = useState<{ base64: string; mimeType: string } | null>(null);
  const [quickText, setQuickText] = useState('');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const autoAnalyzeOnStopRef = useRef(false);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  // Photo capture / upload state
  const [cameraActive, setCameraActive] = useState(false);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoPayload, setPhotoPayload] = useState<{ base64: string; mimeType: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const photoFileInputRef = useRef<HTMLInputElement | null>(null);

  // Review state after analysis
  const [summaryText, setSummaryText] = useState('');
  const [rows, setRows] = useState<EditableReviewRow[]>([]);
  const [detectedContactId, setDetectedContactId] = useState<string | null>(null);
  const [detectedContactHint, setDetectedContactHint] = useState<string | null>(null);
  const [applyContact, setApplyContact] = useState(false);
  const [detectedDiscount, setDetectedDiscount] = useState<number | null>(null);
  const [applyDiscount, setApplyDiscount] = useState(false);
  const [detectedNote, setDetectedNote] = useState<string | null>(null);
  const [applyNote, setApplyNote] = useState(false);
  const [hasAnalyzed, setHasAnalyzed] = useState(false);

  const activeProducts = useMemo(
    () => products.filter((p) => p.isActive !== false),
    [products]
  );

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const contactById = useMemo(() => {
    const map = new Map<string, Contact>();
    for (const c of contacts) map.set(c.id, c);
    return map;
  }, [contacts]);

  const stopRecordingTracks = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioStreamRef.current) {
      for (const track of audioStreamRef.current.getTracks()) track.stop();
      audioStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setRecording(false);
  }, []);

  const stopPhotoCamera = useCallback(() => {
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) track.stop();
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const clearReview = useCallback(() => {
    setHasAnalyzed(false);
    setSummaryText('');
    setRows([]);
    setDetectedContactId(null);
    setDetectedContactHint(null);
    setApplyContact(false);
    setDetectedDiscount(null);
    setApplyDiscount(false);
    setDetectedNote(null);
    setApplyNote(false);
  }, []);

  const resetAll = useCallback(() => {
    stopRecordingTracks();
    stopPhotoCamera();
    if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    setAudioPreviewUrl(null);
    setAudioPayload(null);
    setPhotoPreviewUrl(null);
    setPhotoPayload(null);
    setQuickText('');
    setRecordSeconds(0);
    setError('');
    setAnalyzing(false);
    clearReview();
  }, [audioPreviewUrl, clearReview, stopPhotoCamera, stopRecordingTracks]);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError('');
    } else {
      resetAll();
    }
    return () => {
      stopRecordingTracks();
      stopPhotoCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode]);

  const analyzeInput = useCallback(
    async (opts: {
      inputMode: 'voice' | 'photo' | 'text';
      mimeType?: string;
      dataBase64?: string;
      textInput?: string;
    }) => {
      setError('');
      setAnalyzing(true);
      clearReview();

      try {
        const resp = await fetch('/api/ai/parse-invoice-input', {
          method: 'POST',
          credentials: 'include',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            mode: opts.inputMode,
            invoiceType,
            mimeType: opts.mimeType,
            dataBase64: opts.dataBase64,
            textInput: opts.textInput,
            catalog: activeProducts.slice(0, 280).map((p) => ({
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
            contacts: contacts.slice(0, 120).map((c) => ({
              id: c.id,
              name: c.name,
              phone: c.phone,
              code: c.code,
            })),
          }),
        });

        const payload = (await resp.json().catch(() => ({}))) as ApiParsedResponse;
        if (!resp.ok || !payload.ok || !payload.data) {
          setError(payload.error || 'تحلیل صدا یا تصویر با خطا مواجه شد.');
          return;
        }

        const data = payload.data;
        setHasAnalyzed(true);
        setSummaryText(data.transcriptOrSummary || '');
        setDetectedContactId(data.contactId);
        setDetectedContactHint(data.contactNameHint);
        setApplyContact(Boolean(data.contactId));
        setDetectedDiscount(data.discountAmount);
        setApplyDiscount(Boolean(data.discountAmount && data.discountAmount > 0));
        setDetectedNote(data.notes);
        setApplyNote(Boolean(data.notes));

        const nextRows: EditableReviewRow[] = data.items.map((it, idx) => {
          const matchedProd = it.productId ? productById.get(it.productId) : undefined;
          const catalogPrice = matchedProd
            ? isSale
              ? matchedProd.salePrice
              : matchedProd.purchasePrice
            : 0;
          const hasExtractedPrice = typeof it.unitPrice === 'number' && it.unitPrice > 0;
          const defaultPrice = hasExtractedPrice ? it.unitPrice! : catalogPrice;
          return {
            uid: `sm-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
            included: Boolean(matchedProd),
            productId: matchedProd?.id ?? '',
            rawName: it.rawName,
            quantity: String(it.quantity || 1),
            unitPrice: defaultPrice > 0 ? String(defaultPrice) : '',
            priceSource: hasExtractedPrice ? 'extracted' : 'catalog',
            confidence: it.confidence,
            matchReason: it.matchReason,
          };
        });
        setRows(nextRows);
      } catch {
        setError('ارتباط با سرور برای تحلیل صدا/تصویر برقرار نشد. اتصال اینترنت یا سرور را بررسی کنید.');
      } finally {
        setAnalyzing(false);
      }
    },
    [activeProducts, clearReview, contacts, invoiceType, isSale, productById]
  );

  // ─── Voice Handlers ───
  const startVoiceRecording = async () => {
    setError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('مرورگر فعلی از ضبط صدا پشتیبانی نمی‌کند. می‌توانید فایل صوتی انتخاب کنید یا متن سفارش را بنویسید.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      audioChunksRef.current = [];
      const chosenMime = pickSupportedAudioMime();
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const mimeType = (recorder.mimeType || chosenMime || 'audio/webm').split(';')[0];
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        stopRecordingTracks();
        if (blob.size < 200) {
          setError('صدای ضبط‌شده خیلی کوتاه است. دوباره تلاش کنید.');
          return;
        }
        if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
        const url = URL.createObjectURL(blob);
        setAudioPreviewUrl(url);
        void blobToBase64(blob)
          .then((base64) => {
            setAudioPayload({ base64, mimeType });
            if (autoAnalyzeOnStopRef.current) {
              autoAnalyzeOnStopRef.current = false;
              void analyzeInput({
                inputMode: 'voice',
                mimeType,
                dataBase64: base64,
                textInput: quickText.trim() || undefined,
              });
            }
          })
          .catch(() => {
            setError('آماده‌سازی فایل صوتی ناموفق بود.');
          });
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordSeconds(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError('دسترسی به میکروفون رد شده است. مجوز Microphone را در مرورگر فعال کنید.');
      } else {
        setError('راه‌اندازی میکروفون ناموفق بود. می‌توانید فایل صوتی انتخاب کنید یا متن سفارش را بنویسید.');
      }
    }
  };

  const stopVoiceRecording = (autoAnalyze: boolean) => {
    autoAnalyzeOnStopRef.current = autoAnalyze;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      stopRecordingTracks();
    }
  };

  const handleAudioFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    if (file.size > 10 * 1024 * 1024) {
      setError('حجم فایل صوتی نباید بیشتر از ۱۰ مگابایت باشد.');
      return;
    }
    try {
      const mimeType = (file.type || 'audio/mpeg').split(';')[0];
      const base64 = await blobToBase64(file);
      if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
      setAudioPreviewUrl(URL.createObjectURL(file));
      setAudioPayload({ base64, mimeType });
      void analyzeInput({
        inputMode: 'voice',
        mimeType,
        dataBase64: base64,
        textInput: quickText.trim() || undefined,
      });
    } catch {
      setError('خواندن فایل صوتی ناموفق بود.');
    }
  };

  // ─── Photo Handlers ───
  const startPhotoCamera = async () => {
    setError('');
    stopPhotoCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('دوربین مستقیم در دسترس نیست. می‌توانید از دکمه «انتخاب عکس» استفاده کنید.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1600 },
          height: { ideal: 1200 },
        },
      });
      cameraStreamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 40);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError('دسترسی به دوربین رد شده است. مجوز Camera را فعال کنید یا فایل عکس انتخاب نمایید.');
      } else {
        setError('راه‌اندازی دوربین ممکن نشد. از گزینه «انتخاب عکس» استفاده کنید.');
      }
    }
  };

  const handleCapturePhoto = async () => {
    const v = videoRef.current;
    if (!v || v.videoWidth <= 0) return;
    setError('');
    try {
      const { base64, mimeType, previewDataUrl } = await compressImageToJpegBase64(v, 1600, 0.85);
      stopPhotoCamera();
      setPhotoPreviewUrl(previewDataUrl);
      setPhotoPayload({ base64, mimeType });
      void analyzeInput({
        inputMode: 'photo',
        mimeType,
        dataBase64: base64,
        textInput: quickText.trim() || undefined,
      });
    } catch {
      setError('ثبت عکس از دوربین ناموفق بود.');
    }
  };

  const processSelectedImageFile = async (file: File) => {
    setError('');
    if (!file.type.startsWith('image/')) {
      setError('لطفاً یک فایل تصویری معتبر (JPG، PNG یا WEBP) انتخاب کنید.');
      return;
    }
    try {
      const { base64, mimeType, previewDataUrl } = await compressImageToJpegBase64(file, 1600, 0.84);
      stopPhotoCamera();
      setPhotoPreviewUrl(previewDataUrl);
      setPhotoPayload({ base64, mimeType });
      void analyzeInput({
        inputMode: 'photo',
        mimeType,
        dataBase64: base64,
        textInput: quickText.trim() || undefined,
      });
    } catch {
      setError('پردازش فایل تصویر ناموفق بود. تصویر دیگری انتخاب کنید.');
    }
  };

  const handlePhotoFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void processSelectedImageFile(file);
  };

  const handlePhotoDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) void processSelectedImageFile(file);
  };

  // ─── Review / Apply Handlers ───
  const updateRow = (uid: string, patch: Partial<EditableReviewRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.uid !== uid) return r;
        const next = { ...r, ...patch };
        if (patch.productId !== undefined && patch.productId) {
          const prod = productById.get(patch.productId);
          if (prod && r.priceSource !== 'extracted') {
            next.unitPrice = String(isSale ? prod.salePrice : prod.purchasePrice);
          }
          if (prod && !r.included) next.included = true;
        }
        return next;
      })
    );
  };

  const removeRow = (uid: string) => {
    setRows((prev) => prev.filter((r) => r.uid !== uid));
  };

  const validSelectedCount = useMemo(() => {
    return rows.filter((r) => {
      if (!r.included || !r.productId) return false;
      const qty = Number(r.quantity);
      return Number.isFinite(qty) && qty > 0 && Boolean(productById.get(r.productId));
    }).length;
  }, [productById, rows]);

  const handleApply = () => {
    const matchedItems: SmartMediaMatchedLine[] = [];
    for (const r of rows) {
      if (!r.included || !r.productId) continue;
      const prod = productById.get(r.productId);
      if (!prod) continue;
      const qty = Number(r.quantity);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const priceNum = Number(r.unitPrice);
      const customPrice =
        r.priceSource === 'extracted' && Number.isFinite(priceNum) && priceNum > 0
          ? Math.round(priceNum)
          : Number.isFinite(priceNum) && priceNum > 0 && priceNum !== (isSale ? prod.salePrice : prod.purchasePrice)
            ? Math.round(priceNum)
            : undefined;
      matchedItems.push({
        product: prod,
        quantity: Number(qty.toFixed(3)),
        unitPrice: customPrice,
      });
    }

    if (matchedItems.length === 0) {
      setError('حداقل یک قلم تطبیق‌یافته و تیک‌خورده برای افزودن به فاکتور انتخاب کنید.');
      return;
    }

    onApply({
      items: matchedItems,
      contactId: applyContact && detectedContactId ? detectedContactId : undefined,
      discountAmount:
        applyDiscount && detectedDiscount && detectedDiscount > 0 ? detectedDiscount : undefined,
      note: applyNote && detectedNote ? detectedNote : undefined,
    });
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-950/75 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ورود هوشمند اطلاعات با ویس و عکس"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[93vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-600/25 border border-teal-400/40 flex items-center justify-center shrink-0">
              {mode === 'voice' ? (
                <Mic className="w-4 h-4 text-teal-300" />
              ) : (
                <Camera className="w-4 h-4 text-teal-300" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold truncate">
                ورود هوشمند اقلام فاکتور {isSale ? 'فروش' : 'خرید'} (ویس و عکس)
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                ضبط صدای سفارش، عکس از فاکتور کاغذی، لیست دست‌نویس، برچسب قیمت یا بارکد
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              resetAll();
              onClose();
            }}
            aria-label="بستن"
            className="p-2 rounded-lg bg-slate-800 hover:bg-rose-700 text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switch Tabs */}
        <div className="px-4 pt-3 pb-2 border-b border-slate-200 bg-slate-50 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              stopPhotoCamera();
              setMode('voice');
              setError('');
            }}
            className={`flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-extrabold border transition-colors ${
              mode === 'voice'
                ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Mic className="w-4 h-4" />
            <span>ورود با ویس (صدا)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (recording) stopVoiceRecording(false);
              setMode('photo');
              setError('');
            }}
            className={`flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-extrabold border transition-colors ${
              mode === 'photo'
                ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Camera className="w-4 h-4" />
            <span>ورود با عکس (لیست / رسید / کالا)</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          {error && (
            <div className="flex items-start gap-2 p-3 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-5 flex-1">{error}</span>
              <button type="button" onClick={() => setError('')} className="text-rose-500 hover:text-rose-800">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* ─── VOICE PANEL ─── */}
          {mode === 'voice' && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => {
                      if (recording) stopVoiceRecording(true);
                      else void startVoiceRecording();
                    }}
                    className={`relative w-16 h-16 rounded-2xl flex items-center justify-center text-white shadow-md transition-all active:scale-95 shrink-0 ${
                      recording
                        ? 'bg-rose-600 hover:bg-rose-700 ring-4 ring-rose-300 animate-pulse'
                        : 'bg-teal-700 hover:bg-teal-800'
                    }`}
                    aria-label={recording ? 'پایان ضبط و استخراج اقلام' : 'شروع ضبط صدا'}
                  >
                    {recording ? <Square className="w-6 h-6 fill-current" /> : <Mic className="w-7 h-7" />}
                  </button>
                  <div>
                    <div className="text-sm font-extrabold text-slate-900">
                      {recording ? 'در حال ضبط صدا...' : 'برای خواندن اقلام کلیک کنید'}
                    </div>
                    <div className="text-[11px] text-slate-500 leading-5 mt-0.5">
                      {recording ? (
                        <span className="font-bold text-rose-700 tabular-nums">
                          مدت ضبط: {formatTimer(recordSeconds)} — با زدن دکمه قرمز اقلام خودکار استخراج می‌شوند.
                        </span>
                      ) : (
                        'مثال: «دو تا نوشابه خانواده، یک و نیم کیلو برنج، سه بسته ماکارونی برای آقای رضایی»'
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <input
                    ref={audioFileInputRef}
                    type="file"
                    accept="audio/*"
                    onChange={(e) => void handleAudioFilePick(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={analyzing || recording}
                    onClick={() => audioFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>آپلود ویس</span>
                  </button>
                </div>
              </div>

              {audioPreviewUrl && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                  <audio controls src={audioPreviewUrl} className="h-9 flex-1 min-w-[200px]" />
                  {audioPayload && (
                    <button
                      type="button"
                      disabled={analyzing}
                      onClick={() =>
                        void analyzeInput({
                          inputMode: 'voice',
                          mimeType: audioPayload.mimeType,
                          dataBase64: audioPayload.base64,
                          textInput: quickText.trim() || undefined,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>تحلیل مجدد</span>
                    </button>
                  )}
                </div>
              )}

              {/* Quick natural text input */}
              <div className="pt-2 border-t border-slate-200">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  یا متن سفارش / یادداشت تکمیلی (اختیاری):
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={quickText}
                    onChange={(e) => setQuickText(e.target.value)}
                    placeholder="مثلاً: ۳ تا شیر کم‌چرب، ۲ کیلو سیب‌زمینی، تخفیف ۱۰ هزار تومان"
                    className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                  <button
                    type="button"
                    disabled={analyzing || (!quickText.trim() && !audioPayload)}
                    onClick={() => {
                      if (audioPayload && !quickText.trim()) {
                        void analyzeInput({
                          inputMode: 'voice',
                          mimeType: audioPayload.mimeType,
                          dataBase64: audioPayload.base64,
                        });
                      } else if (quickText.trim()) {
                        void analyzeInput({
                          inputMode: 'text',
                          textInput: quickText.trim(),
                        });
                      }
                    }}
                    className="px-3.5 py-2 text-xs font-extrabold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-45 rounded-lg whitespace-nowrap"
                  >
                    استخراج از متن
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ─── PHOTO PANEL ─── */}
          {mode === 'photo' && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600">
                  از <strong>لیست خرید دست‌نویس</strong>، <strong>فاکتور/رسید کاغذی</strong>،{' '}
                  <strong>برچسب قیمت</strong> یا <strong>خود کالا/بارکد</strong> عکس بگیرید.
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={photoFileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoFilePick}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => {
                      if (cameraActive) stopPhotoCamera();
                      else void startPhotoCamera();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-extrabold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{cameraActive ? 'بستن دوربین' : 'عکس‌برداری با دوربین'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => photoFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg disabled:opacity-50"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-teal-700" />
                    <span>انتخاب عکس</span>
                  </button>
                </div>
              </div>

              {cameraActive && (
                <div className="relative bg-black rounded-xl overflow-hidden border border-slate-700">
                  <video ref={videoRef} muted autoPlay playsInline className="w-full max-h-[300px] object-contain" />
                  <div className="p-2.5 bg-slate-950/85 flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleCapturePhoto()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-extrabold shadow-md"
                    >
                      <Camera className="w-4 h-4" />
                      <span>گرفتن عکس و استخراج اقلام</span>
                    </button>
                  </div>
                </div>
              )}

              {!cameraActive && !photoPreviewUrl && (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handlePhotoDrop}
                  onClick={() => photoFileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 hover:border-teal-600 bg-white rounded-xl py-8 px-4 text-center cursor-pointer transition-colors"
                >
                  <ImagePlus className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                  <div className="text-xs font-bold text-slate-700">
                    تصویر را اینجا بکشید و رها کنید یا برای انتخاب کلیک کنید
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    پشتیبانی از JPG، PNG و WEBP (فشرده‌سازی خودکار برای ارسال سریع)
                  </div>
                </div>
              )}

              {!cameraActive && photoPreviewUrl && (
                <div className="flex flex-col sm:flex-row items-center gap-3 bg-white border border-slate-200 rounded-xl p-2.5">
                  <img
                    src={photoPreviewUrl}
                    alt="پیش‌نمایش تصویر انتخاب‌شده"
                    className="w-full sm:w-44 h-36 object-contain rounded-lg bg-slate-100 border border-slate-200"
                  />
                  <div className="flex-1 space-y-2 text-center sm:text-right">
                    <div className="text-xs font-bold text-slate-800">تصویر آماده تحلیل است</div>
                    <input
                      type="text"
                      value={quickText}
                      onChange={(e) => setQuickText(e.target.value)}
                      placeholder="توضیح تکمیلی اختیاری (مثلاً: فقط ستون سمت راست)..."
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                      {photoPayload && (
                        <button
                          type="button"
                          disabled={analyzing}
                          onClick={() =>
                            void analyzeInput({
                              inputMode: 'photo',
                              mimeType: photoPayload.mimeType,
                              dataBase64: photoPayload.base64,
                              textInput: quickText.trim() || undefined,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>تحلیل تصویر</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setPhotoPreviewUrl(null);
                          setPhotoPayload(null);
                          clearReview();
                        }}
                        className="px-3 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg"
                      >
                        حذف عکس
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ─── Analyzing Loading Indicator ─── */}
          {analyzing && (
            <div className="py-8 bg-teal-50/70 border border-teal-200 rounded-xl flex flex-col items-center justify-center gap-2 text-teal-900">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
              <div className="text-xs font-extrabold">
                در حال استخراج اقلام و تطبیق با کالاهای فروشگاه...
              </div>
            </div>
          )}

          {/* ─── Extracted Results & Editable Review ─── */}
          {!analyzing && hasAnalyzed && (
            <div className="space-y-3 border border-slate-200 rounded-xl p-3.5 bg-white">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>نتیجه استخراج ({toPersianDigits(rows.length)} قلم)</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setRows((prev) => [
                      ...prev,
                      {
                        uid: `sm-manual-${Date.now()}`,
                        included: true,
                        productId: '',
                        rawName: 'ردیف دستی',
                        quantity: '1',
                        unitPrice: '',
                        priceSource: 'catalog',
                        confidence: 'low',
                        matchReason: null,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>افزودن ردیف</span>
                </button>
              </div>

              {summaryText && (
                <div className="p-2.5 text-xs leading-6 bg-slate-50 border border-slate-200 rounded-lg text-slate-700">
                  <span className="font-bold text-slate-900">
                    {mode === 'voice' ? 'متن شنیده‌شده: ' : 'خلاصه خوانده‌شده: '}
                  </span>
                  {summaryText}
                </div>
              )}

              {/* Detected metadata chips (contact / discount / note) */}
              {(detectedContactId || detectedContactHint || detectedDiscount || detectedNote) && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {detectedContactId && contactById.get(detectedContactId) && (
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={applyContact}
                        onChange={(e) => setApplyContact(e.target.checked)}
                        className="accent-teal-700"
                      />
                      <span>
                        طرف‌حساب: <strong>{contactById.get(detectedContactId)?.name}</strong>
                      </span>
                    </label>
                  )}
                  {!detectedContactId && detectedContactHint && (
                    <span className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                      نام طرف‌حساب تشخیص‌داده‌شده: {detectedContactHint} (در لیست یافت نشد)
                    </span>
                  )}
                  {detectedDiscount && detectedDiscount > 0 && (
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 cursor-pointer font-semibold tabular-nums">
                      <input
                        type="checkbox"
                        checked={applyDiscount}
                        onChange={(e) => setApplyDiscount(e.target.checked)}
                        className="accent-amber-600"
                      />
                      <span>تخفیف کل: {formatToman(detectedDiscount)}</span>
                    </label>
                  )}
                  {detectedNote && (
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={applyNote}
                        onChange={(e) => setApplyNote(e.target.checked)}
                        className="accent-slate-700"
                      />
                      <span>توضیح: {detectedNote}</span>
                    </label>
                  )}
                </div>
              )}

              {rows.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-lg">
                  قلمی شناسایی نشد. واضح‌تر ضبط کنید یا عکس روشن‌تری بارگذاری نمایید.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {rows.map((row) => {
                    const matchedProd = row.productId ? productById.get(row.productId) : undefined;
                    const outOfStock =
                      isSale && !allowNegativeStock && matchedProd && matchedProd.stock <= 0;

                    return (
                      <div
                        key={row.uid}
                        className={`p-2.5 flex flex-col gap-2 transition-colors ${
                          row.included && matchedProd ? 'bg-white' : 'bg-slate-50/80'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer min-w-0">
                            <input
                              type="checkbox"
                              checked={row.included}
                              onChange={(e) => updateRow(row.uid, { included: e.target.checked })}
                              className="w-4 h-4 accent-teal-700 shrink-0"
                            />
                            <span className="truncate">{row.rawName}</span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                row.confidence === 'high' && matchedProd
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : row.confidence === 'medium' && matchedProd
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {matchedProd
                                ? row.confidence === 'high'
                                  ? 'تطابق دقیق'
                                  : 'تطابق نزدیک'
                                : 'نیاز به انتخاب کالا'}
                            </span>
                            {outOfStock && (
                              <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                                ناموجود
                              </span>
                            )}
                          </label>
                          <button
                            type="button"
                            onClick={() => removeRow(row.uid)}
                            className="p-1 text-slate-400 hover:text-rose-600"
                            aria-label="حذف قلم"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <div className="sm:col-span-6">
                            <select
                              value={row.productId}
                              onChange={(e) => updateRow(row.uid, { productId: e.target.value })}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                            >
                              <option value="">-- انتخاب کالا از انبار --</option>
                              {activeProducts.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.sku})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-3">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.quantity}
                              onChange={(e) => updateRow(row.uid, { quantity: e.target.value })}
                              placeholder="تعداد"
                              aria-label="تعداد"
                              className="w-full px-2.5 py-1.5 text-xs font-bold text-center bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-teal-700"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <input
                              type="number"
                              min={0}
                              value={row.unitPrice}
                              onChange={(e) =>
                                updateRow(row.uid, {
                                  unitPrice: e.target.value,
                                  priceSource: 'extracted',
                                })
                              }
                              placeholder="فی (تومان)"
                              aria-label="قیمت واحد"
                              className="w-full px-2.5 py-1.5 text-xs font-bold text-center bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-teal-700"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              resetAll();
              onClose();
            }}
            className="px-4 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl"
          >
            انصراف
          </button>
          <button
            type="button"
            disabled={analyzing || validSelectedCount === 0}
            onClick={handleApply}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-extrabold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-45 rounded-xl transition-colors"
          >
            <Check className="w-4 h-4" />
            <span>
              افزودن {validSelectedCount > 0 ? `${toPersianDigits(validSelectedCount)} قلم ` : ''}به فاکتور
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
