import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BellRing,
  Bike,
  CalendarClock,
  Camera,
  Check,
  ChefHat,
  Clock,
  LayoutGrid,
  Minus,
  PackagePlus,
  PauseCircle,
  PhoneIncoming,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Trash2,
  UserPlus,
  Users,
  UtensilsCrossed,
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
  RestaurantOrderType,
} from '../types/store';
import { formatToman, todayISODate, toPersianDigits } from '../utils/format';
import {
  CALLER_LOG_STORAGE_KEY,
  compressImageToDataUrl,
  computeHourlyOvertime,
  computeServiceFee,
  DEFAULT_KITCHEN_NOTE_PRESETS,
  diffOrderSnapshots,
  loadJsonList,
  nextPickupNumber,
  normalizeDigits,
  PICKUP_QUEUE_STORAGE_KEY,
  RESERVATIONS_STORAGE_KEY,
  saveJsonList,
  type CallerIdLogEntry,
  type OrderRevisionRecord,
  type RestaurantCartSnapshotItem,
  type RestaurantPickupOrder,
  type RestaurantReservation,
} from '../utils/restaurant';
import { JalaliDatePicker } from './JalaliDatePicker';
import { LiveClockBadge } from './LiveClockBadge';
import { Modal } from './Modal';
import { InvoiceSettlementModal, type PendingInvoiceDraft } from './InvoiceSettlementModal';
import {
  RestaurantKitchenSlipModal,
  type KitchenSlipItem,
  type SlipTabMode,
} from './RestaurantKitchenSlipModal';
import {
  CallerIdModal,
  PickupCalloutModal,
  ReservationsModal,
} from './RestaurantOpsModals';
import { ProductEditorModal } from './ProductEditorModal';
import { UnknownBarcodeModal } from './UnknownBarcodeModal';

const OPEN_ORDERS_STORAGE_KEY = 'mizan_restaurant_open_orders_v1';

