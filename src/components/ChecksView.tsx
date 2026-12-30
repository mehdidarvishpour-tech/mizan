import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  FileCheck2,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type { CheckRecord, CheckStatus, CheckType, Invoice, JournalVoucher } from '../types/store';
import {
  formatJalaliDate,
  formatToman,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { getPendingDeleteIdSet } from '../utils/pendingDeletions';
import {
  CHECK_TYPE_LABELS,
  CHECK_STATUS_LABELS,
  getCheckStatusLabel,
  getCheckStatusTextClass,
} from '../utils/checkLabels';
import { Modal } from './Modal';
import { JalaliDatePicker } from './JalaliDatePicker';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { InvoicePreviewModal } from './InvoicePreviewModal';

type OriginFilter = 'all' | 'opening' | 'regular';
type DueWindowFilter = 'all' | 'overdue' | 'upcoming_7' | 'future';
type SortOption = 'due_asc' | 'due_desc' | 'amount_desc' | 'amount_asc' | 'newest';

export type CheckTabFilter = 'all' | 'received' | 'paid' | 'in_transit';

export {
  CHECK_TYPE_LABELS,
  CHECK_STATUS_LABELS,
  getCheckStatusLabel,
  getCheckStatusTextClass,
};

interface ChecksViewProps {
  externalOpenCreate?: boolean;
  onExternalCreateHandled?: () => void;
  initialTab?: CheckTabFilter;
  onTabChange?: (tab: CheckTabFilter) => void;
}

export const ChecksView: React.FC<ChecksViewProps> = ({
  externalOpenCreate = false,
  onExternalCreateHandled,
  initialTab = 'all',
  onTabChange,
}) => {
  const { state, addCheck, updateCheck, updateCheckStatus, deleteCheck, pendingDeletions } = useStore();
  const pendingDeleteCheckIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'check'),
    [pendingDeletions]
  );
  const checks = useMemo(
    () => (state.checks ?? []).filter((c) => !pendingDeleteCheckIds.has(c.id)),
    [state.checks, pendingDeleteCheckIds]
  );

  const [tab, setTab] = useState<CheckTabFilter>(initialTab);
  const [statusFilter, setStatusFilter] = useState<'all' | CheckStatus>('all');
  const [formatFilter, setFormatFilter] = useState<'all' | 'paper' | 'digital'>('all');
  const [bankFilter, setBankFilter] = useState<string>('all');
  const [contactFilter, setContactFilter] = useState<string>('all');
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  const [dueWindowFilter, setDueWindowFilter] = useState<DueWindowFilter>('all');
  const [dueFrom, setDueFrom] = useState('');
  const [dueTo, setDueTo] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('due_asc');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const handleSelectTab = (next: CheckTabFilter) => {
    setTab(next);
    onTabChange?.(next);
  };

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCheck, setEditingCheck] = useState<CheckRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CheckRecord | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [receiptCheck, setReceiptCheck] = useState<CheckRecord | null>(null);
  const [formError, setFormError] = useState('');

  // Form fields
  const [type, setType] = useState<CheckType>('received');
  const [checkFormat, setCheckFormat] = useState<'paper' | 'digital'>('paper');
  const [digitalAuthCode, setDigitalAuthCode] = useState('');
  const [status, setStatus] = useState<CheckStatus>('in_hand');
  const [serialNumber, setSerialNumber] = useState('');
  const [sayadId, setSayadId] = useState('');
  const [bankName, setBankName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [amount, setAmount] = useState('');
  const [issueDate, setIssueDate] = useState(todayISODate());
  const [dueDate, setDueDate] = useState(todayISODate());
  const [contactId, setContactId] = useState('');
  const [contactName, setContactName] = useState('');
  const [endorsedTo, setEndorsedTo] = useState('');
  const [isOpening, setIsOpening] = useState(false);
  const [description, setDescription] = useState('');

  const openCreateModal = (defaultType?: CheckType, defaultStatus?: CheckStatus) => {
    setEditingCheck(null);
    setFormError('');
    const resolvedType: CheckType = defaultType ?? (tab === 'paid' ? 'paid' : 'received');
    const resolvedStatus: CheckStatus = defaultStatus ?? (tab === 'in_transit' ? 'in_transit' : 'in_hand');
    setType(resolvedType);
    setCheckFormat('paper');
    setDigitalAuthCode('');
    setStatus(resolvedStatus);
    setSerialNumber('');
    setSayadId('');
    setBankName('');
    setBranchName('');
    setAccountNumber('');
    setAmount('');
    setIssueDate(todayISODate());
    setDueDate(todayISODate());
    const firstContact = state.contacts[0];
    setContactId(firstContact?.id ?? '');
    setContactName(firstContact?.name ?? '');
    setEndorsedTo('');
    setIsOpening(false);
    setDescription('');
    setModalOpen(true);
  };

  const openEditModal = (chk: CheckRecord) => {
    setEditingCheck(chk);
    setFormError('');
    setType(chk.type);
    setCheckFormat(chk.checkFormat === 'digital' ? 'digital' : 'paper');
    setDigitalAuthCode(chk.digitalAuthCode ?? '');
    setStatus(chk.status);
    setSerialNumber(chk.serialNumber);
    setSayadId(chk.sayadId ?? '');
    setBankName(chk.bankName);
    setBranchName(chk.branchName ?? '');
    setAccountNumber(chk.accountNumber ?? '');
    setAmount(String(chk.amount));
    setIssueDate(chk.issueDate);
    setDueDate(chk.dueDate);
    setContactId(chk.contactId ?? '');
    setContactName(chk.contactName);
    setEndorsedTo(chk.endorsedTo ?? '');
    setIsOpening(Boolean(chk.isOpening));
    setDescription(chk.description ?? '');
    setModalOpen(true);
  };

  useEffect(() => {
    if (externalOpenCreate) {
      openCreateModal();
      onExternalCreateHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenCreate]);

  const summary = useMemo(() => {
    let receivedOpen = 0;
    let receivedCount = 0;
    let paidOpen = 0;
    let paidCount = 0;
    let inTransitTotal = 0;
    let inTransitCount = 0;
    let clearedTotal = 0;
    let bouncedCount = 0;

    for (const c of checks) {
      if (c.type === 'received') {
        if (c.status === 'in_hand' || c.status === 'in_transit') {
          receivedOpen += c.amount;
          receivedCount += 1;
        }
      } else {
        if (c.status === 'in_hand' || c.status === 'in_transit') {
          paidOpen += c.amount;
          paidCount += 1;
        }
      }
      if (c.status === 'in_transit') {
        inTransitTotal += c.amount;
        inTransitCount += 1;
      }
      if (c.status === 'cleared') clearedTotal += c.amount;
      if (c.status === 'bounced') bouncedCount += 1;
    }

    return {
      receivedOpen,
      receivedCount,
      paidOpen,
      paidCount,
      inTransitTotal,
      inTransitCount,
      clearedTotal,
      bouncedCount,
    };
  }, [checks]);

  const today = todayISODate();
  const sevenDaysLater = useMemo(() => {
    const dt = new Date();
    dt.setDate(dt.getDate() + 7);
    return dt.toISOString().slice(0, 10);
  }, []);

  const bankOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of checks) {
      if (c.bankName.trim()) set.add(c.bankName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fa'));
  }, [checks]);

  const contactOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of state.contacts) {
      if (c.name.trim()) set.add(c.name.trim());
    }
    for (const c of checks) {
      if (c.contactName.trim()) set.add(c.contactName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fa'));
  }, [state.contacts, checks]);

  const activeAdvancedFilterCount = useMemo(() => {
    let count = 0;
    if (statusFilter !== 'all') count += 1;
    if (formatFilter !== 'all') count += 1;
    if (bankFilter !== 'all') count += 1;
    if (contactFilter !== 'all') count += 1;
    if (originFilter !== 'all') count += 1;
    if (dueWindowFilter !== 'all') count += 1;
    if (dueFrom) count += 1;
    if (dueTo) count += 1;
    if (minAmount) count += 1;
    if (maxAmount) count += 1;
    return count;
  }, [
    statusFilter,
    formatFilter,
    bankFilter,
    contactFilter,
    originFilter,
    dueWindowFilter,
    dueFrom,
    dueTo,
    minAmount,
    maxAmount,
  ]);

  const resetAllFilters = () => {
    setStatusFilter('all');
    setFormatFilter('all');
    setBankFilter('all');
    setContactFilter('all');
    setOriginFilter('all');
    setDueWindowFilter('all');
    setDueFrom('');
    setDueTo('');
    setMinAmount('');
    setMaxAmount('');
    setSearch('');
    setSortBy('due_asc');
  };

  const filteredChecks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const minVal = minAmount !== '' ? Number(minAmount) : null;
    const maxVal = maxAmount !== '' ? Number(maxAmount) : null;

    const list = checks.filter((c) => {
      if (tab === 'received' && c.type !== 'received') return false;
      if (tab === 'paid' && c.type !== 'paid') return false;
      if (tab === 'in_transit' && c.status !== 'in_transit') return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (formatFilter !== 'all') {
        const fmt = c.checkFormat === 'digital' ? 'digital' : 'paper';
        if (fmt !== formatFilter) return false;
      }
      if (bankFilter !== 'all' && c.bankName.trim() !== bankFilter) return false;
      if (contactFilter !== 'all' && c.contactName.trim() !== contactFilter) return false;
      if (originFilter === 'opening' && !c.isOpening) return false;
      if (originFilter === 'regular' && c.isOpening) return false;

      if (dueWindowFilter !== 'all') {
        const isOpen = c.status === 'in_hand' || c.status === 'in_transit';
        if (dueWindowFilter === 'overdue' && !(isOpen && c.dueDate < today)) return false;
        if (
          dueWindowFilter === 'upcoming_7' &&
          !(isOpen && c.dueDate >= today && c.dueDate <= sevenDaysLater)
        ) {
          return false;
        }
        if (dueWindowFilter === 'future' && !(isOpen && c.dueDate > sevenDaysLater)) return false;
      }

      if (dueFrom && c.dueDate < dueFrom) return false;
      if (dueTo && c.dueDate > dueTo) return false;
      if (minVal !== null && !Number.isNaN(minVal) && c.amount < minVal) return false;
      if (maxVal !== null && !Number.isNaN(maxVal) && c.amount > maxVal) return false;

      if (!q) return true;
      return (
        c.serialNumber.toLowerCase().includes(q) ||
        (c.sayadId ?? '').toLowerCase().includes(q) ||
        (c.digitalAuthCode ?? '').toLowerCase().includes(q) ||
        c.bankName.toLowerCase().includes(q) ||
        (c.branchName ?? '').toLowerCase().includes(q) ||
        (c.accountNumber ?? '').toLowerCase().includes(q) ||
        c.contactName.toLowerCase().includes(q) ||
        (c.endorsedTo ?? '').toLowerCase().includes(q) ||
        (c.description ?? '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'due_asc':
          return a.dueDate.localeCompare(b.dueDate);
        case 'due_desc':
          return b.dueDate.localeCompare(a.dueDate);
        case 'amount_desc':
          return b.amount - a.amount;
        case 'amount_asc':
          return a.amount - b.amount;
        case 'newest':
          return b.createdAt.localeCompare(a.createdAt);
      }
    });
  }, [
    checks,
    tab,
    statusFilter,
    formatFilter,
    bankFilter,
    contactFilter,
    originFilter,
    dueWindowFilter,
    dueFrom,
    dueTo,
    minAmount,
    maxAmount,
    search,
    sortBy,
    today,
    sevenDaysLater,
  ]);

  const filteredTotalAmount = useMemo(
    () => filteredChecks.reduce((sum, c) => sum + c.amount, 0),
    [filteredChecks]
  );

  const handleContactSelect = (id: string) => {
    setContactId(id);
    const found = state.contacts.find((c) => c.id === id);
    if (found) setContactName(found.name);
  };

  const isCheckDraftDirty =
    modalOpen &&
    (serialNumber.trim().length > 0 ||
      sayadId.trim().length > 0 ||
      Number(amount) > 0 ||
      bankName.trim().length > 0 ||
      description.trim().length > 0 ||
      Boolean(editingCheck));

  const checkDraftPayload = useMemo(
    () => ({
      editingCheckId: editingCheck?.id ?? null,
      type,
      checkFormat,
      digitalAuthCode,
      status,
      serialNumber,
      sayadId,
      bankName,
      branchName,
      accountNumber,
      amount,
      issueDate,
      dueDate,
      contactId,
      contactName,
      endorsedTo,
      isOpening,
      description,
    }),
    [
      editingCheck,
      type,
      checkFormat,
      digitalAuthCode,
      status,
      serialNumber,
      sayadId,
      bankName,
      branchName,
      accountNumber,
      amount,
      issueDate,
      dueDate,
      contactId,
      contactName,
      endorsedTo,
      isOpening,
      description,
    ]
  );

  const { clearSavedDraft: clearCheckSavedDraft } = useFormCrashDraft<typeof checkDraftPayload>({
    formId: 'check_form',
    view: 'checks',
    label: 'فرم ثبت چک',
    summary: serialNumber.trim()
      ? `سریال ${toPersianDigits(serialNumber.trim())}`
      : amount
        ? `${toPersianDigits(amount)} تومان`
        : undefined,
    isDirty: isCheckDraftDirty,
    data: checkDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      const existing = d.editingCheckId
        ? (state.checks ?? []).find((c) => c.id === d.editingCheckId) ?? null
        : null;
      setEditingCheck(existing);
      setType(d.type ?? 'received');
      setCheckFormat(d.checkFormat === 'digital' ? 'digital' : 'paper');
      setDigitalAuthCode(d.digitalAuthCode || '');
      setStatus(d.status ?? 'in_hand');
      setSerialNumber(d.serialNumber || '');
      setSayadId(d.sayadId || '');
      setBankName(d.bankName || '');
      setBranchName(d.branchName || '');
      setAccountNumber(d.accountNumber || '');
      setAmount(d.amount || '');
      setIssueDate(d.issueDate || todayISODate());
      setDueDate(d.dueDate || todayISODate());
      setContactId(d.contactId || '');
      setContactName(d.contactName || '');
      setEndorsedTo(d.endorsedTo || '');
      setIsOpening(Boolean(d.isOpening));
      setDescription(d.description || '');
      setFormError('');
      setModalOpen(true);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const numAmount = Math.max(0, Math.round(Number(amount) || 0));
    const payload = {
      type,
      checkFormat,
      digitalAuthCode: checkFormat === 'digital' ? digitalAuthCode.trim() || undefined : undefined,
      status,
      serialNumber: serialNumber.trim(),
      sayadId: sayadId.trim() || undefined,
      bankName: bankName.trim(),
      branchName: branchName.trim() || undefined,
      accountNumber: accountNumber.trim() || undefined,
      amount: numAmount,
      issueDate,
      dueDate,
      contactId: contactId || undefined,
      contactName: contactName.trim(),
      endorsedTo: status === 'endorsed' ? endorsedTo.trim() || undefined : undefined,
      isOpening,
      description: description.trim() || undefined,
    };

    const result = editingCheck
      ? updateCheck(editingCheck.id, payload)
      : addCheck(payload);

    if (!result.ok) {
      setFormError(result.error ?? 'خطا در ثبت اطلاعات چک.');
      return;
    }
    clearCheckSavedDraft();
    setModalOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* 4-Column Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">چک‌های دریافتی باز</div>
          <div className="mt-2 text-xl font-bold text-emerald-700 tabular-nums">
            {formatToman(summary.receivedOpen)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {toPersianDigits(summary.receivedCount)} فقره نزد صندوق یا در جریان وصول
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">چک‌های پرداختی باز</div>
          <div className="mt-2 text-xl font-bold text-red-700 tabular-nums">
            {formatToman(summary.paidOpen)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {toPersianDigits(summary.paidCount)} فقره تعهد پرداختی
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">چک‌های بین راهی</div>
          <div className="mt-2 text-xl font-bold text-amber-700 tabular-nums">
            {formatToman(summary.inTransitTotal)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {toPersianDigits(summary.inTransitCount)} فقره دریافتی و پرداختی در جریان وصول
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">وصول‌شده / پاس‌شده</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(summary.clearedTotal)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {summary.bouncedCount > 0
              ? `${toPersianDigits(summary.bouncedCount)} فقره چک برگشتی`
              : 'بدون چک برگشتی'}
          </div>
        </div>
      </div>

      {/* Main Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                {(
                  [
                    { id: 'all', label: `همه (${toPersianDigits(checks.length)})` },
                    {
                      id: 'received',
                      label: `چک‌های دریافتی (${toPersianDigits(
                        checks.filter((c) => c.type === 'received').length
                      )})`,
                    },
                    {
                      id: 'paid',
                      label: `چک‌های پرداختی (${toPersianDigits(
                        checks.filter((c) => c.type === 'paid').length
                      )})`,
                    },
                    {
                      id: 'in_transit',
                      label: `چک‌های بین راهی (${toPersianDigits(
                        checks.filter((c) => c.status === 'in_transit').length
                      )})`,
                    },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelectTab(t.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      tab === t.id
                        ? 'bg-white text-teal-800 font-semibold shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px] sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="جستجو در سریال، صیادی، بانک، حساب، طرف‌حساب..."
                  className="w-full pr-9 pl-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 focus:bg-white transition-colors"
                />
              </div>

              <button
                type="button"
                onClick={() => setFiltersOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  filtersOpen || activeAdvancedFilterCount > 0
                    ? 'bg-teal-50 text-teal-800 border-teal-200'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  فیلترهای پیشرفته
                  {activeAdvancedFilterCount > 0
                    ? ` (${toPersianDigits(activeAdvancedFilterCount)})`
                    : ''}
                </span>
              </button>

              {(activeAdvancedFilterCount > 0 || search.trim() !== '') && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>پاک کردن</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => openCreateModal()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>ثبت چک جدید</span>
              </button>
            </div>
          </div>

          {/* Expandable Multi-Filter Bar */}
          {filtersOpen && (
            <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  وضعیت چک
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | CheckStatus)}
                  className="w-full px-2.5 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
                >
                  <option value="all">همه وضعیت‌ها</option>
                  {(Object.keys(CHECK_STATUS_LABELS) as CheckStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {CHECK_STATUS_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  نام بانک
                </label>
                <select
                  value={bankFilter}
                  onChange={(e) => setBankFilter(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
                >
                  <option value="all">همه بانک‌ها</option>
                  {bankOptions.map((bank) => (
                    <option key={bank} value={bank}>
                      {bank}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  طرف‌حساب
                </label>
                <select
                  value={contactFilter}
                  onChange={(e) => setContactFilter(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
                >
                  <option value="all">همه اشخاص</option>
                  {contactOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  وضعیت سررسید
                </label>
                <select
                  value={dueWindowFilter}
                  onChange={(e) => setDueWindowFilter(e.target.value as DueWindowFilter)}
                  className="w-full px-2.5 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
                >
                  <option value="all">همه سررسیدها</option>
                  <option value="overdue">سررسید گذشته (باز)</option>
                  <option value="upcoming_7">نزدیک سررسید (امروز تا ۷ روز)</option>
                  <option value="future">آتی (بیش از ۷ روز)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  مرتب‌سازی نتایج
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="w-full px-2.5 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
                >
                  <option value="due_asc">نزدیک‌ترین سررسید</option>
                  <option value="due_desc">دورترین سررسید</option>
                  <option value="amount_desc">بیشترین مبلغ</option>
                  <option value="amount_asc">کمترین مبلغ</option>
                  <option value="newest">جدیدترین ثبت</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  نوع ثبت چک
                </label>
                <select
                  value={originFilter}
                  onChange={(e) => setOriginFilter(e.target.value as OriginFilter)}
                  className="w-full px-2.5 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
                >
                  <option value="all">همه (جاری و اول دوره)</option>
                  <option value="regular">فقط چک‌های جاری</option>
                  <option value="opening">فقط چک‌های اول دوره</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  قالب چک (کاغذی / دیجیتال)
                </label>
                <select
                  value={formatFilter}
                  onChange={(e) => setFormatFilter(e.target.value as 'all' | 'paper' | 'digital')}
                  className="w-full px-2.5 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
                >
                  <option value="all">همه (کاغذی و دیجیتال)</option>
                  <option value="paper">فقط چک کاغذی</option>
                  <option value="digital">فقط چک دیجیتال (الکترونیکی)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  از تاریخ سررسید (شمسی)
                </label>
                <JalaliDatePicker
                  value={dueFrom}
                  onChange={setDueFrom}
                  allowClear
                  compact
                  placeholder="مثلاً ۱۴۰۵/۱۰/۰۱"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  تا تاریخ سررسید (شمسی)
                </label>
                <JalaliDatePicker
                  value={dueTo}
                  onChange={setDueTo}
                  allowClear
                  compact
                  placeholder="مثلاً ۱۴۰۵/۱۲/۲۹"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  حداقل مبلغ (تومان)
                </label>
                <input
                  type="number"
                  min={0}
                  value={minAmount}
                  onChange={(e) => setMinAmount(e.target.value)}
                  placeholder="۰"
                  className="w-full px-2.5 py-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:border-teal-700 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  حداکثر مبلغ (تومان)
                </label>
                <input
                  type="number"
                  min={0}
                  value={maxAmount}
                  onChange={(e) => setMaxAmount(e.target.value)}
                  placeholder="بدون سقف"
                  className="w-full px-2.5 py-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:border-teal-700 focus:bg-white"
                />
              </div>
            </div>
          )}

          {/* Filtered Result Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500 tabular-nums">
            <span>
              نتایج فیلتر: <strong className="text-slate-900">{toPersianDigits(filteredChecks.length)}</strong> فقره چک
            </span>
            <span>
              جمع مبلغ نتایج: <strong className="text-teal-800">{formatToman(filteredTotalAmount)}</strong>
            </span>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-right">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-4 whitespace-nowrap">شماره چک / صیادی</th>
                <th className="py-3 px-4 whitespace-nowrap">نوع</th>
                <th className="py-3 px-4 whitespace-nowrap">بانک و شعبه</th>
                <th className="py-3 px-4">طرف‌حساب / شرح</th>
                <th className="py-3 px-4 whitespace-nowrap">سررسید / صدور</th>
                <th className="py-3 px-4 text-left whitespace-nowrap">مبلغ (تومان)</th>
                <th className="py-3 px-4 whitespace-nowrap">وضعیت چک</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredChecks.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-14 text-center text-slate-400">
                    <div className="flex flex-col items-center gap-2">
                      <FileCheck2 className="w-8 h-8 text-slate-300" />
                      <span className="text-xs sm:text-sm">
                        هیچ چکی مطابق با فیلتر انتخاب‌شده ثبت نشده است.
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredChecks.map((chk) => {
                  const isOpen = chk.status === 'in_hand' || chk.status === 'in_transit';
                  const isOverdue = isOpen && chk.dueDate < today;
                  return (
                    <tr key={chk.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900">
                            {toPersianDigits(chk.serialNumber)}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                              chk.checkFormat === 'digital'
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-slate-50 text-slate-600 border-slate-200'
                            }`}
                          >
                            {chk.checkFormat === 'digital' ? 'دیجیتال' : 'کاغذی'}
                          </span>
                        </div>
                        {chk.sayadId && (
                          <div className="text-[11px] text-slate-400 font-mono">
                            صیادی: {chk.sayadId}
                          </div>
                        )}
                        {chk.checkFormat === 'digital' && chk.digitalAuthCode && (
                          <div className="text-[10px] text-indigo-600 font-mono">
                            کد رهگیری: {chk.digitalAuthCode}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold ${
                            chk.type === 'received' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {CHECK_TYPE_LABELS[chk.type]}
                        </span>
                        {chk.isOpening && (
                          <div className="text-[11px] text-slate-400 mt-0.5">اول دوره</div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-medium text-slate-900">{chk.bankName}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {[chk.branchName, chk.accountNumber ? `حساب ${toPersianDigits(chk.accountNumber)}` : null]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{chk.contactName}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {chk.endorsedTo ? `خرج‌شده به: ${chk.endorsedTo}` : chk.description || '—'}
                        </div>
                        {(chk.journalVoucherNumber || chk.linkedInvoiceNumber) && (
                          <div className="flex flex-wrap items-center gap-1 mt-1 tabular-nums">
                            {chk.journalVoucherNumber && (
                              <button
                                type="button"
                                onClick={() => {
                                  const found = state.journalVouchers.find(
                                    (v) =>
                                      v.id === chk.journalVoucherId ||
                                      v.linkedCheckId === chk.id
                                  );
                                  if (found) setPreviewVoucher(found);
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 hover:bg-indigo-100 border border-indigo-200 text-[10px] font-semibold"
                                title="مشاهده سند حسابداری مرتبط"
                              >
                                <BookOpen className="w-2.5 h-2.5" />
                                <span>{chk.journalVoucherNumber}</span>
                              </button>
                            )}
                            {chk.linkedInvoiceNumber && (
                              <button
                                type="button"
                                onClick={() => {
                                  const found = state.invoices.find(
                                    (inv) => inv.id === chk.linkedInvoiceId
                                  );
                                  if (found) setPreviewInvoice(found);
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200 text-[10px] font-semibold"
                                title="مشاهده فاکتور مرتبط"
                              >
                                <ReceiptText className="w-2.5 h-2.5" />
                                <span>{chk.linkedInvoiceNumber}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                        <div
                          className={`font-semibold ${
                            isOverdue ? 'text-red-700' : 'text-slate-900'
                          }`}
                        >
                          {formatJalaliDate(chk.dueDate)}
                          {isOverdue && (
                            <span className="mr-1.5 text-[11px] font-normal text-red-600">
                              (سررسید گذشته)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          صدور: {formatJalaliDate(chk.issueDate)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatToman(chk.amount)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <select
                          aria-label={`تغییر وضعیت چک ${chk.serialNumber}`}
                          value={chk.status}
                          onChange={(e) =>
                            updateCheckStatus(chk.id, e.target.value as CheckStatus)
                          }
                          className={`text-xs font-semibold bg-transparent border border-slate-200 rounded-md px-2 py-1 focus:outline-none focus:border-teal-700 ${getCheckStatusTextClass(
                            chk.status
                          )}`}
                        >
                          {(Object.keys(CHECK_STATUS_LABELS) as CheckStatus[]).map((k) => (
                            <option key={k} value={k} className="text-slate-800">
                              {getCheckStatusLabel(chk.type, k)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setReceiptCheck(chk)}
                            className="p-1.5 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-md transition-colors"
                            title="چاپ و دریافت رسید چک"
                            aria-label="چاپ و دریافت رسید چک"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(chk)}
                            className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                            title="ویرایش چک"
                            aria-label="ویرایش چک"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(chk)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                            title="حذف چک"
                            aria-label="حذف چک"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Check Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCheck ? `ویرایش چک شماره ${editingCheck.serialNumber}` : 'ثبت چک جدید (دریافتی / پرداختی / بین راهی)'}
        subtitle="مشخصات صیادی، بانک، سررسید، طرف‌حساب و وضعیت چک را کامل وارد کنید."
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setType('received')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  type === 'received'
                    ? 'bg-white text-emerald-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                چک دریافتی (از مشتری)
              </button>
              <button
                type="button"
                onClick={() => setType('paid')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  type === 'paid'
                    ? 'bg-white text-red-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                چک پرداختی (به فروشنده)
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCheckFormat('paper')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  checkFormat === 'paper'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                چک کاغذی (فیزیکی)
              </button>
              <button
                type="button"
                onClick={() => setCheckFormat('digital')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  checkFormat === 'digital'
                    ? 'bg-white text-indigo-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                چک دیجیتال (الکترونیکی)
              </button>
            </div>
          </div>

          {checkFormat === 'digital' && (
            <div className="p-3 bg-indigo-50/60 border border-indigo-200 rounded-lg">
              <label className="block text-xs font-semibold text-indigo-900 mb-1.5">
                کد رهگیری / احراز امضای دیجیتال (چک الکترونیکی)
              </label>
              <input
                type="text"
                dir="ltr"
                value={digitalAuthCode}
                onChange={(e) => setDigitalAuthCode(e.target.value)}
                placeholder="DIG-98451203"
                className="w-full px-3 py-2 text-sm bg-white border border-indigo-200 rounded-lg text-left font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                شماره سریال چک *
              </label>
              <input
                type="text"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                placeholder="۱۲۵۴۸۷"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                شناسه صیادی (۱۶ رقم)
              </label>
              <input
                type="text"
                dir="ltr"
                value={sayadId}
                onChange={(e) => setSayadId(e.target.value)}
                placeholder="6219861045129034"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                وضعیت فعلی چک
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as CheckStatus)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                {(Object.keys(CHECK_STATUS_LABELS) as CheckStatus[]).map((k) => (
                  <option key={k} value={k}>
                    {getCheckStatusLabel(type, k)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نام بانک *
              </label>
              <input
                type="text"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="بانک ملت"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نام / کد شعبه
              </label>
              <input
                type="text"
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="شعبه مرکزی"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                شماره حساب
              </label>
              <input
                type="text"
                dir="ltr"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder="7109234561"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                مبلغ چک (تومان) *
              </label>
              <input
                type="number"
                min={1}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="۰"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تاریخ صدور (شمسی)
              </label>
              <JalaliDatePicker value={issueDate} onChange={setIssueDate} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تاریخ سررسید (شمسی) *
              </label>
              <JalaliDatePicker value={dueDate} onChange={setDueDate} align="left" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                انتخاب طرف‌حساب از فهرست اشخاص
              </label>
              <select
                value={contactId}
                onChange={(e) => handleContactSelect(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                <option value="">— ورود دستی نام طرف‌حساب —</option>
                {state.contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {type === 'received' ? 'نام صادرکننده / مشتری *' : 'در وجه / فروشنده *'}
              </label>
              <input
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="نام شخص یا شرکت"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>

          {status === 'endorsed' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                خرج‌شده به نام (ذینفع جدید)
              </label>
              <input
                type="text"
                value={endorsedTo}
                onChange={(e) => setEndorsedTo(e.target.value)}
                placeholder="نام شخص یا شرکتی که چک به او واگذار شده است"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div>
              <div className="text-xs font-bold text-slate-900">چک اول دوره مالی</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                در صورت فعال بودن، این چک در بخش «اطلاعات اول دوره» نیز نمایش داده می‌شود.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isOpening}
              onClick={() => setIsOpening((v) => !v)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                isOpening ? 'bg-teal-700' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                  isOpening ? '-translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">توضیحات</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="بابت فاکتور، خوابانده به بانک، شماره پیگیری و..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              {editingCheck ? 'ذخیره تغییرات چک' : 'ثبت چک'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="تأیید حذف چک"
        size="md"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 leading-7">
              آیا از حذف {CHECK_TYPE_LABELS[deleteTarget.type]} به شماره{' '}
              <strong className="text-slate-900 tabular-nums">
                {toPersianDigits(deleteTarget.serialNumber)}
              </strong>{' '}
              (مبلغ {formatToman(deleteTarget.amount)}) مطمئن هستید؟
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteCheck(deleteTarget.id);
                  setDeleteTarget(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
              >
                حذف چک
              </button>
            </div>
          </div>
        )}
      </Modal>

      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
        onOpenInvoice={(invId) => {
          const found = state.invoices.find((i) => i.id === invId);
          if (found) setPreviewInvoice(found);
        }}
      />
      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />

      <Modal
        open={Boolean(receiptCheck)}
        onClose={() => setReceiptCheck(null)}
        title="رسید چک (قابل چاپ)"
        size="md"
      >
        {receiptCheck && (
          <div className="space-y-4">
            <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/40 space-y-3">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {state.settings.storeName}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    رسید {CHECK_TYPE_LABELS[receiptCheck.type]} —{' '}
                    {receiptCheck.checkFormat === 'digital'
                      ? 'چک دیجیتال (الکترونیکی)'
                      : 'چک کاغذی'}
                  </p>
                </div>
                <span className="text-xs font-bold text-slate-800 tabular-nums">
                  {formatJalaliDate(todayISODate())}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block">شماره سریال</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {toPersianDigits(receiptCheck.serialNumber)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">شناسه صیادی</span>
                  <span className="font-mono font-bold text-slate-900">
                    {receiptCheck.sayadId || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">بانک و شعبه</span>
                  <span className="font-semibold text-slate-900">
                    {receiptCheck.bankName}
                    {receiptCheck.branchName ? ` · ${receiptCheck.branchName}` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">طرف‌حساب</span>
                  <span className="font-semibold text-slate-900">{receiptCheck.contactName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">تاریخ صدور / سررسید</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {formatJalaliDate(receiptCheck.issueDate)} /{' '}
                    {formatJalaliDate(receiptCheck.dueDate)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">وضعیت</span>
                  <span className="font-bold text-slate-900">
                    {getCheckStatusLabel(receiptCheck.type, receiptCheck.status)}
                  </span>
                </div>
                {receiptCheck.checkFormat === 'digital' && receiptCheck.digitalAuthCode && (
                  <div className="col-span-2">
                    <span className="text-indigo-700 block">کد رهگیری / احراز دیجیتال</span>
                    <span className="font-mono font-bold text-indigo-900">
                      {receiptCheck.digitalAuthCode}
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">مبلغ چک:</span>
                <span className="text-base font-extrabold text-teal-800 tabular-nums">
                  {formatToman(receiptCheck.amount)}
                </span>
              </div>

              {receiptCheck.description && (
                <div className="text-xs text-slate-600 bg-white border border-slate-200 rounded-lg p-2.5">
                  {receiptCheck.description}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => setReceiptCheck(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                بستن
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>چاپ رسید چک</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
