import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Palette,
  Printer,
  RotateCcw,
  Save,
  Tag,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type { LabelPrintKind, LabelTemplateConfig, Product } from '../types/store';
import {
  formatJalaliDate,
  formatNumber,
  formatToman,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import {
  buildBarcodeBars,
  DEFAULT_LABEL_TEMPLATES,
  getBarcodeTotalWidth,
  LABEL_KIND_META,
  resolveLabelPrintSettings,
} from '../utils/labelTemplates';

const BarcodeSvg: React.FC<{ code: string; height?: number }> = ({ code, height = 28 }) => {
  const bars = useMemo(() => buildBarcodeBars(code), [code]);
  const width = getBarcodeTotalWidth(bars);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full max-w-[180px] mx-auto"
      style={{ height: `${height}px` }}
      aria-label={`بارکد ${code}`}
    >
      {bars.map((b, idx) => (
        <rect key={idx} x={b.x} y={0} width={b.w} height={height} fill="#0f172a" />
      ))}
    </svg>
  );
};

interface PrintableCardItem {
  key: string;
  product: Product;
  tagNumber?: string;
  systemQty?: number;
  size?: string;
  color?: string;
  serial?: string;
}

const FONT_SCALE_CLASSES: Record<LabelTemplateConfig['fontSizeScale'], { title: string; price: string; meta: string }> = {
  xs: { title: 'text-[10px]', price: 'text-xs', meta: 'text-[8.5px]' },
  sm: { title: 'text-[11px]', price: 'text-sm', meta: 'text-[9.5px]' },
  md: { title: 'text-xs', price: 'text-base', meta: 'text-[10.5px]' },
  lg: { title: 'text-sm', price: 'text-lg', meta: 'text-[11px]' },
};

