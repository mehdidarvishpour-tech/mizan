import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  FileSpreadsheet,
  LayoutTemplate,
  Plus,
  Printer,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  CustomPrintLayout,
  PrintAccentColor,
  PrintLayoutModule,
  PrintLayoutSectionId,
  StoreSettings,
} from '../types/store';
import {
  ACCENT_STYLE_MAP,
  ALL_PRINT_SECTIONS,
  createDefaultLayoutForModule,
  exportCustomLayoutsToExcel,
  getLogoSizeClass,
  PRINT_LAYOUT_MODULE_META,
  PRINT_SECTION_META,
  resolveCustomLayouts,
} from '../utils/customLayouts';
import { formatJalaliDate, formatTimeFa, todayISODate, toPersianDigits } from '../utils/format';

interface PrintLayoutsStudioProps {
  settings: StoreSettings;
  onChangeLayouts: (
    customLayouts: CustomPrintLayout[],
    activeLayoutIds: Partial<Record<PrintLayoutModule, string>>
  ) => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const MODULE_ORDER: PrintLayoutModule[] = [
  'invoice_sale',
  'invoice_purchase',
  'journal_voucher',
  'report',
  'treasury',
  'check',
  'label',
];

const ACCENT_KEYS: PrintAccentColor[] = ['teal', 'slate', 'indigo', 'emerald', 'amber', 'rose'];

export const PrintLayoutsStudio: React.FC<PrintLayoutsStudioProps> = ({
  settings,
  onChangeLayouts,
  onNotify,
}) => {
  const allLayouts = useMemo(() => resolveCustomLayouts(settings), [settings]);
  const activeIds = settings.activeLayoutIds ?? {};

  const [activeModule, setActiveModule] = useState<PrintLayoutModule>('invoice_sale');
  const moduleLayouts = useMemo(
    () => allLayouts.filter((l) => l.module === activeModule),
    [allLayouts, activeModule]
  );

  const [selectedId, setSelectedId] = useState<string>(
    activeIds.invoice_sale ?? moduleLayouts[0]?.id ?? ''
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const selectedLayout = useMemo(() => {
    return (
      moduleLayouts.find((l) => l.id === selectedId) ??
      moduleLayouts.find((l) => l.id === activeIds[activeModule]) ??
      moduleLayouts[0]
    );
  }, [moduleLayouts, selectedId, activeIds, activeModule]);

  const handleSelectModule = (mod: PrintLayoutModule) => {
    setActiveModule(mod);
    const list = allLayouts.filter((l) => l.module === mod);
    const nextId = activeIds[mod] ?? list[0]?.id ?? '';
    setSelectedId(nextId);
    setConfirmDeleteId(null);
  };

  const commitLayout = (next: CustomPrintLayout) => {
    const updated = allLayouts.map((l) =>
      l.id === next.id ? { ...next, updatedAt: new Date().toISOString() } : l
    );
    onChangeLayouts(updated, activeIds);
  };

  const handlePatch = <K extends keyof CustomPrintLayout>(key: K, val: CustomPrintLayout[K]) => {
    if (!selectedLayout) return;
    commitLayout({ ...selectedLayout, [key]: val });
  };

  const handleCreateNew = () => {
    const base = createDefaultLayoutForModule(activeModule);
    const count = moduleLayouts.length + 1;
    const created: CustomPrintLayout = {
      ...base,
      id: `layout_${activeModule}_${Date.now()}`,
      name: `لایوت سفارشی ${toPersianDigits(count)} (${PRINT_LAYOUT_MODULE_META[activeModule].shortLabel})`,
      isDefault: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    onChangeLayouts([...allLayouts, created], activeIds);
    setSelectedId(created.id);
    onNotify?.('لایوت سفارشی جدید ایجاد شد.', 'success');
  };

  const handleDuplicate = () => {
    if (!selectedLayout) return;
    const copy: CustomPrintLayout = {
      ...selectedLayout,
      id: `layout_${activeModule}_${Date.now()}`,
      name: `${selectedLayout.name} (کپی)`,
      isDefault: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    onChangeLayouts([...allLayouts, copy], activeIds);
    setSelectedId(copy.id);
    onNotify?.('کپی لایوت ایجاد شد.', 'success');
  };

  const handleSetActive = (id: string) => {
    const updated = allLayouts.map((l) =>
      l.module === activeModule ? { ...l, isDefault: l.id === id } : l
    );
    onChangeLayouts(updated, { ...activeIds, [activeModule]: id });
    onNotify?.('این لایوت به عنوان قالب پیش‌فرض این بخش فعال شد.', 'success');
  };

  const handleDelete = (id: string) => {
    if (moduleLayouts.length <= 1) {
      onNotify?.('حداقل یک قالب برای هر بخش باید باقی بماند.', 'error');
      return;
    }
    const updated = allLayouts.filter((l) => l.id !== id);
    const remaining = updated.filter((l) => l.module === activeModule);
    const nextActiveIds = { ...activeIds };
    if (nextActiveIds[activeModule] === id && remaining[0]) {
      nextActiveIds[activeModule] = remaining[0].id;
    }
    onChangeLayouts(updated, nextActiveIds);
    setSelectedId(remaining[0]?.id ?? '');
    setConfirmDeleteId(null);
    onNotify?.('لایوت حذف شد.', 'info');
  };

  const handleResetModuleLayout = () => {
    if (!selectedLayout) return;
    const fresh = createDefaultLayoutForModule(activeModule);
    commitLayout({
      ...fresh,
      id: selectedLayout.id,
      name: selectedLayout.name,
      isDefault: selectedLayout.isDefault,
    });
    onNotify?.('چیدمان این لایوت به حالت پیش‌فرض بازگردانی شد.', 'info');
  };

  const moveSection = (secId: PrintLayoutSectionId, dir: -1 | 1) => {
    if (!selectedLayout) return;
    const order = [...(selectedLayout.sectionOrder?.length ? selectedLayout.sectionOrder : ALL_PRINT_SECTIONS)];
    const idx = order.indexOf(secId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    handlePatch('sectionOrder', order);
  };

  const toggleSection = (secId: PrintLayoutSectionId) => {
    if (!selectedLayout) return;
    const set = new Set(selectedLayout.enabledSections ?? ALL_PRINT_SECTIONS);
    if (set.has(secId)) set.delete(secId);
    else set.add(secId);
    handlePatch('enabledSections', Array.from(set));
  };

  const toggleColumn = (colKey: string) => {
    if (!selectedLayout) return;
    const allCols = PRINT_LAYOUT_MODULE_META[activeModule].defaultColumns.map((c) => c.key);
    const set = new Set(selectedLayout.visibleColumns?.length ? selectedLayout.visibleColumns : allCols);
    if (set.has(colKey)) {
      if (set.size <= 1) return;
      set.delete(colKey);
    } else {
      set.add(colKey);
    }
    handlePatch('visibleColumns', Array.from(set));
  };

  if (!selectedLayout) return null;

  const accent = ACCENT_STYLE_MAP[selectedLayout.accentColor] ?? ACCENT_STYLE_MAP.teal;
  const moduleMeta = PRINT_LAYOUT_MODULE_META[activeModule];
  const orderedSections =
    selectedLayout.sectionOrder?.length > 0 ? selectedLayout.sectionOrder : ALL_PRINT_SECTIONS;
  const enabledSet = new Set(selectedLayout.enabledSections ?? ALL_PRINT_SECTIONS);
  const activeCols = selectedLayout.visibleColumns?.length
    ? selectedLayout.visibleColumns
    : moduleMeta.defaultColumns.map((c) => c.key);

  const logoFlexAlign =
    selectedLayout.logoPosition === 'center'
      ? 'flex-col items-center text-center'
      : selectedLayout.logoPosition === 'left'
        ? 'flex-row-reverse items-start justify-between'
        : 'flex-row items-start justify-between';

  return (
    <div className="space-y-5">
      {/* Module Switcher + Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {MODULE_ORDER.map((mod) => (
            <button
              key={mod}
              type="button"
              onClick={() => handleSelectModule(mod)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeModule === mod
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {PRINT_LAYOUT_MODULE_META[mod].label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              exportCustomLayoutsToExcel(allLayouts, settings);
              onNotify?.('فایل اکسل تمام قالب‌ها و لایوت‌های چاپی دانلود شد.', 'success');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>خروجی اکسل قالب‌ها</span>
          </button>
          <button
            type="button"
            onClick={handleCreateNew}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>ایجاد لایوت جدید</span>
          </button>
        </div>
      </div>

      {/* Saved Layouts Strip for Selected Module */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {moduleLayouts.map((l) => {
          const isSelected = l.id === selectedLayout.id;
          const isActiveDefault =
            activeIds[activeModule] === l.id || (!activeIds[activeModule] && l.isDefault);
          return (
            <div
              key={l.id}
              onClick={() => setSelectedId(l.id)}
              className={`cursor-pointer p-3 rounded-xl border transition-all flex items-start justify-between gap-2 ${
                isSelected
                  ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700/20'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <LayoutTemplate className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-teal-700' : 'text-slate-400'}`} />
                  <span className="text-xs font-bold text-slate-900 truncate">{l.name}</span>
                </div>
                <div className="text-[10px] text-slate-500 mt-1 flex items-center gap-2">
                  <span>{l.paperSize.toUpperCase()}</span>
                  <span>·</span>
                  <span>{ACCENT_STYLE_MAP[l.accentColor]?.label}</span>
                  {isActiveDefault && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                      فعال پیش‌فرض
                    </span>
                  )}
                </div>
              </div>
              {!isActiveDefault && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSetActive(l.id);
                  }}
                  title="فعال کردن به عنوان پیش‌فرض"
                  className="p-1 text-slate-400 hover:text-amber-600 rounded"
                >
                  <Star className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Main Editor + Live Preview Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Controls Column */}
        <div className="xl:col-span-6 space-y-4 bg-slate-50/70 border border-slate-200 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">
              ویرایش لایوت: {selectedLayout.name}
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleSetActive(selectedLayout.id)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-100"
              >
                <Check className="w-3 h-3" />
                <span>تنظیم پیش‌فرض</span>
              </button>
              <button
                type="button"
                onClick={handleDuplicate}
                className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-100"
                title="کپی لایوت"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleResetModuleLayout}
                className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-100"
                title="بازنشانی پیش‌فرض"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              {moduleLayouts.length > 1 &&
                (confirmDeleteId === selectedLayout.id ? (
                  <button
                    type="button"
                    onClick={() => handleDelete(selectedLayout.id)}
                    className="px-2 py-1 text-[10px] font-bold bg-rose-600 text-white rounded"
                  >
                    حذف قطعی
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(selectedLayout.id)}
                    className="p-1.5 text-rose-600 bg-white border border-rose-200 rounded hover:bg-rose-50"
                    title="حذف لایوت"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">نام لایوت</label>
              <input
                type="text"
                value={selectedLayout.name}
                onChange={(e) => handlePatch('name', e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">عنوان اصلی سربرگ</label>
              <input
                type="text"
                value={selectedLayout.headerTitle ?? ''}
                onChange={(e) => handlePatch('headerTitle', e.target.value)}
                placeholder={moduleMeta.defaultTitle}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">زیرعنوان / شعار بالای برگه</label>
              <input
                type="text"
                value={selectedLayout.headerSubtitle ?? ''}
                onChange={(e) => handlePatch('headerSubtitle', e.target.value)}
                placeholder="مثال: پخش عمده و خرده"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">اندازه کاغذ</label>
              <select
                value={selectedLayout.paperSize}
                onChange={(e) =>
                  handlePatch('paperSize', e.target.value as CustomPrintLayout['paperSize'])
                }
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              >
                <option value="roll_80mm">رولی ۸ سانتی (حرارتی)</option>
                <option value="a5">A5 (نیم‌برگ)</option>
                <option value="a4">A4 عمودی</option>
                <option value="a4_landscape">A4 افقی</option>
                <option value="custom">ابعاد سفارشی / لیبل</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">اندازه فونت</label>
              <select
                value={selectedLayout.fontScale}
                onChange={(e) =>
                  handlePatch('fontScale', e.target.value as CustomPrintLayout['fontScale'])
                }
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              >
                <option value="sm">فشرده (کوچک)</option>
                <option value="md">استاندارد (متوسط)</option>
                <option value="lg">خوانا (بزرگ)</option>
              </select>
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <label className="block font-semibold text-slate-700">رنگ شاخص قالب</label>
              <div className="flex flex-wrap gap-2">
                {ACCENT_KEYS.map((colorKey) => {
                  const st = ACCENT_STYLE_MAP[colorKey];
                  const active = selectedLayout.accentColor === colorKey;
                  return (
                    <button
                      key={colorKey}
                      type="button"
                      onClick={() => handlePatch('accentColor', colorKey)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                        active ? 'border-slate-900 bg-white ring-1 ring-slate-900/20' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <span className={`w-3 h-3 rounded-full ${st.swatch}`} />
                      <span>{st.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Logo placement controls */}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">محل قرارگیری لوگو</label>
              <select
                value={selectedLayout.logoPosition}
                onChange={(e) =>
                  handlePatch('logoPosition', e.target.value as CustomPrintLayout['logoPosition'])
                }
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              >
                <option value="right">سمت راست</option>
                <option value="center">وسط سربرگ</option>
                <option value="left">سمت چپ</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">اندازه لوگو در چاپ</label>
              <select
                value={selectedLayout.logoSize}
                onChange={(e) =>
                  handlePatch('logoSize', e.target.value as CustomPrintLayout['logoSize'])
                }
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              >
                <option value="sm">کوچک</option>
                <option value="md">متوسط</option>
                <option value="lg">بزرگ</option>
              </select>
            </div>

            {/* Signature Labels */}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">عنوان امضای راست</label>
              <input
                type="text"
                value={selectedLayout.signatureRightLabel ?? ''}
                onChange={(e) => handlePatch('signatureRightLabel', e.target.value)}
                placeholder="مهر و امضاء فروشنده"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">عنوان امضای چپ</label>
              <input
                type="text"
                value={selectedLayout.signatureLeftLabel ?? ''}
                onChange={(e) => handlePatch('signatureLeftLabel', e.target.value)}
                placeholder="امضاء خریدار / تحویل‌گیرنده"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">متن پاورقی (انتهای برگه و اکسل)</label>
              <textarea
                rows={2}
                value={selectedLayout.footerText ?? ''}
                onChange={(e) => handlePatch('footerText', e.target.value)}
                placeholder="مثال: اجناس فروخته‌شده با ارائه فاکتور تا ۴۸ ساعت قابل تعویض است."
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Display Toggles */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-xs">
            {(
              [
                ['showLogo', 'نمایش لوگو'],
                ['showStoreAddress', 'نشانی فروشگاه'],
                ['showStorePhone', 'تلفن تماس'],
                ['showTaxInfo', 'کد اقتصادی / ملی'],
                ['showDateTime', 'تاریخ و ساعت'],
                ['showSignatures', 'مهر و امضاها'],
                ['showBorders', 'کادر جدول'],
                ['stripedRows', 'ردیف راه‌راه'],
                ['compactPadding', 'حاشیه فشرده'],
              ] as [keyof CustomPrintLayout, string][]
            ).map(([k, lbl]) => (
              <label key={k} className="inline-flex items-center gap-2 p-2 bg-white border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(selectedLayout[k])}
                  onChange={(e) => handlePatch(k, e.target.checked as never)}
                  className="w-3.5 h-3.5 accent-teal-700"
                />
                <span className="truncate font-medium text-slate-700">{lbl}</span>
              </label>
            ))}
          </div>

          {/* Column Visibility (Print & Excel) */}
          <div className="space-y-2 pt-2 border-t border-slate-200">
            <div className="text-xs font-bold text-slate-800">
              ستون‌های نمایشی در چاپ و خروجی اکسل
            </div>
            <div className="flex flex-wrap gap-1.5">
              {moduleMeta.defaultColumns.map((col) => {
                const checked = activeCols.includes(col.key);
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() => toggleColumn(col.key)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                      checked
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {col.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Reorderable Document Sections */}
          <div className="space-y-2 pt-2 border-t border-slate-200">
            <div className="text-xs font-bold text-slate-800">
              ترتیب و فعال‌سازی بخش‌های چاپی (لایوت دلخواه)
            </div>
            <div className="space-y-1.5">
              {orderedSections.map((secId, idx) => {
                const enabled = enabledSet.has(secId);
                return (
                  <div
                    key={secId}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                      enabled ? 'bg-white border-slate-200' : 'bg-slate-100/80 border-slate-200 opacity-65'
                    }`}
                  >
                    <label className="flex items-center gap-2 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => toggleSection(secId)}
                        className="w-3.5 h-3.5 accent-teal-700"
                      />
                      <span className="font-medium text-slate-800 truncate">
                        {PRINT_SECTION_META[secId]}
                      </span>
                    </label>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveSection(secId, -1)}
                        className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-25"
                        title="بالا"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedSections.length - 1}
                        onClick={() => moveSection(secId, 1)}
                        className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-25"
                        title="پایین"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Live WYSIWYG Preview Column */}
        <div className="xl:col-span-6 space-y-2.5 xl:sticky xl:top-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">پیش‌نمایش زنده لایوت</span>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded-md hover:bg-slate-50 no-print"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>چاپ آزمایشی</span>
            </button>
          </div>

          <div
            className={`bg-white border-2 rounded-xl shadow-sm text-slate-900 space-y-3 ${accent.border} ${
              selectedLayout.compactPadding ? 'p-3' : 'p-5'
            } ${
              selectedLayout.fontScale === 'sm'
                ? 'text-[11px]'
                : selectedLayout.fontScale === 'lg'
                  ? 'text-sm'
                  : 'text-xs'
            }`}
          >
            {orderedSections.map((secId) => {
              if (!enabledSet.has(secId)) return null;

              if (secId === 'logo_header') {
                return (
                  <div
                    key={secId}
                    className={`flex gap-3 pb-3 border-b ${accent.border} ${logoFlexAlign}`}
                  >
                    {selectedLayout.showLogo && settings.storeLogoUrl && (
                      <img
                        src={settings.storeLogoUrl}
                        alt="لوگوی فروشگاه"
                        className={`${getLogoSizeClass(selectedLayout.logoSize)} object-contain shrink-0`}
                      />
                    )}
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-base font-extrabold text-slate-900">
                        {settings.storeName}
                      </div>
                      <div className={`font-bold ${accent.text}`}>
                        {selectedLayout.headerTitle || moduleMeta.defaultTitle}
                      </div>
                      {selectedLayout.headerSubtitle && (
                        <div className="text-[11px] text-slate-500">
                          {selectedLayout.headerSubtitle}
                        </div>
                      )}
                      {selectedLayout.showStoreAddress && settings.storeAddress && (
                        <div className="text-[10px] text-slate-500">{settings.storeAddress}</div>
                      )}
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        {selectedLayout.showStorePhone && settings.storePhone
                          ? `تلفن: ${settings.storePhone}`
                          : ''}
                        {selectedLayout.showTaxInfo && settings.economicCode
                          ? ` · کد اقتصادی: ${settings.economicCode}`
                          : ''}
                      </div>
                    </div>
                  </div>
                );
              }

              if (secId === 'document_meta') {
                return (
                  <div
                    key={secId}
                    className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg ${accent.bgSoft} text-[11px] tabular-nums`}
                  >
                    <span>
                      شماره سند نمونه: <strong>۱۴۰۵-۰۱۰۱</strong>
                    </span>
                    {selectedLayout.showDateTime && (
                      <span>
                        تاریخ: <strong>{formatJalaliDate(todayISODate())}</strong> · ساعت:{' '}
                        <strong dir="ltr">{formatTimeFa(new Date(), true)}</strong>
                      </span>
                    )}
                  </div>
                );
              }

              if (secId === 'party_info') {
                return (
                  <div key={secId} className="p-2.5 rounded-lg border border-slate-200 text-[11px] flex justify-between">
                    <span>
                      طرف‌حساب: <strong>شرکت نمونه / مشتری گرامی</strong>
                    </span>
                    <span className="tabular-nums text-slate-500">تلفن: ۰۹۱۲۱۲۳۴۵۶۷</span>
                  </div>
                );
              }

              if (secId === 'items_table') {
                const cols = moduleMeta.defaultColumns.filter((c) => activeCols.includes(c.key));
                return (
                  <div key={secId} className="overflow-x-auto">
                    <table
                      className={`w-full text-right text-[11px] ${
                        selectedLayout.showBorders ? 'border border-slate-300' : ''
                      }`}
                    >
                      <thead>
                        <tr className={accent.headerBg}>
                          {cols.map((c) => (
                            <th key={c.key} className="py-1.5 px-2 whitespace-nowrap">
                              {c.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {[1, 2].map((rowNo) => (
                          <tr
                            key={rowNo}
                            className={`${
                              selectedLayout.stripedRows && rowNo % 2 === 0 ? 'bg-slate-50' : 'bg-white'
                            } ${selectedLayout.showBorders ? 'border-t border-slate-200' : ''}`}
                          >
                            {cols.map((c) => (
                              <td key={c.key} className="py-1.5 px-2 tabular-nums">
                                {c.key === 'index'
                                  ? toPersianDigits(rowNo)
                                  : c.label}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }

              if (secId === 'totals_summary') {
                return (
                  <div key={secId} className="flex justify-end">
                    <div className="w-56 p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1 text-[11px] tabular-nums">
                      <div className="flex justify-between">
                        <span>جمع کل:</span>
                        <strong>۱,۲۵۰,۰۰۰ تومان</strong>
                      </div>
                      <div className={`flex justify-between font-extrabold ${accent.text}`}>
                        <span>قابل پرداخت:</span>
                        <span>۱,۲۵۰,۰۰۰ تومان</span>
                      </div>
                    </div>
                  </div>
                );
              }

              if (secId === 'settlement_info') {
                return (
                  <div key={secId} className="text-[11px] text-slate-600 flex justify-between px-1">
                    <span>وضعیت تسویه: تسویه شده</span>
                    <span>روش پرداخت: کارت‌خوان (پوز)</span>
                  </div>
                );
              }

              if (secId === 'notes') {
                return (
                  <div key={secId} className="text-[10px] text-slate-500 border-t border-dashed border-slate-200 pt-2">
                    توضیحات نمونه سند در این بخش نمایش داده می‌شود.
                  </div>
                );
              }

              if (secId === 'share_link') {
                return (
                  <div
                    key={secId}
                    dir="ltr"
                    className="text-[9px] font-mono text-slate-400 border border-dashed border-slate-200 rounded px-2 py-1 text-center"
                  >
                    https://example.com/invoice/sample-link
                  </div>
                );
              }

              if (secId === 'signatures' && selectedLayout.showSignatures) {
                return (
                  <div
                    key={secId}
                    className="flex items-center justify-between gap-4 pt-6 border-t border-slate-200 text-[10px] font-semibold text-slate-600"
                  >
                    <span>{selectedLayout.signatureRightLabel || 'مهر و امضاء فروشنده'}</span>
                    {selectedLayout.signatureCenterLabel && (
                      <span>{selectedLayout.signatureCenterLabel}</span>
                    )}
                    <span>{selectedLayout.signatureLeftLabel || 'امضاء خریدار / تحویل‌گیرنده'}</span>
                  </div>
                );
              }

              if (secId === 'footer' && selectedLayout.footerText) {
                return (
                  <div key={secId} className="text-center text-[10px] text-slate-500 pt-1">
                    {selectedLayout.footerText}
                  </div>
                );
              }

              return null;
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
