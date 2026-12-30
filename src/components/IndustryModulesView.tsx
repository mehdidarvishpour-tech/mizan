import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChefHat,
  Factory,
  Plus,
  ShieldAlert,
  ShoppingBasket,
  Store,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  IndustryModuleId,
  IndustryModulesConfig,
  ProductExpiryBatch,
  RestaurantSalonTable,
  RetailPromoRule,
  ViewTab,
} from '../types/store';
import {
  formatJalaliDate,
  formatNumber,
  formatToman,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { Modal } from './Modal';

type SectionTab = 'ops' | 'reports' | 'control';

interface IndustryModulesViewProps {
  onNavigate?: (tab: ViewTab) => void;
}

const MODULE_META: Record<
  IndustryModuleId,
  { label: string; shortLabel: string; desc: string; icon: React.FC<{ className?: string }> }
> = {
  retail: {
    label: 'ماژول فروشگاهی',
    shortLabel: 'فروشگاهی',
    desc: 'باشگاه مشتریان، تخفیف‌های شرطی، کنترل سایز/رنگ/سریال و شیفت فروش',
    icon: Store,
  },
  hypermarket: {
    label: 'ماژول هایپرمارکتی',
    shortLabel: 'هایپرمارکتی',
    desc: 'کالاهای وزنی و کد PLU ترازو، کنترل تاریخ انقضا، هشدار فسادپذیری و لاین/قفسه',
    icon: ShoppingBasket,
  },
  restaurant: {
    label: 'ماژول رستوران، فست‌فود و کافه',
    shortLabel: 'رستوران و کافه',
    desc: 'مدیریت میزها و سالن، وضعیت سفارش، آشپزخانه، بیرون‌بر و گزارش گردش میز',
    icon: UtensilsCrossed,
  },
  manufacturing: {
    label: 'ماژول تولیدی و صنعتی',
    shortLabel: 'تولیدی و صنعتی',
    desc: 'فرمول ساخت (BOM)، دستور تولید، مصرف مواد، ضایعات و بهای تمام‌شده واحد',
    icon: Factory,
  },
};

function defaultIndustryConfig(): IndustryModulesConfig {
  return {
    activeModule: 'retail',
    loyaltyRatePer100k: 1,
    expiryWarnDays: 30,
    restaurantZones: ['سالن اصلی', 'فضای باز', 'VIP'],
    salonTables: [
      { id: 'tbl-1', number: 1, zone: 'سالن اصلی', capacity: 4, status: 'free', items: [] },
      { id: 'tbl-2', number: 2, zone: 'سالن اصلی', capacity: 4, status: 'free', items: [] },
      { id: 'tbl-3', number: 3, zone: 'سالن اصلی', capacity: 6, status: 'free', items: [] },
      { id: 'tbl-4', number: 4, zone: 'فضای باز', capacity: 4, status: 'free', items: [] },
      { id: 'tbl-5', number: 5, zone: 'VIP', capacity: 8, status: 'free', items: [] },
    ],
    expiryBatches: [],
    retailPromos: [],
    loyaltyAdjustments: {},
  };
}

function daysBetween(fromISO: string, toISO: string): number {
  const a = new Date(fromISO + 'T00:00:00').getTime();
  const b = new Date(toISO + 'T00:00:00').getTime();
  return Math.round((b - a) / 86_400_000);
}

export const IndustryModulesView: React.FC<IndustryModulesViewProps> = ({ onNavigate }) => {
  const {
    state,
    updateSettings,
    addProductionBom,
    deleteProductionBom,
    createProductionOrder,
    completeProductionOrder,
    deleteProductionOrder,
    notify,
  } = useStore();

  const cfg: IndustryModulesConfig = useMemo(
    () => ({ ...defaultIndustryConfig(), ...(state.settings.industryConfig ?? {}) }),
    [state.settings.industryConfig]
  );

  const [activeModule, setActiveModule] = useState<IndustryModuleId>(cfg.activeModule);
  const [section, setSection] = useState<SectionTab>('ops');

  // Retail promo form
  const [promoName, setPromoName] = useState('');
  const [promoPercent, setPromoPercent] = useState('10');
  const [promoMinCart, setPromoMinCart] = useState('500000');

  // Hypermarket expiry batch form
  const [expProductId, setExpProductId] = useState(state.products[0]?.id ?? '');
  const [expBatchNo, setExpBatchNo] = useState('');
  const [expDate, setExpDate] = useState(todayISODate());
  const [expQty, setExpQty] = useState('10');
  const [expShelf, setExpShelf] = useState('');

  // Restaurant table modal
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [newTableNo, setNewTableNo] = useState('');
  const [newTableZone, setNewTableZone] = useState(cfg.restaurantZones[0] ?? 'سالن اصلی');
  const [addItemProductId, setAddItemProductId] = useState(state.products[0]?.id ?? '');
  const [addItemQty, setAddItemQty] = useState('1');

  // Manufacturing BOM modal
  const [bomModalOpen, setBomModalOpen] = useState(false);
  const [bomName, setBomName] = useState('');
  const [bomOutputId, setBomOutputId] = useState(state.products[0]?.id ?? '');
  const [bomOutputQty, setBomOutputQty] = useState('1');
  const [bomLabor, setBomLabor] = useState('50000');
  const [bomOverhead, setBomOverhead] = useState('30000');
  const [bomMaterials, setBomMaterials] = useState<
    Array<{ productId: string; quantity: string; wastePercent: string }>
  >([{ productId: state.products[1]?.id ?? state.products[0]?.id ?? '', quantity: '1', wastePercent: '2' }]);

  // Manufacturing order form
  const [poBomId, setPoBomId] = useState(state.productionBoms?.[0]?.id ?? '');
  const [poQty, setPoQty] = useState('10');
  const [poRawWh, setPoRawWh] = useState(state.warehouses[0]?.id ?? '');
  const [poFinWh, setPoFinWh] = useState(state.warehouses[0]?.id ?? '');
  const [poBatch, setPoBatch] = useState('');

  const industryDraftPayload = useMemo(
    () => ({
      activeModule,
      promoName,
      promoPercent,
      promoMinCart,
      expProductId,
      expBatchNo,
      expDate,
      expQty,
      expShelf,
      newTableNo,
      newTableZone,
      bomModalOpen,
      bomName,
      bomOutputId,
      bomOutputQty,
      bomLabor,
      bomOverhead,
      bomMaterials,
      poBomId,
      poQty,
      poBatch,
    }),
    [
      activeModule,
      promoName,
      promoPercent,
      promoMinCart,
      expProductId,
      expBatchNo,
      expDate,
      expQty,
      expShelf,
      newTableNo,
      newTableZone,
      bomModalOpen,
      bomName,
      bomOutputId,
      bomOutputQty,
      bomLabor,
      bomOverhead,
      bomMaterials,
      poBomId,
      poQty,
      poBatch,
    ]
  );

  useFormCrashDraft<typeof industryDraftPayload>({
    formId: 'industry_modules_forms',
    view: 'industry_modules',
    label: 'فرم‌های ماژول صنفی',
    summary: promoName.trim() || expBatchNo.trim() || bomName.trim() || poBatch.trim() || undefined,
    isDirty:
      promoName.trim().length > 0 ||
      expBatchNo.trim().length > 0 ||
      newTableNo.trim().length > 0 ||
      (bomModalOpen && bomName.trim().length > 0) ||
      poBatch.trim().length > 0,
    data: industryDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (d.activeModule) setActiveModule(d.activeModule);
      setPromoName(d.promoName || '');
      setPromoPercent(d.promoPercent || '10');
      setPromoMinCart(d.promoMinCart || '500000');
      if (d.expProductId) setExpProductId(d.expProductId);
      setExpBatchNo(d.expBatchNo || '');
      setExpDate(d.expDate || todayISODate());
      setExpQty(d.expQty || '10');
      setExpShelf(d.expShelf || '');
      setNewTableNo(d.newTableNo || '');
      if (d.newTableZone) setNewTableZone(d.newTableZone);
      setBomName(d.bomName || '');
      if (d.bomOutputId) setBomOutputId(d.bomOutputId);
      setBomOutputQty(d.bomOutputQty || '1');
      setBomLabor(d.bomLabor || '50000');
      setBomOverhead(d.bomOverhead || '30000');
      if (Array.isArray(d.bomMaterials) && d.bomMaterials.length > 0) setBomMaterials(d.bomMaterials);
      if (d.bomModalOpen) setBomModalOpen(true);
      if (d.poBomId) setPoBomId(d.poBomId);
      setPoQty(d.poQty || '10');
      setPoBatch(d.poBatch || '');
    },
  });

  const saveCfg = (patch: Partial<IndustryModulesConfig>) => {
    updateSettings({ industryConfig: { ...cfg, ...patch } });
  };

  // ==================== Computed Metrics ====================
  const retailStats = useMemo(() => {
    const sales = state.invoices.filter((i) => i.type === 'sale');
    const loyaltyByContact = state.contacts.map((c) => {
      const totalBuy = sales
        .filter((s) => s.contactId === c.id)
        .reduce((sum, s) => sum + s.totalAmount, 0);
      const earned = Math.floor((totalBuy / 100_000) * Math.max(1, cfg.loyaltyRatePer100k));
      const adj = cfg.loyaltyAdjustments[c.id] ?? 0;
      return { contact: c, totalBuy, points: Math.max(0, earned + adj) };
    });
    const variantProducts = state.products.filter((p) => p.trackSizeColor || p.trackSerial);
    return {
      salesCount: sales.length,
      salesTotal: sales.reduce((s, i) => s + i.totalAmount, 0),
      avgBasket: sales.length ? Math.round(sales.reduce((s, i) => s + i.totalAmount, 0) / sales.length) : 0,
      loyaltyByContact: loyaltyByContact.sort((a, b) => b.points - a.points),
      variantProducts,
    };
  }, [state.invoices, state.contacts, state.products, cfg.loyaltyRatePer100k, cfg.loyaltyAdjustments]);

  const hyperStats = useMemo(() => {
    const today = todayISODate();
    const weightedProducts = state.products.filter((p) => p.isWeighted);
    const missingBarcode = state.products.filter((p) => !p.barcode?.trim());
    const batches = cfg.expiryBatches.map((b) => ({
      ...b,
      daysLeft: daysBetween(today, b.expiryDate),
    }));
    const expired = batches.filter((b) => b.daysLeft < 0);
    const expiringSoon = batches.filter((b) => b.daysLeft >= 0 && b.daysLeft <= cfg.expiryWarnDays);
    return { weightedProducts, missingBarcode, batches, expired, expiringSoon };
  }, [state.products, cfg.expiryBatches, cfg.expiryWarnDays]);

  const restaurantStats = useMemo(() => {
    const restSales = state.invoices.filter((i) => i.type === 'sale' && i.screenMode === 'restaurant');
    const dineIn = restSales.filter((i) => i.orderType === 'dine_in').length;
    const takeaway = restSales.filter((i) => i.orderType === 'takeaway').length;
    const delivery = restSales.filter((i) => i.orderType === 'delivery').length;
    const occupied = cfg.salonTables.filter((t) => t.status === 'occupied' || t.status === 'billing').length;
    return { restSales, dineIn, takeaway, delivery, occupied };
  }, [state.invoices, cfg.salonTables]);

  const boms = state.productionBoms ?? [];
  const orders = state.productionOrders ?? [];

  const mfgStats = useMemo(() => {
    const completed = orders.filter((o) => o.status === 'completed');
    const totalProduced = completed.reduce((s, o) => s + o.actualQty, 0);
    const totalWaste = completed.reduce((s, o) => s + o.wasteQty, 0);
    const totalCost = completed.reduce((s, o) => s + o.totalCost, 0);
    const avgYield =
      totalProduced + totalWaste > 0
        ? Math.round((totalProduced / (totalProduced + totalWaste)) * 100)
        : 100;
    return { completedCount: completed.length, totalProduced, totalWaste, totalCost, avgYield };
  }, [orders]);

  const selectedTable = cfg.salonTables.find((t) => t.id === selectedTableId) ?? null;

  // ==================== Handlers ====================
  const handleAddPromo = () => {
    if (!promoName.trim()) return;
    const next: RetailPromoRule = {
      id: `prm-${Date.now()}`,
      name: promoName.trim(),
      discountPercent: Math.max(1, Math.min(90, Number(promoPercent) || 5)),
      minCartAmount: Math.max(0, Number(promoMinCart) || 0),
      isActive: true,
    };
    saveCfg({ retailPromos: [next, ...cfg.retailPromos] });
    setPromoName('');
    notify('کمپین تخفیف فروشگاهی اضافه شد.');
  };

  const handleAddExpiryBatch = () => {
    const prod = state.products.find((p) => p.id === expProductId);
    if (!prod || !expBatchNo.trim()) {
      notify('کالا و شماره سری ساخت را وارد کنید.', 'error');
      return;
    }
    const next: ProductExpiryBatch = {
      id: `exp-${Date.now()}`,
      productId: prod.id,
      productName: prod.name,
      batchNumber: expBatchNo.trim(),
      expiryDate: expDate,
      quantity: Math.max(1, Number(expQty) || 1),
      shelfCode: expShelf.trim() || undefined,
    };
    saveCfg({ expiryBatches: [next, ...cfg.expiryBatches] });
    setExpBatchNo('');
    setExpShelf('');
    notify('بچ تاریخ انقضا ثبت شد.');
  };

  const handleAddTable = () => {
    const num = Number(newTableNo) || Math.max(0, ...cfg.salonTables.map((t) => t.number)) + 1;
    const next: RestaurantSalonTable = {
      id: `tbl-${Date.now()}`,
      number: num,
      zone: newTableZone || 'سالن اصلی',
      capacity: 4,
      status: 'free',
      items: [],
    };
    saveCfg({ salonTables: [...cfg.salonTables, next] });
    setNewTableNo('');
    notify(`میز شماره ${toPersianDigits(num)} اضافه شد.`);
  };

  const handleAddItemToTable = () => {
    if (!selectedTable) return;
    const prod = state.products.find((p) => p.id === addItemProductId);
    if (!prod) return;
    const qty = Math.max(1, Number(addItemQty) || 1);
    const updatedTables = cfg.salonTables.map((t) => {
      if (t.id !== selectedTable.id) return t;
      const existingIdx = t.items.findIndex((i) => i.productId === prod.id);
      const nextItems =
        existingIdx >= 0
          ? t.items.map((i, idx) => (idx === existingIdx ? { ...i, quantity: i.quantity + qty } : i))
          : [...t.items, { productId: prod.id, productName: prod.name, quantity: qty, unitPrice: prod.salePrice }];
      return {
        ...t,
        status: 'occupied' as const,
        openedAt: t.openedAt ?? new Date().toISOString(),
        items: nextItems,
      };
    });
    saveCfg({ salonTables: updatedTables });
  };

  const handleCreateBom = () => {
    const outProd = state.products.find((p) => p.id === bomOutputId);
    if (!outProd) return;
    const materials = bomMaterials
      .filter((m) => m.productId && Number(m.quantity) > 0)
      .map((m) => {
        const p = state.products.find((x) => x.id === m.productId);
        return {
          productId: m.productId,
          productName: p?.name ?? '',
          sku: p?.sku ?? '',
          unit: p?.unit ?? 'عدد',
          quantity: Number(m.quantity),
          wastePercent: Math.max(0, Number(m.wastePercent) || 0),
        };
      });
    const res = addProductionBom({
      code: `BOM-${boms.length + 101}`,
      name: bomName.trim() || `فرمول تولید ${outProd.name}`,
      outputProductId: outProd.id,
      outputProductName: outProd.name,
      outputQty: Math.max(1, Number(bomOutputQty) || 1),
      laborCost: Math.max(0, Number(bomLabor) || 0),
      overheadCost: Math.max(0, Number(bomOverhead) || 0),
      materials,
    });
    if (res.ok) {
      setBomModalOpen(false);
      setBomName('');
      if (res.bom) setPoBomId(res.bom.id);
    } else {
      notify(res.error ?? 'خطا در ثبت فرمول تولید', 'error');
    }
  };

  const handleCreateOrder = () => {
    const res = createProductionOrder({
      date: todayISODate(),
      bomId: poBomId || boms[0]?.id || '',
      plannedQty: Math.max(1, Number(poQty) || 1),
      rawWarehouseId: poRawWh || state.warehouses[0]?.id || '',
      finishedWarehouseId: poFinWh || state.warehouses[0]?.id || '',
      batchNumber: poBatch,
    });
    if (res.ok) setPoBatch('');
    else notify(res.error ?? 'خطا در ثبت دستور تولید', 'error');
  };

  const ActiveIcon = MODULE_META[activeModule].icon;

  return (
    <div className="space-y-5">
      {/* 4 Dedicated Industry Module Switcher Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {(Object.keys(MODULE_META) as IndustryModuleId[]).map((id) => {
          const meta = MODULE_META[id];
          const Icon = meta.icon;
          const isSelected = activeModule === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveModule(id);
                saveCfg({ activeModule: id });
              }}
              className={`text-right p-4 rounded-xl border transition-colors ${
                isSelected
                  ? 'bg-teal-50/80 border-teal-700'
                  : 'bg-white border-slate-200 hover:border-teal-400'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    isSelected ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">{meta.shortLabel}</div>
                  {isSelected && <div className="text-[11px] font-semibold text-teal-800">ماژول فعال</div>}
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-2.5 leading-relaxed">{meta.desc}</p>
            </button>
          );
        })}
      </div>

      {/* Section Header & Operational / Reports / Control Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ActiveIcon className="w-5 h-5 text-teal-700" />
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            {MODULE_META[activeModule].label}
          </h2>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              ['ops', 'عملیات', CheckCircle2],
              ['reports', 'گزارشات', BarChart3],
              ['control', 'کنترل و هشدارها', ShieldAlert],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                section === id
                  ? 'bg-white text-teal-800 font-semibold shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ==================== MODULE 1: RETAIL ==================== */}
      {activeModule === 'retail' && section === 'ops' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">قوانین تخفیف و کمپین‌های فروشگاهی</h3>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('sales')}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  ورود به صفحه فروش
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
              <input
                type="text"
                value={promoName}
                onChange={(e) => setPromoName(e.target.value)}
                placeholder="عنوان کمپین"
                className="sm:col-span-2 px-3 py-2 border border-slate-300 rounded-lg"
              />
              <input
                type="number"
                value={promoPercent}
                onChange={(e) => setPromoPercent(e.target.value)}
                placeholder="درصد"
                className="px-3 py-2 border border-slate-300 rounded-lg tabular-nums"
              />
              <button
                type="button"
                onClick={handleAddPromo}
                className="px-3 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                افزودن کمپین
              </button>
            </div>
            <input
              type="number"
              value={promoMinCart}
              onChange={(e) => setPromoMinCart(e.target.value)}
              placeholder="حداقل مبلغ سبد خرید (تومان)"
              className="w-full sm:w-64 px-3 py-1.5 text-xs border border-slate-200 rounded-lg tabular-nums"
            />
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {cfg.retailPromos.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  هنوز کمپین تخفیفی تعریف نشده است.
                </div>
              ) : (
                cfg.retailPromos.map((pr) => (
                  <div key={pr.id} className="px-4 py-3 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">{pr.name}</div>
                      <div className="text-slate-500 mt-0.5 tabular-nums">
                        {formatNumber(pr.discountPercent)}٪ تخفیف · حداقل سبد {formatToman(pr.minCartAmount)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          saveCfg({
                            retailPromos: cfg.retailPromos.map((x) =>
                              x.id === pr.id ? { ...x, isActive: !x.isActive } : x
                            ),
                          })
                        }
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                          pr.isActive ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}
                      >
                        {pr.isActive ? 'فعال' : 'غیرفعال'}
                      </button>
                      <button
                        type="button"
                        onClick={() => saveCfg({ retailPromos: cfg.retailPromos.filter((x) => x.id !== pr.id) })}
                        className="p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">تنظیمات باشگاه مشتریان</h3>
            <label className="block text-xs space-y-1">
              <span className="text-slate-600">امتیاز به‌ازای هر ۱۰۰,۰۰۰ تومان خرید:</span>
              <input
                type="number"
                min={1}
                value={cfg.loyaltyRatePer100k}
                onChange={(e) => saveCfg({ loyaltyRatePer100k: Math.max(1, Number(e.target.value) || 1) })}
                className="w-32 px-3 py-1.5 border border-slate-300 rounded-lg tabular-nums"
              />
            </label>
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto border border-slate-200 rounded-lg">
              {retailStats.loyaltyByContact.slice(0, 8).map((row) => (
                <div key={row.contact.id} className="px-3 py-2.5 flex items-center justify-between text-xs tabular-nums">
                  <div className="font-semibold text-slate-800 truncate">{row.contact.name}</div>
                  <div className="font-bold text-teal-800">{formatNumber(row.points)} امتیاز</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeModule === 'retail' && section === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 border-b border-slate-200">
            <div className="p-4">
              <div className="text-xs text-slate-500">تعداد فاکتور فروش</div>
              <div className="text-lg font-bold text-slate-900 mt-1 tabular-nums">{formatNumber(retailStats.salesCount)}</div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500">میانگین سبد خرید</div>
              <div className="text-lg font-bold text-teal-800 mt-1 tabular-nums">{formatToman(retailStats.avgBasket)}</div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500">کالاهای دارای سریال/سایز/رنگ</div>
              <div className="text-lg font-bold text-slate-900 mt-1 tabular-nums">{formatNumber(retailStats.variantProducts.length)}</div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4">مشتری</th>
                  <th className="py-3 px-4 text-left">مجموع خرید</th>
                  <th className="py-3 px-4 text-center">امتیاز باشگاه</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {retailStats.loyaltyByContact.map((r) => (
                  <tr key={r.contact.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{r.contact.name}</td>
                    <td className="py-2.5 px-4 text-left">{formatToman(r.totalBuy)}</td>
                    <td className="py-2.5 px-4 text-center font-bold text-teal-800">{formatNumber(r.points)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeModule === 'retail' && section === 'control' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-slate-900">کنترل‌های فروشگاهی</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 tabular-nums">
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-slate-500">کالاهای دارای موجودی کمتر از نقطه سفارش</div>
              <div className="text-xl font-bold text-amber-700 mt-1">
                {formatNumber(state.products.filter((p) => p.stock <= p.minStock).length)} قلم
              </div>
            </div>
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-slate-500">کمپین‌های فعال تخفیف</div>
              <div className="text-xl font-bold text-emerald-700 mt-1">
                {formatNumber(cfg.retailPromos.filter((p) => p.isActive).length)} کمپین
              </div>
            </div>
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-slate-500">کالاهای ردیابی‌شده با سریال / سایز / رنگ</div>
              <div className="text-xl font-bold text-teal-800 mt-1">
                {formatNumber(retailStats.variantProducts.length)} قلم
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODULE 2: HYPERMARKET ==================== */}
      {activeModule === 'hypermarket' && section === 'ops' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">ثبت بچ و کنترل تاریخ انقضای کالاهای قفسه</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                هشدار خودکار برای کالاهای نزدیک به تاریخ انقضا ({formatNumber(cfg.expiryWarnDays)} روز مانده)
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <span className="text-slate-600">روز هشدار انقضا:</span>
              <input
                type="number"
                min={1}
                value={cfg.expiryWarnDays}
                onChange={(e) => saveCfg({ expiryWarnDays: Math.max(1, Number(e.target.value) || 30) })}
                className="w-16 px-2 py-1 border border-slate-300 rounded tabular-nums"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
            <select
              value={expProductId}
              onChange={(e) => setExpProductId(e.target.value)}
              className="sm:col-span-2 px-2.5 py-2 bg-white border border-slate-300 rounded-lg"
            >
              {state.products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <input
              type="text"
              value={expBatchNo}
              onChange={(e) => setExpBatchNo(e.target.value)}
              placeholder="سری ساخت / بچ"
              className="px-2.5 py-2 border border-slate-300 rounded-lg"
            />
            <input
              type="date"
              value={expDate}
              onChange={(e) => setExpDate(e.target.value)}
              className="px-2.5 py-2 border border-slate-300 rounded-lg"
            />
            <input
              type="number"
              min={1}
              value={expQty}
              onChange={(e) => setExpQty(e.target.value)}
              placeholder="تعداد"
              className="px-2.5 py-2 border border-slate-300 rounded-lg tabular-nums"
            />
            <button
              type="button"
              onClick={handleAddExpiryBatch}
              className="px-3 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              ثبت بچ
            </button>
          </div>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3">کالا</th>
                  <th className="py-2.5 px-3">شماره بچ</th>
                  <th className="py-2.5 px-3">تاریخ انقضا</th>
                  <th className="py-2.5 px-3 text-center">تعداد</th>
                  <th className="py-2.5 px-3 text-center">وضعیت</th>
                  <th className="py-2.5 px-3 text-center">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {hyperStats.batches.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      هنوز بچی برای کنترل تاریخ انقضا ثبت نشده است.
                    </td>
                  </tr>
                ) : (
                  hyperStats.batches.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{b.productName}</td>
                      <td className="py-2.5 px-3 font-mono">{b.batchNumber}</td>
                      <td className="py-2.5 px-3">{formatJalaliDate(b.expiryDate)}</td>
                      <td className="py-2.5 px-3 text-center">{formatNumber(b.quantity)}</td>
                      <td className="py-2.5 px-3 text-center font-bold">
                        {b.daysLeft < 0 ? (
                          <span className="text-rose-700">منقضی‌شده</span>
                        ) : b.daysLeft <= cfg.expiryWarnDays ? (
                          <span className="text-amber-700">{formatNumber(b.daysLeft)} روز مانده</span>
                        ) : (
                          <span className="text-emerald-700">سالم ({formatNumber(b.daysLeft)} روز)</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => saveCfg({ expiryBatches: cfg.expiryBatches.filter((x) => x.id !== b.id) })}
                          className="p-1 text-slate-400 hover:text-rose-600"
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
      )}

      {activeModule === 'hypermarket' && section === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-slate-900">گزارش کالاهای وزنی (ترازو / PLU) و قفسه‌ها</h3>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3">کد / PLU</th>
                  <th className="py-2.5 px-3">نام کالا</th>
                  <th className="py-2.5 px-3">لاین / قفسه</th>
                  <th className="py-2.5 px-3 text-left">قیمت فروش</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {hyperStats.weightedProducts.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400">
                      کالای وزنی فعال یافت نشد. از بخش کالاها تیک «وزنی» را فعال کنید.
                    </td>
                  </tr>
                ) : (
                  hyperStats.weightedProducts.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 px-3 font-mono">{p.pluCode || p.sku}</td>
                      <td className="py-2.5 px-3 font-semibold">{p.name}</td>
                      <td className="py-2.5 px-3">{[p.aisleNumber, p.shelfNumber].filter(Boolean).join(' / ') || '—'}</td>
                      <td className="py-2.5 px-3 text-left font-bold">{formatToman(p.salePrice)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeModule === 'hypermarket' && section === 'control' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs tabular-nums">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center gap-1.5 text-rose-700 font-bold">
              <AlertTriangle className="w-4 h-4" />
              <span>بچ‌های منقضی‌شده</span>
            </div>
            <div className="text-2xl font-bold text-slate-900 mt-2">{formatNumber(hyperStats.expired.length)}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-amber-700 font-bold">نزدیک به انقضا</div>
            <div className="text-2xl font-bold text-slate-900 mt-2">{formatNumber(hyperStats.expiringSoon.length)}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-600 font-bold">کالاهای فاقد بارکد ثبت‌شده</div>
            <div className="text-2xl font-bold text-slate-900 mt-2">{formatNumber(hyperStats.missingBarcode.length)}</div>
          </div>
        </div>
      )}

      {/* ==================== MODULE 3: RESTAURANT / FAST-FOOD / CAFE ==================== */}
      {activeModule === 'restaurant' && section === 'ops' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <ChefHat className="w-4 h-4 text-teal-700" />
              <span className="font-bold text-slate-900">نقشه میزها و مدیریت سالن سفارش</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={newTableNo}
                onChange={(e) => setNewTableNo(e.target.value)}
                placeholder="شماره میز"
                className="w-24 px-2.5 py-1.5 border border-slate-300 rounded-lg tabular-nums"
              />
              <select
                value={newTableZone}
                onChange={(e) => setNewTableZone(e.target.value)}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              >
                {cfg.restaurantZones.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAddTable}
                className="inline-flex items-center gap-1 px-3 py-1.5 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن میز</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {cfg.salonTables.map((tbl) => {
              const total = tbl.items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
              const tone =
                tbl.status === 'occupied'
                  ? 'bg-amber-50 border-amber-300'
                  : tbl.status === 'billing'
                    ? 'bg-teal-50 border-teal-400'
                    : tbl.status === 'reserved'
                      ? 'bg-indigo-50 border-indigo-300'
                      : 'bg-white border-slate-200 hover:border-teal-400';
              const statusLabel =
                tbl.status === 'occupied'
                  ? 'اشغال / دارای سفارش'
                  : tbl.status === 'billing'
                    ? 'در انتظار تسویه'
                    : tbl.status === 'reserved'
                      ? 'رزرو شده'
                      : 'آزاد';
              return (
                <button
                  key={tbl.id}
                  type="button"
                  onClick={() => setSelectedTableId(tbl.id)}
                  className={`text-right p-4 rounded-xl border transition-colors ${tone}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-black text-slate-900 tabular-nums">
                      میز {toPersianDigits(tbl.number)}
                    </span>
                    <span className="text-[11px] text-slate-500">{tbl.zone}</span>
                  </div>
                  <div className="text-xs font-semibold mt-2 text-slate-700">{statusLabel}</div>
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {tbl.items.length > 0 ? `${formatNumber(tbl.items.length)} قلم · ${formatToman(total)}` : `ظرفیت ${formatNumber(tbl.capacity)} نفر`}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {activeModule === 'restaurant' && section === 'reports' && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs tabular-nums">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-500">سفارش‌های سالن</div>
            <div className="text-xl font-bold text-slate-900 mt-1">{formatNumber(restaurantStats.dineIn)}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-500">بیرون‌بر</div>
            <div className="text-xl font-bold text-slate-900 mt-1">{formatNumber(restaurantStats.takeaway)}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-500">پیک / ارسال</div>
            <div className="text-xl font-bold text-slate-900 mt-1">{formatNumber(restaurantStats.delivery)}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-500">میزهای فعال هم‌اکنون</div>
            <div className="text-xl font-bold text-amber-700 mt-1">{formatNumber(restaurantStats.occupied)}</div>
          </div>
        </div>
      )}

      {activeModule === 'restaurant' && section === 'control' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 text-xs space-y-2">
          <h3 className="text-sm font-bold text-slate-900">کنترل عملیات آشپزخانه و سالن</h3>
          <p className="text-slate-600 leading-relaxed">
            در حال حاضر <strong>{formatNumber(cfg.salonTables.length)} میز</strong> در{' '}
            <strong>{formatNumber(cfg.restaurantZones.length)} ناحیه سالن</strong> فعال است و{' '}
            <strong>{formatNumber(restaurantStats.occupied)} میز</strong> دارای سفارش باز می‌باشند.
          </p>
        </div>
      )}

      {/* ==================== MODULE 4: MANUFACTURING / INDUSTRIAL ==================== */}
      {activeModule === 'manufacturing' && section === 'ops' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* BOM List */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                فرمول‌های ساخت (BOM) — {formatNumber(boms.length)}
              </span>
              <button
                type="button"
                onClick={() => setBomModalOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>فرمول جدید</span>
              </button>
            </div>
            <div className="divide-y divide-slate-200">
              {boms.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  هنوز فرمول ساخت (BOM) تعریف نشده است.
                </div>
              ) : (
                boms.map((b) => (
                  <div key={b.id} className="p-4 text-xs flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900">{b.name}</div>
                      <div className="text-slate-500 mt-0.5 tabular-nums">
                        محصول: {b.outputProductName} (خروجی {formatNumber(b.outputQty)}) · {formatNumber(b.materials.length)} ماده اولیه
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                        دستمزد: {formatToman(b.laborCost)} · سربار: {formatToman(b.overheadCost)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteProductionBom(b.id)}
                      className="p-1 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Production Orders */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">ثبت و اجرای دستور تولید</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
              <select
                value={poBomId}
                onChange={(e) => setPoBomId(e.target.value)}
                className="sm:col-span-2 px-2.5 py-2 bg-white border border-slate-300 rounded-lg"
              >
                <option value="">انتخاب فرمول تولید...</option>
                {boms.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                value={poQty}
                onChange={(e) => setPoQty(e.target.value)}
                placeholder="تعداد"
                className="px-2.5 py-2 border border-slate-300 rounded-lg tabular-nums"
              />
              <button
                type="button"
                onClick={handleCreateOrder}
                disabled={boms.length === 0}
                className="px-3 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
              >
                صدور دستور تولید
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <select
                value={poRawWh}
                onChange={(e) => setPoRawWh(e.target.value)}
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
              >
                {state.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>مواد اولیه: {w.name}</option>
                ))}
              </select>
              <select
                value={poFinWh}
                onChange={(e) => setPoFinWh(e.target.value)}
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
              >
                {state.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>محصول نهایی: {w.name}</option>
                ))}
              </select>
              <input
                type="text"
                value={poBatch}
                onChange={(e) => setPoBatch(e.target.value)}
                placeholder="شماره بچ / سری تولید"
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg"
              />
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2.5 px-3">شماره</th>
                    <th className="py-2.5 px-3">محصول</th>
                    <th className="py-2.5 px-3 text-center">تعداد</th>
                    <th className="py-2.5 px-3 text-left">بهای واحد</th>
                    <th className="py-2.5 px-3 text-center">وضعیت / اقدام</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 tabular-nums">
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400">
                        هنوز دستور تولیدی ثبت نشده است.
                      </td>
                    </tr>
                  ) : (
                    orders.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2.5 px-3 font-bold">{o.orderNumber}</td>
                        <td className="py-2.5 px-3">{o.outputProductName}</td>
                        <td className="py-2.5 px-3 text-center">{formatNumber(o.actualQty)}</td>
                        <td className="py-2.5 px-3 text-left font-semibold">{formatToman(o.unitCost)}</td>
                        <td className="py-2.5 px-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            {o.status !== 'completed' ? (
                              <button
                                type="button"
                                onClick={() => completeProductionOrder(o.id, { actualQty: o.plannedQty, wasteQty: 0 })}
                                className="px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded"
                              >
                                تکمیل و صدور حواله
                              </button>
                            ) : (
                              <span className="text-emerald-700 font-bold">تکمیل‌شده</span>
                            )}
                            <button
                              type="button"
                              onClick={() => deleteProductionOrder(o.id)}
                              className="p-1 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeModule === 'manufacturing' && (section === 'reports' || section === 'control') && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs tabular-nums">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-500">دستورهای تولید تکمیل‌شده</div>
            <div className="text-xl font-bold text-slate-900 mt-1">{formatNumber(mfgStats.completedCount)}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-500">مجموع تولید سالم</div>
            <div className="text-xl font-bold text-emerald-700 mt-1">{formatNumber(mfgStats.totalProduced)}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-500">ضایعات ثبت‌شده</div>
            <div className="text-xl font-bold text-rose-700 mt-1">{formatNumber(mfgStats.totalWaste)}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-slate-500">بهره‌وری خط تولید</div>
            <div className="text-xl font-bold text-teal-800 mt-1">{formatNumber(mfgStats.avgYield)}٪</div>
          </div>
        </div>
      )}

      {/* Restaurant Table Detail Modal */}
      <Modal
        open={Boolean(selectedTable)}
        onClose={() => setSelectedTableId(null)}
        title={selectedTable ? `مدیریت میز شماره ${toPersianDigits(selectedTable.number)} (${selectedTable.zone})` : ''}
        size="md"
      >
        {selectedTable && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['free', 'آزاد'],
                  ['occupied', 'اشغال'],
                  ['reserved', 'رزرو'],
                  ['billing', 'در انتظار تسویه'],
                ] as const
              ).map(([st, label]) => (
                <button
                  key={st}
                  type="button"
                  onClick={() =>
                    saveCfg({
                      salonTables: cfg.salonTables.map((t) =>
                        t.id === selectedTable.id
                          ? { ...t, status: st, items: st === 'free' ? [] : t.items }
                          : t
                      ),
                    })
                  }
                  className={`px-3 py-1.5 rounded-lg border font-semibold ${
                    selectedTable.status === st
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <select
                value={addItemProductId}
                onChange={(e) => setAddItemProductId(e.target.value)}
                className="flex-1 px-2.5 py-2 bg-white border border-slate-300 rounded-lg"
              >
                {state.products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} — {formatToman(p.salePrice)}</option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                value={addItemQty}
                onChange={(e) => setAddItemQty(e.target.value)}
                className="w-16 px-2 py-2 border border-slate-300 rounded-lg text-center tabular-nums"
              />
              <button
                type="button"
                onClick={handleAddItemToTable}
                className="px-3 py-2 font-bold text-white bg-teal-700 rounded-lg"
              >
                افزودن
              </button>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {selectedTable.items.length === 0 ? (
                <div className="p-4 text-center text-slate-400">سفارشی روی این میز ثبت نشده است.</div>
              ) : (
                selectedTable.items.map((it) => (
                  <div key={it.productId} className="px-3 py-2 flex justify-between tabular-nums">
                    <span className="font-semibold">{it.productName} ×{formatNumber(it.quantity)}</span>
                    <span className="font-bold text-teal-800">{formatToman(it.quantity * it.unitPrice)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Manufacturing BOM Modal */}
      <Modal
        open={bomModalOpen}
        onClose={() => setBomModalOpen(false)}
        title="تعریف فرمول ساخت جدید (BOM)"
        size="lg"
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={bomName}
              onChange={(e) => setBomName(e.target.value)}
              placeholder="نام فرمول ساخت"
              className="px-3 py-2 border border-slate-300 rounded-lg"
            />
            <select
              value={bomOutputId}
              onChange={(e) => setBomOutputId(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-300 rounded-lg"
            >
              {state.products.map((p) => (
                <option key={p.id} value={p.id}>محصول خروجی: {p.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="number"
              min={1}
              value={bomOutputQty}
              onChange={(e) => setBomOutputQty(e.target.value)}
              placeholder="تیراژ خروجی"
              className="px-2.5 py-2 border border-slate-300 rounded-lg tabular-nums"
            />
            <input
              type="number"
              min={0}
              value={bomLabor}
              onChange={(e) => setBomLabor(e.target.value)}
              placeholder="هزینه دستمزد"
              className="px-2.5 py-2 border border-slate-300 rounded-lg tabular-nums"
            />
            <input
              type="number"
              min={0}
              value={bomOverhead}
              onChange={(e) => setBomOverhead(e.target.value)}
              placeholder="هزینه سربار"
              className="px-2.5 py-2 border border-slate-300 rounded-lg tabular-nums"
            />
          </div>
          <div className="space-y-2">
            <div className="flex justify-between font-bold text-slate-700">
              <span>مواد اولیه مصرفی</span>
              <button
                type="button"
                onClick={() =>
                  setBomMaterials((prev) => [
                    ...prev,
                    { productId: state.products[0]?.id ?? '', quantity: '1', wastePercent: '0' },
                  ])
                }
                className="text-teal-700 hover:underline"
              >
                + افزودن ماده اولیه
              </button>
            </div>
            {bomMaterials.map((m, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <select
                  value={m.productId}
                  onChange={(e) =>
                    setBomMaterials((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, productId: e.target.value } : x))
                    )
                  }
                  className="col-span-6 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
                >
                  {state.products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0.01}
                  step="any"
                  value={m.quantity}
                  onChange={(e) =>
                    setBomMaterials((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x))
                    )
                  }
                  placeholder="مقدار"
                  className="col-span-3 px-2 py-1.5 border border-slate-300 rounded-lg text-center tabular-nums"
                />
                <input
                  type="number"
                  min={0}
                  value={m.wastePercent}
                  onChange={(e) =>
                    setBomMaterials((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, wastePercent: e.target.value } : x))
                    )
                  }
                  placeholder="ضایعات ٪"
                  className="col-span-2 px-2 py-1.5 border border-slate-300 rounded-lg text-center tabular-nums"
                />
                <button
                  type="button"
                  disabled={bomMaterials.length === 1}
                  onClick={() => setBomMaterials((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 flex items-center justify-center text-slate-400 hover:text-rose-600 disabled:opacity-30"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBomModalOpen(false)}
              className="px-4 py-2 bg-slate-100 text-slate-700 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleCreateBom}
              className="px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              ذخیره فرمول ساخت
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
