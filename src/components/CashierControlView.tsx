import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Eye,
  FileText,
  Lock,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  AppUser,
  CashierShift,
  CashierShiftScopeMode,
  Invoice,
  PermissionMap,
} from '../types/store';
import {
  type ChannelTotals,
  computeCashierPerformance,
  computeShiftSummary,
  extractInvoiceChannels,
  formatShiftTime,
  getDiscrepancyMeta,
  invoiceHasChannel,
  PAYMENT_CHANNEL_LABELS,
} from '../utils/cashierShift';
import {
  daysAgoISO,
  formatJalaliDate,
  formatNumber,
  formatToman,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { Modal } from './Modal';
import { InvoicePreviewModal } from './InvoicePreviewModal';

type SubTab = 'shifts' | 'performance' | 'channels';
type DatePreset = 'today' | '7d' | '30d' | 'all' | 'custom';
type ShiftStatusFilter = 'all' | 'open' | 'closed' | 'discrepancy' | 'pending_approval';

interface CashierControlViewProps {
  currentUser: AppUser;
  isAdmin: boolean;
  permissions: PermissionMap;
}

const FLOAT_PRESETS = [0, 500000, 1000000, 2000000, 5000000];

export const CashierControlView: React.FC<CashierControlViewProps> = ({
  currentUser,
  isAdmin,
  permissions,
}) => {
  const { state, openCashierShift, closeCashierShift, approveCashierShift, deleteCashierShift } =
    useStore();

  const canManageAllCashiers = isAdmin || permissions.users_manage || permissions.reports_profit;
  const shifts = useMemo(() => state.cashierShifts ?? [], [state.cashierShifts]);
  const cashAccounts = useMemo(
    () => state.financialAccounts.filter((a) => a.type === 'cash' && a.isActive),
    [state.financialAccounts]
  );

  const [subTab, setSubTab] = useState<SubTab>('shifts');

  // Shared Date Range Filter for Performance & Channels
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [customFrom, setCustomFrom] = useState<string>(() => daysAgoISO(30));
  const [customTo, setCustomTo] = useState<string>(() => todayISODate());

  const { dateFrom, dateTo } = useMemo(() => {
    const today = todayISODate();
    if (datePreset === 'today') return { dateFrom: today, dateTo: today };
    if (datePreset === '7d') return { dateFrom: daysAgoISO(6), dateTo: today };
    if (datePreset === '30d') return { dateFrom: daysAgoISO(29), dateTo: today };
    if (datePreset === 'custom') return { dateFrom: customFrom || undefined, dateTo: customTo || undefined };
    return { dateFrom: undefined, dateTo: undefined };
  }, [datePreset, customFrom, customTo]);

  // Shifts Filter
  const [shiftSearch, setShiftSearch] = useState('');
  const [shiftFilter, setShiftFilter] = useState<ShiftStatusFilter>('all');

  // Channels Filter
  const [channelFilter, setChannelFilter] = useState<'all' | keyof ChannelTotals>('all');
  const [channelCashierFilter, setChannelCashierFilter] = useState<string>('all');
  const [channelSearch, setChannelSearch] = useState('');

  // Modals
  const [openModalVisible, setOpenModalVisible] = useState(false);
  const [newShiftCashierId, setNewShiftCashierId] = useState<string>(currentUser.id);
  const [newShiftAccountId, setNewShiftAccountId] = useState<string>(
    cashAccounts.find((a) => a.id === currentUser.defaultCashAccountId)?.id ??
      cashAccounts[0]?.id ??
      ''
  );
  const [newShiftFloat, setNewShiftFloat] = useState<string>('1000000');
  const [newShiftScope, setNewShiftScope] = useState<CashierShiftScopeMode>('cashier_only');
  const [newShiftNotes, setNewShiftNotes] = useState('');
  const [openError, setOpenError] = useState('');

  const [closingShift, setClosingShift] = useState<CashierShift | null>(null);
  const [countedCashInput, setCountedCashInput] = useState('');
  const [countedPosInput, setCountedPosInput] = useState('');
  const [countedC2cInput, setCountedC2cInput] = useState('');
  const [countedBankInput, setCountedBankInput] = useState('');
  const [handoverToName, setHandoverToName] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [closeError, setCloseError] = useState('');

  const [detailShift, setDetailShift] = useState<CashierShift | null>(null);
  const [confirmDeleteShift, setConfirmDeleteShift] = useState<CashierShift | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);

  // Scoped shifts (non-admins see their own shifts only)
  const visibleShifts = useMemo(() => {
    const base = canManageAllCashiers
      ? shifts
      : shifts.filter((s) => s.cashierId === currentUser.id);
    const q = shiftSearch.trim().toLowerCase();
    return base.filter((s) => {
      if (shiftFilter === 'open' && s.status !== 'open') return false;
      if (shiftFilter === 'closed' && s.status !== 'closed') return false;
      if (
        shiftFilter === 'discrepancy' &&
        (s.status !== 'closed' || Math.abs(s.totalDifference ?? 0) === 0)
      ) {
        return false;
      }
      if (
        shiftFilter === 'pending_approval' &&
        (s.status !== 'closed' || s.approvedByAdmin)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.shiftNumber.toLowerCase().includes(q) ||
        s.cashierName.toLowerCase().includes(q) ||
        (s.registerAccountName ?? '').toLowerCase().includes(q) ||
        (s.handoverToName ?? '').toLowerCase().includes(q)
      );
    });
  }, [shifts, canManageAllCashiers, currentUser.id, shiftSearch, shiftFilter]);

  const openShifts = useMemo(() => {
    const base = canManageAllCashiers
      ? shifts
      : shifts.filter((s) => s.cashierId === currentUser.id);
    return base.filter((s) => s.status === 'open');
  }, [shifts, canManageAllCashiers, currentUser.id]);

  // Top KPI Metrics
  const kpiStats = useMemo(() => {
    const today = todayISODate();
    const todaySales = state.invoices
      .filter((inv) => inv.type === 'sale' && inv.date === today)
      .filter((inv) => canManageAllCashiers || inv.cashierId === currentUser.id)
      .reduce((s, inv) => s + inv.totalAmount, 0);

    const closedShifts = (
      canManageAllCashiers ? shifts : shifts.filter((s) => s.cashierId === currentUser.id)
    ).filter((s) => s.status === 'closed');

    const totalNetDiff = closedShifts.reduce((s, sh) => s + (sh.totalDifference ?? 0), 0);
    const pendingApprovals = closedShifts.filter((s) => !s.approvedByAdmin).length;

    return {
      openCount: openShifts.length,
      closedCount: closedShifts.length,
      totalNetDiff,
      pendingApprovals,
      todaySales,
    };
  }, [state.invoices, shifts, openShifts.length, canManageAllCashiers, currentUser.id]);

  // Performance summary
  const performance = useMemo(() => {
    const relevantUsers = canManageAllCashiers
      ? state.users
      : state.users.filter((u) => u.id === currentUser.id);
    return computeCashierPerformance(relevantUsers, state.invoices, shifts, dateFrom, dateTo);
  }, [state.users, state.invoices, shifts, canManageAllCashiers, currentUser.id, dateFrom, dateTo]);

  // Channel Audit Invoices
  const channelAudit = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    const filtered = state.invoices
      .filter((inv) => inv.type === 'sale')
      .filter((inv) => {
        if (dateFrom && inv.date < dateFrom) return false;
        if (dateTo && inv.date > dateTo) return false;
        if (!canManageAllCashiers && inv.cashierId !== currentUser.id) return false;
        if (channelCashierFilter !== 'all') {
          if (channelCashierFilter === 'unassigned') {
            if (inv.cashierId) return false;
          } else if (inv.cashierId !== channelCashierFilter) {
            return false;
          }
        }
        if (channelFilter !== 'all' && !invoiceHasChannel(inv, channelFilter)) return false;
        if (!q) return true;
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.contactName.toLowerCase().includes(q) ||
          (inv.cashierName ?? '').toLowerCase().includes(q)
        );
      });

    const totals: ChannelTotals = {
      cash: 0,
      pos: 0,
      card_to_card: 0,
      bank_transfer: 0,
      check: 0,
      barter: 0,
      credit: 0,
    };
    let grandTotal = 0;
    for (const inv of filtered) {
      grandTotal += inv.totalAmount;
      const ch = extractInvoiceChannels(inv);
      totals.cash += ch.cash;
      totals.pos += ch.pos;
      totals.card_to_card += ch.card_to_card;
      totals.bank_transfer += ch.bank_transfer;
      totals.check += ch.check;
      totals.barter += ch.barter;
      totals.credit += ch.credit;
    }

    return { invoices: filtered, totals, grandTotal };
  }, [
    state.invoices,
    dateFrom,
    dateTo,
    canManageAllCashiers,
    currentUser.id,
    channelCashierFilter,
    channelFilter,
    channelSearch,
  ]);

  const closingSummary = useMemo(
    () =>
      closingShift
        ? computeShiftSummary(closingShift, state.invoices, state.transactions)
        : null,
    [closingShift, state.invoices, state.transactions]
  );

  const detailSummary = useMemo(
    () =>
      detailShift
        ? computeShiftSummary(detailShift, state.invoices, state.transactions)
        : null,
    [detailShift, state.invoices, state.transactions]
  );

  const openStartShiftModal = () => {
    setNewShiftCashierId(currentUser.id);
    setNewShiftAccountId(
      cashAccounts.find((a) => a.id === currentUser.defaultCashAccountId)?.id ??
        cashAccounts[0]?.id ??
        ''
    );
    setNewShiftFloat('1000000');
    setNewShiftScope('cashier_only');
    setNewShiftNotes('');
    setOpenError('');
    setOpenModalVisible(true);
  };

  const openShiftDraftPayload = useMemo(
    () => ({
      newShiftCashierId,
      newShiftAccountId,
      newShiftFloat,
      newShiftScope,
      newShiftNotes,
    }),
    [newShiftCashierId, newShiftAccountId, newShiftFloat, newShiftScope, newShiftNotes]
  );

  const { clearSavedDraft: clearOpenShiftDraft } = useFormCrashDraft<typeof openShiftDraftPayload>({
    formId: 'cashier_open_shift_form',
    view: 'cashier_control',
    label: 'فرم افتتاح شیفت صندوق',
    summary: newShiftNotes.trim().slice(0, 30) || undefined,
    isDirty: openModalVisible && (newShiftNotes.trim().length > 0 || newShiftFloat !== '1000000'),
    data: openShiftDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setNewShiftCashierId(d.newShiftCashierId || currentUser.id);
      setNewShiftAccountId(d.newShiftAccountId || '');
      setNewShiftFloat(d.newShiftFloat || '1000000');
      setNewShiftScope(d.newShiftScope ?? 'cashier_only');
      setNewShiftNotes(d.newShiftNotes || '');
      setOpenError('');
      setOpenModalVisible(true);
    },
  });

  const closeShiftDraftPayload = useMemo(
    () => ({
      closingShiftId: closingShift?.id ?? null,
      countedCashInput,
      countedPosInput,
      countedC2cInput,
      countedBankInput,
      handoverToName,
      closeNotes,
    }),
    [closingShift, countedCashInput, countedPosInput, countedC2cInput, countedBankInput, handoverToName, closeNotes]
  );

  const { clearSavedDraft: clearCloseShiftDraft } = useFormCrashDraft<typeof closeShiftDraftPayload>({
    formId: 'cashier_close_shift_form',
    view: 'cashier_control',
    label: 'فرم بستن و تحویل صندوق',
    summary: handoverToName.trim() || closeNotes.trim().slice(0, 30) || undefined,
    isDirty: Boolean(closingShift) && (handoverToName.trim().length > 0 || closeNotes.trim().length > 0 || countedCashInput.trim().length > 0),
    data: closeShiftDraftPayload,
    onRestore: (d) => {
      if (!d || !d.closingShiftId) return;
      const found = (state.cashierShifts ?? []).find((s) => s.id === d.closingShiftId);
      if (!found) return;
      setClosingShift(found);
      setCountedCashInput(d.countedCashInput || '');
      setCountedPosInput(d.countedPosInput || '');
      setCountedC2cInput(d.countedC2cInput || '');
      setCountedBankInput(d.countedBankInput || '');
      setHandoverToName(d.handoverToName || '');
      setCloseNotes(d.closeNotes || '');
      setCloseError('');
    },
  });

  const handleOpenShiftSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setOpenError('');
    const targetUser =
      state.users.find((u) => u.id === newShiftCashierId) ?? currentUser;
    const targetAcc = cashAccounts.find((a) => a.id === newShiftAccountId);
    const openingFloat = Math.max(0, Number(newShiftFloat.replace(/[^\d]/g, '')) || 0);

    const res = openCashierShift({
      cashierId: targetUser.id,
      cashierName: targetUser.fullName,
      registerAccountId: targetAcc?.id,
      registerAccountName: targetAcc?.name ?? 'صندوق اصلی',
      date: todayISODate(),
      openingFloat,
      scopeMode: newShiftScope,
      notes: newShiftNotes,
    });

    if (!res.ok) {
      setOpenError(res.error ?? 'خطا در افتتاح شیفت صندوقدار.');
      return;
    }
    clearOpenShiftDraft();
    setOpenModalVisible(false);
  };

  const startCloseShift = (shift: CashierShift) => {
    const summary = computeShiftSummary(shift, state.invoices, state.transactions);
    setClosingShift(shift);
    setCountedCashInput(String(summary.expectedCash));
    setCountedPosInput(String(summary.expectedPos));
    setCountedC2cInput(String(summary.expectedCardToCard));
    setCountedBankInput(String(summary.expectedBankTransfer));
    setHandoverToName('');
    setCloseNotes(shift.notes ?? '');
    setCloseError('');
  };

  const parseAmount = (raw: string) => Math.max(0, Number(raw.replace(/[^\d]/g, '')) || 0);

  const handleCloseShiftSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!closingShift) return;
    setCloseError('');
    const res = closeCashierShift(closingShift.id, {
      countedCash: parseAmount(countedCashInput),
      countedPos: parseAmount(countedPosInput),
      countedCardToCard: parseAmount(countedC2cInput),
      countedBankTransfer: parseAmount(countedBankInput),
      handoverToName,
      notes: closeNotes,
    });
    if (!res.ok) {
      setCloseError(res.error ?? 'ثبت تحویل صندوق ناموفق بود.');
      return;
    }
    const completed = res.shift ?? null;
    clearCloseShiftDraft();
    setClosingShift(null);
    if (completed) setDetailShift(completed);
  };

  const liveDiffPreview = useMemo(() => {
    if (!closingSummary) return null;
    const cashDiff = parseAmount(countedCashInput) - closingSummary.expectedCash;
    const posDiff = parseAmount(countedPosInput) - closingSummary.expectedPos;
    const c2cDiff = parseAmount(countedC2cInput) - closingSummary.expectedCardToCard;
    const bankDiff = parseAmount(countedBankInput) - closingSummary.expectedBankTransfer;
    return {
      cashDiff,
      posDiff,
      c2cDiff,
      bankDiff,
      totalDiff: cashDiff + posDiff + c2cDiff + bankDiff,
    };
  }, [closingSummary, countedCashInput, countedPosInput, countedC2cInput, countedBankInput]);

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">
            کنترل عملکرد صندوقدار و تحویل صندوق
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            افتتاح و تحویل شیفت، تطبیق نقدی و پایانه کارتخوان (پوز)، بررسی فروش‌های نسیه و صدور صورت‌جلسه
          </p>
        </div>
        <button
          type="button"
          onClick={openStartShiftModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>شروع شیفت / افتتاح صندوق</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">شیفت‌های باز فعلی</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(kpiStats.openCount)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">در حال فروش و آماده تحویل</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">فروش ثبت‌شده امروز</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {formatToman(kpiStats.todaySales)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">جمع کل فاکتورهای فروش روز جاری</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">تراز کل کسری / اضافی صندوق‌ها</div>
          <div
            className={`text-2xl font-extrabold mt-1.5 tabular-nums ${
              getDiscrepancyMeta(kpiStats.totalNetDiff).toneClass
            }`}
          >
            {kpiStats.totalNetDiff > 0 ? '+' : ''}
            {formatToman(kpiStats.totalNetDiff)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {getDiscrepancyMeta(kpiStats.totalNetDiff).label} · {formatNumber(kpiStats.closedCount)}{' '}
            شیفت تحویل‌شده
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">صورت‌جلسه در انتظار تأیید مدیر</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {formatNumber(kpiStats.pendingApprovals)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">شیفت‌های تحویل‌شده تأییدنشده</div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-1.5 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max" role="tablist">
          {(
            [
              { id: 'shifts', label: 'تحویل صندوق و شیفت‌ها', icon: Lock },
              { id: 'performance', label: 'عملکرد صندوقدارها', icon: UserCheck },
              { id: 'channels', label: 'بررسی نقدی، کارتخوان و نسیه', icon: Wallet },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-teal-700 text-white font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Shared Date Filter Bar for Performance & Channels */}
      {subTab !== 'shifts' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
            {(
              [
                { id: 'today', label: 'امروز' },
                { id: '7d', label: '۷ روز اخیر' },
                { id: '30d', label: '۳۰ روز اخیر' },
                { id: 'all', label: 'همه' },
                { id: 'custom', label: 'بازه دلخواه' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setDatePreset(p.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  datePreset === p.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {datePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500">از:</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs tabular-nums"
              />
              <span className="text-slate-500">تا:</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs tabular-nums"
              />
            </div>
          )}
        </div>
      )}

      {/* ---------------- TAB 1: SHIFTS & HANDOVER ---------------- */}
      {subTab === 'shifts' && (
        <div className="space-y-5">
          {/* Active Open Shifts */}
          {openShifts.length > 0 && (
            <div className="space-y-3">
              <div className="text-xs font-bold text-slate-700">شیفت‌های باز و در حال فعالیت</div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {openShifts.map((sh) => {
                  const live = computeShiftSummary(sh, state.invoices, state.transactions);
                  return (
                    <div
                      key={sh.id}
                      className="bg-white border border-teal-200 rounded-xl p-5 space-y-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-extrabold text-slate-900">
                              شیفت {sh.shiftNumber}
                            </span>
                            <span className="text-xs text-slate-400">·</span>
                            <span className="text-sm font-semibold text-teal-800">
                              {sh.cashierName}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 mt-1 tabular-nums">
                            {sh.registerAccountName || 'صندوق اصلی'} · شروع:{' '}
                            {formatJalaliDate(sh.date)} ساعت {formatShiftTime(sh.openedAt)} ·
                            {sh.scopeMode === 'all_in_window'
                              ? ' کل فروش‌های بازه'
                              : ' فقط فروش‌های این صندوقدار'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => startCloseShift(sh)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>بستن و تحویل صندوق</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
                        <div>
                          <div className="text-slate-500">نقدی انتظاری صندوق</div>
                          <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                            {formatToman(live.expectedCash)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">کارتخوان (پوز)</div>
                          <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                            {formatToman(live.expectedPos)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">کارت به کارت</div>
                          <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                            {formatToman(live.expectedCardToCard)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">نسیه (اعتباری)</div>
                          <div className="font-bold text-amber-700 mt-0.5 tabular-nums">
                            {formatToman(live.expectedCredit)}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="tabular-nums">
                          تنخواه اول شیفت: {formatToman(sh.openingFloat)} · تعداد فاکتور:{' '}
                          {toPersianDigits(live.invoiceCount)} · فروش کل:{' '}
                          {formatToman(live.totalSales)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDetailShift(sh)}
                          className="text-teal-700 font-semibold hover:underline"
                        >
                          مشاهده ریز عملیات شیفت
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Shift History Ledger */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative w-full md:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={shiftSearch}
                  onChange={(e) => setShiftSearch(e.target.value)}
                  placeholder="جستجو در شماره شیفت، صندوقدار یا تحویل‌گیرنده..."
                  className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
                {(
                  [
                    { id: 'all', label: 'همه' },
                    { id: 'open', label: 'باز' },
                    { id: 'closed', label: 'تحویل‌شده' },
                    { id: 'discrepancy', label: 'دارای مغایرت' },
                    { id: 'pending_approval', label: 'منتظر تأیید' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setShiftFilter(f.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      shiftFilter === f.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {visibleShifts.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <Wallet className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-700">
                  هنوز شیفت یا تحویل صندوقی ثبت نشده است
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                  برای کنترل دقیق صندوق نقدی، پایانه کارتخوان (پوز)، کارت به کارت و فروش‌های نسیه هر
                  صندوقدار، یک شیفت جدید افتتاح کنید.
                </p>
                <button
                  type="button"
                  onClick={openStartShiftModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  <Plus className="w-4 h-4" />
                  <span>افتتاح اولین شیفت</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">شماره شیفت</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">صندوقدار / صندوق</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">تاریخ و بازه</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">فروش کل</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">مغایرت نقدی</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">مغایرت کارتخوان</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">نسیه</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">وضعیت</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap text-left">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleShifts.map((sh) => {
                      const live =
                        sh.status === 'open'
                          ? computeShiftSummary(sh, state.invoices, state.transactions)
                          : null;
                      const sales = sh.status === 'closed' ? sh.totalSales ?? 0 : live?.totalSales ?? 0;
                      const credit =
                        sh.status === 'closed' ? sh.expectedCredit ?? 0 : live?.expectedCredit ?? 0;
                      const cashDiff = sh.cashDifference ?? 0;
                      const posDiff = sh.posDifference ?? 0;
                      const cashMeta = getDiscrepancyMeta(cashDiff);
                      const posMeta = getDiscrepancyMeta(posDiff);

                      return (
                        <tr key={sh.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap tabular-nums">
                            {sh.shiftNumber}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">{sh.cashierName}</div>
                            <div className="text-[11px] text-slate-500">
                              {sh.registerAccountName || 'صندوق اصلی'}
                              {sh.handoverToName ? ` · تحویل به: ${sh.handoverToName}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-600">
                            <div>{formatJalaliDate(sh.date)}</div>
                            <div className="text-[11px] text-slate-400">
                              {formatShiftTime(sh.openedAt)} تا{' '}
                              {sh.closedAt ? formatShiftTime(sh.closedAt) : 'اکنون'}
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums font-semibold text-slate-900">
                            {formatToman(sales)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                            {sh.status === 'closed' ? (
                              <span className={`font-semibold ${cashMeta.toneClass}`}>
                                {cashDiff > 0 ? '+' : ''}
                                {formatToman(cashDiff)}
                              </span>
                            ) : (
                              <span className="text-slate-400">باز</span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                            {sh.status === 'closed' ? (
                              <span className={`font-semibold ${posMeta.toneClass}`}>
                                {posDiff > 0 ? '+' : ''}
                                {formatToman(posDiff)}
                              </span>
                            ) : (
                              <span className="text-slate-400">باز</span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums text-amber-700 font-medium">
                            {formatToman(credit)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {sh.status === 'open' ? (
                              <span className="text-teal-700 font-semibold">در حال فعالیت</span>
                            ) : sh.approvedByAdmin ? (
                              <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                تأیید مدیر
                              </span>
                            ) : (
                              <span className="text-slate-600 font-medium">تحویل‌شده · منتظر تأیید</span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              {sh.status === 'open' && (
                                <button
                                  type="button"
                                  onClick={() => startCloseShift(sh)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-teal-800 rounded-md"
                                >
                                  تحویل
                                </button>
                              )}
                              {sh.status === 'closed' && canManageAllCashiers && !sh.approvedByAdmin && (
                                <button
                                  type="button"
                                  onClick={() => approveCashierShift(sh.id, currentUser.fullName)}
                                  className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md"
                                  title="تأیید صورت‌جلسه توسط مدیر"
                                >
                                  <ShieldCheck className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setDetailShift(sh)}
                                className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-md"
                                title="مشاهده و چاپ صورت‌جلسه"
                              >
                                <Printer className="w-4 h-4" />
                              </button>
                              {canManageAllCashiers && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteShift(sh)}
                                  className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md"
                                  title="حذف شیفت"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- TAB 2: CASHIER PERFORMANCE ---------------- */}
      {subTab === 'performance' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  جدول مقایسه‌ای عملکرد صندوقدارها
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  تفکیک فروش هر کاربر بر اساس نقدی، کارتخوان (پوز)، کارت به کارت، بانکی، نسیه، تخفیف و مغایرت صندوق
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">صندوقدار</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">فاکتورها</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">جمع فروش</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">نقدی</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">کارتخوان</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">کارت به کارت</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">نسیه (٪ از فروش)</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">تخفیف‌ها</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">ترکیب پرداخت</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">تراز صندوق‌ها</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {performance.rows.map((row) => {
                    const total = row.totalSales || 1;
                    const cashPct = Math.round((row.channels.cash / total) * 100);
                    const posPct = Math.round((row.channels.pos / total) * 100);
                    const c2cPct = Math.round(
                      ((row.channels.card_to_card + row.channels.bank_transfer) / total) * 100
                    );
                    const creditPct = Math.max(0, 100 - cashPct - posPct - c2cPct);
                    const diffMeta = getDiscrepancyMeta(row.netCashDifference + row.netPosDifference);

                    return (
                      <tr key={row.userId} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{row.fullName}</div>
                          <div className="text-[11px] text-slate-500">
                            {row.username}
                            {row.openShift ? ` · شیفت باز ${row.openShift.shiftNumber}` : ''}
                            {!row.isActive ? ' · غیرفعال' : ''}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums font-semibold text-slate-700">
                          {toPersianDigits(row.invoiceCount)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums font-bold text-slate-900">
                          {formatToman(row.totalSales)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums text-emerald-700 font-medium">
                          {formatToman(row.channels.cash)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums text-sky-700 font-medium">
                          {formatToman(row.channels.pos)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums text-indigo-700 font-medium">
                          {formatToman(row.channels.card_to_card)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums">
                          <span className="text-amber-700 font-semibold">
                            {formatToman(row.channels.credit)}
                          </span>
                          {row.totalSales > 0 && (
                            <span className="text-slate-400 mr-1">
                              ({toPersianDigits(row.creditPercent)}٪)
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums text-slate-600">
                          {formatToman(row.totalDiscount)}
                        </td>
                        <td className="py-3.5 px-4 min-w-[140px]">
                          {row.totalSales > 0 ? (
                            <div className="space-y-1">
                              <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-100">
                                {cashPct > 0 && (
                                  <div
                                    className="bg-emerald-600"
                                    style={{ width: `${cashPct}%` }}
                                    title={`نقدی: ${cashPct}%`}
                                  />
                                )}
                                {posPct > 0 && (
                                  <div
                                    className="bg-sky-600"
                                    style={{ width: `${posPct}%` }}
                                    title={`کارتخوان: ${posPct}%`}
                                  />
                                )}
                                {c2cPct > 0 && (
                                  <div
                                    className="bg-indigo-500"
                                    style={{ width: `${c2cPct}%` }}
                                    title={`کارت به کارت و بانکی: ${c2cPct}%`}
                                  />
                                )}
                                {creditPct > 0 && (
                                  <div
                                    className="bg-amber-500"
                                    style={{ width: `${creditPct}%` }}
                                    title={`نسیه: ${creditPct}%`}
                                  />
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums">
                          {row.closedShiftCount === 0 ? (
                            <span className="text-slate-400">بدون تحویل</span>
                          ) : (
                            <div>
                              <span className={`font-semibold ${diffMeta.toneClass}`}>
                                {row.netCashDifference + row.netPosDifference > 0 ? '+' : ''}
                                {formatToman(row.netCashDifference + row.netPosDifference)}
                              </span>
                              <div className="text-[11px] text-slate-400">
                                {toPersianDigits(row.closedShiftCount)} شیفت
                                {row.discrepancyCount > 0
                                  ? ` · ${toPersianDigits(row.discrepancyCount)} مغایرت`
                                  : ''}
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {/* Historical / unassigned invoices row for 100% reconciliation */}
                  {canManageAllCashiers && performance.unassignedInvoiceCount > 0 && (
                    <tr className="bg-slate-50/80 text-slate-600">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-700">
                          فاکتورهای قبلی (بدون انتساب صندوقدار)
                        </div>
                        <div className="text-[11px] text-slate-400">
                          ثبت‌شده پیش از فعال‌سازی ثبت خودکار صندوقدار
                        </div>
                      </td>
                      <td className="py-3 px-4 tabular-nums font-semibold">
                        {toPersianDigits(performance.unassignedInvoiceCount)}
                      </td>
                      <td className="py-3 px-4 tabular-nums font-semibold text-slate-800">
                        {formatToman(performance.unassignedTotalSales)}
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        {formatToman(performance.unassignedChannels.cash)}
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        {formatToman(performance.unassignedChannels.pos)}
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        {formatToman(performance.unassignedChannels.card_to_card)}
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        {formatToman(performance.unassignedChannels.credit)}
                      </td>
                      <td className="py-3 px-4">—</td>
                      <td className="py-3 px-4">—</td>
                      <td className="py-3 px-4">—</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Color Legend */}
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                نقدی
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-sky-600" />
                کارتخوان (پوز)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500" />
                کارت به کارت و بانکی
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                نسیه (اعتباری)
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 3: PAYMENT CHANNELS AUDIT ---------------- */}
      {subTab === 'channels' && (
        <div className="space-y-4">
          {/* Totals Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {[
              { key: 'all' as const, label: 'جمع کل فروش', val: channelAudit.grandTotal, cls: 'text-slate-900' },
              { key: 'cash' as const, label: 'نقدی', val: channelAudit.totals.cash, cls: 'text-emerald-700' },
              { key: 'pos' as const, label: 'کارتخوان (پوز)', val: channelAudit.totals.pos, cls: 'text-sky-700' },
              { key: 'card_to_card' as const, label: 'کارت به کارت', val: channelAudit.totals.card_to_card, cls: 'text-indigo-700' },
              { key: 'bank_transfer' as const, label: 'واریز بانکی', val: channelAudit.totals.bank_transfer, cls: 'text-slate-700' },
              { key: 'credit' as const, label: 'نسیه (مانده)', val: channelAudit.totals.credit, cls: 'text-amber-700' },
            ].map((item) => {
              const selected = channelFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setChannelFilter(item.key)}
                  className={`p-3.5 text-right rounded-xl border transition-colors ${
                    selected
                      ? 'bg-teal-50/70 border-teal-700'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-[11px] text-slate-500">{item.label}</div>
                  <div className={`text-sm font-extrabold mt-1 tabular-nums ${item.cls}`}>
                    {formatToman(item.val)}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative w-full md:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={channelSearch}
                  onChange={(e) => setChannelSearch(e.target.value)}
                  placeholder="جستجو شماره فاکتور، مشتری یا صندوقدار..."
                  className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canManageAllCashiers && (
                  <select
                    value={channelCashierFilter}
                    onChange={(e) => setChannelCashierFilter(e.target.value)}
                    className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="all">همه صندوقدارها</option>
                    {state.users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName}
                      </option>
                    ))}
                    <option value="unassigned">بدون انتساب صندوقدار</option>
                  </select>
                )}
                <select
                  value={channelFilter}
                  onChange={(e) =>
                    setChannelFilter(e.target.value as 'all' | keyof ChannelTotals)
                  }
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="all">همه روش‌های پرداخت</option>
                  {Object.entries(PAYMENT_CHANNEL_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">شماره فاکتور</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">تاریخ</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">مشتری</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">صندوقدار</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">مبلغ کل</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">نقدی</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">کارتخوان</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">کارت به کارت</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">نسیه</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap text-left">مشاهده</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {channelAudit.invoices.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-slate-400">
                        فاکتور فروشی با فیلتر انتخاب‌شده یافت نشد.
                      </td>
                    </tr>
                  ) : (
                    channelAudit.invoices.map((inv) => {
                      const ch = extractInvoiceChannels(inv);
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap tabular-nums">
                            {inv.invoiceNumber}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-600">
                            {formatJalaliDate(inv.date)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-slate-800">
                            {inv.contactName}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-slate-600">
                            {inv.cashierName || '—'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums font-bold text-slate-900">
                            {formatToman(inv.totalAmount)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums text-emerald-700">
                            {ch.cash > 0 ? formatToman(ch.cash) : '—'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums text-sky-700">
                            {ch.pos > 0 ? formatToman(ch.pos) : '—'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums text-indigo-700">
                            {ch.card_to_card > 0 ? formatToman(ch.card_to_card) : '—'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums text-amber-700 font-semibold">
                            {ch.credit > 0 ? formatToman(ch.credit) : '—'}
                          </td>
                          <td className="py-3 px-4 text-left whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setPreviewInvoice(inv)}
                              className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md"
                              title="پیش‌نمایش فاکتور"
                            >
                              <Eye className="w-4 h-4" />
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
        </div>
      )}

      {/* ---------------- MODAL 1: OPEN SHIFT ---------------- */}
      <Modal
        open={openModalVisible}
        onClose={() => setOpenModalVisible(false)}
        title="شروع شیفت جدید و افتتاح صندوق"
        subtitle="ثبت تنخواه اول شیفت و اختصاص صندوقدار برای محاسبه دقیق تسویه در پایان شیفت"
        size="md"
      >
        <form onSubmit={handleOpenShiftSubmit} className="space-y-4">
          {canManageAllCashiers && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                صندوقدار / کاربر مسئول
              </label>
              <select
                value={newShiftCashierId}
                onChange={(e) => setNewShiftCashierId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                {state.users
                  .filter((u) => u.isActive)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.username})
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              صندوق نقدی
            </label>
            <select
              value={newShiftAccountId}
              onChange={(e) => setNewShiftAccountId(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            >
              {cashAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              موجودی اولیه صندوق / تنخواه اول شیفت (تومان)
            </label>
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={newShiftFloat}
              onChange={(e) => setNewShiftFloat(e.target.value.replace(/[^\d]/g, ''))}
              className="w-full px-3 py-2 text-sm font-bold text-left border border-slate-300 rounded-lg tabular-nums"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {FLOAT_PRESETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setNewShiftFloat(String(amt))}
                  className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md tabular-nums"
                >
                  {formatNumber(amt)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              محدوده محاسبه فاکتورها در این شیفت
            </label>
            <select
              value={newShiftScope}
              onChange={(e) => setNewShiftScope(e.target.value as CashierShiftScopeMode)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="cashier_only">فقط فاکتورها و دریافت‌های ثبت‌شده توسط این صندوقدار</option>
              <option value="all_in_window">کل فروش‌های صندوق در بازه زمانی این شیفت</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              یادداشت شروع شیفت (اختیاری)
            </label>
            <input
              type="text"
              value={newShiftNotes}
              onChange={(e) => setNewShiftNotes(e.target.value)}
              placeholder="مثلاً: شیفت صبح، دریافت اسکناس خرد..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>

          {openError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{openError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setOpenModalVisible(false)}
              className="px-4 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              افتتاح شیفت
            </button>
          </div>
        </form>
      </Modal>

      {/* ---------------- MODAL 2: CLOSE & HANDOVER ---------------- */}
      <Modal
        open={Boolean(closingShift && closingSummary)}
        onClose={() => setClosingShift(null)}
        title={`بستن و تحویل صندوق — شیفت ${closingShift?.shiftNumber ?? ''}`}
        subtitle="مبالغ واقعی شمارش‌شده صندوق و گزارش پایانه کارتخوان (Z-Report) را با مقادیر سیستم تطبیق دهید"
        size="xl"
      >
        {closingShift && closingSummary && liveDiffPreview && (
          <form onSubmit={handleCloseShiftSubmit} className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs">
              <div>
                <div className="text-slate-500">صندوقدار</div>
                <div className="font-bold text-slate-900 mt-0.5">{closingShift.cashierName}</div>
              </div>
              <div>
                <div className="text-slate-500">تنخواه اول شیفت</div>
                <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                  {formatToman(closingShift.openingFloat)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">تعداد فاکتور / فروش کل</div>
                <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                  {toPersianDigits(closingSummary.invoiceCount)} ·{' '}
                  {formatToman(closingSummary.totalSales)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">فروش نسیه (اعتباری)</div>
                <div className="font-bold text-amber-700 mt-0.5 tabular-nums">
                  {formatToman(closingSummary.expectedCredit)}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">بخش تسویه</th>
                    <th className="py-2.5 px-3 font-semibold">انتظاری سیستم</th>
                    <th className="py-2.5 px-3 font-semibold">شمارش / گزارش دستگاه (تومان)</th>
                    <th className="py-2.5 px-3 font-semibold">مغایرت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[
                    {
                      label: 'صندوق نقدی (شامل تنخواه + نقدی − پرداخت)',
                      icon: Banknote,
                      expected: closingSummary.expectedCash,
                      value: countedCashInput,
                      setter: setCountedCashInput,
                      diff: liveDiffPreview.cashDiff,
                    },
                    {
                      label: 'کارتخوان / پوز (گزارش تسویه پایانه)',
                      icon: CreditCard,
                      expected: closingSummary.expectedPos,
                      value: countedPosInput,
                      setter: setCountedPosInput,
                      diff: liveDiffPreview.posDiff,
                    },
                    {
                      label: 'کارت به کارت (تأیید واریزی‌ها)',
                      icon: CreditCard,
                      expected: closingSummary.expectedCardToCard,
                      value: countedC2cInput,
                      setter: setCountedC2cInput,
                      diff: liveDiffPreview.c2cDiff,
                    },
                    {
                      label: 'واریز بانکی / شبا',
                      icon: FileText,
                      expected: closingSummary.expectedBankTransfer,
                      value: countedBankInput,
                      setter: setCountedBankInput,
                      diff: liveDiffPreview.bankDiff,
                    },
                  ].map((row) => {
                    const Icon = row.icon;
                    const meta = getDiscrepancyMeta(row.diff);
                    return (
                      <tr key={row.label}>
                        <td className="py-3 px-3 font-medium text-slate-800">
                          <span className="inline-flex items-center gap-2">
                            <Icon className="w-4 h-4 text-slate-400 shrink-0" />
                            <span>{row.label}</span>
                          </span>
                        </td>
                        <td className="py-3 px-3 tabular-nums font-bold text-slate-900">
                          {formatToman(row.expected)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              dir="ltr"
                              value={row.value}
                              onChange={(e) => row.setter(e.target.value.replace(/[^\d]/g, ''))}
                              className="w-36 px-2.5 py-1.5 text-xs font-bold text-left border border-slate-300 rounded-lg tabular-nums"
                            />
                            <button
                              type="button"
                              onClick={() => row.setter(String(row.expected))}
                              className="px-2 py-1.5 text-[10px] font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md whitespace-nowrap"
                            >
                              برابر با سیستم
                            </button>
                          </div>
                        </td>
                        <td className={`py-3 px-3 tabular-nums font-bold ${meta.toneClass}`}>
                          {row.diff > 0 ? '+' : ''}
                          {formatToman(row.diff)}
                          <div className="text-[10px] font-medium">{meta.label}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {(closingSummary.expectedCheck > 0 || closingSummary.expectedBarter > 0) && (
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-wrap gap-4 tabular-nums">
                {closingSummary.expectedCheck > 0 && (
                  <span>چک‌های دریافتی: {formatToman(closingSummary.expectedCheck)}</span>
                )}
                {closingSummary.expectedBarter > 0 && (
                  <span>تهاتر: {formatToman(closingSummary.expectedBarter)}</span>
                )}
                <span>جمع تخفیف‌ها: {formatToman(closingSummary.totalDiscount)}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  نام تحویل‌گیرنده (مدیر یا صندوقدار بعدی)
                </label>
                <input
                  type="text"
                  value={handoverToName}
                  onChange={(e) => setHandoverToName(e.target.value)}
                  placeholder="مثلاً: مدیر فروشگاه / صندوقدار شیفت عصر"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  توضیحات تحویل و علت مغایرت (در صورت وجود)
                </label>
                <input
                  type="text"
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder="اختیاری..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {closeError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {closeError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
              <div className="text-xs">
                جمع کل مغایرت:{' '}
                <span
                  className={`font-extrabold tabular-nums ${
                    getDiscrepancyMeta(liveDiffPreview.totalDiff).toneClass
                  }`}
                >
                  {liveDiffPreview.totalDiff > 0 ? '+' : ''}
                  {formatToman(liveDiffPreview.totalDiff)} (
                  {getDiscrepancyMeta(liveDiffPreview.totalDiff).label})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setClosingShift(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-teal-800 rounded-lg"
                >
                  ثبت نهایی تحویل صندوق و صدور صورت‌جلسه
                </button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* ---------------- MODAL 3: PRINTABLE HANDOVER Z-REPORT ---------------- */}
      <Modal
        open={Boolean(detailShift && detailSummary)}
        onClose={() => setDetailShift(null)}
        title={`صورت‌جلسه تحویل صندوق (گزارش Z) — ${detailShift?.shiftNumber ?? ''}`}
        size="xl"
      >
        {detailShift && detailSummary && (
          <div className="space-y-5">
            <div className="border border-slate-200 rounded-xl p-5 space-y-4 bg-white">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <div className="text-base font-extrabold text-slate-900">
                    {state.settings.storeName} — صورت‌جلسه تحویل صندوق
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    شماره شیفت: {detailShift.shiftNumber} · تاریخ:{' '}
                    {formatJalaliDate(detailShift.date)} · ساعت:{' '}
                    {formatShiftTime(detailShift.openedAt)} تا{' '}
                    {detailShift.closedAt ? formatShiftTime(detailShift.closedAt) : 'اکنون'}
                  </div>
                </div>
                <div className="text-xs text-slate-700 text-left space-y-0.5">
                  <div>صندوقدار: {detailShift.cashierName}</div>
                  <div>صندوق: {detailShift.registerAccountName || 'صندوق اصلی'}</div>
                  {detailShift.handoverToName && (
                    <div>تحویل‌گیرنده: {detailShift.handoverToName}</div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                <div className="bg-slate-50 p-3 rounded-lg">
                  <div className="text-slate-500">موجودی اولیه (تنخواه)</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {formatToman(detailShift.openingFloat)}
                  </div>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg">
                  <div className="text-slate-500">تعداد فاکتور فروش</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {toPersianDigits(detailShift.invoiceCount ?? detailSummary.invoiceCount)}
                  </div>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg">
                  <div className="text-slate-500">جمع فروش کل</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {formatToman(detailShift.totalSales ?? detailSummary.totalSales)}
                  </div>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg">
                  <div className="text-slate-500">فروش نسیه (اعتباری)</div>
                  <div className="font-bold text-amber-700 mt-0.5">
                    {formatToman(detailShift.expectedCredit ?? detailSummary.expectedCredit)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-right tabular-nums">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-3 font-semibold">سرفصل</th>
                      <th className="py-2 px-3 font-semibold">سیستم</th>
                      <th className="py-2 px-3 font-semibold">شمارش / پایانه</th>
                      <th className="py-2 px-3 font-semibold">مغایرت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[
                      {
                        label: 'نقدی صندوق',
                        exp: detailShift.expectedCash ?? detailSummary.expectedCash,
                        cnt: detailShift.countedCash,
                        diff: detailShift.cashDifference,
                      },
                      {
                        label: 'کارتخوان (پوز)',
                        exp: detailShift.expectedPos ?? detailSummary.expectedPos,
                        cnt: detailShift.countedPos,
                        diff: detailShift.posDifference,
                      },
                      {
                        label: 'کارت به کارت',
                        exp: detailShift.expectedCardToCard ?? detailSummary.expectedCardToCard,
                        cnt: detailShift.countedCardToCard,
                        diff: detailShift.cardToCardDifference,
                      },
                      {
                        label: 'واریز بانکی / شبا',
                        exp: detailShift.expectedBankTransfer ?? detailSummary.expectedBankTransfer,
                        cnt: detailShift.countedBankTransfer,
                        diff: detailShift.bankTransferDifference,
                      },
                    ].map((r) => {
                      const d = r.diff ?? 0;
                      return (
                        <tr key={r.label}>
                          <td className="py-2 px-3 font-medium text-slate-800">{r.label}</td>
                          <td className="py-2 px-3">{formatToman(r.exp)}</td>
                          <td className="py-2 px-3">
                            {r.cnt !== undefined ? formatToman(r.cnt) : 'در انتظار تحویل'}
                          </td>
                          <td
                            className={`py-2 px-3 font-semibold ${
                              r.diff !== undefined ? getDiscrepancyMeta(d).toneClass : 'text-slate-400'
                            }`}
                          >
                            {r.diff !== undefined
                              ? `${d > 0 ? '+' : ''}${formatToman(d)} (${getDiscrepancyMeta(d).label})`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {detailShift.notes && (
                <div className="text-xs text-slate-600 bg-slate-50 rounded-lg p-3">
                  <strong>یادداشت:</strong> {detailShift.notes}
                </div>
              )}

              <div className="grid grid-cols-3 gap-6 pt-8 text-center text-xs text-slate-500">
                <div className="border-t border-slate-300 pt-2">امضای صندوقدار تحویل‌دهنده</div>
                <div className="border-t border-slate-300 pt-2">امضای تحویل‌گیرنده</div>
                <div className="border-t border-slate-300 pt-2">
                  تأیید مدیر
                  {detailShift.approvedByAdmin && detailShift.approvedByName
                    ? ` (${detailShift.approvedByName})`
                    : ''}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 no-print">
              {detailShift.status === 'closed' &&
                canManageAllCashiers &&
                !detailShift.approvedByAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      approveCashierShift(detailShift.id, currentUser.fullName);
                      setDetailShift({
                        ...detailShift,
                        approvedByAdmin: true,
                        approvedByName: currentUser.fullName,
                        approvedAt: new Date().toISOString(),
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>تأیید مدیر</span>
                  </button>
                )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-teal-800 rounded-lg"
              >
                <Printer className="w-4 h-4" />
                <span>چاپ صورت‌جلسه</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ---------------- MODAL 4: DELETE CONFIRM ---------------- */}
      <Modal
        open={Boolean(confirmDeleteShift)}
        onClose={() => setConfirmDeleteShift(null)}
        title="تأیید حذف شیفت صندوقدار"
        size="md"
      >
        {confirmDeleteShift && (
          <div className="space-y-4 text-xs text-slate-700 leading-relaxed">
            <p>
              آیا از حذف رکورد شیفت <strong>{confirmDeleteShift.shiftNumber}</strong> متعلق به «
              {confirmDeleteShift.cashierName}» اطمینان دارید؟ فاکتورها و اسناد حسابداری ثبت‌شده حذف
              نخواهند شد.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteShift(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteCashierShift(confirmDeleteShift.id);
                  setConfirmDeleteShift(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
              >
                بله، حذف شود
              </button>
            </div>
          </div>
        )}
      </Modal>

      <InvoicePreviewModal invoice={previewInvoice} onClose={() => setPreviewInvoice(null)} />
    </div>
  );
};
