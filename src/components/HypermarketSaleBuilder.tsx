import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  Barcode,
  Calculator,
  Camera,
  Check,
  CreditCard,
  Delete,
  ImagePlus,
  Maximize2,
  Mic,
  Minimize2,
  Minus,
  PackagePlus,
  PauseCircle,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Star,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  Contact,
  Invoice,
  InvoiceSettlementLine,
  PaymentMethod,
  Product,
} from '../types/store';
import { formatToman, todayISODate, toPersianDigits } from '../utils/format';
import { normalizeDigits } from '../utils/restaurant';
import { Modal } from './Modal';
import { LiveClockBadge } from './LiveClockBadge';
import { InvoiceSettlementModal, type PendingInvoiceDraft } from './InvoiceSettlementModal';
import { CameraBarcodeScanner, type CameraScanHitResult } from './CameraBarcodeScanner';
import {
  SmartMediaEntryModal,
  type SmartMediaApplyPayload,
  type SmartMediaMode,
} from './SmartMediaEntryModal';
import { ProductEditorModal } from './ProductEditorModal';
import { UnknownBarcodeModal } from './UnknownBarcodeModal';

const QUICK_PIN_STORAGE_KEY = 'mizan_hyper_quick_products_v1';
const PARKED_CARTS_STORAGE_KEY = 'mizan_hyper_parked_carts_v1';

interface HyperCartItem {
  uid: string;
  productId: string;
  name: string;
  sku: string;
  barcode?: string;
  unit: string;
  price: number;
  stock: number;
  quantity: number;
  lineDiscount: number;
  imageUrl?: string;
}

interface ParkedHyperCart {
  id: string;
  label: string;
  contactId: string;
  items: HyperCartItem[];
  discountMode: 'amount' | 'percent';
  discountValue: string;
  createdAt: string;
}

interface HypermarketSaleBuilderProps {
  onSuccess: (invoice: Invoice) => void;
  onCancel: () => void;
}

function loadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function playTone(kind: 'ok' | 'error' | 'cash') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    if (kind === 'ok') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1120, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.065);
    } else if (kind === 'error') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(240, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(784, ctx.currentTime);
      osc.frequency.setValueAtTime(1046, ctx.currentTime + 0.06);
      gain.gain.setValueAtTime(0.07, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
    }
  } catch {
    // Ignore audio context restriction errors
  }
}

/**
 * Parses scanner input such as "5*6260123400011" or "2.5*101".
 */
function parseScanInput(raw: string): { multiplier: number; code: string } {
  const normalized = normalizeDigits(raw);
  const starMatch = normalized.match(/^(\d+(?:\.\d+)?)\s*\*\s*(.+)$/);
  if (starMatch) {
    const qty = Math.max(0.01, parseFloat(starMatch[1]) || 1);
    return { multiplier: qty, code: starMatch[2].trim() };
  }
  return { multiplier: 1, code: normalized };
}

