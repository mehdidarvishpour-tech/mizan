import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Filter,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { DeletionEntityType, PendingDeletionRecord, PendingDeletionStatus } from '../types/store';
import { formatJalaliDate, toPersianDigits } from '../utils/format';
import { isAdminUser, resolveUserPermissions } from '../utils/accessControl';
import { loadActiveSession } from '../utils/authSession';

const ENTITY_TYPE_LABELS: Record<DeletionEntityType, string> = {
  contact: 'شخص / طرف‌حساب',
  product: 'کالا',
  invoice: 'فاکتور فروش / خرید',
  secondary_db: 'بانک دوم (مالیاتی)',
  inventory_voucher: 'حواله / رسید انبار',
  stocktaking_session: 'جلسه انبارگردانی',
  production_bom: 'فرمول ساخت (BOM)',
  production_order: 'دستور تولید',
  transaction: 'تراکنش خزانه',
  journal_voucher: 'سند حسابداری',
  reminder: 'یادآوری / یادداشت',
  account: 'کد حسابداری',
  branch: 'شعبه',
  warehouse: 'انبار',
  warehouse_location: 'لوکیشن انبار',
  warehouse_transfer: 'انتقال بین انبار',
  check: 'چک',
  financial_account: 'حساب بانکی / صندوق',
  user_group: 'گروه کاربری',
  user: 'کاربر سیستم',
  cashier_shift: 'شیفت صندوقدار',
};

const STATUS_META: Record<
  PendingDeletionStatus,
  { label: string; badgeClass: string; icon: React.FC<{ className?: string }> }
> = {
  pending_approval: {
    label: 'مرحله ۱ — منتظر تأیید مدیریت',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
    icon: Clock,
  },
  approved: {
    label: 'مرحله ۲ — تأیید و حذف نهایی شد',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    icon: Trash2,
  },
  rejected: {
    label: 'رد شد و داده حفظ گردید',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: RotateCcw,
  },
};

function formatTimeFa(iso: string): string {
  try {
    const d = new Date(iso);
    const datePart = formatJalaliDate(iso.slice(0, 10));
    const timePart = toPersianDigits(
      d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    );
    return `${datePart} · ${timePart}`;
  } catch {
    return iso;
  }
}

