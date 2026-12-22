import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Minus,
  Plus,
  Search,
  Trash2,
  UtensilsCrossed,
  Bike,
  ShoppingBag,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type {
  Invoice,
  PaymentMethod,
  Product,
  RestaurantOrderType,
} from '../types/store';
import { formatToman, todayISODate, toPersianDigits } from '../utils/format';

interface SpecializedBuilderProps {
  onSuccess: (invoice: Invoice) => void;
  onCancel: () => void;
}

interface CartItem {
  uid: string;
  productId: string;
  name: string;
  sku: string;
  unit: string;
  price: number;
  stock: number;
  quantity: number;
  note?: string;
}

function playScanBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1040, ctx.currentTime);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.07);
  } catch {
    // Ignore audio context restriction errors
  }
}

/* =========================================================================
 * 1. مدل رستورانی (Restaurant / Café POS Mode)
 * ========================================================================= */
export const RestaurantSaleBuilder: React.FC<SpecializedBuilderProps> = ({
  onSuccess,
  onCancel,
}) => {
  const { state, createInvoice } = useStore();
  const s = state.settings;

  const eligibleBuyers = useMemo(() => {
    const buyers = state.contacts.filter((c) => c.role === 'buyer' || c.role === 'both');
    return buyers.length > 0 ? buyers : state.contacts;
  }, [state.contacts]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of state.products) {
      if (p.category) set.add(p.category);
    }
    return ['همه', ...Array.from(set)];
  }, [state.products]);

  const tableCount = Math.max(1, Math.min(60, s.restaurantTableCount ?? 12));
  const [orderType, setOrderType] = useState<RestaurantOrderType>(
    s.restaurantDefaultOrderType ?? 'dine_in'
  );
  const [tableNumber, setTableNumber] = useState<number>(1);
  const [selectedCategory, setSelectedCategory] = useState<string>('همه');
  const [search, setSearch] = useState('');
  const [contactId, setContactId] = useState<string>(eligibleBuyers[0]?.id ?? '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pos');
  const [settlement, setSettlement] = useState<'full' | 'credit'>('full');
  const [discount, setDiscount] = useState('0');
  const [orderNote, setOrderNote] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [error, setError] = useState('');

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.products.filter((p) => {
      if (selectedCategory !== 'همه' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
    });
  }, [state.products, selectedCategory, search]);

  const addProduct = (product: Product) => {
    setError('');
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        return prev.map((i) =>
          i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [
        ...prev,
        {
          uid: `r-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          productId: product.id,
          name: product.name,
          sku: product.sku,
          unit: product.unit,
          price: product.salePrice,
          stock: product.stock,
          quantity: 1,
        },
      ];
    });
  };

  const updateQty = (uid: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((i) => (i.uid === uid ? { ...i, quantity: i.quantity + delta } : i))
        .filter((i) => i.quantity > 0)
    );
  };

  const totals = useMemo(() => {
    const subtotal = cart.reduce((sum, i) => sum + i.quantity * i.price, 0);
    const invDiscount = Math.min(Math.max(0, Number(discount) || 0), subtotal);
    const afterDiscount = subtotal - invDiscount;
    const taxPercent = s.taxEnabled !== false ? s.defaultTaxPercent ?? 0 : 0;
    const taxAmount = Math.round((afterDiscount * taxPercent) / 100);
    const serviceFee =
      orderType === 'dine_in' && cart.length > 0
        ? Math.round((afterDiscount * (s.restaurantServicePercent ?? 0)) / 100)
        : 0;
    const packagingFee =
      orderType !== 'dine_in' && cart.length > 0
        ? Math.max(0, s.restaurantPackagingFee ?? 0)
        : 0;
    const deliveryFee =
      orderType === 'delivery' && cart.length > 0
        ? Math.max(0, s.restaurantDeliveryFee ?? 0)
        : 0;
    const total = afterDiscount + taxAmount + serviceFee + packagingFee + deliveryFee;
    return {
      subtotal,
      invDiscount,
      taxPercent,
      taxAmount,
      serviceFee,
      packagingFee,
      deliveryFee,
      total,
    };
  }, [cart, discount, orderType, s]);

  const handleSubmit = () => {
    setError('');
    if (!contactId) {
      setError('لطفاً نام مشتری را انتخاب کنید.');
      return;
    }
    if (cart.length === 0) {
      setError('حداقل یک آیتم از منو به سفارش اضافه کنید.');
      return;
    }

    const itemNotes = cart
      .filter((i) => i.note?.trim())
      .map((i) => `${i.name}: ${i.note?.trim()}`)
      .join(' | ');
    const combinedNote = [orderNote.trim(), itemNotes].filter(Boolean).join(' — ');

    const res = createInvoice({
      type: 'sale',
      date: todayISODate(),
      contactId,
      items: cart.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: i.price,
        lineDiscount: 0,
      })),
      discount: totals.invDiscount,
      taxPercent: totals.taxPercent,
      serviceFee: totals.serviceFee,
      packagingFee: totals.packagingFee,
      deliveryFee: totals.deliveryFee,
      paidAmount: settlement === 'full' ? totals.total : 0,
      paymentMethod,
      screenMode: 'restaurant',
      orderType,
      tableNumber: orderType === 'dine_in' ? tableNumber : undefined,
      notes: combinedNote || undefined,
    });

    if (!res.ok) {
      setError(res.error ?? 'خطا در ثبت سفارش.');
      return;
    }
    if (res.invoice) onSuccess(res.invoice);
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {/* Order Type & Table Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
        <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
          {(
            [
              ['dine_in', 'سرو در سالن', UtensilsCrossed],
              ['takeaway', 'بیرون‌بر', ShoppingBag],
              ['delivery', 'پیک / دلیوری', Bike],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setOrderType(key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                orderType === key
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {orderType === 'dine_in' && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-600 whitespace-nowrap">
              شماره میز:
            </span>
            <select
              value={tableNumber}
              onChange={(e) => setTableNumber(Number(e.target.value))}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg tabular-nums"
            >
              {Array.from({ length: tableCount }, (_, idx) => idx + 1).map((num) => (
                <option key={num} value={num}>
                  میز {toPersianDigits(num)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Main Split: Menu Grid (Right) + Live Ticket (Left) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Menu Picker */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجوی سریع منو / کالا..."
                className="w-full pr-9 pl-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    selectedCategory === cat
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[380px] overflow-y-auto pl-1">
            {filteredProducts.map((prod) => {
              const outOfStock = !s.allowNegativeStock && prod.stock <= 0;
              const qtyInCart = cart.find((c) => c.productId === prod.id)?.quantity ?? 0;

              return (
                <button
                  key={prod.id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProduct(prod)}
                  className={`relative p-3 text-right rounded-xl border transition-all flex flex-col justify-between min-h-[104px] ${
                    outOfStock
                      ? 'bg-slate-50 border-slate-200 opacity-50 cursor-not-allowed'
                      : qtyInCart > 0
                        ? 'bg-teal-50/70 border-teal-600 shadow-xs'
                        : 'bg-white border-slate-200 hover:border-teal-500 hover:bg-slate-50'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-slate-900 line-clamp-2 leading-5">
                      {prod.name}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      موجودی: {toPersianDigits(prod.stock)}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2">
                    <span className="text-xs font-bold text-teal-800 tabular-nums">
                      {formatToman(prod.salePrice)}
                    </span>
                    {qtyInCart > 0 && (
                      <span className="text-xs font-bold text-white bg-teal-700 px-2 py-0.5 rounded-md tabular-nums">
                        {toPersianDigits(qtyInCart)}×
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Order Ticket */}
        <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <span className="text-xs font-bold text-slate-900">
              فیش سفارش{' '}
              {orderType === 'dine_in'
                ? `· میز ${toPersianDigits(tableNumber)}`
                : orderType === 'takeaway'
                  ? '· بیرون‌بر'
                  : '· پیک'}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {toPersianDigits(cart.reduce((a, b) => a + b.quantity, 0))} قلم
            </span>
          </div>

          <div className="max-h-48 overflow-y-auto space-y-2">
            {cart.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                برای افزودن به فیش، روی آیتم‌های منو کلیک کنید.
              </div>
            ) : (
              cart.map((item) => (
                <div
                  key={item.uid}
                  className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {formatToman(item.price * item.quantity)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateQty(item.uid, -1)}
                        className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-100"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-7 text-center text-xs font-bold tabular-nums">
                        {toPersianDigits(item.quantity)}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.uid, 1)}
                        className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-100"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={item.note ?? ''}
                    onChange={(e) =>
                      setCart((prev) =>
                        prev.map((c) => (c.uid === item.uid ? { ...c, note: e.target.value } : c))
                      )
                    }
                    placeholder="توضیح آشپزخانه (مثلاً: کم‌شیرین، بدون یخ...)"
                    className="w-full px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded"
                  />
                </div>
              ))
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">مشتری</label>
              <select
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                {eligibleBuyers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">روش تسویه</label>
              <select
                value={settlement === 'credit' ? 'credit' : paymentMethod}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'credit') {
                    setSettlement('credit');
                  } else {
                    setSettlement('full');
                    setPaymentMethod(v as PaymentMethod);
                  }
                }}
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="cash">نقدی</option>
                <option value="pos">کارتی (پوز)</option>
                <option value="card_to_card">کارت به کارت</option>
                <option value="bank_transfer">واریز بانکی / شبا</option>
                <option value="credit">نسیه (دفتری)</option>
                <option value="barter">تهاتر</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5 text-xs pt-2 border-t border-slate-200">
            <div className="flex justify-between text-slate-600">
              <span>جمع سفارش:</span>
              <span className="tabular-nums font-medium">{formatToman(totals.subtotal)}</span>
            </div>
            {totals.serviceFee > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>حق سرویس سالن ({toPersianDigits(s.restaurantServicePercent ?? 0)}٪):</span>
                <span className="tabular-nums">{formatToman(totals.serviceFee)}</span>
              </div>
            )}
            {totals.packagingFee > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>هزینه بسته‌بندی:</span>
                <span className="tabular-nums">{formatToman(totals.packagingFee)}</span>
              </div>
            )}
            {totals.deliveryFee > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>هزینه پیک:</span>
                <span className="tabular-nums">{formatToman(totals.deliveryFee)}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">تخفیف (تومان):</span>
              <input
                type="number"
                min={0}
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                className="w-28 px-2 py-1 text-left text-xs bg-white border border-slate-300 rounded tabular-nums"
              />
            </div>
            <div className="flex justify-between text-sm font-bold text-slate-900 pt-2 border-t border-slate-200">
              <span>مبلغ قابل پرداخت:</span>
              <span className="text-teal-800 tabular-nums">{formatToman(totals.total)}</span>
            </div>
          </div>

          <input
            type="text"
            value={orderNote}
            onChange={(e) => setOrderNote(e.target.value)}
            placeholder="یادداشت سفارش یا آدرس پیک..."
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          />

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="flex-1 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              ثبت سفارش و صدور فیش
              {s.restaurantPrintKitchenSlip ? ' (همراه با رسید آشپزخانه)' : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* =========================================================================
 * 2. مدل هایپر مارکتی (Hypermarket High-Speed Barcode Cashier POS)
 * ========================================================================= */
export const HypermarketSaleBuilder: React.FC<SpecializedBuilderProps> = ({
  onSuccess,
  onCancel,
}) => {
  const { state, createInvoice } = useStore();
  const s = state.settings;
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);

  const eligibleBuyers = useMemo(() => {
    const buyers = state.contacts.filter((c) => c.role === 'buyer' || c.role === 'both');
    return buyers.length > 0 ? buyers : state.contacts;
  }, [state.contacts]);

  const [scanText, setScanText] = useState('');
  const [contactId, setContactId] = useState<string>(eligibleBuyers[0]?.id ?? '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pos');
  const [isCredit, setIsCredit] = useState(false);
  const [cashTendered, setCashTendered] = useState<string>('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [error, setError] = useState('');

  const addProduct = (product: Product, qty = 1) => {
    setError('');
    if (s.hyperBeepOnScan !== false) playScanBeep();

    setCart((prev) => {
      if (s.hyperMergeDuplicates !== false) {
        const existing = prev.find((i) => i.productId === product.id);
        if (existing) {
          return prev.map((i) =>
            i.productId === product.id ? { ...i, quantity: i.quantity + qty } : i
          );
        }
      }
      return [
        {
          uid: `h-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          productId: product.id,
          name: product.name,
          sku: product.sku,
          unit: product.unit,
          price: product.salePrice,
          stock: product.stock,
          quantity: qty,
        },
        ...prev,
      ];
    });
  };

  const subtotal = useMemo(
    () => cart.reduce((sum, i) => sum + i.quantity * i.price, 0),
    [cart]
  );
  const taxPercent = s.taxEnabled !== false ? s.defaultTaxPercent ?? 0 : 0;
  const taxAmount = Math.round((subtotal * taxPercent) / 100);
  const totalAmount = subtotal + taxAmount;

  const cashReceivedNum =
    paymentMethod === 'cash'
      ? Number(cashTendered) || 0
      : totalAmount;
  const changeAmount =
    paymentMethod === 'cash' && cashReceivedNum > totalAmount
      ? cashReceivedNum - totalAmount
      : 0;

  const handleScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = scanText.trim().toLowerCase();
    if (!code) return;

    // Exact SKU, primary barcode, alternate barcode, or name match
    const matched =
      state.products.find((p) => p.sku.toLowerCase() === code) ??
      state.products.find((p) => p.barcode?.toLowerCase() === code) ??
      state.products.find((p) =>
        p.alternateBarcodes?.some((alt) => alt.toLowerCase() === code)
      ) ??
      state.products.find((p) => p.name.toLowerCase().includes(code));

    if (!matched) {
      setError(`کالایی با بارکد یا نام «${scanText}» یافت نشد.`);
      return;
    }

    addProduct(matched, 1);
    setScanText('');
    barcodeInputRef.current?.focus();
  };

  const handleFinalize = () => {
    setError('');
    if (!contactId) {
      setError('خریدار را انتخاب کنید.');
      return;
    }
    if (cart.length === 0) {
      setError('سبد خرید خالی است. کالا را اسکن یا انتخاب کنید.');
      return;
    }

    const res = createInvoice({
      type: 'sale',
      date: todayISODate(),
      contactId,
      items: cart.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: i.price,
        lineDiscount: 0,
      })),
      discount: 0,
      taxPercent,
      paidAmount: isCredit ? 0 : totalAmount,
      cashReceived:
        !isCredit && paymentMethod === 'cash' && cashReceivedNum > 0
          ? cashReceivedNum
          : undefined,
      changeAmount: !isCredit && changeAmount > 0 ? changeAmount : undefined,
      paymentMethod,
      screenMode: 'hypermarket',
      notes: 'فروش سریع صندوق هایپرمارکت',
    });

    if (!res.ok) {
      setError(res.error ?? 'خطا در ثبت فروش.');
      return;
    }
    if (res.invoice) onSuccess(res.invoice);
  };

  useEffect(() => {
    if (s.hyperAutoFocusBarcode !== false) {
      barcodeInputRef.current?.focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleFinalize();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, contactId, paymentMethod, totalAmount, cashReceivedNum]);

  return (
    <div className="space-y-4">
      {error && (
        <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {/* Fast Barcode Input Bar */}
      <form onSubmit={handleScanSubmit} className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Barcode className="w-5 h-5 text-teal-700 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={barcodeInputRef}
            type="text"
            value={scanText}
            onChange={(e) => setScanText(e.target.value)}
            placeholder="بارکد یا کد کالا (SKU) یا نام کالا را اسکن/تایپ کرده و Enter بزنید... (F2)"
            className="w-full pr-11 pl-3 py-2.5 text-sm font-medium bg-white border-2 border-teal-700/60 rounded-xl focus:outline-none focus:border-teal-700"
          />
        </div>
        <button
          type="submit"
          className="px-5 py-2.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl whitespace-nowrap"
        >
          افزودن به سبد
        </button>
      </form>

      {/* Main Split: Receipt Table + Quick Checkout Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 space-y-3">
          {/* Quick-tap shelf products */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {state.products.slice(0, 6).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => addProduct(p, 1)}
                className="px-3 py-2 text-right bg-slate-50 hover:bg-teal-50 border border-slate-200 hover:border-teal-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <div className="text-[11px] font-bold text-slate-900">{p.sku}</div>
                <div className="text-[11px] text-slate-600 max-w-[130px] truncate">{p.name}</div>
              </button>
            ))}
          </div>

          {/* High-Density Cashier Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
            <div className="max-h-[300px] overflow-y-auto">
              <table className="w-full text-xs text-right">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">کد / بارکد</th>
                    <th className="py-2.5 px-3">نام کالا</th>
                    <th className="py-2.5 px-3 text-center">تعداد</th>
                    <th className="py-2.5 px-3 text-left">فی واحد</th>
                    <th className="py-2.5 px-3 text-left">جمع</th>
                    <th className="py-2.5 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {cart.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        کالاها را با بارکدخوان یا دکمه‌های سریع بالا به صندوق اضافه کنید.
                      </td>
                    </tr>
                  ) : (
                    cart.map((item) => (
                      <tr key={item.uid} className="hover:bg-slate-50">
                        <td className="py-2 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                          {item.sku}
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-900">{item.name}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setCart((prev) =>
                                  prev
                                    .map((c) =>
                                      c.uid === item.uid
                                        ? { ...c, quantity: c.quantity - 1 }
                                        : c
                                    )
                                    .filter((c) => c.quantity > 0)
                                )
                              }
                              className="w-6 h-6 flex items-center justify-center border border-slate-200 rounded hover:bg-slate-100"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-8 text-center font-bold tabular-nums">
                              {toPersianDigits(item.quantity)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setCart((prev) =>
                                  prev.map((c) =>
                                    c.uid === item.uid ? { ...c, quantity: c.quantity + 1 } : c
                                  )
                                )
                              }
                              className="w-6 h-6 flex items-center justify-center border border-slate-200 rounded hover:bg-slate-100"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-left tabular-nums text-slate-600 whitespace-nowrap">
                          {formatToman(item.price)}
                        </td>
                        <td className="py-2 px-3 text-left font-bold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatToman(item.price * item.quantity)}
                        </td>
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) => prev.filter((c) => c.uid !== item.uid))
                            }
                            className="p-1 text-slate-400 hover:text-red-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Total & Tender Panel */}
        <div className="lg:col-span-4 bg-slate-900 text-white rounded-xl p-4 space-y-4">
          <div>
            <div className="text-[11px] text-slate-400">مبلغ کل قابل پرداخت</div>
            <div className="mt-1 text-2xl font-extrabold tabular-nums text-teal-300">
              {formatToman(totalAmount)}
            </div>
            <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
              {toPersianDigits(cart.reduce((s2, i) => s2 + i.quantity, 0))} عدد کالا
              {taxAmount > 0 ? ` · شامل ${formatToman(taxAmount)} مالیات` : ''}
            </div>
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-800">
            <label className="block text-[11px] text-slate-300">مشتری</label>
            <select
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              className="w-full px-2.5 py-2 text-xs bg-slate-800 text-white border border-slate-700 rounded-lg"
            >
              {eligibleBuyers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-800 rounded-lg">
            {(
              [
                { key: 'cash', label: 'نقدی', credit: false },
                { key: 'pos', label: 'کارتی', credit: false },
                { key: 'card_to_card', label: 'کارت به کارت', credit: false },
                { key: 'credit', label: 'نسیه', credit: true },
                { key: 'barter', label: 'تهاتر', credit: false },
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
                  className={`py-2 px-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                    active ? 'bg-teal-600 text-white' : 'text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {!isCredit && paymentMethod === 'cash' && s.hyperShowChangeCalculator !== false && (
            <div className="space-y-2 pt-1">
              <label className="block text-[11px] text-slate-300">
                مبلغ دریافتی از مشتری (تومان)
              </label>
              <input
                type="number"
                min={0}
                value={cashTendered}
                onChange={(e) => setCashTendered(e.target.value)}
                placeholder={String(totalAmount)}
                className="w-full px-3 py-2 text-sm bg-slate-800 border border-slate-700 rounded-lg text-white tabular-nums"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setCashTendered(String(totalAmount))}
                  className="py-1 text-[11px] bg-slate-800 hover:bg-slate-700 rounded border border-slate-700"
                >
                  دقیقاً
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCashTendered(String((Math.ceil(totalAmount / 1_000_000) || 1) * 1_000_000))
                  }
                  className="py-1 text-[11px] bg-slate-800 hover:bg-slate-700 rounded border border-slate-700 tabular-nums"
                >
                  رند میلیونی
                </button>
                <button
                  type="button"
                  onClick={() => setCashTendered(String(totalAmount + 500_000))}
                  className="py-1 text-[11px] bg-slate-800 hover:bg-slate-700 rounded border border-slate-700 tabular-nums"
                >
                  +۵۰۰ هزار
                </button>
              </div>
              <div className="flex items-center justify-between pt-2 text-xs">
                <span className="text-slate-300">مبلغ برگشتی به مشتری:</span>
                <span className="font-bold text-emerald-400 tabular-nums">
                  {formatToman(changeAmount)}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-2.5 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleFinalize}
              className="flex-1 py-2.5 text-xs font-bold text-white bg-teal-600 hover:bg-teal-500 rounded-lg transition-colors"
            >
              ثبت سریع و تسویه (F9)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
