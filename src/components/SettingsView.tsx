import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  RotateCcw,
  Save,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  CloudBackupSettings,
  InventoryValuationMethod,
  InvoiceActionMode,
  InvoicePrintSettings,
  InvoicePrintTemplate,
  InvoiceSharingSettings,
  MessengerChannelConfig,
  MessengerChannelId,
  PaymentMethod,
  PrinterRoutingSettings,
  StoreSettings,
} from '../types/store';
import { VALUATION_METHOD_META } from '../utils/inventoryValuation';
import { toPersianDigits } from '../utils/format';
import {
  ACTION_MODE_META,
  buildInvoiceShareMessage,
  PRINT_TEMPLATE_META,
  resolvePrintSettings,
  resolveSharingSettings,
} from '../utils/printAndShare';
import { PrintableInvoiceSheet } from './PrintableInvoiceSheet';
import { PrinterSettingsSection } from './PrinterSettingsSection';
import { resolvePrinterSettings } from '../utils/printers';
import { DEFAULT_KITCHEN_NOTE_PRESETS } from '../utils/restaurant';
import {
  resolveBackupSettings,
  sanitizeBackupPrefix,
  sanitizeDriveFolderName,
  sanitizeDropboxFolderPath,
} from '../utils/backupDestinations';
import { SqlSetupPanel } from './SqlSetupPanel';
import { DataResetAndVerifyPanel } from './DataResetAndVerifyPanel';
import { GithubUpdateSettingsPanel } from './AppUpdateManager';
import { StoreLogoControl } from './StoreLogoControl';
import { PrintLayoutsStudio } from './PrintLayoutsStudio';
import { SystemQaBotPanel } from './SystemQaBotPanel';
import { AiServicesGuidePanel } from './AiServicesGuidePanel';

export type SettingsTab =
  | 'sales'
  | 'purchase'
  | 'finance'
  | 'tax'
  | 'pos_scale'
  | 'print_templates'
  | 'printers'
  | 'messengers'
  | 'sms'
  | 'backup'
  | 'data_maintenance'
  | 'ai_services'
  | 'qa_bot'
  | 'sql_database'
  | 'updates'
  | 'general';

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'sales', label: 'تنظیمات فروش' },
  { id: 'purchase', label: 'تنظیمات خرید' },
  { id: 'finance', label: 'تنظیمات مالی' },
  { id: 'tax', label: 'تنظیمات مالیاتی' },
  { id: 'pos_scale', label: 'تنظیمات پوز و ترازو' },
  { id: 'print_templates', label: 'قالب‌های چاپی' },
  { id: 'printers', label: 'پرینترها و ایستگاه‌های چاپ' },
  { id: 'messengers', label: 'ارسال لینک و پیام‌رسان‌ها' },
  { id: 'sms', label: 'تنظیمات پیامک' },
  { id: 'backup', label: 'پشتیبان‌گیری و فضای ابری' },
  { id: 'data_maintenance', label: 'خام کردن و تست دیتابیس' },
  { id: 'ai_services', label: 'هوش مصنوعی و راهنمای API' },
  { id: 'qa_bot', label: 'ربات تست خودکار سیستم' },
  { id: 'sql_database', label: 'دیتابیس SQL (نصب خودکار)' },
  { id: 'updates', label: 'آپدیت از گیت‌هاب' },
  { id: 'general', label: 'تنظیمات کلی' },
];

const MESSAGE_TEMPLATE_TOKENS = [
  { token: '{storeName}', label: 'نام فروشگاه' },
  { token: '{customerName}', label: 'نام مشتری' },
  { token: '{invoiceNumber}', label: 'شماره فاکتور' },
  { token: '{date}', label: 'تاریخ شمسی' },
  { token: '{totalAmount}', label: 'مبلغ کل' },
  { token: '{paidAmount}', label: 'مبلغ پرداختی' },
  { token: '{remaining}', label: 'مانده فاکتور' },
  { token: '{voucherNumber}', label: 'شماره سند' },
  { token: '{link}', label: 'لینک فاکتور' },
  { token: '{items}', label: 'لیست اقلام' },
];

