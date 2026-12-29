import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FileText,
  Printer,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type {
  CheckRecord,
  DocumentApprovalStatus,
  JournalVoucher,
  ViewTab,
} from '../types/store';
import { formatJalaliDate, formatToman, toPersianDigits } from '../utils/format';
import { isAdminUser, resolveUserPermissions } from '../utils/accessControl';
import { loadActiveSession } from '../utils/authSession';
import { getPendingDeleteIdSet } from '../utils/pendingDeletions';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { Modal } from './Modal';

interface DocumentCartableViewProps {
  onNavigate?: (tab: ViewTab) => void;
  isAdmin?: boolean;
}

const APPROVAL_META: Record<DocumentApprovalStatus, { label: string; className: string }> = {
  draft: {
    label: 'پیش‌نویس',
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  in_review: {
    label: 'در کارتابل بررسی مدیریت',
    className: 'bg-amber-50 text-amber-900 border-amber-300',
  },
  approved: {
    label: 'تأیید نهایی‌شده',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  rejected: {
    label: 'برگشت‌خورده برای اصلاح',
    className: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

export const DocumentCartableView: React.FC<DocumentCartableViewProps> = ({
  onNavigate,
  isAdmin: isAdminProp,
}) => {
  const {
    state,
    pendingDeletions,
    setJournalVoucherApprovalStatus,
    setCheckApprovalStatus,
  } = useStore();

  const [tab, setTab] = useState<'vouchers' | 'checks' | 'treasury'>('vouchers');
  const [statusFilter, setStatusFilter] = useState<'pending_or_draft' | 'all' | DocumentApprovalStatus>('pending_or_draft');
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [receiptCheck, setReceiptCheck] = useState<CheckRecord | null>(null);

  const isAdmin = useMemo(() => {
    if (typeof isAdminProp === 'boolean') return isAdminProp;
    const sess = loadActiveSession();
    if (!sess) return false;
    const user = state.users.find((u) => u.id === sess.userId);
    if (!user) return false;
    const perms = resolveUserPermissions(user, state.userGroups);
    return isAdminUser(user, perms);
  }, [isAdminProp, state.users, state.userGroups]);

  const hiddenVoucherIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'journal_voucher'),
    [pendingDeletions]
  );
  const hiddenCheckIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'check'),
    [pendingDeletions]
  );
  const hiddenTxIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'transaction'),
    [pendingDeletions]
  );

  const visibleVouchers = useMemo(
    () => state.journalVouchers.filter((v) => !v.isHidden && !hiddenVoucherIds.has(v.id)),
    [state.journalVouchers, hiddenVoucherIds]
  );

  const visibleChecks = useMemo(
    () => (state.checks ?? []).filter((c) => !hiddenCheckIds.has(c.id)),
    [state.checks, hiddenCheckIds]
  );

  const visibleTransactions = useMemo(
    () => state.transactions.filter((t) => !hiddenTxIds.has(t.id)),
    [state.transactions, hiddenTxIds]
  );

  const pendingDeleteCount = useMemo(
    () => pendingDeletions.filter((r) => r.status === 'pending_approval').length,
    [pendingDeletions]
  );

  const kpis = useMemo(() => {
    const vouchersPending = visibleVouchers.filter(
      (v) => (v.approvalStatus ?? 'draft') !== 'approved'
    ).length;
    const vouchersApproved = visibleVouchers.filter(
      (v) => v.approvalStatus === 'approved'
    ).length;
    const checksPending = visibleChecks.filter(
      (c) => (c.approvalStatus ?? 'draft') !== 'approved'
    ).length;
    const unbalanced = visibleVouchers.filter((v) => !v.isBalanced).length;
    return { vouchersPending, vouchersApproved, checksPending, unbalanced };
  }, [visibleVouchers, visibleChecks]);

  const filteredVouchers = useMemo(() => {
    return visibleVouchers.filter((v) => {
      const st: DocumentApprovalStatus = v.approvalStatus ?? 'draft';
      if (statusFilter === 'pending_or_draft') return st !== 'approved';
      if (statusFilter === 'all') return true;
      return st === statusFilter;
    });
  }, [visibleVouchers, statusFilter]);

  const filteredChecks = useMemo(() => {
    return visibleChecks.filter((c) => {
      const st: DocumentApprovalStatus = c.approvalStatus ?? 'draft';
      if (statusFilter === 'pending_or_draft') return st !== 'approved';
      if (statusFilter === 'all') return true;
      return st === statusFilter;
    });
  }, [visibleChecks, statusFilter]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-teal-800 text-white flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-extrabold text-slate-900">
              کارتابل اسناد، کنترل داخلی و تأیید نهایی
            </h1>
          </div>
          <p className="text-xs text-slate-500 max-w-2xl leading-relaxed">
            چرخه کامل کنترل اسناد حسابداری، چک‌های کاغذی و دیجیتال صیادی و تراکنش‌های خزانه‌داری
            (دریافت، پرداخت و تهاتر) از مرحله پیش‌نویس تا بررسی، تأیید نهایی مدیریت و دریافت/چاپ سند.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {pendingDeleteCount > 0 && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('deletion_approvals')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{toPersianDigits(pendingDeleteCount)} حذف مخفی‌شده در انتظار تأیید</span>
            </button>
          )}
          <div
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold ${
              isAdmin
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-600'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{isAdmin ? 'مجاز به تأیید نهایی' : 'فقط ارسال به کارتابل'}</span>
          </div>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-amber-800">اسناد نیازمند کنترل / تأیید</div>
          <div className="text-2xl font-extrabold text-amber-950 mt-1.5 tabular-nums">
            {toPersianDigits(kpis.vouchersPending)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-emerald-800">اسناد تأیید نهایی‌شده</div>
          <div className="text-2xl font-extrabold text-emerald-900 mt-1.5 tabular-nums">
            {toPersianDigits(kpis.vouchersApproved)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-sky-800">چک‌های کاغذی و دیجیتال باز</div>
          <div className="text-2xl font-extrabold text-sky-950 mt-1.5 tabular-nums">
            {toPersianDigits(kpis.checksPending)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-rose-800">اسناد نامتوازن (خطای تراز)</div>
          <div className="text-2xl font-extrabold text-rose-900 mt-1.5 tabular-nums">
            {toPersianDigits(kpis.unbalanced)}
          </div>
        </div>
      </div>

      {/* Tabs + Status Filter */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('vouchers')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                tab === 'vouchers'
                  ? 'bg-white text-teal-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>کارتابل اسناد حسابداری ({toPersianDigits(visibleVouchers.length)})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('checks')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                tab === 'checks'
                  ? 'bg-white text-teal-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>چک‌های کاغذی و دیجیتال ({toPersianDigits(visibleChecks.length)})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('treasury')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                tab === 'treasury'
                  ? 'bg-white text-teal-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>دریافت، پرداخت و تهاتر ({toPersianDigits(visibleTransactions.length)})</span>
            </button>
          </div>

          {tab !== 'treasury' && (
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(
                  e.target.value as 'pending_or_draft' | 'all' | DocumentApprovalStatus
                )
              }
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            >
              <option value="pending_or_draft">نیازمند بررسی / تأیید نهایی</option>
              <option value="in_review">در کارتابل بررسی مدیریت</option>
              <option value="draft">پیش‌نویس</option>
              <option value="approved">تأیید نهایی‌شده</option>
              <option value="rejected">برگشت‌خورده برای اصلاح</option>
              <option value="all">همه وضعیت‌ها</option>
            </select>
          )}
        </div>

        {/* Tab 1: Journal Vouchers */}
        {tab === 'vouchers' && (
          <div className="divide-y divide-slate-200">
            {filteredVouchers.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                <div className="text-sm font-bold text-slate-800">
                  سندی در این وضعیت وجود ندارد
                </div>
                <p className="text-xs text-slate-500">
                  تمامی اسناد موردنظر تأیید نهایی شده‌اند یا فیلتر دیگری انتخاب کنید.
                </p>
              </div>
            ) : (
              filteredVouchers.map((jv) => {
                const st: DocumentApprovalStatus = jv.approvalStatus ?? 'draft';
                const meta = APPROVAL_META[st];
                return (
                  <div
                    key={jv.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 tabular-nums">
                          سند {jv.voucherNumber}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold border rounded-md ${meta.className}`}
                        >
                          {meta.label}
                        </span>
                        {jv.isBalanced ? (
                          <span className="px-2 py-0.5 text-[11px] font-medium bg-emerald-50 text-emerald-700 rounded-md">
                            تراز است
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 rounded-md">
                            <AlertCircle className="w-3 h-3" />
                            <span>نامتوازن</span>
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 truncate">{jv.description}</div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                        <span>تاریخ: {formatJalaliDate(jv.date)}</span>
                        <span>بدهکار: {formatToman(jv.totalDebit)}</span>
                        <span>بستانکار: {formatToman(jv.totalCredit)}</span>
                        {jv.approvedBy && <span>تأییدکننده: {jv.approvedBy}</span>}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewVoucher(jv)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>مشاهده / دریافت سند</span>
                      </button>

                      {st === 'draft' && (
                        <button
                          type="button"
                          onClick={() => setJournalVoucherApprovalStatus(jv.id, 'in_review')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>ارسال به کارتابل</span>
                        </button>
                      )}

                      {isAdmin && st !== 'approved' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setJournalVoucherApprovalStatus(jv.id, 'rejected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>برگشت</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setJournalVoucherApprovalStatus(jv.id, 'approved')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>تأیید نهایی</span>
                          </button>
                        </>
                      )}

                      {isAdmin && st === 'approved' && (
                        <button
                          type="button"
                          onClick={() => setJournalVoucherApprovalStatus(jv.id, 'in_review')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>بازگشایی بررسی</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: Paper & Digital Checks */}
        {tab === 'checks' && (
          <div className="divide-y divide-slate-200">
            {filteredChecks.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <Clock className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="text-sm font-bold text-slate-800">
                  چکی در این وضعیت ثبت نشده است
                </div>
              </div>
            ) : (
              filteredChecks.map((chk) => {
                const st: DocumentApprovalStatus = chk.approvalStatus ?? 'draft';
                const meta = APPROVAL_META[st];
                const isDigital = chk.checkFormat === 'digital';
                const linkedJv = chk.journalVoucherId
                  ? state.journalVouchers.find((v) => v.id === chk.journalVoucherId)
                  : undefined;

                return (
                  <div
                    key={chk.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 tabular-nums">
                          چک {chk.serialNumber}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                            isDigital
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                              : 'bg-stone-100 text-stone-700 border-stone-200'
                          }`}
                        >
                          {isDigital ? 'چک دیجیتال (الکترونیک)' : 'چک کاغذی'}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold border rounded-md ${meta.className}`}
                        >
                          {meta.label}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                        <span>{chk.type === 'received' ? 'دریافتی از' : 'پرداختی به'}: {chk.contactName}</span>
                        <span>بانک: {chk.bankName}</span>
                        <span>مبلغ: {formatToman(chk.amount)}</span>
                        <span>سررسید: {formatJalaliDate(chk.dueDate)}</span>
                        {chk.sayadId && <span className="font-mono">صیادی: {chk.sayadId}</span>}
                        {chk.digitalAuthCode && <span className="font-mono">کد دیجیتال: {chk.digitalAuthCode}</span>}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setReceiptCheck(chk)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>رسید چک</span>
                      </button>
                      {linkedJv && (
                        <button
                          type="button"
                          onClick={() => setPreviewVoucher(linkedJv)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>سند {linkedJv.voucherNumber}</span>
                        </button>
                      )}
                      {isAdmin && st !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => setCheckApprovalStatus(chk.id, 'approved')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>تأیید نهایی</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 3: Treasury Operations (Receipts, Payments, Barter/Clearing) */}
        {tab === 'treasury' && (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs border-collapse min-w-[700px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="p-3">شماره سند</th>
                  <th className="p-3">نوع عملیات</th>
                  <th className="p-3">روش (نقد / چک / تهاتر)</th>
                  <th className="p-3">طرف‌حساب</th>
                  <th className="p-3">تاریخ</th>
                  <th className="p-3 text-left">مبلغ</th>
                  <th className="p-3 text-center">سند حسابداری</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleTransactions.slice(0, 60).map((tx) => {
                  const jv = tx.journalVoucherId
                    ? state.journalVouchers.find((v) => v.id === tx.journalVoucherId)
                    : undefined;
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="p-3 font-bold tabular-nums">{tx.voucherNumber}</td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-md font-semibold ${
                            tx.type === 'receipt'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-rose-50 text-rose-800'
                          }`}
                        >
                          {tx.type === 'receipt' ? 'دریافت وجه' : 'پرداخت وجه'}
                        </span>
                      </td>
                      <td className="p-3">
                        {tx.method === 'barter'
                          ? 'تهاتر (غیرنقدی)'
                          : tx.method === 'check'
                            ? 'چک'
                            : tx.method === 'pos'
                              ? 'کارتخوان (POS)'
                              : tx.method === 'card_to_card'
                                ? 'کارت به کارت'
                                : tx.method === 'bank_transfer'
                                  ? 'حواله بانکی'
                                  : 'نقدی'}
                      </td>
                      <td className="p-3 font-medium text-slate-900">{tx.contactName}</td>
                      <td className="p-3 tabular-nums text-slate-600">
                        {formatJalaliDate(tx.date)}
                      </td>
                      <td className="p-3 text-left font-bold tabular-nums">
                        {formatToman(tx.amount)}
                      </td>
                      <td className="p-3 text-center">
                        {jv ? (
                          <button
                            type="button"
                            onClick={() => setPreviewVoucher(jv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md"
                          >
                            <Printer className="w-3 h-3" />
                            <span>سند {jv.voucherNumber}</span>
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Voucher Preview & Print */}
      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
      />

      {/* Check Receipt Print Modal */}
      <Modal
        open={Boolean(receiptCheck)}
        onClose={() => setReceiptCheck(null)}
        title={
          receiptCheck
            ? `رسید ${receiptCheck.checkFormat === 'digital' ? 'چک دیجیتال' : 'چک کاغذی'} شماره ${receiptCheck.serialNumber}`
            : 'رسید چک'
        }
        subtitle="جهت دریافت و چاپ نسخه رسمی سند چک"
        size="md"
      >
        {receiptCheck && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl border border-slate-300 bg-slate-50/70 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">نوع چک:</span>
                <span className="font-bold text-slate-900">
                  {receiptCheck.checkFormat === 'digital' ? 'چک دیجیتال (الکترونیک صیادی)' : 'چک کاغذی'} —{' '}
                  {receiptCheck.type === 'received' ? 'دریافتی' : 'پرداختی'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">طرف‌حساب:</span>
                <span className="font-bold text-slate-900">{receiptCheck.contactName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">بانک و شعبه:</span>
                <span className="font-semibold text-slate-800">
                  {receiptCheck.bankName} {receiptCheck.branchName ? `— ${receiptCheck.branchName}` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">شناسه صیادی:</span>
                <span className="font-mono font-bold">{receiptCheck.sayadId || '—'}</span>
              </div>
              {receiptCheck.digitalAuthCode && (
                <div className="flex justify-between">
                  <span className="text-slate-500">کد رهگیری / امضای دیجیتال:</span>
                  <span className="font-mono font-bold">{receiptCheck.digitalAuthCode}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">تاریخ صدور / سررسید:</span>
                <span className="tabular-nums font-semibold">
                  {formatJalaliDate(receiptCheck.issueDate)} تا {formatJalaliDate(receiptCheck.dueDate)}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-300 text-sm">
                <span className="font-bold text-slate-700">مبلغ چک:</span>
                <span className="font-extrabold text-teal-900 tabular-nums">
                  {formatToman(receiptCheck.amount)}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Printer className="w-4 h-4" />
                <span>چاپ رسید چک</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
