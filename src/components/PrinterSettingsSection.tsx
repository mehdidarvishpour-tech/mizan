import React, { useMemo, useState } from 'react';
import {
  ChefHat,
  Coffee,
  Copy,
  Edit3,
  Network,
  Plus,
  Printer,
  Receipt,
  Store,
  Trash2,
  Usb,
  Bluetooth,
  Monitor,
  Check,
  X,
} from 'lucide-react';
import type {
  PrintConnectionType,
  PrinterDevice,
  PrinterPaperSize,
  PrinterRoutingSettings,
  PrintStationRole,
  StationPrinterAssignment,
} from '../types/store';
import { toPersianDigits, formatJalaliDate, todayISODate } from '../utils/format';
import {
  CONNECTION_TYPE_META,
  dispatchPrintJob,
  formatPrinterEndpoint,
  PRINT_STATION_META,
  PRINT_STATION_ORDER,
  PRINTER_PAPER_META,
} from '../utils/printers';
import { Modal } from './Modal';

interface PrinterSettingsSectionProps {
  value: PrinterRoutingSettings;
  onChange: (next: PrinterRoutingSettings) => void;
  availableCategories: string[];
  storeName: string;
  notify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

const STATION_ICONS: Record<PrintStationRole, React.FC<{ className?: string }>> = {
  cashier: Store,
  counter: Receipt,
  kitchen: ChefHat,
  cafe: Coffee,
};

const CONNECTION_ICONS: Record<PrintConnectionType, React.FC<{ className?: string }>> = {
  network_lan: Network,
  usb: Usb,
  bluetooth: Bluetooth,
  browser: Monitor,
};

interface PrinterFormState {
  id?: string;
  name: string;
  connectionType: PrintConnectionType;
  ipAddress: string;
  port: string;
  paperSize: PrinterPaperSize;
  copies: string;
  isActive: boolean;
  bridgeUrl: string;
  notes: string;
}

const EMPTY_FORM: PrinterFormState = {
  name: '',
  connectionType: 'network_lan',
  ipAddress: '192.168.1.',
  port: '9100',
  paperSize: 'roll_80mm',
  copies: '1',
  isActive: true,
  bridgeUrl: '',
  notes: '',
};

export const PrinterSettingsSection: React.FC<PrinterSettingsSectionProps> = ({
  value,
  onChange,
  availableCategories,
  storeName,
  notify,
}) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<PrinterFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [customCategoryDraft, setCustomCategoryDraft] = useState<Record<string, string>>({});
  const [testPrinter, setTestPrinter] = useState<PrinterDevice | null>(null);

  const allCategories = useMemo(() => {
    const set = new Set<string>(availableCategories.filter(Boolean));
    for (const a of value.assignments) {
      for (const c of a.categories ?? []) {
        if (c.trim()) set.add(c.trim());
      }
    }
    return Array.from(set);
  }, [availableCategories, value.assignments]);

  const activePrinters = value.printers.filter((p) => p.isActive);

  const updateAssignment = (
    station: PrintStationRole,
    patch: Partial<StationPrinterAssignment>
  ) => {
    onChange({
      ...value,
      assignments: value.assignments.map((a) =>
        a.station === station ? { ...a, ...patch } : a
      ),
    });
  };

  const toggleStationCategory = (station: PrintStationRole, category: string) => {
    const curr = value.assignments.find((a) => a.station === station);
    if (!curr) return;
    const list = curr.categories ?? [];
    const exists = list.includes(category);
    updateAssignment(station, {
      categories: exists ? list.filter((c) => c !== category) : [...list, category],
    });
  };

  const handleAddCustomCategory = (station: PrintStationRole) => {
    const raw = (customCategoryDraft[station] ?? '').trim();
    if (!raw) return;
    const curr = value.assignments.find((a) => a.station === station);
    if (!curr) return;
    const list = curr.categories ?? [];
    if (!list.includes(raw)) {
      updateAssignment(station, { categories: [...list, raw] });
    }
    setCustomCategoryDraft((prev) => ({ ...prev, [station]: '' }));
  };

