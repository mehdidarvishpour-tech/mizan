import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Coffee,
  Printer,
  Receipt,
} from 'lucide-react';
import type { PrintStationRole, RestaurantOrderType } from '../types/store';
import { useStore } from '../context/StoreContext';
import { formatJalaliDate, formatToman, toPersianDigits } from '../utils/format';
import {
  CONNECTION_TYPE_META,
  dispatchPrintJob,
  filterItemsForStation,
  formatPrinterEndpoint,
  getPrinterForStation,
  getStationAssignment,
  PRINT_STATION_META,
  PRINTER_PAPER_META,
  resolvePrinterSettings,
} from '../utils/printers';
import type { OrderRevisionChange } from '../utils/restaurant';
import { Modal } from './Modal';

export interface KitchenSlipItem {
  uid: string;
  name: string;
  category?: string;
  unit: string;
  quantity: number;
  price: number;
  lineDiscount: number;
  note?: string;
}

export type SlipTabMode = 'kitchen' | 'cafe' | 'counter' | 'revision';

type RevisionTarget = 'all' | 'kitchen_counter' | 'kitchen' | 'cafe' | 'counter';

interface RestaurantKitchenSlipModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SlipTabMode;
  storeName: string;
  orderLabel: string;
  pickupNumber?: string;
  orderType: RestaurantOrderType;
  tableNumber?: number;
  guestCount?: number;
  waiterName?: string;
  customerName?: string;
  deliveryPhone?: string;
  deliveryAddress?: string;
  courierName?: string;
  orderDate: string;
  items: KitchenSlipItem[];
  orderNote?: string;
  totals?: {
    subtotal: number;
    discount: number;
    serviceFee: number;
    hourlyFee: number;
    packagingFee: number;
    deliveryFee: number;
    taxAmount: number;
    total: number;
  };
  pendingChanges?: OrderRevisionChange[];
  revisionNumber?: number;
  onMarkSent?: (mode: SlipTabMode) => void;
}

const CHANGE_BADGE_MAP: Record<
  OrderRevisionChange['type'],
  { label: string; cls: string }