function formatElapsedMinutes(isoTime: string, nowMs: number): string {
  const diffMs = Math.max(0, nowMs - new Date(isoTime).getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'همین الان';
  if (mins < 60) return `${toPersianDigits(mins)} دقیقه`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0
    ? `${toPersianDigits(hrs)} ساعت و ${toPersianDigits(rem)} دق`
    : `${toPersianDigits(hrs)} ساعت`;
}

interface RestaurantCartItem {
  uid: string;
  productId: string;
  name: string;
  sku: string;
  unit: string;
  price: number;
  stock: number;
  quantity: number;
  lineDiscount: number;
  note?: string;
}

interface ParkedRestaurantOrder {
  id: string;
  label: string;
  pickupNumber?: string;
  orderType: RestaurantOrderType;
  tableNumber?: number;
  guestCount: number;
  waiterName: string;
  contactId: string;
  deliveryPhone: string;
  deliveryAddress: string;
  courierName: string;
  discountMode: 'amount' | 'percent';
  discountValue: string;
  servicePercentOverride?: string;
  hourlyChargeEnabled: boolean;
  startedAt: string;
  packagingFee: string;
  deliveryFee: string;
  orderNote: string;
  orderDate: string;
  items: RestaurantCartItem[];
  lastSentSnapshot?: {
    items: RestaurantCartSnapshotItem[];
    tableNumber?: number;
    orderType: RestaurantOrderType;
    sentAt: string;
  };
  revisions?: OrderRevisionRecord[];
  updatedAt: string;
}

export interface RestaurantSaleBuilderProps {
  onSuccess: (invoice: Invoice) => void;
  onCancel: () => void;
}

export const RestaurantSaleBuilder: React.FC<RestaurantSaleBuilderProps> = ({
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
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const customerBoxRef = useRef<HTMLDivElement | null>(null);

  const eligibleBuyers = useMemo(() => {
    const buyers = state.contacts.filter((c) => c.role === 'buyer' || c.role === 'both');
    return buyers.length > 0 ? buyers : state.contacts;
  }, [state.contacts]);

  const tableCount = Math.max(1, Math.min(60, s.restaurantTableCount ?? 12));
  const kitchenNotePresets =
    s.restaurantKitchenNotePresets && s.restaurantKitchenNotePresets.length > 0
      ? s.restaurantKitchenNotePresets
      : DEFAULT_KITCHEN_NOTE_PRESETS;
  const showProductImages = s.restaurantShowProductImages !== false;
  const autoExpandNotes = Boolean(s.restaurantAutoExpandKitchenNotes);

  // Live clock tick (every 30s) for table timers & hourly overtime calculation
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Persisted Operational Lists
  const [parkedOrders, setParkedOrders] = useState<ParkedRestaurantOrder[]>(() =>
    loadJsonList<ParkedRestaurantOrder>(OPEN_ORDERS_STORAGE_KEY)
  );
  const [reservations, setReservations] = useState<RestaurantReservation[]>(() =>
    loadJsonList<RestaurantReservation>(RESERVATIONS_STORAGE_KEY)
  );
  const [pickupOrders, setPickupOrders] = useState<RestaurantPickupOrder[]>(() =>
    loadJsonList<RestaurantPickupOrder>(PICKUP_QUEUE_STORAGE_KEY)
  );
  const [callerLog, setCallerLog] = useState<CallerIdLogEntry[]>(() =>
    loadJsonList<CallerIdLogEntry>(CALLER_LOG_STORAGE_KEY)
  );

  useEffect(() => {
    saveJsonList(OPEN_ORDERS_STORAGE_KEY, parkedOrders);
  }, [parkedOrders]);
  useEffect(() => {
    saveJsonList(RESERVATIONS_STORAGE_KEY, reservations);
  }, [reservations]);
  useEffect(() => {
    saveJsonList(PICKUP_QUEUE_STORAGE_KEY, pickupOrders);
  }, [pickupOrders]);
  useEffect(() => {
    saveJsonList(CALLER_LOG_STORAGE_KEY, callerLog);
  }, [callerLog]);

  // Active order state
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [activePickupNumber, setActivePickupNumber] = useState<string | undefined>(undefined);
  const [orderStartedAt, setOrderStartedAt] = useState<string>(() => new Date().toISOString());
  const [hourlyChargeEnabled, setHourlyChargeEnabled] = useState<boolean>(() =>
    Boolean(s.restaurantHourlyEnabled)
  );
  const [lastSentSnapshot, setLastSentSnapshot] =
    useState<ParkedRestaurantOrder['lastSentSnapshot']>(undefined);
  const [revisions, setRevisions] = useState<OrderRevisionRecord[]>([]);

  const [showTableMap, setShowTableMap] = useState(false);
  const [transferMode, setTransferMode] = useState(false);
  const [confirmClearTicket, setConfirmClearTicket] = useState(false);

  // Order header state
  const [orderType, setOrderType] = useState<RestaurantOrderType>(
    s.restaurantDefaultOrderType ?? 'dine_in'
  );
  const [tableNumber, setTableNumber] = useState<number>(1);
  const [guestCount, setGuestCount] = useState<number>(2);
  const [waiterName, setWaiterName] = useState('');
  const [orderDate, setOrderDate] = useState<string>(todayISODate());

  // Customer picker state
  const [contactId, setContactId] = useState<string>(eligibleBuyers[0]?.id ?? '');
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcPhone, setQcPhone] = useState('');
  const [qcAddress, setQcAddress] = useState('');
  const [qcError, setQcError] = useState('');

  // Delivery / takeaway details
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [courierName, setCourierName] = useState('');

  // Menu state
  const [selectedCategory, setSelectedCategory] = useState<string>('همه');
  const [search, setSearch] = useState('');
  const [productEditorOpen, setProductEditorOpen] = useState(false);
  const [createInitialBarcode, setCreateInitialBarcode] = useState('');
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [expandedNoteUid, setExpandedNoteUid] = useState<string | null>(null);

  // Fees & Discounts
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [discountValue, setDiscountValue] = useState('0');
  const [servicePercentOverride, setServicePercentOverride] = useState<string>(
    String(s.restaurantServicePercent ?? 10)
  );
  const [packagingFee, setPackagingFee] = useState<string>(
    String(s.restaurantPackagingFee ?? 0)
  );
  const [deliveryFee, setDeliveryFee] = useState<string>(
    String(s.restaurantDeliveryFee ?? 0)
  );
  const [orderNote, setOrderNote] = useState('');
  const [cart, setCart] = useState<RestaurantCartItem[]>([]);
  const [error, setError] = useState('');

  const restaurantDraftPayload = useMemo(
    () => ({
      orderType,
      tableNumber,
      guestCount,
      waiterName,
      orderDate,
      contactId,
      customerSearch,
      deliveryPhone,
      deliveryAddress,
      courierName,
      discountMode,
      discountValue,
      servicePercentOverride,
      packagingFee,
      deliveryFee,
      orderNote,
      cart,
    }),
    [
      orderType,
      tableNumber,
      guestCount,
      waiterName,
      orderDate,
      contactId,
      customerSearch,
      deliveryPhone,
      deliveryAddress,
      courierName,
      discountMode,
      discountValue,
      servicePercentOverride,
      packagingFee,
      deliveryFee,
      orderNote,
      cart,
    ]
  );

  useFormCrashDraft<typeof restaurantDraftPayload>({
    formId: 'restaurant_pos_ticket',
    view: 'sales',
    label: 'سفارش باز رستوران/کافه',
    summary: cart.length > 0 ? `میز ${toPersianDigits(tableNumber)} • ${toPersianDigits(cart.length)} قلم` : orderNote.trim().slice(0, 30) || undefined,
    isDirty: cart.length > 0 || orderNote.trim().length > 0 || deliveryAddress.trim().length > 0,
    data: restaurantDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (d.orderType) setOrderType(d.orderType);
      if (typeof d.tableNumber === 'number') setTableNumber(d.tableNumber);
      if (typeof d.guestCount === 'number') setGuestCount(d.guestCount);
      if (typeof d.waiterName === 'string') setWaiterName(d.waiterName);
      if (typeof d.orderDate === 'string') setOrderDate(d.orderDate);
      if (typeof d.contactId === 'string') setContactId(d.contactId);
      if (typeof d.customerSearch === 'string') setCustomerSearch(d.customerSearch);
      if (typeof d.deliveryPhone === 'string') setDeliveryPhone(d.deliveryPhone);
      if (typeof d.deliveryAddress === 'string') setDeliveryAddress(d.deliveryAddress);
      if (typeof d.courierName === 'string') setCourierName(d.courierName);
      if (d.discountMode) setDiscountMode(d.discountMode);
      if (typeof d.discountValue === 'string') setDiscountValue(d.discountValue);
      if (typeof d.servicePercentOverride === 'string') setServicePercentOverride(d.servicePercentOverride);
      if (typeof d.packagingFee === 'string') setPackagingFee(d.packagingFee);
      if (typeof d.deliveryFee === 'string') setDeliveryFee(d.deliveryFee);
      if (typeof d.orderNote === 'string') setOrderNote(d.orderNote);
      if (Array.isArray(d.cart)) setCart(d.cart);
    },
  });

  // Modals
  const [slipModalOpen, setSlipModalOpen] = useState(false);
  const [slipInitialTab, setSlipInitialTab] = useState<SlipTabMode>('kitchen');
  const [reservationsOpen, setReservationsOpen] = useState(false);
  const [reservePrefill, setReservePrefill] = useState<{ name: string; phone: string } | undefined>(
    undefined
  );
  const [callerIdOpen, setCallerIdOpen] = useState(false);
  const [pickupBoardOpen, setPickupBoardOpen] = useState(false);
  const [settlementModalOpen, setSettlementModalOpen] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<PendingInvoiceDraft | null>(null);
  const [settlementError, setSettlementError] = useState('');

  // Close customer dropdown on outside click
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (customerBoxRef.current && !customerBoxRef.current.contains(e.target as Node)) {
        setCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  const selectedContact: Contact | undefined = useMemo(
    () => state.contacts.find((c) => c.id === contactId),
    [state.contacts, contactId]
  );

  const categoriesWithCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of state.products) {
      const cat = p.category?.trim() || 'سایر';
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return [
      { name: 'همه', count: state.products.length },
      ...Array.from(counts.entries()).map(([name, count]) => ({ name, count })),
    ];
  }, [state.products]);

  const filteredProducts = useMemo(() => {
    const q = normalizeDigits(search);
    return state.products.filter((p) => {
      const cat = p.category?.trim() || 'سایر';
      if (selectedCategory !== 'همه' && cat !== selectedCategory) return false;
      if (!q) return true;
      return (
        normalizeDigits(p.name).includes(q) ||
        normalizeDigits(p.sku).includes(q) ||
        normalizeDigits(p.barcode).includes(q) ||
        normalizeDigits(cat).includes(q) ||
        (p.alternateBarcodes ?? []).some((b) => normalizeDigits(b).includes(q))
      );
    });
  }, [state.products, selectedCategory, search]);

  const filteredBuyers = useMemo(() => {
    const q = normalizeDigits(customerSearch);
    if (!q) return eligibleBuyers;
    return eligibleBuyers.filter(
      (c) =>
        normalizeDigits(c.name).includes(q) ||
        normalizeDigits(c.code).includes(q) ||
        normalizeDigits(c.phone).includes(q) ||
        normalizeDigits(c.nationalId).includes(q)
    );
  }, [eligibleBuyers, customerSearch]);

  // Compute live diff vs last sent kitchen/counter snapshot
  const pendingRevisionChanges = useMemo(() => {
    if (!lastSentSnapshot) return [];
    return diffOrderSnapshots({
      previousItems: lastSentSnapshot.items,
      currentItems: cart.map((i) => ({
        productId: i.productId,
        name: i.name,
        quantity: i.quantity,
        note: i.note,
      })),
      previousTable: lastSentSnapshot.tableNumber,
      currentTable: orderType === 'dine_in' ? tableNumber : undefined,
      previousOrderType: lastSentSnapshot.orderType,
      currentOrderType: orderType,
    });
  }, [lastSentSnapshot, cart, tableNumber, orderType]);

  // Hourly overtime calculation
  const hourlyStats = useMemo(
    () =>
      computeHourlyOvertime({
        startedAt: orderType === 'dine_in' ? orderStartedAt : undefined,
        enabled: Boolean(s.restaurantHourlyEnabled) && hourlyChargeEnabled && orderType === 'dine_in',
        baseMinutes: s.restaurantBaseMinutes ?? 60,
        hourlyRate: s.restaurantHourlyRate ?? 0,
        roundMode: s.restaurantHourlyRoundMode ?? 'half_hour',
        nowMs,
      }),
    [
      orderType,
      orderStartedAt,
      s.restaurantHourlyEnabled,
      s.restaurantBaseMinutes,
      s.restaurantHourlyRate,
      s.restaurantHourlyRoundMode,
      hourlyChargeEnabled,
      nowMs,
    ]
  );

  const computeTotals = (
    orderItems: RestaurantCartItem[],
    params: {
      oType: RestaurantOrderType;
      guests: number;
      dMode: 'amount' | 'percent';
      dVal: string;
      srvPctStr: string;
      pkgFeeStr: string;
      delFeeStr: string;
      hourlyFeeAmt: number;
    }
  ) => {
    const grossItems = orderItems.reduce((sum, i) => sum + i.quantity * i.price, 0);
    const lineDiscounts = orderItems.reduce((sum, i) => sum + Math.max(0, i.lineDiscount || 0), 0);
    const subtotal = Math.max(0, grossItems - lineDiscounts);
    const rawDiscount = Math.max(0, Number(params.dVal) || 0);
    const invDiscount =
      params.dMode === 'percent'
        ? Math.min(subtotal, Math.round((subtotal * Math.min(100, rawDiscount)) / 100))
        : Math.min(subtotal, Math.round(rawDiscount));
    const afterDiscount = Math.max(0, subtotal - invDiscount);

    const serviceFeeAmt = computeServiceFee({
      afterDiscount,
      orderType: params.oType,
      guestCount: params.guests,
      hasItems: orderItems.length > 0,
      settings: s,
      overridePercent:
        (s.restaurantServiceMode ?? 'percent') === 'percent'
          ? Number(params.srvPctStr) || 0
          : undefined,
    });

    const packagingFeeAmt =
      params.oType !== 'dine_in' && orderItems.length > 0
        ? Math.max(0, Math.round(Number(params.pkgFeeStr) || 0))
        : 0;
    const deliveryFeeAmt =
      params.oType === 'delivery' && orderItems.length > 0
        ? Math.max(0, Math.round(Number(params.delFeeStr) || 0))
        : 0;
    const hourlyFeeAmt = params.oType === 'dine_in' ? Math.max(0, Math.round(params.hourlyFeeAmt)) : 0;

    const taxPercent = s.taxEnabled !== false ? s.defaultTaxPercent ?? 0 : 0;
    const taxAmount = Math.round((afterDiscount * taxPercent) / 100);
    const total =
      afterDiscount + taxAmount + serviceFeeAmt + hourlyFeeAmt + packagingFeeAmt + deliveryFeeAmt;

    return {
      grossItems,
      lineDiscounts,
      subtotal,
      invDiscount,
      afterDiscount,
      taxPercent,
      taxAmount,
      serviceFee: serviceFeeAmt,
      hourlyFee: hourlyFeeAmt,
      packagingFee: packagingFeeAmt,
      deliveryFee: deliveryFeeAmt,
      total,
    };
  };

  const totals = useMemo(
    () =>
      computeTotals(cart, {
        oType: orderType,
        guests: guestCount,
        dMode: discountMode,
        dVal: discountValue,
        srvPctStr: servicePercentOverride,
        pkgFeeStr: packagingFee,
        delFeeStr: deliveryFee,
        hourlyFeeAmt: hourlyStats.fee,
      }),
    [
      cart,
      orderType,
      guestCount,
      discountMode,
      discountValue,
      servicePercentOverride,
      packagingFee,
      deliveryFee,
      hourlyStats.fee,
      s,
    ]
  );

  const openTableOrdersMap = useMemo(() => {
    const map = new Map<number, ParkedRestaurantOrder>();
    for (const o of parkedOrders) {
      if (o.orderType === 'dine_in' && o.tableNumber) {
        map.set(o.tableNumber, o);
      }
    }
    return map;
  }, [parkedOrders]);

  const pendingReservationsByTable = useMemo(() => {
    const map = new Map<number, RestaurantReservation>();
    for (const r of reservations) {
      if (r.status === 'pending' && r.date === orderDate && !map.has(r.tableNumber)) {
        map.set(r.tableNumber, r);
      }
    }
    return map;
  }, [reservations, orderDate]);

  const pendingReservationsCount = useMemo(
    () => reservations.filter((r) => r.status === 'pending').length,
    [reservations]
  );
  const activePickupCount = useMemo(
    () => pickupOrders.filter((o) => o.status !== 'delivered').length,
    [pickupOrders]
  );

  const nonTableParkedOrders = useMemo(
    () => parkedOrders.filter((o) => o.orderType !== 'dine_in'),
    [parkedOrders]
  );

  const resetCurrentForm = (nextOrderType?: RestaurantOrderType, nextTable?: number) => {
    setActiveOrderId(null);
    setActivePickupNumber(undefined);
    setLastSentSnapshot(undefined);
    setRevisions([]);
    setOrderStartedAt(new Date().toISOString());
    setHourlyChargeEnabled(Boolean(s.restaurantHourlyEnabled));
    if (nextOrderType) setOrderType(nextOrderType);
    if (typeof nextTable === 'number') setTableNumber(nextTable);
    setGuestCount(2);
    setWaiterName('');
    setOrderDate(todayISODate());
    setDiscountMode('amount');
    setDiscountValue('0');
    setServicePercentOverride(String(s.restaurantServicePercent ?? 10));
    setPackagingFee(String(s.restaurantPackagingFee ?? 0));
    setDeliveryFee(String(s.restaurantDeliveryFee ?? 0));
    setOrderNote('');
    setCart([]);
    setExpandedNoteUid(null);
    setConfirmClearTicket(false);
    setTransferMode(false);
    setError('');
  };

  const loadOrderIntoEditor = (order: ParkedRestaurantOrder) => {
    setActiveOrderId(order.id);
    setActivePickupNumber(order.pickupNumber);
    setOrderStartedAt(order.startedAt || order.updatedAt || new Date().toISOString());
    setHourlyChargeEnabled(order.hourlyChargeEnabled ?? Boolean(s.restaurantHourlyEnabled));
    setLastSentSnapshot(order.lastSentSnapshot);
    setRevisions(order.revisions ?? []);
    setOrderType(order.orderType);
    if (order.tableNumber) setTableNumber(order.tableNumber);
    setGuestCount(order.guestCount || 2);
    setWaiterName(order.waiterName || '');
    setContactId(order.contactId || eligibleBuyers[0]?.id || '');
    setDeliveryPhone(order.deliveryPhone || '');
    setDeliveryAddress(order.deliveryAddress || '');
    setCourierName(order.courierName || '');
    setDiscountMode(order.discountMode || 'amount');
    setDiscountValue(order.discountValue || '0');
    setServicePercentOverride(
      order.servicePercentOverride ?? String(s.restaurantServicePercent ?? 10)
    );
    setPackagingFee(order.packagingFee ?? String(s.restaurantPackagingFee ?? 0));
    setDeliveryFee(order.deliveryFee ?? String(s.restaurantDeliveryFee ?? 0));
    setOrderNote(order.orderNote || '');
    setOrderDate(order.orderDate || todayISODate());
    setCart(order.items);
    setExpandedNoteUid(null);
    setConfirmClearTicket(false);
    setTransferMode(false);
    setError('');
  };

  const buildSnapshotRecord = (
    overrideLastSent?: ParkedRestaurantOrder['lastSentSnapshot'],
    overrideRevisions?: OrderRevisionRecord[],
    overridePickup?: string
  ): ParkedRestaurantOrder => {
    const existingId =
      activeOrderId ??
      (orderType === 'dine_in' ? openTableOrdersMap.get(tableNumber)?.id ?? null : null);
    const id = existingId ?? `rest-open-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextNonTableSeq = nonTableParkedOrders.length + 1;
    const defaultLabel =
      orderType === 'dine_in'
        ? `میز ${toPersianDigits(tableNumber)}`
        : orderType === 'takeaway'
          ? `بیرون‌بر ${toPersianDigits(nextNonTableSeq)}`
          : `پیک ${toPersianDigits(nextNonTableSeq)}`;
    const existing = existingId ? parkedOrders.find((p) => p.id === existingId) : undefined;

    return {
      id,
      label: existing && existing.orderType === orderType ? existing.label : defaultLabel,
      pickupNumber: overridePickup ?? activePickupNumber ?? existing?.pickupNumber,
      orderType,
      tableNumber: orderType === 'dine_in' ? tableNumber : undefined,
      guestCount,
      waiterName,
      contactId,
      deliveryPhone,
      deliveryAddress,
      courierName,
      discountMode,
      discountValue,
      servicePercentOverride,
      hourlyChargeEnabled,
      startedAt: orderStartedAt,
      packagingFee,
      deliveryFee,
      orderNote,
      orderDate,
      items: cart,
      lastSentSnapshot: overrideLastSent ?? lastSentSnapshot,
      revisions: overrideRevisions ?? revisions,
      updatedAt: new Date().toISOString(),
    };
  };

  const upsertParkedOrder = (record: ParkedRestaurantOrder) => {
    setParkedOrders((prev) => {
      const idx = prev.findIndex((o) => o.id === record.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = record;
        return next;
      }
      return [record, ...prev];
    });
    setActiveOrderId(record.id);
  };

  const handleParkCurrentOrder = () => {
    setError('');
    if (cart.length === 0) {
      setError('برای پارک کردن سفارش، ابتدا حداقل یک آیتم از منو انتخاب کنید.');
      return;
    }
    const record = buildSnapshotRecord();
    upsertParkedOrder(record);
    notify(
      orderType === 'dine_in'
        ? `سفارش روی میز ${toPersianDigits(tableNumber)} پارک شد.`
        : `سفارش «${record.label}» ذخیره موقت شد.`,
      'info'
    );
  };

  const handleMarkSlipSent = (mode: SlipTabMode) => {
    const newSnapshot: NonNullable<ParkedRestaurantOrder['lastSentSnapshot']> = {
      items: cart.map((i) => ({
        productId: i.productId,
        name: i.name,
        quantity: i.quantity,
        note: i.note,
      })),
      tableNumber: orderType === 'dine_in' ? tableNumber : undefined,
      orderType,
      sentAt: new Date().toISOString(),
    };

    let nextRevisions = revisions;
    if (mode === 'revision' && pendingRevisionChanges.length > 0) {
      const revRecord: OrderRevisionRecord = {
        id: `rev-${Date.now()}`,
        revisionNumber: revisions.length + 1,
        timestamp: new Date().toISOString(),
        tableNumber: orderType === 'dine_in' ? tableNumber : undefined,
        orderType,
        changes: pendingRevisionChanges,
      };
      nextRevisions = [...revisions, revRecord];
    }

    // Assign a pickup queue number if enabled and not yet assigned for takeaway/delivery
    let pickupNum = activePickupNumber;
    if (!pickupNum && s.restaurantPickupCalloutEnabled !== false && orderType !== 'dine_in') {
      pickupNum = nextPickupNumber(s);
      setActivePickupNumber(pickupNum);
      setPickupOrders((prev) => [
        {
          id: `pk-${Date.now()}`,
          pickupNumber: pickupNum!,
          orderType,
          customerName: selectedContact?.name ?? 'مشتری',
          phone: deliveryPhone || selectedContact?.phone,
          itemsSummary: cart.map((i) => `${toPersianDigits(i.quantity)}× ${i.name}`).join('، '),
          status: 'preparing',
          createdAt: new Date().toISOString(),
          announcedCount: 0,
        },
        ...prev,
      ]);
    }

    setLastSentSnapshot(newSnapshot);
    setRevisions(nextRevisions);
    const updatedOrder = buildSnapshotRecord(newSnapshot, nextRevisions, pickupNum);
    upsertParkedOrder(updatedOrder);

    notify(
      mode === 'revision'
        ? `فاکتور اصلاحی شماره ${toPersianDigits(nextRevisions.length)} برای آشپزخانه و کانتر ثبت شد.`
        : 'سفارش برای آشپزخانه / کانتر ارسال و ثبت شد.',
      'success'
    );
  };

  const handleSelectTable = (num: number) => {
    if (transferMode) {
      if (openTableOrdersMap.has(num) && num !== tableNumber) {
        setError(`میز ${toPersianDigits(num)} مشغول است. یک میز خالی انتخاب کنید.`);
        return;
      }
      setTableNumber(num);
      if (activeOrderId) {
        setParkedOrders((prev) =>
          prev.map((o) =>
            o.id === activeOrderId
              ? {
                  ...o,
                  tableNumber: num,
                  label: `میز ${toPersianDigits(num)}`,
                  updatedAt: new Date().toISOString(),
                }
              : o
          )
        );
      }
      setTransferMode(false);
      setError('');
      notify(`سفارش به میز ${toPersianDigits(num)} منتقل شد.`, 'info');
      return;
    }

    const existing = openTableOrdersMap.get(num);
    if (existing) {
      loadOrderIntoEditor(existing);
    } else {
      resetCurrentForm('dine_in', num);
    }
    setShowTableMap(false);
  };

  const handleDeleteParkedOrder = (id: string) => {
    setParkedOrders((prev) => prev.filter((o) => o.id !== id));
    if (activeOrderId === id) {
      resetCurrentForm();
    }
    notify('سفارش پارک‌شده حذف و میز آزاد شد.', 'info');
  };

  const addProduct = (product: Product) => {
    setError('');
    setConfirmClearTicket(false);
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        if (!s.allowNegativeStock && existing.quantity >= product.stock) {
          setError(`موجودی «${product.name}» در انبار کافی نیست.`);
          return prev;
        }
        return prev.map((i) =>
          i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [
        ...prev,
        {
          uid: `r-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: product.id,
          name: product.name,
          sku: product.sku,
          unit: product.unit,
          price: product.salePrice,
          stock: product.stock,
          quantity: 1,
          lineDiscount: 0,
        },
      ];
    });
  };

  const handleQuickPhotoUpload = async (productId: string, file: File) => {
    try {
      const compressed = await compressImageToDataUrl(file, 420, 0.78);
      updateProduct(productId, { imageUrl: compressed });
      notify('عکس غذا با موفقیت ثبت شد.', 'success');
    } catch {
      notify('خطا در بارگذاری تصویر غذا.', 'error');
    }
  };

  const updateQty = (uid: string, delta: number) => {
    setError('');
    setCart((prev) =>
      prev
        .map((i) => {
          if (i.uid !== uid) return i;
          const nextQty = i.quantity + delta;
          if (delta > 0 && !s.allowNegativeStock && nextQty > i.stock) {
            setError(`موجودی «${i.name}» تنها ${toPersianDigits(i.stock)} ${i.unit} است.`);
            return i;
          }
          return { ...i, quantity: nextQty };
        })
        .filter((i) => i.quantity > 0)
    );
  };

  const setExactQty = (uid: string, rawVal: string) => {
    const qty = Math.max(0, Number(rawVal) || 0);
    if (qty === 0) {
      setCart((prev) => prev.filter((i) => i.uid !== uid));
      return;
    }
    setCart((prev) =>
      prev.map((i) => {
        if (i.uid !== uid) return i;
        if (!s.allowNegativeStock && qty > i.stock) {
          setError(`حداکثر موجودی «${i.name}»: ${toPersianDigits(i.stock)} ${i.unit}`);
          return { ...i, quantity: i.stock };
        }
        return { ...i, quantity: qty };
      })
    );
  };

  const toggleModifierChip = (uid: string, chip: string) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.uid !== uid) return item;
        const parts = (item.note ?? '')
          .split('،')
          .map((p) => p.trim())
          .filter(Boolean);
        const exists = parts.includes(chip);
        const nextParts = exists ? parts.filter((p) => p !== chip) : [...parts, chip];
        return { ...item, note: nextParts.join('، ') };
      })
    );
  };

  const handleQuickCreateCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    setQcError('');
    if (!qcName.trim()) {
      setQcError('نام مشتری الزامی است.');
      return;
    }
    const created = addContact({
      name: qcName.trim(),
      role: 'buyer',
      phone: qcPhone.trim(),
      address: qcAddress.trim() || undefined,
      openingBalance: 0,
    });
    if (!created) {
      setQcError('خطا در تعریف مشتری.');
      return;
    }
    setContactId(created.id);
    if (created.phone) setDeliveryPhone(created.phone);
    if (created.address) setDeliveryAddress(created.address);
    setQcName('');
    setQcPhone('');
    setQcAddress('');
    setQuickCustomerOpen(false);
    setCustomerDropdownOpen(false);
    notify(`مشتری «${created.name}» تعریف و انتخاب شد.`, 'success');
  };

  // Reservations handlers
  const handleAddReservation = (
    data: Omit<RestaurantReservation, 'id' | 'status' | 'createdAt'>
  ) => {
    const newRes: RestaurantReservation = {
      ...data,
      id: `res-${Date.now()}`,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setReservations((prev) => [newRes, ...prev]);
    notify(`میز ${toPersianDigits(data.tableNumber)} برای «${data.customerName}» رزرو شد.`, 'success');
  };

  const handleSeatReservation = (res: RestaurantReservation) => {
    setReservations((prev) =>
      prev.map((r) => (r.id === res.id ? { ...r, status: 'seated' } : r))
    );
    resetCurrentForm('dine_in', res.tableNumber);
    setGuestCount(res.guestCount);
    setOrderDate(res.date);
    setOrderNote(`مهمان رزرو شده: ${res.customerName}${res.notes ? ` — ${res.notes}` : ''}`);
    if (res.phone) setDeliveryPhone(res.phone);
    const matchedContact = state.contacts.find(
      (c) => c.phone && res.phone && c.phone.includes(res.phone.replace(/^0/, ''))
    );
    if (matchedContact) setContactId(matchedContact.id);
    setReservationsOpen(false);
    notify(`مهمان رزرو «${res.customerName}» روی میز ${toPersianDigits(res.tableNumber)} پذیرش شد.`, 'success');
  };

  const handleOpenSettlement = () => {
    setError('');
    if (!contactId) {
      setError('لطفاً مشتری را انتخاب کنید.');
      return;
    }
    if (cart.length === 0) {
      setError('حداقل یک آیتم از منو به سفارش اضافه کنید.');
      return;
    }
    setSettlementError('');
    setPendingDraft({
      invoiceType: 'sale',
      date: orderDate,
      contactId,
      contactName: selectedContact?.name ?? 'مشتری',
      itemCount: cart.reduce((sum, i) => sum + i.quantity, 0),
      subtotal: totals.subtotal,
      discount: totals.invDiscount,
      taxPercent: totals.taxPercent,
      taxAmount: totals.taxAmount,
      serviceFee: totals.serviceFee,
      hourlyFee: totals.hourlyFee,
      packagingFee: totals.packagingFee,
      deliveryFee: totals.deliveryFee,
      totalAmount: totals.total,
      initialSettlementMode: s.defaultSaleSettlement === 'credit' ? 'credit' : 'full',
      initialPaymentMethod: 'pos',
      initialPaidAmount: s.defaultSaleSettlement === 'credit' ? 0 : totals.total,
    });
    setSettlementModalOpen(true);
  };

  const handleConfirmSettlementAndSave = (payload: {
    settlementLines: InvoiceSettlementLine[];
    primaryPaymentMethod: PaymentMethod;
    totalPaid: number;
  }) => {
    setSettlementError('');

    const assignedPickup =
      activePickupNumber ??
      (s.restaurantPickupCalloutEnabled !== false && orderType !== 'dine_in'
        ? nextPickupNumber(s)
        : undefined);

    const itemNotes = cart
      .filter((i) => i.note?.trim())
      .map((i) => `${i.name}: ${i.note?.trim()}`)
      .join(' | ');

    const metaParts: string[] = [];
    if (assignedPickup) metaParts.push(`نوبت تحویل: ${assignedPickup}`);
    if (orderType === 'dine_in') {
      metaParts.push(`میز ${toPersianDigits(tableNumber)}`);
      if (guestCount > 0) metaParts.push(`${toPersianDigits(guestCount)} نفر`);
      if (waiterName.trim()) metaParts.push(`گارسون: ${waiterName.trim()}`);
      if (hourlyStats.fee > 0) {
        metaParts.push(`زمان اضافه: ${toPersianDigits(hourlyStats.extraMinutes)} دقیقه`);
      }
    } else if (orderType === 'takeaway') {
      metaParts.push('بیرون‌بر');
      if (deliveryPhone.trim()) metaParts.push(`تماس: ${toPersianDigits(deliveryPhone.trim())}`);
    } else {
      metaParts.push('پیک / دلیوری');
      if (courierName.trim()) metaParts.push(`پیک: ${courierName.trim()}`);
      if (deliveryPhone.trim()) metaParts.push(`تماس: ${toPersianDigits(deliveryPhone.trim())}`);
      if (deliveryAddress.trim()) metaParts.push(`نشانی: ${deliveryAddress.trim()}`);
    }

    const combinedNote = [metaParts.join(' · '), orderNote.trim(), itemNotes]
      .filter(Boolean)
      .join(' — ');

    const res = createInvoice({
      type: 'sale',
      date: orderDate,
      contactId,
      items: cart.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: i.price,
        lineDiscount: Math.max(0, i.lineDiscount || 0),
      })),
      discount: totals.invDiscount,
      taxPercent: totals.taxPercent,
      serviceFee: totals.serviceFee,
      hourlyFee: totals.hourlyFee,
      packagingFee: totals.packagingFee,
      deliveryFee: totals.deliveryFee,
      guestCount: orderType === 'dine_in' ? guestCount : undefined,
      waiterName: orderType === 'dine_in' ? waiterName : undefined,
      pickupNumber: assignedPickup,
      paidAmount: payload.totalPaid,
      paymentMethod: payload.primaryPaymentMethod,
      settlementLines: payload.settlementLines,
      screenMode: 'restaurant',
      orderType,
      tableNumber: orderType === 'dine_in' ? tableNumber : undefined,
      notes: combinedNote || undefined,
    });

    if (!res.ok) {
      setSettlementError(res.error ?? 'خطا در ثبت سفارش و صدور سند حسابداری.');
      return;
    }

    // Add finalized order to pickup callout queue if not already there
    if (
      assignedPickup &&
      s.restaurantPickupCalloutEnabled !== false &&
      !pickupOrders.some((o) => o.pickupNumber === assignedPickup)
    ) {
      setPickupOrders((prev) => [
        {
          id: `pk-${Date.now()}`,
          pickupNumber: assignedPickup,
          invoiceNumber: res.invoice?.invoiceNumber,
          orderType,
          customerName: selectedContact?.name ?? 'مشتری',
          phone: deliveryPhone || selectedContact?.phone,
          itemsSummary: cart.map((i) => `${toPersianDigits(i.quantity)}× ${i.name}`).join('، '),
          status: 'preparing',
          createdAt: new Date().toISOString(),
          announcedCount: 0,
        },
        ...prev,
      ]);
    }

    // Clear parked order / table
    const orderIdToRemove =
      activeOrderId ??
      (orderType === 'dine_in' ? openTableOrdersMap.get(tableNumber)?.id ?? null : null);
    if (orderIdToRemove) {
      setParkedOrders((prev) => prev.filter((o) => o.id !== orderIdToRemove));
    }

    setSettlementModalOpen(false);
    setPendingDraft(null);
    if (res.invoice) onSuccess(res.invoice);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        settlementModalOpen ||
        slipModalOpen ||
        quickCustomerOpen ||
        reservationsOpen ||
        callerIdOpen ||
        pickupBoardOpen
      ) {
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        setShowTableMap((v) => !v);
      } else if (e.key === 'F8') {
        e.preventDefault();
        if (cart.length > 0) {
          setSlipInitialTab(pendingRevisionChanges.length > 0 ? 'revision' : 'kitchen');
          setSlipModalOpen(true);
        }
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleOpenSettlement();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cart,
    contactId,
    totals,
    pendingRevisionChanges.length,
    settlementModalOpen,
    slipModalOpen,
    quickCustomerOpen,
    reservationsOpen,
    callerIdOpen,
    pickupBoardOpen,
  ]);

  const totalItemsQty = useMemo(() => cart.reduce((sum, i) => sum + i.quantity, 0), [cart]);

  const slipItems: KitchenSlipItem[] = useMemo(
    () =>
      cart.map((i) => ({
        uid: i.uid,
        name: i.name,
        category: state.products.find((p) => p.id === i.productId)?.category,
        unit: i.unit,
        quantity: i.quantity,
        price: i.price,
        lineDiscount: i.lineDiscount,
        note: i.note,
      })),
    [cart, state.products]
  );

  const activeOrderLabel =
    orderType === 'dine_in'
      ? `میز ${toPersianDigits(tableNumber)}`
      : orderType === 'takeaway'
        ? activePickupNumber
          ? `بیرون‌بر (${activePickupNumber})`
          : 'بیرون‌بر'
        : activePickupNumber
          ? `پیک (${activePickupNumber})`
          : 'پیک';

  const serviceMode = s.restaurantServiceMode ?? 'percent';
  const serviceLabel =
    serviceMode === 'fixed'
      ? 'حق سرویس (ثابت):'
      : serviceMode === 'per_guest'
        ? `حق سرویس (${toPersianDigits(guestCount)} نفر):`
        : 'حق سرویس سالن (٪):';

  return (
    <div className="space-y-3.5">
      {error && (
        <div className="flex items-center justify-between gap-3 p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-red-500 hover:text-red-800">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ─── Unsent Revision Alert Banner ─── */}
      {s.restaurantAutoRevisionSlip !== false && pendingRevisionChanges.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-amber-50 border border-amber-300 rounded-xl text-xs">
          <div className="flex items-center gap-2 text-amber-900 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              این سفارش پس از آخرین ارسال تغییر کرده است ({toPersianDigits(pendingRevisionChanges.length)} مورد تغییر). فاکتور اصلاحی برای آشپزخانه و کانتر آماده ارسال است.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setSlipInitialTab('revision');
              setSlipModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shrink-0"
          >
            <ChefHat className="w-3.5 h-3.5" />
            <span>مشاهده و ارسال فاکتور اصلاحی</span>
          </button>
        </div>
      )}

      {/* ─── Top Restaurant Command Bar ─── */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Order Type Switch */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
              {(
                [
                  ['dine_in', 'سرو در سالن', UtensilsCrossed],
                  ['takeaway', 'بیرون‌بر', ShoppingBag],
                  ['delivery', 'پیک / دلیوری', Bike],
                ] as const
              ).map(([key, label, Icon]) => {
                const active = orderType === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setOrderType(key);
                      setTransferMode(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setShowTableMap((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                showTableMap
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>میزها</span>
              {parkedOrders.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-bold rounded tabular-nums ${
                    showTableMap ? 'bg-amber-400 text-slate-900' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {toPersianDigits(parkedOrders.length)}
                </span>
              )}
            </button>
          </div>

          {/* Operational Action Pills: Reservations, Caller ID, Pickup Callout */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setReservePrefill(undefined);
                setReservationsOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>رزرو میز</span>
              {pendingReservationsCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] bg-indigo-200 text-indigo-900 rounded tabular-nums">
                  {toPersianDigits(pendingReservationsCount)}
                </span>
              )}
            </button>

            {s.restaurantCallerIdEnabled !== false && (
              <button
                type="button"
                onClick={() => setCallerIdOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <PhoneIncoming className="w-3.5 h-3.5" />
                <span>کالر آی‌دی</span>
              </button>
            )}

            {s.restaurantPickupCalloutEnabled !== false && (
              <button
                type="button"
                onClick={() => setPickupBoardOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>اعلام نوبت تحویل</span>
                {activePickupCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] bg-emerald-200 text-emerald-900 rounded tabular-nums">
                    {toPersianDigits(activePickupCount)}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Second slim bar: Table / Guest / Hourly Timer / Jalali Date */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
          <div className="flex flex-wrap items-center gap-2.5">
            {orderType === 'dine_in' && (
              <>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-600">میز:</span>
                  <select
                    value={tableNumber}
                    onChange={(e) => handleSelectTable(Number(e.target.value))}
                    className="px-2.5 py-1 text-xs font-bold bg-white border border-slate-300 rounded-lg tabular-nums"
                  >
                    {Array.from({ length: tableCount }, (_, idx) => idx + 1).map((num) => {
                      const busy = openTableOrdersMap.has(num);
                      const reserved = pendingReservationsByTable.has(num);
                      return (
                        <option key={num} value={num}>
                          میز {toPersianDigits(num)}{' '}
                          {busy ? '(باز)' : reserved ? '(رزرو)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="flex items-center gap-1 bg-white border border-slate-300 rounded-lg px-2 py-1">
                  <Users className="w-3.5 h-3.5 text-slate-400 ml-0.5" />
                  <button
                    type="button"
                    onClick={() => setGuestCount((g) => Math.max(1, g - 1))}
                    className="w-5 h-5 flex items-center justify-center text-slate-500 hover:text-slate-900 rounded"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="px-1.5 text-xs font-bold tabular-nums">
                    {toPersianDigits(guestCount)} نفر
                  </span>
                  <button
                    type="button"
                    onClick={() => setGuestCount((g) => Math.min(40, g + 1))}
                    className="w-5 h-5 flex items-center justify-center text-slate-500 hover:text-slate-900 rounded"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>

                {s.restaurantHourlyEnabled && (
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-[11px] font-semibold text-slate-700 cursor-pointer tabular-nums">
                    <input
                      type="checkbox"
                      checked={hourlyChargeEnabled}
                      onChange={(e) => setHourlyChargeEnabled(e.target.checked)}
                      className="w-3.5 h-3.5 rounded text-teal-700"
                    />
                    <Clock className="w-3.5 h-3.5 text-teal-700" />
                    <span>
                      حضور: {toPersianDigits(hourlyStats.elapsedMinutes)} دق
                      {hourlyStats.extraMinutes > 0 && hourlyChargeEnabled
                        ? ` (+${toPersianDigits(hourlyStats.extraMinutes)} دق اضافه)`
                        : ` / پایه ${toPersianDigits(s.restaurantBaseMinutes ?? 60)} دق`}
                    </span>
                  </label>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <LiveClockBadge variant="inline" label="ساعت" className="py-1.5" />
            <div className="w-36">
              <JalaliDatePicker value={orderDate} onChange={setOrderDate} align="left" />
            </div>
            <div className="hidden xl:flex items-center gap-1 text-[10px] text-slate-500 tabular-nums border-r border-slate-200 pr-2">
              <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded">F2</kbd>
              <span>جستجو</span>
              <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded">F4</kbd>
              <span>میز</span>
              <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded">F8</kbd>
              <span>فیش</span>
              <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded">F9</kbd>
              <span>تسویه</span>
            </div>
          </div>
        </div>
      </div>

      {/* ─── Interactive Table Map & Reservations Drawer ─── */}
      {showTableMap && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="flex items-center gap-3 text-xs">
              <span className="font-bold text-slate-900">
                نقشه سالن ({toPersianDigits(tableCount)} میز)
              </span>
              <span className="text-slate-500 tabular-nums">
                باز: <strong className="text-amber-700">{toPersianDigits(openTableOrdersMap.size)}</strong> ·
                رزرو: <strong className="text-indigo-700">{toPersianDigits(pendingReservationsByTable.size)}</strong> ·
                آزاد: <strong className="text-emerald-700">{toPersianDigits(Math.max(0, tableCount - openTableOrdersMap.size))}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              {orderType === 'dine_in' && cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTransferMode((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors ${
                    transferMode
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>{transferMode ? 'میز مقصد خالی را انتخاب کنید' : 'جابجایی میز فعلی'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowTableMap(false);
                  setTransferMode(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-800 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
            {Array.from({ length: tableCount }, (_, idx) => idx + 1).map((num) => {
              const openOrder = openTableOrdersMap.get(num);
              const reserved = pendingReservationsByTable.get(num);
              const isSelected = orderType === 'dine_in' && tableNumber === num;
              const openHourly =
                openOrder && s.restaurantHourlyEnabled && openOrder.hourlyChargeEnabled
                  ? computeHourlyOvertime({
                      startedAt: openOrder.startedAt || openOrder.updatedAt,
                      enabled: true,
                      baseMinutes: s.restaurantBaseMinutes ?? 60,
                      hourlyRate: s.restaurantHourlyRate ?? 0,
                      roundMode: s.restaurantHourlyRoundMode ?? 'half_hour',
                      nowMs,
                    }).fee
                  : 0;
              const openTotal = openOrder
                ? computeTotals(openOrder.items, {
                    oType: openOrder.orderType,
                    guests: openOrder.guestCount,
                    dMode: openOrder.discountMode,
                    dVal: openOrder.discountValue,
                    srvPctStr: openOrder.servicePercentOverride ?? String(s.restaurantServicePercent ?? 10),
                    pkgFeeStr: openOrder.packagingFee,
                    delFeeStr: openOrder.deliveryFee,
                    hourlyFeeAmt: openHourly,
                  }).total
                : 0;

              return (
                <div
                  key={num}
                  className={`relative rounded-xl border p-2.5 transition-all text-right ${
                    isSelected
                      ? 'border-teal-700 ring-2 ring-teal-700/15 bg-teal-50/50'
                      : openOrder
                        ? 'border-amber-300 bg-amber-50/60 hover:border-amber-400'
                        : reserved
                          ? 'border-indigo-300 bg-indigo-50/50 hover:border-indigo-400'
                          : 'border-dashed border-slate-300 bg-white hover:border-teal-500 hover:bg-slate-50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectTable(num)}
                    className="w-full text-right space-y-1"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-extrabold text-slate-900 tabular-nums">
                        میز {toPersianDigits(num)}
                      </span>
                      <span
                        className={`text-[10px] font-semibold ${
                          openOrder
                            ? 'text-amber-800'
                            : reserved
                              ? 'text-indigo-800'
                              : 'text-emerald-700'
                        }`}
                      >
                        {openOrder ? 'مشغول' : reserved ? 'رزرو' : 'آزاد'}
                      </span>
                    </div>
                    {openOrder ? (
                      <>
                        <div className="text-[11px] font-bold text-slate-900 tabular-nums truncate">
                          {formatToman(openTotal)}
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-slate-600 tabular-nums">
                          <span>
                            {toPersianDigits(openOrder.items.reduce((a, b) => a + b.quantity, 0))} قلم
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="w-2.5 h-2.5" />
                            {formatElapsedMinutes(openOrder.startedAt || openOrder.updatedAt, nowMs)}
                          </span>
                        </div>
                      </>
                    ) : reserved ? (
                      <>
                        <div className="text-[10px] font-bold text-indigo-900 truncate">
                          {reserved.customerName}
                        </div>
                        <div className="text-[10px] text-indigo-700 tabular-nums">
                          ساعت {toPersianDigits(reserved.time)} · {toPersianDigits(reserved.guestCount)} نفر
                        </div>
                      </>
                    ) : (
                      <div className="text-[10px] text-slate-400 pt-2">ثبت سفارش جدید</div>
                    )}
                  </button>
                  {openOrder && !transferMode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteParkedOrder(openOrder.id);
                      }}
                      className="mt-1.5 w-full py-0.5 text-[10px] font-medium text-red-700 hover:bg-red-100 rounded border border-transparent hover:border-red-200"
                    >
                      آزادسازی میز
                    </button>
                  )}
                  {!openOrder && reserved && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSeatReservation(reserved);
                      }}
                      className="mt-1.5 w-full py-0.5 text-[10px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded"
                    >
                      پذیرش مهمان
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {nonTableParkedOrders.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-xs font-bold text-slate-800">
                سفارش‌های پارک‌شده بیرون‌بر و پیک ({toPersianDigits(nonTableParkedOrders.length)})
              </div>
              <div className="flex flex-wrap gap-2">
                {nonTableParkedOrders.map((o) => {
                  const total = computeTotals(o.items, {
                    oType: o.orderType,
                    guests: o.guestCount,
                    dMode: o.discountMode,
                    dVal: o.discountValue,
                    srvPctStr: o.servicePercentOverride ?? String(s.restaurantServicePercent ?? 10),
                    pkgFeeStr: o.packagingFee,
                    delFeeStr: o.deliveryFee,
                    hourlyFeeAmt: 0,
                  }).total;
                  return (
                    <div
                      key={o.id}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs ${
                        activeOrderId === o.id
                          ? 'bg-teal-50 border-teal-600 text-teal-900'
                          : 'bg-slate-50 border-slate-200 text-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          loadOrderIntoEditor(o);
                          setShowTableMap(false);
                        }}
                        className="font-semibold hover:text-teal-700 tabular-nums"
                      >
                        {o.label}
                        {o.pickupNumber ? ` [${o.pickupNumber}]` : ''} — {formatToman(total)}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteParkedOrder(o.id)}
                        className="text-slate-400 hover:text-red-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── Contextual Customer & Delivery Strip ─── */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 bg-white border border-slate-200 rounded-xl p-3">
        <div className="md:col-span-5 relative" ref={customerBoxRef}>
          <div className="flex items-center gap-1.5">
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
                placeholder="جستجوی مشتری (نام، کد، موبایل)..."
                className="w-full pr-8 pl-3 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
            <button
              type="button"
              onClick={() => setQuickCustomerOpen(true)}
              title="تعریف سریع مشتری جدید"
              aria-label="تعریف سریع مشتری جدید"
              className="p-2 text-teal-700 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors shrink-0"
            >
              <UserPlus className="w-4 h-4" />
            </button>
          </div>

          {customerDropdownOpen && (
            <div className="absolute z-30 top-full mt-1 right-0 left-0 max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg divide-y divide-slate-100">
              {filteredBuyers.length === 0 ? (
                <div className="p-3 text-xs text-slate-500 text-center">مشتری مطابق جستجو یافت نشد.</div>
              ) : (
                filteredBuyers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setContactId(c.id);
                      setDeliveryPhone(c.phone || '');
                      setDeliveryAddress(c.address || '');
                      setCustomerDropdownOpen(false);
                      setCustomerSearch('');
                    }}
                    className={`w-full px-3 py-2 text-right hover:bg-teal-50 transition-colors flex items-center justify-between gap-2 ${
                      c.id === contactId ? 'bg-teal-50/70' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{c.name}</div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        کد: {c.code}
                        {c.phone ? ` · ${toPersianDigits(c.phone)}` : ''}
                      </div>
                    </div>
                    {c.id === contactId && <Check className="w-3.5 h-3.5 text-teal-700 shrink-0" />}
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {orderType === 'dine_in' && (
          <>
            <div className="md:col-span-4">
              <input
                type="text"
                value={waiterName}
                onChange={(e) => setWaiterName(e.target.value)}
                placeholder="نام گارسون / سفارش‌گیر (اختیاری)"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
            <div className="md:col-span-3 flex items-center justify-end gap-2 text-[11px] text-slate-500 tabular-nums px-1">
              <span>تلفن مشتری:</span>
              <span className="font-semibold text-slate-800">
                {selectedContact?.phone ? toPersianDigits(selectedContact.phone) : 'ثبت نشده'}
              </span>
            </div>
          </>
        )}

        {orderType === 'takeaway' && (
          <>
            <div className="md:col-span-4">
              <input
                type="text"
                dir="ltr"
                value={deliveryPhone}
                onChange={(e) => setDeliveryPhone(e.target.value)}
                placeholder="شماره تماس جهت اعلام آماده شدن سفارش"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
            <div className="md:col-span-3 flex items-center justify-end text-[11px] text-teal-800 font-semibold px-1 tabular-nums">
              {activePickupNumber
                ? `نوبت تحویل: ${activePickupNumber}`
                : 'شماره نوبت تحویل هنگام ارسال/ثبت صادر می‌شود'}
            </div>
          </>
        )}

        {orderType === 'delivery' && (
          <>
            <div className="md:col-span-2">
              <input
                type="text"
                dir="ltr"
                value={deliveryPhone}
                onChange={(e) => setDeliveryPhone(e.target.value)}
                placeholder="تلفن گیرنده"
                className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
            <div className="md:col-span-2">
              <input
                type="text"
                value={courierName}
                onChange={(e) => setCourierName(e.target.value)}
                placeholder="نام پیک"
                className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
            <div className="md:col-span-3">
              <input
                type="text"
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="نشانی دقیق تحویل..."
                className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
          </>
        )}
      </div>

      {/* ─── Main Split Workspace: Menu Grid (Right) + Live Ticket (Left) ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Menu Picker */}
        <div className="lg:col-span-7 space-y-3">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    const raw = search.trim();
                    if (!raw) return;
                    e.preventDefault();
                    const code = normalizeDigits(raw);
                    const exact = state.products.find(
                      (p) =>
                        p.isActive !== false &&
                        (normalizeDigits(p.barcode) === code ||
                          normalizeDigits(p.sku) === code ||
                          (p.alternateBarcodes ?? []).some(
                            (alt) => normalizeDigits(alt) === code
                          ))
                    );
                    if (exact) {
                      addProduct(exact);
                      setSearch('');
                      return;
                    }
                    if (filteredProducts.length === 1) {
                      addProduct(filteredProducts[0]);
                      setSearch('');
                      return;
                    }
                    if (filteredProducts.length === 0) {
                      setUnknownBarcode(raw);
                    }
                  }}
                  placeholder="جستجوی سریع منو با نام، کد کالا یا بارکد... (F2)"
                  className="w-full pr-9 pl-9 py-2.5 text-xs font-medium bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/10"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreateInitialBarcode('');
                  setProductEditorOpen(true);
                }}
                title="ایجاد کالا / آیتم جدید منو"
                aria-label="ایجاد کالا"
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                <PackagePlus className="w-4 h-4" />
                <span className="hidden sm:inline">ایجاد کالا</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {categoriesWithCounts.map((cat) => {
                const active = selectedCategory === cat.name;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => setSelectedCategory(cat.name)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {cat.name}{' '}
                    <span className={active ? 'text-slate-300' : 'text-slate-400'}>
                      ({toPersianDigits(cat.count)})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Menu Cards with Food Photos */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[540px] overflow-y-auto pl-1">
            {filteredProducts.length === 0 ? (
              <div className="col-span-full py-16 text-center text-xs text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-xl">
                آیتمی در منو با این جستجو یا دسته‌بندی یافت نشد.
              </div>
            ) : (
              filteredProducts.map((prod) => {
                const outOfStock = !s.allowNegativeStock && prod.stock <= 0;
                const lowStock = prod.stock > 0 && prod.stock <= (prod.minStock || 5);
                const cartItem = cart.find((c) => c.productId === prod.id);
                const qtyInCart = cartItem?.quantity ?? 0;

                return (
                  <div
                    key={prod.id}
                    className={`group relative rounded-xl border overflow-hidden transition-all flex flex-col justify-between ${
                      outOfStock
                        ? 'bg-slate-50 border-slate-200 opacity-55'
                        : qtyInCart > 0
                          ? 'bg-teal-50/70 border-teal-600 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-teal-500 hover:bg-slate-50/60'
                    }`}
                  >
                    {/* Food Photo Header */}
                    {showProductImages && (
                      <div className="relative h-24 bg-slate-100 border-b border-slate-200/70 overflow-hidden">
                        <button
                          type="button"
                          disabled={outOfStock}
                          onClick={() => addProduct(prod)}
                          className="w-full h-full flex items-center justify-center"
                        >
                          {prod.imageUrl ? (
                            <img
                              src={prod.imageUrl}
                              alt={prod.name}
                              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                            />
                          ) : (
                            <UtensilsCrossed className="w-6 h-6 text-slate-300" />
                          )}
                        </button>
                        {qtyInCart > 0 && (
                          <span className="absolute top-1.5 right-1.5 px-2 py-0.5 text-[11px] font-bold text-white bg-teal-700 rounded-md shadow tabular-nums">
                            {toPersianDigits(qtyInCart)}×
                          </span>
                        )}
                        <label
                          title="قرار دادن / تغییر عکس غذا"
                          className="absolute bottom-1.5 left-1.5 p-1.5 rounded-md bg-white/90 text-slate-600 hover:text-teal-800 hover:bg-white shadow-xs border border-slate-200/70 cursor-pointer opacity-80 group-hover:opacity-100 transition-opacity"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void handleQuickPhotoUpload(prod.id, file);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    )}

                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                      <button
                        type="button"
                        disabled={outOfStock}
                        onClick={() => addProduct(prod)}
                        className={`text-right space-y-1 flex-1 ${
                          outOfStock ? 'cursor-not-allowed' : 'cursor-pointer'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="text-xs font-bold text-slate-900 line-clamp-2 leading-5">
                            {prod.name}
                          </div>
                          {!showProductImages && qtyInCart > 0 && (
                            <span className="px-1.5 py-0.5 text-[11px] font-bold text-white bg-teal-700 rounded-md tabular-nums shrink-0">
                              {toPersianDigits(qtyInCart)}×
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-1 text-[10px]">
                          <span className="text-slate-400 truncate">{prod.category || prod.sku}</span>
                          <span
                            className={`tabular-nums shrink-0 font-medium ${
                              outOfStock
                                ? 'text-red-600'
                                : lowStock
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {outOfStock ? 'ناموجود' : `موجودی: ${toPersianDigits(prod.stock)}`}
                          </span>
                        </div>
                      </button>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span className="text-xs font-extrabold text-teal-800 tabular-nums">
                          {formatToman(prod.salePrice)}
                        </span>
                        {qtyInCart > 0 && cartItem ? (
                          <div className="inline-flex items-center gap-0.5 bg-white border border-teal-200 rounded-md p-0.5">
                            <button
                              type="button"
                              onClick={() => updateQty(cartItem.uid, -1)}
                              className="w-5 h-5 flex items-center justify-center rounded hover:bg-slate-100 text-slate-700"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => updateQty(cartItem.uid, 1)}
                              className="w-5 h-5 flex items-center justify-center rounded hover:bg-teal-50 text-teal-800"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400">{prod.unit}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* ─── Live Order Ticket Panel ─── */}
        <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-extrabold text-slate-900 truncate">
                فیش سفارش · {activeOrderLabel}
              </span>
              {lastSentSnapshot && (
                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                  ارسال‌شده
                </span>
              )}
              {pendingRevisionChanges.length > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-200 text-amber-900 rounded tabular-nums">
                  {toPersianDigits(pendingRevisionChanges.length)} تغییر
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                {toPersianDigits(totalItemsQty)} قلم
              </span>
              {cart.length > 0 &&
                (confirmClearTicket ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => resetCurrentForm()}
                      className="px-2 py-0.5 text-[10px] font-bold text-white bg-red-600 rounded hover:bg-red-700"
                    >
                      تأیید
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearTicket(false)}
                      className="px-1.5 py-0.5 text-[10px] text-slate-600"
                    >
                      لغو
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearTicket(true)}
                    title="خالی کردن فیش"
                    className="p-1 text-slate-400 hover:text-red-700 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                ))}
            </div>
          </div>

          {/* Ticket Line Items */}
          <div className="max-h-[260px] overflow-y-auto space-y-2 pl-0.5">
            {cart.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg bg-white/60">
                برای شروع سفارش، روی آیتم‌های منو کلیک کنید.
              </div>
            ) : (
              cart.map((item) => {
                const lineTotal = Math.max(
                  0,
                  item.price * item.quantity - Math.max(0, item.lineDiscount || 0)
                );
                const isExpanded = autoExpandNotes || expandedNoteUid === item.uid;

                return (
                  <div
                    key={item.uid}
                    className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900 truncate">{item.name}</div>
                        <div className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                          {formatToman(item.price)} × {toPersianDigits(item.quantity)} ={' '}
                          <strong className="text-slate-800">{formatToman(lineTotal)}</strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateQty(item.uid, -1)}
                          className="w-6 h-6 flex items-center justify-center rounded border border-slate-200 hover:bg-slate-100"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) => setExactQty(item.uid, e.target.value)}
                          className="w-9 h-6 text-center text-xs font-bold border border-slate-200 rounded tabular-nums focus:outline-none focus:border-teal-700"
                        />
                        <button
                          type="button"
                          onClick={() => updateQty(item.uid, 1)}
                          className="w-6 h-6 flex items-center justify-center rounded border border-slate-200 hover:bg-slate-100"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setCart((prev) => prev.filter((c) => c.uid !== item.uid))}
                          className="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-red-700 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={item.note ?? ''}
                        onChange={(e) =>
                          setCart((prev) =>
                            prev.map((c) =>
                              c.uid === item.uid ? { ...c, note: e.target.value } : c
                            )
                          )
                        }
                        placeholder="توضیح آشپزخانه برای این غذا..."
                        className="flex-1 min-w-0 px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded focus:outline-none focus:bg-white focus:border-teal-700"
                      />
                      {!autoExpandNotes && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedNoteUid((prev) => (prev === item.uid ? null : item.uid))
                          }
                          className={`px-2 py-1 text-[10px] font-semibold rounded border shrink-0 transition-colors ${
                            isExpanded
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          برچسب‌ها
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="pt-1.5 border-t border-slate-100 space-y-2">
                        <div className="flex flex-wrap gap-1">
                          {kitchenNotePresets.map((chip) => {
                            const selected = (item.note ?? '')
                              .split('،')
                              .map((p) => p.trim())
                              .includes(chip);
                            return (
                              <button
                                key={chip}
                                type="button"
                                onClick={() => toggleModifierChip(item.uid, chip)}
                                className={`px-2 py-0.5 text-[10px] font-medium rounded border transition-colors ${
                                  selected
                                    ? 'bg-teal-700 text-white border-teal-700'
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                {chip}
                              </button>
                            );
                          })}
                        </div>
                        {s.allowLineDiscount !== false && (
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-slate-500">تخفیف ردیف (تومان):</span>
                            <input
                              type="number"
                              min={0}
                              value={item.lineDiscount || ''}
                              placeholder="۰"
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                setCart((prev) =>
                                  prev.map((c) =>
                                    c.uid === item.uid
                                      ? { ...c, lineDiscount: Math.min(c.price * c.quantity, val) }
                                      : c
                                  )
                                );
                              }}
                              className="w-24 px-2 py-0.5 text-left text-[11px] border border-slate-300 rounded tabular-nums"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Totals & Adjustable Fees */}
          <div className="space-y-1.5 text-xs pt-2.5 border-t border-slate-200">
            <div className="flex justify-between text-slate-600">
              <span>جمع اقلام سفارش:</span>
              <span className="tabular-nums font-medium">{formatToman(totals.subtotal)}</span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-600">تخفیف:</span>
                <div className="inline-flex rounded border border-slate-200 bg-white overflow-hidden text-[10px]">
                  <button
                    type="button"
                    onClick={() => setDiscountMode('amount')}
                    className={`px-1.5 py-0.5 font-semibold ${
                      discountMode === 'amount' ? 'bg-slate-900 text-white' : 'text-slate-600'
                    }`}
                  >
                    تومان
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscountMode('percent')}
                    className={`px-1.5 py-0.5 font-semibold ${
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
                max={discountMode === 'percent' ? 100 : undefined}
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                className="w-28 px-2 py-1 text-left text-xs bg-white border border-slate-300 rounded tabular-nums"
              />
            </div>

            {s.restaurantServiceEnabled !== false &&
              ((s.restaurantServiceApplyTo ?? 'dine_in') === 'all' || orderType === 'dine_in') && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">{serviceLabel}</span>
                  {serviceMode === 'percent' ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={servicePercentOverride}
                        onChange={(e) => setServicePercentOverride(e.target.value)}
                        className="w-16 px-2 py-1 text-left text-xs bg-white border border-slate-300 rounded tabular-nums"
                      />
                      <span className="text-[11px] text-slate-500 tabular-nums w-20 text-left">
                        {formatToman(totals.serviceFee).replace(' تومان', '')}
                      </span>
                    </div>
                  ) : (
                    <span className="tabular-nums font-medium">{formatToman(totals.serviceFee)}</span>
                  )}
                </div>
              )}

            {totals.hourlyFee > 0 && (
              <div className="flex justify-between text-amber-800 font-semibold">
                <span>
                  هزینه ساعت اضافه ({toPersianDigits(hourlyStats.extraMinutes)} دق اضافه):
                </span>
                <span className="tabular-nums">{formatToman(totals.hourlyFee)}</span>
              </div>
            )}

            {orderType !== 'dine_in' && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">هزینه بسته‌بندی (تومان):</span>
                <input
                  type="number"
                  min={0}
                  value={packagingFee}
                  onChange={(e) => setPackagingFee(e.target.value)}
                  className="w-28 px-2 py-1 text-left text-xs bg-white border border-slate-300 rounded tabular-nums"
                />
              </div>
            )}

            {orderType === 'delivery' && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">هزینه پیک (تومان):</span>
                <input
                  type="number"
                  min={0}
                  value={deliveryFee}
                  onChange={(e) => setDeliveryFee(e.target.value)}
                  className="w-28 px-2 py-1 text-left text-xs bg-white border border-slate-300 rounded tabular-nums"
                />
              </div>
            )}

            {totals.taxPercent > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>مالیات ({toPersianDigits(totals.taxPercent)}٪):</span>
                <span className="tabular-nums">{formatToman(totals.taxAmount)}</span>
              </div>
            )}

            <div className="flex justify-between items-center pt-2.5 mt-1 border-t border-slate-300">
              <span className="text-sm font-bold text-slate-900">مبلغ قابل پرداخت:</span>
              <span className="text-base font-extrabold text-teal-800 tabular-nums">
                {formatToman(totals.total)}
              </span>
            </div>
          </div>

          <input
            type="text"
            value={orderNote}
            onChange={(e) => setOrderNote(e.target.value)}
            placeholder="یادداشت کلی سفارش (مثلاً: ساعت تحویل، فاکتور جدا...)"
            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
          />

          {/* Ticket Actions */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={handleParkCurrentOrder}
              disabled={cart.length === 0}
              className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 disabled:opacity-45 rounded-lg transition-colors"
            >
              <PauseCircle className="w-3.5 h-3.5" />
              <span>{orderType === 'dine_in' ? 'پارک روی میز' : 'ذخیره موقت'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSlipInitialTab(pendingRevisionChanges.length > 0 ? 'revision' : 'kitchen');
                setSlipModalOpen(true);
              }}
              disabled={cart.length === 0}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border disabled:opacity-45 transition-colors ${
                pendingRevisionChanges.length > 0
                  ? 'bg-amber-600 text-white border-amber-600 hover:bg-amber-700'
                  : 'text-slate-800 bg-white border-slate-300 hover:bg-slate-100'
              }`}
            >
              {pendingRevisionChanges.length > 0 ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>فاکتور اصلاحی ({toPersianDigits(pendingRevisionChanges.length)})</span>
                </>
              ) : (
                <>
                  <ChefHat className="w-3.5 h-3.5 text-slate-600" />
                  <span>فیش آشپزخانه / کافه / کانتر</span>
                </>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleOpenSettlement}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-extrabold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>ثبت نهایی، تسویه و صدور سند (F9)</span>
            </button>
          </div>
        </div>
      </div>

      {/* ─── Quick Create Customer Modal ─── */}
      <Modal
        open={quickCustomerOpen}
        onClose={() => setQuickCustomerOpen(false)}
        title="تعریف سریع مشتری جدید"
        size="md"
      >
        <form onSubmit={handleQuickCreateCustomer} className="space-y-4">
          {qcError && (
            <div className="p-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {qcError}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              نام مشتری / شرکت *
            </label>
            <input
              type="text"
              autoFocus
              value={qcName}
              onChange={(e) => setQcName(e.target.value)}
              placeholder="مثلاً: رضا محمدی"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">شماره همراه</label>
            <input
              type="text"
              dir="ltr"
              value={qcPhone}
              onChange={(e) => setQcPhone(e.target.value)}
              placeholder="09123456789"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              نشانی تحویل (برای پیک)
            </label>
            <input
              type="text"
              value={qcAddress}
              onChange={(e) => setQcAddress(e.target.value)}
              placeholder="اختیاری"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setQuickCustomerOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              ثبت و انتخاب مشتری
            </button>
          </div>
        </form>
      </Modal>

      {/* ─── Kitchen / Counter / Revision Diff Slip Modal ─── */}
      <RestaurantKitchenSlipModal
        open={slipModalOpen}
        onClose={() => setSlipModalOpen(false)}
        initialTab={slipInitialTab}
        storeName={s.storeName}
        orderLabel={activeOrderId ? activeOrderLabel : `جدید (${activeOrderLabel})`}
        pickupNumber={activePickupNumber}
        orderType={orderType}
        tableNumber={orderType === 'dine_in' ? tableNumber : undefined}
        guestCount={orderType === 'dine_in' ? guestCount : undefined}
        waiterName={waiterName}
        customerName={selectedContact?.name}
        deliveryPhone={deliveryPhone}
        deliveryAddress={deliveryAddress}
        courierName={courierName}
        orderDate={orderDate}
        items={slipItems}
        orderNote={orderNote}
        totals={{
          subtotal: totals.subtotal,
          discount: totals.invDiscount,
          serviceFee: totals.serviceFee,
          hourlyFee: totals.hourlyFee,
          packagingFee: totals.packagingFee,
          deliveryFee: totals.deliveryFee,
          taxAmount: totals.taxAmount,
          total: totals.total,
        }}
        pendingChanges={pendingRevisionChanges}
        revisionNumber={revisions.length + 1}
        onMarkSent={handleMarkSlipSent}
      />

      {/* ─── Reservations Modal ─── */}
      <ReservationsModal
        open={reservationsOpen}
        onClose={() => setReservationsOpen(false)}
        tableCount={tableCount}
        reservations={reservations}
        prefillCustomer={reservePrefill}
        onAdd={handleAddReservation}
        onCancel={(id) => {
          setReservations((prev) =>
            prev.map((r) => (r.id === id ? { ...r, status: 'cancelled' } : r))
          );
          notify('رزرو لغو شد.', 'info');
        }}
        onSeat={handleSeatReservation}
      />

      {/* ─── Caller ID Modal ─── */}
      <CallerIdModal
        open={callerIdOpen}
        onClose={() => setCallerIdOpen(false)}
        contacts={state.contacts}
        invoices={state.invoices}
        callLog={callerLog}
        onLogCall={(entry) =>
          setCallerLog((prev) => [
            {
              ...entry,
              id: `call-${Date.now()}`,
              timestamp: new Date().toISOString(),
            },
            ...prev.slice(0, 49),
          ])
        }
        onStartOrder={(oType, contact, phone) => {
          resetCurrentForm(oType);
          if (contact) {
            setContactId(contact.id);
            setDeliveryPhone(contact.phone || phone || '');
            setDeliveryAddress(contact.address || '');
          } else if (phone) {
            setDeliveryPhone(phone);
          }
          setCallerIdOpen(false);
          notify(
            oType === 'delivery'
              ? 'فرم سفارش پیک برای تماس‌گیرنده آماده شد.'
              : 'فرم سفارش بیرون‌بر برای تماس‌گیرنده آماده شد.',
            'info'
          );
        }}
        onReserveForCaller={(name, phone) => {
          setCallerIdOpen(false);
          setReservePrefill({ name, phone });
          setReservationsOpen(true);
        }}
        onQuickCreateFromPhone={(phone) => {
          setCallerIdOpen(false);
          setQcPhone(phone);
          setQuickCustomerOpen(true);
        }}
      />

      {/* ─── Pickup Order Number Callout Board ─── */}
      <PickupCalloutModal
        open={pickupBoardOpen}
        onClose={() => setPickupBoardOpen(false)}
        orders={pickupOrders}
        onAnnounce={(id) =>
          setPickupOrders((prev) =>
            prev.map((o) =>
              o.id === id
                ? {
                    ...o,
                    status: 'ready',
                    readyAt: o.readyAt ?? new Date().toISOString(),
                    announcedCount: o.announcedCount + 1,
                  }
                : o
            )
          )
        }
        onMarkDelivered={(id) => {
          setPickupOrders((prev) =>
            prev.map((o) => (o.id === id ? { ...o, status: 'delivered' } : o))
          );
          notify('سفارش تحویل مشتری داده شد.', 'success');
        }}
        onDelete={(id) => setPickupOrders((prev) => prev.filter((o) => o.id !== id))}
        onAddManual={(customerName, phone, oType) => {
          const num = nextPickupNumber(s);
          setPickupOrders((prev) => [
            {
              id: `pk-${Date.now()}`,
              pickupNumber: num,
              orderType: oType,
              customerName,
              phone: phone || undefined,
              itemsSummary: 'ثبت دستی در صف تحویل',
              status: 'preparing',
              createdAt: new Date().toISOString(),
              announcedCount: 0,
            },
            ...prev,
          ]);
          notify(`نوبت تحویل «${num}» ثبت شد.`, 'success');
        }}
        onNotify={notify}
      />

      {/* ─── Settlement & Double-Entry Accounting Voucher Confirmation Modal ─── */}
      <InvoiceSettlementModal
        open={settlementModalOpen}
        draft={pendingDraft}
        onClose={() => {
          setSettlementModalOpen(false);
          setSettlementError('');
        }}
        onConfirm={handleConfirmSettlementAndSave}
        error={settlementError}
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
          setSearch('');
          addProduct(product);
        }}
      />

      {/* Quick Create Product Modal */}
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
          const created = createStoreProduct(data);
          setCreateInitialBarcode('');
          setSearch('');
          addProduct(created);
        }}
      />
    </div>
  );
};
