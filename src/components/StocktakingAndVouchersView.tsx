import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Download,
  FilePlus2,
  PackageCheck,
  Plus,
  Printer,
  Scale,
  Trash2,
  Warehouse,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  DocumentAttachment,
  InventoryValuationMethod,
  InventoryVoucherKind,
  StocktakingSession,
  ViewTab,
} from '../types/store';
import {
  formatJalaliDate,
  formatNumber,
  formatToman,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import {
  INVENTORY_VOUCHER_KIND_META,
  VALUATION_METHOD_META,
  buildInventoryValuationReport,
} from '../utils/inventoryValuation';
import { makeLocationKey, resolveProductWarehouse } from '../utils/warehouse';
import { Modal } from './Modal';
import { JalaliDatePicker } from './JalaliDatePicker';
import { AttachmentManager } from './AttachmentManager';

type SubTab = 'stocktaking' | 'vouchers' | 'valuation' | 'prep_reports';

interface StocktakingAndVouchersViewProps {
  onNavigate?: (tab: ViewTab) => void;
}

export const StocktakingAndVouchersView: React.FC<StocktakingAndVouchersViewProps> = ({
  onNavigate,
}) => {
  const {
    state,
    updateSettings,
    createInventoryVoucher,
    deleteInventoryVoucher,
    createStocktakingSession,
    updateStocktakingSession,
    reconcileStocktakingSession,
    deleteStocktakingSession,
    notify,
  } = useStore();

  const [subTab, setSubTab] = useState<SubTab>('stocktaking');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [warehouseFilter, setWarehouseFilter] = useState<string>('all');

  // Stocktaking create modal
  const [newStkOpen, setNewStkOpen] = useState(false);
  const [stkTitle, setStkTitle] = useState('');
  const [stkDate, setStkDate] = useState(todayISODate());
  const [stkWarehouseId, setStkWarehouseId] = useState(() => state.warehouses[0]?.id ?? '');
  const [stkCounter, setStkCounter] = useState('');
  const [stkSupervisor, setStkSupervisor] = useState('');
  const [stkNotes, setStkNotes] = useState('');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    () => state.stocktakingSessions?.[0]?.id ?? null
  );

  // Inventory Voucher create modal
  const [newVoucherOpen, setNewVoucherOpen] = useState(false);
  const [vKind, setVKind] = useState<InventoryVoucherKind>('receipt');
  const [vDate, setVDate] = useState(todayISODate());
  const [vWarehouseId, setVWarehouseId] = useState(() => state.warehouses[0]?.id ?? '');
  const [vReference, setVReference] = useState('');
  const [vNotes, setVNotes] = useState('');
  const [vAttachments, setVAttachments] = useState<DocumentAttachment[]>([]);
  const [vLines, setVLines] = useState<Array<{ productId: string; quantity: string; unitCost: string }>>([
    { productId: state.products[0]?.id ?? '', quantity: '1', unitCost: '' },
  ]);

  const branches = state.branches ?? [];
  const warehouses = state.warehouses;
  const activeMethod: InventoryValuationMethod =
    state.settings.inventoryConfig?.valuationMethod ?? 'weighted_avg';

  const filteredWarehouses = useMemo(() => {
    if (branchFilter === 'all') return warehouses;
    return warehouses.filter((w) => w.branchId === branchFilter);
  }, [warehouses, branchFilter]);

  const sessions = state.stocktakingSessions ?? [];
  const vouchers = state.inventoryVouchers ?? [];

  const filteredSessions = useMemo(
    () =>
      sessions.filter((s) => {
        if (branchFilter !== 'all' && s.branchId !== branchFilter) return false;
        if (warehouseFilter !== 'all' && s.warehouseId !== warehouseFilter) return false;
        return true;
      }),
    [sessions, branchFilter, warehouseFilter]
  );

  const filteredVouchers = useMemo(
    () =>
      vouchers.filter((v) => {
        if (branchFilter !== 'all' && v.branchId !== branchFilter) return false;
        if (warehouseFilter !== 'all' && v.warehouseId !== warehouseFilter) return false;
        return true;
      }),
    [vouchers, branchFilter, warehouseFilter]
  );

  const activeSession: StocktakingSession | null = useMemo(
    () =>
      sessions.find((s) => s.id === activeSessionId) ?? filteredSessions[0] ?? null,
    [sessions, activeSessionId, filteredSessions]
  );

  const valuationReport = useMemo(
    () => buildInventoryValuationReport(state.products, state.invoices, state.stockMovements),
    [state.products, state.invoices, state.stockMovements]
  );

  const prepProducts = useMemo(() => {
    return state.products
      .map((p) => {
        const wh = resolveProductWarehouse(p, warehouses);
        const whId = warehouseFilter !== 'all' ? warehouseFilter : wh?.id ?? '';
        const targetWh = warehouses.find((w) => w.id === whId) ?? wh;
        const locKey = targetWh ? makeLocationKey(targetWh.id) : '';
        const qty =
          locKey && p.locationStock && Object.prototype.hasOwnProperty.call(p.locationStock, locKey)
            ? p.locationStock[locKey]
            : p.stock;
        const unitCost =
          valuationReport.rows.find((r) => r.productId === p.id)?.unitCosts[activeMethod] ??
          p.purchasePrice;
        return {
          product: p,
          warehouse: targetWh,
          branch: targetWh?.branchId
            ? branches.find((b) => b.id === targetWh.branchId)
            : undefined,
          qty,
          unitCost,
          value: Math.round(qty * unitCost),
        };
      })
      .filter((row) => {
        if (branchFilter !== 'all' && row.branch?.id !== branchFilter) return false;
        if (warehouseFilter !== 'all' && row.warehouse?.id !== warehouseFilter) return false;
        return true;
      });
  }, [state.products, warehouses, branches, branchFilter, warehouseFilter, valuationReport, activeMethod]);

  const stkDraftPayload = useMemo(
    () => ({ stkTitle, stkDate, stkWarehouseId, stkCounter, stkSupervisor, stkNotes }),
    [stkTitle, stkDate, stkWarehouseId, stkCounter, stkSupervisor, stkNotes]
  );

  const { clearSavedDraft: clearStkDraft } = useFormCrashDraft<typeof stkDraftPayload>({
    formId: 'stocktaking_session_form',
    view: 'stocktaking',
    label: 'فرم شروع انبارگردانی',
    summary: stkTitle.trim() || undefined,
    isDirty: newStkOpen && (stkTitle.trim().length > 0 || stkCounter.trim().length > 0 || stkSupervisor.trim().length > 0 || stkNotes.trim().length > 0),
    data: stkDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setStkTitle(d.stkTitle || '');
      setStkDate(d.stkDate || todayISODate());
      setStkWarehouseId(d.stkWarehouseId || '');
      setStkCounter(d.stkCounter || '');
      setStkSupervisor(d.stkSupervisor || '');
      setStkNotes(d.stkNotes || '');
      setSubTab('stocktaking');
      setNewStkOpen(true);
    },
  });

  const voucherDraftPayload = useMemo(
    () => ({ vKind, vDate, vWarehouseId, vReference, vNotes, vAttachments, vLines }),
    [vKind, vDate, vWarehouseId, vReference, vNotes, vAttachments, vLines]
  );

  const { clearSavedDraft: clearInvVoucherDraft } = useFormCrashDraft<typeof voucherDraftPayload>({
    formId: 'inventory_voucher_form',
    view: 'stocktaking',
    label: 'فرم رسید/حواله انبار',
    summary: vReference.trim() || (vLines.length > 0 ? `${toPersianDigits(vLines.length)} قلم کالا` : undefined),
    isDirty: newVoucherOpen && (vReference.trim().length > 0 || vNotes.trim().length > 0 || vLines.some((l) => Number(l.unitCost) > 0 || Number(l.quantity) > 1)),
    data: voucherDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (d.vKind) setVKind(d.vKind);
      setVDate(d.vDate || todayISODate());
      setVWarehouseId(d.vWarehouseId || '');
      setVReference(d.vReference || '');
      setVNotes(d.vNotes || '');
      setVAttachments(Array.isArray(d.vAttachments) ? d.vAttachments : []);
      if (Array.isArray(d.vLines) && d.vLines.length > 0) setVLines(d.vLines);
      setSubTab('vouchers');
      setNewVoucherOpen(true);
    },
  });

  const handleCreateSession = () => {
    const res = createStocktakingSession({
      title: stkTitle,
      date: stkDate,
      warehouseId: stkWarehouseId || warehouses[0]?.id || '',
      counterName: stkCounter,
      supervisorName: stkSupervisor,
      notes: stkNotes,
    });
    if (res.ok && res.session) {
      clearStkDraft();
      setActiveSessionId(res.session.id);
      setNewStkOpen(false);
      setStkTitle('');
      setStkCounter('');
      setStkSupervisor('');
      setStkNotes('');
    } else {
      notify(res.error ?? 'خطا در ایجاد جلسه انبارگردانی', 'error');
    }
  };

  const handleCountChange = (sessionId: string, productId: string, rawVal: string) => {
    const s = sessions.find((x) => x.id === sessionId);
    if (!s || s.status === 'reconciled' || s.status === 'closed') return;
    const num = rawVal.trim() === '' ? null : Math.max(0, Number(rawVal));
    if (num !== null && Number.isNaN(num)) return;
    updateStocktakingSession(sessionId, {
      lines: s.lines.map((ln) => (ln.productId === productId ? { ...ln, countedQty: num } : ln)),
    });
  };

  const handleCreateVoucher = () => {
    const items = vLines
      .filter((l) => l.productId && Number(l.quantity) > 0)
      .map((l) => ({
        productId: l.productId,
        quantity: Number(l.quantity),
        unitCost: Number(l.unitCost) > 0 ? Number(l.unitCost) : undefined,
      }));
    const res = createInventoryVoucher({
      kind: vKind,
      date: vDate,
      warehouseId: vWarehouseId || warehouses[0]?.id || '',
      items,
      reference: vReference,
      notes: vNotes,
      attachments: vAttachments,
    });
    if (res.ok) {
      clearInvVoucherDraft();
      setNewVoucherOpen(false);
      setVReference('');
      setVNotes('');
      setVAttachments([]);
      setVLines([{ productId: state.products[0]?.id ?? '', quantity: '1', unitCost: '' }]);
    } else {
      notify(res.error ?? 'خطا در ثبت حواله', 'error');
    }
  };

  const handleSelectValuationMethod = (method: InventoryValuationMethod) => {
    updateSettings({
      inventoryConfig: {
        ...(state.settings.inventoryConfig ?? {
          autoSyncValuationCost: false,
          requireStocktakeApproval: true,
        }),
        valuationMethod: method,
      },
    });
    notify(`روش قیمت‌گذاری انبار به «${VALUATION_METHOD_META[method].shortLabel}» تغییر یافت.`);
  };

  const handleExportPrepCsv = () => {
    const header = ['کد کالا', 'نام کالا', 'شعبه', 'انبار', 'لاین/قفسه', 'واحد', 'موجودی سیستمی', 'بهای واحد', 'ارزش موجودی', 'مقدار شمارش'];
    const rows = prepProducts.map((r) => [
      r.product.sku,
      r.product.name,
      r.branch?.name ?? 'اصلی',
      r.warehouse?.name ?? 'مرکزی',
      [r.product.aisleNumber, r.product.shelfNumber].filter(Boolean).join('-') || '-',
      r.product.unit,
      r.qty,
      r.unitCost,
      r.value,
      '',
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((row) => row.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stocktake-prep-${todayISODate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify('فایل آماده‌سازی انبارگردانی (CSV اکسل) دانلود شد.');
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar & Branch/Warehouse Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              سیستم جامع انبارگردانی، حواله‌های کالا و قیمت‌گذاری انبار
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              روش قیمت‌گذاری فعال: <strong className="text-teal-800">{VALUATION_METHOD_META[activeMethod].label}</strong>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('labels_studio')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                <Printer className="w-3.5 h-3.5 text-teal-700" />
                <span>چاپ تگ انبارگردانی و لیبل</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setNewVoucherOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>ثبت حواله جدید</span>
            </button>
            <button
              type="button"
              onClick={() => setNewStkOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>ایجاد جلسه انبارگردانی</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                ['stocktaking', 'جلسات انبارگردانی', ClipboardList],
                ['vouchers', 'اسناد و حواله‌های کالا', PackageCheck],
                ['valuation', 'روش‌های قیمت‌گذاری', Scale],
                ['prep_reports', 'آماده‌سازی و گزارش انبار/شعبه', Warehouse],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                  subTab === id
                    ? 'bg-white text-teal-800 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setWarehouseFilter('all');
              }}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              aria-label="فیلتر شعبه"
            >
              <option value="all">همه شعبه‌ها</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  شعبه: {b.name}
                </option>
              ))}
            </select>
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              aria-label="فیلتر انبار"
            >
              <option value="all">همه انبارها</option>
              {filteredWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  انبار: {w.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* TAB 1: STOCKTAKING SESSIONS */}
      {subTab === 'stocktaking' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-700">
              جلسات انبارگردانی ({formatNumber(filteredSessions.length)})
            </div>
            {filteredSessions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                هنوز جلسه انبارگردانی ثبت نشده است. با دکمه «ایجاد جلسه انبارگردانی» اولین جلسه را شروع کنید.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {filteredSessions.map((s) => {
                  const selected = activeSession?.id === s.id;
                  const countedCount = s.lines.filter((l) => l.countedQty !== null).length;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setActiveSessionId(s.id)}
                      className={`w-full text-right p-4 transition-colors ${
                        selected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {s.sessionNumber} — {s.title}
                        </span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            s.status === 'reconciled' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {s.status === 'reconciled' ? 'تعدیل‌شده' : 'در حال شمارش'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                        {s.warehouseName} · {formatJalaliDate(s.date)} · شمارش {formatNumber(countedCount)} از{' '}
                        {formatNumber(s.lines.length)}
                      </div>
                      {(s.surplusQtyTotal > 0 || s.shortageQtyTotal > 0) && (
                        <div className="text-[11px] mt-1 tabular-nums flex items-center gap-3">
                          <span className="text-emerald-700">اضافی: +{formatNumber(s.surplusQtyTotal)}</span>
                          <span className="text-rose-700">کسری: -{formatNumber(s.shortageQtyTotal)}</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            {!activeSession ? (
              <div className="p-10 text-center text-xs text-slate-500">
                یک جلسه انبارگردانی را از فهرست انتخاب کنید یا جلسه جدید بسازید.
              </div>
            ) : (
              <div>
                <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {activeSession.sessionNumber} · {activeSession.title}
                    </h3>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      انبار: {activeSession.warehouseName}
                      {activeSession.branchName ? ` (شعبه ${activeSession.branchName})` : ''} · تاریخ:{' '}
                      {formatJalaliDate(activeSession.date)} · روش قیمت‌گذاری:{' '}
                      {VALUATION_METHOD_META[activeSession.valuationMethod].shortLabel}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {activeSession.status !== 'reconciled' && (
                      <button
                        type="button"
                        onClick={() => {
                          const res = reconcileStocktakingSession(activeSession.id);
                          if (!res.ok) notify(res.error ?? 'خطا در نهایی‌سازی', 'error');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>تأیید نهایی و صدور حواله تعدیل</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>چاپ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        deleteStocktakingSession(activeSession.id);
                        setActiveSessionId(null);
                      }}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                      title="حذف جلسه"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200 bg-slate-50/70 text-xs tabular-nums">
                  <div className="p-3">
                    <div className="text-slate-500">تعداد تگ‌ها</div>
                    <div className="font-bold text-slate-900 mt-0.5">{formatNumber(activeSession.lines.length)}</div>
                  </div>
                  <div className="p-3">
                    <div className="text-slate-500">اضافی شمارش</div>
                    <div className="font-bold text-emerald-700 mt-0.5">
                      +{formatNumber(activeSession.surplusQtyTotal)} ({formatToman(activeSession.surplusValueTotal)})
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-slate-500">کسری شمارش</div>
                    <div className="font-bold text-rose-700 mt-0.5">
                      -{formatNumber(activeSession.shortageQtyTotal)} ({formatToman(activeSession.shortageValueTotal)})
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-slate-500">سند تعدیل</div>
                    <div className="font-bold text-teal-800 mt-0.5">
                      {activeSession.journalVoucherNumber ?? 'صادر نشده'}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2.5 px-3 whitespace-nowrap">شماره تگ</th>
                        <th className="py-2.5 px-3">کالا / کد</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">قفسه</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">موجودی سیستم</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">شمارش واقعی</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">مغایرت</th>
                        <th className="py-2.5 px-3 text-left whitespace-nowrap">ارزش مغایرت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 tabular-nums">
                      {activeSession.lines.map((ln) => (
                        <tr key={ln.productId} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {toPersianDigits(ln.tagNumber)}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-semibold text-slate-900">{ln.productName}</div>
                            <div className="text-[11px] text-slate-400">{ln.sku}</div>
                          </td>
                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                            {[ln.aisle, ln.shelf].filter(Boolean).join(' / ') || '—'}
                          </td>
                          <td className="py-2 px-3 text-center font-medium text-slate-800">
                            {formatNumber(ln.systemQty)} {ln.unit}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              disabled={activeSession.status === 'reconciled'}
                              value={ln.countedQty ?? ''}
                              onChange={(e) =>
                                handleCountChange(activeSession.id, ln.productId, e.target.value)
                              }
                              placeholder="وارد کنید"
                              className="w-24 px-2 py-1 text-center text-xs bg-white border border-slate-300 rounded-md focus:border-teal-700 focus:outline-none disabled:bg-slate-100"
                            />
                          </td>
                          <td
                            className={`py-2 px-3 text-center font-bold ${
                              ln.countedQty === null
                                ? 'text-slate-300'
                                : ln.varianceQty > 0
                                  ? 'text-emerald-700'
                                  : ln.varianceQty < 0
                                    ? 'text-rose-700'
                                    : 'text-slate-500'
                            }`}
                          >
                            {ln.countedQty === null
                              ? '—'
                              : ln.varianceQty > 0
                                ? `+${formatNumber(ln.varianceQty)}`
                                : formatNumber(ln.varianceQty)}
                          </td>
                          <td className="py-2 px-3 text-left font-semibold whitespace-nowrap">
                            {ln.countedQty === null ? '—' : formatToman(ln.varianceValue)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="p-4 border-t border-slate-200 bg-slate-50/40">
                  <AttachmentManager
                    compact
                    title="پیوست صورتجلسه و تصاویر انبارگردانی"
                    attachments={activeSession.attachments ?? []}
                    onChange={(next) => updateStocktakingSession(activeSession.id, { attachments: next })}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: INVENTORY VOUCHERS */}
      {subTab === 'vouchers' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                اسناد و حواله‌های کالا ({formatNumber(filteredVouchers.length)})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                شامل رسید ورود، حواله خروج، ضایعات، تعدیل انبارگردانی، مصرف تولید و برگشتی‌ها
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNewVoucherOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>صدور حواله جدید</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-3 whitespace-nowrap">شماره حواله</th>
                  <th className="py-3 px-3 whitespace-nowrap">نوع سند / حواله</th>
                  <th className="py-3 px-3 whitespace-nowrap">انبار</th>
                  <th className="py-3 px-3 whitespace-nowrap">تاریخ</th>
                  <th className="py-3 px-3">اقلام</th>
                  <th className="py-3 px-3 text-left whitespace-nowrap">ارزش کل</th>
                  <th className="py-3 px-3 whitespace-nowrap">سند حسابداری</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {filteredVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400">
                      هنوز سند یا حواله‌ای ثبت نشده است.
                    </td>
                  </tr>
                ) : (
                  filteredVouchers.map((v) => {
                    const meta = INVENTORY_VOUCHER_KIND_META[v.kind];
                    return (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-3 font-bold text-slate-900 whitespace-nowrap">
                          {v.voucherNumber}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              meta.direction === 'in' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-700 whitespace-nowrap">{v.warehouseName}</td>
                        <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                          {formatJalaliDate(v.date)}
                        </td>
                        <td className="py-3 px-3 text-slate-700 max-w-xs truncate">
                          {v.items.map((it) => `${it.productName} ×${formatNumber(it.quantity)}`).join('، ')}
                        </td>
                        <td className="py-3 px-3 text-left font-bold text-slate-900 whitespace-nowrap">
                          {formatToman(v.totalValue)}
                        </td>
                        <td className="py-3 px-3 text-teal-800 whitespace-nowrap">
                          {v.journalVoucherNumber ?? '—'}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => deleteInventoryVoucher(v.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded"
                            title="حذف و برگشت موجودی"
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

      {/* TAB 3: VALUATION METHODS */}
      {subTab === 'valuation' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
            {(Object.keys(VALUATION_METHOD_META) as InventoryValuationMethod[]).map((method) => {
              const meta = VALUATION_METHOD_META[method];
              const isActive = activeMethod === method;
              return (
                <button
                  key={method}
                  type="button"
                  onClick={() => handleSelectValuationMethod(method)}
                  className={`text-right p-4 rounded-xl border transition-colors flex flex-col justify-between ${
                    isActive
                      ? 'bg-teal-50/70 border-teal-700'
                      : 'bg-white border-slate-200 hover:border-teal-400'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{meta.shortLabel}</span>
                      {isActive && (
                        <span className="text-[11px] font-bold text-teal-800">فعال</span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                      {meta.description}
                    </p>
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-slate-200/70 text-sm font-bold text-teal-900 tabular-nums">
                    {formatToman(valuationReport.totals[method])}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-bold text-slate-900">
              مقایسه بهای تمام‌شده کالاها در روش‌های مختلف قیمت‌گذاری
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-3">کالا</th>
                    <th className="py-3 px-3 text-center whitespace-nowrap">موجودی</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">میانگین موزون</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">میانگین متحرک</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">FIFO</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">LIFO</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">شناسایی ویژه</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 tabular-nums">
                  {valuationReport.rows.map((r) => (
                    <tr key={r.productId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{r.name}</div>
                        <div className="text-[11px] text-slate-400">{r.sku}</div>
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {formatNumber(r.stock)} {r.unit}
                      </td>
                      <td className={`py-2.5 px-3 text-left whitespace-nowrap ${activeMethod === 'weighted_avg' ? 'font-bold text-teal-800 bg-teal-50/40' : ''}`}>
                        {formatToman(r.unitCosts.weighted_avg)}
                      </td>
                      <td className={`py-2.5 px-3 text-left whitespace-nowrap ${activeMethod === 'moving_avg' ? 'font-bold text-teal-800 bg-teal-50/40' : ''}`}>
                        {formatToman(r.unitCosts.moving_avg)}
                      </td>
                      <td className={`py-2.5 px-3 text-left whitespace-nowrap ${activeMethod === 'fifo' ? 'font-bold text-teal-800 bg-teal-50/40' : ''}`}>
                        {formatToman(r.unitCosts.fifo)}
                      </td>
                      <td className={`py-2.5 px-3 text-left whitespace-nowrap ${activeMethod === 'lifo' ? 'font-bold text-teal-800 bg-teal-50/40' : ''}`}>
                        {formatToman(r.unitCosts.lifo)}
                      </td>
                      <td className={`py-2.5 px-3 text-left whitespace-nowrap ${activeMethod === 'specific_id' ? 'font-bold text-teal-800 bg-teal-50/40' : ''}`}>
                        {formatToman(r.unitCosts.specific_id)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: PREPARATION SHEETS & BRANCH/WAREHOUSE REPORT */}
      {subTab === 'prep_reports' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                گزارش آماده‌سازی انبارگردانی بر اساس انبار و شعبه
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                مجموع {formatNumber(prepProducts.length)} قلم کالا · ارزش کل:{' '}
                <strong className="text-teal-800">
                  {formatToman(prepProducts.reduce((s, r) => s + r.value, 0))}
                </strong>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 no-print">
              <button
                type="button"
                onClick={handleExportPrepCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>خروجی اکسل (CSV)</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>چاپ برگه شمارش</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-3 whitespace-nowrap">کد کالا</th>
                  <th className="py-3 px-3">نام کالا</th>
                  <th className="py-3 px-3 whitespace-nowrap">شعبه / انبار</th>
                  <th className="py-3 px-3 whitespace-nowrap">لاین و قفسه</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">موجودی دفتری</th>
                  <th className="py-3 px-3 text-left whitespace-nowrap">بهای واحد</th>
                  <th className="py-3 px-3 text-left whitespace-nowrap">ارزش کل</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">محل ثبت شمارش</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {prepProducts.map((r) => (
                  <tr key={r.product.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">{r.product.sku}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{r.product.name}</td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                      {r.branch?.name ? `${r.branch.name} / ` : ''}
                      {r.warehouse?.name ?? 'انبار مرکزی'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                      {[r.product.aisleNumber, r.product.shelfNumber].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-slate-900 whitespace-nowrap">
                      {formatNumber(r.qty)} {r.product.unit}
                    </td>
                    <td className="py-2.5 px-3 text-left whitespace-nowrap">{formatToman(r.unitCost)}</td>
                    <td className="py-2.5 px-3 text-left font-bold whitespace-nowrap">{formatToman(r.value)}</td>
                    <td className="py-2.5 px-3 text-center">
                      <span className="inline-block w-20 h-6 border border-dashed border-slate-300 rounded" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: New Stocktaking Session */}
      <Modal
        open={newStkOpen}
        onClose={() => setNewStkOpen(false)}
        title="ایجاد جلسه انبارگردانی جدید"
        size="md"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">عنوان جلسه</label>
            <input
              type="text"
              value={stkTitle}
              onChange={(e) => setStkTitle(e.target.value)}
              placeholder="مثال: انبارگردانی پایان فصل انبار مرکزی"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">انبار هدف</label>
              <select
                value={stkWarehouseId}
                onChange={(e) => setStkWarehouseId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">تاریخ شمارش</label>
              <JalaliDatePicker value={stkDate} onChange={setStkDate} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">شمارشگر</label>
              <input
                type="text"
                value={stkCounter}
                onChange={(e) => setStkCounter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">سرپرست انبارگردانی</label>
              <input
                type="text"
                value={stkSupervisor}
                onChange={(e) => setStkSupervisor(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">توضیحات</label>
            <textarea
              rows={2}
              value={stkNotes}
              onChange={(e) => setStkNotes(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNewStkOpen(false)}
              className="px-4 py-2 text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleCreateSession}
              className="px-4 py-2 font-bold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
            >
              شروع جلسه و صدور تگ‌ها
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal: New Inventory Voucher */}
      <Modal
        open={newVoucherOpen}
        onClose={() => setNewVoucherOpen(false)}
        title="ثبت سند / حواله کالای جدید"
        size="lg"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">نوع سند / حواله</label>
              <select
                value={vKind}
                onChange={(e) => setVKind(e.target.value as InventoryVoucherKind)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              >
                {(Object.keys(INVENTORY_VOUCHER_KIND_META) as InventoryVoucherKind[]).map((k) => (
                  <option key={k} value={k}>
                    {INVENTORY_VOUCHER_KIND_META[k].label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">انبار</label>
              <select
                value={vWarehouseId}
                onChange={(e) => setVWarehouseId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">تاریخ</label>
              <JalaliDatePicker value={vDate} onChange={setVDate} />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800">اقلام حواله</span>
              <button
                type="button"
                onClick={() =>
                  setVLines((prev) => [
                    ...prev,
                    { productId: state.products[0]?.id ?? '', quantity: '1', unitCost: '' },
                  ])
                }
                className="text-teal-700 font-semibold hover:underline"
              >
                + افزودن ردیف کالا
              </button>
            </div>
            {vLines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={ln.productId}
                  onChange={(e) =>
                    setVLines((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, productId: e.target.value } : x))
                    )
                  }
                  className="col-span-6 px-2.5 py-2 bg-white border border-slate-300 rounded-lg"
                >
                  {state.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0.01}
                  step="any"
                  value={ln.quantity}
                  onChange={(e) =>
                    setVLines((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x))
                    )
                  }
                  placeholder="تعداد"
                  className="col-span-2 px-2.5 py-2 border border-slate-300 rounded-lg text-center tabular-nums"
                />
                <input
                  type="number"
                  min={0}
                  value={ln.unitCost}
                  onChange={(e) =>
                    setVLines((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, unitCost: e.target.value } : x))
                    )
                  }
                  placeholder="فی خودکار"
                  className="col-span-3 px-2.5 py-2 border border-slate-300 rounded-lg text-center tabular-nums"
                />
                <button
                  type="button"
                  disabled={vLines.length === 1}
                  onClick={() => setVLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 flex justify-center p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={vReference}
              onChange={(e) => setVReference(e.target.value)}
              placeholder="شماره عطف / مرجع (اختیاری)"
              className="px-3 py-2 border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              value={vNotes}
              onChange={(e) => setVNotes(e.target.value)}
              placeholder="شرح حواله"
              className="px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <AttachmentManager
            compact
            title="پیوست تصویری / مدرک حواله"
            attachments={vAttachments}
            onChange={setVAttachments}
          />

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setNewVoucherOpen(false)}
              className="px-4 py-2 text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleCreateVoucher}
              className="px-4 py-2 font-bold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
            >
              ثبت حواله و سند خودکار
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