export const LabelsAndTagsStudioView: React.FC = () => {
  const { state, updateSettings, notify } = useStore();
  const initialCfg = resolveLabelPrintSettings(state.settings);

  const [kind, setKind] = useState<LabelPrintKind>(initialCfg.activeKind);
  const [templates, setTemplates] = useState<Record<LabelPrintKind, LabelTemplateConfig>>(
    initialCfg.templates
  );
  const [presets, setPresets] = useState(initialCfg.savedPresets);
  const [newPresetName, setNewPresetName] = useState('');
  const [sourceSessionId, setSourceSessionId] = useState<string>('');
  const [selectedCopies, setSelectedCopies] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    state.products.slice(0, 4).forEach((p) => {
      map[p.id] = 1;
    });
    return map;
  });

  const tpl = templates[kind];
  const scale = FONT_SCALE_CLASSES[tpl.fontSizeScale];

  const updateTpl = <K extends keyof LabelTemplateConfig>(
    field: K,
    val: LabelTemplateConfig[K]
  ) => {
    setTemplates((prev) => ({
      ...prev,
      [kind]: { ...prev[kind], [field]: val },
    }));
  };

  const labelDraftPayload = useMemo(
    () => ({ kind, templates, newPresetName }),
    [kind, templates, newPresetName]
  );
  const savedTemplatesJson = useMemo(
    () => JSON.stringify(resolveLabelPrintSettings(state.settings).templates),
    [state.settings]
  );
  const currentTemplatesJson = useMemo(() => JSON.stringify(templates), [templates]);

  const { clearSavedDraft: clearLabelDraft } = useFormCrashDraft<typeof labelDraftPayload>({
    formId: 'label_studio_form',
    view: 'labels_studio',
    label: 'طراحی برچسب و اتیکت کالا',
    summary: newPresetName.trim() || undefined,
    isDirty: currentTemplatesJson !== savedTemplatesJson || newPresetName.trim().length > 0,
    data: labelDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (d.kind) setKind(d.kind);
      if (d.templates) setTemplates(d.templates);
      if (typeof d.newPresetName === 'string') setNewPresetName(d.newPresetName);
    },
  });

  const handleSaveSettings = () => {
    updateSettings({
      labelPrintConfig: {
        activeKind: kind,
        templates,
        savedPresets: presets,
      },
    });
    clearLabelDraft();
    notify(`قالب چاپی «${LABEL_KIND_META[kind].label}» ذخیره شد.`);
  };

  const handleSavePreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) {
      notify('نام قالب دلخواه را وارد کنید.', 'error');
      return;
    }
    const next = [
      { id: `lpr-${Date.now()}`, name: trimmed, kind, template: { ...tpl } },
      ...presets,
    ];
    setPresets(next);
    setNewPresetName('');
    updateSettings({ labelPrintConfig: { activeKind: kind, templates, savedPresets: next } });
    clearLabelDraft();
    notify(`قالب سفارشی «${trimmed}» ذخیره شد.`);
  };

  const handleResetKind = () => {
    setTemplates((prev) => ({ ...prev, [kind]: { ...DEFAULT_LABEL_TEMPLATES[kind] } }));
    notify('قالب به حالت پیش‌فرض بازنشانی شد.', 'info');
  };

  const itemsToPrint: PrintableCardItem[] = useMemo(() => {
    if (kind === 'stocktake_tag' && sourceSessionId) {
      const sess = (state.stocktakingSessions ?? []).find((s) => s.id === sourceSessionId);
      if (sess) {
        return sess.lines
          .map((ln) => {
            const p = state.products.find((x) => x.id === ln.productId);
            if (!p) return null;
            return {
              key: `${sess.id}-${ln.tagNumber}`,
              product: p,
              tagNumber: ln.tagNumber,
              systemQty: ln.systemQty,
            } as PrintableCardItem;
          })
          .filter(Boolean) as PrintableCardItem[];
      }
    }

    const list: PrintableCardItem[] = [];
    for (const p of state.products) {
      const count = selectedCopies[p.id] ?? 0;
      for (let i = 0; i < count; i++) {
        list.push({
          key: `${p.id}-${i}`,
          product: p,
          tagNumber: kind === 'stocktake_tag' ? `${p.sku}-${String(i + 1).padStart(2, '0')}` : undefined,
          systemQty: kind === 'stocktake_tag' ? p.stock : undefined,
          size: p.sizes?.[0],
          color: p.colors?.[0],
          serial: p.serialNumbers?.find((s) => s.status === 'in_stock')?.serial,
        });
      }
    }
    return list;
  }, [kind, sourceSessionId, state.stocktakingSessions, state.products, selectedCopies]);

  const toggleProduct = (id: string) => {
    setSelectedCopies((prev) => ({ ...prev, [id]: prev[id] ? 0 : 1 }));
  };

  const renderLabelCard = (item: PrintableCardItem) => {
    const { product } = item;
    const barcodeVal = product.barcode || product.sku || '100001';
    const locationText = [product.warehouseNumber, product.aisleNumber, product.shelfNumber]
      .filter(Boolean)
      .join(' / ');
    return (
      <div
        key={item.key}
        className="bg-white rounded-md p-2 flex flex-col justify-between overflow-hidden break-inside-avoid"
        style={{
          width: `${tpl.widthMm}mm`,
          minHeight: `${tpl.heightMm}mm`,
          borderWidth: tpl.borderStyle === 'none' ? 0 : 1.5,
          borderStyle: tpl.borderStyle,
          borderColor: tpl.borderColor,
        }}
      >
        <div className="space-y-1 text-center">
          {(tpl.showStoreName || tpl.headerText) && (
            <div
              className="flex items-center justify-between gap-1 border-b pb-0.5 font-bold"
              style={{ borderColor: tpl.borderColor, color: tpl.primaryColor }}
            >
              <span className={`${scale.meta} truncate`}>
                {tpl.showStoreName ? state.settings.storeName : ''}
              </span>
              {tpl.headerText && (
                <span className={`${scale.meta} shrink-0`}>{tpl.headerText}</span>
              )}
            </div>
          )}

          {tpl.showTagNumber && item.tagNumber && (
            <div className={`${scale.meta} font-bold tabular-nums`} style={{ color: tpl.primaryColor }}>
              شماره تگ: {toPersianDigits(item.tagNumber)}
            </div>
          )}

          {tpl.showProductName && (
            <div className={`${scale.title} font-extrabold text-slate-900 leading-tight line-clamp-2`}>
              {product.name}
            </div>
          )}

          <div className={`${scale.meta} text-slate-600 flex flex-wrap justify-center gap-x-2 gap-y-0.5 tabular-nums`}>
            {tpl.showSku && <span>کد: {product.sku}</span>}
            {tpl.showCategory && product.category && <span>گروه: {product.category}</span>}
            {tpl.showUnit && <span>واحد: {product.unit}</span>}
            {tpl.showSizeColor && (item.size || item.color) && (
              <span>{[item.size && `سایز ${item.size}`, item.color && `رنگ ${item.color}`].filter(Boolean).join(' · ')}</span>
            )}
            {tpl.showSerial && item.serial && <span>سریال: {item.serial}</span>}
            {tpl.showWarehouseLocation && locationText && <span>موقعیت: {locationText}</span>}
            {tpl.showDate && <span>تاریخ: {formatJalaliDate(todayISODate())}</span>}
          </div>
        </div>

        <div className="mt-1.5 space-y-1 text-center">
          {tpl.showPrice && (
            <div>
              {tpl.showOldPrice && (
                <div className={`${scale.meta} text-slate-400 line-through tabular-nums`}>
                  {formatToman(Math.round(product.salePrice * 1.1))}
                </div>
              )}
              <div className={`${scale.price} font-black tabular-nums`} style={{ color: tpl.primaryColor }}>
                {formatToman(product.salePrice)}
              </div>
            </div>
          )}

          {tpl.showSystemQty && (
            <div className={`${scale.meta} text-slate-700 font-semibold tabular-nums`}>
              موجودی دفتری: {formatNumber(item.systemQty ?? product.stock)} {product.unit}
            </div>
          )}

          {tpl.showCountBox && (
            <div className="grid grid-cols-2 gap-1 text-[9px] text-slate-600 pt-0.5">
              <div className="border border-slate-400 rounded px-1 py-1 text-right">شمارش ۱:</div>
              <div className="border border-slate-400 rounded px-1 py-1 text-right">شمارش ۲:</div>
            </div>
          )}

          {tpl.showBarcode && (
            <div className="pt-0.5">
              <BarcodeSvg code={barcodeVal} height={kind === 'stocktake_tag' ? 20 : 26} />
              <div className="text-[8.5px] font-mono text-slate-700 tracking-wider">{barcodeVal}</div>
            </div>
          )}

          {tpl.showSignatures && (
            <div className="flex justify-between text-[8.5px] text-slate-500 pt-1 border-t border-dashed border-slate-300">
              <span>امضا شمارشگر: ____</span>
              <span>سرپرست: ____</span>
            </div>
          )}

          {tpl.footerText && (
            <div className="text-[8.5px] text-slate-500 truncate">{tpl.footerText}</div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                چاپ لیبل محصول، اتیکت قیمت و تگ انبارگردانی
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {LABEL_KIND_META[kind].description}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetKind}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>پیش‌فرض</span>
            </button>
            <button
              type="button"
              onClick={handleSaveSettings}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              <span>ذخیره قالب</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={itemsToPrint.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>چاپ ({formatNumber(itemsToPrint.length)})</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit max-w-full overflow-x-auto">
          {(Object.keys(LABEL_KIND_META) as LabelPrintKind[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                kind === k ? 'bg-white text-teal-800 font-semibold shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {LABEL_KIND_META[k].label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Designer & Item Selection Controls */}
        <div className="xl:col-span-5 space-y-4 no-print">
          {/* Template Customization */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
              <Palette className="w-4 h-4 text-teal-700" />
              <span>ویرایشگر قالب چاپی</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-slate-500">عرض (mm)</span>
                <input
                  type="number"
                  min={30}
                  max={200}
                  value={tpl.widthMm}
                  onChange={(e) => updateTpl('widthMm', Number(e.target.value) || 58)}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-md tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">ارتفاع (mm)</span>
                <input
                  type="number"
                  min={20}
                  max={140}
                  value={tpl.heightMm}
                  onChange={(e) => updateTpl('heightMm', Number(e.target.value) || 40)}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-md tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">ستون در سطر</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={tpl.columnsPerRow}
                  onChange={(e) => updateTpl('columnsPerRow', Math.max(1, Math.min(5, Number(e.target.value) || 2)))}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-md tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">اندازه فونت</span>
                <select
                  value={tpl.fontSizeScale}
                  onChange={(e) => updateTpl('fontSizeScale', e.target.value as LabelTemplateConfig['fontSizeScale'])}
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-md"
                >
                  <option value="xs">خیلی کوچک</option>
                  <option value="sm">کوچک</option>
                  <option value="md">متوسط</option>
                  <option value="lg">بزرگ</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-slate-500">رنگ اصلی</span>
                <input
                  type="color"
                  value={tpl.primaryColor}
                  onChange={(e) => updateTpl('primaryColor', e.target.value)}
                  className="w-full h-8 p-0.5 bg-white border border-slate-300 rounded-md cursor-pointer"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">رنگ کادر</span>
                <input
                  type="color"
                  value={tpl.borderColor}
                  onChange={(e) => updateTpl('borderColor', e.target.value)}
                  className="w-full h-8 p-0.5 bg-white border border-slate-300 rounded-md cursor-pointer"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">نوع خط کادر</span>
                <select
                  value={tpl.borderStyle}
                  onChange={(e) => updateTpl('borderStyle', e.target.value as LabelTemplateConfig['borderStyle'])}
                  className="w-full h-8 px-2 bg-white border border-slate-300 rounded-md"
                >
                  <option value="solid">ممتد</option>
                  <option value="dashed">خط‌چین</option>
                  <option value="none">بدون کادر</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <input
                type="text"
                value={tpl.headerText}
                onChange={(e) => updateTpl('headerText', e.target.value)}
                placeholder="عنوان بالای برچسب"
                className="px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
              <input
                type="text"
                value={tpl.footerText}
                onChange={(e) => updateTpl('footerText', e.target.value)}
                placeholder="متن پایین برچسب"
                className="px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px]">
              {(
                [
                  ['showStoreName', 'نام فروشگاه'],
                  ['showProductName', 'نام کالا'],
                  ['showSku', 'کد کالا'],
                  ['showBarcode', 'بارکد'],
                  ['showPrice', 'قیمت فروش'],
                  ['showOldPrice', 'قیمت خط‌خورده'],
                  ['showUnit', 'واحد'],
                  ['showCategory', 'گروه کالا'],
                  ['showSizeColor', 'سایز و رنگ'],
                  ['showSerial', 'شماره سریال'],
                  ['showWarehouseLocation', 'قفسه/انبار'],
                  ['showDate', 'تاریخ چاپ'],
                  ['showTagNumber', 'شماره تگ'],
                  ['showSystemQty', 'موجودی سیستم'],
                  ['showCountBox', 'کادر شمارش'],
                  ['showSignatures', 'محل امضا'],
                ] as const
              ).map(([field, label]) => {
                const on = tpl[field];
                return (
                  <button
                    key={field}
                    type="button"
                    onClick={() => updateTpl(field, !on)}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-right transition-colors ${
                      on ? 'bg-teal-50 border-teal-300 text-teal-900 font-semibold' : 'bg-white border-slate-200 text-slate-500'
                    }`}
                  >
                    <Check className={`w-3 h-3 shrink-0 ${on ? 'text-teal-700' : 'opacity-20'}`} />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            {/* Save custom preset */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="نام برای ذخیره قالب سفارشی..."
                  className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <button
                  type="button"
                  onClick={handleSavePreset}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span>ذخیره الگو</span>
                </button>
              </div>
              {presets.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {presets.map((pr) => (
                    <div
                      key={pr.id}
                      className="inline-flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-md px-2 py-1 text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setKind(pr.kind);
                          setTemplates((prev) => ({ ...prev, [pr.kind]: { ...pr.template } }));
                        }}
                        className="font-semibold text-slate-800 hover:text-teal-800"
                      >
                        {pr.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = presets.filter((x) => x.id !== pr.id);
                          setPresets(next);
                          updateSettings({
                            labelPrintConfig: { activeKind: kind, templates, savedPresets: next },
                          });
                        }}
                        className="text-slate-400 hover:text-rose-600"
                        title="حذف الگو"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Product / Stocktaking Session Selector */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="text-sm font-bold text-slate-900">انتخاب اقلام برای چاپ</div>

            {kind === 'stocktake_tag' && (state.stocktakingSessions?.length ?? 0) > 0 && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  بارگذاری مستقیم از جلسه انبارگردانی:
                </label>
                <select
                  value={sourceSessionId}
                  onChange={(e) => setSourceSessionId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">انتخاب دستی کالاها</option>
                  {(state.stocktakingSessions ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.sessionNumber} — {s.title} ({formatNumber(s.lines.length)} تگ)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(!sourceSessionId || kind !== 'stocktake_tag') && (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {state.products.map((p) => {
                  const copies = selectedCopies[p.id] ?? 0;
                  return (
                    <div key={p.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => toggleProduct(p.id)}
                        className="flex items-center gap-2 min-w-0 text-right flex-1"
                      >
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            copies > 0 ? 'bg-teal-700 border-teal-700 text-white' : 'border-slate-300 bg-white'
                          }`}
                        >
                          {copies > 0 && <Check className="w-3 h-3" />}
                        </span>
                        <span className="truncate font-medium text-slate-900">{p.name}</span>
                      </button>
                      {copies > 0 && (
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={copies}
                          onChange={(e) =>
                            setSelectedCopies((prev) => ({
                              ...prev,
                              [p.id]: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                            }))
                          }
                          className="w-14 px-1.5 py-1 text-center border border-slate-300 rounded tabular-nums"
                          aria-label="تعداد چاپ"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Live Print Sheet Preview */}
        <div className="xl:col-span-7 bg-slate-100 border border-slate-200 rounded-xl p-5 min-h-[420px]">
          <div className="flex items-center justify-between gap-2 mb-4 no-print">
            <div className="text-xs font-bold text-slate-700">
              پیش‌نمایش زنده برگه چاپ ({formatNumber(itemsToPrint.length)} برچسب)
            </div>
            <span className="text-[11px] text-slate-500 tabular-nums">
              {toPersianDigits(tpl.widthMm)}×{toPersianDigits(tpl.heightMm)} میلی‌متر · {formatNumber(tpl.columnsPerRow)} ستون
            </span>
          </div>

          {itemsToPrint.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center text-xs text-slate-500">
              حداقل یک کالا یا جلسه انبارگردانی را برای پیش‌نمایش و چاپ انتخاب کنید.
            </div>
          ) : (
            <div
              className="flex flex-wrap justify-center print:justify-start"
              style={{ gap: `${tpl.gapMm}mm` }}
            >
              {itemsToPrint.map((item) => renderLabelCard(item))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