export const HypermarketSaleBuilder: React.FC<HypermarketSaleBuilderProps> = ({
  onSuccess,
  onCancel,
}) => {
  const {
    state,
    createInvoice,
    addContact,
    addProduct: createStoreProduct,
    updateProduct,
    notify,
  } = useStore();
  const s = state.settings;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const customerBoxRef = useRef<HTMLDivElement | null>(null);

  const eligibleBuyers = useMemo(() => {
    const buyers = state.contacts.filter((c) => c.role === 'buyer' || c.role === 'both');
    return buyers.length > 0 ? buyers : state.contacts;
  }, [state.contacts]);

  // Pinned quick-access items & parked carts persisted locally
  const [pinnedIds, setPinnedIds] = useState<string[]>(() =>
    loadStorage<string[]>(QUICK_PIN_STORAGE_KEY, [])
  );
  const [parkedCarts, setParkedCarts] = useState<ParkedHyperCart[]>(() =>
    loadStorage<ParkedHyperCart[]>(PARKED_CARTS_STORAGE_KEY, [])
  );
  const [managePins, setManagePins] = useState(false);

  useEffect(() => {
    saveStorage(QUICK_PIN_STORAGE_KEY, pinnedIds);
  }, [pinnedIds]);
  useEffect(() => {
    saveStorage(PARKED_CARTS_STORAGE_KEY, parkedCarts);
  }, [parkedCarts]);

  // Main cart & catalog state
  const [scanText, setScanText] = useState('');
  const [productEditorOpen, setProductEditorOpen] = useState(false);
  const [createInitialBarcode, setCreateInitialBarcode] = useState('');
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>('quick');
  const [cart, setCart] = useState<HyperCartItem[]>([]);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [discountValue, setDiscountValue] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState('');

  // Customer picker state
  const [contactId, setContactId] = useState<string>(eligibleBuyers[0]?.id ?? '');
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcPhone, setQcPhone] = useState('');
  const [qcError, setQcError] = useState('');

  // Payment & Touch Numpad state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pos');
  const [isCredit, setIsCredit] = useState(false);
  const [cashTendered, setCashTendered] = useState<string>('');
  const [numpadOpen, setNumpadOpen] = useState(false);
  const [numpadTarget, setNumpadTarget] = useState<'cash' | 'qty' | 'discount'>('cash');
  const [numpadBuffer, setNumpadBuffer] = useState('');
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [cameraScannerOpen, setCameraScannerOpen] = useState(false);
  const [smartMediaOpen, setSmartMediaOpen] = useState(false);
  const [smartMediaMode, setSmartMediaMode] = useState<SmartMediaMode>('voice');
  const [isExpanded, setIsExpanded] = useState(false);
  const [lastInvoice, setLastInvoice] = useState<Invoice | null>(null);

  const hyperDraftPayload = useMemo(
    () => ({
      cart,
      contactId,
      customerSearch,
      discountMode,
      discountValue,
      paymentMethod,
      isCredit,
      cashTendered,
    }),
    [cart, contactId, customerSearch, discountMode, discountValue, paymentMethod, isCredit, cashTendered]
  );

  useFormCrashDraft<typeof hyperDraftPayload>({
    formId: 'hypermarket_pos_cart',
    view: 'sales',
    label: 'سبد فروش سریع هایپرمارکت',
    summary: cart.length > 0 ? `${toPersianDigits(cart.length)} قلم کالا` : undefined,
    isDirty: cart.length > 0 || (Number(discountValue) > 0 && discountValue.trim() !== ''),
    data: hyperDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (Array.isArray(d.cart)) setCart(d.cart);
      if (typeof d.contactId === 'string') setContactId(d.contactId);
      if (typeof d.customerSearch === 'string') setCustomerSearch(d.customerSearch);
      if (d.discountMode) setDiscountMode(d.discountMode);
      if (typeof d.discountValue === 'string') setDiscountValue(d.discountValue);
      if (d.paymentMethod) setPaymentMethod(d.paymentMethod);
      if (typeof d.isCredit === 'boolean') setIsCredit(d.isCredit);
      if (typeof d.cashTendered === 'string') setCashTendered(d.cashTendered);
    },
  });

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (customerBoxRef.current && !customerBoxRef.current.contains(e.target as Node)) {
        setCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const activeProducts = useMemo(
    () => state.products.filter((p) => p.isActive !== false),
    [state.products]
  );

  // If no custom pins saved yet, seed the quick grid with first 8 active products automatically
  const effectiveQuickProducts = useMemo(() => {
    if (pinnedIds.length > 0) {
      const idSet = new Set(pinnedIds);
      const pinned = activeProducts.filter((p) => idSet.has(p.id));
      if (pinned.length > 0) return pinned;
    }
    return activeProducts.slice(0, 12);
  }, [activeProducts, pinnedIds]);

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of activeProducts) {
      const cat = p.category?.trim() || 'سایر';
      map.set(cat, (map.get(cat) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [activeProducts]);

  const visibleGridProducts = useMemo(() => {
    if (activeCategory === 'quick') return effectiveQuickProducts;
    if (activeCategory === 'all') return activeProducts;
    return activeProducts.filter((p) => (p.category?.trim() || 'سایر') === activeCategory);
  }, [activeCategory, activeProducts, effectiveQuickProducts]);

  const scanSuggestions = useMemo(() => {
    const { code } = parseScanInput(scanText);
    if (!code || code.length < 1) return [];
    const exactMatch = activeProducts.find(
      (p) =>
        p.sku.toLowerCase() === code ||
        p.barcode?.toLowerCase() === code ||
        p.alternateBarcodes?.some((b) => b.toLowerCase() === code)
    );
    if (exactMatch && code.length >= 6) return [exactMatch];
    return activeProducts
      .filter((p) => {
        const hay = normalizeDigits(
          `${p.name} ${p.sku} ${p.barcode ?? ''} ${p.pluCode ?? ''} ${(p.alternateBarcodes ?? []).join(' ')} ${p.category ?? ''}`
        );
        return hay.includes(code);
      })
      .slice(0, 6);
  }, [scanText, activeProducts]);

  const filteredBuyers = useMemo(() => {
    const q = normalizeDigits(customerSearch);
    if (!q) return eligibleBuyers.slice(0, 20);
    return eligibleBuyers
      .filter((c) => {
        const hay = normalizeDigits(`${c.name} ${c.code} ${c.phone}`);
        return hay.includes(q);
      })
      .slice(0, 20);
  }, [eligibleBuyers, customerSearch]);

  const selectedContact: Contact | undefined = useMemo(
    () => state.contacts.find((c) => c.id === contactId),
    [state.contacts, contactId]
  );

  // Totals calculation
  const subtotal = useMemo(
    () => cart.reduce((sum, i) => sum + Math.max(0, i.price * i.quantity - i.lineDiscount), 0),
    [cart]
  );
  const rawDiscountNum = Math.max(0, Number(normalizeDigits(discountValue)) || 0);
  const discountAmount =
    discountMode === 'percent'
      ? Math.round((subtotal * Math.min(100, rawDiscountNum)) / 100)
      : Math.min(subtotal, Math.round(rawDiscountNum));
  const afterDiscount = Math.max(0, subtotal - discountAmount);
  const taxPercent = s.taxEnabled !== false ? s.defaultTaxPercent ?? 0 : 0;
  const taxAmount = Math.round((afterDiscount * taxPercent) / 100);
  const totalAmount = afterDiscount + taxAmount;
  const totalUnits = useMemo(
    () => Number(cart.reduce((sum, i) => sum + i.quantity, 0).toFixed(2)),
    [cart]
  );

  const cashReceivedNum =
    !isCredit && paymentMethod === 'cash'
      ? Math.max(0, Number(normalizeDigits(cashTendered)) || 0)
      : totalAmount;
  const changeAmount =
    !isCredit && paymentMethod === 'cash' && cashReceivedNum > totalAmount
      ? cashReceivedNum - totalAmount
      : 0;
  const cashShortage =
    !isCredit && paymentMethod === 'cash' && cashTendered.trim() !== '' && cashReceivedNum < totalAmount
      ? totalAmount - cashReceivedNum
      : 0;

  const focusBarcode = useCallback(() => {
    window.setTimeout(() => barcodeInputRef.current?.focus(), 20);
  }, []);

  const addProduct = useCallback(
    (
      product: Product,
      qty = 1,
      priceOverride?: number,
      options?: { silent?: boolean }
    ): boolean => {
      setError('');
      const playSound = !options?.silent && s.hyperBeepOnScan !== false;
      if (!s.allowNegativeStock && product.stock <= 0) {
        if (playSound) playTone('error');
        setError(`موجودی «${product.name}» به اتمام رسیده است.`);
        return false;
      }

      const unitPrice =
        typeof priceOverride === 'number' ? priceOverride : Number(product.salePrice) || 0;
      if (playSound) playTone('ok');

      setCart((prev) => {
        if (s.hyperMergeDuplicates !== false && typeof priceOverride !== 'number') {
          const existing = prev.find((i) => i.productId === product.id);
          if (existing) {
            const nextQty = Number((existing.quantity + qty).toFixed(3));
            setSelectedUid(existing.uid);
            return prev.map((i) =>
              i.uid === existing.uid ? { ...i, quantity: nextQty } : i
            );
          }
        }
        const uid = `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setSelectedUid(uid);
        return [
          {
            uid,
            productId: product.id,
            name: product.name,
            sku: product.sku,
            barcode: product.barcode,
            unit: product.unit,
            price: unitPrice,
            stock: product.stock,
            quantity: Number(qty.toFixed(3)),
            lineDiscount: 0,
            imageUrl: product.imageUrl,
          },
          ...prev,
        ];
      });
      return true;
    },
    [s.allowNegativeStock, s.hyperBeepOnScan, s.hyperMergeDuplicates]
  );

  const togglePinProduct = (productId: string) => {
    setPinnedIds((prev) => {
      const base = prev.length > 0 ? prev : activeProducts.slice(0, 12).map((p) => p.id);
      return base.includes(productId)
        ? base.filter((id) => id !== productId)
        : [productId, ...base];
    });
  };

  const resolveAndAddCode = useCallback(
    (
      rawInput: string,
      multiplierOverride?: number,
      options?: { allowNameFallback?: boolean; silent?: boolean }
    ): CameraScanHitResult => {
      const parsed = parseScanInput(rawInput);
      const code = parsed.code.trim();
      const multiplier =
        typeof multiplierOverride === 'number' && multiplierOverride > 0
          ? multiplierOverride
          : parsed.multiplier;
      const silent = Boolean(options?.silent);
      const playSound = !silent && s.hyperBeepOnScan !== false;

      if (!code) {
        return { ok: false, code: '', label: 'بارکد خالی است.' };
      }

      const lowerCode = code.toLowerCase();

      // 1. Check weighted scale barcode format (e.g. 20PPPPWWWWW[C])
      if (s.scaleEnabled && /^\d{12,13}$/.test(code)) {
        const prefix = normalizeDigits(s.scaleBarcodePrefix || '20');
        if (prefix && code.startsWith(prefix)) {
          const valueDigits = Math.max(3, Math.min(7, s.scaleWeightDigits ?? 5));
          const pluStart = prefix.length;
          const pluEnd = Math.max(pluStart + 1, code.length - 1 - valueDigits);
          const pluCode = code.slice(pluStart, pluEnd);
          const rawValStr = code.slice(pluEnd, pluEnd + valueDigits);
          const rawVal = Number(rawValStr) || 0;
          const scaleProd = activeProducts.find(
            (p) =>
              p.pluCode &&
              normalizeDigits(p.pluCode).padStart(pluCode.length, '0') === pluCode
          );
          if (scaleProd) {
            if ((s.scaleBarcodeMode ?? 'weight') === 'price') {
              const added = addProduct(scaleProd, 1, rawVal, { silent });
              return added
                ? {
                    ok: true,
                    code,
                    label: scaleProd.name,
                    sublabel: formatToman(rawVal),
                  }
                : {
                    ok: false,
                    code,
                    label: scaleProd.name,
                    sublabel: 'ناموجود',
                  };
            }
            const weightKg = Math.max(0.01, Number((rawVal / 1000).toFixed(3)));
            const added = addProduct(scaleProd, weightKg, undefined, { silent });
            return added
              ? {
                  ok: true,
                  code,
                  label: scaleProd.name,
                  sublabel: `${toPersianDigits(weightKg)} ${scaleProd.unit} · ${formatToman(scaleProd.salePrice)}`,
                }
              : {
                  ok: false,
                  code,
                  label: scaleProd.name,
                  sublabel: 'ناموجود',
                };
          }
        }
      }

      // 2. Exact SKU / Barcode / Alternate Barcode / PLU (+ optional name fallback for manual typing)
      const matched =
        activeProducts.find((p) => p.sku.toLowerCase() === lowerCode) ??
        activeProducts.find((p) => normalizeDigits(p.barcode) === code) ??
        activeProducts.find((p) =>
          p.alternateBarcodes?.some((alt) => normalizeDigits(alt) === code)
        ) ??
        activeProducts.find((p) => p.pluCode && normalizeDigits(p.pluCode) === code) ??
        (options?.allowNameFallback
          ? activeProducts.find((p) => normalizeDigits(p.name).toLowerCase().includes(lowerCode))
          : undefined);

      if (!matched) {
        if (playSound) playTone('error');
        if (!silent) {
          setError(`کالایی با بارکد، کد یا نام «${rawInput}» یافت نشد.`);
        }
        return {
          ok: false,
          code,
          label: 'کالا با این بارکد یافت نشد',
        };
      }

      const added = addProduct(matched, multiplier, undefined, { silent });
      if (!added) {
        return {
          ok: false,
          code,
          label: matched.name,
          sublabel: 'ناموجود',
        };
      }
      const qtyTag = multiplier !== 1 ? ` · ${toPersianDigits(multiplier)}×` : '';
      return {
        ok: true,
        code,
        label: matched.name,
        sublabel: `${formatToman(matched.salePrice)}${qtyTag}`,
      };
    },
    [
      activeProducts,
      addProduct,
      s.hyperBeepOnScan,
      s.scaleBarcodeMode,
      s.scaleBarcodePrefix,
      s.scaleEnabled,
      s.scaleWeightDigits,
    ]
  );

  const handleCameraScan = useCallback(
    (code: string, scanMultiplier: number): CameraScanHitResult => {
      return resolveAndAddCode(code, scanMultiplier, {
        allowNameFallback: false,
        silent: true,
      });
    },
    [resolveAndAddCode]
  );

  // Barcode / Scale / Multiplier Submit
  const handleScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scanText.trim()) return;
    const res = resolveAndAddCode(scanText, undefined, {
      allowNameFallback: true,
      silent: false,
    });
    if (res.ok) {
      setScanText('');
      focusBarcode();
    } else if (res.label === 'کالا با این بارکد یافت نشد' && res.code) {
      setUnknownBarcode(res.code);
    }
  };

  const updateItemQty = (uid: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.uid === uid ? { ...c, quantity: Number((c.quantity + delta).toFixed(3)) } : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const setItemExactQty = (uid: string, val: string) => {
    const qty = Math.max(0, Number(normalizeDigits(val)) || 0);
    if (qty <= 0) {
      setCart((prev) => prev.filter((c) => c.uid !== uid));
      return;
    }
    setCart((prev) => prev.map((c) => (c.uid === uid ? { ...c, quantity: qty } : c)));
  };

  const resetCart = () => {
    setCart([]);
    setSelectedUid(null);
    setDiscountValue('');
    setCashTendered('');
    setNumpadBuffer('');
    setConfirmClear(false);
    setError('');
    focusBarcode();
  };

  const handleParkCart = () => {
    if (cart.length === 0) {
      notify('سبد خرید برای پارک کردن خالی است.', 'info');
      return;
    }
    const nextIdx = parkedCarts.length + 1;
    const record: ParkedHyperCart = {
      id: `hp-${Date.now()}`,
      label: selectedContact?.name
        ? `${selectedContact.name} (${toPersianDigits(nextIdx)})`
        : `سبد انتظار ${toPersianDigits(nextIdx)}`,
      contactId,
      items: cart,
      discountMode,
      discountValue,
      createdAt: new Date().toISOString(),
    };
    setParkedCarts((prev) => [record, ...prev]);
    resetCart();
    notify(`سبد خرید در صف انتظار قرار گرفت (${record.label}).`, 'info');
  };

  const handleRecallCart = (parked: ParkedHyperCart) => {
    if (cart.length > 0) {
      // Auto-park current active cart so nothing is lost
      handleParkCart();
    }
    setContactId(parked.contactId || eligibleBuyers[0]?.id || '');
    setCart(parked.items);
    setSelectedUid(parked.items[0]?.uid ?? null);
    setDiscountMode(parked.discountMode);
    setDiscountValue(parked.discountValue);
    setParkedCarts((prev) => prev.filter((p) => p.id !== parked.id));
    notify(`سبد «${parked.label}» بازیابی شد.`, 'success');
    focusBarcode();
  };

  const handleQuickCreateCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = qcName.trim();
    if (!cleanName) {
      setQcError('نام مشتری را وارد کنید.');
      return;
    }
    const created = addContact({
      name: cleanName,
      role: 'buyer',
      phone: qcPhone.trim(),
      openingBalance: 0,
    });
    setContactId(created.id);
    setQcName('');
    setQcPhone('');
    setQcError('');
    setQuickCustomerOpen(false);
    focusBarcode();
  };

  const handleExpressCheckout = useCallback(
    (override?: { method: PaymentMethod; credit?: boolean }) => {
      setError('');
      if (!contactId) {
        setError('مشتری را انتخاب کنید.');
        return;
      }
      if (cart.length === 0) {
        setError('سبد خرید خالی است. کالا را اسکن یا انتخاب کنید.');
        if (s.hyperBeepOnScan !== false) playTone('error');
        return;
      }

      if (override) {
        if (override.credit) {
          setIsCredit(true);
        } else {
          setIsCredit(false);
          setPaymentMethod(override.method);
        }
      }
      setSettlementOpen(true);
    },
    [contactId, cart.length, s.hyperBeepOnScan]
  );

  const pendingDraft: PendingInvoiceDraft = useMemo(
    () => ({
      invoiceType: 'sale',
      date: todayISODate(),
      contactId,
      contactName: selectedContact?.name ?? 'مشتری',
      itemCount: cart.length,
      subtotal,
      discount: discountAmount,
      taxPercent,
      taxAmount,
      totalAmount,
      initialSettlementMode: isCredit ? 'credit' : 'full',
      initialPaymentMethod: paymentMethod,
      initialPaidAmount: isCredit ? 0 : totalAmount,
      items: cart.map((i) => ({
        productId: i.productId,
        productName: i.name,
        sku: i.sku,
        unit: i.unit,
        quantity: i.quantity,
        unitPrice: i.price,
        unitCost: state.products.find((p) => p.id === i.productId)?.purchasePrice ?? 0,
        lineDiscount: i.lineDiscount,
        lineTotal: Math.max(0, i.price * i.quantity - i.lineDiscount),
      })),
    }),
    [
      contactId,
      selectedContact,
      subtotal,
      discountAmount,
      taxPercent,
      taxAmount,
      totalAmount,
      isCredit,
      paymentMethod,
      cart,
      state.products,
    ]
  );

  const handleConfirmSettlement = (payload: {
    settlementLines: InvoiceSettlementLine[];
    primaryPaymentMethod: PaymentMethod;
    totalPaid: number;
  }) => {
    const firstLine = payload.settlementLines[0];
    const res = createInvoice({
      type: 'sale',
      date: todayISODate(),
      contactId,
      items: cart.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: i.price,
        lineDiscount: i.lineDiscount,
      })),
      discount: discountAmount,
      taxPercent,
      paidAmount: payload.totalPaid,
      cashReceived:
        payload.primaryPaymentMethod === 'cash' && cashReceivedNum > 0
          ? cashReceivedNum
          : undefined,
      changeAmount:
        payload.primaryPaymentMethod === 'cash' && changeAmount > 0
          ? changeAmount
          : undefined,
      paymentMethod: payload.primaryPaymentMethod,
      financialAccountId: firstLine?.financialAccountId,
      financialAccountName: firstLine?.financialAccountName,
      settlementLines: payload.settlementLines,
      screenMode: 'hypermarket',
      notes: 'فروش سریع صندوق هایپرمارکت',
    });

    if (!res.ok) {
      setError(res.error ?? 'خطا در ثبت فاکتور.');
      setSettlementOpen(false);
      return;
    }

    setSettlementOpen(false);
    if (s.hyperBeepOnScan !== false) playTone('cash');
    if (res.invoice) {
      setLastInvoice(res.invoice);
      resetCart();
      onSuccess(res.invoice);
    }
  };

  // Touch Numpad Handlers
  const applyNumpadBuffer = (next: string) => {
    setNumpadBuffer(next);
    if (numpadTarget === 'cash') {
      setIsCredit(false);
      setPaymentMethod('cash');
      setCashTendered(next);
    } else if (numpadTarget === 'discount') {
      setDiscountValue(next);
    } else if (numpadTarget === 'qty' && selectedUid) {
      if (next === '' || next === '0') return;
      setItemExactQty(selectedUid, next);
    }
  };

  const handleNumpadPress = (key: string) => {
    if (key === 'C') {
      applyNumpadBuffer('');
      return;
    }
    if (key === 'BS') {
      applyNumpadBuffer(numpadBuffer.slice(0, -1));
      return;
    }
    if (key === '000') {
      applyNumpadBuffer(numpadBuffer === '0' ? '0' : `${numpadBuffer}000`);
      return;
    }
    applyNumpadBuffer(numpadBuffer === '0' ? key : `${numpadBuffer}${key}`);
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && rootRef.current?.requestFullscreen) {
        await rootRef.current.requestFullscreen();
        setIsExpanded(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsExpanded(false);
      } else {
        setIsExpanded((v) => !v);
      }
    } catch {
      setIsExpanded((v) => !v);
    }
  };

  // Keyboard shortcuts for high-speed cashiers
  useEffect(() => {
    if (s.hyperAutoFocusBarcode !== false) {
      barcodeInputRef.current?.focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (settlementOpen || quickCustomerOpen) return;
      if (e.key === 'F8') {
        e.preventDefault();
        setSmartMediaMode('voice');
        setSmartMediaOpen((v) => !v);
        return;
      }
      if (smartMediaOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setSmartMediaOpen(false);
          focusBarcode();
        }
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        setCameraScannerOpen((v) => !v);
        return;
      }
      if (cameraScannerOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setCameraScannerOpen(false);
          focusBarcode();
        }
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        handleParkCart();
      } else if (e.key === 'F7') {
        e.preventDefault();
        setNumpadOpen((v) => !v);
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleExpressCheckout({ method: 'pos', credit: false });
      } else if (e.key === 'F10') {
        e.preventDefault();
        handleExpressCheckout({ method: 'cash', credit: false });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cart,
    contactId,
    totalAmount,
    settlementOpen,
    quickCustomerOpen,
    cameraScannerOpen,
    smartMediaOpen,
    handleExpressCheckout,
  ]);

  const roundedMillion = (Math.ceil(totalAmount / 1_000_000) || 1) * 1_000_000;
  const rounded500k = (Math.ceil(totalAmount / 500_000) || 1) * 500_000;

  return (
    <div
      ref={rootRef}
      className={`space-y-3 ${
        isExpanded
          ? 'fixed inset-0 z-50 bg-slate-100 p-3 sm:p-4 overflow-y-auto'
          : ''
      }`}
    >
      {/* ─── High-Speed Top Command Strip ─── */}
      <div className="bg-white border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Customer Quick Search */}
          <div className="relative w-56 sm:w-64" ref={customerBoxRef}>
            <div className="flex items-center gap-1">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={customerDropdownOpen ? customerSearch : selectedContact?.name ?? ''}
                  onFocus={() => {
                    setCustomerSearch('');
                    setCustomerDropdownOpen(true);
                  }}
                  onChange={(e) => {
                    setCustomerSearch(e.target.value);
                    setCustomerDropdownOpen(true);
                  }}
                  placeholder="مشتری (نام / کد / موبایل)..."
                  className="w-full pr-8 pl-2 py-2 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
                />
              </div>
              <button
                type="button"
                onClick={() => setQuickCustomerOpen(true)}
                title="تعریف سریع مشتری"
                className="p-2 text-teal-700 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg shrink-0"
              >
                <UserPlus className="w-4 h-4" />
              </button>
            </div>

            {customerDropdownOpen && (
              <div className="absolute z-40 top-full mt-1 right-0 left-0 max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl divide-y divide-slate-100">
                {filteredBuyers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setContactId(c.id);
                      setCustomerDropdownOpen(false);
                      setCustomerSearch('');
                      focusBarcode();
                    }}
                    className={`w-full px-3 py-2 text-right hover:bg-teal-50 flex items-center justify-between gap-2 ${
                      c.id === contactId ? 'bg-teal-50/70' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{c.name}</div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        کد: {c.code}
                        {c.phone ? ` · ${toPersianDigits(c.phone)}` : ''}
                      </div>
                    </div>
                    {c.id === contactId && <Check className="w-3.5 h-3.5 text-teal-700 shrink-0" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Parked Carts Recall */}
          <button
            type="button"
            onClick={handleParkCart}
            disabled={cart.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
          >
            <PauseCircle className="w-4 h-4" />
            <span>پارک سبد (F4)</span>
          </button>

          {parkedCarts.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto max-w-[340px]">
              {parkedCarts.map((pk) => {
                const pkTotal = pk.items.reduce(
                  (sum, it) => sum + Math.max(0, it.price * it.quantity - it.lineDiscount),
                  0
                );
                return (
                  <div
                    key={pk.id}
                    className="inline-flex items-center gap-1 px-2 py-1 bg-amber-100/70 border border-amber-300 rounded-lg text-[11px] shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => handleRecallCart(pk)}
                      className="font-bold text-amber-950 hover:text-teal-800 tabular-nums"
                    >
                      {pk.label} · {formatToman(pkTotal).replace(' تومان', '')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setParkedCarts((prev) => prev.filter((x) => x.id !== pk.id))}
                      className="text-amber-700 hover:text-red-700"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <LiveClockBadge variant="inline" showDate className="py-1.5" />
          {lastInvoice && (
            <button
              type="button"
              onClick={() => onSuccess(lastInvoice)}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg tabular-nums whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>چاپ آخرین ({lastInvoice.invoiceNumber})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setNumpadOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
              numpadOpen
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">کیپد لمسی (F7)</span>
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            title={isExpanded ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه صندوق'}
            className="p-2 text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
          >
            {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Error Toast Strip */}
      {error && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-xl">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-red-500 hover:text-red-800">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ─── Main Touch-First Split Workspace ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        {/* RIGHT/CENTER (7 cols): Barcode Bar + Fast Touch Catalog */}
        <div className="lg:col-span-7 space-y-3">
          {/* Smart Barcode / Multiplier Input */}
          <div className="relative">
            <form onSubmit={handleScanSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Barcode className="w-5 h-5 text-teal-700 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={barcodeInputRef}
                  type="text"
                  value={scanText}
                  onChange={(e) => setScanText(e.target.value)}
                  placeholder="اسکن بارکد، کد کالا یا ضریب×بارکد (مثلاً 3*626...) [F2]"
                  className="w-full pr-11 pl-9 py-3 text-sm font-semibold bg-white border-2 border-teal-700/70 rounded-xl focus:outline-none focus:border-teal-700 focus:ring-4 focus:ring-teal-700/10"
                />
                {scanText && (
                  <button
                    type="button"
                    onClick={() => {
                      setScanText('');
                      focusBarcode();
                    }}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="px-4 sm:px-5 py-3 text-xs font-extrabold text-white bg-slate-900 hover:bg-slate-800 active:scale-[0.98] rounded-xl transition-transform whitespace-nowrap"
              >
                افزودن
              </button>
              <button
                type="button"
                onClick={() => setCameraScannerOpen(true)}
                title="اسکن سریع بارکد با دوربین [F3]"
                aria-label="اسکن سریع بارکد با دوربین"
                className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-3 text-xs font-extrabold text-white bg-teal-700 hover:bg-teal-800 active:scale-[0.98] rounded-xl transition-transform whitespace-nowrap shrink-0"
              >
                <Camera className="w-4 h-4" />
                <span className="hidden sm:inline">بارکد (F3)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSmartMediaMode('voice');
                  setSmartMediaOpen(true);
                }}
                title="ورود اقلام با ویس / صدا [F8]"
                aria-label="ورود اقلام با ویس"
                className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-3 text-xs font-extrabold text-indigo-900 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 active:scale-[0.98] rounded-xl transition-transform whitespace-nowrap shrink-0"
              >
                <Mic className="w-4 h-4 text-indigo-700" />
                <span className="hidden md:inline">ویس (F8)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSmartMediaMode('photo');
                  setSmartMediaOpen(true);
                }}
                title="ورود اقلام با عکس لیست یا رسید"
                aria-label="ورود اقلام با عکس"
                className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-3 text-xs font-extrabold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 active:scale-[0.98] rounded-xl transition-transform whitespace-nowrap shrink-0"
              >
                <ImagePlus className="w-4 h-4 text-amber-700" />
                <span className="hidden md:inline">عکس</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateInitialBarcode('');
                  setProductEditorOpen(true);
                }}
                title="ایجاد کالای جدید"
                aria-label="ایجاد کالای جدید"
                className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-3 text-xs font-extrabold text-teal-900 bg-teal-50 border border-teal-200 hover:bg-teal-100 active:scale-[0.98] rounded-xl transition-transform whitespace-nowrap shrink-0"
              >
                <PackagePlus className="w-4 h-4 text-teal-700" />
                <span className="hidden lg:inline">کالای جدید</span>
              </button>
            </form>

            {/* Instant Search Dropdown */}
            {scanSuggestions.length > 0 && (
              <div className="absolute z-30 top-full mt-1 right-0 left-0 bg-white border border-slate-300 rounded-xl shadow-xl divide-y divide-slate-100 overflow-hidden">
                {scanSuggestions.map((prod) => (
                  <button
                    key={prod.id}
                    type="button"
                    onClick={() => {
                      const { multiplier } = parseScanInput(scanText);
                      addProduct(prod, multiplier);
                      setScanText('');
                      focusBarcode();
                    }}
                    className="w-full px-3.5 py-2.5 text-right hover:bg-teal-50 flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{prod.name}</div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        کد: {prod.sku}
                        {prod.barcode ? ` · بارکد: ${prod.barcode}` : ''} · موجودی:{' '}
                        {toPersianDigits(prod.stock)}
                      </div>
                    </div>
                    <span className="text-xs font-extrabold text-teal-800 tabular-nums shrink-0">
                      {formatToman(prod.salePrice)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Category Tabs + Pin Manager Toggle */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setActiveCategory('quick')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl border whitespace-nowrap shrink-0 transition-colors ${
                  activeCategory === 'quick'
                    ? 'bg-amber-500 text-white border-amber-500'
                    : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                }`}
              >
                <Star className="w-3.5 h-3.5 fill-current" />
                <span>کالاهای سریع ({toPersianDigits(effectiveQuickProducts.length)})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveCategory('all')}
                className={`px-3 py-2 text-xs font-semibold rounded-xl border whitespace-nowrap shrink-0 transition-colors ${
                  activeCategory === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                همه ({toPersianDigits(activeProducts.length)})
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setActiveCategory(cat.name)}
                  className={`px-3 py-2 text-xs font-semibold rounded-xl border whitespace-nowrap shrink-0 transition-colors ${
                    activeCategory === cat.name
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setManagePins((v) => !v);
                if (!managePins && activeCategory === 'quick') setActiveCategory('all');
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-bold rounded-xl border shrink-0 transition-colors ${
                managePins
                  ? 'bg-amber-100 text-amber-900 border-amber-400'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
              title="مدیریت کالاهای پرفروش و دسترسی سریع"
            >
              <Star className={`w-3.5 h-3.5 ${managePins ? 'fill-amber-500 text-amber-600' : ''}`} />
              <span className="hidden sm:inline">{managePins ? 'پایان پین' : 'پین سریع'}</span>
            </button>
          </div>

          {/* Touch Product Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2 max-h-[470px] overflow-y-auto pl-1">
            {visibleGridProducts.length === 0 ? (
              <div className="col-span-full py-12 text-center text-xs text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-xl">
                کالایی در این بخش موجود نیست.
              </div>
            ) : (
              visibleGridProducts.map((prod) => {
                const outOfStock = !s.allowNegativeStock && prod.stock <= 0;
                const qtyInCart =
                  cart.find((c) => c.productId === prod.id)?.quantity ?? 0;
                const isPinned =
                  pinnedIds.length > 0
                    ? pinnedIds.includes(prod.id)
                    : effectiveQuickProducts.some((p) => p.id === prod.id);

                return (
                  <button
                    key={prod.id}
                    type="button"
                    disabled={!managePins && outOfStock}
                    onClick={() => {
                      if (managePins) {
                        togglePinProduct(prod.id);
                      } else {
                        addProduct(prod, 1);
                      }
                    }}
                    className={`relative min-h-[86px] p-2.5 rounded-xl border text-right flex flex-col justify-between gap-1.5 transition-all active:scale-[0.97] ${
                      managePins
                        ? isPinned
                          ? 'bg-amber-50 border-amber-400 ring-1 ring-amber-400/40'
                          : 'bg-white border-dashed border-slate-300 opacity-80 hover:opacity-100'
                        : outOfStock
                          ? 'bg-slate-50 border-slate-200 opacity-50 cursor-not-allowed'
                          : qtyInCart > 0
                            ? 'bg-teal-50/80 border-teal-600 shadow-xs'
                            : 'bg-white border-slate-200 hover:border-teal-500 hover:bg-slate-50'
                    }`}
                  >
                    {/* Top Row: Thumbnail / Stock / Cart Badge */}
                    <div className="flex items-start justify-between gap-1.5 w-full">
                      <div className="text-xs font-bold text-slate-900 line-clamp-2 leading-4 flex-1">
                        {prod.name}
                      </div>
                      {managePins ? (
                        <Star
                          className={`w-4 h-4 shrink-0 ${
                            isPinned ? 'fill-amber-500 text-amber-500' : 'text-slate-300'
                          }`}
                        />
                      ) : qtyInCart > 0 ? (
                        <span className="px-1.5 py-0.5 text-[11px] font-extrabold text-white bg-teal-700 rounded-md tabular-nums shrink-0">
                          {toPersianDigits(qtyInCart)}×
                        </span>
                      ) : prod.imageUrl ? (
                        <img
                          src={prod.imageUrl}
                          alt={prod.name}
                          className="w-8 h-8 rounded-md object-cover border border-slate-200 shrink-0"
                        />
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-1 w-full pt-1 border-t border-slate-100/80">
                      <span className="text-xs font-extrabold text-teal-800 tabular-nums">
                        {formatToman(prod.salePrice).replace(' تومان', '')}
                      </span>
                      <span
                        className={`text-[10px] tabular-nums font-medium ${
                          outOfStock ? 'text-red-600' : 'text-slate-400'
                        }`}
                      >
                        {outOfStock ? 'ناموجود' : toPersianDigits(prod.stock)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* LEFT (5 cols): High-Contrast Live Checkout & Express Settlement */}
        <div className="lg:col-span-5 space-y-3">
          {/* Active Cart List */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                <ShoppingCart className="w-4 h-4 text-teal-700" />
                <span>سبد فروش</span>
                <span className="px-2 py-0.5 text-[11px] font-bold bg-teal-100 text-teal-900 rounded-md tabular-nums">
                  {toPersianDigits(totalUnits)} عدد
                </span>
              </div>
              {cart.length > 0 &&
                (confirmClear ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={resetCart}
                      className="px-2 py-1 text-[10px] font-bold text-white bg-red-600 hover:bg-red-700 rounded-md"
                    >
                      پاک شود
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-1.5 py-1 text-[10px] text-slate-600"
                    >
                      لغو
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 rounded-md"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>تخلیه</span>
                  </button>
                ))}
            </div>

            <div className="max-h-[250px] overflow-y-auto divide-y divide-slate-100">
              {cart.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  کالا را اسکن کنید یا روی دکمه‌های لمسی کلیک کنید.
                </div>
              ) : (
                cart.map((item) => {
                  const selected = selectedUid === item.uid;
                  const lineTotal = Math.max(0, item.price * item.quantity - item.lineDiscount);
                  return (
                    <div
                      key={item.uid}
                      onClick={() => {
                        setSelectedUid(item.uid);
                        if (numpadTarget === 'qty') setNumpadBuffer(String(item.quantity));
                      }}
                      className={`p-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        selected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900 truncate">{item.name}</div>
                        <div className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                          فی: {formatToman(item.price).replace(' تومان', '')}
                          {item.lineDiscount > 0
                            ? ` · تخفیف: ${formatToman(item.lineDiscount).replace(' تومان', '')}`
                            : ''}
                        </div>
                      </div>

                      {/* Large Touch Qty Stepper */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateItemQty(item.uid, -1);
                          }}
                          className="w-8 h-8 flex items-center justify-center rounded-lg border border-slate-300 bg-white hover:bg-slate-100 active:scale-95"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={item.quantity}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setItemExactQty(item.uid, e.target.value)}
                          className="w-11 h-8 text-center text-xs font-extrabold border border-slate-300 rounded-lg bg-white tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateItemQty(item.uid, 1);
                          }}
                          className="w-8 h-8 flex items-center justify-center rounded-lg border border-teal-600 bg-teal-50 text-teal-900 hover:bg-teal-100 active:scale-95"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="text-left w-20 shrink-0">
                        <div className="text-xs font-extrabold text-slate-900 tabular-nums">
                          {formatToman(lineTotal).replace(' تومان', '')}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCart((prev) => prev.filter((c) => c.uid !== item.uid));
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-700 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Inline Discount Strip */}
            <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-600 font-semibold">تخفیف کل:</span>
                <div className="inline-flex rounded-md border border-slate-300 bg-white overflow-hidden text-[10px]">
                  <button
                    type="button"
                    onClick={() => setDiscountMode('amount')}
                    className={`px-2 py-0.5 font-bold ${
                      discountMode === 'amount' ? 'bg-slate-900 text-white' : 'text-slate-600'
                    }`}
                  >
                    تومان
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscountMode('percent')}
                    className={`px-2 py-0.5 font-bold ${
                      discountMode === 'percent' ? 'bg-slate-900 text-white' : 'text-slate-600'
                    }`}
                  >
                    ٪
                  </button>
                </div>
              </div>
              <input
                type="number"
                min={0}
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                placeholder="۰"
                className="w-28 px-2.5 py-1 text-left text-xs font-bold bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          {/* Optional Touch Numeric Keypad */}
          {numpadOpen && (
            <div className="bg-white border border-slate-300 rounded-xl p-2.5 space-y-2">
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg text-[11px]">
                {(
                  [
                    ['cash', 'دریافتی نقد'],
                    ['qty', 'تعداد ردیف'],
                    ['discount', 'تخفیف'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setNumpadTarget(k);
                      setNumpadBuffer('');
                    }}
                    className={`py-1.5 font-bold rounded-md transition-colors ${
                      numpadTarget === k ? 'bg-teal-700 text-white' : 'text-slate-600'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-4 gap-1.5" dir="ltr">
                {['7', '8', '9', 'BS', '4', '5', '6', 'C', '1', '2', '3', '000', '0', '00', '.', 'OK'].map(
                  (key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        if (key === 'OK') {
                          setNumpadOpen(false);
                          focusBarcode();
                          return;
                        }
                        handleNumpadPress(key);
                      }}
                      className={`h-11 rounded-lg font-extrabold text-sm active:scale-95 transition-transform flex items-center justify-center ${
                        key === 'OK'
                          ? 'bg-teal-700 text-white'
                          : key === 'C'
                            ? 'bg-red-50 text-red-700 border border-red-200'
                            : key === 'BS'
                              ? 'bg-slate-200 text-slate-800'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-900'
                      }`}
                    >
                      {key === 'BS' ? <Delete className="w-4 h-4" /> : key}
                    </button>
                  )
                )}
              </div>
            </div>
          )}

          {/* High-Contrast Dark Total & Express Checkout Panel */}
          <div className="bg-slate-900 text-white rounded-xl p-4 space-y-3.5">
            <div className="flex items-end justify-between gap-2">
              <div>
                <div className="text-[11px] text-slate-400">مبلغ نهایی قابل پرداخت</div>
                <div className="text-3xl font-extrabold tabular-nums text-teal-300 leading-tight mt-0.5">
                  {formatToman(totalAmount)}
                </div>
              </div>
              <div className="text-left text-[11px] text-slate-400 tabular-nums space-y-0.5">
                {discountAmount > 0 && <div>تخفیف: {formatToman(discountAmount)}-</div>}
                {taxAmount > 0 && <div>مالیات: {formatToman(taxAmount)}</div>}
              </div>
            </div>

            {/* Express Settlement Buttons (open settlement & live accounting voucher modal) */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleExpressCheckout({ method: 'pos', credit: false })}
                className="min-h-[54px] px-3 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 active:scale-[0.98] text-white font-extrabold text-xs flex flex-col items-center justify-center gap-0.5 transition-all"
              >
                <span className="inline-flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4" />
                  <span>ذخیره و تسویه کارتی</span>
                </span>
                <span className="text-[10px] font-medium text-teal-100">نمایش تسویه و سند (F9)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExpressCheckout({ method: 'cash', credit: false })}
                className="min-h-[54px] px-3 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white font-extrabold text-xs flex flex-col items-center justify-center gap-0.5 transition-all"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Banknote className="w-4 h-4" />
                  <span>ذخیره و تسویه نقدی</span>
                </span>
                <span className="text-[10px] font-medium text-emerald-100">نمایش تسویه و سند (F10)</span>
              </button>
            </div>

            {/* Method Selector Pills */}
            <div className="grid grid-cols-5 gap-1 p-1 bg-slate-800 rounded-lg">
              {(
                [
                  { key: 'pos', label: 'کارت', credit: false },
                  { key: 'cash', label: 'نقدی', credit: false },
                  { key: 'card_to_card', label: 'ک‌به‌ک', credit: false },
                  { key: 'barter', label: 'تهاتر', credit: false },
                  { key: 'credit', label: 'نسیه', credit: true },
                ] as const
              ).map((opt) => {
                const active = opt.credit ? isCredit : !isCredit && paymentMethod === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      if (opt.credit) {
                        setIsCredit(true);
                      } else {
                        setIsCredit(false);
                        setPaymentMethod(opt.key);
                      }
                    }}
                    className={`py-2 px-1 text-[11px] font-bold rounded-md transition-colors ${
                      active ? 'bg-slate-100 text-slate-900' : 'text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Smart Cash Tender & Banknote Presets */}
            {!isCredit && paymentMethod === 'cash' && s.hyperShowChangeCalculator !== false && (
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] text-slate-300">دریافتی از مشتری (تومان)</label>
                  <button
                    type="button"
                    onClick={() => {
                      setNumpadTarget('cash');
                      setNumpadOpen(true);
                    }}
                    className="text-[10px] text-teal-300 hover:underline"
                  >
                    ورود با کیپد
                  </button>
                </div>
                <input
                  type="number"
                  min={0}
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  placeholder={String(totalAmount)}
                  className="w-full px-3 py-2 text-base font-extrabold bg-slate-800 border border-slate-700 rounded-lg text-white tabular-nums"
                />
                <div className="grid grid-cols-3 gap-1.5 text-[11px] tabular-nums">
                  <button
                    type="button"
                    onClick={() => setCashTendered(String(totalAmount))}
                    className="py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700 font-semibold"
                  >
                    دقیقاً
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashTendered(String(rounded500k))}
                    className="py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700 font-semibold"
                  >
                    {formatToman(rounded500k).replace(' تومان', '')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashTendered(String(roundedMillion))}
                    className="py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700 font-semibold"
                  >
                    {formatToman(roundedMillion).replace(' تومان', '')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashTendered(String((Number(cashTendered) || 0) + 100_000))}
                    className="py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700"
                  >
                    +۱۰۰ هزار
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashTendered(String((Number(cashTendered) || 0) + 500_000))}
                    className="py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700"
                  >
                    +۵۰۰ هزار
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashTendered(String((Number(cashTendered) || 0) + 1_000_000))}
                    className="py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700"
                  >
                    +۱ میلیون
                  </button>
                </div>
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-800 text-xs">
                  <span className="text-slate-300">
                    {cashShortage > 0 ? 'کسری مبلغ:' : 'برگشتی به مشتری:'}
                  </span>
                  <span
                    className={`text-base font-extrabold tabular-nums ${
                      cashShortage > 0 ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  >
                    {formatToman(cashShortage > 0 ? cashShortage : changeAmount)}
                  </span>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onCancel}
                className="px-3.5 py-2.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg"
              >
                خروج
              </button>
              <button
                type="button"
                onClick={() => {
                  if (cart.length === 0) {
                    setError('سبد خرید خالی است.');
                    return;
                  }
                  setSettlementOpen(true);
                }}
                className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-bold text-slate-900 bg-white hover:bg-slate-100 rounded-lg transition-colors"
              >
                <Wallet className="w-4 h-4 text-teal-700" />
                <span>تسویه ترکیبی / انتخاب حساب بانکی</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Create Customer Modal */}
      <Modal
        open={quickCustomerOpen}
        onClose={() => setQuickCustomerOpen(false)}
        title="تعریف سریع مشتری جدید"
        size="md"
      >
        <form onSubmit={handleQuickCreateCustomer} className="space-y-3.5">
          {qcError && (
            <div className="p-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {qcError}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">نام مشتری *</label>
            <input
              type="text"
              autoFocus
              value={qcName}
              onChange={(e) => setQcName(e.target.value)}
              placeholder="مثلاً: رضا محمدی"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">شماره همراه</label>
            <input
              type="text"
              dir="ltr"
              value={qcPhone}
              onChange={(e) => setQcPhone(e.target.value)}
              placeholder="09123456789"
              className="w-full px-3 py-2 text-sm text-left border border-slate-300 rounded-lg tabular-nums"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setQuickCustomerOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              ثبت و انتخاب
            </button>
          </div>
        </form>
      </Modal>

      {/* Full Split Settlement & Automatic Accounting Voucher Modal */}
      <InvoiceSettlementModal
        open={settlementOpen}
        onClose={() => setSettlementOpen(false)}
        draft={pendingDraft}
        onConfirm={handleConfirmSettlement}
      />

      {/* High-Speed Camera Barcode Scanner Modal */}
      <CameraBarcodeScanner
        open={cameraScannerOpen}
        onClose={() => {
          setCameraScannerOpen(false);
          focusBarcode();
        }}
        onScanCode={handleCameraScan}
        soundEnabled={s.hyperBeepOnScan !== false}
      />

      {/* Voice & Photo Smart Data Entry Modal */}
      <SmartMediaEntryModal
        open={smartMediaOpen}
        initialMode={smartMediaMode}
        invoiceType="sale"
        products={state.products}
        contacts={eligibleBuyers}
        allowNegativeStock={s.allowNegativeStock}
        onClose={() => {
          setSmartMediaOpen(false);
          focusBarcode();
        }}
        onApply={(payload: SmartMediaApplyPayload) => {
          let addedCount = 0;
          let skippedCount = 0;
          for (const line of payload.items) {
            const ok = addProduct(line.product, line.quantity, line.unitPrice, { silent: true });
            if (ok) addedCount += 1;
            else skippedCount += 1;
          }
          if (payload.contactId) setContactId(payload.contactId);
          if (payload.discountAmount && payload.discountAmount > 0) {
            setDiscountMode('amount');
            setDiscountValue(String(payload.discountAmount));
          }
          if (addedCount > 0) {
            if (s.hyperBeepOnScan !== false) playTone('ok');
            notify(
              skippedCount > 0
                ? `${toPersianDigits(addedCount)} قلم اضافه شد (${toPersianDigits(skippedCount)} قلم به‌دلیل نبود موجودی رد شد).`
                : `${toPersianDigits(addedCount)} قلم از ورودی هوشمند به سبد فروش اضافه شد.`,
              'success'
            );
          } else if (skippedCount > 0) {
            if (s.hyperBeepOnScan !== false) playTone('error');
            setError('موجودی اقلام انتخاب‌شده به اتمام رسیده است.');
          }
        }}
      />

      {/* Unrecognized Barcode Modal */}
      <UnknownBarcodeModal
        open={Boolean(unknownBarcode)}
        barcode={unknownBarcode ?? ''}
        products={state.products}
        onClose={() => {
          setUnknownBarcode(null);
          focusBarcode();
        }}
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
          setScanText('');
          addProduct(product, 1);
          focusBarcode();
        }}
      />

      {/* Quick Create Product Modal */}
      <ProductEditorModal
        open={productEditorOpen}
        onClose={() => {
          setProductEditorOpen(false);
          setCreateInitialBarcode('');
          focusBarcode();
        }}
        editingProduct={null}
        suggestedSku={`P-${1001 + state.products.length}`}
        initialBarcode={createInitialBarcode}
        onSave={(data) => {
          const created = createStoreProduct(data);
          setCreateInitialBarcode('');
          setScanText('');
          addProduct(created, 1);
        }}
      />
    </div>
  );
};