  const openAddPrinter = () => {
    setForm({ ...EMPTY_FORM });
    setFormError('');
    setEditorOpen(true);
  };

  const openEditPrinter = (printer: PrinterDevice) => {
    setForm({
      id: printer.id,
      name: printer.name,
      connectionType: printer.connectionType,
      ipAddress: printer.ipAddress ?? '',
      port: String(printer.port ?? 9100),
      paperSize: printer.paperSize,
      copies: String(printer.copies ?? 1),
      isActive: printer.isActive,
      bridgeUrl: printer.bridgeUrl ?? '',
      notes: printer.notes ?? '',
    });
    setFormError('');
    setEditorOpen(true);
  };

  const handleDuplicatePrinter = (printer: PrinterDevice) => {
    const copy: PrinterDevice = {
      ...printer,
      id: `prt-${Date.now()}`,
      name: `${printer.name} (کپی)`,
    };
    onChange({
      ...value,
      printers: [...value.printers, copy],
    });
    notify(`چاپگر «${copy.name}» اضافه شد. برای ثبت نهایی، تنظیمات را ذخیره کنید.`, 'info');
  };

  const handleSavePrinter = () => {
    const cleanName = form.name.trim();
    if (!cleanName) {
      setFormError('نام چاپگر را وارد کنید.');
      return;
    }
    if (form.connectionType === 'network_lan' && !form.ipAddress.trim()) {
      setFormError('برای چاپگر شبکه، آدرس IP الزامی است.');
      return;
    }

    const record: PrinterDevice = {
      id: form.id ?? `prt-${Date.now()}`,
      name: cleanName,
      connectionType: form.connectionType,
      ipAddress: form.connectionType === 'network_lan' ? form.ipAddress.trim() : undefined,
      port:
        form.connectionType === 'network_lan'
          ? Math.max(1, Math.min(65535, Number(form.port) || 9100))
          : undefined,
      paperSize: form.paperSize,
      copies: Math.max(1, Math.min(5, Number(form.copies) || 1)),
      isActive: form.isActive,
      bridgeUrl: form.bridgeUrl.trim() || undefined,
      notes: form.notes.trim() || undefined,
    };

    const nextPrinters = form.id
      ? value.printers.map((p) => (p.id === form.id ? record : p))
      : [...value.printers, record];

    onChange({
      ...value,
      printers: nextPrinters,
    });
    setEditorOpen(false);
    notify(
      form.id
        ? `مشخصات چاپگر «${record.name}» بروزرسانی شد.`
        : `چاپگر «${record.name}» به لیست اضافه شد. فراموش نکنید دکمه «ذخیره تنظیمات» را بزنید.`,
      'success'
    );
  };

  const handleDeletePrinter = (id: string) => {
    const target = value.printers.find((p) => p.id === id);
    onChange({
      printers: value.printers.filter((p) => p.id !== id),
      assignments: value.assignments.map((a) =>
        a.printerId === id ? { ...a, printerId: null } : a
      ),
    });
    setConfirmDeleteId(null);
    if (target) {
      notify(`چاپگر «${target.name}» حذف شد.`, 'info');
    }
  };

  const handleToggleActive = (id: string) => {
    onChange({
      ...value,
      printers: value.printers.map((p) => (p.id === id ? { ...p, isActive: !p.isActive } : p)),
    });
  };

  const handleRunTestPrint = async (printer: PrinterDevice) => {
    const res = await dispatchPrintJob({
      elementId: 'printable-test-slip',
      printer,
      station: 'cashier',
      copies: 1,
      title: `چاپ آزمایشی — ${printer.name}`,
      payload: { test: true, storeName },
    });
    notify(
      res.message,
      res.status === 'bridge_sent'
        ? 'success'
        : res.status === 'bridge_failed_fallback'
          ? 'error'
          : 'info'
    );
  };