export const DeletionApprovalsView: React.FC = () => {
  const {
    state,
    approvePendingDeletion,
    rejectPendingDeletion,
  } = useStore();

  const [statusFilter, setStatusFilter] = useState<'all' | PendingDeletionStatus>('pending_approval');
  const [entityFilter, setEntityFilter] = useState<'all' | DeletionEntityType>('all');
  const [search, setSearch] = useState('');
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject' | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const isAdmin = useMemo(() => {
    const sess = loadActiveSession();
    if (!sess) return false;
    const user = state.users.find((u) => u.id === sess.userId);
    if (!user) return false;
    const perms = resolveUserPermissions(user, state.userGroups);
    return isAdminUser(user, perms);
  }, [state.users, state.userGroups]);

  const records = useMemo<PendingDeletionRecord[]>(() => {
    return state.pendingDeletions ?? [];
  }, [state.pendingDeletions]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const r of records) {
      if (r.status === 'pending_approval') pending += 1;
      else if (r.status === 'approved') approved += 1;
      else if (r.status === 'rejected') rejected += 1;
    }
    return { pending, approved, rejected, total: records.length };
  }, [records]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (entityFilter !== 'all' && r.entityType !== entityFilter) return false;
      if (q) {
        const hay = [
          r.entityLabel,
          r.summary ?? '',
          r.requestedBy,
          r.reviewedBy ?? '',
          ENTITY_TYPE_LABELS[r.entityType] ?? '',
          r.reason ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, statusFilter, entityFilter, search]);

  const startReview = (id: string, action: 'approve' | 'reject') => {
    setActiveReviewId(id);
    setReviewAction(action);
    setReviewNote('');
    setFeedback(null);
  };

  const confirmReview = () => {
    if (!activeReviewId || !reviewAction) return;
    const res =
      reviewAction === 'approve'
        ? approvePendingDeletion(activeReviewId, reviewNote.trim() || undefined)
        : rejectPendingDeletion(activeReviewId, reviewNote.trim() || undefined);
    setFeedback({
      ok: res.ok,
      message:
        res.error ||
        (reviewAction === 'approve'
          ? 'حذف نهایی با تأیید مدیریت انجام و در گزارش عملکرد ثبت شد.'
          : 'درخواست حذف رد شد و رکورد مجدداً در فهرست‌های فعال نمایش داده می‌شود.'),
    });
    if (res.ok) {
      setActiveReviewId(null);
      setReviewAction(null);
      setReviewNote('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-extrabold text-slate-900">
              مدیریت حذف دو‌مرحله‌ای و تأیید نهایی مدیریت
            </h1>
          </div>
          <p className="text-xs text-slate-500 max-w-2xl leading-relaxed">
            هیچ رکوردی در سامانه به‌صورت مستقیم و یک‌مرحله‌ای حذف نمی‌شود. در{' '}
            <span className="font-semibold text-slate-700">مرحله اول (حذف اولیه)</span> عملیات بلافاصله
            از فهرست‌های فعال <span className="font-semibold text-amber-800">مخفی</span> شده و در این
            صف قرار می‌گیرد. در{' '}
            <span className="font-semibold text-slate-700">مرحله دوم (حذف نهایی)</span> تنها مدیر
            سیستم می‌تواند حذف را نهایی کند یا با رد کردن درخواست، رکورد را فوراً بازگردانی نماید.
          </p>
        </div>

        <div
          className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold shrink-0 ${
            isAdmin
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-slate-50 border-slate-200 text-slate-600'
          }`}
        >
          {isAdmin ? (
            <>
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <span>سطح دسترسی شما: مدیر سیستم (مجاز به تأیید نهایی)</span>
            </>
          ) : (
            <>
              <UserCheck className="w-4 h-4 text-slate-500" />
              <span>مشاهده فقط‌خواندنی (تأیید نهایی مخصوص مدیریت است)</span>
            </>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => setStatusFilter('pending_approval')}
          className={`text-right p-4 rounded-xl border transition-colors ${
            statusFilter === 'pending_approval'
              ? 'bg-amber-50 border-amber-300'
              : 'bg-white border-slate-200 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-amber-800 font-semibold">
            <span>در انتظار تأیید مدیریت (حذف اولیه)</span>
            <Clock className="w-4 h-4" />
          </div>
          <div className="text-2xl font-extrabold text-amber-950 mt-2 tabular-nums">
            {toPersianDigits(counts.pending)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('approved')}
          className={`text-right p-4 rounded-xl border transition-colors ${
            statusFilter === 'approved'
              ? 'bg-rose-50 border-rose-300'
              : 'bg-white border-slate-200 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-rose-800 font-semibold">
            <span>تأیید و حذف نهایی‌شده</span>
            <Trash2 className="w-4 h-4" />
          </div>
          <div className="text-2xl font-extrabold text-rose-950 mt-2 tabular-nums">
            {toPersianDigits(counts.approved)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('rejected')}
          className={`text-right p-4 rounded-xl border transition-colors ${
            statusFilter === 'rejected'
              ? 'bg-emerald-50 border-emerald-300'
              : 'bg-white border-slate-200 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-emerald-800 font-semibold">
            <span>رد شده و بازگردانی‌شده</span>
            <RotateCcw className="w-4 h-4" />
          </div>
          <div className="text-2xl font-extrabold text-emerald-950 mt-2 tabular-nums">
            {toPersianDigits(counts.rejected)}
          </div>
        </button>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 px-4 py-3 rounded-xl border text-xs font-medium ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="جستجو در نام سند، کالا، شخص یا نام درخواست‌کننده..."
            className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
          />
        </div>
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-slate-400 shrink-0" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | PendingDeletionStatus)}
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
          >
            <option value="pending_approval">در انتظار تأیید</option>
            <option value="approved">حذف نهایی‌شده</option>
            <option value="rejected">رد شده</option>
            <option value="all">همه وضعیت‌ها</option>
          </select>
          <select
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value as 'all' | DeletionEntityType)}
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
          >
            <option value="all">همه بخش‌ها</option>
            {(Object.keys(ENTITY_TYPE_LABELS) as DeletionEntityType[]).map((k) => (
              <option key={k} value={k}>
                {ENTITY_TYPE_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Records List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-emerald-600 mx-auto" />
            <div className="text-sm font-bold text-slate-800">موردی در این بخش وجود ندارد</div>
            <p className="text-xs text-slate-500">
              هر زمان کاربری درخواست حذف اطلاعاتی را ثبت کند، ابتدا در مرحله اول اینجا قرار می‌گیرد
              و منتظر تأیید نهایی مدیریت خواهد ماند.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filtered.map((rec) => {
              const meta = STATUS_META[rec.status];
              const StatusIcon = meta.icon;
              const isReviewing = activeReviewId === rec.id;

              return (
                <div key={rec.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 rounded-md">
                          {ENTITY_TYPE_LABELS[rec.entityType]}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold border rounded-md ${meta.badgeClass}`}
                        >
                          <StatusIcon className="w-3 h-3" />
                          <span>{meta.label}</span>
                        </span>
                      </div>

                      <div className="text-sm font-bold text-slate-900">{rec.entityLabel}</div>
                      {rec.summary && <p className="text-xs text-slate-600">{rec.summary}</p>}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                        <span>
                          درخواست حذف اولیه توسط:{' '}
                          <strong className="text-slate-700">{rec.requestedBy}</strong>
                        </span>
                        <span>زمان: {formatTimeFa(rec.requestedAt)}</span>
                        {rec.reason && <span>علت: {rec.reason}</span>}
                      </div>

                      {rec.snapshot && Object.keys(rec.snapshot).length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {Object.entries(rec.snapshot)
                            .filter(([, v]) => v !== undefined && v !== null && String(v) !== '')
                            .map(([k, v]) => (
                              <span
                                key={k}
                                className="px-2 py-0.5 text-[11px] rounded bg-slate-50 border border-slate-200 text-slate-600"
                              >
                                <span className="font-medium text-slate-800">{k}:</span>{' '}
                                {String(v)}
                              </span>
                            ))}
                        </div>
                      )}

                      {rec.reviewedAt && (
                        <div className="text-[11px] text-slate-500 pt-1">
                          بررسی مرحله دوم توسط:{' '}
                          <strong className="text-slate-700">{rec.reviewedBy}</strong> ·{' '}
                          {formatTimeFa(rec.reviewedAt)}
                          {rec.reviewNote ? ` — یادداشت: ${rec.reviewNote}` : ''}
                        </div>
                      )}
                    </div>

                    {rec.status === 'pending_approval' && isAdmin && !isReviewing && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => startReview(rec.id, 'reject')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>رد و حفظ داده</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startReview(rec.id, 'approve')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>تأیید و حذف نهایی</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Inline Stage-2 Confirmation Panel */}
                  {isReviewing && reviewAction && (
                    <div
                      className={`p-3.5 rounded-xl border space-y-2.5 ${
                        reviewAction === 'approve'
                          ? 'bg-rose-50/80 border-rose-200'
                          : 'bg-emerald-50/80 border-emerald-200'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900">
                        {reviewAction === 'approve'
                          ? 'تأیید نهایی مدیریت: آیا مطمئنید این مورد برای همیشه حذف شود؟'
                          : 'رد درخواست حذف: این مورد کاملاً دست‌نخورده و فعال باقی می‌ماند.'}
                      </div>
                      <input
                        type="text"
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="یادداشت مدیریت (اختیاری)..."
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveReviewId(null);
                            setReviewAction(null);
                            setReviewNote('');
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          انصراف
                        </button>
                        <button
                          type="button"
                          onClick={confirmReview}
                          className={`px-4 py-1.5 text-xs font-bold text-white rounded-lg ${
                            reviewAction === 'approve'
                              ? 'bg-rose-700 hover:bg-rose-800'
                              : 'bg-emerald-700 hover:bg-emerald-800'
                          }`}
                        >
                          {reviewAction === 'approve'
                            ? 'اجرای حذف نهایی'
                            : 'ثبت رد درخواست'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