interface ToggleRowProps {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ title, description, checked, onChange }) => (
  <div className="flex items-start justify-between gap-4 py-3.5 border-b border-slate-100 last:border-b-0">
    <div className="min-w-0">
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      <div className="text-xs text-slate-500 mt-0.5">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30 ${
        checked ? 'bg-teal-700' : 'bg-slate-200'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
          checked ? '-translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

interface SettingsViewProps {
  initialTab?: SettingsTab;
  onOpenBackupModal?: () => void;
  onNavigate?: (tab: 'purchases' | 'sales' | 'bot_integration') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  initialTab = 'sales',
  onOpenBackupModal,
  onNavigate,
}) => {
  const { state, updateSettings, exportBackup, importBackup, resetSampleData, notify } = useStore();
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<StoreSettings>(() => ({
    ...state.settings,
    printSettings: resolvePrintSettings(state.settings),
    printerSettings: resolvePrinterSettings(state.settings),
    sharingSettings: resolveSharingSettings(state.settings),
    backupSettings: resolveBackupSettings(state.settings),
  }));
  const [newKitchenPreset, setNewKitchenPreset] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const printDraft = resolvePrintSettings(draft);
  const printerDraft: PrinterRoutingSettings = resolvePrinterSettings(draft);
  const sharingDraft = resolveSharingSettings(draft);
  const backupDraft = resolveBackupSettings(draft);
  const availableCategories = Array.from(
    new Set(state.products.map((p) => p.category?.trim()).filter(Boolean) as string[])
  );

  const setField = <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const setPrintField = <K extends keyof InvoicePrintSettings>(
    key: K,
    value: InvoicePrintSettings[K]
  ) => {
    setDraft((prev) => ({
      ...prev,
      printSettings: {
        ...resolvePrintSettings(prev),
        [key]: value,
      },
    }));
  };

  const setSharingField = <K extends keyof InvoiceSharingSettings>(
    key: K,
    value: InvoiceSharingSettings[K]
  ) => {
    setDraft((prev) => ({
      ...prev,
      sharingSettings: {
        ...resolveSharingSettings(prev),
        [key]: value,
      },
    }));
  };

  const setBackupField = <K extends keyof CloudBackupSettings>(
    key: K,
    value: CloudBackupSettings[K]
  ) => {
    setDraft((prev) => ({
      ...prev,
      backupSettings: {
        ...resolveBackupSettings(prev),
        [key]: value,
      },
    }));
  };

  const updateChannel = (
    channelId: MessengerChannelId,
    patch: Partial<MessengerChannelConfig>
  ) => {
    setDraft((prev) => {
      const current = resolveSharingSettings(prev);
      return {
        ...prev,
        sharingSettings: {
          ...current,
          channels: current.channels.map((ch) =>
            ch.id === channelId ? { ...ch, ...patch } : ch
          ),
        },
      };
    });
  };

  const sampleInvoice = state.invoices.find((inv) => inv.type === 'sale') ?? state.invoices[0] ?? null;
  const sampleContact = sampleInvoice
    ? state.contacts.find((c) => c.id === sampleInvoice.contactId)
    : undefined;
  const sampleVoucher = sampleInvoice
    ? state.journalVouchers.find((v) => v.linkedInvoiceId === sampleInvoice.id) ?? null
    : null;

  const savedSettingsJson = useMemo(() => JSON.stringify(state.settings), [state.settings]);
  const draftSettingsJson = useMemo(() => JSON.stringify(draft), [draft]);

  const { clearSavedDraft: clearSettingsDraft } = useFormCrashDraft<StoreSettings>({
    formId: 'settings_form_draft',
    view: 'settings',
    label: 'تنظیمات نرم‌افزار',
    summary: `تغییرات ذخیره‌نشده (${draft.storeName || 'فروشگاه'})`,
    isDirty: draftSettingsJson !== savedSettingsJson,
    data: draft,
    onRestore: (d) => {
      if (d && typeof d === 'object' && typeof d.storeName === 'string') {
        setDraft(d);
      }
    },
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.storeName.trim()) return;
    const rawBackup = resolveBackupSettings(draft);
    updateSettings({
      ...draft,
      storeName: draft.storeName.trim(),
      storePhone: draft.storePhone.trim(),
      storeAddress: draft.storeAddress.trim(),
      backupSettings: {
        ...rawBackup,
        backupFilePrefix: sanitizeBackupPrefix(rawBackup.backupFilePrefix),
        googleDriveFolderName: sanitizeDriveFolderName(rawBackup.googleDriveFolderName) || 'MizanBackups',
        googleDriveAccountHint: (rawBackup.googleDriveAccountHint ?? '').trim(),
        dropboxFolderPath: sanitizeDropboxFolderPath(rawBackup.dropboxFolderPath),
        dropboxAccountHint: (rawBackup.dropboxAccountHint ?? '').trim(),
      },
    });
    clearSettingsDraft();
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        importBackup(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Horizontal Tab Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-1.5 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max" role="tablist" aria-label="تب‌های تنظیمات نرم‌افزار">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-teal-700 text-white font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Tab Form */}
      <form
        onSubmit={handleSave}
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        {/* 1. تنظیمات فروش */}
        {activeTab === 'sales' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">تنظیمات فروش و مدل صفحه فاکتور</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                مدل صفحه فروش را بر اساس نوع کسب‌وکار (ساده، رستورانی یا هایپرمارکتی) انتخاب و تنظیمات اختصاصی آن را پیکربندی کنید.
              </p>
            </div>
            <div className="p-6 space-y-6">
              {/* 3-Mode Sales Screen Selector */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-700">
                  مدل صفحه فاکتور فروش
                </label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {(
                    [
                      {
                        id: 'simple',
                        title: 'مدل ساده (فروشگاهی)',
                        desc: 'فرم کلاسیک جدولی مناسب عمده‌فروشی، لوازم خانگی و فاکتور رسمی.',
                      },
                      {
                        id: 'restaurant',
                        title: 'مدل رستورانی (کافه و فست‌فود)',
                        desc: 'انتخاب میز، نوع سفارش (سالن / بیرون‌بر / پیک)، حق سرویس و منوی لمسی.',
                      },
                      {
                        id: 'hypermarket',
                        title: 'مدل هایپرمارکتی (صندوق سریع)',
                        desc: 'فوکوس خودکار بارکدخوان، محاسبه مبلغ برگشتی به مشتری و ثبت با F9.',
                      },
                    ] as const
                  ).map((mode) => {
                    const selected = (draft.salesScreenMode ?? 'simple') === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setField('salesScreenMode', mode.id)}
                        className={`p-4 text-right rounded-xl border transition-all ${
                          selected
                            ? 'bg-teal-50/70 border-teal-700 ring-1 ring-teal-700/20'
                            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div
                          className={`text-sm font-bold ${
                            selected ? 'text-teal-900' : 'text-slate-900'
                          }`}
                        >
                          {mode.title}
                        </div>
                        <div className="text-xs text-slate-500 mt-1 leading-5">{mode.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Mode-Specific Settings Panel */}
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                {(draft.salesScreenMode ?? 'simple') === 'simple' && (
                  <>
                    <div className="text-xs font-bold text-slate-900">
                      تنظیمات اختصاصی مدل ساده
                    </div>
                    <div className="divide-y divide-slate-200/80">
                      <ToggleRow
                        title="نمایش کد کالا (SKU) در جدول فاکتور"
                        description="ستون کد کالا در ردیف اقلام فاکتور ساده نمایش داده شود."
                        checked={draft.simpleShowSku !== false}
                        onChange={(v) => setField('simpleShowSku', v)}
                      />
                      <ToggleRow
                        title="فعال‌سازی تخفیف روی هر ردیف کالا"
                        description="امکان ثبت تخفیف مجزا برای تک‌تک اقلام فاکتور فروش."
                        checked={draft.allowLineDiscount !== false}
                        onChange={(v) => setField('allowLineDiscount', v)}
                      />
                      <ToggleRow
                        title="نمایش کادر یادداشت و توضیحات فاکتور"
                        description="درج توضیحات تکمیلی جهت نمایش روی فاکتور چاپی."
                        checked={draft.simpleShowDescription !== false}
                        onChange={(v) => setField('simpleShowDescription', v)}
                      />
                      <div className="pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">
                            رفتار کالای تکراری در فاکتور فروش
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            هنگام افزودن یا اسکن مجدد یک کالا، تعداد در یک ردیف جمع شود یا ردیف جدید ساخته شود.
                          </div>
                        </div>
                        <select
                          value={draft.saleDuplicateItemPolicy ?? 'merge'}
                          onChange={(e) =>
                            setField(
                              'saleDuplicateItemPolicy',
                              e.target.value as 'merge' | 'separate'
                            )
                          }
                          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg shrink-0"
                        >
                          <option value="merge">جمع شدن در یک ردیف</option>
                          <option value="separate">درج هرکدام در یک ردیف مجزا</option>
                        </select>
                      </div>
                    </div>
                  </>
                )}

                {(draft.salesScreenMode ?? 'simple') === 'restaurant' && (
                  <div className="space-y-5">
                    <div className="text-xs font-bold text-slate-900">
                      تنظیمات اختصاصی مدل رستورانی
                    </div>

                    {/* پایه: میزها، نوع سفارش، بسته‌بندی، پیک */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          تعداد میزهای سالن
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={draft.restaurantTableCount ?? 12}
                          onChange={(e) =>
                            setField(
                              'restaurantTableCount',
                              Math.max(1, Math.min(60, Number(e.target.value) || 12))
                            )
                          }
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          نوع سفارش پیش‌فرض
                        </label>
                        <select
                          value={draft.restaurantDefaultOrderType ?? 'dine_in'}
                          onChange={(e) =>
                            setField(
                              'restaurantDefaultOrderType',
                              e.target.value as 'dine_in' | 'takeaway' | 'delivery'
                            )
                          }
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        >
                          <option value="dine_in">سرو در سالن</option>
                          <option value="takeaway">بیرون‌بر</option>
                          <option value="delivery">پیک / دلیوری</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          هزینه بسته‌بندی (تومان)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={draft.restaurantPackagingFee ?? 35000}
                          onChange={(e) =>
                            setField(
                              'restaurantPackagingFee',
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          هزینه پیک پیش‌فرض (تومان)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={draft.restaurantDeliveryFee ?? 60000}
                          onChange={(e) =>
                            setField(
                              'restaurantDeliveryFee',
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                        />
                      </div>
                    </div>

                    {/* ۱. تنظیمات حق سرویس */}
                    <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
                      <ToggleRow
                        title="محاسبه حق سرویس"
                        description="اعمال خودکار حق سرویس به صورت درصدی، مبلغ ثابت یا به ازای هر نفر."
                        checked={draft.restaurantServiceEnabled !== false}
                        onChange={(v) => setField('restaurantServiceEnabled', v)}
                      />
                      {draft.restaurantServiceEnabled !== false && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                              روش محاسبه حق سرویس
                            </label>
                            <select
                              value={draft.restaurantServiceMode ?? 'percent'}
                              onChange={(e) =>
                                setField(
                                  'restaurantServiceMode',
                                  e.target.value as 'percent' | 'fixed' | 'per_guest'
                                )
                              }
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                            >
                              <option value="percent">درصدی از مبلغ سفارش</option>
                              <option value="fixed">مبلغ ثابت روی کل فاکتور</option>
                              <option value="per_guest">مبلغ ثابت به ازای هر نفر</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                              {(draft.restaurantServiceMode ?? 'percent') === 'percent'
                                ? 'درصد حق سرویس (٪)'
                                : (draft.restaurantServiceMode ?? 'percent') === 'per_guest'
                                  ? 'مبلغ به ازای هر نفر (تومان)'
                                  : 'مبلغ ثابت حق سرویس (تومان)'}
                            </label>
                            {(draft.restaurantServiceMode ?? 'percent') === 'percent' ? (
                              <input
                                type="number"
                                min={0}
                                max={50}
                                value={draft.restaurantServicePercent ?? 10}
                                onChange={(e) =>
                                  setField(
                                    'restaurantServicePercent',
                                    Math.max(0, Math.min(50, Number(e.target.value) || 0))
                                  )
                                }
                                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                              />
                            ) : (
                              <input
                                type="number"
                                min={0}
                                value={draft.restaurantServiceFixedAmount ?? 50000}
                                onChange={(e) =>
                                  setField(
                                    'restaurantServiceFixedAmount',
                                    Math.max(0, Number(e.target.value) || 0)
                                  )
                                }
                                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                              />
                            )}
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                              مشمول کدام سفارش‌ها
                            </label>
                            <select
                              value={draft.restaurantServiceApplyTo ?? 'dine_in'}
                              onChange={(e) =>
                                setField(
                                  'restaurantServiceApplyTo',
                                  e.target.value as 'dine_in' | 'all'
                                )
                              }
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                            >
                              <option value="dine_in">فقط سرو در سالن</option>
                              <option value="all">همه سفارش‌ها (سالن، بیرون‌بر و پیک)</option>
                            </select>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* ۲. محاسبه ساعتی بعد از زمان ثابت */}
                    <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
                      <ToggleRow
                        title="محاسبه ساعتی میز پس از زمان ثابت"
                        description="مناسب کافه، اتاق بازی و سالن‌های VIP — پس از پایان زمان پایه، هزینه ساعت اضافه روی فاکتور محاسبه شود."
                        checked={Boolean(draft.restaurantHourlyEnabled)}
                        onChange={(v) => setField('restaurantHourlyEnabled', v)}
                      />
                      {draft.restaurantHourlyEnabled && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                              مدت زمان پایه ثابت (دقیقه)
                            </label>
                            <input
                              type="number"
                              min={15}
                              max={480}
                              value={draft.restaurantBaseMinutes ?? 60}
                              onChange={(e) =>
                                setField(
                                  'restaurantBaseMinutes',
                                  Math.max(15, Math.min(480, Number(e.target.value) || 60))
                                )
                              }
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                              نرخ هر ساعت اضافه (تومان)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={draft.restaurantHourlyRate ?? 120000}
                              onChange={(e) =>
                                setField(
                                  'restaurantHourlyRate',
                                  Math.max(0, Number(e.target.value) || 0)
                                )
                              }
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                              نحوه گرد کردن زمان اضافه
                            </label>
                            <select
                              value={draft.restaurantHourlyRoundMode ?? 'half_hour'}
                              onChange={(e) =>
                                setField(
                                  'restaurantHourlyRoundMode',
                                  e.target.value as 'per_minute' | 'half_hour' | 'full_hour'
                                )
                              }
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                            >
                              <option value="per_minute">دقیقه‌ای (محاسبه دقیق)</option>
                              <option value="half_hour">رند به نیم‌ساعت</option>
                              <option value="full_hour">رند به ساعت کامل</option>
                            </select>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* ۳. توضیحات اضافه غذا برای آشپزخانه */}
                    <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
                      <div className="text-xs font-bold text-slate-900">
                        برچسب‌های آماده توضیحات هر غذا برای آشپزخانه
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(draft.restaurantKitchenNotePresets ?? DEFAULT_KITCHEN_NOTE_PRESETS).map(
                          (preset) => (
                            <span
                              key={preset}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-slate-100 text-slate-800 border border-slate-200 rounded-md"
                            >
                              <span>{preset}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setField(
                                    'restaurantKitchenNotePresets',
                                    (
                                      draft.restaurantKitchenNotePresets ??
                                      DEFAULT_KITCHEN_NOTE_PRESETS
                                    ).filter((p) => p !== preset)
                                  )
                                }
                                className="text-slate-400 hover:text-red-700"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          )
                        )}
                      </div>
                      <div className="flex items-center gap-2 max-w-md">
                        <input
                          type="text"
                          value={newKitchenPreset}
                          onChange={(e) => setNewKitchenPreset(e.target.value)}
                          placeholder="مثلاً: بدون قارچ، کباب آبدار..."
                          className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const val = newKitchenPreset.trim();
                            if (!val) return;
                            const curr =
                              draft.restaurantKitchenNotePresets ?? DEFAULT_KITCHEN_NOTE_PRESETS;
                            if (!curr.includes(val)) {
                              setField('restaurantKitchenNotePresets', [...curr, val]);
                            }
                            setNewKitchenPreset('');
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shrink-0"
                        >
                          افزودن برچسب
                        </button>
                      </div>
                    </div>

                    {/* ۴. سایر امکانات رستوران: فیش آشپزخانه، اصلاحیه، عکس غذا، کالر آی‌دی، اعلام نوبت */}
                    <div className="divide-y divide-slate-200/80 bg-white border border-slate-200 rounded-xl px-4">
                      <ToggleRow
                        title="صدور فیش آشپزخانه همراه با فاکتور"
                        description="درج توضیحات پخت و آماده‌سازی آیتم‌ها جهت ارسال به بخش آماده‌سازی."
                        checked={draft.restaurantPrintKitchenSlip !== false}
                        onChange={(v) => setField('restaurantPrintKitchenSlip', v)}
                      />
                      <ToggleRow
                        title="هشدار و ارسال خودکار فاکتور اصلاحی هنگام تغییر سفارش"
                        description="پس از تغییر سفارش ارسال‌شده (افزودن، حذف، تغییر تعداد یا توضیح)، دکمه صدور فیش اصلاحی با شرح تغییرات برای آشپزخانه و کانتر فعال شود."
                        checked={draft.restaurantAutoRevisionSlip !== false}
                        onChange={(v) => setField('restaurantAutoRevisionSlip', v)}
                      />
                      <ToggleRow
                        title="نمایش باز توضیحات و برچسب‌های آشپزخانه روی هر ردیف"
                        description="تنظیمات و برچسب‌های آماده هر غذا بدون نیاز به کلیک اضافه نمایش داده شوند."
                        checked={Boolean(draft.restaurantAutoExpandKitchenNotes)}
                        onChange={(v) => setField('restaurantAutoExpandKitchenNotes', v)}
                      />
                      <ToggleRow
                        title="نمایش عکس غذا روی کارت‌های منوی رستورانی"
                        description="تصاویر ثبت‌شده برای هر کالا در منوی لمسی سفارش‌گیری نمایش داده شوند."
                        checked={draft.restaurantShowProductImages !== false}
                        onChange={(v) => setField('restaurantShowProductImages', v)}
                      />
                      <ToggleRow
                        title="فعال‌سازی کالر آی‌دی (شناسایی تماس ورودی)"
                        description="نمایش پنل تشخیص شماره تماس، سوابق مشتری و ثبت سریع سفارش پیک یا بیرون‌بر."
                        checked={draft.restaurantCallerIdEnabled !== false}
                        onChange={(v) => setField('restaurantCallerIdEnabled', v)}
                      />
                      <ToggleRow
                        title="فعال‌سازی اعلام شماره سفارش تحویل"
                        description="شماره‌گذاری نوبت تحویل بیرون‌بر و پیک همراه با تابلوی اعلام صوتی و نمایشگر سالن."
                        checked={draft.restaurantPickupCalloutEnabled !== false}
                        onChange={(v) => setField('restaurantPickupCalloutEnabled', v)}
                      />
                    </div>

                    {draft.restaurantPickupCalloutEnabled !== false && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            پیشوند شماره سفارش تحویل (اختیاری)
                          </label>
                          <input
                            type="text"
                            value={draft.restaurantPickupPrefix ?? ''}
                            onChange={(e) => setField('restaurantPickupPrefix', e.target.value)}
                            placeholder="مثلاً: A-"
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            شماره شروع نوبت روزانه تحویل
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={draft.restaurantPickupStartNumber ?? 101}
                            onChange={(e) =>
                              setField(
                                'restaurantPickupStartNumber',
                                Math.max(1, Number(e.target.value) || 101)
                              )
                            }
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {(draft.salesScreenMode ?? 'simple') === 'hypermarket' && (
                  <>
                    <div className="text-xs font-bold text-slate-900">
                      تنظیمات اختصاصی مدل هایپرمارکتی
                    </div>
                    <div className="divide-y divide-slate-200/80">
                      <ToggleRow
                        title="فوکوس خودکار روی کادر بارکدخوان"
                        description="بلافاصله با باز شدن صفحه فروش، نشانگر برای اسکن کالا آماده باشد (کلید میانبر F2)."
                        checked={draft.hyperAutoFocusBarcode !== false}
                        onChange={(v) => setField('hyperAutoFocusBarcode', v)}
                      />
                      <ToggleRow
                        title="تجمیع خودکار کالاهای تکراری در یک ردیف"
                        description="با اسکن مجدد یک بارکد، به جای ردیف جدید، تعداد ردیف قبلی افزایش یابد."
                        checked={draft.hyperMergeDuplicates !== false}
                        onChange={(v) => setField('hyperMergeDuplicates', v)}
                      />
                      <ToggleRow
                        title="بوق تأیید هنگام افزودن کالا با بارکدخوان"
                        description="پخش صدای کوتاه هنگام ثبت هر کالا برای اطمینان صندوقدار."
                        checked={draft.hyperBeepOnScan !== false}
                        onChange={(v) => setField('hyperBeepOnScan', v)}
                      />
                      <ToggleRow
                        title="نمایش ماشین‌حساب مبلغ برگشتی به مشتری"
                        description="در فروش نقدی، مبلغ دریافتی و باقیمانده پرداخت به مشتری به‌صورت آنلاین محاسبه شود."
                        checked={draft.hyperShowChangeCalculator !== false}
                        onChange={(v) => setField('hyperShowChangeCalculator', v)}
                      />
                      <ToggleRow
                        title="قالب چاپ فیش حرارتی (۸۰ میلی‌متری)"
                        description="آماده‌سازی چیدمان فشرده مناسب چاپگرهای حرارتی صندوق‌های فروشگاهی."
                        checked={draft.hyperThermalReceipt !== false}
                        onChange={(v) => setField('hyperThermalReceipt', v)}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Common Sales Settings */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    پیشوند شماره فاکتور فروش
                  </label>
                  <input
                    type="text"
                    value={draft.salesPrefix ?? 'ف-۱۴۰۵'}
                    onChange={(e) => setField('salesPrefix', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شماره شروع فاکتور فروش
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={draft.salesStartNumber ?? 2001}
                    onChange={(e) =>
                      setField('salesStartNumber', Math.max(1, Number(e.target.value) || 1))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    حالت تسویه پیش‌فرض
                  </label>
                  <select
                    value={draft.defaultSaleSettlement ?? 'full'}
                    onChange={(e) =>
                      setField(
                        'defaultSaleSettlement',
                        e.target.value as 'full' | 'partial' | 'credit'
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="full">تسویه کامل (نقد / کارت‌خوان)</option>
                    <option value="partial">تسویه جزئی</option>
                    <option value="credit">نسیه (در حساب مشتری)</option>
                  </select>
                </div>
              </div>

              <div className="pt-1 border-t border-slate-200">
                <ToggleRow
                  title="اجازه فروش با موجودی منفی"
                  description="در صورت فعال بودن، صدور فاکتور فروش حتی هنگام صفر بودن موجودی انبار امکان‌پذیر است."
                  checked={Boolean(draft.allowNegativeStock)}
                  onChange={(v) => setField('allowNegativeStock', v)}
                />
                <ToggleRow
                  title="چاپ خودکار فاکتور پس از ثبت فروش"
                  description="بلافاصله پس از ثبت نهایی فاکتور فروش، پنجره پیش‌نمایش چاپ باز شود."
                  checked={Boolean(draft.autoPrintInvoice)}
                  onChange={(v) => setField('autoPrintInvoice', v)}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  توضیحات و شرایط پایین فاکتور چاپی
                </label>
                <textarea
                  rows={2}
                  value={draft.invoiceFooterNote ?? ''}
                  onChange={(e) => setField('invoiceFooterNote', e.target.value)}
                  placeholder="مثلاً: شرایط تعویض، گارانتی و شماره کارت فروشگاه..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>
            </div>
          </div>
        )}

        {/* 2. تنظیمات خرید */}
        {activeTab === 'purchase' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">تنظیمات خرید و تأمین کالا</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                شماره‌گذاری فاکتور خرید، بروزرسانی قیمت تمام‌شده و روش پرداخت پیش‌فرض به فروشندگان.
              </p>
            </div>
            <div className="p-6 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    پیشوند شماره فاکتور خرید
                  </label>
                  <input
                    type="text"
                    value={draft.purchasePrefix ?? 'خ-۱۴۰۵'}
                    onChange={(e) => setField('purchasePrefix', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شماره شروع فاکتور خرید
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={draft.purchaseStartNumber ?? 1001}
                    onChange={(e) =>
                      setField('purchaseStartNumber', Math.max(1, Number(e.target.value) || 1))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    روش پرداخت پیش‌فرض خرید
                  </label>
                  <select
                    value={draft.defaultPurchaseMethod ?? 'bank_transfer'}
                    onChange={(e) =>
                      setField('defaultPurchaseMethod', e.target.value as PaymentMethod)
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="cash">نقدی (صندوق)</option>
                    <option value="pos">کارتی (پوز)</option>
                    <option value="card_to_card">کارت به کارت</option>
                    <option value="bank_transfer">واریز بانکی / شبا</option>
                    <option value="barter">تهاتر</option>
                    <option value="check">چک</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    حالت تسویه پیش‌فرض خرید
                  </label>
                  <select
                    value={draft.defaultPurchaseSettlement ?? 'full'}
                    onChange={(e) =>
                      setField(
                        'defaultPurchaseSettlement',
                        e.target.value as 'full' | 'partial' | 'credit'
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="full">تسویه کامل</option>
                    <option value="partial">تسویه جزئی</option>
                    <option value="credit">نسیه (بستانکار کردن فروشنده)</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2">
                <div className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      رفتار کالای تکراری در فاکتور خرید
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      هنگام افزودن مجدد یک کالا در فاکتور خرید، با ردیف قبلی جمع شود یا در ردیف جداگانه ثبت گردد.
                    </div>
                  </div>
                  <select
                    value={draft.purchaseDuplicateItemPolicy ?? 'merge'}
                    onChange={(e) =>
                      setField(
                        'purchaseDuplicateItemPolicy',
                        e.target.value as 'merge' | 'separate'
                      )
                    }
                    className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg shrink-0"
                  >
                    <option value="merge">جمع شدن در یک ردیف</option>
                    <option value="separate">درج هرکدام در یک ردیف مجزا</option>
                  </select>
                </div>
                <ToggleRow
                  title="بروزرسانی خودکار قیمت خرید کالا"
                  description="با ثبت هر فاکتور خرید جدید، قیمت خرید مرجع کالا در انبار با نرخ آخرین فاکتور بروز شود."
                  checked={draft.updateCostOnPurchase !== false}
                  onChange={(v) => setField('updateCostOnPurchase', v)}
                />
                <ToggleRow
                  title="الزام ثبت شماره فاکتور تأمین‌کننده"
                  description="پیش از ذخیره فاکتور خرید، وارد کردن شماره فاکتور کاغذی فروشنده بررسی شود."
                  checked={Boolean(draft.requirePurchaseRef)}
                  onChange={(v) => setField('requirePurchaseRef', v)}
                />
              </div>
            </div>
          </div>
        )}

        {/* 3. تنظیمات مالی */}
        {activeTab === 'finance' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">تنظیمات مالی و خزانه‌داری</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                تعریف حساب صندوق و بانک پیش‌فرض، یادآور سررسید چک‌ها و قواعد سندزنی خودکار.
              </p>
            </div>
            <div className="p-6 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    عنوان صندوق نقدی پیش‌فرض
                  </label>
                  <input
                    type="text"
                    value={draft.defaultCashAccountName ?? 'صندوق فروشگاه (نقدی)'}
                    onChange={(e) => setField('defaultCashAccountName', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    عنوان حساب بانکی پیش‌فرض
                  </label>
                  <input
                    type="text"
                    value={draft.defaultBankAccountName ?? 'بانک ملت — شعبه مرکزی'}
                    onChange={(e) => setField('defaultBankAccountName', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    یادآوری سررسید چک (چند روز قبل)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={draft.checkReminderDays ?? 3}
                    onChange={(e) =>
                      setField('checkReminderDays', Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    واحد پول پیش‌فرض سیستم
                  </label>
                  <select
                    value={draft.currencyLabel ?? 'تومان'}
                    onChange={(e) => setField('currencyLabel', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="تومان">تومان</option>
                    <option value="ریال">ریال</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <ToggleRow
                  title="صدور خودکار سند دریافت و پرداخت پای فاکتور"
                  description="هنگام تسویه نقدی یا بانکی فاکتور، سند مربوطه به‌طور خودکار در بخش دریافت و پرداخت ثبت شود."
                  checked={draft.autoCreateTreasuryVoucher !== false}
                  onChange={(v) => setField('autoCreateTreasuryVoucher', v)}
                />
                <ToggleRow
                  title="گرد کردن مبالغ نهایی فاکتور"
                  description="مبلغ قابل پرداخت فاکتور به نزدیک‌ترین ۱٬۰۰۰ تومان گرد شود."
                  checked={Boolean(draft.roundInvoiceAmounts)}
                  onChange={(v) => setField('roundInvoiceAmounts', v)}
                />
              </div>

              {/* روش‌های متعدد قیمت‌گذاری کالا بر اساس انبارها */}
              <div className="pt-5 border-t border-slate-200 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    روش‌های قیمت‌گذاری کالا بر اساس انبارها
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    روش پیش‌فرض محاسبه بهای تمام‌شده کالا را انتخاب کنید و در صورت نیاز برای هر انبار
                    روش اختصاصی (میانگین موزون، میانگین متحرک، FIFO، LIFO، شناسایی ویژه، آخرین خرید یا
                    قیمت استاندارد) تعریف نمایید.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    روش قیمت‌گذاری پیش‌فرض کل سامانه
                  </label>
                  <select
                    value={draft.inventoryConfig?.valuationMethod ?? 'weighted_avg'}
                    onChange={(e) => {
                      const nextMethod = e.target.value as InventoryValuationMethod;
                      setField('inventoryConfig', {
                        valuationMethod: nextMethod,
                        warehouseValuationMethods:
                          draft.inventoryConfig?.warehouseValuationMethods ?? {},
                        autoSyncValuationCost:
                          draft.inventoryConfig?.autoSyncValuationCost ?? false,
                        requireStocktakeApproval:
                          draft.inventoryConfig?.requireStocktakeApproval ?? true,
                        defaultBranchId: draft.inventoryConfig?.defaultBranchId,
                      });
                    }}
                    className="w-full sm:max-w-md px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    {(Object.keys(VALUATION_METHOD_META) as InventoryValuationMethod[]).map((m) => (
                      <option key={m} value={m}>
                        {VALUATION_METHOD_META[m].label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {
                      VALUATION_METHOD_META[
                        draft.inventoryConfig?.valuationMethod ?? 'weighted_avg'
                      ].description
                    }
                  </p>
                </div>

                {state.warehouses.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 text-xs font-bold text-slate-700 flex items-center justify-between">
                      <span>تنظیم اختصاصی قیمت‌گذاری برای هر انبار</span>
                      <span className="text-[11px] font-normal text-slate-500">
                        {toPersianDigits(state.warehouses.length)} انبار فعال
                      </span>
                    </div>
                    <div className="divide-y divide-slate-200">
                      {state.warehouses.map((wh) => {
                        const override =
                          draft.inventoryConfig?.warehouseValuationMethods?.[wh.id] ?? '';
                        return (
                          <div
                            key={wh.id}
                            className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900">
                                {wh.name}{' '}
                                {wh.isDefault && (
                                  <span className="text-[10px] font-semibold text-teal-700 mr-1">
                                    (انبار پیش‌فرض)
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                کد: {toPersianDigits(wh.code)}
                                {wh.address ? ` · ${wh.address}` : ''}
                              </div>
                            </div>
                            <select
                              value={override}
                              onChange={(e) => {
                                const val = e.target.value as InventoryValuationMethod | '';
                                const nextMap = {
                                  ...(draft.inventoryConfig?.warehouseValuationMethods ?? {}),
                                };
                                if (!val) {
                                  delete nextMap[wh.id];
                                } else {
                                  nextMap[wh.id] = val;
                                }
                                setField('inventoryConfig', {
                                  valuationMethod:
                                    draft.inventoryConfig?.valuationMethod ?? 'weighted_avg',
                                  warehouseValuationMethods: nextMap,
                                  autoSyncValuationCost:
                                    draft.inventoryConfig?.autoSyncValuationCost ?? false,
                                  requireStocktakeApproval:
                                    draft.inventoryConfig?.requireStocktakeApproval ?? true,
                                  defaultBranchId: draft.inventoryConfig?.defaultBranchId,
                                });
                              }}
                              className="w-full sm:w-72 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                            >
                              <option value="">
                                پیروی از پیش‌فرض سامانه (
                                {
                                  VALUATION_METHOD_META[
                                    draft.inventoryConfig?.valuationMethod ?? 'weighted_avg'
                                  ].shortLabel
                                }
                                )
                              </option>
                              {(Object.keys(VALUATION_METHOD_META) as InventoryValuationMethod[]).map(
                                (m) => (
                                  <option key={m} value={m}>
                                    {VALUATION_METHOD_META[m].label}
                                  </option>
                                )
                              )}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="pt-1">
                  <ToggleRow
                    title="همگام‌سازی خودکار بهای مرجع کالا پس از محاسبه قیمت‌گذاری"
                    description="در گزارش انبارگردانی و ارزیابی موجودی، بهای محاسبه‌شده با کارت کالا هماهنگ بماند."
                    checked={Boolean(draft.inventoryConfig?.autoSyncValuationCost)}
                    onChange={(v) =>
                      setField('inventoryConfig', {
                        valuationMethod:
                          draft.inventoryConfig?.valuationMethod ?? 'weighted_avg',
                        warehouseValuationMethods:
                          draft.inventoryConfig?.warehouseValuationMethods ?? {},
                        autoSyncValuationCost: v,
                        requireStocktakeApproval:
                          draft.inventoryConfig?.requireStocktakeApproval ?? true,
                        defaultBranchId: draft.inventoryConfig?.defaultBranchId,
                      })
                    }
                  />
                  <ToggleRow
                    title="الزام تأیید مدیریت برای ثبت تعدیلات انبارگردانی"
                    description="اختلاف شمارش انبار پس از بررسی و تأیید نهایی مدیریت به موجودی اعمال شود."
                    checked={draft.inventoryConfig?.requireStocktakeApproval !== false}
                    onChange={(v) =>
                      setField('inventoryConfig', {
                        valuationMethod:
                          draft.inventoryConfig?.valuationMethod ?? 'weighted_avg',
                        warehouseValuationMethods:
                          draft.inventoryConfig?.warehouseValuationMethods ?? {},
                        autoSyncValuationCost:
                          draft.inventoryConfig?.autoSyncValuationCost ?? false,
                        requireStocktakeApproval: v,
                        defaultBranchId: draft.inventoryConfig?.defaultBranchId,
                      })
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4. تنظیمات مالیاتی */}
        {activeTab === 'tax' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">تنظیمات مالیاتی و سامانه مودیان</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                نرخ مالیات بر ارزش افزوده، کد اقتصادی، شناسه ملی و اطلاعات حافظه مالیاتی فروشگاه.
              </p>
            </div>
            <div className="p-6 space-y-6">
              <ToggleRow
                title="محاسبه مالیات بر ارزش افزوده در فاکتورها"
                description="نمایش و اعمال ستون مالیات در فرم صدور فاکتور خرید و فروش."
                checked={draft.taxEnabled !== false}
                onChange={(v) => setField('taxEnabled', v)}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نرخ پیش‌فرض مالیات بر ارزش افزوده
                  </label>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    {[0, 9, 10].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setField('defaultTaxPercent', pct)}
                        className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                          (draft.defaultTaxPercent ?? 0) === pct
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
                    کد اقتصادی
                  </label>
                  <input
                    type="text"
                    value={draft.economicCode ?? ''}
                    onChange={(e) => setField('economicCode', e.target.value)}
                    placeholder="مثلاً: ۴۱۱۶۳۸۲۹۱۰۵۴"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شناسه ملی / کد ملی مودی
                  </label>
                  <input
                    type="text"
                    value={draft.nationalId ?? ''}
                    onChange={(e) => setField('nationalId', e.target.value)}
                    placeholder="اختیاری"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شناسه یکتای حافظه مالیاتی (سامانه مودیان)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.taxMemoryId ?? ''}
                    onChange={(e) => setField('taxMemoryId', e.target.value)}
                    placeholder="A12B4C"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <ToggleRow
                  title="آماده‌سازی صورتحساب الکترونیکی برای سامانه مودیان"
                  description="قالب‌بندی فیلدهای صورتحساب مطابق استانداردهای دارایی جهت ارسال دوره‌ای."
                  checked={Boolean(draft.sendToMoadian)}
                  onChange={(v) => setField('sendToMoadian', v)}
                />
              </div>
            </div>
          </div>
        )}

        {/* 5. تنظیمات پوز و ترازو */}
        {activeTab === 'pos_scale' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">تنظیمات کارت‌خوان (پوز) و ترازو بارکدزن</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                پیکربندی اتصال دستگاه کارت‌خوان به صندوق و ساختار خواندن بارکد ترازوهای فروشگاهی.
              </p>
            </div>
            <div className="p-6 space-y-6">
              {/* POS Section */}
              <div className="space-y-4">
                <ToggleRow
                  title="اتصال به دستگاه کارت‌خوان (POS)"
                  description="ارسال خودکار مبلغ فاکتور فروش روی دستگاه پوز متصل به شبکه یا درگاه سیستم."
                  checked={Boolean(draft.posEnabled)}
                  onChange={(v) => setField('posEnabled', v)}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      شرکت پرداخت‌یار (PSP)
                    </label>
                    <select
                      value={draft.posProvider ?? 'به‌پرداخت ملت'}
                      onChange={(e) => setField('posProvider', e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="به‌پرداخت ملت">به‌پرداخت ملت</option>
                      <option value="سامان کیش (سپ)">سامان کیش (سپ)</option>
                      <option value="آسان‌پرداخت (آپ)">آسان‌پرداخت (آپ)</option>
                      <option value="تجارت الکترونیک پارسیان">تجارت الکترونیک پارسیان</option>
                      <option value="ایران کیش">ایران کیش</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      نوع اتصال
                    </label>
                    <select
                      value={draft.posConnectionType ?? 'lan'}
                      onChange={(e) =>
                        setField('posConnectionType', e.target.value as 'lan' | 'usb' | 'serial')
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="lan">شبکه محلی (LAN / Wi-Fi)</option>
                      <option value="usb">کابل USB</option>
                      <option value="serial">پورت سریال (COM)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      آدرس IP دستگاه پوز
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={draft.posIpAddress ?? ''}
                      onChange={(e) => setField('posIpAddress', e.target.value)}
                      placeholder="192.168.1.55"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      شماره پورت
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={draft.posPort ?? ''}
                      onChange={(e) => setField('posPort', e.target.value)}
                      placeholder="8080"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Scale Section */}
              <div className="pt-5 border-t border-slate-200 space-y-4">
                <ToggleRow
                  title="فعال‌سازی خواندن بارکد ترازو فروشگاهی"
                  description="تشخیص خودکار وزن یا قیمت کالاهای فله‌ای و وزنی از روی بارکد چاپ‌شده توسط ترازو."
                  checked={Boolean(draft.scaleEnabled)}
                  onChange={(v) => setField('scaleEnabled', v)}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      برند ترازو
                    </label>
                    <select
                      value={draft.scaleBrand ?? 'محک (Mahak)'}
                      onChange={(e) => setField('scaleBrand', e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="محک (Mahak)">محک (Mahak)</option>
                      <option value="توزین صدر">توزین صدر</option>
                      <option value="پند کاسپین">پند کاسپین</option>
                      <option value="دیجی (Digi)">دیجی (Digi)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      پیشوند بارکد ترازو
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={draft.scaleBarcodePrefix ?? '20'}
                      onChange={(e) => setField('scaleBarcodePrefix', e.target.value)}
                      placeholder="20"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      محتوای بارکد
                    </label>
                    <select
                      value={draft.scaleBarcodeMode ?? 'weight'}
                      onChange={(e) =>
                        setField('scaleBarcodeMode', e.target.value as 'weight' | 'price')
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="weight">وزن کالا (گرم / کیلوگرم)</option>
                      <option value="price">مبلغ نهایی کالا</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      تعداد ارقام وزن / مبلغ
                    </label>
                    <input
                      type="number"
                      min={3}
                      max={7}
                      value={draft.scaleWeightDigits ?? 5}
                      onChange={(e) =>
                        setField('scaleWeightDigits', Math.max(3, Math.min(7, Number(e.target.value) || 5)))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 6. قالب‌های چاپی فاکتور */}
        {activeTab === 'print_templates' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">
                لوگو، قالب‌های چاپی و طراحی لایوت‌های دلخواه
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                بارگذاری لوگوی فروشگاه، ویرایش تمامی قالب‌های چاپی در همه بخش‌ها، ساخت لایوت دلخواه و خروجی اکسل.
              </p>
            </div>
            <div className="p-6 space-y-6">
              <StoreLogoControl
                logoUrl={draft.storeLogoUrl}
                showInSystem={draft.showLogoInSystem !== false}
                onChangeLogo={(url) => setField('storeLogoUrl', url)}
                onChangeShowInSystem={(show) => setField('showLogoInSystem', show)}
                onNotify={notify}
              />

              <div className="pt-2 border-t border-slate-200">
                <PrintLayoutsStudio
                  settings={draft}
                  onChangeLayouts={(customLayouts, activeLayoutIds) => {
                    setDraft((prev) => ({ ...prev, customLayouts, activeLayoutIds }));
                  }}
                  onNotify={notify}
                />
              </div>

              <div className="pt-4 border-t border-slate-200 space-y-4">
                <h3 className="text-sm font-bold text-slate-900">تنظیمات سریع چاپگر فاکتور</h3>
              {/* Default Template Selector */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-700">
                  قالب چاپی پیش‌فرض
                </label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {(['roll_80mm', 'a5', 'a4'] as InvoicePrintTemplate[]).map((tpl) => {
                    const meta = PRINT_TEMPLATE_META[tpl];
                    const selected = printDraft.defaultTemplate === tpl;
                    return (
                      <button
                        key={tpl}
                        type="button"
                        onClick={() => setPrintField('defaultTemplate', tpl)}
                        className={`p-4 text-right rounded-xl border transition-all ${
                          selected
                            ? 'bg-teal-50/70 border-teal-700 ring-1 ring-teal-700/20'
                            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-sm font-bold ${
                              selected ? 'text-teal-900' : 'text-slate-900'
                            }`}
                          >
                            {meta.label}
                          </span>
                          <span className="text-[10px] font-medium text-slate-500 tabular-nums">
                            {meta.dimensions}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1.5 leading-5">
                          {meta.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
              </div>

              {/* Action Mode & Paper Params */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    حالت پیش‌فرض پنجره چاپ و ارسال
                  </label>
                  <select
                    value={printDraft.defaultActionMode}
                    onChange={(e) =>
                      setPrintField('defaultActionMode', e.target.value as InvoiceActionMode)
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {(['print_only', 'send_only', 'print_and_send'] as InvoiceActionMode[]).map(
                      (mode) => (
                        <option key={mode} value={mode}>
                          {ACTION_MODE_META[mode].label}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    عرض کاغذ رولی حرارتی (میلی‌متر)
                  </label>
                  <select
                    value={printDraft.rollWidthMm}
                    onChange={(e) => setPrintField('rollWidthMm', Number(e.target.value) || 80)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white tabular-nums"
                  >
                    <option value={80}>۸۰ میلی‌متر (۸ سانتی استاندارد)</option>
                    <option value={72}>۷۲ میلی‌متر</option>
                    <option value={58}>۵۸ میلی‌متر (رولی باریک)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    اندازه قلم فاکتور چاپی
                  </label>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'sm', label: 'کوچک' },
                        { id: 'md', label: 'متوسط' },
                        { id: 'lg', label: 'درشت' },
                      ] as const
                    ).map((size) => (
                      <button
                        key={size.id}
                        type="button"
                        onClick={() => setPrintField('fontScale', size.id)}
                        className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                          printDraft.fontScale === size.id
                            ? 'bg-white text-teal-800 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {size.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Header Subtitle & Footer Text */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    زیرعنوان سربرگ فاکتور (اختیاری)
                  </label>
                  <input
                    type="text"
                    value={printDraft.headerSubtitle ?? ''}
                    onChange={(e) => setPrintField('headerSubtitle', e.target.value)}
                    placeholder="مثلاً: پخش عمده و خرده لوازم خانگی و دیجیتال"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    متن اختصاصی پاورقی فاکتور (اختیاری)
                  </label>
                  <input
                    type="text"
                    value={printDraft.customFooterText ?? ''}
                    onChange={(e) => setPrintField('customFooterText', e.target.value)}
                    placeholder="در صورت خالی بودن، از یادداشت پایین فاکتور فروش استفاده می‌شود"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              {/* Section Visibility Toggles */}
              <div className="pt-2 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-x-8">
                <div>
                  <ToggleRow
                    title="نمایش نشانی فروشگاه"
                    description="چاپ آدرس فروشگاه در سربرگ فاکتور."
                    checked={printDraft.showStoreAddress}
                    onChange={(v) => setPrintField('showStoreAddress', v)}
                  />
                  <ToggleRow
                    title="نمایش تلفن فروشگاه"
                    description="چاپ شماره تماس فروشگاه در سربرگ فاکتور."
                    checked={printDraft.showStorePhone}
                    onChange={(v) => setPrintField('showStorePhone', v)}
                  />
                  <ToggleRow
                    title="نمایش اطلاعات مالیاتی (کد اقتصادی / شناسه ملی)"
                    description="درج کد اقتصادی و شناسه ملی فروشگاه در فاکتور."
                    checked={printDraft.showTaxInfo}
                    onChange={(v) => setPrintField('showTaxInfo', v)}
                  />
                  <ToggleRow
                    title="نمایش مشخصات مشتری / فروشنده"
                    description="چاپ نام، تلفن و نشانی طرف‌حساب روی فاکتور."
                    checked={printDraft.showCustomerInfo}
                    onChange={(v) => setPrintField('showCustomerInfo', v)}
                  />
                  <ToggleRow
                    title="نمایش کد کالا (SKU)"
                    description="درج ستون یا برچسب کد کالا در جدول اقلام."
                    checked={printDraft.showSkuColumn}
                    onChange={(v) => setPrintField('showSkuColumn', v)}
                  />
                </div>
                <div>
                  <ToggleRow
                    title="نمایش ستون تخفیف ردیف"
                    description="نمایش تخفیف مجزای هر ردیف کالا روی فاکتور."
                    checked={printDraft.showDiscountColumn}
                    onChange={(v) => setPrintField('showDiscountColumn', v)}
                  />
                  <ToggleRow
                    title="نمایش جزئیات تسویه و حساب‌های بانکی / صندوق"
                    description="نمایش نحوه تسویه، نام صندوق یا بانک مقصد روی نسخه چاپی."
                    checked={printDraft.showSettlementDetails}
                    onChange={(v) => setPrintField('showSettlementDetails', v)}
                  />
                  <ToggleRow
                    title="نمایش شماره سند حسابداری"
                    description="درج شماره سند حسابداری صادرشده کنار اطلاعات فاکتور."
                    checked={printDraft.showVoucherRef}
                    onChange={(v) => setPrintField('showVoucherRef', v)}
                  />
                  <ToggleRow
                    title="نمایش محل امضاء و مهر"
                    description="درج کادر امضاء خریدار و مهر فروشنده در قالب A5 و A4."
                    checked={printDraft.showSignatures}
                    onChange={(v) => setPrintField('showSignatures', v)}
                  />
                  <ToggleRow
                    title="نمایش لینک مشاهده آنلاین فاکتور"
                    description="درج لینک اشتراک‌گذاری پایین فاکتور چاپی."
                    checked={printDraft.showShareLinkBox}
                    onChange={(v) => setPrintField('showShareLinkBox', v)}
                  />
                </div>
              </div>

              {/* Live Sample Preview */}
              {sampleInvoice && (
                <div className="pt-4 border-t border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-800">
                      پیش‌نمایش زنده قالب انتخابی ({PRINT_TEMPLATE_META[printDraft.defaultTemplate].label})
                    </div>
                    <span className="text-[11px] text-slate-500">
                      بر اساس نمونه فاکتور {sampleInvoice.invoiceNumber}
                    </span>
                  </div>
                  <div className="bg-slate-100/80 border border-slate-200 rounded-xl p-4 overflow-x-auto">
                    <PrintableInvoiceSheet
                      invoice={sampleInvoice}
                      settings={draft}
                      printSettings={printDraft}
                      template={printDraft.defaultTemplate}
                      contact={sampleContact}
                      linkedVoucher={sampleVoucher}
                      shareLink={
                        printDraft.showShareLinkBox
                          ? `${window.location.origin}/#invoice=${encodeURIComponent(sampleInvoice.id)}`
                          : undefined
                      }
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 6.5. پرینترها و ایستگاه‌های چاپ (صندوق، کانتر، آشپزخانه، کافه) */}
        {activeTab === 'printers' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">
                پرینترها و تخصیص ایستگاه‌های چاپ
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                تعریف پرینترهای مختلف و تعیین پرینتر اختصاصی برای صندوق، کانتر، آشپزخانه و کافه / بار.
              </p>
            </div>
            <div className="p-6">
              <PrinterSettingsSection
                value={printerDraft}
                onChange={(next) => setField('printerSettings', next)}
                availableCategories={availableCategories}
                storeName={draft.storeName || state.settings.storeName}
                notify={notify}
              />
            </div>
          </div>
        )}

        {/* 7. تنظیمات ارسال لینک و پیام‌رسان‌ها */}
        {activeTab === 'messengers' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">
                تنظیمات ارسال لینک فاکتور و دسترسی پیام‌رسان‌ها
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                فعالسازی و تعیین دسترسی بله، تلگرام، ایتا، روبیکا، سروش‌پلاس، واتساپ و پیامک و شخصی‌سازی متن ارسالی همراه لینک فاکتور.
              </p>
            </div>
            <div className="p-6 space-y-6">
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl px-4">
                <ToggleRow
                  title="فعال‌سازی سامانه ارسال لینک فاکتور"
                  description="در صورت غیرفعال شدن، پنجره فاکتور فقط در حالت چاپ باز می‌شود."
                  checked={sharingDraft.enabled}
                  onChange={(v) => setSharingField('enabled', v)}
                />
                <ToggleRow
                  title="اجازه دسترسی کاربران فروش و صندوق به ارسال لینک"
                  description="در صورت غیرفعال کردن، فقط مدیر سیستم و حسابدار امکان ارسال لینک فاکتور را دارند."
                  checked={sharingDraft.allowForAllUsers}
                  onChange={(v) => setSharingField('allowForAllUsers', v)}
                />
                <ToggleRow
                  title="درج خلاصه لیست اقلام کالا در متن پیام"
                  description="علاوه بر لینک فاکتور، شرح مختصر اقلام هم به پیام ارسالی اضافه شود."
                  checked={sharingDraft.includeItemsSummary}
                  onChange={(v) => setSharingField('includeItemsSummary', v)}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  دامنه / آدرس پایه لینک فاکتور (اختیاری)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={sharingDraft.baseUrl ?? ''}
                  onChange={(e) => setSharingField('baseUrl', e.target.value)}
                  placeholder={`${typeof window !== 'undefined' ? window.location.origin : 'https://store.example.ir'}`}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left font-mono focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
                <div className="text-[11px] text-slate-500 mt-1">
                  اگر خالی بماند، به‌صورت خودکار از آدرس فعلی نرم‌افزار برای ساخت لینک فاکتور استفاده می‌شود.
                </div>
              </div>

              {/* Message Template Editor */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  قالب متن ارسالی همراه لینک فاکتور
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {MESSAGE_TEMPLATE_TOKENS.map((item) => (
                    <button
                      key={item.token}
                      type="button"
                      onClick={() =>
                        setSharingField(
                          'messageTemplate',
                          `${sharingDraft.messageTemplate}${sharingDraft.messageTemplate.endsWith(' ') || sharingDraft.messageTemplate.endsWith('\n') ? '' : ' '}${item.token}`
                        )
                      }
                      className="px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md transition-colors"
                    >
                      + {item.label}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={4}
                  value={sharingDraft.messageTemplate}
                  onChange={(e) => setSharingField('messageTemplate', e.target.value)}
                  className="w-full px-3 py-2 text-xs leading-6 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
                {sampleInvoice && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-slate-600">
                      پیش‌نمایش متن خروجی برای فاکتور نمونه:
                    </div>
                    <pre className="text-[11px] text-slate-800 whitespace-pre-wrap font-sans leading-5">
                      {buildInvoiceShareMessage({
                        invoice: sampleInvoice,
                        settings: draft,
                        contact: sampleContact,
                        linkedVoucher: sampleVoucher,
                        link: `${(sharingDraft.baseUrl?.trim() || window.location.origin).replace(/\/+$/, '')}/#invoice=${encodeURIComponent(sampleInvoice.id)}`,
                      })}
                    </pre>
                  </div>
                )}
              </div>

              {/* Per-Messenger Channel Configuration */}
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    مدیریت و دسترسی سامانه‌های ارسال لینک و پیام‌رسان‌ها
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    هر پیام‌رسان را به‌صورت جداگانه فعال یا غیرفعال کرده و آیدی فرستنده یا آدرس وب‌سرویس اختصاصی آن را تنظیم کنید.
                  </p>
                </div>

                <div className="space-y-3">
                  {sharingDraft.channels.map((channel) => (
                    <div
                      key={channel.id}
                      className={`p-4 rounded-xl border transition-colors ${
                        channel.enabled
                          ? 'bg-white border-slate-200'
                          : 'bg-slate-50 border-slate-200 opacity-75'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900">{channel.label}</div>
                          {channel.notes && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{channel.notes}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-4 shrink-0">
                          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={channel.allowSalesUsers}
                              disabled={!channel.enabled}
                              onChange={(e) =>
                                updateChannel(channel.id, { allowSalesUsers: e.target.checked })
                              }
                              className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600/30"
                            />
                            <span>دسترسی کاربران فروش</span>
                          </label>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={channel.enabled}
                            onClick={() =>
                              updateChannel(channel.id, { enabled: !channel.enabled })
                            }
                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                              channel.enabled ? 'bg-teal-700' : 'bg-slate-200'
                            }`}
                          >
                            <span
                              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                                channel.enabled ? '-translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>
                      </div>

                      {channel.enabled && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 pt-3 border-t border-slate-100">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              {channel.id === 'sms'
                                ? 'شماره خط / شناسه فرستنده (اختیاری)'
                                : 'نام کاربری / آیدی ربات یا کانال فروشگاه (اختیاری)'}
                            </label>
                            <input
                              type="text"
                              dir="ltr"
                              value={channel.senderHandle ?? ''}
                              onChange={(e) =>
                                updateChannel(channel.id, { senderHandle: e.target.value })
                              }
                              placeholder={channel.id === 'sms' ? '10004346' : '@my_store'}
                              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg text-left"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              آدرس لینک یا وب‌سرویس اختصاصی (اختیاری)
                            </label>
                            <input
                              type="text"
                              dir="ltr"
                              value={channel.customGatewayUrl ?? ''}
                              onChange={(e) =>
                                updateChannel(channel.id, { customGatewayUrl: e.target.value })
                              }
                              placeholder="https://example.ir/send?phone={phone}&text={text}"
                              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg text-left font-mono"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 8. تنظیمات پیامک */}
        {activeTab === 'sms' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">تنظیمات پنل و قالب‌های پیامک</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                تعریف سامانه پیامکی، خط ارسال و متن پیامک‌های اطلاع‌رسانی به مشتریان و فروشندگان.
              </p>
            </div>
            <div className="p-6 space-y-6">
              <ToggleRow
                title="فعال‌سازی ارسال پیامک اطلاع‌رسانی"
                description="آماده‌سازی و ثبت تنظیمات ارسال پیامک هنگام صدور فاکتور و دریافت/پرداخت."
                checked={Boolean(draft.smsEnabled)}
                onChange={(v) => setField('smsEnabled', v)}
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    ارائه‌دهنده پنل پیامک
                  </label>
                  <select
                    value={draft.smsProvider ?? 'کاوه‌نگار'}
                    onChange={(e) => setField('smsProvider', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="کاوه‌نگار">کاوه‌نگار</option>
                    <option value="ملی‌پیامک">ملی‌پیامک</option>
                    <option value="فراز اس‌ام‌اس">فراز اس‌ام‌اس</option>
                    <option value="قاصدک">قاصدک</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    شماره خط ارسال‌کننده
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.smsSenderLine ?? ''}
                    onChange={(e) => setField('smsSenderLine', e.target.value)}
                    placeholder="10004346"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نام کاربری / شناسه پنل پیامک
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.smsPanelCode ?? ''}
                    onChange={(e) => setField('smsPanelCode', e.target.value)}
                    placeholder="اختیاری"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <ToggleRow
                  title="ارسال پیامک پس از صدور فاکتور فروش"
                  description="ارسال شماره فاکتور و مبلغ کل برای خریدار."
                  checked={draft.smsSendOnSale !== false}
                  onChange={(v) => setField('smsSendOnSale', v)}
                />
                <ToggleRow
                  title="ارسال پیامک هنگام ثبت دریافت یا پرداخت وجه"
                  description="اطلاع‌رسانی آنی تسویه یا دریافت علی‌الحساب به طرف‌حساب."
                  checked={draft.smsSendOnReceipt !== false}
                  onChange={(v) => setField('smsSendOnReceipt', v)}
                />
                <ToggleRow
                  title="یادآوری سررسید چک‌ها"
                  description="اطلاع‌رسانی پیامکی چند روز پیش از تاریخ سررسید چک‌های دریافتنی."
                  checked={draft.smsSendOnCheckDue !== false}
                  onChange={(v) => setField('smsSendOnCheckDue', v)}
                />
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  الگوی پیامک یادآوری‌ها و پیگیری‌ها
                </label>
                <textarea
                  rows={2}
                  value={draft.smsReminderTemplate ?? 'یادآوری {store}: {title} — تاریخ {date} ساعت {time}'}
                  onChange={(e) => setField('smsReminderTemplate', e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
                <p className="text-[11px] text-slate-500">
                  متغیرهای مجاز: {'{store}'}، {'{title}'}، {'{name}'}، {'{date}'}، {'{time}'}، {'{content}'}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    قالب پیامک فاکتور فروش
                  </label>
                  <textarea
                    rows={2}
                    value={draft.smsSaleTemplate ?? ''}
                    onChange={(e) => setField('smsSaleTemplate', e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                  <div className="text-[11px] text-slate-400 mt-1">
                    متغیرهای مجاز: {'{نام}'} · {'{شماره_فاکتور}'} · {'{مبلغ}'}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    قالب پیامک دریافت و پرداخت وجه
                  </label>
                  <textarea
                    rows={2}
                    value={draft.smsReceiptTemplate ?? ''}
                    onChange={(e) => setField('smsReceiptTemplate', e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 9. تنظیمات پشتیبان‌گیری و فضای ابری (اختیاری) */}
        {activeTab === 'backup' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">تنظیمات پشتیبان‌گیری و فضای ابری</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                ذخیره روی سیستم محلی و فلش مموری همیشه فعال است. اتصال به گوگل درایو و دراپ‌باکس کاملاً اختیاری است و تنها در صورت فعال‌سازی، اطلاعات مسیر آن وارد می‌شود.
              </p>
            </div>
            <div className="p-6 space-y-6">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="space-y-1 flex-1">
                  <div className="text-xs font-bold text-slate-900">پیشوند نام فایل پشتیبان</div>
                  <p className="text-[11px] text-slate-500">
                    برای همه مسیرها (سیستم محلی، فلش مموری و فضای ابری) استفاده می‌شود.
                  </p>
                </div>
                <div className="w-full sm:w-64">
                  <input
                    type="text"
                    dir="ltr"
                    value={backupDraft.backupFilePrefix ?? 'mizan-backup'}
                    onChange={(e) => setBackupField('backupFilePrefix', e.target.value)}
                    placeholder="mizan-backup"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              {/* Google Drive Optional Block */}
              <div className="border border-slate-200 rounded-xl p-5 space-y-4 bg-white">
                <ToggleRow
                  title="پشتیبان‌گیری ابری در گوگل درایو (اختیاری)"
                  description="در صورت فعال کردن، گزینه اتصال و ارسال پشتیبان به گوگل درایو در مرکز پشتیبان‌گیری نمایش داده می‌شود."
                  checked={backupDraft.googleDriveEnabled}
                  onChange={(v) => setBackupField('googleDriveEnabled', v)}
                />
                {backupDraft.googleDriveEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        نام پوشه ذخیره در گوگل درایو
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={backupDraft.googleDriveFolderName ?? 'MizanBackups'}
                        onChange={(e) => setBackupField('googleDriveFolderName', e.target.value)}
                        placeholder="MizanBackups"
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      />
                      <div className="text-[11px] text-slate-400 mt-1">
                        اگر این پوشه در گوگل درایو وجود نداشته باشد، به‌صورت خودکار ساخته می‌شود.
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        ایمیل یا یادداشت حساب مرجع (اختیاری)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={backupDraft.googleDriveAccountHint ?? ''}
                        onChange={(e) => setBackupField('googleDriveAccountHint', e.target.value)}
                        placeholder="example@gmail.com"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      />
                      <div className="text-[11px] text-slate-400 mt-1">
                        صرفاً برای یادآوری؛ ورود واقعی در پنجره پشتیبان‌گیری انجام می‌شود.
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Dropbox Optional Block */}
              <div className="border border-slate-200 rounded-xl p-5 space-y-4 bg-white">
                <ToggleRow
                  title="پشتیبان‌گیری ابری در دراپ‌باکس (اختیاری)"
                  description="در صورت فعال کردن، می‌توانید مسیر پوشه ذخیره در دراپ‌باکس را مشخص کرده و در پنجره پشتیبان‌گیری به حساب خود متصل شوید."
                  checked={backupDraft.dropboxEnabled}
                  onChange={(v) => setBackupField('dropboxEnabled', v)}
                />
                {backupDraft.dropboxEnabled && (
                  <div className="space-y-4 pt-3 border-t border-slate-100">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          مسیر پوشه ذخیره در دراپ‌باکس
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={backupDraft.dropboxFolderPath ?? '/MizanBackups'}
                          onChange={(e) => setBackupField('dropboxFolderPath', e.target.value)}
                          placeholder="/MizanBackups"
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                        />
                        <div className="text-[11px] text-slate-400 mt-1">
                          فایل‌های پشتیبان داخل این مسیر در حساب دراپ‌باکس ذخیره می‌شوند.
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          ایمیل یا یادداشت حساب مرجع (اختیاری)
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={backupDraft.dropboxAccountHint ?? ''}
                          onChange={(e) => setBackupField('dropboxAccountHint', e.target.value)}
                          placeholder="owner@company.com"
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                        />
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
                      برای امنیت بیشتر، کلیدهای اتصال دراپ‌باکس (
                      <span className="font-mono font-semibold">DROPBOX_CLIENT_ID</span> و{' '}
                      <span className="font-mono font-semibold">DROPBOX_CLIENT_SECRET</span>) در فرم
                      تنظیمات محیطی سرور (<strong>Settings &gt; Secrets</strong>) قرار می‌گیرند.
                      آدرس بازگشت (Redirect URI) اپلیکیشن:
                      <div className="mt-1.5 font-mono text-[10px] break-all text-slate-800 bg-white border border-slate-200 rounded px-2 py-1 dir-ltr text-left">
                        {typeof window !== 'undefined'
                          ? `${window.location.origin}/auth/callback`
                          : '/auth/callback'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 9.5 خام کردن انتخابی برنامه، پشتیبان بومی و تست ذخیره در SQL */}
        {activeTab === 'data_maintenance' && (
          <div className="p-6">
            <DataResetAndVerifyPanel
              onOpenBackupModal={onOpenBackupModal}
              onOpenQaBot={() => setActiveTab('qa_bot')}
            />
          </div>
        )}

        {/* 9.5 هوش مصنوعی و راهنمای API */}
        {activeTab === 'ai_services' && (
          <div className="p-6">
            <AiServicesGuidePanel onNavigate={onNavigate} />
          </div>
        )}

        {/* 9.6 ربات تست خودکار تمامی مراحل سیستم */}
        {activeTab === 'qa_bot' && (
          <div className="p-6">
            <SystemQaBotPanel />
          </div>
        )}

        {/* 10. راه‌اندازی خودکار دیتابیس SQL */}
        {activeTab === 'sql_database' && (
          <div className="p-6">
            <SqlSetupPanel />
          </div>
        )}

        {/* 11. بررسی و به‌روزرسانی خودکار از گیت‌هاب */}
        {activeTab === 'updates' && (
          <div className="p-6">
            <GithubUpdateSettingsPanel />
          </div>
        )}

        {/* 11. تنظیمات کلی */}
        {activeTab === 'general' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">تنظیمات کلی و مشخصات فروشگاه</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                اطلاعات هویتی فروشگاه، سال مالی فعال و مدیریت پشتیبان‌گیری از اطلاعات.
              </p>
            </div>
            <div className="p-6 space-y-5">
              <StoreLogoControl
                logoUrl={draft.storeLogoUrl}
                showInSystem={draft.showLogoInSystem !== false}
                onChangeLogo={(url) => setField('storeLogoUrl', url)}
                onChangeShowInSystem={(show) => setField('showLogoInSystem', show)}
                onNotify={notify}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نام فروشگاه / شرکت *
                  </label>
                  <input
                    type="text"
                    value={draft.storeName}
                    onChange={(e) => setField('storeName', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    تلفن تماس فروشگاه
                  </label>
                  <input
                    type="text"
                    value={draft.storePhone}
                    onChange={(e) => setField('storePhone', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    سال مالی فعال
                  </label>
                  <input
                    type="text"
                    value={draft.fiscalYear ?? '۱۴۰۵'}
                    onChange={(e) => setField('fiscalYear', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    کد پستی فروشگاه
                  </label>
                  <input
                    type="text"
                    value={draft.postalCode ?? ''}
                    onChange={(e) => setField('postalCode', e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  نشانی کامل فروشگاه
                </label>
                <input
                  type="text"
                  value={draft.storeAddress}
                  onChange={(e) => setField('storeAddress', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              {/* Backup / Restore Tools */}
              <div className="pt-5 border-t border-slate-200 space-y-3">
                <div className="text-xs font-semibold text-slate-700">
                  پشتیبان‌گیری و مدیریت داده‌های نرم‌افزار
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={exportBackup}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                  >
                    <Download className="w-4 h-4 text-teal-700" />
                    <span>دریافت فایل پشتیبان SQL (.sql)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                  >
                    <Upload className="w-4 h-4 text-slate-600" />
                    <span>بازیابی از فایل پشتیبان</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('data_maintenance')}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>خام کردن انتخابی و تست ذخیره SQL</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetSampleData}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>بازنشانی به داده‌های نمونه اولیه</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".sql,.json,application/sql,application/json,text/plain"
                    onChange={handleImportFile}
                    className="hidden"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Shared Save Footer */}
        {activeTab !== 'sql_database' &&
          activeTab !== 'data_maintenance' &&
          activeTab !== 'ai_services' &&
          activeTab !== 'qa_bot' &&
          activeTab !== 'updates' && (
          <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500">
              تغییرات بلافاصله در دیتابیس SQL (در صورت اتصال) و حافظه نرم‌افزار ثبت می‌شوند.
            </span>
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-4 h-4" />
              <span>ذخیره تنظیمات</span>
            </button>
          </div>
        )}
      </form>
    </div>
  );
};