  const assignedStationsForPrinter = (printerId: string): PrintStationRole[] =>
    value.assignments.filter((a) => a.printerId === printerId).map((a) => a.station);

  return (
    <div className="space-y-6">
      {/* Header notice */}
      <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
            <Printer className="w-4 h-4 text-teal-700" />
            <span>مدیریت چاپگرها و تخصیص ایستگاه‌های چاپ</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-5">
            چاپگرهای مختلف (شبکه LAN، USB، بلوتوث یا سیستم) را تعریف کنید و مشخص کنید فاکتور و فیش هر بخش (صندوق، کانتر، آشپزخانه، کافه) روی کدام پرینتر چاپ شود.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddPrinter}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>افزودن چاپگر جدید</span>
        </button>
      </div>

      {/* 1. Station Assignments Grid */}
      <div className="space-y-3">
        <div>
          <h3 className="text-xs font-bold text-slate-900">
            تعیین پرینتر برای بخش‌های مختلف (صندوق، کانتر، آشپزخانه، کافه)
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            برای آشپزخانه و کافه می‌توانید دسته‌بندی کالاها را نیز انتخاب کنید تا هر آیتم فقط روی فیش بخش مربوط به خودش چاپ شود.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {PRINT_STATION_ORDER.map((station) => {
            const meta = PRINT_STATION_META[station];
            const Icon = STATION_ICONS[station];
            const assignment = value.assignments.find((a) => a.station === station);
            const selectedPrinter = value.printers.find((p) => p.id === assignment?.printerId);
            const supportsCategories = station === 'kitchen' || station === 'cafe';

            return (
              <div
                key={station}
                className="p-4 bg-white border border-slate-200 rounded-xl space-y-3.5"
              >
                <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`p-2 rounded-lg border shrink-0 ${meta.badgeCls}`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900">{meta.label}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 leading-4">
                        {meta.description}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Printer Select + Copies */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-9">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      پرینتر اختصاصی این بخش
                    </label>
                    <select
                      value={assignment?.printerId ?? ''}
                      onChange={(e) =>
                        updateAssignment(station, {
                          printerId: e.target.value || null,
                        })
                      }
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                    >
                      <option value="">— تعیین نشده (انتخاب دستی هنگام چاپ) —</option>
                      {value.printers.map((printer) => (
                        <option key={printer.id} value={printer.id}>
                          {printer.name} ({PRINTER_PAPER_META[printer.paperSize].shortLabel} ·{' '}
                          {formatPrinterEndpoint(printer)})
                          {!printer.isActive ? ' [غیرفعال]' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      تعداد نسخه
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={assignment?.copies ?? 1}
                      onChange={(e) =>
                        updateAssignment(station, {
                          copies: Math.max(1, Math.min(5, Number(e.target.value) || 1)),
                        })
                      }
                      className="w-full px-2.5 py-2 text-xs text-center bg-white border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>

                {/* Active printer quick info */}
                {selectedPrinter && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600">
                    <span className="font-medium text-slate-800">
                      {CONNECTION_TYPE_META[selectedPrinter.connectionType].label}
                      {selectedPrinter.connectionType === 'network_lan' &&
                      selectedPrinter.ipAddress ? (
                        <span className="mr-1.5 font-mono text-slate-500" dir="ltr">
                          {selectedPrinter.ipAddress}:{selectedPrinter.port ?? 9100}
                        </span>
                      ) : null}
                    </span>
                    <span className="tabular-nums">
                      کاغذ: {PRINTER_PAPER_META[selectedPrinter.paperSize].shortLabel}
                    </span>
                  </div>
                )}

                {/* Auto-print & Prices toggles */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(assignment?.autoPrint)}
                      onChange={(e) =>
                        updateAssignment(station, { autoPrint: e.target.checked })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-teal-700"
                    />
                    <span>چاپ خودکار هنگام ثبت / ارسال</span>
                  </label>

                  {station !== 'cashier' && (
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={assignment?.showPrices !== false && (station === 'counter' || Boolean(assignment?.showPrices))}
                        onChange={(e) =>
                          updateAssignment(station, { showPrices: e.target.checked })
                        }
                        className="w-4 h-4 rounded border-slate-300 text-teal-700"
                      />
                      <span>نمایش قیمت روی فیش</span>
                    </label>
                  )}
                </div>

                {/* Category Routing for Kitchen / Cafe */}
                {supportsCategories && (
                  <div className="pt-2.5 border-t border-slate-100 space-y-2">
                    <div className="text-[11px] font-semibold text-slate-700">
                      دسته‌بندی‌های مرتبط با {meta.shortLabel} (اختیاری):
                    </div>
                    {allCategories.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {allCategories.map((cat) => {
                          const picked = (assignment?.categories ?? []).includes(cat);
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => toggleStationCategory(station, cat)}
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                                picked
                                  ? 'bg-teal-700 text-white border-teal-700'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {picked && <Check className="w-3 h-3" />}
                              <span>{cat}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={customCategoryDraft[station] ?? ''}
                        onChange={(e) =>
                          setCustomCategoryDraft((prev) => ({
                            ...prev,
                            [station]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomCategory(station);
                          }
                        }}
                        placeholder={
                          station === 'cafe'
                            ? 'مثلاً: نوشیدنی گرم، کافه...'
                            : 'مثلاً: غذای اصلی، فست‌فود...'
                        }
                        className="flex-1 px-2.5 py-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddCustomCategory(station)}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg shrink-0"
                      >
                        افزودن
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Defined Printers List */}
      <div className="space-y-3 pt-4 border-t border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-900">
              لیست چاپگرهای تعریف‌شده ({toPersianDigits(value.printers.length)} دستگاه ·{' '}
              {toPersianDigits(activePrinters.length)} فعال)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              امکان افزودن تعداد نامحدود چاپگر، تعریف IP و پورت شبکه، تعیین عرض کاغذ و گرفتن چاپ آزمایشی.
            </p>
          </div>
          <button
            type="button"
            onClick={openAddPrinter}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>چاپگر جدید</span>
          </button>
        </div>

        {value.printers.length === 0 ? (
          <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-300 rounded-xl text-xs text-slate-500 space-y-3">
            <div>هنوز چاپگری تعریف نشده است.</div>
            <button
              type="button"
              onClick={openAddPrinter}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>افزودن اولین چاپگر</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {value.printers.map((printer) => {
              const ConnIcon = CONNECTION_ICONS[printer.connectionType];
              const usedBy = assignedStationsForPrinter(printer.id);

              return (
                <div
                  key={printer.id}
                  className={`p-4 rounded-xl border transition-colors space-y-3 ${
                    printer.isActive
                      ? 'bg-white border-slate-200'
                      : 'bg-slate-50 border-slate-200 opacity-70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="p-2 bg-slate-100 border border-slate-200 rounded-lg text-slate-700 shrink-0">
                        <ConnIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 truncate">
                          {printer.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                          <span>{CONNECTION_TYPE_META[printer.connectionType].label}</span>
                          {printer.connectionType === 'network_lan' && printer.ipAddress && (
                            <span
                              dir="ltr"
                              className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono text-[10px] text-slate-700"
                            >
                              {printer.ipAddress}:{printer.port ?? 9100}
                            </span>
                          )}
                          <span className="tabular-nums">
                            {PRINTER_PAPER_META[printer.paperSize].shortLabel}
                          </span>
                          <span className="tabular-nums">
                            {toPersianDigits(printer.copies)} نسخه
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={printer.isActive}
                      onClick={() => handleToggleActive(printer.id)}
                      className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                        printer.isActive ? 'bg-teal-700' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
                          printer.isActive ? '-translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Assigned Stations Badges */}
                  <div className="flex flex-wrap items-center gap-1.5 min-h-[22px]">
                    <span className="text-[10px] text-slate-400">تخصیص‌یافته به:</span>
                    {usedBy.length === 0 ? (
                      <span className="text-[10px] text-slate-400">هیچ بخشی</span>
                    ) : (
                      usedBy.map((st) => (
                        <span
                          key={st}
                          className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${PRINT_STATION_META[st].badgeCls}`}
                        >
                          {PRINT_STATION_META[st].shortLabel}
                        </span>
                      ))
                    )}
                    {printer.bridgeUrl && (
                      <span className="px-2 py-0.5 text-[10px] font-semibold rounded border bg-emerald-50 text-emerald-800 border-emerald-200">
                        پل چاپ شبکه متصل
                      </span>
                    )}
                  </div>

                  {printer.notes && (
                    <div className="text-[11px] text-slate-500 truncate">{printer.notes}</div>
                  )}

                  {/* Card Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setTestPrinter(printer)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>چاپ آزمایشی</span>
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditPrinter(printer)}
                        title="ویرایش چاپگر"
                        className="p-1.5 text-slate-600 hover:text-teal-800 hover:bg-teal-50 rounded-lg transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicatePrinter(printer)}
                        title="تکثیر چاپگر"
                        className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {confirmDeleteId === printer.id ? (
                        <div className="inline-flex items-center gap-1 mr-1">
                          <button
                            type="button"
                            onClick={() => handleDeletePrinter(printer.id)}
                            className="px-2 py-1 text-[10px] font-bold text-white bg-red-600 hover:bg-red-700 rounded"
                          >
                            حذف شود
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="p-1 text-slate-400 hover:text-slate-700"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(printer.id)}
                          title="حذف چاپگر"
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Browser Printing Note */}
      <div className="p-3.5 bg-sky-50/70 border border-sky-200 rounded-xl text-[11px] text-sky-900 leading-5">
        <strong>نکته فنی درباره چاپ مستقیم:</strong> در نسخه تحت وب، مرورگر به‌طور خودکار عرض صفحه (۵۸mm، ۸۰mm، A5 یا A4) را بر اساس پرینتر انتخاب‌شده تنظیم کرده و پنجره چاپ سیستم را باز می‌کند. در صورتی که از یک سرویس محلی چاپ شبکه (Print Bridge) روی کامپیوتر صندوق استفاده می‌کنید، آدرس آن را در فرم چاپگر وارد کنید تا فیش‌ها مستقیماً و بدون باز شدن پنجره چاپ به IP پرینتر ارسال شوند.
      </div>

      {/* Add / Edit Printer Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={form.id ? 'ویرایش مشخصات چاپگر' : 'افزودن چاپگر جدید'}
        subtitle="مشخصات اتصال، اندازه کاغذ و تعداد نسخه‌های پیش‌فرض چاپگر را وارد کنید."
        size="md"
      >
        <div className="space-y-4">
          {formError && (
            <div className="p-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              نام چاپگر *
            </label>
            <input
              type="text"
              autoFocus
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="مثلاً: پرینتر آشپزخانه طبقه دوم / اپسون حرارتی"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نوع اتصال
              </label>
              <select
                value={form.connectionType}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    connectionType: e.target.value as PrintConnectionType,
                  }))
                }
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                {(Object.keys(CONNECTION_TYPE_META) as PrintConnectionType[]).map((key) => (
                  <option key={key} value={key}>
                    {CONNECTION_TYPE_META[key].label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                اندازه کاغذ چاپگر
              </label>
              <select
                value={form.paperSize}
                onChange={(e) =>
                  setForm((f) => ({ ...f, paperSize: e.target.value as PrinterPaperSize }))
                }
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                {(Object.keys(PRINTER_PAPER_META) as PrinterPaperSize[]).map((key) => (
                  <option key={key} value={key}>
                    {PRINTER_PAPER_META[key].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {form.connectionType === 'network_lan' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  آدرس IP چاپگر در شبکه *
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.ipAddress}
                  onChange={(e) => setForm((f) => ({ ...f, ipAddress: e.target.value }))}
                  placeholder="192.168.1.102"
                  className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  پورت
                </label>
                <input
                  type="number"
                  dir="ltr"
                  min={1}
                  max={65535}
                  value={form.port}
                  onChange={(e) => setForm((f) => ({ ...f, port: e.target.value }))}
                  placeholder="9100"
                  className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تعداد نسخه پیش‌فرض
              </label>
              <input
                type="number"
                min={1}
                max={5}
                value={form.copies}
                onChange={(e) => setForm((f) => ({ ...f, copies: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                آدرس سرور چاپ محلی / Print Bridge (اختیاری)
              </label>
              <input
                type="text"
                dir="ltr"
                value={form.bridgeUrl}
                onChange={(e) => setForm((f) => ({ ...f, bridgeUrl: e.target.value }))}
                placeholder="http://127.0.0.1:8787/print"
                className="w-full px-3 py-2 text-xs font-mono text-left border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              توضیحات / محل نصب (اختیاری)
            </label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="مثلاً: نصب‌شده کنار اجاق سرد"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
              className="w-4 h-4 rounded border-slate-300 text-teal-700"
            />
            <span>چاپگر فعال و آماده استفاده باشد</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleSavePrinter}
              className="px-5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              {form.id ? 'ذخیره تغییرات چاپگر' : 'افزودن چاپگر'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Test Print Modal */}
      <Modal
        open={Boolean(testPrinter)}
        onClose={() => setTestPrinter(null)}
        title={testPrinter ? `چاپ آزمایشی — ${testPrinter.name}` : 'چاپ آزمایشی'}
        size="md"
      >
        {testPrinter && (
          <div className="space-y-4">
            <div className="bg-slate-100 border border-slate-200 rounded-xl p-4 overflow-x-auto">
              <div
                id="printable-test-slip"
                className={`mx-auto bg-white border border-slate-300 rounded-md p-4 text-slate-900 space-y-2.5 text-center ${
                  testPrinter.paperSize === 'roll_58mm'
                    ? 'max-w-[230px]'
                    : testPrinter.paperSize === 'roll_80mm'
                      ? 'max-w-[320px]'
                      : 'max-w-[440px]'
                }`}
              >
                <div className="text-xs font-bold text-slate-600">{storeName}</div>
                <div className="text-base font-extrabold border-y-2 border-dashed border-slate-400 py-2">
                  برگه چاپ آزمایشی
                </div>
                <div className="text-xs space-y-1 text-right tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-500">نام چاپگر:</span>
                    <span className="font-bold">{testPrinter.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">نوع اتصال:</span>
                    <span className="font-semibold">
                      {CONNECTION_TYPE_META[testPrinter.connectionType].label}
                    </span>
                  </div>
                  {testPrinter.connectionType === 'network_lan' && testPrinter.ipAddress && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">نشانی شبکه:</span>
                      <span className="font-mono font-semibold" dir="ltr">
                        {testPrinter.ipAddress}:{testPrinter.port ?? 9100}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">اندازه کاغذ:</span>
                    <span className="font-semibold">
                      {PRINTER_PAPER_META[testPrinter.paperSize].label}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">تاریخ تست:</span>
                    <span>{formatJalaliDate(todayISODate())}</span>
                  </div>
                </div>
                <div className="pt-2 border-t border-dashed border-slate-400 text-[11px] text-slate-500">
                  در صورت خوانا بودن متن و اعداد فارسی، تنظیمات کاغذ صحیح است.
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => setTestPrinter(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                بستن
              </button>
              <button
                type="button"
                onClick={() => void handleRunTestPrint(testPrinter)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Printer className="w-4 h-4" />
                <span>اجرای چاپ آزمایشی</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
