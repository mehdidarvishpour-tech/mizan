import React, { useMemo, useState } from 'react';
import {
  BellRing,
  Bike,
  CalendarClock,
  CheckCircle2,
  Copy,
  Maximize2,
  Minimize2,
  PhoneCall,
  PhoneIncoming,
  Plus,
  ShoppingBag,
  Trash2,
  UserPlus,
  Volume2,
} from 'lucide-react';
import type { Contact, Invoice, RestaurantOrderType } from '../types/store';
import { formatJalaliDate, formatToman, todayISODate, toPersianDigits } from '../utils/format';
import {
  announcePickupOrderSpeech,
  normalizePhoneKey,
  playCalloutChime,
  type CallerIdLogEntry,
  type RestaurantPickupOrder,
  type RestaurantReservation,
} from '../utils/restaurant';
import { copyTextSafely } from '../utils/printAndShare';
import { JalaliDatePicker } from './JalaliDatePicker';
import { Modal } from './Modal';

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. مدیریت رزرو میز (Table Reservations Modal)
 * ═══════════════════════════════════════════════════════════════════════════ */
interface ReservationsModalProps {
  open: boolean;
  onClose: () => void;
  tableCount: number;
  reservations: RestaurantReservation[];
  onAdd: (data: Omit<RestaurantReservation, 'id' | 'status' | 'createdAt'>) => void;
  onCancel: (id: string) => void;
  onSeat: (res: RestaurantReservation) => void;
  prefillCustomer?: { name: string; phone: string };
}

