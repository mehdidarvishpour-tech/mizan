import React, { useEffect, useMemo, useState } from 'react';
import { Barcode, Layers, ImagePlus, Plus, Trash2, X } from 'lucide-react';
import type {
  CustomerTier,
  PriceRuleBasis,
  Product,
  ProductPriceRule,
  ProductSerialRecord,
  ProductUnit,
  ProductVariantStock,
} from '../types/store';
import { formatDecimal, formatJalaliDate, formatToman, toPersianDigits } from '../utils/format';
import {
  makeVariantId,
  normalizeVariantToken,
  parseSerialList,
  PRESET_COLORS,
  PRESET_SIZES,
} from '../utils/productVariants';
import { compressImageToDataUrl } from '../utils/restaurant';
import { Modal } from './Modal';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';

type EditorTab = 'general' | 'units_location' | 'variants' | 'barcodes' | 'pricing' | 'tax';

const ALL_UNITS: ProductUnit[] = [
  'عدد',
  'بسته',
  'باکس',
  'کارتن',
  'کیلوگرم',
  'گرم',
  'متر',
  'دستگاه',
];

const BASIS_LABELS: Record<PriceRuleBasis, string> = {
  unit: 'تکی (عدد / واحد جز)',
  pack: 'بسته',
  box: 'باکس',
  carton: 'کارتن',
  quantity: 'شرطی (بر اساس تعداد)',
};

const TIER_LABELS: Record<CustomerTier, string> = {
  all: 'همه مشتریان',
  excellent: 'مشتری عالی',
  vip: 'مشتری ویژه',
  wholesale: 'عمده‌فروش',
  retail: 'خرده‌فروش (مصرف‌کننده)',
  partner: 'همکار تجاری',
};

interface ProductEditorModalProps {
  open: boolean;
  onClose: () => void;
  editingProduct: Product | null;
  suggestedSku: string;
  initialBarcode?: string;
  onSave: (data: Omit<Product, 'id' | 'createdAt'>, existingId: string | null) => void;
  onRequestReopen?: () => void;
}

const SwitchRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ title, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
    <div>
      <div className="text-xs font-bold text-slate-900">{title}</div>
      <div className="text-[11px] text-slate-500 mt-0.5">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
        checked ? 'bg-teal-700' : 'bg-slate-300'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
          checked ? '-translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const ProductEditorModal: React.FC<ProductEditorModalProps> = ({
  open,
  onClose,
  editingProduct,
  suggestedSku,
  initialBarcode,
  onSave,
  onRequestReopen,
}) => {
  const { state } = useStore();
  const [tab, setTab] = useState<EditorTab>('general');
  const [error, setError] = useState('');

  // General
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('لوازم برقی آشپزخانه');
  const [subCategory, setSubCategory] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isWeighted, setIsWeighted] = useState(false);
  const [pluCode, setPluCode] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [notes, setNotes] = useState('');

  // Units & Warehouse location
  const [unit, setUnit] = useState<ProductUnit>('عدد');
  const [majorUnit, setMajorUnit] = useState<ProductUnit>('کارتن');
  const [unitConversionRatio, setUnitConversionRatio] = useState('1');
  const [stock, setStock] = useState('0');
  const [minStock, setMinStock] = useState('5');
  const [warehouseNumber, setWarehouseNumber] = useState('انبار ۱');
  const [aisleNumber, setAisleNumber] = useState('');
  const [shelfNumber, setShelfNumber] = useState('');

  // Serial, Size & Color variants
  const [trackSerial, setTrackSerial] = useState(false);
  const [trackSizeColor, setTrackSizeColor] = useState(false);
  const [sizes, setSizes] = useState<string[]>([]);
  const [colors, setColors] = useState<string[]>([]);
  const [variantStocks, setVariantStocks] = useState<ProductVariantStock[]>([]);
  const [serialNumbers, setSerialNumbers] = useState<ProductSerialRecord[]>([]);
  const [newSizeInput, setNewSizeInput] = useState('');
  const [newColorInput, setNewColorInput] = useState('');
  const [bulkSerialInput, setBulkSerialInput] = useState('');
  const [serialDefaultSize, setSerialDefaultSize] = useState('');
  const [serialDefaultColor, setSerialDefaultColor] = useState('');
  const [serialFilter, setSerialFilter] = useState<'all' | 'in_stock' | 'sold'>('all');

  // Alternate Barcodes
  const [alternateBarcodes, setAlternateBarcodes] = useState<string[]>([]);
  const [newBarcodeInput, setNewBarcodeInput] = useState('');

  // Pricing & Customer Tiers
  const [purchasePrice, setPurchasePrice] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [consumerPrice, setConsumerPrice] = useState('');
  const [priceRules, setPriceRules] = useState<ProductPriceRule[]>([]);

  // Draft new price rule
  const [ruleBasis, setRuleBasis] = useState<PriceRuleBasis>('carton');
  const [ruleMinQty, setRuleMinQty] = useState('6');
  const [ruleTier, setRuleTier] = useState<CustomerTier>('wholesale');
  const [rulePrice, setRulePrice] = useState('');
  const [ruleNote, setRuleNote] = useState('');

  // Tax Info
  const [isTaxable, setIsTaxable] = useState(true);
  const [taxRate, setTaxRate] = useState<number>(10);
  const [taxProductId, setTaxProductId] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab('general');
    setError('');
    setNewBarcodeInput('');
    setNewSizeInput('');
    setNewColorInput('');
    setBulkSerialInput('');
    setSerialDefaultSize('');
    setSerialDefaultColor('');
    setSerialFilter('all');
    setRulePrice('');
    setRuleNote('');

    if (editingProduct) {
      setSku(editingProduct.sku);
      setBarcode(editingProduct.barcode ?? '');
      setName(editingProduct.name);
      setCategory(editingProduct.category);
      setSubCategory(editingProduct.subCategory ?? '');
      setIsActive(editingProduct.isActive !== false);
      setIsWeighted(Boolean(editingProduct.isWeighted));
      setPluCode(editingProduct.pluCode ?? '');
      setImageUrl(editingProduct.imageUrl ?? '');
      setNotes(editingProduct.notes ?? '');

      setUnit(editingProduct.unit);
      setMajorUnit(editingProduct.majorUnit ?? 'کارتن');
      setUnitConversionRatio(String(editingProduct.unitConversionRatio ?? 1));
      setStock(String(editingProduct.stock));
      setMinStock(String(editingProduct.minStock));
      setWarehouseNumber(editingProduct.warehouseNumber ?? 'انبار ۱');
      setAisleNumber(editingProduct.aisleNumber ?? '');
      setShelfNumber(editingProduct.shelfNumber ?? '');

      setAlternateBarcodes(editingProduct.alternateBarcodes ?? []);
      setPurchasePrice(String(editingProduct.purchasePrice));
      setSalePrice(String(editingProduct.salePrice));
      setConsumerPrice(editingProduct.consumerPrice ? String(editingProduct.consumerPrice) : '');
      setPriceRules(editingProduct.priceRules ?? []);

      setTrackSerial(Boolean(editingProduct.trackSerial));
      setTrackSizeColor(Boolean(editingProduct.trackSizeColor));
      setSizes(editingProduct.sizes ?? []);
      setColors(editingProduct.colors ?? []);
      setVariantStocks(editingProduct.variantStocks ?? []);
      setSerialNumbers(editingProduct.serialNumbers ?? []);

      setIsTaxable(editingProduct.isTaxable !== false);
      setTaxRate(editingProduct.taxRate ?? 10);
      setTaxProductId(editingProduct.taxProductId ?? '');
    } else {
      setSku(suggestedSku);
      setBarcode((initialBarcode ?? '').trim());
      setName('');
      setCategory('عمومی');
      setSubCategory('');
      setIsActive(true);
      setIsWeighted(false);
      setPluCode('');
      setImageUrl('');
      setNotes('');

      setUnit('عدد');
      setMajorUnit('کارتن');
      setUnitConversionRatio('12');
      setStock('0');
      setMinStock('5');
      setWarehouseNumber(
        state.warehouses.find((w) => w.isDefault)?.code ??
          state.warehouses[0]?.code ??
          'انبار ۱'
      );
      setAisleNumber('');
      setShelfNumber('');

      setAlternateBarcodes([]);
      setPurchasePrice('');
      setSalePrice('');
      setConsumerPrice('');
      setPriceRules([]);

      setTrackSerial(false);
      setTrackSizeColor(false);
      setSizes([]);
      setColors([]);
      setVariantStocks([]);
      setSerialNumbers([]);

      setIsTaxable(true);
      setTaxRate(10);
      setTaxProductId('');
    }
  }, [open, editingProduct, suggestedSku, initialBarcode, state.warehouses]);

  const addAlternateBarcode = () => {
    const cleaned = newBarcodeInput.trim();
    if (!cleaned) return;
    if (cleaned === barcode.trim() || alternateBarcodes.includes(cleaned)) {
      setNewBarcodeInput('');
      return;
    }
    setAlternateBarcodes((prev) => [...prev, cleaned]);
    setNewBarcodeInput('');
  };

  const addSizeToken = (raw: string) => {
    const val = raw.trim();
    if (!val) return;
    const norm = normalizeVariantToken(val);
    if (sizes.some((s) => normalizeVariantToken(s) === norm)) return;
    setSizes((prev) => [...prev, val]);
    setTrackSizeColor(true);
    setNewSizeInput('');
  };

  const removeSizeToken = (val: string) => {
    setSizes((prev) => prev.filter((s) => s !== val));
    if (serialDefaultSize === val) setSerialDefaultSize('');
  };

  const addColorToken = (raw: string) => {
    const val = raw.trim();
    if (!val) return;
    const norm = normalizeVariantToken(val);
    if (colors.some((c) => normalizeVariantToken(c) === norm)) return;
    setColors((prev) => [...prev, val]);
    setTrackSizeColor(true);
    setNewColorInput('');
  };

  const removeColorToken = (val: string) => {
    setColors((prev) => prev.filter((c) => c !== val));
    if (serialDefaultColor === val) setSerialDefaultColor('');
  };

  const generateVariantMatrix = () => {
    const sList = sizes.length > 0 ? sizes : [''];
    const cList = colors.length > 0 ? colors : [''];
    if (sizes.length === 0 && colors.length === 0) return;
    setVariantStocks((prev) => {
      const next = [...prev];
      for (const s of sList) {
        for (const c of cList) {
          const ns = normalizeVariantToken(s);
          const nc = normalizeVariantToken(c);
          const exists = next.some(
            (v) =>
              normalizeVariantToken(v.size) === ns &&
              normalizeVariantToken(v.color) === nc
          );
          if (!exists) {
            next.push({
              id: makeVariantId(s || undefined, c || undefined),
              size: s || undefined,
              color: c || undefined,
              stock: 0,
            });
          }
        }
      }
      return next;
    });
    setTrackSizeColor(true);
  };

  const addSerialsFromInput = () => {
    const parsed = parseSerialList(bulkSerialInput);
    if (parsed.length === 0) return;
    setSerialNumbers((prev) => {
      const existingSet = new Set(prev.map((r) => normalizeVariantToken(r.serial)));
      const additions: ProductSerialRecord[] = [];
      for (const ser of parsed) {
        const norm = normalizeVariantToken(ser);
        if (existingSet.has(norm)) continue;
        existingSet.add(norm);
        additions.push({
          serial: ser,
          size: serialDefaultSize.trim() || undefined,
          color: serialDefaultColor.trim() || undefined,
          status: 'in_stock',
          purchasePrice: Math.max(0, Math.round(Number(purchasePrice) || 0)) || undefined,
        });
      }
      return [...additions, ...prev];
    });
    setTrackSerial(true);
    setBulkSerialInput('');
  };

  const addPriceRule = () => {
    const pVal = Math.max(0, Math.round(Number(rulePrice) || 0));
    if (pVal <= 0) return;
    const baseSale = Math.max(0, Number(salePrice) || 0);
    const discountPercent =
      baseSale > 0 && pVal < baseSale
        ? Number((((baseSale - pVal) / baseSale) * 100).toFixed(1))
        : undefined;

    const newRule: ProductPriceRule = {
      id: `pr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      basis: ruleBasis,
      minQuantity: Math.max(1, Math.floor(Number(ruleMinQty) || 1)),
      customerTier: ruleTier,
      price: pVal,
      discountPercent,
      note: ruleNote.trim() || undefined,
    };
    setPriceRules((prev) => [...prev, newRule]);
    setRulePrice('');
    setRuleNote('');
  };

  const productDraftPayload = useMemo(
    () => ({
      editingProductId: editingProduct?.id ?? null,
      tab,
      sku,
      barcode,
      name,
      category,
      subCategory,
      isActive,
      isWeighted,
      pluCode,
      imageUrl,
      notes,
      unit,
      majorUnit,
      unitConversionRatio,
      stock,
      minStock,
      warehouseNumber,
      aisleNumber,
      shelfNumber,
      trackSerial,
      trackSizeColor,
      sizes,
      colors,
      variantStocks,
      serialNumbers,
      alternateBarcodes,
      purchasePrice,
      salePrice,
      priceRules,
      isTaxable,
      taxRate,
      taxProductId,
    }),
    [
      editingProduct,
      tab,
      sku,
      barcode,
      name,
      category,
      subCategory,
      isActive,
      isWeighted,
      pluCode,
      imageUrl,
      notes,
      unit,
      majorUnit,
      unitConversionRatio,
      stock,
      minStock,
      warehouseNumber,
      aisleNumber,
      shelfNumber,
      trackSerial,
      trackSizeColor,
      sizes,
      colors,
      variantStocks,
      serialNumbers,
      alternateBarcodes,
      purchasePrice,
      salePrice,
      priceRules,
      isTaxable,
      taxRate,
      taxProductId,
    ]
  );

  const { clearSavedDraft: clearProductSavedDraft } = useFormCrashDraft<typeof productDraftPayload>({
    formId: 'product_editor_form',
    view: 'inventory',
    label: 'فرم تعریف/ویرایش کالا',
    summary: name.trim() || sku.trim() || barcode.trim() || undefined,
    isDirty:
      open &&
      (name.trim().length > 0 ||
        barcode.trim().length > 0 ||
        salePrice.trim().length > 0 ||
        purchasePrice.trim().length > 0 ||
        notes.trim().length > 0 ||
        Boolean(editingProduct)),
    data: productDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setTab(d.tab ?? 'general');
      setSku(d.sku || '');
      setBarcode(d.barcode || '');
      setName(d.name || '');
      setCategory(d.category || 'عمومی');
      setSubCategory(d.subCategory || '');
      setIsActive(d.isActive ?? true);
      setIsWeighted(Boolean(d.isWeighted));
      setPluCode(d.pluCode || '');
      setImageUrl(d.imageUrl || '');
      setNotes(d.notes || '');
      setUnit(d.unit ?? 'عدد');
      setMajorUnit(d.majorUnit ?? 'کارتن');
      setUnitConversionRatio(d.unitConversionRatio || '1');
      setStock(d.stock || '0');
      setMinStock(d.minStock || '5');
      setWarehouseNumber(d.warehouseNumber || 'انبار ۱');
      setAisleNumber(d.aisleNumber || '');
      setShelfNumber(d.shelfNumber || '');
      setTrackSerial(Boolean(d.trackSerial));
      setTrackSizeColor(Boolean(d.trackSizeColor));
      setSizes(Array.isArray(d.sizes) ? d.sizes : []);
      setColors(Array.isArray(d.colors) ? d.colors : []);
      setVariantStocks(Array.isArray(d.variantStocks) ? d.variantStocks : []);
      setSerialNumbers(Array.isArray(d.serialNumbers) ? d.serialNumbers : []);
      setAlternateBarcodes(Array.isArray(d.alternateBarcodes) ? d.alternateBarcodes : []);
      setPurchasePrice(d.purchasePrice || '');
      setSalePrice(d.salePrice || '');
      setPriceRules(Array.isArray(d.priceRules) ? d.priceRules : []);
      setIsTaxable(d.isTaxable ?? true);
      setTaxRate(typeof d.taxRate === 'number' ? d.taxRate : 10);
      setTaxProductId(d.taxProductId || '');
      setError('');
      onRequestReopen?.();
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setTab('general');
      setError('وارد کردن نام کالا الزامی است.');
      return;
    }
    if (!sku.trim()) {
      setTab('general');
      setError('کد کالا (SKU) را وارد کنید.');
      return;
    }
    const normalizeNumStr = (raw: string) =>
      raw
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[,\s٬،]/g, '');
    const saleNum = Math.round(Number(normalizeNumStr(salePrice)) || 0);
    if (saleNum <= 0) {
      setTab('pricing');
      setError('قیمت فروش پایه باید بزرگتر از صفر باشد.');
      return;
    }

    onSave(
      {
        sku: sku.trim(),
        barcode: barcode.trim() || undefined,
        alternateBarcodes,
        name: name.trim(),
        category: category.trim() || 'عمومی',
        subCategory: subCategory.trim() || undefined,
        unit,
        majorUnit,
        unitConversionRatio: Math.max(1, Number(normalizeNumStr(unitConversionRatio)) || 1),
        isActive,
        isWeighted,
        pluCode: isWeighted ? pluCode.trim() || undefined : undefined,
        purchasePrice: Math.max(0, Math.round(Number(normalizeNumStr(purchasePrice)) || 0)),
        salePrice: saleNum,
        consumerPrice:
          consumerPrice.trim() && Number(normalizeNumStr(consumerPrice)) > 0
            ? Math.round(Number(normalizeNumStr(consumerPrice)))
            : undefined,
        priceBatches: editingProduct?.priceBatches,
        stock: Math.max(0, Math.floor(Number(normalizeNumStr(stock)) || 0)),
        minStock: Math.max(0, Math.floor(Number(normalizeNumStr(minStock)) || 0)),
        isTaxable,
        taxRate: isTaxable ? taxRate : 0,
        taxProductId: taxProductId.trim() || undefined,
        priceRules,
        warehouseNumber: warehouseNumber.trim() || undefined,
        aisleNumber: aisleNumber.trim() || undefined,
        shelfNumber: shelfNumber.trim() || undefined,
        imageUrl: imageUrl.trim() || undefined,
        notes: notes.trim() || undefined,
        trackSerial,
        trackSizeColor,
        sizes: sizes.length > 0 ? sizes : undefined,
        colors: colors.length > 0 ? colors : undefined,
        variantStocks: variantStocks.length > 0 ? variantStocks : undefined,
        serialNumbers: serialNumbers.length > 0 ? serialNumbers : undefined,
      },
      editingProduct?.id ?? null
    );
    clearProductSavedDraft();
    onClose();
  };

  const inStockSerialCount = serialNumbers.filter((s) => s.status === 'in_stock').length;
  const filteredSerials = serialNumbers.filter((s) =>
    serialFilter === 'all' ? true : s.status === serialFilter
  );

  const tabs: { id: EditorTab; label: string }[] = [
    { id: 'general', label: 'مشخصات اصلی' },
    { id: 'units_location', label: 'واحدها و محل انبار' },
    {
      id: 'variants',
      label: `سریال، سایز و رنگ${
        inStockSerialCount || variantStocks.length
          ? ` (${toPersianDigits(inStockSerialCount || variantStocks.length)})`
          : ''
      }`,
    },
    {
      id: 'barcodes',
      label: `بارکدهای مشابه${alternateBarcodes.length ? ` (${toPersianDigits(alternateBarcodes.length)})` : ''}`,
    },
    {
      id: 'pricing',
      label: `قیمت‌گذاری و سطح مشتری${priceRules.length ? ` (${toPersianDigits(priceRules.length)})` : ''}`,
    },
    { id: 'tax', label: 'اطلاعات مالیاتی' },
  ];

  const baseSaleNum = Number(salePrice) || 0;
  const ratioNum = Math.max(1, Number(unitConversionRatio) || 1);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingProduct ? `ویرایش پرونده کالا — ${editingProduct.name}` : 'تعریف پرونده کامل کالای جدید'}
      subtitle="مدیریت کد کالا، بارکدهای مشابه، واحد کل/جز و نسبت تبدیل، قیمت‌گذاری شرطی و مشتریان، محل قفسه و اطلاعات مالیاتی"
      size="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-6">
        {error && (
          <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}

        {/* Section Tabs */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                tab === t.id
                  ? 'bg-white text-teal-800 font-semibold shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="min-h-[340px]">
          {/* 1. مشخصات اصلی */}
          {tab === 'general' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    کد کالا (SKU) *
                  </label>
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="K-1005"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نام کامل کالا *
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="مثلاً: اسپرسوساز نیمه‌صنعتی نوا مدل ۱۴۹"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    بارکد اصلی کالا
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="6260123400011"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    گروه کالا (دسته‌بندی اصلی)
                  </label>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="لوازم برقی آشپزخانه"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    زیرگروه کالا
                  </label>
                  <input
                    type="text"
                    value={subCategory}
                    onChange={(e) => setSubCategory(e.target.value)}
                    placeholder="مثلاً: قهوه‌ساز و اسپرسوساز"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              {/* تصویر کالا / غذا */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="w-20 h-20 rounded-xl border border-slate-300 bg-white overflow-hidden flex items-center justify-center shrink-0 relative">
                  {imageUrl.trim() ? (
                    <>
                      <img
                        src={imageUrl}
                        alt={name || 'تصویر غذا'}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setImageUrl('')}
                        title="حذف تصویر"
                        className="absolute top-1 left-1 p-0.5 bg-slate-900/75 text-white rounded-full hover:bg-red-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </>
                  ) : (
                    <ImagePlus className="w-7 h-7 text-slate-300" />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-2 w-full">
                  <div className="text-xs font-bold text-slate-900">
                    تصویر کالا / عکس غذا (جهت نمایش در منوی رستورانی)
                  </div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <label className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>آپلود تصویر از سیستم</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const compressed = await compressImageToDataUrl(file, 420, 0.78);
                            setImageUrl(compressed);
                          } catch {
                            setError('امکان بارگذاری این فایل تصویر وجود ندارد.');
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={imageUrl.startsWith('data:') ? '' : imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="یا لینک مستقیم تصویر (https://...)"
                      className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:border-teal-700"
                    />
                  </div>
                  <div className="text-[10px] text-slate-500">
                    تصاویر آپلودشده به‌صورت خودکار بهینه و فشرده می‌شوند تا نرم‌افزار سریع باقی بماند.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <SwitchRow
                  title="وضعیت کالا: فعال"
                  description="کالای غیرفعال در لیست جستجوی سریع فاکتور جدید نمایش داده نمی‌شود."
                  checked={isActive}
                  onChange={setIsActive}
                />
                <SwitchRow
                  title="کالای وزنی (ترازویی)"
                  description="مناسب کالاهای فله‌ای که با ترازوی بارکدزن وزن‌کشی و فروخته می‌شوند."
                  checked={isWeighted}
                  onChange={setIsWeighted}
                />
              </div>

              {isWeighted && (
                <div className="max-w-xs">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    کد PLU ترازو
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={pluCode}
                    onChange={(e) => setPluCode(e.target.value)}
                    placeholder="مثلاً: 104"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  توضیحات و مشخصات فنی
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مشخصات گارانتی، برند، کشور سازنده و..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>
            </div>
          )}

          {/* 2. واحدها و محل انبار */}
          {tab === 'units_location' && (
            <div className="space-y-6">
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                <div className="text-xs font-bold text-slate-900">
                  واحدهای اندازه‌گیری و نسبت تبدیل
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      واحد جز (واحد پایه)
                    </label>
                    <select
                      value={unit}
                      onChange={(e) => setUnit(e.target.value as ProductUnit)}
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {ALL_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      واحد کل (بسته‌بندی بزرگ)
                    </label>
                    <select
                      value={majorUnit}
                      onChange={(e) => setMajorUnit(e.target.value as ProductUnit)}
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {ALL_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      نسبت تبدیل (تعداد واحد جز در واحد کل)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={unitConversionRatio}
                      onChange={(e) => setUnitConversionRatio(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
                <div className="text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3.5 py-2 tabular-nums">
                  معادله تبدیل: هر ۱ {majorUnit} معادل {formatDecimal(ratioNum)} {unit} است.
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {!editingProduct ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      موجودی اولیه انبار (به واحد جز: {unit})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={stock}
                      onChange={(e) => setStock(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                ) : (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 flex items-center">
                    موجودی فعلی: <strong className="mx-1 text-slate-900 tabular-nums">{formatDecimal(editingProduct.stock)} {editingProduct.unit}</strong>
                    (برای تغییر تعداد از تعدیل موجودی یا فاکتور خرید استفاده کنید)
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نقطه سفارش (حداقل موجودی هشدار)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={minStock}
                    onChange={(e) => setMinStock(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                <div className="text-xs font-bold text-slate-900">
                  آدرس‌دهی فیزیکی کالا در انبار و فروشگاه
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      شماره / نام انبار
                    </label>
                    <select
                      value={warehouseNumber}
                      onChange={(e) => setWarehouseNumber(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    >
                      {state.warehouses.map((wh) => (
                        <option key={wh.id} value={wh.code}>
                          {wh.code} — {wh.name}
                          {!wh.isActive ? ' (غیرفعال)' : ''}
                        </option>
                      ))}
                      {warehouseNumber &&
                        !state.warehouses.some((wh) => wh.code === warehouseNumber) && (
                          <option value={warehouseNumber}>{warehouseNumber}</option>
                        )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      شماره لاین (راهرو)
                    </label>
                    <input
                      type="text"
                      value={aisleNumber}
                      onChange={(e) => setAisleNumber(e.target.value)}
                      placeholder="مثلاً: لاین A یا لاین ۳"
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      شماره قفسه / ردیف
                    </label>
                    <input
                      type="text"
                      value={shelfNumber}
                      onChange={(e) => setShelfNumber(e.target.value)}
                      placeholder="مثلاً: قفسه ۲ طبقه بالا"
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. سریال، سایز و رنگ */}
          {tab === 'variants' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <SwitchRow
                  title="ردیابی با شماره سریال / IMEI"
                  description="هر عدد کالا دارای سریال یکتا در خرید و فروش، گارانتی و گزارشات ردیابی می‌شود."
                  checked={trackSerial}
                  onChange={setTrackSerial}
                />
                <SwitchRow
                  title="کنترل بر اساس سایز و رنگ"
                  description="امکان ثبت موجودی، بارکد و قیمت مجزا برای ترکیبات سایز و رنگ کالا در فاکتورها."
                  checked={trackSizeColor}
                  onChange={setTrackSizeColor}
                />
              </div>

              {/* Size & Color definitions */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="text-xs font-bold text-slate-900 flex items-center justify-between">
                    <span>سایزهای مجاز کالا</span>
                    <span className="text-[11px] font-normal text-slate-500 tabular-nums">
                      {toPersianDigits(sizes.length)} سایز
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newSizeInput}
                      onChange={(e) => setNewSizeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addSizeToken(newSizeInput);
                        }
                      }}
                      placeholder="مثلاً: L یا ۴۲"
                      className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                    <button
                      type="button"
                      onClick={() => addSizeToken(newSizeInput)}
                      className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      افزودن
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PRESET_SIZES.map((s) => {
                      const active = sizes.some(
                        (x) => normalizeVariantToken(x) === normalizeVariantToken(s)
                      );
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => (active ? removeSizeToken(s) : addSizeToken(s))}
                          className={`px-2 py-1 text-[11px] rounded border transition-colors tabular-nums ${
                            active
                              ? 'bg-teal-700 text-white border-teal-700 font-semibold'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-teal-500'
                          }`}
                        >
                          {s}
                        </button>
                      );
                    })}
                  </div>
                  {sizes.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-1.5">
                      {sizes.map((s) => (
                        <span
                          key={s}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-slate-300 rounded text-slate-800"
                        >
                          <span>{s}</span>
                          <button
                            type="button"
                            onClick={() => removeSizeToken(s)}
                            className="text-slate-400 hover:text-red-700"
                            aria-label="حذف سایز"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="text-xs font-bold text-slate-900 flex items-center justify-between">
                    <span>رنگ‌های مجاز کالا</span>
                    <span className="text-[11px] font-normal text-slate-500 tabular-nums">
                      {toPersianDigits(colors.length)} رنگ
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newColorInput}
                      onChange={(e) => setNewColorInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addColorToken(newColorInput);
                        }
                      }}
                      placeholder="مثلاً: سرمه‌ای یا زیتونی"
                      className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                    <button
                      type="button"
                      onClick={() => addColorToken(newColorInput)}
                      className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      افزودن
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PRESET_COLORS.map((c) => {
                      const active = colors.some(
                        (x) => normalizeVariantToken(x) === normalizeVariantToken(c)
                      );
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => (active ? removeColorToken(c) : addColorToken(c))}
                          className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                            active
                              ? 'bg-teal-700 text-white border-teal-700 font-semibold'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-teal-500'
                          }`}
                        >
                          {c}
                        </button>
                      );
                    })}
                  </div>
                  {colors.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-1.5">
                      {colors.map((c) => (
                        <span
                          key={c}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-slate-300 rounded text-slate-800"
                        >
                          <span>{c}</span>
                          <button
                            type="button"
                            onClick={() => removeColorToken(c)}
                            className="text-slate-400 hover:text-red-700"
                            aria-label="حذف رنگ"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Variant Stock Matrix */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <Layers className="w-4 h-4 text-teal-700" />
                    <span>موجودی، بارکد و قیمت اختصاصی سایز × رنگ</span>
                  </div>
                  <button
                    type="button"
                    disabled={sizes.length === 0 && colors.length === 0}
                    onClick={generateVariantMatrix}
                    className="px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg disabled:opacity-40"
                  >
                    ایجاد خودکار ترکیبات سایز × رنگ
                  </button>
                </div>
                {variantStocks.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    پس از افزودن سایز یا رنگ، روی «ایجاد خودکار ترکیبات» بزنید یا با ثبت فاکتور خرید/فروش به‌طور خودکار ایجاد می‌شوند.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-right">
                      <thead>
                        <tr className="bg-slate-50/70 border-b border-slate-200 text-slate-600 font-semibold">
                          <th className="py-2 px-3">سایز</th>
                          <th className="py-2 px-3">رنگ</th>
                          <th className="py-2 px-3 w-28 text-center">موجودی</th>
                          <th className="py-2 px-3">بارکد اختصاصی</th>
                          <th className="py-2 px-3 w-36">قیمت فروش جایگزین</th>
                          <th className="py-2 px-2 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {variantStocks.map((vs) => (
                          <tr key={vs.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-medium text-slate-900">
                              {vs.size || '—'}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-900">
                              {vs.color || '—'}
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min={0}
                                value={vs.stock}
                                onChange={(e) => {
                                  const nextStock = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                  setVariantStocks((prev) =>
                                    prev.map((row) =>
                                      row.id === vs.id ? { ...row, stock: nextStock } : row
                                    )
                                  );
                                }}
                                className="w-full px-2 py-1 text-center border border-slate-300 rounded tabular-nums"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="text"
                                dir="ltr"
                                value={vs.barcode ?? ''}
                                placeholder="اختیاری"
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setVariantStocks((prev) =>
                                    prev.map((row) =>
                                      row.id === vs.id
                                        ? { ...row, barcode: val || undefined }
                                        : row
                                    )
                                  );
                                }}
                                className="w-full px-2 py-1 text-left border border-slate-300 rounded tabular-nums"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min={0}
                                value={vs.priceOverride ?? ''}
                                placeholder="قیمت پایه"
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setVariantStocks((prev) =>
                                    prev.map((row) =>
                                      row.id === vs.id
                                        ? {
                                            ...row,
                                            priceOverride: raw
                                              ? Math.max(0, Math.round(Number(raw) || 0))
                                              : undefined,
                                          }
                                        : row
                                    )
                                  );
                                }}
                                className="w-full px-2 py-1 border border-slate-300 rounded tabular-nums"
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setVariantStocks((prev) => prev.filter((row) => row.id !== vs.id))
                                }
                                className="p-1 text-slate-400 hover:text-red-700"
                                aria-label="حذف ترکیب"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Serial Numbers Manager */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <Barcode className="w-4 h-4 text-teal-700" />
                    <span>مدیریت شماره سریال / IMEI کالا</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] tabular-nums">
                    <span className="text-emerald-700 font-semibold">
                      {toPersianDigits(inStockSerialCount)} موجود
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="text-slate-600">
                      {toPersianDigits(serialNumbers.length - inStockSerialCount)} فروخته‌شده
                    </span>
                  </div>
                </div>

                <div className="p-4 border-b border-slate-200 bg-white space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                    <div className="md:col-span-6">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        افزودن تکی یا گروهی سریال (جدا شده با Enter، کاما یا خط جدید)
                      </label>
                      <textarea
                        rows={2}
                        dir="ltr"
                        value={bulkSerialInput}
                        onChange={(e) => setBulkSerialInput(e.target.value)}
                        placeholder="SN-10001, SN-10002, 356938035643809"
                        className="w-full px-3 py-2 text-xs font-mono text-left border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        سایز پیش‌فرض
                      </label>
                      <select
                        value={serialDefaultSize}
                        onChange={(e) => setSerialDefaultSize(e.target.value)}
                        className="w-full px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">بدون سایز</option>
                        {sizes.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        رنگ پیش‌فرض
                      </label>
                      <select
                        value={serialDefaultColor}
                        onChange={(e) => setSerialDefaultColor(e.target.value)}
                        className="w-full px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">بدون رنگ</option>
                        {colors.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <button
                        type="button"
                        onClick={addSerialsFromInput}
                        className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>ثبت سریال</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: `همه (${toPersianDigits(serialNumbers.length)})` },
                        { id: 'in_stock', label: `موجود (${toPersianDigits(inStockSerialCount)})` },
                        {
                          id: 'sold',
                          label: `فروخته‌شده (${toPersianDigits(serialNumbers.length - inStockSerialCount)})`,
                        },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSerialFilter(f.id)}
                        className={`px-3 py-1 text-[11px] rounded-md border transition-colors ${
                          serialFilter === f.id
                            ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredSerials.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    هیچ شماره سریالی در این وضعیت ثبت نشده است.
                  </div>
                ) : (
                  <div className="max-h-60 overflow-auto">
                    <table className="w-full text-xs text-right">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0">
                          <th className="py-2 px-3">شماره سریال / IMEI</th>
                          <th className="py-2 px-3">سایز / رنگ</th>
                          <th className="py-2 px-3">وضعیت</th>
                          <th className="py-2 px-3">فاکتور خرید</th>
                          <th className="py-2 px-3">فاکتور فروش / مشتری</th>
                          <th className="py-2 px-2 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredSerials.map((rec) => (
                          <tr key={rec.serial} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono font-semibold text-slate-900 tabular-nums" dir="ltr">
                              {rec.serial}
                            </td>
                            <td className="py-2 px-3 text-slate-600">
                              {[rec.size, rec.color].filter(Boolean).join(' · ') || '—'}
                            </td>
                            <td className="py-2 px-3">
                              <span
                                className={`font-semibold ${
                                  rec.status === 'in_stock'
                                    ? 'text-emerald-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {rec.status === 'in_stock' ? 'موجود در انبار' : 'فروخته‌شده'}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-600 tabular-nums">
                              {rec.purchaseInvoiceNumber
                                ? `${rec.purchaseInvoiceNumber}${rec.purchaseDate ? ` (${formatJalaliDate(rec.purchaseDate)})` : ''}`
                                : '—'}
                            </td>
                            <td className="py-2 px-3 text-slate-600 tabular-nums">
                              {rec.saleInvoiceNumber
                                ? `${rec.saleInvoiceNumber}${rec.customerName ? ` — ${rec.customerName}` : ''}`
                                : '—'}
                            </td>
                            <td className="py-2 px-2 text-center">
                              {rec.status === 'in_stock' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSerialNumbers((prev) =>
                                      prev.filter((r) => r.serial !== rec.serial)
                                    )
                                  }
                                  className="p-1 text-slate-400 hover:text-red-700"
                                  title="حذف سریال موجود"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. بارکدهای مشابه */}
          {tab === 'barcodes' && (
            <div className="space-y-5">
              <div className="text-xs text-slate-600 leading-6">
                در صورتی که این کالا دارای بسته‌بندی‌ها یا سری ساخت‌های مختلف با بارکدهای متفاوت است، تمام بارکدهای مشابه را اینجا اضافه کنید تا در صندوق فروش با اسکن هر یک از آن‌ها، همین کالا شناسایی شود.
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  dir="ltr"
                  value={newBarcodeInput}
                  onChange={(e) => setNewBarcodeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addAlternateBarcode();
                    }
                  }}
                  placeholder="بارکد جایگزین را اسکن یا وارد کرده و Enter بزنید..."
                  className="flex-1 px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
                <button
                  type="button"
                  onClick={addAlternateBarcode}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>افزودن بارکد</span>
                </button>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700 flex items-center justify-between">
                  <span>لیست بارکدهای مشابه ثبت‌شده</span>
                  <span className="tabular-nums text-slate-500">
                    {toPersianDigits(alternateBarcodes.length)} بارکد
                  </span>
                </div>
                {alternateBarcodes.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    هنوز بارکد مشابهی برای این کالا ثبت نشده است.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {alternateBarcodes.map((bc, idx) => (
                      <div
                        key={bc}
                        className="px-4 py-2.5 flex items-center justify-between hover:bg-slate-50"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-slate-400 tabular-nums">
                            {toPersianDigits(idx + 1)}.
                          </span>
                          <span className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                            {bc}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setAlternateBarcodes((prev) => prev.filter((item) => item !== bc))
                          }
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                          aria-label="حذف بارکد"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. قیمت‌گذاری بر اساس بسته‌بندی، تعداد و سطح مشتری */}
          {tab === 'pricing' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    قیمت خرید پایه (تومان به ازای هر {unit})
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value)}
                    placeholder="۰"
                    className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    قیمت فروش پایه (تومان به ازای هر {unit}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={salePrice}
                    onChange={(e) => setSalePrice(e.target.value)}
                    placeholder="۰"
                    className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    قیمت مصرف‌کننده پایه (تومان)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={consumerPrice}
                    onChange={(e) => setConsumerPrice(e.target.value)}
                    placeholder="درج‌شده روی کالا"
                    className="w-full px-3 py-2.5 text-sm bg-white border border-amber-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              {editingProduct?.priceBatches && editingProduct.priceBatches.length > 0 && (
                <div className="border border-amber-200 bg-amber-50/40 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-amber-200 text-xs font-bold text-amber-950">
                    سری‌های قیمتی کالا (تشخیص موجودی قدیم و جدید)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-right">
                      <thead>
                        <tr className="bg-amber-50 border-b border-amber-200 text-amber-900 font-semibold">
                          <th className="py-2 px-3">برچسب سری</th>
                          <th className="py-2 px-3">مانده</th>
                          <th className="py-2 px-3">خرید</th>
                          <th className="py-2 px-3">مصرف‌کننده</th>
                          <th className="py-2 px-3">فروش</th>
                          <th className="py-2 px-3">تاریخ / فاکتور</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-100 tabular-nums">
                        {editingProduct.priceBatches.map((b) => (
                          <tr key={b.id}>
                            <td className="py-2 px-3 font-semibold text-slate-900">{b.label || 'سری قیمتی'}</td>
                            <td className="py-2 px-3 font-bold text-slate-800">{toPersianDigits(b.remainingQty)} / {toPersianDigits(b.initialQty)} {unit}</td>
                            <td className="py-2 px-3 text-slate-600">{formatToman(b.purchasePrice)}</td>
                            <td className="py-2 px-3 font-semibold text-amber-800">{formatToman(b.consumerPrice)}</td>
                            <td className="py-2 px-3 font-bold text-teal-800">{formatToman(b.salePrice)}</td>
                            <td className="py-2 px-3 text-slate-500">
                              {b.purchaseDate ? formatJalaliDate(b.purchaseDate) : '—'}
                              {b.purchaseInvoiceNumber ? ` · ${b.purchaseInvoiceNumber}` : ''}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Add Pricing Rule Bar */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="text-xs font-bold text-slate-900">
                  افزودن قانون تغییر قیمت (بر اساس باکس / کارتن / عدد / تعداد شرطی / سطح مشتری)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      مبنای تغییر قیمت
                    </label>
                    <select
                      value={ruleBasis}
                      onChange={(e) => setRuleBasis(e.target.value as PriceRuleBasis)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      {(Object.keys(BASIS_LABELS) as PriceRuleBasis[]).map((k) => (
                        <option key={k} value={k}>
                          {BASIS_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      حداقل تعداد / شرط
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={ruleMinQty}
                      onChange={(e) => setRuleMinQty(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      گروه / سطح مشتری
                    </label>
                    <select
                      value={ruleTier}
                      onChange={(e) => setRuleTier(e.target.value as CustomerTier)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      {(Object.keys(TIER_LABELS) as CustomerTier[]).map((k) => (
                        <option key={k} value={k}>
                          {TIER_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      قیمت فروش واحد (تومان)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={rulePrice}
                      onChange={(e) => setRulePrice(e.target.value)}
                      placeholder={baseSaleNum > 0 ? String(Math.round(baseSaleNum * 0.95)) : '۰'}
                      className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={addPriceRule}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>ثبت قانون قیمت</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={ruleNote}
                  onChange={(e) => setRuleNote(e.target.value)}
                  placeholder="توضیح شرط (اختیاری — مثلاً ویژه فروش فصلی یا خرید بالای یک کارتن)"
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              {/* Existing Pricing Rules Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">مبنای قیمت</th>
                      <th className="py-2.5 px-3 text-center">حداقل تعداد</th>
                      <th className="py-2.5 px-3">سطح مشتری</th>
                      <th className="py-2.5 px-3 text-left">قیمت واحد اعمال‌شده</th>
                      <th className="py-2.5 px-3 text-left">تغییر نسبت به پایه</th>
                      <th className="py-2.5 px-3">شرح</th>
                      <th className="py-2.5 px-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {priceRules.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-400">
                          هنوز قانون قیمت‌گذاری اختصاصی (عمده، ویژه، باکس یا کارتن) تعریف نشده است.
                        </td>
                      </tr>
                    ) : (
                      priceRules.map((rule) => {
                        const diff = baseSaleNum > 0 ? rule.price - baseSaleNum : 0;
                        return (
                          <tr key={rule.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3 font-medium text-slate-900">
                              {BASIS_LABELS[rule.basis]}
                            </td>
                            <td className="py-2.5 px-3 text-center tabular-nums">
                              از {toPersianDigits(rule.minQuantity)} به بالا
                            </td>
                            <td className="py-2.5 px-3 text-teal-800 font-medium">
                              {TIER_LABELS[rule.customerTier]}
                            </td>
                            <td className="py-2.5 px-3 text-left font-bold text-slate-900 tabular-nums">
                              {formatToman(rule.price)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-left tabular-nums font-medium ${
                                diff < 0
                                  ? 'text-emerald-700'
                                  : diff > 0
                                    ? 'text-red-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {baseSaleNum > 0 && diff !== 0
                                ? `${diff < 0 ? 'تخفیف' : 'افزایش'} ${toPersianDigits(
                                    Math.abs(Math.round((diff / baseSaleNum) * 100))
                                  )}٪`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-500">{rule.note ?? '—'}</td>
                            <td className="py-2.5 px-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setPriceRules((prev) => prev.filter((r) => r.id !== rule.id))
                                }
                                className="p-1 text-slate-400 hover:text-red-700"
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
          )}

          {/* 5. اطلاعات مالیاتی */}
          {tab === 'tax' && (
            <div className="space-y-5 max-w-2xl">
              <SwitchRow
                title="مشمول مالیات بر ارزش افزوده"
                description="در صورت غیرفعال بودن، این کالا در صورتحساب‌ها و سامانه مودیان به‌عنوان معاف از مالیات در نظر گرفته می‌شود."
                checked={isTaxable}
                onChange={setIsTaxable}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نرخ مالیات بر ارزش افزوده کالا
                  </label>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    {[0, 9, 10].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        disabled={!isTaxable}
                        onClick={() => setTaxRate(pct)}
                        className={`py-2 text-xs font-medium rounded-md transition-colors disabled:opacity-40 ${
                          isTaxable && taxRate === pct
                            ? 'bg-white text-teal-800 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {pct === 0 ? 'معاف (۰٪)' : `${toPersianDigits(pct)}٪`}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شناسه ۱۳ رقمی کالا / خدمت (سامانه مودیان)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={taxProductId}
                    onChange={(e) => setTaxProductId(e.target.value)}
                    placeholder="2710000149812"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky-like Footer Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
          >
            انصراف
          </button>
          <button
            type="submit"
            className="px-6 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
          >
            {editingProduct ? 'ذخیره تغییرات کالا' : 'ثبت کامل کالا در انبار'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
