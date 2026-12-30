import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Copy,
  History,
  Loader2,
  MessageSquare,
  Send,
  Smartphone,
  StickyNote,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  ReminderItem,
  ReminderKind,
  ReminderPriority,
  ReminderStatus,
} from '../types/store';
import { formatJalaliDate, formatTimeFa, todayISODate, toPersianDigits } from '../utils/format';
import {
  addMinutesToReminder,
  buildReminderSmsText,
  currentTimeHHMM,
  estimateSmsParts,
  normalizeIranPhone,
  REMINDER_PRIORITY_LABELS,
  REMINDER_STATUS_BADGE_CLASS,
  REMINDER_STATUS_LABELS,
} from '../utils/reminders';
import { JalaliDatePicker } from './JalaliDatePicker';
import { Modal } from './Modal';

/* ───────────── Create / Edit Reminder or Note Modal ───────────── */

interface ReminderEditorModalProps {
  open: boolean;
  onClose: () => void;
  editing?: ReminderItem | null;
  defaultKind?: ReminderKind;
  operatorName?: string;
}

export const ReminderEditorModal: React.FC<ReminderEditorModalProps> = ({
  open,
  onClose,
  editing,
  defaultKind = 'reminder',
  operatorName,
}) => {
  const { state, addReminder, updateReminder } = useStore();
  const [kind, setKind] = useState<ReminderKind>(defaultKind);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [date, setDate] = useState(todayISODate());
  const [time, setTime] = useState(currentTimeHHMM());
  const [priority, setPriority] = useState<ReminderPriority>('normal');
  const [status, setStatus] = useState<ReminderStatus>('pending');
  const [showOnDashboard, setShowOnDashboard] = useState(true);
  const [contactId, setContactId] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [linkedRef, setLinkedRef] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editing) {
      setKind(editing.kind);
      setTitle(editing.title);
      setContent(editing.content);
      setDate(editing.date || todayISODate());
      setTime(editing.time || '09:00');
      setPriority(editing.priority);
      setStatus(editing.status);
      setShowOnDashboard(editing.showOnDashboard);
      setContactId(editing.contactId || '');
      setRecipientPhone(editing.recipientPhone || '');
      setLinkedRef(editing.linkedRef || '');
    } else {
      setKind(defaultKind);
      setTitle('');
      setContent('');
      setDate(todayISODate());
      setTime(currentTimeHHMM());
      setPriority('normal');
      setStatus('pending');
      setShowOnDashboard(true);
      setContactId('');
      setRecipientPhone('');
      setLinkedRef('');
    }
  }, [open, editing, defaultKind]);

  const handleContactChange = (nextId: string) => {
    setContactId(nextId);
    const contact = state.contacts.find((c) => c.id === nextId);
    if (contact?.phone) {
      setRecipientPhone(contact.phone);
    }
  };

  const reminderDraftPayload = useMemo(
    () => ({
      editingId: editing?.id ?? null,
      kind,
      title,
      content,
      date,
      time,
      priority,
      status,
      showOnDashboard,
      contactId,
      recipientPhone,
      linkedRef,
    }),
    [editing, kind, title, content, date, time, priority, status, showOnDashboard, contactId, recipientPhone, linkedRef]
  );

  const { clearSavedDraft: clearReminderDraft } = useFormCrashDraft<typeof reminderDraftPayload>({
    formId: 'reminder_editor_form',
    view: 'reminders',
    label: kind === 'note' ? 'فرم یادداشت جدید' : 'فرم یادآوری جدید',
    summary: title.trim() || content.trim().slice(0, 30) || undefined,
    isDirty: open && (title.trim().length > 0 || content.trim().length > 0),
    data: reminderDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (d.kind) setKind(d.kind);
      setTitle(d.title || '');
      setContent(d.content || '');
      if (d.date) setDate(d.date);
      if (d.time) setTime(d.time);
      if (d.priority) setPriority(d.priority);
      if (d.status) setStatus(d.status);
      setShowOnDashboard(d.showOnDashboard ?? true);
      setContactId(d.contactId || '');
      setRecipientPhone(d.recipientPhone || '');
      setLinkedRef(d.linkedRef || '');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('عنوان یادآوری یا یادداشت الزامی است.');
      return;
    }
    const contact = state.contacts.find((c) => c.id === contactId);
    const payload = {
      kind,
      title: title.trim(),
      content: content.trim(),
      date: date || todayISODate(),
      time: time || '09:00',
      priority,
      status,
      showOnDashboard,
      contactId: contact?.id || undefined,
      contactName: contact?.name || undefined,
      recipientPhone: recipientPhone.trim() || undefined,
      linkedRef: linkedRef.trim() || undefined,
      createdBy: editing?.createdBy || operatorName,
    };
    if (editing) {
      updateReminder(editing.id, payload);
    } else {
      addReminder(payload);
    }
    clearReminderDraft();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        editing
          ? editing.kind === 'note'
            ? 'ویرایش یادداشت'
            : 'ویرایش یادآوری'
          : kind === 'note'
            ? 'ثبت یادداشت جدید'
            : 'ایجاد یادآوری جدید'
      }
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
            {error}
          </div>
        )}

        {/* Kind selector */}
        <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setKind('reminder')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-md transition-colors ${
              kind === 'reminder' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>یادآوری زمان‌دار</span>
          </button>
          <button
            type="button"
            onClick={() => setKind('note')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-md transition-colors ${
              kind === 'note' ? 'bg-white text-indigo-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <StickyNote className="w-3.5 h-3.5" />
            <span>یادداشت</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              عنوان *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                kind === 'note'
                  ? 'مثال: هماهنگی با تأمین‌کننده برای تخفیف فصلی'
                  : 'مثال: تماس برای پیگیری فاکتور ۱۰۲۴'
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {kind === 'note' ? 'تاریخ ثبت / مرجع (شمسی)' : 'تاریخ یادآوری (شمسی)'}
            </label>
            <JalaliDatePicker value={date} onChange={setDate} align="left" />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {kind === 'note' ? 'ساعت ثبت' : 'ساعت یادآوری'}
            </label>
            <input
              type="time"
              dir="ltr"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-left tabular-nums focus:outline-none focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">اولویت</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as ReminderPriority)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {(Object.entries(REMINDER_PRIORITY_LABELS) as [ReminderPriority, string][]).map(
                ([val, lbl]) => (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">وضعیت</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ReminderStatus)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {(Object.entries(REMINDER_STATUS_LABELS) as [ReminderStatus, string][]).map(
                ([val, lbl]) => (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              شخص / مشتری مرتبط (اختیاری)
            </label>
            <select
              value={contactId}
              onChange={(e) => handleContactChange(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">بدون انتخاب</option>
              {state.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `(${toPersianDigits(c.phone)})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              شماره موبایل برای پیامک یادآوری
            </label>
            <input
              type="text"
              dir="ltr"
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.target.value)}
              placeholder="09123456789"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:border-teal-700"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              شماره فاکتور / سند مرتبط (اختیاری)
            </label>
            <input
              type="text"
              value={linkedRef}
              onChange={(e) => setLinkedRef(e.target.value)}
              placeholder="مثال: F-1405-0024"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              شرح / جزئیات یادداشت
            </label>
            <textarea
              rows={3}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="توضیحات تکمیلی، نکات پیگیری یا متن یادداشت..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={showOnDashboard}
            onChange={(e) => setShowOnDashboard(e.target.checked)}
            className="w-4 h-4 accent-teal-700 rounded"
          />
          <div>
            <div className="text-xs font-semibold text-slate-800">نمایش در پیشخوان</div>
            <div className="text-[11px] text-slate-500">
              این مورد بر اساس تنظیمات تاریخ و ساعت در بخش یادآوری‌های پیشخوان نمایش داده شود.
            </div>
          </div>
        </label>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            انصراف
          </button>
          <button
            type="submit"
            className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
          >
            {editing ? 'ذخیره تغییرات' : 'ثبت'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

/* ───────────── Follow-Up & Snooze Modal ───────────── */

interface ReminderFollowUpModalProps {
  item: ReminderItem | null;
  onClose: () => void;
  operatorName?: string;
  onOpenSms?: (item: ReminderItem) => void;
}

export const ReminderFollowUpModal: React.FC<ReminderFollowUpModalProps> = ({
  item,
  onClose,
  operatorName,
  onOpenSms,
}) => {
  const { addReminderFollowUp, updateReminder } = useStore();
  const [note, setNote] = useState('');
  const [statusAfter, setStatusAfter] = useState<ReminderStatus>('in_progress');
  const [error, setError] = useState('');

  useEffect(() => {
    if (item) {
      setNote('');
      setStatusAfter(item.status === 'done' ? 'done' : 'in_progress');
      setError('');
    }
  }, [item]);

  const followUpDraftPayload = useMemo(
    () => ({ itemId: item?.id ?? null, note, statusAfter }),
    [item?.id, note, statusAfter]
  );

  const { clearSavedDraft: clearFollowUpDraft } = useFormCrashDraft<typeof followUpDraftPayload>({
    formId: 'reminder_followup_form',
    view: 'reminders',
    label: 'فرم ثبت پیگیری یادآوری',
    summary: note.trim().slice(0, 32) || undefined,
    isDirty: Boolean(item) && note.trim().length > 0,
    data: followUpDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setNote(d.note || '');
      if (d.statusAfter) setStatusAfter(d.statusAfter);
    },
  });

  if (!item) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim()) {
      setError('لطفاً نتیجه یا شرح پیگیری را وارد کنید.');
      return;
    }
    addReminderFollowUp(item.id, note.trim(), statusAfter, operatorName);
    clearFollowUpDraft();
    setNote('');
    onClose();
  };

  const handleSnooze = (minutes: number, label: string) => {
    const next = addMinutesToReminder(item.date, item.time, minutes);
    updateReminder(item.id, { date: next.date, time: next.time, status: 'pending' });
    addReminderFollowUp(item.id, `تمدید زمان یادآوری به ${formatJalaliDate(next.date)} ساعت ${toPersianDigits(next.time)} (${label})`, 'pending', operatorName);
    onClose();
  };

  return (
    <Modal open={Boolean(item)} onClose={onClose} title={`پیگیری: ${item.title}`} size="md">
      <div className="space-y-4">
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-800">{item.contactName || 'بدون شخص مرتبط'}</span>
            <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${REMINDER_STATUS_BADGE_CLASS[item.status]}`}>
              {REMINDER_STATUS_LABELS[item.status]}
            </span>
          </div>
          <div className="text-slate-600 tabular-nums inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-teal-700" />
            <span>{formatJalaliDate(item.date)}</span>
            <span>·</span>
            <span dir="ltr">{toPersianDigits(item.time)}</span>
          </div>
          {item.content && <p className="text-slate-600 pt-1">{item.content}</p>}
        </div>

        {item.kind === 'reminder' && item.status !== 'done' && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-600">به تعویق انداختن سریع:</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleSnooze(30, '+۳۰ دقیقه')}
                className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100"
              >
                +۳۰ دقیقه
              </button>
              <button
                type="button"
                onClick={() => handleSnooze(60, '+۱ ساعت')}
                className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100"
              >
                +۱ ساعت
              </button>
              <button
                type="button"
                onClick={() => handleSnooze(1440, 'فردا همین ساعت')}
                className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-teal-50 text-teal-900 border border-teal-200 hover:bg-teal-100"
              >
                فردا همین ساعت
              </button>
              {onOpenSms && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSms(item);
                  }}
                  className="mr-auto inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-sky-50 text-sky-800 border border-sky-200 hover:bg-sky-100"
                >
                  <MessageSquare className="w-3 h-3" />
                  <span>ارسال پیامک یادآوری</span>
                </button>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-3 pt-2 border-t border-slate-200">
          {error && (
            <div className="p-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {error}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              نتیجه پیگیری / یادداشت جدید *
            </label>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثال: با مشتری تماس گرفته شد، وعده پرداخت تا فردا عصر دادند..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              وضعیت پس از پیگیری
            </label>
            <select
              value={statusAfter}
              onChange={(e) => setStatusAfter(e.target.value as ReminderStatus)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {(Object.entries(REMINDER_STATUS_LABELS) as [ReminderStatus, string][]).map(
                ([val, lbl]) => (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                )
              )}
            </select>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              بستن
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              ثبت پیگیری
            </button>
          </div>
        </form>

        {(item.followUps?.length ?? 0) > 0 && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <History className="w-3.5 h-3.5 text-slate-500" />
              <span>سوابق پیگیری ({toPersianDigits(item.followUps?.length ?? 0)})</span>
            </div>
            <div className="max-h-44 overflow-y-auto space-y-2">
              {item.followUps?.map((fu) => (
                <div
                  key={fu.id}
                  className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1"
                >
                  <div className="text-slate-800">{fu.note}</div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                    <span>{fu.authorName || 'کاربر'}</span>
                    <span>
                      {formatJalaliDate(fu.createdAt.slice(0, 10))} ·{' '}
                      <span dir="ltr">{formatTimeFa(fu.createdAt, false)}</span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

/* ───────────── Send SMS Reminder Modal ───────────── */

interface ReminderSmsModalProps {
  item: ReminderItem | null;
  onClose: () => void;
}

export const ReminderSmsModal: React.FC<ReminderSmsModalProps> = ({ item, onClose }) => {
  const { state, logReminderSms, notify } = useStore();
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{
    ok: boolean;
    configured?: boolean;
    detail: string;
    smsUri?: string;
  } | null>(null);

  useEffect(() => {
    if (!item) return;
    const contactPhone = item.contactId
      ? state.contacts.find((c) => c.id === item.contactId)?.phone || ''
      : '';
    setPhone(item.recipientPhone || contactPhone);
    setMessage(
      buildReminderSmsText(item, state.settings.storeName, state.settings.smsReminderTemplate)
    );
    setSending(false);
    setResult(null);
  }, [item, state.contacts, state.settings.storeName, state.settings.smsReminderTemplate]);

  const smsStats = useMemo(() => estimateSmsParts(message), [message]);
  if (!item) return null;

  const provider = state.settings.smsProvider || 'کاوه‌نگار';
  const senderLine = state.settings.smsSenderLine || '';
  const normalizedPhone = normalizeIranPhone(phone);
  const fallbackSmsUri = /^09\d{9}$/.test(normalizedPhone)
    ? `sms:${normalizedPhone}?body=${encodeURIComponent(message)}`
    : '';

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    if (!/^09\d{9}$/.test(normalizedPhone)) {
      setResult({ ok: false, detail: 'شماره موبایل معتبر نیست (مثال: 09123456789).' });
      return;
    }
    if (!message.trim()) {
      setResult({ ok: false, detail: 'متن پیامک نمی‌تواند خالی باشد.' });
      return;
    }
    setSending(true);
    try {
      const resp = await fetch('/api/sms/send-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: normalizedPhone,
          message: message.trim(),
          provider,
          senderLine,
          reminderTitle: item.title,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        configured?: boolean;
        message?: string;
        error?: string;
        smsUri?: string;
      };
      if (resp.ok && data.ok) {
        const detail = data.message || 'پیامک با موفقیت ارسال شد.';
        setResult({ ok: true, configured: true, detail });
        logReminderSms(item.id, {
          phone: normalizedPhone,
          message: message.trim(),
          provider,
          status: 'sent',
          detail,
        });
        notify(detail, 'success');
      } else {
        const detail =
          data.error || 'ارسال پیامک از طریق پنل انجام نشد؛ می‌توانید از پیامک گوشی استفاده کنید.';
        setResult({
          ok: false,
          configured: data.configured,
          detail,
          smsUri: data.smsUri || fallbackSmsUri,
        });
        logReminderSms(item.id, {
          phone: normalizedPhone,
          message: message.trim(),
          provider,
          status: data.configured === false ? 'not_configured' : 'failed',
          detail,
        });
      }
    } catch {
      const detail = 'ارتباط با سرور برای ارسال پیامک برقرار نشد.';
      setResult({ ok: false, detail, smsUri: fallbackSmsUri });
      logReminderSms(item.id, {
        phone: normalizedPhone,
        message: message.trim(),
        provider,
        status: 'failed',
        detail,
      });
    } finally {
      setSending(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      notify('متن پیامک کپی شد.');
    } catch {
      notify('کپی متن در این مرورگر امکان‌پذیر نیست.', 'error');
    }
  };

  return (
    <Modal open={Boolean(item)} onClose={onClose} title="ارسال پیامک یادآوری" size="md">
      <form onSubmit={handleSend} className="space-y-4">
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-slate-500">موضوع: </span>
            <span className="font-bold text-slate-900">{item.title}</span>
          </div>
          <span className="text-[11px] font-semibold text-teal-800">
            پنل: {provider}
            {senderLine ? ` (${senderLine})` : ''}
          </span>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            شماره موبایل گیرنده *
          </label>
          <input
            type="text"
            dir="ltr"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="09123456789"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:border-teal-700"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-semibold text-slate-700">متن پیامک یادآوری *</label>
            <span className="text-[11px] text-slate-500 tabular-nums">
              {toPersianDigits(smsStats.chars)} کاراکتر · {toPersianDigits(smsStats.parts)} پیامک
            </span>
          </div>
          <textarea
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
          />
        </div>

        {result && (
          <div
            className={`p-3 rounded-lg border text-xs space-y-2 ${
              result.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="flex items-start gap-2">
              {result.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              )}
              <span>{result.detail}</span>
            </div>
            {!result.ok && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>کپی متن پیامک</span>
                </button>
                {result.smsUri && (
                  <a
                    href={result.smsUri}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-teal-700 text-white font-semibold hover:bg-teal-800"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>ارسال با برنامه پیامک گوشی</span>
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>کپی متن</span>
            </button>
            {fallbackSmsUri && (
              <a
                href={fallbackSmsUri}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>پیامک گوشی</span>
              </a>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              بستن
            </button>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
            >
              {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>ارسال پیامک</span>
            </button>
          </div>
        </div>

        {(item.smsLogs?.length ?? 0) > 0 && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="text-xs font-bold text-slate-700">
              سوابق پیامک این مورد ({toPersianDigits(item.smsLogs?.length ?? 0)})
            </div>
            <div className="max-h-36 overflow-y-auto space-y-1.5">
              {item.smsLogs?.map((log) => (
                <div
                  key={log.id}
                  className="p-2 rounded-md bg-slate-50 border border-slate-200 text-[11px] flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 tabular-nums" dir="ltr">
                      {log.phone}
                    </div>
                    <div className="text-slate-600 truncate">{log.message}</div>
                  </div>
                  <div className="text-left shrink-0 tabular-nums">
                    <div
                      className={`font-semibold ${
                        log.status === 'sent'
                          ? 'text-emerald-700'
                          : log.status === 'not_configured'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {log.status === 'sent'
                        ? 'ارسال شد'
                        : log.status === 'not_configured'
                          ? 'پنل تنظیم نشده'
                          : 'ناموفق'}
                    </div>
                    <div className="text-slate-400">
                      {formatJalaliDate(log.sentAt.slice(0, 10))} ·{' '}
                      <span dir="ltr">{formatTimeFa(log.sentAt, false)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
};