export const ReservationsModal: React.FC<ReservationsModalProps> = ({
  open,
  onClose,
  tableCount,
  reservations,
  onAdd,
  onCancel,
  onSeat,
  prefillCustomer,
}) => {
  const [tableNumber, setTableNumber] = useState(1);
  const [customerName, setCustomerName] = useState(prefillCustomer?.name ?? '');
  const [phone, setPhone] = useState(prefillCustomer?.phone ?? '');
  const [guestCount, setGuestCount] = useState(2);
  const [date, setDate] = useState(todayISODate());
  const [time, setTime] = useState('20:30');
  const [depositAmount, setDepositAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [filterStatus, setFilterStatus] = useState<'active' | 'all'>('active');
  const [error, setError] = useState('');

  React.useEffect(() => {
    if (open && prefillCustomer) {
      setCustomerName(prefillCustomer.name);
      setPhone(prefillCustomer.phone);
    }
  }, [open, prefillCustomer]);

  const filtered = useMemo(() => {
    const list =
      filterStatus === 'active'
        ? reservations.filter((r) => r.status === 'pending')
        : reservations;
    return [...list].sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  }, [reservations, filterStatus]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!customerName.trim()) {
      setError('نام رزروکننده را وارد کنید.');
      return;
    }
    onAdd({
      tableNumber,
      customerName: customerName.trim(),
      phone: phone.trim(),
      guestCount: Math.max(1, guestCount),
      date,
      time: time || '20:00',
      depositAmount: Math.max(0, Math.round(Number(depositAmount) || 0)),
      notes: notes.trim() || undefined,
    });
    setCustomerName('');
    setPhone('');
    setDepositAmount('0');
    setNotes('');
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="مدیریت رزرو میزهای سالن"
      subtitle="ثبت رزرو جدید، دریافت بیعانه، مشاهده تقویم رزروها و نشاندن مهمان با یک کلیک"
      size="xl"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* New Reservation Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
        >
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <CalendarClock className="w-4 h-4 text-teal-700" />
            <span>ثبت رزرو جدید</span>
          </div>
          {error && (
            <div className="p-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded">
              {error}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                نام مهمان *
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="مثلاً: سارا کریمی"
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                شماره همراه
              </label>
              <input
                type="text"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="09123456789"
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg text-left tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">میز</label>
              <select
                value={tableNumber}
                onChange={(e) => setTableNumber(Number(e.target.value))}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
              >
                {Array.from({ length: tableCount }, (_, idx) => idx + 1).map((n) => (
                  <option key={n} value={n}>
                    میز {toPersianDigits(n)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                تعداد نفرات
              </label>
              <input
                type="number"
                min={1}
                max={40}
                value={guestCount}
                onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                تاریخ شمسی
              </label>
              <JalaliDatePicker value={date} onChange={setDate} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                ساعت حضور
              </label>
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              مبلغ بیعانه (تومان)
            </label>
            <input
              type="number"
              min={0}
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              توضیحات رزرو
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثلاً: میز کنار پنجره، کیک تولد..."
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
          >
            <Plus className="w-4 h-4" />
            <span>ثبت رزرو میز</span>
          </button>
        </form>

        {/* Reservations List */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-900">
              لیست رزروها ({toPersianDigits(filtered.length)})
            </div>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setFilterStatus('active')}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  filterStatus === 'active' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'
                }`}
              >
                رزروهای فعال
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus('all')}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  filterStatus === 'all' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'
                }`}
              >
                همه سوابق
              </button>
            </div>
          </div>

          <div className="space-y-2.5 max-h-[420px] overflow-y-auto pl-1">
            {filtered.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                هنوز رزروی ثبت نشده است.
              </div>
            ) : (
              filtered.map((res) => (
                <div
                  key={res.id}
                  className={`p-3.5 rounded-xl border space-y-2 ${
                    res.status === 'pending'
                      ? 'bg-indigo-50/40 border-indigo-200'
                      : 'bg-white border-slate-200 opacity-75'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold text-slate-900">
                          میز {toPersianDigits(res.tableNumber)} — {res.customerName}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                            res.status === 'pending'
                              ? 'bg-indigo-100 text-indigo-800'
                              : res.status === 'seated'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {res.status === 'pending'
                            ? 'در انتظار حضور'
                            : res.status === 'seated'
                              ? 'پذیرش شده'
                              : 'لغو شده'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 tabular-nums mt-1">
                        {formatJalaliDate(res.date)} · ساعت {toPersianDigits(res.time)} ·{' '}
                        {toPersianDigits(res.guestCount)} نفر
                        {res.phone ? ` · ${toPersianDigits(res.phone)}` : ''}
                      </div>
                      {res.depositAmount > 0 && (
                        <div className="text-[11px] text-teal-800 font-semibold tabular-nums mt-0.5">
                          بیعانه دریافتی: {formatToman(res.depositAmount)}
                        </div>
                      )}
                      {res.notes && (
                        <div className="text-[11px] text-slate-500 mt-0.5">{res.notes}</div>
                      )}
                    </div>

                    {res.status === 'pending' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSeat(res)}
                          className="px-2.5 py-1.5 text-[11px] font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                        >
                          پذیرش و باز کردن میز
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancel(res.id)}
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded-lg"
                          title="لغو رزرو"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. پنل کالر آی‌دی (Caller ID Incoming Call Panel)
 * ═══════════════════════════════════════════════════════════════════════════ */
interface CallerIdModalProps {
  open: boolean;
  onClose: () => void;
  contacts: Contact[];
  invoices: Invoice[];
  callLog: CallerIdLogEntry[];
  onLogCall: (entry: Omit<CallerIdLogEntry, 'id' | 'timestamp'>) => void;
  onStartOrder: (orderType: RestaurantOrderType, contact?: Contact, phone?: string) => void;
  onReserveForCaller: (name: string, phone: string) => void;
  onQuickCreateFromPhone: (phone: string) => void;
}

export const CallerIdModal: React.FC<CallerIdModalProps> = ({
  open,
  onClose,
  contacts,
  invoices,
  callLog,
  onLogCall,
  onStartOrder,
  onReserveForCaller,
  onQuickCreateFromPhone,
}) => {
  const [phoneInput, setPhoneInput] = useState('');
  const [activePhone, setActivePhone] = useState('');

  const lookupResult = useMemo(() => {
    const key = normalizePhoneKey(activePhone);
    if (!key) return null;
    const matched = contacts.find((c) => {
      const ck = normalizePhoneKey(c.phone);
      return ck && (ck === key || ck.endsWith(key) || key.endsWith(ck));
    });
    const pastInvoices = matched
      ? invoices.filter((inv) => inv.contactId === matched.id && inv.type === 'sale')
      : [];
    const totalSpent = pastInvoices.reduce((s, inv) => s + inv.totalAmount, 0);
    return {
      phone: activePhone.trim(),
      contact: matched,
      pastCount: pastInvoices.length,
      totalSpent,
      lastInvoice: pastInvoices[0],
    };
  }, [activePhone, contacts, invoices]);

  const handleCheckNumber = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = phoneInput.trim();
    if (!cleaned) return;
    setActivePhone(cleaned);
    const key = normalizePhoneKey(cleaned);
    const matched = contacts.find((c) => {
      const ck = normalizePhoneKey(c.phone);
      return ck && (ck === key || ck.endsWith(key) || key.endsWith(ck));
    });
    onLogCall({
      phone: cleaned,
      contactId: matched?.id,
      contactName: matched?.name ?? 'شماره جدید (ناشناس)',
      isKnown: Boolean(matched),
    });
  };

  const handleSimulateSample = () => {
    const sample = contacts.find((c) => c.phone?.trim());
    const num = sample?.phone || '09123456789';
    setPhoneInput(num);
    setActivePhone(num);
    onLogCall({
      phone: num,
      contactId: sample?.id,
      contactName: sample?.name ?? 'شماره جدید (ناشناس)',
      isKnown: Boolean(sample),
      actionTaken: 'شبیه‌سازی تماس ورودی',
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="کالر آی‌دی و شناسایی تماس ورودی"
      subtitle="تشخیص فوری نام و سوابق خرید مشتری و شروع مستقیم سفارش پیک، بیرون‌بر یا رزرو میز"
      size="lg"
    >
      <div className="space-y-4">
        {/* Input / Simulate Bar */}
        <form onSubmit={handleCheckNumber} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <PhoneIncoming className="w-4 h-4 text-teal-700 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              dir="ltr"
              autoFocus
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="09123456789"
              className="w-full pr-9 pl-3 py-2.5 text-sm font-bold text-left border-2 border-teal-700/50 rounded-xl tabular-nums focus:outline-none focus:border-teal-700"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap"
          >
            جستجوی تماس‌گیرنده
          </button>
          <button
            type="button"
            onClick={handleSimulateSample}
            className="px-3.5 py-2.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl whitespace-nowrap"
          >
            شبیه‌سازی زنگ ورودی
          </button>
        </form>

        {/* Active Caller Card */}
        {lookupResult && (
          <div
            className={`p-4 rounded-xl border space-y-3 ${
              lookupResult.contact
                ? 'bg-emerald-50/60 border-emerald-200'
                : 'bg-amber-50/60 border-amber-200'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold text-slate-600">
                  {lookupResult.contact ? 'مشتری شناخته‌شده در سیستم' : 'شماره جدید — ثبت‌نشده'}
                </div>
                <div className="text-base font-extrabold text-slate-900 mt-0.5">
                  {lookupResult.contact ? lookupResult.contact.name : 'مشتری جدید'}
                </div>
                <div className="text-xs text-slate-600 tabular-nums mt-0.5">
                  شماره تماس: {toPersianDigits(lookupResult.phone)}
                  {lookupResult.contact?.code ? ` · کد مشتری: ${lookupResult.contact.code}` : ''}
                </div>
                {lookupResult.contact?.address && (
                  <div className="text-xs text-slate-700 mt-1">
                    نشانی ثبت‌شده: {lookupResult.contact.address}
                  </div>
                )}
              </div>
              {lookupResult.contact && (
                <div className="text-left text-xs tabular-nums">
                  <div className="text-slate-500">سابقه خرید:</div>
                  <div className="font-bold text-slate-900">
                    {toPersianDigits(lookupResult.pastCount)} سفارش ·{' '}
                    {formatToman(lookupResult.totalSpent)}
                  </div>
                  {lookupResult.lastInvoice && (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      آخرین خرید: {formatJalaliDate(lookupResult.lastInvoice.date)}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/5">
              <button
                type="button"
                onClick={() => onStartOrder('delivery', lookupResult.contact, lookupResult.phone)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Bike className="w-3.5 h-3.5" />
                <span>سفارش پیک جدید</span>
              </button>
              <button
                type="button"
                onClick={() => onStartOrder('takeaway', lookupResult.contact, lookupResult.phone)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>سفارش بیرون‌بر</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onReserveForCaller(
                    lookupResult.contact?.name ?? '',
                    lookupResult.phone
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>رزرو میز</span>
              </button>
              {!lookupResult.contact && (
                <button
                  type="button"
                  onClick={() => onQuickCreateFromPhone(lookupResult.phone)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 hover:bg-amber-200 rounded-lg"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>تعریف مشتری با این شماره</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Recent Calls Log */}
        <div className="space-y-2 pt-2 border-t border-slate-200">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <PhoneCall className="w-3.5 h-3.5 text-slate-500" />
            <span>تاریخچه تماس‌های اخیر ({toPersianDigits(callLog.length)})</span>
          </div>
          <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
            {callLog.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                هنوز تماسی ثبت نشده است.
              </div>
            ) : (
              callLog.slice(0, 15).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    setPhoneInput(entry.phone);
                    setActivePhone(entry.phone);
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-right hover:bg-slate-50 transition-colors"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-900">{entry.contactName}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {toPersianDigits(entry.phone)}
                      {entry.isKnown ? ' · مشتری سیستم' : ' · شماره جدید'}
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-400 tabular-nums">
                    {new Date(entry.timestamp).toLocaleTimeString('fa-IR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </button>
              ))
            )}
          </div>
          <p className="text-[10px] text-slate-500">
            برای دریافت خودکار زنگ از دستگاه سخت‌افزاری Caller ID (USB / شبکه)، نرم‌افزار رابط محلی می‌تواند شماره تماس‌گیرنده را به این پنجره ارسال کند.
          </p>
        </div>
      </div>
    </Modal>
  );
};

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. تابلوی اعلام شماره سفارش تحویل (Pickup Order Number Callout Board)
 * ═══════════════════════════════════════════════════════════════════════════ */
interface PickupCalloutModalProps {
  open: boolean;
  onClose: () => void;
  orders: RestaurantPickupOrder[];
  onAnnounce: (id: string) => void;
  onMarkDelivered: (id: string) => void;
  onDelete: (id: string) => void;
  onAddManual: (customerName: string, phone: string, orderType: RestaurantOrderType) => void;
  onNotify: (text: string, tone?: 'success' | 'info' | 'error') => void;
}

export const PickupCalloutModal: React.FC<PickupCalloutModalProps> = ({
  open,
  onClose,
  orders,
  onAnnounce,
  onMarkDelivered,
  onDelete,
  onAddManual,
  onNotify,
}) => {
  const [displayMode, setDisplayMode] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualType, setManualType] = useState<RestaurantOrderType>('takeaway');

  const preparing = orders.filter((o) => o.status === 'preparing');
  const ready = orders.filter((o) => o.status === 'ready');

  const handleCallOrder = (order: RestaurantPickupOrder) => {
    playCalloutChime();
    announcePickupOrderSpeech(order.pickupNumber, order.customerName);
    onAnnounce(order.id);
    onNotify(`شماره سفارش تحویل «${order.pickupNumber}» اعلام شد.`, 'success');
  };

  const handleCopyReadySms = async (order: RestaurantPickupOrder) => {
    const text = `سفارش شماره ${order.pickupNumber}${order.customerName ? ` (${order.customerName})` : ''} آماده تحویل است. لطفاً به کانتر تحویل مراجعه نمایید.`;
    const ok = await copyTextSafely(text);
    if (ok) {
      onNotify('متن اعلام آماده شدن سفارش کپی شد.', 'info');
    }
  };

  const handleManualAdd = (e: React.FormEvent) => {
    e.preventDefault();
    onAddManual(manualName.trim() || 'مشتری حضوری', manualPhone.trim(), manualType);
    setManualName('');
    setManualPhone('');
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        setDisplayMode(false);
        onClose();
      }}
      title="اعلام شماره سفارش تحویل و نمایشگر سالن"
      subtitle="مدیریت صف آماده‌سازی، اعلام صوتی نوبت تحویل با زنگ و نمایشگر بزرگ مشتریان"
      size="xl"
      defaultFullscreen={displayMode}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <div className="text-xs text-slate-600 tabular-nums">
            در حال آماده‌سازی: <strong className="text-amber-700">{toPersianDigits(preparing.length)}</strong> ·
            آماده تحویل: <strong className="text-emerald-700">{toPersianDigits(ready.length)}</strong>
          </div>
          <button
            type="button"
            onClick={() => setDisplayMode((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
          >
            {displayMode ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span>خروج از نمای نمایشگر سالن</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span>نمای نمایشگر سالن مشتریان</span>
              </>
            )}
          </button>
        </div>

        {/* Customer-Facing TV Display Mode */}
        {displayMode ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 min-h-[65vh]">
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-6 space-y-5">
              <div className="text-2xl font-extrabold text-amber-900 text-center pb-3 border-b border-amber-200">
                در حال آماده‌سازی
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {preparing.length === 0 ? (
                  <div className="col-span-full py-12 text-center text-amber-700/60 text-sm">
                    سفارشی در صف نیست
                  </div>
                ) : (
                  preparing.map((o) => (
                    <div
                      key={o.id}
                      className="bg-white border border-amber-300 rounded-xl py-6 text-center shadow-xs"
                    >
                      <div className="text-4xl font-extrabold text-amber-800 tabular-nums">
                        {o.pickupNumber}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-emerald-50 border-2 border-emerald-400 rounded-2xl p-6 space-y-5">
              <div className="text-2xl font-extrabold text-emerald-900 text-center pb-3 border-b border-emerald-200">
                آماده تحویل
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {ready.length === 0 ? (
                  <div className="col-span-full py-12 text-center text-emerald-700/60 text-sm">
                    سفارش آماده‌ای موجود نیست
                  </div>
                ) : (
                  ready.map((o) => (
                    <div
                      key={o.id}
                      className="bg-emerald-600 text-white rounded-xl py-6 text-center shadow-md"
                    >
                      <div className="text-4xl font-extrabold tabular-nums">{o.pickupNumber}</div>
                      <div className="text-xs font-semibold opacity-90 mt-1 truncate px-2">
                        {o.customerName}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Quick Add Queue Entry */}
            <form
              onSubmit={handleManualAdd}
              className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3"
            >
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="نام مشتری (اختیاری)"
                className="flex-1 min-w-[140px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                dir="ltr"
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder="شماره تماس"
                className="w-36 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-left tabular-nums"
              />
              <select
                value={manualType}
                onChange={(e) => setManualType(e.target.value as RestaurantOrderType)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="takeaway">بیرون‌بر</option>
                <option value="delivery">پیک</option>
                <option value="dine_in">سالن</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>ثبت نوبت جدید</span>
              </button>
            </form>

            {/* Two-Column Operations Board */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Preparing */}
              <div className="bg-amber-50/40 border border-amber-200 rounded-xl p-3.5 space-y-2.5">
                <div className="text-xs font-extrabold text-amber-900">
                  در حال آماده‌سازی ({toPersianDigits(preparing.length)})
                </div>
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {preparing.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      سفارشی در حال آماده‌سازی نیست.
                    </div>
                  ) : (
                    preparing.map((order) => (
                      <div
                        key={order.id}
                        className="bg-white border border-amber-200 rounded-lg p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-extrabold text-slate-900 tabular-nums">
                              نوبت {order.pickupNumber} — {order.customerName}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {order.itemsSummary}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onDelete(order.id)}
                            className="text-slate-400 hover:text-red-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCallOrder(order)}
                          className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                        >
                          <BellRing className="w-3.5 h-3.5" />
                          <span>آماده تحویل و اعلام صوتی شماره</span>
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Ready */}
              <div className="bg-emerald-50/40 border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
                <div className="text-xs font-extrabold text-emerald-900">
                  آماده تحویل / اعلام‌شده ({toPersianDigits(ready.length)})
                </div>
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {ready.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      هنوز شماره‌ای اعلام نشده است.
                    </div>
                  ) : (
                    ready.map((order) => (
                      <div
                        key={order.id}
                        className="bg-white border border-emerald-300 rounded-lg p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-extrabold text-emerald-900 tabular-nums">
                              نوبت {order.pickupNumber} — {order.customerName}
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              تعداد دفعات اعلام: {toPersianDigits(order.announcedCount)}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCallOrder(order)}
                            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 text-[11px] font-bold text-emerald-800 bg-emerald-100 hover:bg-emerald-200 rounded-lg"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>اعلام مجدد</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyReadySms(order)}
                            className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1"
                            title="کپی پیام آماده تحویل"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>متن پیام</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onMarkDelivered(order.id)}
                            className="px-2.5 py-1.5 text-[11px] font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>تحویل شد</span>
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