> = {
  added: { label: 'جدید +', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
  removed: { label: 'حذف −', cls: 'bg-red-100 text-red-900 border-red-300' },
  qty_changed: { label: 'تغییر تعداد ±', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  note_changed: { label: 'تغییر توضیح', cls: 'bg-sky-100 text-sky-900 border-sky-300' },
  meta_changed: { label: 'جابجایی / تغییر', cls: 'bg-violet-100 text-violet-900 border-violet-300' },
};

const REVISION_TARGET_LABELS: Record<RevisionTarget, string> = {
  all: 'آشپزخانه، کافه و کانتر',
  kitchen_counter: 'آشپزخانه و کانتر',
  kitchen: 'فقط آشپزخانه',
  cafe: 'فقط کافه / بار',
  counter: 'فقط کانتر',
};

export const RestaurantKitchenSlipModal: React.FC<RestaurantKitchenSlipModalProps> = ({
  open,
  onClose,
  initialTab = 'kitchen',
  storeName,
  orderLabel,
  pickupNumber,
  orderType,
  tableNumber,
  guestCount,
  waiterName,
  customerName,
  deliveryPhone,
  deliveryAddress,
  courierName,
  orderDate,
  items,
  orderNote,
  totals,
  pendingChanges = [],
  revisionNumber = 1,
  onMarkSent,
}) => {
  const { state, notify } = useStore();
  const [tab, setTab] = useState<SlipTabMode>(initialTab);
  const [revisionTarget, setRevisionTarget] = useState<RevisionTarget>('all');
  const [overridePrinterId, setOverridePrinterId] = useState<string>('');
  const [showAllItems, setShowAllItems] = useState(false);

  const printerSettings = useMemo(
    () => resolvePrinterSettings(state.settings),
    [state.settings]
  );

  // Map current tab to its logical print station role
  const effectiveStation: PrintStationRole = useMemo(() => {
    if (tab === 'cafe') return 'cafe';
    if (tab === 'counter') return 'counter';
    if (tab === 'revision') {
      if (revisionTarget === 'cafe') return 'cafe';
      if (revisionTarget === 'counter') return 'counter';
      return 'kitchen';
    }
    return 'kitchen';
  }, [tab, revisionTarget]);

  const stationAssignment = useMemo(
    () => getStationAssignment(state.settings, effectiveStation),
    [state.settings, effectiveStation]
  );

  const defaultStationPrinter = useMemo(
    () => getPrinterForStation(state.settings, effectiveStation),
    [state.settings, effectiveStation]
  );

  const activePrinter = useMemo(() => {
    if (overridePrinterId) {
      return printerSettings.printers.find((p) => p.id === overridePrinterId) ?? defaultStationPrinter;
    }
    return defaultStationPrinter;
  }, [overridePrinterId, printerSettings.printers, defaultStationPrinter]);

  useEffect(() => {
    if (!open) return;
    if (initialTab === 'revision' && pendingChanges.length > 0) {
      setTab('revision');
    } else {
      setTab(initialTab);
    }
    setOverridePrinterId('');
    setShowAllItems(false);
  }, [open, initialTab, pendingChanges.length]);

  useEffect(() => {
    setOverridePrinterId('');
    setShowAllItems(false);
  }, [tab, revisionTarget]);

  const filteredResult = useMemo(
    () => filterItemsForStation(items, tab === 'revision' ? 'counter' : effectiveStation, state.settings),
    [items, tab, effectiveStation, state.settings]
  );

  const visibleItems =
    showAllItems || tab === 'revision' || tab === 'counter' ? items : filteredResult.items;

  const showPrices =
    tab === 'counter'
      ? stationAssignment.showPrices !== false
      : tab === 'kitchen' || tab === 'cafe'
        ? Boolean(stationAssignment.showPrices)
        : false;

  const nowTime = new Date();
  const formattedTime = `${String(nowTime.getHours()).padStart(2, '0')}:${String(
    nowTime.getMinutes()
  ).padStart(2, '0')}`;
  const totalQty = visibleItems.reduce((sum, i) => sum + i.quantity, 0);

  const orderTypeTitle =
    orderType === 'dine_in'
      ? `سرو در سالن — میز ${toPersianDigits(tableNumber ?? 1)}`
      : orderType === 'takeaway'
        ? 'سفارش بیرون‌بر'
        : 'سفارش پیک / دلیوری';

  const paperSize = activePrinter?.paperSize ?? 'roll_80mm';
  const slipMaxWidthCls =
    paperSize === 'roll_58mm'
      ? 'max-w-[235px]'
      : paperSize === 'roll_80mm'
        ? 'max-w-[330px]'
        : paperSize === 'a5'
          ? 'max-w-[490px]'
          : 'max-w-[640px]';

  const handlePrintAndMark = async () => {
    const res = await dispatchPrintJob({
      elementId: 'printable-kitchen-slip',
      printer: activePrinter,
      fallbackPaperSize: paperSize,
      station: effectiveStation,
      copies: stationAssignment.copies,
      title: `${orderLabel} — ${PRINT_STATION_META[effectiveStation].shortLabel}`,
      payload: {
        orderLabel,
        pickupNumber,
        tab,
        revisionTarget: tab === 'revision' ? revisionTarget : undefined,
        items: visibleItems,
        orderNote,
      },
    });
    notify(
      res.message,
      res.status === 'bridge_sent'
        ? 'success'
        : res.status === 'bridge_failed_fallback'
          ? 'error'
          : 'info'
    );
    if (onMarkSent) onMarkSent(tab);
  };

  const handleMarkOnly = () => {
    if (onMarkSent) onMarkSent(tab);
    onClose();
  };

  const slipHeading =
    tab === 'kitchen'
      ? 'فیش آماده‌سازی آشپزخانه'
      : tab === 'cafe'
        ? 'فیش اختصاصی کافه و بار'
        : tab === 'counter'
          ? 'فیش کانتر و تحویل سفارش'
          : `فاکتور اصلاحی شماره ${toPersianDigits(revisionNumber)}`;

  const printBtnLabel = activePrinter
    ? `چاپ در ${activePrinter.name}`
    : tab === 'kitchen'
      ? 'چاپ فیش آشپزخانه'
      : tab === 'cafe'
        ? 'چاپ فیش کافه'
        : tab === 'counter'
          ? 'چاپ فیش کانتر'
          : 'چاپ فاکتور اصلاحی';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="ارسال و چاپ فیش آشپزخانه، کافه، کانتر و اصلاحیه"
      subtitle="مسیریابی خودکار هر بخش به چاپگر تعریف‌شده در تنظیمات پرینترها"
      size="lg"
    >
      <div className="space-y-3.5">
        {/* Slip Type Tabs */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-slate-100 p-1 rounded-xl">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setTab('kitchen')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                tab === 'kitchen'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ChefHat className="w-3.5 h-3.5" />
              <span>فیش آشپزخانه</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('cafe')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                tab === 'cafe'
                  ? 'bg-white text-indigo-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Coffee className="w-3.5 h-3.5" />
              <span>فیش کافه</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('counter')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                tab === 'counter'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>فیش کانتر</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('revision')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                tab === 'revision'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : pendingChanges.length > 0
                    ? 'text-amber-800 bg-amber-50 hover:bg-amber-100'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>فاکتور اصلاحی</span>
              {pendingChanges.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-bold rounded tabular-nums ${
                    tab === 'revision' ? 'bg-white/25 text-white' : 'bg-amber-200 text-amber-900'
                  }`}
                >
                  {toPersianDigits(pendingChanges.length)}
                </span>
              )}
            </button>
          </div>

          {tab === 'revision' && (
            <select
              value={revisionTarget}
              onChange={(e) => setRevisionTarget(e.target.value as RevisionTarget)}
              className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded-lg"
            >
              {(Object.keys(REVISION_TARGET_LABELS) as RevisionTarget[]).map((k) => (
                <option key={k} value={k}>
                  مقصد: {REVISION_TARGET_LABELS[k]}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Assigned Printer Selector Strip */}
        <div className="no-print bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <Printer className="w-4 h-4 text-teal-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-800 truncate">
                پرینتر بخش {PRINT_STATION_META[effectiveStation].shortLabel}:{' '}
                {activePrinter ? (
                  <span className="text-teal-800">{activePrinter.name}</span>
                ) : (
                  <span className="text-amber-700">تعیین نشده (پرینتر پیش‌فرض سیستم)</span>
                )}
              </div>
              {activePrinter && (
                <div className="text-[10px] text-slate-500 tabular-nums flex flex-wrap items-center gap-2">
                  <span>{CONNECTION_TYPE_META[activePrinter.connectionType].label}</span>
                  {activePrinter.connectionType === 'network_lan' && activePrinter.ipAddress && (
                    <span dir="ltr" className="font-mono">
                      {activePrinter.ipAddress}:{activePrinter.port ?? 9100}
                    </span>
                  )}
                  <span>· کاغذ {PRINTER_PAPER_META[activePrinter.paperSize].shortLabel}</span>
                  <span>· {toPersianDigits(stationAssignment.copies || activePrinter.copies)} نسخه</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {filteredResult.isFiltered && (tab === 'kitchen' || tab === 'cafe') && (
              <button
                type="button"
                onClick={() => setShowAllItems((v) => !v)}
                className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
              >
                {showAllItems
                  ? `فقط اقلام ${PRINT_STATION_META[effectiveStation].shortLabel}`
                  : `نمایش همه (${toPersianDigits(items.length)} قلم)`}
              </button>
            )}
            <select
              value={overridePrinterId || activePrinter?.id || ''}
              onChange={(e) => setOverridePrinterId(e.target.value)}
              className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-lg"
            >
              <option value="">پرینتر پیش‌فرض مرورگر</option>
              {printerSettings.printers
                .filter((p) => p.isActive)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({PRINTER_PAPER_META[p.paperSize].shortLabel} · {formatPrinterEndpoint(p)})
                  </option>
                ))}
            </select>
          </div>
        </div>

        {/* Thermal Receipt Preview */}
        <div className="bg-slate-100/80 border border-slate-200 rounded-xl p-4 overflow-x-auto">
          <div
            id="printable-kitchen-slip"
            className={`mx-auto w-full ${slipMaxWidthCls} bg-white border border-slate-300 rounded-md p-4 text-slate-900 space-y-3`}
          >
            {/* Header */}
            <div className="text-center pb-2.5 border-b-2 border-dashed border-slate-500 space-y-1">
              <div className="text-xs font-bold text-slate-700">{storeName}</div>
              <div className="text-base font-extrabold tracking-tight text-slate-900">
                {slipHeading}
              </div>
              {tab === 'revision' && (
                <div className="text-[11px] font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded py-0.5 px-2 inline-block">
                  ارسال به: {REVISION_TARGET_LABELS[revisionTarget]}
                </div>
              )}
              <div>
                <span className="inline-block px-3 py-1 bg-slate-900 text-white text-xs font-bold rounded">
                  {orderTypeTitle}
                </span>
              </div>
              {pickupNumber && (
                <div className="pt-1 text-lg font-extrabold tracking-wider tabular-nums text-slate-900">
                  نوبت تحویل: {pickupNumber}
                </div>
              )}
            </div>

            {/* Meta Grid */}
            <div className="grid grid-cols-2 gap-y-1 text-[11px] pb-2 border-b border-dashed border-slate-400 tabular-nums">
              <div>
                <span className="text-slate-500">شناسه سفارش: </span>
                <span className="font-bold">{orderLabel}</span>
              </div>
              <div className="text-left">
                <span className="text-slate-500">ساعت: </span>
                <span className="font-bold">{toPersianDigits(formattedTime)}</span>
              </div>
              <div>
                <span className="text-slate-500">تاریخ: </span>
                <span className="font-semibold">{formatJalaliDate(orderDate)}</span>
              </div>
              <div className="text-left">
                <span className="text-slate-500">جمع تعداد: </span>
                <span className="font-bold">{toPersianDigits(totalQty)}</span>
              </div>
              {orderType === 'dine_in' && guestCount && guestCount > 0 && (
                <div>
                  <span className="text-slate-500">نفرات: </span>
                  <span className="font-bold">{toPersianDigits(guestCount)} نفر</span>
                </div>
              )}
              {waiterName?.trim() && (
                <div className="text-left">
                  <span className="text-slate-500">سفارش‌گیر: </span>
                  <span className="font-semibold">{waiterName.trim()}</span>
                </div>
              )}
            </div>

            {/* Revision Changes Diff Section */}
            {tab === 'revision' && (
              <div className="space-y-2 pb-2 border-b-2 border-dashed border-slate-500">
                <div className="text-xs font-extrabold text-slate-900">
                  شرح تغییرات نسبت به نسخه قبلی:
                </div>
                {pendingChanges.length === 0 ? (
                  <div className="text-xs text-slate-500 text-center py-4 bg-slate-50 border border-dashed border-slate-300 rounded">
                    تغییر جدیدی نسبت به آخرین ارسال ثبت نشده است.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {pendingChanges.map((ch, idx) => {
                      const badge = CHANGE_BADGE_MAP[ch.type];
                      return (
                        <div
                          key={`${ch.type}-${ch.productName}-${idx}`}
                          className={`p-2 rounded border text-xs space-y-0.5 ${badge.cls}`}
                        >
                          <div className="text-[10px] font-extrabold">{badge.label}</div>
                          <div className="font-bold leading-5">{ch.summary}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Items List */}
            {visibleItems.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded bg-slate-50">
                در این سفارش آیتمی متعلق به بخش {PRINT_STATION_META[effectiveStation].shortLabel} وجود ندارد.
              </div>
            ) : (
              <div className="divide-y divide-dotted divide-slate-300">
                {tab === 'revision' && (
                  <div className="text-[11px] font-bold text-slate-600 pb-1">
                    لیست کامل نهایی سفارش پس از اصلاح:
                  </div>
                )}
                {visibleItems.map((item, idx) => (
                  <div key={item.uid} className="py-2 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-sm font-extrabold text-slate-900 leading-5">
                        {toPersianDigits(idx + 1)}. {item.name}
                      </div>
                      <div className="text-sm font-extrabold bg-slate-100 border border-slate-300 px-2 py-0.5 rounded tabular-nums shrink-0">
                        ×{toPersianDigits(item.quantity)}
                      </div>
                    </div>
                    {showPrices && (
                      <div className="text-[11px] text-slate-600 tabular-nums flex justify-between">
                        <span>
                          فی: {formatToman(item.price).replace(' تومان', '')}
                          {item.lineDiscount > 0
                            ? ` (تخفیف: ${formatToman(item.lineDiscount).replace(' تومان', '')})`
                            : ''}
                        </span>
                        <span className="font-bold text-slate-900">
                          {formatToman(
                            Math.max(0, item.price * item.quantity - Math.max(0, item.lineDiscount))
                          )}
                        </span>
                      </div>
                    )}
                    {item.note?.trim() && (
                      <div className="text-xs font-bold text-slate-800 bg-slate-50 border-r-2 border-slate-900 pr-2 py-1">
                        توجه: {item.note.trim()}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Counter Totals */}
            {tab === 'counter' && showPrices && totals && (
              <div className="pt-2 border-t-2 border-dashed border-slate-500 space-y-1 text-[11px] tabular-nums">
                <div className="flex justify-between">
                  <span>جمع اقلام:</span>
                  <span>{formatToman(totals.subtotal)}</span>
                </div>
                {totals.discount > 0 && (
                  <div className="flex justify-between">
                    <span>تخفیف:</span>
                    <span>{formatToman(totals.discount)}-</span>
                  </div>
                )}
                {totals.serviceFee > 0 && (
                  <div className="flex justify-between">
                    <span>حق سرویس:</span>
                    <span>{formatToman(totals.serviceFee)}</span>
                  </div>
                )}
                {totals.hourlyFee > 0 && (
                  <div className="flex justify-between">
                    <span>هزینه ساعت اضافه:</span>
                    <span>{formatToman(totals.hourlyFee)}</span>
                  </div>
                )}
                {totals.packagingFee > 0 && (
                  <div className="flex justify-between">
                    <span>بسته‌بندی:</span>
                    <span>{formatToman(totals.packagingFee)}</span>
                  </div>
                )}
                {totals.deliveryFee > 0 && (
                  <div className="flex justify-between">
                    <span>هزینه پیک:</span>
                    <span>{formatToman(totals.deliveryFee)}</span>
                  </div>
                )}
                {totals.taxAmount > 0 && (
                  <div className="flex justify-between">
                    <span>مالیات:</span>
                    <span>{formatToman(totals.taxAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-1.5 border-t border-slate-900 text-xs font-extrabold">
                  <span>جمع قابل پرداخت:</span>
                  <span>{formatToman(totals.total)}</span>
                </div>
              </div>
            )}

            {/* Delivery / Customer Note Block */}
            {(customerName?.trim() ||
              deliveryPhone?.trim() ||
              deliveryAddress?.trim() ||
              courierName?.trim() ||
              orderNote?.trim()) && (
              <div className="pt-2.5 border-t-2 border-dashed border-slate-500 space-y-1 text-[11px]">
                {customerName?.trim() && (
                  <div>
                    <span className="text-slate-500">مشتری: </span>
                    <span className="font-bold">{customerName.trim()}</span>
                  </div>
                )}
                {orderType === 'delivery' && deliveryPhone?.trim() && (
                  <div className="tabular-nums">
                    <span className="text-slate-500">تلفن تحویل: </span>
                    <span className="font-bold">{toPersianDigits(deliveryPhone.trim())}</span>
                  </div>
                )}
                {orderType === 'delivery' && deliveryAddress?.trim() && (
                  <div>
                    <span className="text-slate-500">نشانی: </span>
                    <span className="font-semibold">{deliveryAddress.trim()}</span>
                  </div>
                )}
                {orderType === 'delivery' && courierName?.trim() && (
                  <div>
                    <span className="text-slate-500">پیک: </span>
                    <span className="font-semibold">{courierName.trim()}</span>
                  </div>
                )}
                {orderNote?.trim() && (
                  <div className="p-2 bg-slate-100 border border-slate-300 rounded font-bold text-slate-900">
                    یادداشت سفارش: {orderNote.trim()}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 no-print">
          <div>
            {onMarkSent && (
              <button
                type="button"
                onClick={handleMarkOnly}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {tab === 'revision'
                    ? 'ثبت ارسال اصلاحیه (بدون چاپ)'
                    : 'علامت‌گذاری به‌عنوان ارسال‌شده'}
                </span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              بستن
            </button>
            <button
              type="button"
              onClick={() => void handlePrintAndMark()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>{printBtnLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
