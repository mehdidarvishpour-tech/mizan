import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  CloudOff,
  Database,
  Edit3,
  Eye,
  FileJson,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShoppingBag,
  Smartphone,
  Trash2,
  Upload,
  UserPlus,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type { Invoice, PaymentMethod } from '../types/store';
import {
  formatJalaliDate,
  formatNumber,
  formatToman,
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { normalizeDigits, normalizePhoneKey } from '../utils/restaurant';
import { useOnlineStatus } from '../hooks/usePWA';
import { PWAInstallButton } from './PWAWidgets';
import { JalaliDatePicker } from './JalaliDatePicker';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import {
  buildCatalogSnapshot,
  buildTransferPackage,
  createOfflineId,
  downloadJsonFile,
  encodeCatalogCode,
  encodeTransferCode,
  formatOfflineTimestamp,
  generateOfflineLocalNumber,
  loadCatalogSnapshot,
  loadDeviceLabel,
  loadOfflineQueue,
  loadSyncedOfflineIds,
  loadSyncWebhookUrl,
  markOfflineIdSynced,
  type OfflineCatalogSnapshot,
  type OfflineSaleInvoice,
  type OfflineSaleItem,
  type OfflineTransferPackage,
  parseCatalogInput,
  parseTransferInput,
  postTransferPackageToUrl,
  saveCatalogSnapshot,
  saveDeviceLabel,
  saveOfflineQueue,
  saveSyncWebhookUrl,
} from '../utils/offlineSales';
import { CameraBarcodeScanner, type CameraScanHitResult } from './CameraBarcodeScanner';
import {
  type CachedProductRow,
  OFFLINE_PENDING_PRINT_LABEL,
  type OfflineQueueItem,
  type OfflineSyncCoordinator,
} from '../utils/offlineQueueDb';
import {
  addOrIncrementOfflineCartItem,
  cachedRowToCatalogProduct,
  isDraftMeaningful,
  mapContactsToCachedRows,
  mapProductsToCachedRows,
  matchBarcodeInCachedProducts,
  MOBILE_OFFLINE_DRAFT_KEY,
  type MobileOfflineInvoiceDraft,
} from '../utils/offlineMobileBarcode';

type OfflineSubTab = 'pos' | 'queue' | 'receive';

type OfflinePayOption = 'cash' | 'pos' | 'card_to_card' | 'barter' | 'credit';

const PAY_OPTIONS: { id: OfflinePayOption; label: string; method: PaymentMethod }[] = [
  { id: 'cash', label: 'نقدی', method: 'cash' },
  { id: 'pos', label: 'کارتخوان', method: 'pos' },
  { id: 'card_to_card', label: 'کارت‌به‌کارت', method: 'card_to_card' },
  { id: 'credit', label: 'نسیه', method: 'cash' },
  { id: 'barter', label: 'تهاتر', method: 'barter' },
];

function getDefaultAccountForPayMethod(
  accounts: { id: string; name: string; type: string; isActive: boolean; isDefault?: boolean }[],
  method: PaymentMethod
): { id?: string; name?: string } {
  const targetType =
    method === 'cash'
      ? 'cash'
      : method === 'pos'
        ? 'pos_bank'
        : method === 'card_to_card' || method === 'bank_transfer'
          ? 'card_to_card_bank'
          : null;
  if (!targetType) return {};
  const matching = accounts.filter((a) => a.isActive && a.type === targetType);
  const chosen = matching.find((a) => a.isDefault) ?? matching[0];
  return chosen ? { id: chosen.id, name: chosen.name } : {};
}

interface OfflineSalesViewProps {
  offlineCoordinator?: OfflineSyncCoordinator;
}

export const OfflineSalesView: React.FC<OfflineSalesViewProps> = ({ offlineCoordinator }) => {
  const { state, createInvoice, addContact, notify } = useStore();
  const isOnline = useOnlineStatus();

  const [activeSubTab, setActiveSubTab] = useState<OfflineSubTab>('pos');
  const [queue, setQueue] = useState<OfflineSaleInvoice[]>(() => loadOfflineQueue());
  const [idbQueue, setIdbQueue] = useState<OfflineQueueItem[]>([]);
  const [isFlushingIdb, setIsFlushingIdb] = useState(false);
  const [syncedIds, setSyncedIds] = useState<Set<string>>(() => loadSyncedOfflineIds());
  const [deviceLabel, setDeviceLabel] = useState<string>(() => loadDeviceLabel());
  const [editingDevice, setEditingDevice] = useState(false);

  // Catalog snapshot backed by IndexedDB when offlineCoordinator is attached
  const [idbProducts, setIdbProducts] = useState<CachedProductRow[]>([]);
  const [catalogLastUpdatedAt, setCatalogLastUpdatedAt] = useState<string | null>(null);
  const [catalogSnapshot, setCatalogSnapshot] = useState<OfflineCatalogSnapshot>(() => {
    const saved = loadCatalogSnapshot();
    if (saved) return saved;
    const fresh = buildCatalogSnapshot(state.products, state.contacts, state.settings);
    saveCatalogSnapshot(fresh);
    return fresh;
  });

  // Builder state (Mobile POS)
  const [editingOfflineId, setEditingOfflineId] = useState<string | null>(null);
  const [date, setDate] = useState<string>(todayISODate());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [cart, setCart] = useState<OfflineSaleItem[]>([]);
  const [orderDiscount, setOrderDiscount] = useState<string>('0');
  const [payOption, setPayOption] = useState<OfflinePayOption>('cash');
  const [notes, setNotes] = useState('');
  const [selectedContactId, setSelectedContactId] = useState<string>('');
  const [customContactName, setCustomContactName] = useState('مشتری حضوری (آفلاین)');
  const [customContactPhone, setCustomContactPhone] = useState('');
  const [showQuickContact, setShowQuickContact] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [showCheckoutOnMobile, setShowCheckoutOnMobile] = useState(false);
  const [mobileScanOpen, setMobileScanOpen] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const draftLoadedRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const offlineCartDraftPayload = useMemo(
    () => ({
      date,
      cart,
      orderDiscount,
      payOption,
      notes,
      selectedContactId,
      customContactName,
      customContactPhone,
    }),
    [date, cart, orderDiscount, payOption, notes, selectedContactId, customContactName, customContactPhone]
  );

  useFormCrashDraft<typeof offlineCartDraftPayload>({
    formId: 'offline_pos_cart',
    view: 'offline_pos',
    label: 'سبد فروش آفلاین',
    summary: cart.length > 0 ? `${toPersianDigits(cart.length)} قلم کالا` : notes.trim().slice(0, 30) || undefined,
    isDirty: cart.length > 0 || notes.trim().length > 0,
    data: offlineCartDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (typeof d.date === 'string') setDate(d.date);
      if (Array.isArray(d.cart)) setCart(d.cart);
      if (typeof d.orderDiscount === 'string') setOrderDiscount(d.orderDiscount);
      if (d.payOption) setPayOption(d.payOption);
      if (typeof d.notes === 'string') setNotes(d.notes);
      if (typeof d.selectedContactId === 'string') setSelectedContactId(d.selectedContactId);
      if (typeof d.customContactName === 'string') setCustomContactName(d.customContactName);
      if (typeof d.customContactPhone === 'string') setCustomContactPhone(d.customContactPhone);
      setDraftRestored(true);
    },
  });

  // Queue / Sync state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [syncUrl, setSyncUrl] = useState<string>(() => loadSyncWebhookUrl());
  const [showWebhookPanel, setShowWebhookPanel] = useState(false);
  const [isPostingWebhook, setIsPostingWebhook] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [transferCodeModal, setTransferCodeModal] = useState<{ title: string; code: string } | null>(
    null
  );
  const [previewMainInvoice, setPreviewMainInvoice] = useState<Invoice | null>(null);

  // Receive / Import state (Main System)
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [parsedPackage, setParsedPackage] = useState<OfflineTransferPackage | null>(null);
  const [importResults, setImportResults] = useState<
    Array<{
      localNumber: string;
      status: 'imported' | 'duplicate' | 'error';
      message: string;
      invoice?: Invoice;
    }>
  >([]);

  const transferFileRef = useRef<HTMLInputElement | null>(null);
  const catalogFileRef = useRef<HTMLInputElement | null>(null);

  const reloadIdbQueue = async () => {
    if (!offlineCoordinator) return;
    try {
      const items = await offlineCoordinator.listAll();
      setIdbQueue(items.filter((i) => i.opType === 'invoice_create').sort((a, b) => b.seq - a.seq));
    } catch {
      // ignore read errors when IndexedDB is unavailable
    }
  };

  // Initial load: IndexedDB catalog + shared offline queue + unfinished draft recovery
  useEffect(() => {
    const refreshSynced = () => {
      setSyncedIds(loadSyncedOfflineIds());
      void reloadIdbQueue();
    };
    window.addEventListener('focus', refreshSynced);

    if (!offlineCoordinator) {
      draftLoadedRef.current = true;
      return () => window.removeEventListener('focus', refreshSynced);
    }

    let cancelled = false;
    void (async () => {
      try {
        const [catalog, draft, allQ] = await Promise.all([
          offlineCoordinator.getOfflineCatalog(),
          offlineCoordinator.getMeta<MobileOfflineInvoiceDraft | null>(MOBILE_OFFLINE_DRAFT_KEY),
          offlineCoordinator.listAll(),
        ]);
        if (cancelled) return;

        setIdbQueue(allQ.filter((i) => i.opType === 'invoice_create').sort((a, b) => b.seq - a.seq));

        if (catalog.products.length > 0) {
          setIdbProducts(catalog.products);
          setCatalogLastUpdatedAt(catalog.lastSyncedAt);
          setCatalogSnapshot((prev) => ({
            ...prev,
            exportedAt: catalog.lastSyncedAt || prev.exportedAt,
            products: catalog.products.map(cachedRowToCatalogProduct),
            contacts:
              catalog.contacts.length > 0
                ? catalog.contacts.map((c) => ({
                    id: c.id,
                    code: c.code,
                    name: c.fullName,
                    role: (c.contactType as 'buyer' | 'seller' | 'both') || 'buyer',
                    phone: c.phone || c.mobile || '',
                  }))
                : prev.contacts,
          }));
        } else if (state.products.length > 0) {
          const cachedProds = mapProductsToCachedRows(state.products);
          const cachedContacts = mapContactsToCachedRows(state.contacts);
          const nowIso = new Date().toISOString();
          await offlineCoordinator.saveCatalogCache(cachedProds, cachedContacts, nowIso);
          if (!cancelled) {
            setIdbProducts(cachedProds);
            setCatalogLastUpdatedAt(nowIso);
          }
        }

        if (draft && isDraftMeaningful(draft)) {
          setEditingOfflineId(draft.editingOfflineId);
          setDate(draft.date || todayISODate());
          setCart(Array.isArray(draft.cart) ? draft.cart : []);
          setOrderDiscount(draft.orderDiscount || '0');
          setPayOption(draft.payOption || 'cash');
          setNotes(draft.notes || '');
          setSelectedContactId(draft.selectedContactId || '');
          setCustomContactName(draft.customContactName || 'مشتری حضوری (آفلاین)');
          setCustomContactPhone(draft.customContactPhone || '');
          setDraftRestored(true);
        }
      } catch {
        // Fallback smoothly to in-memory/localStorage snapshot if IndexedDB fails
      } finally {
        if (!cancelled) draftLoadedRef.current = true;
      }
    })();

    return () => {
      cancelled = true;
      window.removeEventListener('focus', refreshSynced);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineCoordinator]);

  // Persist unfinished draft invoice to IndexedDB on every change & background/lock events
  const latestDraftRef = useRef<MobileOfflineInvoiceDraft | null>(null);
  latestDraftRef.current = {
    editingOfflineId,
    date,
    cart,
    orderDiscount,
    payOption,
    notes,
    selectedContactId,
    customContactName,
    customContactPhone,
    updatedAt: new Date().toISOString(),
  };

  useEffect(() => {
    if (!offlineCoordinator || !draftLoadedRef.current) return;
    const draft = latestDraftRef.current;
    const timer = window.setTimeout(() => {
      if (isDraftMeaningful(draft)) {
        void offlineCoordinator.setMeta(MOBILE_OFFLINE_DRAFT_KEY, draft).catch(() => {});
      } else {
        void offlineCoordinator.setMeta(MOBILE_OFFLINE_DRAFT_KEY, null).catch(() => {});
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    offlineCoordinator,
    editingOfflineId,
    date,
    cart,
    orderDiscount,
    payOption,
    notes,
    selectedContactId,
    customContactName,
    customContactPhone,
  ]);

  useEffect(() => {
    if (!offlineCoordinator) return;
    const flushDraftNow = () => {
      if (!draftLoadedRef.current) return;
      const draft = latestDraftRef.current;
      if (isDraftMeaningful(draft)) {
        void offlineCoordinator.setMeta(MOBILE_OFFLINE_DRAFT_KEY, draft).catch(() => {});
      }
    };
    const onVis = () => {
      if (document.hidden) flushDraftNow();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flushDraftNow);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', flushDraftNow);
    };
  }, [offlineCoordinator]);

  const persistQueue = (next: OfflineSaleInvoice[]) => {
    setQueue(next);
    saveOfflineQueue(next);
  };

  const refreshCatalogFromMain = async () => {
    if (offlineCoordinator && isOnline) {
      try {
        const info = await offlineCoordinator.refreshCatalogCache();
        const freshCatalog = await offlineCoordinator.getOfflineCatalog();
        setIdbProducts(freshCatalog.products);
        setCatalogLastUpdatedAt(freshCatalog.lastSyncedAt || info.syncedAt);
        setCatalogSnapshot((prev) => ({
          ...prev,
          exportedAt: freshCatalog.lastSyncedAt || info.syncedAt,
          products: freshCatalog.products.map(cachedRowToCatalogProduct),
          contacts: freshCatalog.contacts.map((c) => ({
            id: c.id,
            code: c.code,
            name: c.fullName,
            role: (c.contactType as 'buyer' | 'seller' | 'both') || 'buyer',
            phone: c.phone || c.mobile || '',
          })),
        }));
        notify(
          `کاتالوگ محلی IndexedDB به‌روزرسانی شد (${toPersianDigits(info.productsCount)} کالا).`,
          'success'
        );
        return;
      } catch {
        // Fallback to caching current main store snapshot when server SQL endpoint isn't configured
      }
    }

    const fresh = buildCatalogSnapshot(state.products, state.contacts, state.settings);
    saveCatalogSnapshot(fresh);
    setCatalogSnapshot(fresh);
    const cachedProds = mapProductsToCachedRows(state.products);
    const cachedContacts = mapContactsToCachedRows(state.contacts);
    const nowIso = new Date().toISOString();
    setIdbProducts(cachedProds);
    setCatalogLastUpdatedAt(nowIso);
    if (offlineCoordinator) {
      await offlineCoordinator.saveCatalogCache(cachedProds, cachedContacts, nowIso).catch(() => {});
    }
    notify(
      `کاتالوگ آفلاین بروزرسانی شد (${toPersianDigits(fresh.products.length)} کالا و ${toPersianDigits(fresh.contacts.length)} مشتری).`,
      'success'
    );
  };

  const handleFlushSharedOfflineQueue = async () => {
    if (!offlineCoordinator || isFlushingIdb) return;
    setIsFlushingIdb(true);
    try {
      const res = await offlineCoordinator.flushPending();
      await reloadIdbQueue();
      if (res.sent.length > 0) {
        notify(res.sent[res.sent.length - 1].message, 'success');
      } else if (res.stoppedOffline) {
        notify('سرور یا دیتابیس در دسترس نیست؛ فاکتورها در صف آفلاین محفوظ ماندند.', 'info');
      } else if (res.rejected.length > 0) {
        notify(`${toPersianDigits(res.rejected.length)} فاکتور توسط سرور رد شد.`, 'error');
      }
    } finally {
      setIsFlushingIdb(false);
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of catalogSnapshot.products) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [catalogSnapshot.products]);

  const filteredProducts = useMemo(() => {
    const q = normalizeDigits(searchQuery.trim().toLowerCase());
    return catalogSnapshot.products.filter((p) => {
      if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ? p.barcode.toLowerCase().includes(q) : false)
      );
    });
  }, [catalogSnapshot.products, selectedCategory, searchQuery]);

  const filteredContacts = useMemo(() => {
    const q = normalizeDigits(contactSearch.trim().toLowerCase());
    if (!q) return catalogSnapshot.contacts.slice(0, 25);
    return catalogSnapshot.contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        normalizeDigits(c.phone).includes(q)
    );
  }, [catalogSnapshot.contacts, contactSearch]);

  const cartTotals = useMemo(() => {
    const subtotal = cart.reduce((sum, item) => sum + item.lineTotal, 0);
    const discountNum = Math.max(0, Number(normalizeDigits(orderDiscount)) || 0);
    const clampedDiscount = Math.min(subtotal, discountNum);
    const afterDiscount = Math.max(0, subtotal - clampedDiscount);
    const taxPercent = catalogSnapshot.taxEnabled ? catalogSnapshot.defaultTaxPercent : 0;
    const taxAmount = Math.round((afterDiscount * taxPercent) / 100);
    const totalAmount = afterDiscount + taxAmount;
    const totalQty = cart.reduce((sum, item) => sum + item.quantity, 0);
    return { subtotal, discount: clampedDiscount, taxPercent, taxAmount, totalAmount, totalQty };
  }, [cart, orderDiscount, catalogSnapshot.taxEnabled, catalogSnapshot.defaultTaxPercent]);

  const idbPendingCount = useMemo(
    () => idbQueue.filter((inv) => inv.status === 'pending' || inv.status === 'syncing').length,
    [idbQueue]
  );

  const pendingInvoices = useMemo(
    () => queue.filter((inv) => inv.status === 'pending' || inv.status === 'error'),
    [queue]
  );

  const syncedQueueInvoices = useMemo(
    () => queue.filter((inv) => inv.status === 'synced'),
    [queue]
  );

  const totalPendingBadge = pendingInvoices.length + idbPendingCount;

  const addProductToCart = (
    product: OfflineCatalogSnapshot['products'][number],
    qtyToAdd = 1,
    unitPriceOverride?: number
  ) => {
    setCart((prev) => addOrIncrementOfflineCartItem(prev, product, qtyToAdd, unitPriceOverride));
  };

  const activeCachedProductsForScan = useMemo<CachedProductRow[]>(() => {
    if (idbProducts.length > 0) return idbProducts;
    return catalogSnapshot.products.map((p) => ({
      id: p.id,
      sku: p.sku,
      barcode: p.barcode,
      name: p.name,
      category: p.category,
      unit: p.unit,
      purchasePrice: 0,
      salePrice: p.salePrice,
      stock: p.stock,
      minStock: 0,
      rowVersionHex: '',
    }));
  }, [idbProducts, catalogSnapshot.products]);

  const handleOfflineCameraScan = (rawCode: string, scanMultiplier: number): CameraScanHitResult => {
    const matched = matchBarcodeInCachedProducts(rawCode, activeCachedProductsForScan, {
      scaleEnabled: state.settings.scaleEnabled,
      scalePrefix: state.settings.scaleBarcodePrefix,
      scaleWeightDigits: state.settings.scaleWeightDigits,
      scaleMode: state.settings.scaleBarcodeMode,
    });

    if (!matched) {
      setUnknownBarcode(rawCode.trim());
      return {
        ok: false,
        code: rawCode.trim(),
        label: 'بارکد در کاتالوگ محلی یافت نشد',
        sublabel: 'تعریف کالای جدید فقط آنلاین',
      };
    }

    setUnknownBarcode(null);
    const catalogProd = cachedRowToCatalogProduct(matched.product);
    const finalQty = Number((matched.quantity * Math.max(1, scanMultiplier)).toFixed(3));
    addProductToCart(catalogProd, finalQty, matched.unitPriceOverride);
    const priceLabel = formatToman(matched.unitPriceOverride ?? catalogProd.salePrice);
    const stockNote = `موجودی: ${toPersianDigits(catalogProd.stock)}`;
    return {
      ok: true,
      code: rawCode.trim(),
      label: catalogProd.name,
      sublabel: `${priceLabel} · ${stockNote}`,
    };
  };

  const handleUnknownBarcodeManualSearch = (code: string) => {
    setMobileScanOpen(false);
    setShowCheckoutOnMobile(false);
    setSearchQuery(code);
    window.setTimeout(() => searchInputRef.current?.focus(), 60);
  };

  const updateCartItemQty = (productId: string, nextQty: number) => {
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((item) => item.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? {
              ...item,
              quantity: nextQty,
              lineTotal: Math.max(0, nextQty * item.unitPrice - item.lineDiscount),
            }
          : item
      )
    );
  };

  const updateCartItemDiscount = (productId: string, rawVal: string) => {
    const val = Math.max(0, Number(normalizeDigits(rawVal)) || 0);
    setCart((prev) =>
      prev.map((item) => {
        if (item.productId !== productId) return item;
        const maxDisc = item.quantity * item.unitPrice;
        const disc = Math.min(maxDisc, val);
        return {
          ...item,
          lineDiscount: disc,
          lineTotal: Math.max(0, maxDisc - disc),
        };
      })
    );
  };

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const raw = normalizeDigits(searchQuery.trim());
    if (!raw) return;
    const matched = matchBarcodeInCachedProducts(raw, activeCachedProductsForScan, {
      scaleEnabled: state.settings.scaleEnabled,
      scalePrefix: state.settings.scaleBarcodePrefix,
      scaleWeightDigits: state.settings.scaleWeightDigits,
      scaleMode: state.settings.scaleBarcodeMode,
    });
    if (matched) {
      const prod = cachedRowToCatalogProduct(matched.product);
      addProductToCart(prod, matched.quantity, matched.unitPriceOverride);
      setSearchQuery('');
      setUnknownBarcode(null);
      notify(`«${prod.name}» به سبد آفلاین اضافه شد.`, 'info');
    } else if (/^\d{4,}$/.test(raw)) {
      setUnknownBarcode(raw);
      notify(`بارکد «${raw}» در کاتالوگ محلی پیدا نشد.`, 'error');
    }
  };

  const resetBuilder = () => {
    setEditingOfflineId(null);
    setCart([]);
    setOrderDiscount('0');
    setNotes('');
    setPayOption('cash');
    setSelectedContactId('');
    setCustomContactName('مشتری حضوری (آفلاین)');
    setCustomContactPhone('');
    setShowQuickContact(false);
    setDate(todayISODate());
    setShowCheckoutOnMobile(false);
    setUnknownBarcode(null);
    setDraftRestored(false);
    if (offlineCoordinator) {
      void offlineCoordinator.setMeta(MOBILE_OFFLINE_DRAFT_KEY, null).catch(() => {});
    }
  };

  const handleSaveOfflineInvoice = () => {
    if (cart.length === 0) {
      notify('حداقل یک کالا به فاکتور آفلاین اضافه کنید.', 'error');
      return;
    }

    const chosenPay = PAY_OPTIONS.find((o) => o.id === payOption) ?? PAY_OPTIONS[0];
    const selectedContact = catalogSnapshot.contacts.find((c) => c.id === selectedContactId);
    const contactName = selectedContact
      ? selectedContact.name
      : customContactName.trim() || 'مشتری حضوری (آفلاین)';
    const contactPhone = selectedContact ? selectedContact.phone : customContactPhone.trim();

    const paidAmount = payOption === 'credit' ? 0 : cartTotals.totalAmount;

    if (editingOfflineId) {
      const updated = queue.map((inv) =>
        inv.offlineId === editingOfflineId
          ? {
              ...inv,
              date,
              contactId: selectedContact ? selectedContact.id : '',
              contactName,
              contactPhone,
              items: cart,
              subtotal: cartTotals.subtotal,
              discount: cartTotals.discount,
              taxPercent: cartTotals.taxPercent,
              taxAmount: cartTotals.taxAmount,
              totalAmount: cartTotals.totalAmount,
              paidAmount,
              paymentMethod: chosenPay.method,
              notes: notes.trim() || undefined,
              status: 'pending' as const,
              errorMessage: undefined,
            }
          : inv
      );
      persistQueue(updated);
      notify('تغییرات فاکتور آفلاین ذخیره شد.', 'success');
      resetBuilder();
      setActiveSubTab('queue');
      return;
    }

    // Primary path: enqueue into the shared IndexedDB offline queue (same queue as main app)
    if (offlineCoordinator && !editingOfflineId) {
      const payload = {
        type: 'sale',
        date,
        contactId: selectedContact ? selectedContact.id : '',
        contactName,
        contactPhone,
        deviceLabel,
        items: cart.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          sku: item.sku,
          barcode: item.barcode,
          unit: item.unit,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineDiscount: item.lineDiscount,
          lineTotal: item.lineTotal,
        })),
        subtotal: cartTotals.subtotal,
        discount: cartTotals.discount,
        taxPercent: cartTotals.taxPercent,
        taxAmount: cartTotals.taxAmount,
        totalAmount: cartTotals.totalAmount,
        paidAmount,
        paymentMethod: chosenPay.method,
        notes: notes.trim() || undefined,
      };
      void offlineCoordinator
        .enqueue('invoice_create', payload)
        .then(async (queuedItem) => {
          await reloadIdbQueue();
          setMobileScanOpen(false);
          resetBuilder();
          notify(
            `فاکتور ${queuedItem.tempNumber} با برچسب «${OFFLINE_PENDING_PRINT_LABEL}» در صف آفلاین ثبت شد.`,
            'success'
          );
          if (isOnline) {
            const flushRes = await offlineCoordinator.flushPending();
            await reloadIdbQueue();
            if (flushRes.sent.length > 0) {
              notify(flushRes.sent[flushRes.sent.length - 1].message, 'success');
            }
          }
        })
        .catch(() => {
          notify('ثبت در صف آفلاین IndexedDB ناموفق بود؛ لطفاً دوباره تلاش کنید.', 'error');
        });
      return;
    }

    const newOfflineInv: OfflineSaleInvoice = {
      offlineId: createOfflineId(),
      localNumber: generateOfflineLocalNumber(queue),
      date,
      createdAt: new Date().toISOString(),
      deviceLabel,
      contactId: selectedContact ? selectedContact.id : '',
      contactName,
      contactPhone,
      items: cart,
      subtotal: cartTotals.subtotal,
      discount: cartTotals.discount,
      taxPercent: cartTotals.taxPercent,
      taxAmount: cartTotals.taxAmount,
      totalAmount: cartTotals.totalAmount,
      paidAmount,
      paymentMethod: chosenPay.method,
      notes: notes.trim() || undefined,
      status: 'pending',
    };

    persistQueue([newOfflineInv, ...queue]);
    setMobileScanOpen(false);
    notify(`فاکتور آفلاین ${newOfflineInv.localNumber} با موفقیت در صف ذخیره شد.`, 'success');
    resetBuilder();
  };

  const handleLoadForEdit = (inv: OfflineSaleInvoice) => {
    setEditingOfflineId(inv.offlineId);
    setDate(inv.date);
    setCart(inv.items);
    setOrderDiscount(String(inv.discount || 0));
    setNotes(inv.notes ?? '');
    if (inv.paidAmount === 0) {
      setPayOption('credit');
    } else if (inv.paymentMethod === 'pos') {
      setPayOption('pos');
    } else if (inv.paymentMethod === 'card_to_card') {
      setPayOption('card_to_card');
    } else if (inv.paymentMethod === 'barter') {
      setPayOption('barter');
    } else {
      setPayOption('cash');
    }
    if (inv.contactId) {
      setSelectedContactId(inv.contactId);
      setShowQuickContact(false);
    } else {
      setSelectedContactId('');
      setCustomContactName(inv.contactName);
      setCustomContactPhone(inv.contactPhone ?? '');
    }
    setActiveSubTab('pos');
    setShowCheckoutOnMobile(true);
  };

  const handleDeleteQueued = (offlineId: string) => {
    persistQueue(queue.filter((inv) => inv.offlineId !== offlineId));
    setConfirmDeleteId(null);
    notify('فاکتور از صف آفلاین حذف شد.', 'info');
  };

  /** Core engine: pushes one OfflineSaleInvoice into main StoreContext via createInvoice */
  const syncSingleToMainStore = (
    offInv: OfflineSaleInvoice
  ): { ok: true; invoice: Invoice; voucherNumber?: string } | { ok: false; error: string } => {
    // 1. Resolve or create Contact
    let resolvedContact = state.contacts.find((c) => c.id === offInv.contactId);
    if (!resolvedContact && offInv.contactPhone) {
      const phoneKey = normalizePhoneKey(offInv.contactPhone);
      if (phoneKey) {
        resolvedContact = state.contacts.find((c) => normalizePhoneKey(c.phone) === phoneKey);
      }
    }
    if (!resolvedContact && offInv.contactName) {
      resolvedContact = state.contacts.find(
        (c) => c.name.trim().toLowerCase() === offInv.contactName.trim().toLowerCase()
      );
    }
    if (!resolvedContact) {
      resolvedContact = addContact({
        name: offInv.contactName || 'مشتری حضوری (آفلاین)',
        role: 'buyer',
        phone: offInv.contactPhone || '',
        openingBalance: 0,
        notes: `ایجاد خودکار از فروش آفلاین (${offInv.deviceLabel})`,
      });
    }

    // 2. Resolve Products by id -> sku -> barcode
    const mappedItems: {
      productId: string;
      quantity: number;
      unitPrice: number;
      lineDiscount: number;
    }[] = [];
    const missingProducts: string[] = [];

    for (const item of offInv.items) {
      const product =
        state.products.find((p) => p.id === item.productId) ??
        state.products.find((p) => p.sku && p.sku === item.sku) ??
        state.products.find((p) => item.barcode && p.barcode === item.barcode);
      if (!product) {
        missingProducts.push(item.productName);
        continue;
      }
      mappedItems.push({
        productId: product.id,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineDiscount: item.lineDiscount,
      });
    }

    if (missingProducts.length > 0) {
      return {
        ok: false,
        error: `کالای «${missingProducts.join('، ')}» در سیستم اصلی یافت نشد.`,
      };
    }

    const finAcc = getDefaultAccountForPayMethod(state.financialAccounts, offInv.paymentMethod);

    const noteParts = [
      `انتقال از فروش آفلاین (${offInv.localNumber} — ${offInv.deviceLabel})`,
      offInv.notes?.trim() || '',
    ].filter(Boolean);

    const res = createInvoice({
      type: 'sale',
      date: offInv.date,
      contactId: resolvedContact.id,
      items: mappedItems,
      discount: offInv.discount,
      taxPercent: offInv.taxPercent,
      paidAmount: offInv.paidAmount,
      paymentMethod: offInv.paymentMethod,
      financialAccountId: finAcc.id,
      financialAccountName: finAcc.name,
      screenMode: 'simple',
      notes: noteParts.join(' | '),
    });

    if (!res.ok || !res.invoice) {
      return { ok: false, error: res.error || 'خطا در ثبت فاکتور در سیستم اصلی.' };
    }

    markOfflineIdSynced(offInv.offlineId);
    setSyncedIds(loadSyncedOfflineIds());
    return {
      ok: true,
      invoice: res.invoice,
      voucherNumber: res.voucher?.voucherNumber,
    };
  };

  const handleSyncQueueInvoices = (targets: OfflineSaleInvoice[]) => {
    if (targets.length === 0) return;
    let successCount = 0;
    let failCount = 0;
    const latestSyncedIds = loadSyncedOfflineIds();

    const updatedQueue = queue.map((inv) => {
      const shouldSync = targets.some((t) => t.offlineId === inv.offlineId);
      if (!shouldSync) return inv;

      if (latestSyncedIds.has(inv.offlineId) || inv.status === 'synced') {
        return {
          ...inv,
          status: 'synced' as const,
          syncedAt: inv.syncedAt ?? new Date().toISOString(),
        };
      }

      const result = syncSingleToMainStore(inv);
      if (result.ok) {
        successCount += 1;
        return {
          ...inv,
          status: 'synced' as const,
          syncedInvoiceId: result.invoice.id,
          syncedInvoiceNumber: result.invoice.invoiceNumber,
          syncedVoucherNumber: result.voucherNumber,
          syncedAt: new Date().toISOString(),
          errorMessage: undefined,
        };
      }
      failCount += 1;
      return {
        ...inv,
        status: 'error' as const,
        errorMessage: result.error,
      };
    });

    persistQueue(updatedQueue);

    if (successCount > 0 && failCount === 0) {
      notify(
        `${toPersianDigits(successCount)} فاکتور آفلاین با موفقیت به سیستم اصلی منتقل و سند حسابداری صادر شد.`,
        'success'
      );
    } else if (successCount > 0 && failCount > 0) {
      notify(
        `${toPersianDigits(successCount)} فاکتور منتقل شد، ${toPersianDigits(failCount)} فاکتور با خطا مواجه شد.`,
        'info'
      );
    } else if (failCount > 0) {
      notify(`انتقال ${toPersianDigits(failCount)} فاکتور انجام نشد؛ شرح خطا در صف نمایش داده شد.`, 'error');
    }
  };

  const handleExportTransferJson = (invoicesToExport: OfflineSaleInvoice[]) => {
    if (invoicesToExport.length === 0) {
      notify('فاکتور در انتظار انتقالی وجود ندارد.', 'info');
      return;
    }
    const pkg = buildTransferPackage(invoicesToExport, deviceLabel);
    downloadJsonFile(pkg, `mizan-offline-sales-${todayISODate()}.json`);
    notify(`فایل انتقال شامل ${toPersianDigits(invoicesToExport.length)} فاکتور دانلود شد.`, 'success');
  };

  const handleGenerateTransferCode = async (
    invoicesToExport: OfflineSaleInvoice[],
    title: string
  ) => {
    if (invoicesToExport.length === 0) {
      notify('فاکتوری برای تولید کد انتقال وجود ندارد.', 'info');
      return;
    }
    const pkg = buildTransferPackage(invoicesToExport, deviceLabel);
    const code = encodeTransferCode(pkg);
    setTransferCodeModal({ title, code });
    setCopiedCode(false);
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(true);
      notify('کد انتقال در حافظه کپی شد.', 'success');
      setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      notify('کپی خودکار ممکن نشد؛ متن را دستی انتخاب و کپی کنید.', 'error');
    }
  };

  const handleWebShareCode = async (text: string, title: string) => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text });
      } catch {
        // User cancelled share sheet
      }
      return;
    }
    await handleCopyText(text);
  };

  const handleSendToWebhook = async () => {
    if (pendingInvoices.length === 0) {
      notify('فاکتور در انتظار ارسالی در صف وجود ندارد.', 'info');
      return;
    }
    saveSyncWebhookUrl(syncUrl);
    setIsPostingWebhook(true);
    const pkg = buildTransferPackage(pendingInvoices, deviceLabel);
    const res = await postTransferPackageToUrl(syncUrl, pkg);
    setIsPostingWebhook(false);
    if (res.ok) {
      notify(
        `بسته شامل ${toPersianDigits(pendingInvoices.length)} فاکتور به سرور همگام‌سازی ارسال شد.`,
        'success'
      );
    } else {
      notify(res.error, 'error');
    }
  };

  const handleExportCatalogJson = () => {
    const fresh = buildCatalogSnapshot(state.products, state.contacts, state.settings);
    saveCatalogSnapshot(fresh);
    setCatalogSnapshot(fresh);
    downloadJsonFile(fresh, `mizan-catalog-${todayISODate()}.json`);
    notify('فایل کاتالوگ کالا و مشتریان برای انتقال به موبایل دانلود شد.', 'success');
  };

  const handleCopyCatalogCode = async () => {
    const fresh = buildCatalogSnapshot(state.products, state.contacts, state.settings);
    saveCatalogSnapshot(fresh);
    setCatalogSnapshot(fresh);
    const code = encodeCatalogCode(fresh);
    setTransferCodeModal({
      title: 'کد کاتالوگ آفلاین برای موبایل',
      code,
    });
    setCopiedCode(false);
  };

  const handleImportCatalogFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const parsed = parseCatalogInput(reader.result);
      if (!parsed.ok) {
        notify(parsed.error, 'error');
        return;
      }
      saveCatalogSnapshot(parsed.snapshot);
      setCatalogSnapshot(parsed.snapshot);
      notify(
        `کاتالوگ با ${toPersianDigits(parsed.snapshot.products.length)} کالا و ${toPersianDigits(parsed.snapshot.contacts.length)} مشتری بارگذاری شد.`,
        'success'
      );
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Receive / Import handlers
  const handleParseImportText = (rawText: string) => {
    setImportError(null);
    setImportResults([]);
    const parsed = parseTransferInput(rawText);
    if (!parsed.ok) {
      setParsedPackage(null);
      setImportError(parsed.error);
      return;
    }
    setParsedPackage(parsed.pkg);
    notify(
      `${toPersianDigits(parsed.pkg.invoices.length)} فاکتور از «${parsed.pkg.deviceLabel}» شناسایی شد.`,
      'info'
    );
  };

  const handleImportTransferFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      setImportText(reader.result);
      handleParseImportText(reader.result);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCommitImportedPackage = () => {
    if (!parsedPackage) return;
    const currentSynced = loadSyncedOfflineIds();
    const results: typeof importResults = [];
    let importedCount = 0;

    for (const inv of parsedPackage.invoices) {
      if (currentSynced.has(inv.offlineId)) {
        results.push({
          localNumber: inv.localNumber,
          status: 'duplicate',
          message: 'قبلاً در سیستم اصلی ثبت شده (رد شد تا تکراری نشود).',
        });
        continue;
      }
      const res = syncSingleToMainStore(inv);
      if (res.ok) {
        importedCount += 1;
        currentSynced.add(inv.offlineId);
        results.push({
          localNumber: inv.localNumber,
          status: 'imported',
          message: `ثبت شد — فاکتور ${res.invoice.invoiceNumber}${res.voucherNumber ? ` / سند ${res.voucherNumber}` : ''}`,
          invoice: res.invoice,
        });
      } else {
        results.push({
          localNumber: inv.localNumber,
          status: 'error',
          message: res.error,
        });
      }
    }

    setSyncedIds(loadSyncedOfflineIds());
    setImportResults(results);
    if (importedCount > 0) {
      notify(
        `${toPersianDigits(importedCount)} فاکتور موبایل در سیستم اصلی ثبت و سند حسابداری صادر شد.`,
        'success'
      );
    }
  };

  const getCartQty = (productId: string) =>
    cart.find((item) => item.productId === productId)?.quantity ?? 0;

  return (
    <div className="space-y-4 pb-20 lg:pb-6">
      {/* Compact Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-slate-900">فروش آفلاین موبایل و انتقال به سیستم اصلی</h2>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                isOnline
                  ? 'bg-teal-50 text-teal-800 border-teal-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              <span>{isOnline ? 'متصل به شبکه' : 'آفلاین (ذخیره محلی)'}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
            <div className="inline-flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-slate-400" />
              <span>نام دستگاه:</span>
              {editingDevice ? (
                <span className="inline-flex items-center gap-1">
                  <input
                    type="text"
                    value={deviceLabel}
                    onChange={(e) => setDeviceLabel(e.target.value)}
                    className="px-2 py-0.5 text-xs border border-slate-300 rounded-md w-32 text-slate-800 focus:outline-none focus:border-teal-600"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => {
                      saveDeviceLabel(deviceLabel);
                      setEditingDevice(false);
                    }}
                    className="p-1 text-teal-700 hover:bg-teal-50 rounded"
                    aria-label="ذخیره نام دستگاه"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingDevice(true)}
                  className="font-semibold text-slate-700 hover:text-teal-700 underline decoration-dotted"
                >
                  {deviceLabel}
                </button>
              )}
            </div>
            <span className="tabular-nums">
              کاتالوگ محلی IndexedDB: {toPersianDigits(activeCachedProductsForScan.length)} کالا /{' '}
              {toPersianDigits(catalogSnapshot.contacts.length)} مشتری
            </span>
            <span className="tabular-nums text-slate-600 font-medium">
              آخرین به‌روزرسانی: {formatOfflineTimestamp(catalogLastUpdatedAt || catalogSnapshot.exportedAt)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void refreshCatalogFromMain()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
            title="بروزرسانی کالاها و مشتریان از سیستم اصلی برای استفاده آفلاین"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>بروزرسانی کاتالوگ</span>
          </button>
          <PWAInstallButton variant="banner" />
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-3 gap-2 bg-white p-1.5 rounded-xl border border-slate-200">
        <button
          type="button"
          onClick={() => setActiveSubTab('pos')}
          className={`flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
            activeSubTab === 'pos'
              ? 'bg-teal-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <ShoppingBag className="w-4 h-4 shrink-0" />
          <span className="truncate">{editingOfflineId ? 'ویرایش فاکتور' : 'صدور سریع موبایل'}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('queue')}
          className={`flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
            activeSubTab === 'queue'
              ? 'bg-teal-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <ArrowUpFromLine className="w-4 h-4 shrink-0" />
          <span className="truncate">صف انتظار و ارسال</span>
          {totalPendingBadge > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums leading-none ${
                activeSubTab === 'queue' ? 'bg-white text-teal-800' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {toPersianDigits(totalPendingBadge)}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('receive')}
          className={`flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
            activeSubTab === 'receive'
              ? 'bg-teal-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <ArrowDownToLine className="w-4 h-4 shrink-0" />
          <span className="truncate">دریافت در سیستم اصلی</span>
        </button>
      </div>

      {/* TAB 1: Mobile-First Offline POS */}
      {activeSubTab === 'pos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Catalog Selection Panel */}
          <div
            className={`lg:col-span-7 space-y-3 ${showCheckoutOnMobile ? 'hidden lg:block' : 'block'}`}
          >
            {/* Restored unfinished draft notice */}
            {draftRestored && cart.length > 0 && (
              <div className="bg-teal-50 border border-teal-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-teal-900">
                <span className="font-semibold">
                  پیش‌نویس فاکتور نیمه‌کاره از حافظه دستگاه بازیابی شد ({toPersianDigits(cartTotals.totalQty)} قلم).
                </span>
                <button
                  type="button"
                  onClick={resetBuilder}
                  className="text-[11px] font-bold text-rose-700 hover:text-rose-800 whitespace-nowrap"
                >
                  پاک کردن
                </button>
              </div>
            )}

            {/* Big One-Handed Scan Button + Search Bar */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-3">
              <button
                type="button"
                onClick={() => {
                  setUnknownBarcode(null);
                  setMobileScanOpen(true);
                }}
                className="w-full py-3.5 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.98] text-white font-extrabold text-base shadow-sm flex items-center justify-center gap-2.5 transition-transform"
              >
                <Camera className="w-5 h-5" />
                <span>اسکن بارکد با دوربین</span>
              </button>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleBarcodeEnter}
                  placeholder="جستجوی نام کالا، کد یا اسکن بارکد (Enter برای افزودن سریع)..."
                  className="w-full pr-9 pl-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-600"
                />
              </div>

              {unknownBarcode && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-start gap-2 text-amber-950">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">
                        بارکد <span dir="ltr" className="font-mono">{unknownBarcode}</span> در کاتالوگ محلی پیدا نشد.
                      </div>
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        {isOnline
                          ? 'می‌توانید نام کالا را دستی جستجو کنید یا کالا را در بخش مدیریت کالاها تعریف نمایید.'
                          : 'تعریف کالای جدید فقط در حالت آنلاین مجاز است؛ اکنون از جستجوی دستی استفاده کنید.'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleUnknownBarcodeManualSearch('')}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold"
                    >
                      جستجوی دستی
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnknownBarcode(null)}
                      className="p-1.5 text-amber-700 hover:bg-amber-100 rounded-lg"
                      aria-label="بستن پیام"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {categories.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('all')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                      selectedCategory === 'all'
                        ? 'bg-teal-700 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    همه کالاها ({toPersianDigits(catalogSnapshot.products.length)})
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                        selectedCategory === cat
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredProducts.length === 0 ? (
              <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center text-sm text-slate-500">
                کالایی با این جستجو در کاتالوگ آفلاین پیدا نشد.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {filteredProducts.map((product) => {
                  const inCart = getCartQty(product.id);
                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => addProductToCart(product)}
                      className={`relative text-right p-3 rounded-xl border transition-all active:scale-[0.98] flex flex-col justify-between min-h-[104px] ${
                        inCart > 0
                          ? 'bg-teal-50/70 border-teal-400 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-teal-300 hover:bg-slate-50/70'
                      }`}
                    >
                      {inCart > 0 && (
                        <span className="absolute top-2 left-2 min-w-[24px] h-6 px-1.5 rounded-full bg-teal-700 text-white text-xs font-bold flex items-center justify-center tabular-nums">
                          {toPersianDigits(inCart)}
                        </span>
                      )}
                      <div className="space-y-1 pl-6">
                        <div className="text-xs sm:text-sm font-bold text-slate-900 line-clamp-2 leading-snug">
                          {product.name}
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {product.sku} · موجودی: {toPersianDigits(product.stock)} {product.unit}
                        </div>
                      </div>
                      <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-1">
                        <span className="text-xs sm:text-sm font-extrabold text-teal-800 tabular-nums">
                          {formatNumber(product.salePrice)}
                        </span>
                        <span className="text-[10px] text-slate-500">تومان</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Cart & Offline Checkout Panel */}
          <div
            className={`lg:col-span-5 space-y-3 lg:sticky lg:top-20 ${
              showCheckoutOnMobile ? 'block' : 'hidden lg:block'
            }`}
          >
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCheckoutOnMobile(false)}
                    className="lg:hidden px-2 py-1 text-xs font-medium text-teal-700 bg-teal-50 rounded-md"
                  >
                    بازگشت به کالاها
                  </button>
                  <h3 className="text-sm font-bold text-slate-900">
                    {editingOfflineId ? 'ویرایش فاکتور آفلاین' : 'سبد فاکتور آفلاین'}
                  </h3>
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={resetBuilder}
                    className="text-xs text-red-600 hover:text-red-700 font-medium"
                  >
                    {editingOfflineId ? 'انصراف از ویرایش' : 'پاک کردن'}
                  </button>
                )}
              </div>

              <div className="p-4 space-y-4">
                {/* Date & Customer */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">خریدار / مشتری</label>
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickContact((s) => !s);
                        setSelectedContactId('');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-800"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{showQuickContact ? 'انتخاب از لیست' : 'مشتری جدید / عبوری'}</span>
                    </button>
                  </div>

                  {showQuickContact ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={customContactName}
                        onChange={(e) => setCustomContactName(e.target.value)}
                        placeholder="نام مشتری (الزامی)"
                        className="px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                      />
                      <input
                        type="tel"
                        value={customContactPhone}
                        onChange={(e) => setCustomContactPhone(e.target.value)}
                        placeholder="شماره تماس (اختیاری)"
                        dir="ltr"
                        className="px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 text-left tabular-nums"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <input
                        type="text"
                        value={contactSearch}
                        onChange={(e) => setContactSearch(e.target.value)}
                        placeholder="فیلتر مشتری بر اساس نام یا موبایل..."
                        className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-600"
                      />
                      <select
                        value={selectedContactId}
                        onChange={(e) => setSelectedContactId(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
                      >
                        <option value="">مشتری حضوری (عبوری / آفلاین)</option>
                        {filteredContacts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} {c.phone ? `— ${toPersianDigits(c.phone)}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      تاریخ فاکتور (شمسی)
                    </label>
                    <JalaliDatePicker value={date} onChange={setDate} />
                  </div>
                </div>

                {/* Cart Items */}
                <div className="border-t border-slate-100 pt-3">
                  {cart.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">
                      برای افزودن کالا، روی کارت آن بزنید یا بارکد را وارد کنید.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto pl-1">
                      {cart.map((item) => (
                        <div
                          key={item.productId}
                          className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {item.productName}
                              </div>
                              <div className="text-[11px] text-slate-500 tabular-nums">
                                فی: {formatToman(item.unitPrice)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => updateCartItemQty(item.productId, 0)}
                              className="p-1 text-slate-400 hover:text-red-600 rounded"
                              aria-label="حذف قلم"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg">
                              <button
                                type="button"
                                onClick={() => updateCartItemQty(item.productId, item.quantity - 1)}
                                className="p-2 text-slate-600 hover:text-teal-700"
                                aria-label="کاهش تعداد"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="px-2.5 text-xs font-bold tabular-nums min-w-[32px] text-center">
                                {toPersianDigits(item.quantity)}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCartItemQty(item.productId, item.quantity + 1)}
                                className="p-2 text-slate-600 hover:text-teal-700"
                                aria-label="افزایش تعداد"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                inputMode="numeric"
                                value={item.lineDiscount > 0 ? String(item.lineDiscount) : ''}
                                onChange={(e) =>
                                  updateCartItemDiscount(item.productId, e.target.value)
                                }
                                placeholder="تخفیف سطر"
                                className="w-20 px-2 py-1 text-[11px] bg-white border border-slate-200 rounded text-center tabular-nums focus:outline-none focus:border-teal-600"
                              />
                              <span className="text-xs font-extrabold text-slate-900 tabular-nums whitespace-nowrap">
                                {formatNumber(item.lineTotal)}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Payment Method */}
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">روش تسویه فاکتور</div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-3 gap-1.5">
                    {PAY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPayOption(opt.id)}
                        className={`py-2 px-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                          payOption === opt.id
                            ? 'bg-teal-50 border-teal-600 text-teal-800'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Order Discount & Notes */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      تخفیف کل فاکتور (تومان)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={orderDiscount}
                      onChange={(e) => setOrderDiscount(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      یادداشت سفارش
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="اختیاری..."
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                    />
                  </div>
                </div>

                {/* Totals */}
                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>جمع اقلام ({toPersianDigits(cartTotals.totalQty)} عدد)</span>
                    <span className="tabular-nums font-medium">{formatToman(cartTotals.subtotal)}</span>
                  </div>
                  {cartTotals.discount > 0 && (
                    <div className="flex justify-between text-amber-700">
                      <span>تخفیف</span>
                      <span className="tabular-nums font-medium">
                        {formatToman(cartTotals.discount)}-
                      </span>
                    </div>
                  )}
                  {cartTotals.taxAmount > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>مالیات ({toPersianDigits(cartTotals.taxPercent)}٪)</span>
                      <span className="tabular-nums font-medium">
                        {formatToman(cartTotals.taxAmount)}
                      </span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-slate-200 flex justify-between items-center text-sm font-extrabold text-slate-900">
                    <span>مبلغ قابل پرداخت</span>
                    <span className="tabular-nums text-teal-800">
                      {formatToman(cartTotals.totalAmount)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSaveOfflineInvoice}
                  disabled={cart.length === 0}
                  className="w-full py-3 px-4 text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-xl transition-colors flex items-center justify-center gap-2"
                >
                  <CloudOff className="w-4 h-4" />
                  <span>
                    {editingOfflineId ? 'ذخیره تغییرات فاکتور آفلاین' : 'ثبت فاکتور در صف آفلاین'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Mobile Sticky Bottom Bar */}
          {!showCheckoutOnMobile && !mobileScanOpen && (
            <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 p-2.5 shadow-lg flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {toPersianDigits(cartTotals.totalQty)} قلم
                </div>
                <div className="text-sm font-extrabold text-teal-800 tabular-nums truncate">
                  {formatToman(cartTotals.totalAmount)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setUnknownBarcode(null);
                    setMobileScanOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-extrabold text-white bg-slate-900 hover:bg-slate-800 active:scale-95 rounded-xl whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" />
                  <span>اسکن</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCheckoutOnMobile(true)}
                  className="px-4 py-2.5 text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap"
                >
                  ثبت فاکتور
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Queue & Transfer */}
      {activeSubTab === 'queue' && (
        <div className="space-y-4">
          {/* Shared IndexedDB Offline Queue (synced automatically when online) */}
          {offlineCoordinator && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    صف مشترک آفلاین (IndexedDB) — {toPersianDigits(idbQueue.length)} فاکتور
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    هر فاکتور شناسه یکتا دارد تا در اتصال مجدد بدون ثبت تکراری ارسال شود. وضعیت تنها پس از تأیید سرور به «ارسال شد» تغییر می‌کند.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isFlushingIdb || idbPendingCount === 0}
                  onClick={() => void handleFlushSharedOfflineQueue()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-lg whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {isFlushingIdb
                      ? 'در حال ارسال...'
                      : `ارسال صف (${toPersianDigits(idbPendingCount)})`}
                  </span>
                </button>
              </div>

              {idbQueue.length === 0 ? (
                <div className="text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-lg py-5 text-center">
                  هنوز فاکتوری از موبایل در صف IndexedDB ثبت نشده است.
                </div>
              ) : (
                <div className="space-y-2">
                  {idbQueue.slice(0, 30).map((qItem) => {
                    const p = qItem.payload as {
                      contactName?: string;
                      totalAmount?: number;
                      items?: unknown[];
                    };
                    return (
                      <div
                        key={qItem.operationId}
                        className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {qItem.status === 'sent' ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                            ) : qItem.status === 'rejected' ? (
                              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                            ) : (
                              <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                            )}
                            <span className="font-bold text-slate-900 tabular-nums">
                              {qItem.tempNumber}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                                qItem.status === 'sent'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : qItem.status === 'rejected'
                                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                                    : 'bg-amber-50 text-amber-900 border-amber-200'
                              }`}
                            >
                              {qItem.status === 'sent'
                                ? 'ارسال شد'
                                : qItem.status === 'rejected'
                                  ? 'ردشده'
                                  : qItem.status === 'syncing'
                                    ? 'در حال ارسال'
                                    : OFFLINE_PENDING_PRINT_LABEL}
                            </span>
                            {qItem.officialNumber && (
                              <span className="text-emerald-800 font-bold tabular-nums">
                                ← شماره اصلی: {qItem.officialNumber}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 tabular-nums">
                            <span>مشتری: {p.contactName || 'حضوری'}</span>
                            <span>
                              اقلام: {toPersianDigits(Array.isArray(p.items) ? p.items.length : 0)}
                            </span>
                            <span className="font-bold text-teal-800">
                              {formatToman(Number(p.totalAmount) || 0)}
                            </span>
                          </div>
                          {qItem.error && (
                            <div className="text-[11px] text-rose-700">{qItem.error}</div>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {formatOfflineTimestamp(qItem.sentAt || qItem.createdAt)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Catalog Package Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Database className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-600 leading-relaxed">
                <span className="font-bold text-slate-900">بسته کاتالوگ آفلاین: </span>
                قبل از قطع اینترنت، آخرین لیست کالاها و مشتریان را ذخیره یا به موبایل انتقال دهید.
                <span className="text-slate-400 mr-1 tabular-nums">
                  (آخرین بروزرسانی: {formatOfflineTimestamp(catalogSnapshot.exportedAt)})
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportCatalogJson}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileJson className="w-3.5 h-3.5" />
                <span>خروجی فایل کاتالوگ</span>
              </button>
              <button
                type="button"
                onClick={handleCopyCatalogCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
                <span>کد کاتالوگ</span>
              </button>
              <button
                type="button"
                onClick={() => catalogFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>بارگذاری کاتالوگ در موبایل</span>
              </button>
              <input
                ref={catalogFileRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportCatalogFile}
                className="hidden"
              />
            </div>
          </div>

          {/* Transfer Actions Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 leading-relaxed">
                <div className="font-bold text-slate-900 mb-0.5">
                  صف فاکتورهای آفلاین: {toPersianDigits(pendingInvoices.length)} منتظر انتقال ·{' '}
                  {toPersianDigits(syncedQueueInvoices.length)} منتقل شده
                </div>
                <p>
                  داده‌های این نسخه روی حافظه داخلی دستگاه ذخیره می‌شوند. برای انتقال در همین دستگاه از
                  «انتقال مستقیم» و برای ارسال از موبایل به کامپیوتر اصلی از فایل یا کد انتقال استفاده کنید.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={pendingInvoices.length === 0}
                  onClick={() => handleSyncQueueInvoices(pendingInvoices)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>انتقال مستقیم همه ({toPersianDigits(pendingInvoices.length)})</span>
                </button>
                <button
                  type="button"
                  disabled={pendingInvoices.length === 0}
                  onClick={() => handleExportTransferJson(pendingInvoices)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  <span>خروجی فایل JSON</span>
                </button>
                <button
                  type="button"
                  disabled={pendingInvoices.length === 0}
                  onClick={() =>
                    handleGenerateTransferCode(
                      pendingInvoices,
                      `کد انتقال ${toPersianDigits(pendingInvoices.length)} فاکتور آفلاین`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>کد / اشتراک به سیستم اصلی</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowWebhookPanel((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>وب‌سرویس</span>
                </button>
              </div>
            </div>

            {showWebhookPanel && (
              <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={syncUrl}
                  onChange={(e) => setSyncUrl(e.target.value)}
                  placeholder="https://your-server.example/api/mizan-offline-sync"
                  className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-lg text-left focus:outline-none focus:border-teal-600"
                />
                <button
                  type="button"
                  disabled={isPostingWebhook || pendingInvoices.length === 0}
                  onClick={handleSendToWebhook}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 disabled:bg-slate-300 rounded-lg whitespace-nowrap"
                >
                  {isPostingWebhook ? 'در حال ارسال...' : 'ارسال POST به سرور'}
                </button>
              </div>
            )}
          </div>

          {/* Queue List */}
          {queue.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center space-y-2">
              <Layers className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-700">صف فاکتورهای آفلاین خالی است</div>
              <p className="text-xs text-slate-500">
                از تب «صدور سریع موبایل» می‌توانید حتی بدون اینترنت فاکتور فروش ثبت کنید.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {queue.map((inv) => {
                const linkedMainInvoice = inv.syncedInvoiceId
                  ? state.invoices.find((x) => x.id === inv.syncedInvoiceId)
                  : undefined;

                return (
                  <div
                    key={inv.offlineId}
                    className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                          {inv.localNumber}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                            inv.status === 'synced'
                              ? 'bg-teal-50 text-teal-800 border-teal-200'
                              : inv.status === 'error'
                                ? 'bg-red-50 text-red-800 border-red-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {inv.status === 'synced'
                            ? 'منتقل شده'
                            : inv.status === 'error'
                              ? 'خطا در انتقال'
                              : 'در انتظار انتقال'}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {formatJalaliDate(inv.date)} · {inv.deviceLabel}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span>
                          مشتری: <strong className="text-slate-800">{inv.contactName}</strong>
                        </span>
                        <span className="tabular-nums">
                          اقلام: {toPersianDigits(inv.items.length)} ردیف
                        </span>
                        <span>
                          تسویه:{' '}
                          {inv.paidAmount === 0
                            ? 'نسیه'
                            : getPaymentMethodLabel(inv.paymentMethod)}
                        </span>
                        <span className="font-bold text-teal-800 tabular-nums">
                          {formatToman(inv.totalAmount)}
                        </span>
                      </div>

                      {inv.status === 'synced' && (inv.syncedInvoiceNumber || inv.syncedVoucherNumber) && (
                        <div className="text-[11px] text-teal-700 font-medium tabular-nums">
                          فاکتور اصلی: {inv.syncedInvoiceNumber ?? '—'}
                          {inv.syncedVoucherNumber ? ` · سند حسابداری: ${inv.syncedVoucherNumber}` : ''}
                        </div>
                      )}

                      {inv.status === 'error' && inv.errorMessage && (
                        <div className="flex items-center gap-1.5 text-[11px] text-red-700 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{inv.errorMessage}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {inv.status !== 'synced' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSyncQueueInvoices([inv])}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>انتقال</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleGenerateTransferCode([inv], `کد انتقال ${inv.localNumber}`)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
                            title="تولید کد انتقال تکی"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>ارسال کد</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLoadForEdit(inv)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                            title="ویرایش فاکتور آفلاین"
                            aria-label="ویرایش"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        </>
                      )}

                      {linkedMainInvoice && (
                        <button
                          type="button"
                          onClick={() => setPreviewMainInvoice(linkedMainInvoice)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>مشاهده و چاپ</span>
                        </button>
                      )}

                      {confirmDeleteId === inv.offlineId ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteQueued(inv.offlineId)}
                            className="px-2 py-1 text-[11px] font-bold text-white bg-red-600 hover:bg-red-700 rounded-md"
                          >
                            تأیید حذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-[11px] text-slate-600 bg-slate-100 rounded-md"
                          >
                            لغو
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(inv.offlineId)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                          title="حذف از صف"
                          aria-label="حذف"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Receive / Import on Main System */}
      {activeSubTab === 'receive' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  ورود فاکتورهای ارسال‌شده از موبایل به سیستم اصلی
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  فایل JSON دریافتی از موبایل را بارگذاری کنید یا کد انتقال (MIZAN-OFF1) را در کادر زیر
                  بچسبانید تا برای هر فاکتور، سند حسابداری خودکار صادر و موجودی انبار بروزرسانی شود.
                </p>
              </div>
              <button
                type="button"
                onClick={() => transferFileRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                <span>انتخاب فایل JSON</span>
              </button>
              <input
                ref={transferFileRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportTransferFile}
                className="hidden"
              />
            </div>

            <div className="space-y-2">
              <textarea
                rows={4}
                dir="ltr"
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="کد انتقال MIZAN-OFF1:... یا محتوای JSON فاکتورهای آفلاین را اینجا جای‌گذاری کنید..."
                className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-600 text-left"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleParseImportText(importText)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-lg"
                >
                  بررسی و پیش‌نمایش بسته
                </button>
                {importText && (
                  <button
                    type="button"
                    onClick={() => {
                      setImportText('');
                      setParsedPackage(null);
                      setImportError(null);
                      setImportResults([]);
                    }}
                    className="px-3 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
                  >
                    پاک کردن
                  </button>
                )}
              </div>
            </div>

            {importError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{importError}</span>
              </div>
            )}
          </div>

          {parsedPackage && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-700 space-y-0.5">
                  <div className="font-bold text-slate-900">
                    بسته دریافتی از: {parsedPackage.deviceLabel} ({toPersianDigits(parsedPackage.invoices.length)} فاکتور)
                  </div>
                  <div className="text-slate-500 tabular-nums">
                    زمان خروجی: {formatOfflineTimestamp(parsedPackage.exportedAt)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCommitImportedPackage}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>ثبت فاکتورهای جدید و صدور اسناد حسابداری</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">شماره آفلاین</th>
                      <th className="py-2.5 px-3 font-semibold">تاریخ</th>
                      <th className="py-2.5 px-3 font-semibold">مشتری</th>
                      <th className="py-2.5 px-3 font-semibold">اقلام</th>
                      <th className="py-2.5 px-3 font-semibold">مبلغ کل</th>
                      <th className="py-2.5 px-3 font-semibold">وضعیت تطبیق</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedPackage.invoices.map((inv) => {
                      const isDup = syncedIds.has(inv.offlineId);
                      return (
                        <tr key={inv.offlineId} className={isDup ? 'bg-slate-50/70 text-slate-400' : ''}>
                          <td className="py-2.5 px-3 font-bold tabular-nums">{inv.localNumber}</td>
                          <td className="py-2.5 px-3 tabular-nums">{formatJalaliDate(inv.date)}</td>
                          <td className="py-2.5 px-3">{inv.contactName}</td>
                          <td className="py-2.5 px-3 tabular-nums">
                            {toPersianDigits(inv.items.length)} ردیف
                          </td>
                          <td className="py-2.5 px-3 font-bold tabular-nums">
                            {formatToman(inv.totalAmount)}
                          </td>
                          <td className="py-2.5 px-3">
                            {isDup ? (
                              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[11px] font-medium">
                                تکراری (قبلاً ثبت شده)
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-semibold">
                                جدید / آماده ثبت
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {importResults.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="text-xs font-bold text-slate-900">نتیجه انتقال به سیستم اصلی</div>
              <div className="space-y-1.5">
                {importResults.map((res, idx) => (
                  <div
                    key={`${res.localNumber}-${idx}`}
                    className={`p-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                      res.status === 'imported'
                        ? 'bg-teal-50 border-teal-200 text-teal-900'
                        : res.status === 'error'
                          ? 'bg-red-50 border-red-200 text-red-900'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    <div className="tabular-nums">
                      <span className="font-bold ml-2">{res.localNumber}:</span>
                      <span>{res.message}</span>
                    </div>
                    {res.invoice && (
                      <button
                        type="button"
                        onClick={() => setPreviewMainInvoice(res.invoice ?? null)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-teal-200 text-teal-800 font-semibold hover:bg-teal-50"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>مشاهده و چاپ</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Transfer / Catalog Code Modal */}
      {transferCodeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTransferCodeModal(null);
          }}
        >
          <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 shadow-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">{transferCodeModal.title}</h3>
              <button
                type="button"
                onClick={() => setTransferCodeModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                aria-label="بستن"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              این کد را کپی یا از طریق پیام‌رسان ارسال کنید و در سیستم اصلی در بخش «دریافت در سیستم اصلی»
              جای‌گذاری نمایید.
            </p>
            <textarea
              readOnly
              rows={5}
              dir="ltr"
              value={transferCodeModal.code}
              className="w-full p-3 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg text-left select-all focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopyText(transferCodeModal.code)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                {copiedCode ? <Check className="w-4 h-4" /> : <ClipboardCopy className="w-4 h-4" />}
                <span>{copiedCode ? 'کپی شد' : 'کپی کد انتقال'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleWebShareCode(transferCodeModal.code, transferCodeModal.title)
                }
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
              >
                <Share2 className="w-4 h-4" />
                <span>اشتراک‌گذاری</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Portrait One-Handed Mobile Barcode Scanner Split View (reuses shared CameraBarcodeScanner) */}
      {mobileScanOpen && (
        <div
          className="fixed inset-0 z-[80] bg-white flex flex-col overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-label="اسکن بارکد فاکتور فروش آفلاین موبایل"
        >
          {/* TOP: Shared CameraBarcodeScanner in docked portrait mode */}
          <CameraBarcodeScanner
            open={mobileScanOpen}
            variant="docked"
            defaultContinuous={true}
            soundEnabled={state.settings.hyperBeepOnScan !== false}
            onClose={() => setMobileScanOpen(false)}
            onScanCode={handleOfflineCameraScan}
            onManualSearch={handleUnknownBarcodeManualSearch}
          />

          {/* Catalog timestamp + unknown barcode inline strip */}
          <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2 text-[10px] text-slate-600 shrink-0 tabular-nums">
            <span className="truncate">
              {isOnline ? 'متصل' : 'آفلاین'} · کاتالوگ محلی: {toPersianDigits(activeCachedProductsForScan.length)} کالا
            </span>
            <span className="truncate">
              آخرین بروزرسانی: {formatOfflineTimestamp(catalogLastUpdatedAt || catalogSnapshot.exportedAt)}
            </span>
          </div>

          {unknownBarcode && (
            <div className="px-3 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-[11px] text-amber-950 shrink-0">
              <div className="min-w-0 truncate">
                <strong className="font-bold">بارکد ناشناخته:</strong>{' '}
                <span dir="ltr" className="font-mono">
                  {unknownBarcode}
                </span>{' '}
                <span className="text-amber-800">(تعریف کالا فقط آنلاین)</span>
              </div>
              <button
                type="button"
                onClick={() => handleUnknownBarcodeManualSearch(unknownBarcode)}
                className="px-2.5 py-1 rounded-md bg-amber-600 text-white font-bold shrink-0"
              >
                جستجوی دستی
              </button>
            </div>
          )}

          {/* BOTTOM: Scrollable Scanned Items List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-white">
            {cart.length === 0 ? (
              <div className="h-full min-h-[140px] flex flex-col items-center justify-center p-6 text-center text-xs text-slate-400 gap-2">
                <Camera className="w-7 h-7 text-slate-300" />
                <span>بارکد کالا را جلوی دوربین پشت بگیرید تا خودکار به فاکتور اضافه شود.</span>
                <button
                  type="button"
                  onClick={() => handleUnknownBarcodeManualSearch('')}
                  className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold text-xs"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>جستجوی دستی کالا</span>
                </button>
              </div>
            ) : (
              cart.map((item) => (
                <div
                  key={`${item.productId}-${item.unitPrice}`}
                  className="px-3 py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {item.productName}
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                      فی: {formatNumber(item.unitPrice)} · جمع: {formatToman(item.lineTotal)}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateCartItemQty(item.productId, item.quantity - 1)}
                      aria-label="کاهش تعداد"
                      className="w-9 h-9 rounded-lg border border-slate-300 bg-slate-50 active:bg-slate-200 flex items-center justify-center"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="min-w-[28px] text-center text-sm font-extrabold tabular-nums">
                      {toPersianDigits(item.quantity)}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCartItemQty(item.productId, item.quantity + 1)}
                      aria-label="افزایش تعداد"
                      className="w-9 h-9 rounded-lg border border-teal-600 bg-teal-50 text-teal-800 active:bg-teal-100 flex items-center justify-center"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* BOTTOM THUMB ACTION BAR: Running Total + One-Handed Checkout */}
          <div className="p-3 bg-slate-900 text-white border-t border-slate-800 flex items-center justify-between gap-2.5 shrink-0">
            <div className="min-w-0">
              <div className="text-[11px] text-slate-300 tabular-nums">
                {toPersianDigits(cartTotals.totalQty)} عدد ({toPersianDigits(cart.length)} قلم)
              </div>
              <div className="text-base font-extrabold text-teal-300 tabular-nums truncate">
                {formatToman(cartTotals.totalAmount)}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleUnknownBarcodeManualSearch('')}
                className="p-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
                aria-label="جستجوی دستی"
              >
                <Search className="w-5 h-5" />
              </button>
              <button
                type="button"
                disabled={cart.length === 0}
                onClick={() => {
                  setMobileScanOpen(false);
                  setShowCheckoutOnMobile(true);
                }}
                className="px-4 py-3 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:bg-slate-700 disabled:text-slate-400 text-sm font-extrabold whitespace-nowrap"
              >
                تکمیل فاکتور
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Synced Main Invoice Preview & Print */}
      <InvoicePreviewModal
        invoice={previewMainInvoice}
        onClose={() => setPreviewMainInvoice(null)}
      />
    </div>
  );
};
