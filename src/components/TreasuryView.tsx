import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  Plus,
  ReceiptText,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  Invoice,
  JournalVoucher,
  PaymentMethod,
  TransactionType,
} from '../types/store';
import {
  computeContactBalance,
  computeTreasurySummary,
  formatJalaliDate,
  formatTimeFa,
  formatToman,
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import {
  buildTransactionJournalLines,
  getAccountsForPaymentMethod,
  getDefaultAccountForMethod,
  resolveTreasuryAccountCodeName,
} from '../utils/journal';
import {
  downloadTransactionsTemplate,
  exportTransactionsToExcel,
  parseTransactionsExcel,
  type ParsedTransactionRow,
} from '../utils/treasuryExcel';
import { getPendingDeleteIdSet } from '../utils/pendingDeletions';
import { Modal } from './Modal';
import { JalaliDatePicker } from './JalaliDatePicker';
import { LiveClockBadge } from './LiveClockBadge';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { InvoicePreviewModal } from './InvoicePreviewModal';

type TxFilter = 'all' | 'receipt' | 'payment';
type EntryMode = 'single' | 'split';

export interface PrefillTransactionRequest {
  contactId?: string;
  type: TransactionType;
  amount?: number;
  linkedInvoiceId?: string;
  linkedInvoiceNumber?: string;
}

interface SplitDraftLine {
  uid: string;
  method: PaymentMethod;
  amount: string;
  financialAccountId: string;
  referenceNumber: string;
  dueDate: string;
  bankName: string;
  branchName: string;
  sayadId: string;
}

interface TreasuryViewProps {
  prefillRequest: PrefillTransactionRequest | null;
  onPrefillHandled: () => void;
}

const METHOD_OPTIONS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'نقدی (صندوق)' },
  { value: 'pos', label: 'کارت‌خوان (پوز)' },
  { value: 'card_to_card', label: 'کارت به کارت' },
  { value: 'bank_transfer', label: 'واریز بانکی / شبا' },
  { value: 'check', label: 'چک' },
  { value: 'barter', label: 'تهاتر (غیرنقدی)' },
];

export const TreasuryView: React.FC<TreasuryViewProps> = ({
  prefillRequest,
  onPrefillHandled,
}) => {
  const {
    state,
    addContact,
    addTransaction,
    addSplitTransactions,
    importTransactionsBatch,
    deleteTransaction,
    notify,
    pendingDeletions,
  } = useStore();

  const [filter, setFilter] = useState<TxFilter>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | PaymentMethod>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');

  // Cross-module preview modals
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);

  // Smart Receipt/Payment Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [entryMode, setEntryMode] = useState<EntryMode>('single');
  const [txType, setTxType] = useState<TransactionType>('receipt');
  const [date, setDate] = useState(todayISODate());
  const [contactId, setContactId] = useState('');
  const [contactFilter, setContactFilter] = useState('');
  const [quickContactOpen, setQuickContactOpen] = useState(false);
  const [quickContactName, setQuickContactName] = useState('');
  const [quickContactPhone, setQuickContactPhone] = useState('');
  const [linkedInvoiceId, setLinkedInvoiceId] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState('');

  // Single mode fields
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('pos');
  const [financialAccountId, setFinancialAccountId] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [bankName, setBankName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [sayadId, setSayadId] = useState('');

  // Split mode lines
  const [splitLines, setSplitLines] = useState<SplitDraftLine[]>([]);

  // Excel import modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<ParsedTransactionRow[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importDefaultType, setImportDefaultType] = useState<TransactionType>('receipt');
  const [importSkipDup, setImportSkipDup] = useState(true);
  const [importAutoContact, setImportAutoContact] = useState(true);
  const [importError, setImportError] = useState('');
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const createEmptySplitLine = (defaultMethod: PaymentMethod): SplitDraftLine => {
    const defAcc = getDefaultAccountForMethod(defaultMethod, state.financialAccounts);
    return {
      uid: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      method: defaultMethod,
      amount: '',
      financialAccountId: defAcc?.id ?? '',
      referenceNumber: '',
      dueDate: todayISODate(),
      bankName: '',
      branchName: '',
      sayadId: '',
    };
  };

  const resetModalForm = (
    initialType: TransactionType,
    preContactId?: string,
    preAmount?: number,
    preInvId?: string
  ) => {
    const initMethod: PaymentMethod = initialType === 'receipt' ? 'pos' : 'bank_transfer';
    const defAcc = getDefaultAccountForMethod(initMethod, state.financialAccounts);
    setEntryMode('single');
    setTxType(initialType);
    setDate(todayISODate());
    setContactId(preContactId ?? state.contacts[0]?.id ?? '');
    setContactFilter('');
    setQuickContactOpen(false);
    setQuickContactName('');
    setQuickContactPhone('');
    setLinkedInvoiceId(preInvId ?? '');
    setAmount(preAmount ? String(preAmount) : '');
    setMethod(initMethod);
    setFinancialAccountId(defAcc?.id ?? '');
    setReferenceNumber('');
    setDueDate(todayISODate());
    setBankName('');
    setBranchName('');
    setSayadId('');
    setDescription('');
    setFormError('');
    setSplitLines([createEmptySplitLine('cash'), createEmptySplitLine(initMethod)]);
  };

  useEffect(() => {
    if (prefillRequest) {
      resetModalForm(
        prefillRequest.type,
        prefillRequest.contactId,
        prefillRequest.amount,
        prefillRequest.linkedInvoiceId
      );
      setModalOpen(true);
      onPrefillHandled();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillRequest]);

  // Keep selected financial account compatible with selected payment method
  useEffect(() => {
    const eligible = getAccountsForPaymentMethod(method, state.financialAccounts);
    if (eligible.length === 0) {
      setFinancialAccountId('');
      return;
    }
    if (!eligible.some((a) => a.id === financialAccountId)) {
      const def = eligible.find((a) => a.isDefault) ?? eligible[0];
      setFinancialAccountId(def.id);
    }
  }, [method, state.financialAccounts, financialAccountId]);

  const treasury = useMemo(() => computeTreasurySummary(state), [state]);

  const pendingDeleteTxIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'transaction'),
    [pendingDeletions]
  );

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.transactions.filter((tx) => {
      if (pendingDeleteTxIds.has(tx.id)) return false;
      if (filter !== 'all' && tx.type !== filter) return false;
      if (methodFilter !== 'all' && tx.method !== methodFilter) return false;
      if (dateFrom && tx.date < dateFrom) return false;
      if (dateTo && tx.date > dateTo) return false;
      if (!q) return true;
      return (
        tx.voucherNumber.toLowerCase().includes(q) ||
        tx.contactName.toLowerCase().includes(q) ||
        tx.description.toLowerCase().includes(q) ||
        (tx.referenceNumber ?? '').toLowerCase().includes(q) ||
        (tx.linkedInvoiceNumber ?? '').toLowerCase().includes(q) ||
        (tx.journalVoucherNumber ?? '').toLowerCase().includes(q) ||
        (tx.financialAccountName ?? '').toLowerCase().includes(q)
      );
    });
  }, [state.transactions, pendingDeleteTxIds, filter, methodFilter, dateFrom, dateTo, search]);

  const filteredContacts = useMemo(() => {
    const q = contactFilter.trim().toLowerCase();
    if (!q) return state.contacts;
    return state.contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
  }, [state.contacts, contactFilter]);

  const selectedContact = useMemo(
    () => state.contacts.find((c) => c.id === contactId) ?? null,
    [state.contacts, contactId]
  );

  const selectedContactBalance = useMemo(() => {
    if (!selectedContact) return null;
    return computeContactBalance(selectedContact, state.invoices, state.transactions);
  }, [selectedContact, state.invoices, state.transactions]);

  // Open unpaid/partial invoices belonging to selected contact & matching direction
  const contactOpenInvoices = useMemo(() => {
    if (!contactId) return [];
    const targetInvType = txType === 'receipt' ? 'sale' : 'purchase';
    return state.invoices
      .filter((inv) => inv.contactId === contactId && inv.type === targetInvType)
      .map((inv) => ({
        invoice: inv,
        remaining: Math.max(0, inv.totalAmount - inv.paidAmount),
      }))
      .filter((item) => item.remaining > 0)
      .sort((a, b) => a.invoice.date.localeCompare(b.invoice.date));
  }, [contactId, txType, state.invoices]);

  const eligibleAccounts = useMemo(
    () => getAccountsForPaymentMethod(method, state.financialAccounts),
    [method, state.financialAccounts]
  );

  const effectiveAmount = useMemo(() => {
    if (entryMode === 'single') {
      return Math.max(0, Math.round(Number(amount) || 0));
    }
    return splitLines.reduce((sum, l) => sum + Math.max(0, Math.round(Number(l.amount) || 0)), 0);
  }, [entryMode, amount, splitLines]);

  const projectedBalance = useMemo(() => {
    if (selectedContactBalance === null) return null;
    return txType === 'receipt'
      ? selectedContactBalance - effectiveAmount
      : selectedContactBalance + effectiveAmount;
  }, [selectedContactBalance, txType, effectiveAmount]);

  // Live double-entry journal preview inside the modal
  const liveJournalPreview = useMemo(() => {
    if (!selectedContact || effectiveAmount <= 0) return null;
    if (entryMode === 'single') {
      const selAcc = state.financialAccounts.find((a) => a.id === financialAccountId);
      const linkedInv = state.invoices.find((i) => i.id === linkedInvoiceId);
      return buildTransactionJournalLines({
        txType,
        voucherNumber: 'جدید',
        contactName: selectedContact.name,
        amount: effectiveAmount,
        method,
        financialAccounts: state.financialAccounts,
        financialAccountId: selAcc?.id,
        financialAccountName: selAcc?.name,
        referenceNumber,
        linkedInvoiceNumber: linkedInv?.invoiceNumber,
        description,
      });
    }
    const valid = splitLines.filter((l) => Math.round(Number(l.amount) || 0) > 0);
    if (valid.length === 0) return null;
    const lines = valid.map((l, idx) => {
      const amt = Math.round(Number(l.amount) || 0);
      const acc = state.financialAccounts.find((a) => a.id === l.financialAccountId);
      const resolved = resolveTreasuryAccountCodeName(
        l.method,
        txType,
        selectedContact.name,
        state.financialAccounts,
        acc?.id,
        acc?.name
      );
      return {
        id: `pv-${idx}`,
        accountCode: resolved.accountCode,
        accountName: resolved.accountName,
        description: `${getPaymentMethodLabel(l.method)}${l.referenceNumber ? ` — ${l.referenceNumber}` : ''}`,
        debit: txType === 'receipt' ? amt : 0,
        credit: txType === 'payment' ? amt : 0,
      };
    });
    lines.push({
      id: 'pv-cp',
      accountCode: txType === 'receipt' ? '۱۱۲۱۰۱' : '۲۱۱۲۰۱',
      accountName:
        txType === 'receipt'
          ? `بدهکاران تجاری — ${selectedContact.name}`
          : `بستانکاران تجاری — ${selectedContact.name}`,
      description: 'طرف‌حساب (بدهکار/بستانکار تجاری)',
      debit: txType === 'payment' ? effectiveAmount : 0,
      credit: txType === 'receipt' ? effectiveAmount : 0,
    });
    return {
      lines,
      totalDebit: effectiveAmount,
      totalCredit: effectiveAmount,
      isBalanced: true,
    };
  }, [
    selectedContact,
    effectiveAmount,
    entryMode,
    state.financialAccounts,
    state.invoices,
    financialAccountId,
    linkedInvoiceId,
    txType,
    method,
    referenceNumber,
    description,
    splitLines,
  ]);

  const openVoucherModal = (initialType: TransactionType) => {
    resetModalForm(initialType);
    setModalOpen(true);
  };

  const handleSelectOpenInvoice = (inv: Invoice, remaining: number) => {
    setLinkedInvoiceId(inv.id);
    if (entryMode === 'single') {
      setAmount(String(remaining));
    } else if (splitLines.length > 0) {
      setSplitLines((prev) =>
        prev.map((l, idx) => (idx === 0 ? { ...l, amount: String(remaining) } : l))
      );
    }
    if (!description.trim()) {
      setDescription(`تسویه فاکتور ${inv.invoiceNumber} — ${selectedContact?.name ?? ''}`);
    }
  };

  const isTreasuryDraftDirty =
    modalOpen &&
    (Number(amount) > 0 ||
      description.trim().length > 0 ||
      referenceNumber.trim().length > 0 ||
      sayadId.trim().length > 0 ||
      (entryMode === 'split' &&
        splitLines.some((l) => Number(l.amount) > 0 || l.referenceNumber.trim().length > 0)));

  const treasuryDraftPayload = useMemo(
    () => ({
      entryMode,
      txType,
      date,
      contactId,
      linkedInvoiceId,
      description,
      amount,
      method,
      financialAccountId,
      referenceNumber,
      dueDate,
      bankName,
      branchName,
      sayadId,
      splitLines,
    }),
    [
      entryMode,
      txType,
      date,
      contactId,
      linkedInvoiceId,
      description,
      amount,
      method,
      financialAccountId,
      referenceNumber,
      dueDate,
      bankName,
      branchName,
      sayadId,
      splitLines,
    ]
  );

  const { clearSavedDraft: clearTreasurySavedDraft } = useFormCrashDraft<typeof treasuryDraftPayload>({
    formId: 'treasury_tx_form',
    view: 'treasury',
    label: txType === 'receipt' ? 'فرم دریافت وجه' : 'فرم پرداخت وجه',
    summary:
      entryMode === 'split'
        ? 'ثبت ترکیبی چندردیفه'
        : amount
          ? `${toPersianDigits(amount)} تومان`
          : description.trim().slice(0, 30) || undefined,
    isDirty: isTreasuryDraftDirty,
    data: treasuryDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setEntryMode(d.entryMode ?? 'single');
      setTxType(d.txType ?? 'receipt');
      setDate(d.date || todayISODate());
      setContactId(d.contactId || '');
      setLinkedInvoiceId(d.linkedInvoiceId || '');
      setDescription(d.description || '');
      setAmount(d.amount || '');
      setMethod(d.method ?? 'pos');
      setFinancialAccountId(d.financialAccountId || '');
      setReferenceNumber(d.referenceNumber || '');
      setDueDate(d.dueDate || todayISODate());
      setBankName(d.bankName || '');
      setBranchName(d.branchName || '');
      setSayadId(d.sayadId || '');
      if (Array.isArray(d.splitLines) && d.splitLines.length > 0) setSplitLines(d.splitLines);
      setFormError('');
      setModalOpen(true);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!contactId) {
      setFormError('طرف‌حساب را انتخاب کنید.');
      return;
    }
    const linkedInv = state.invoices.find((i) => i.id === linkedInvoiceId);

    if (entryMode === 'single') {
      const numAmount = Math.round(Number(amount) || 0);
      if (numAmount <= 0) {
        setFormError('مبلغ باید بزرگتر از صفر باشد.');
        return;
      }
      if (method === 'check' && !dueDate) {
        setFormError('تاریخ سررسید چک را مشخص کنید.');
        return;
      }
      const selAcc = state.financialAccounts.find((a) => a.id === financialAccountId);
      addTransaction({
        type: txType,
        date,
        contactId,
        amount: numAmount,
        method,
        financialAccountId: selAcc?.id,
        financialAccountName: selAcc?.name,
        referenceNumber,
        dueDate: method === 'check' ? dueDate : undefined,
        bankName: method === 'check' ? bankName : undefined,
        branchName: method === 'check' ? branchName : undefined,
        sayadId: method === 'check' ? sayadId : undefined,
        linkedInvoiceId: linkedInv?.id,
        linkedInvoiceNumber: linkedInv?.invoiceNumber,
        description,
        autoRegisterCheck: method === 'check',
      });
      clearTreasurySavedDraft();
      setModalOpen(false);
      return;
    }

    const res = addSplitTransactions({
      type: txType,
      date,
      contactId,
      linkedInvoiceId: linkedInv?.id,
      linkedInvoiceNumber: linkedInv?.invoiceNumber,
      description,
      lines: splitLines.map((l) => {
        const acc = state.financialAccounts.find((a) => a.id === l.financialAccountId);
        return {
          method: l.method,
          amount: Math.round(Number(l.amount) || 0),
          financialAccountId: acc?.id,
          financialAccountName: acc?.name,
          referenceNumber: l.referenceNumber,
          dueDate: l.method === 'check' ? l.dueDate : undefined,
          bankName: l.method === 'check' ? l.bankName : undefined,
          branchName: l.method === 'check' ? l.branchName : undefined,
          sayadId: l.method === 'check' ? l.sayadId : undefined,
        };
      }),
    });
    if (!res.ok) {
      setFormError(res.error ?? 'خطا در ثبت سند ترکیبی');
      return;
    }
    clearTreasurySavedDraft();
    setModalOpen(false);
  };

  const handleOpenVoucher = (txVoucherId?: string) => {
    if (!txVoucherId) return;
    const found = state.journalVouchers.find((v) => v.id === txVoucherId);
    if (found) setPreviewVoucher(found);
  };

  const handleOpenInvoice = (invId?: string) => {
    if (!invId) return;
    const found = state.invoices.find((i) => i.id === invId);
    if (found) setPreviewInvoice(found);
  };

  // Excel import handlers
  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError('');
    setImportFileName(file.name);
    try {
      const parsed = await parseTransactionsExcel(file, importDefaultType);
      if (parsed.length === 0) {
        setImportError('هیچ ردیف معتبری در فایل اکسل یافت نشد.');
      }
      setImportRows(parsed);
    } catch {
      setImportError('خطا در خواندن فایل اکسل. فرمت xlsx، xls یا csv معتبر انتخاب کنید.');
      setImportRows([]);
    }
    e.target.value = '';
  };

  const validImportRows = useMemo(() => importRows.filter((r) => !r.error), [importRows]);

  const handleCommitImport = () => {
    if (validImportRows.length === 0) {
      notify('ردیف معتبری برای ایمپورت وجود ندارد.', 'error');
      return;
    }
    importTransactionsBatch(validImportRows, {
      skipDuplicates: importSkipDup,
      autoCreateContacts: importAutoContact,
    });
    setImportOpen(false);
    setImportRows([]);
    setImportFileName('');
  };

  const hasFilters = Boolean(
    filter !== 'all' || methodFilter !== 'all' || dateFrom || dateTo || search
  );

  return (
    <div className="space-y-5">
      {/* Treasury Balance Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">موجودی صندوق فروشگاه (نقدی)</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(treasury.cashBalance)}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">موجودی حساب بانکی</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(treasury.bankBalance)}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">جمع کل دریافتی‌ها</div>
          <div className="mt-1.5 text-xl font-bold text-emerald-700 tabular-nums">
            {formatToman(treasury.totalReceipts)}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">جمع کل پرداختی‌ها</div>
          <div className="mt-1.5 text-xl font-bold text-red-700 tabular-nums">
            {formatToman(treasury.totalPayments)}
          </div>
        </div>
      </div>

      {/* Transactions List Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    ['all', 'همه'],
                    ['receipt', 'دریافتی‌ها'],
                    ['payment', 'پرداختی‌ها'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      filter === key
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <select
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value as 'all' | PaymentMethod)}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              >
                <option value="all">همه روش‌ها</option>
                {METHOD_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setImportRows([]);
                  setImportFileName('');
                  setImportError('');
                  setImportOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>ایمپورت اکسل</span>
              </button>
              <button
                type="button"
                onClick={() => exportTransactionsToExcel(filteredTransactions)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>خروجی اکسل</span>
              </button>
              <button
                type="button"
                onClick={() => openVoucherModal('receipt')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>ثبت دریافت</span>
              </button>
              <button
                type="button"
                onClick={() => openVoucherModal('payment')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>ثبت پرداخت</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجوی طرف‌حساب، شماره سند، سند حسابداری، فاکتور یا پیگیری..."
                className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
            <div className="w-36">
              <JalaliDatePicker
                value={dateFrom}
                onChange={setDateFrom}
                allowClear
                compact
                placeholder="از تاریخ"
              />
            </div>
            <div className="w-36">
              <JalaliDatePicker
                value={dateTo}
                onChange={setDateTo}
                allowClear
                compact
                align="left"
                placeholder="تا تاریخ"
              />
            </div>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setMethodFilter('all');
                  setDateFrom('');
                  setDateTo('');
                  setSearch('');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>پاک‌سازی</span>
              </button>
            )}
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-sm font-medium text-slate-700">هیچ سند دریافت یا پرداختی یافت نشد.</p>
            <button
              type="button"
              onClick={() => openVoucherModal('receipt')}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>ثبت سند جدید</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">شماره سند</th>
                  <th className="py-3 px-4 whitespace-nowrap">تاریخ</th>
                  <th className="py-3 px-4 whitespace-nowrap">نوع</th>
                  <th className="py-3 px-4">طرف‌حساب</th>
                  <th className="py-3 px-4 whitespace-nowrap">روش / حساب</th>
                  <th className="py-3 px-4 whitespace-nowrap">ردگیری (سند / فاکتور)</th>
                  <th className="py-3 px-4">شرح و پیگیری</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">مبلغ (تومان)</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredTransactions.map((tx) => {
                  const isReceipt = tx.type === 'receipt';
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-bold text-slate-900 tabular-nums whitespace-nowrap text-xs">
                        {tx.voucherNumber}
                      </td>
                      <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap text-xs">
                        <div>{formatJalaliDate(tx.date)}</div>
                        {tx.createdAt && formatTimeFa(tx.createdAt, true) !== '—' && (
                          <div dir="ltr" className="text-[11px] text-slate-400 text-right mt-0.5">
                            {formatTimeFa(tx.createdAt, true)}
                          </div>
                        )}
                      </td>
                      <td
                        className={`py-3 px-4 text-xs font-semibold whitespace-nowrap ${
                          isReceipt ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {isReceipt ? 'دریافت وجه' : 'پرداخت وجه'}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap text-xs">
                        {tx.contactName}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        <div className="font-medium">{getPaymentMethodLabel(tx.method)}</div>
                        {tx.financialAccountName && (
                          <div className="text-[11px] text-slate-500">{tx.financialAccountName}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1 text-[11px] font-semibold tabular-nums">
                          {tx.journalVoucherNumber && (
                            <button
                              type="button"
                              onClick={() => handleOpenVoucher(tx.journalVoucherId)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 hover:bg-indigo-100 border border-indigo-200"
                              title="مشاهده سند حسابداری"
                            >
                              <BookOpen className="w-3 h-3" />
                              <span>{tx.journalVoucherNumber}</span>
                            </button>
                          )}
                          {tx.linkedInvoiceNumber && (
                            <button
                              type="button"
                              onClick={() => handleOpenInvoice(tx.linkedInvoiceId)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200"
                              title="مشاهده فاکتور مرتبط"
                            >
                              <ReceiptText className="w-3 h-3" />
                              <span>{tx.linkedInvoiceNumber}</span>
                            </button>
                          )}
                          {!tx.journalVoucherNumber && !tx.linkedInvoiceNumber && (
                            <span className="text-slate-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                        <div className="truncate">{tx.description}</div>
                        {(tx.referenceNumber || tx.dueDate || tx.bankName) && (
                          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums truncate">
                            {[
                              tx.referenceNumber
                                ? `پیگیری: ${toPersianDigits(tx.referenceNumber)}`
                                : null,
                              tx.bankName ? tx.bankName : null,
                              tx.dueDate ? `سررسید: ${formatJalaliDate(tx.dueDate)}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </td>
                      <td
                        className={`py-3 px-4 text-left font-bold tabular-nums whitespace-nowrap text-xs ${
                          isReceipt ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {isReceipt ? '+' : '-'}
                        {formatToman(tx.amount)}
                      </td>
                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => deleteTransaction(tx.id)}
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                          title="حذف سند مالی و سند حسابداری مرتبط"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Smart Receipt / Payment Voucher Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          txType === 'receipt'
            ? 'ثبت هوشمند سند دریافت وجه'
            : 'ثبت هوشمند سند پرداخت وجه'
        }
        subtitle="همگام‌سازی خودکار با صندوق/بانک، مانده طرف‌حساب، فاکتورهای باز، چک‌ها و دفتر اسناد حسابداری."
        size="xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}

          {/* Direction & Mode Switchers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setTxType('receipt');
                  setLinkedInvoiceId('');
                }}
                className={`py-2 text-xs font-bold rounded-md transition-colors ${
                  txType === 'receipt'
                    ? 'bg-white text-emerald-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                دریافت وجه (ورود)
              </button>
              <button
                type="button"
                onClick={() => {
                  setTxType('payment');
                  setLinkedInvoiceId('');
                }}
                className={`py-2 text-xs font-bold rounded-md transition-colors ${
                  txType === 'payment'
                    ? 'bg-white text-red-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                پرداخت وجه (خروج)
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setEntryMode('single')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  entryMode === 'single'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                تکی (یک روش)
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('split')}
                className={`inline-flex items-center justify-center gap-1 py-2 text-xs font-semibold rounded-md transition-colors ${
                  entryMode === 'split'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>ترکیبی (چندحسابی)</span>
              </button>
            </div>
          </div>

          {/* Contact Search & Balance Projection */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-8 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">طرف‌حساب *</label>
                <button
                  type="button"
                  onClick={() => setQuickContactOpen((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-800"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{quickContactOpen ? 'بازگشت به انتخاب' : 'ایجاد سریع طرف‌حساب'}</span>
                </button>
              </div>
              {quickContactOpen ? (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={quickContactName}
                    onChange={(e) => setQuickContactName(e.target.value)}
                    placeholder="نام شخص / شرکت *"
                    className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="tel"
                    dir="ltr"
                    value={quickContactPhone}
                    onChange={(e) => setQuickContactPhone(e.target.value)}
                    placeholder="شماره تماس"
                    className="sm:w-36 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-left tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!quickContactName.trim()) {
                        notify('نام طرف‌حساب جدید را وارد کنید.', 'error');
                        return;
                      }
                      const created = addContact({
                        name: quickContactName.trim(),
                        role: txType === 'receipt' ? 'buyer' : 'seller',
                        phone: quickContactPhone.trim(),
                        openingBalance: 0,
                      });
                      setContactId(created.id);
                      setQuickContactOpen(false);
                      setQuickContactName('');
                      setQuickContactPhone('');
                    }}
                    className="px-3 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
                  >
                    ثبت و انتخاب
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  <input
                    type="text"
                    value={contactFilter}
                    onChange={(e) => setContactFilter(e.target.value)}
                    placeholder="فیلتر نام / کد..."
                    className="sm:col-span-2 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
                  />
                  <select
                    value={contactId}
                    onChange={(e) => {
                      setContactId(e.target.value);
                      setLinkedInvoiceId('');
                    }}
                    className="sm:col-span-3 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-teal-700"
                  >
                    <option value="">— انتخاب طرف‌حساب —</option>
                    {filteredContacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.phone ? `(${toPersianDigits(c.phone)})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {selectedContactBalance !== null && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 tabular-nums">
                  <span>
                    مانده فعلی:{' '}
                    <strong
                      className={
                        selectedContactBalance > 0
                          ? 'text-emerald-700'
                          : selectedContactBalance < 0
                            ? 'text-red-700'
                            : 'text-slate-700'
                      }
                    >
                      {formatToman(Math.abs(selectedContactBalance))}{' '}
                      {selectedContactBalance > 0
                        ? 'بدهکار'
                        : selectedContactBalance < 0
                          ? 'بستانکار'
                          : 'تسویه'}
                    </strong>
                  </span>
                  {effectiveAmount > 0 && projectedBalance !== null && (
                    <span className="text-slate-600">
                      ← پس از ثبت:{' '}
                      <strong className="text-slate-900">
                        {formatToman(Math.abs(projectedBalance))}{' '}
                        {projectedBalance > 0
                          ? 'بدهکار'
                          : projectedBalance < 0
                            ? 'بستانکار'
                            : 'تسویه ✓'}
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="md:col-span-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-700">تاریخ سند (شمسی)</label>
                <LiveClockBadge variant="inline" label="ساعت" className="py-0.5 px-1.5 text-[10px]" />
              </div>
              <JalaliDatePicker value={date} onChange={setDate} align="left" />
            </div>
          </div>

          {/* Smart Open Invoices Quick Allocation */}
          {contactOpenInvoices.length > 0 && (
            <div className="bg-teal-50/60 border border-teal-200 rounded-lg p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-teal-900">
                  فاکتورهای باز ({toPersianDigits(contactOpenInvoices.length)} فاکتور تسویه‌نشده):
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const oldest = contactOpenInvoices[0];
                      if (oldest) handleSelectOpenInvoice(oldest.invoice, oldest.remaining);
                    }}
                    className="px-2 py-0.5 rounded bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800"
                  >
                    تسویه قدیمی‌ترین فاکتور (FIFO)
                  </button>
                  {linkedInvoiceId && (
                    <button
                      type="button"
                      onClick={() => setLinkedInvoiceId('')}
                      className="text-[11px] text-teal-800 hover:underline"
                    >
                      لغو اتصال
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {contactOpenInvoices.map(({ invoice, remaining }) => {
                  const active = linkedInvoiceId === invoice.id;
                  return (
                    <button
                      key={invoice.id}
                      type="button"
                      onClick={() => handleSelectOpenInvoice(invoice, remaining)}
                      className={`text-right px-2.5 py-1.5 rounded-lg border text-[11px] transition-colors tabular-nums ${
                        active
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white text-slate-800 border-teal-200 hover:border-teal-500'
                      }`}
                    >
                      <div className="font-bold">
                        {invoice.invoiceNumber} · {formatJalaliDate(invoice.date)}
                      </div>
                      <div className={active ? 'text-teal-100' : 'text-slate-500'}>
                        مانده: {formatToman(remaining)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* SINGLE MODE */}
          {entryMode === 'single' ? (
            <div className="space-y-3 bg-slate-50/70 border border-slate-200 rounded-xl p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">مبلغ (تومان) *</label>
                    {selectedContactBalance !== null && selectedContactBalance !== 0 && (
                      <div className="flex items-center gap-1 text-[10px]">
                        {[
                          [0.25, '۲۵٪'],
                          [0.5, '۵۰٪'],
                          [1, 'کل مانده'],
                        ].map(([ratio, lbl]) => (
                          <button
                            key={String(ratio)}
                            type="button"
                            onClick={() =>
                              setAmount(
                                String(Math.round(Math.abs(selectedContactBalance) * Number(ratio)))
                              )
                            }
                            className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-teal-800 hover:bg-teal-50 font-semibold"
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <input
                    type="number"
                    min={1}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="مثلاً: ۵۰۰۰۰۰۰"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-teal-700"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">روش پرداخت</label>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-teal-700"
                  >
                    {METHOD_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {eligibleAccounts.length > 0 && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700">حساب مالی مقصد/مبدأ</label>
                    <select
                      value={financialAccountId}
                      onChange={(e) => setFinancialAccountId(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {eligibleAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} — {acc.name}
                          {acc.bankName ? ` (${acc.bankName})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    {method === 'check' ? 'شماره سریال چک *' : 'شماره پیگیری / فیش'}
                  </label>
                  <input
                    type="text"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    placeholder={method === 'check' ? 'مثلاً: ۵۵۲۱۰۹' : 'اختیاری'}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              {method === 'check' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      نام بانک *
                    </label>
                    <input
                      type="text"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      placeholder="مثلاً: بانک ملت"
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">شعبه</label>
                    <input
                      type="text"
                      value={branchName}
                      onChange={(e) => setBranchName(e.target.value)}
                      placeholder="اختیاری"
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      شناسه صیادی (۱۶ رقمی)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={sayadId}
                      onChange={(e) => setSayadId(e.target.value)}
                      placeholder="1234567890123456"
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums text-left"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      تاریخ سررسید چک *
                    </label>
                    <JalaliDatePicker value={dueDate} onChange={setDueDate} align="left" />
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* SPLIT MULTI-METHOD MODE */
            <div className="space-y-2.5 bg-slate-50/70 border border-slate-200 rounded-xl p-3">
              {splitLines.map((line, idx) => {
                const lineAccs = getAccountsForPaymentMethod(line.method, state.financialAccounts);
                return (
                  <div
                    key={line.uid}
                    className="p-2.5 bg-white border border-slate-200 rounded-lg space-y-2"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <select
                        value={line.method}
                        onChange={(e) => {
                          const nextMethod = e.target.value as PaymentMethod;
                          const def = getDefaultAccountForMethod(
                            nextMethod,
                            state.financialAccounts
                          );
                          setSplitLines((prev) =>
                            prev.map((l) =>
                              l.uid === line.uid
                                ? { ...l, method: nextMethod, financialAccountId: def?.id ?? '' }
                                : l
                            )
                          );
                        }}
                        className="sm:col-span-3 px-2 py-1.5 text-xs border border-slate-200 rounded bg-white"
                      >
                        {METHOD_OPTIONS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>

                      <select
                        value={line.financialAccountId}
                        disabled={lineAccs.length === 0}
                        onChange={(e) =>
                          setSplitLines((prev) =>
                            prev.map((l) =>
                              l.uid === line.uid
                                ? { ...l, financialAccountId: e.target.value }
                                : l
                            )
                          )
                        }
                        className="sm:col-span-4 px-2 py-1.5 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-50"
                      >
                        {lineAccs.length === 0 ? (
                          <option value="">حساب سیستمی (چک / تهاتر)</option>
                        ) : (
                          lineAccs.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))
                        )}
                      </select>

                      <input
                        type="number"
                        min={0}
                        value={line.amount}
                        onChange={(e) =>
                          setSplitLines((prev) =>
                            prev.map((l) =>
                              l.uid === line.uid ? { ...l, amount: e.target.value } : l
                            )
                          )
                        }
                        placeholder="مبلغ (تومان)"
                        className="sm:col-span-3 px-2 py-1.5 text-xs border border-slate-200 rounded tabular-nums"
                      />

                      <div className="sm:col-span-2 flex items-center justify-end gap-1">
                        <span className="text-[10px] text-slate-400">#{toPersianDigits(idx + 1)}</span>
                        {splitLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setSplitLines((prev) => prev.filter((l) => l.uid !== line.uid))
                            }
                            className="p-1 text-slate-400 hover:text-red-600 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={line.referenceNumber}
                        onChange={(e) =>
                          setSplitLines((prev) =>
                            prev.map((l) =>
                              l.uid === line.uid ? { ...l, referenceNumber: e.target.value } : l
                            )
                          )
                        }
                        placeholder={line.method === 'check' ? 'شماره چک' : 'شماره پیگیری'}
                        className="px-2 py-1 text-[11px] border border-slate-200 rounded tabular-nums"
                      />
                      {line.method === 'check' && (
                        <>
                          <input
                            type="text"
                            value={line.bankName}
                            onChange={(e) =>
                              setSplitLines((prev) =>
                                prev.map((l) =>
                                  l.uid === line.uid ? { ...l, bankName: e.target.value } : l
                                )
                              )
                            }
                            placeholder="نام بانک"
                            className="px-2 py-1 text-[11px] border border-slate-200 rounded"
                          />
                          <JalaliDatePicker
                            value={line.dueDate}
                            onChange={(val) =>
                              setSplitLines((prev) =>
                                prev.map((l) =>
                                  l.uid === line.uid ? { ...l, dueDate: val } : l
                                )
                              )
                            }
                            compact
                          />
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSplitLines((prev) => [...prev, createEmptySplitLine('card_to_card')])}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>افزودن ردیف پرداخت</span>
                </button>
                <div className="text-xs font-bold text-slate-900 tabular-nums">
                  جمع کل ترکیبی: <span className="text-teal-800">{formatToman(effectiveAmount)}</span>
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">شرح سند</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="بابت تسویه فاکتور، علی‌الحساب و..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          {/* Live Double-Entry Journal Preview */}
          {liveJournalPreview && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-800">
                  پیش‌نمایش سند حسابداری دوطرفه (صدور خودکار)
                </span>
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>تراز</span>
                </span>
              </div>
              <table className="w-full text-[11px] text-right">
                <thead className="text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-1.5 px-3">کد</th>
                    <th className="py-1.5 px-3">عنوان حساب</th>
                    <th className="py-1.5 px-3 text-left">بدهکار</th>
                    <th className="py-1.5 px-3 text-left">بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {liveJournalPreview.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-1.5 px-3 tabular-nums text-slate-500">{l.accountCode}</td>
                      <td className="py-1.5 px-3 font-medium text-slate-800">{l.accountName}</td>
                      <td className="py-1.5 px-3 text-left tabular-nums font-semibold text-slate-900">
                        {l.debit > 0 ? formatToman(l.debit) : '—'}
                      </td>
                      <td className="py-1.5 px-3 text-left tabular-nums font-semibold text-slate-900">
                        {l.credit > 0 ? formatToman(l.credit) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className={`px-5 py-2 text-xs font-bold text-white rounded-lg transition-colors ${
                txType === 'receipt'
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : 'bg-slate-900 hover:bg-slate-800'
              }`}
            >
              {txType === 'receipt'
                ? 'ثبت نهایی دریافت و صدور سند'
                : 'ثبت نهایی پرداخت و صدور سند'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Excel Import Modal for Receipts & Payments */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="ایمپورت اکسل اسناد دریافت و پرداخت"
        subtitle="پشتیبانی از فایل‌های xlsx / xls / csv با تاریخ شمسی، ارقام فارسی و صدور خودکار سند حسابداری."
        size="2xl"
      >
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div className="space-y-1 text-xs text-slate-600">
              <div className="font-bold text-slate-900">ستون‌های پیشنهادی فایل اکسل:</div>
              <p>
                نوع سند (دریافت/پرداخت) · تاریخ · طرف حساب · تلفن · مبلغ · روش پرداخت · حساب مالی ·
                شماره پیگیری · شماره فاکتور · نام بانک · شناسه صیادی · سررسید چک · شرح
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={downloadTransactionsTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>دانلود قالب</span>
              </button>
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>انتخاب فایل اکسل</span>
              </button>
              <input
                ref={importFileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleSelectImportFile}
                className="hidden"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2 text-slate-700">
              <span>نوع پیش‌فرض (اگر ستون نوع خالی بود):</span>
              <select
                value={importDefaultType}
                onChange={(e) => setImportDefaultType(e.target.value as TransactionType)}
                className="px-2 py-1 border border-slate-300 rounded bg-white"
              >
                <option value="receipt">دریافت وجه</option>
                <option value="payment">پرداخت وجه</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={importSkipDup}
                onChange={(e) => setImportSkipDup(e.target.checked)}
                className="accent-teal-700"
              />
              <span>رد کردن ردیف‌های تکراری</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={importAutoContact}
                onChange={(e) => setImportAutoContact(e.target.checked)}
                className="accent-teal-700"
              />
              <span>ایجاد خودکار طرف‌حساب‌های جدید</span>
            </label>
          </div>

          {importError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{importError}</span>
            </div>
          )}

          {importRows.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>
                  فایل: <strong className="text-slate-900">{importFileName}</strong>
                </span>
                <span className="tabular-nums">
                  {toPersianDigits(validImportRows.length)} ردیف معتبر از{' '}
                  {toPersianDigits(importRows.length)} ردیف
                </span>
              </div>
              <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-72">
                <table className="w-full text-[11px] text-right">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                    <tr>
                      <th className="py-2 px-2">سطر</th>
                      <th className="py-2 px-2">نوع</th>
                      <th className="py-2 px-2">تاریخ</th>
                      <th className="py-2 px-2">طرف‌حساب</th>
                      <th className="py-2 px-2">روش</th>
                      <th className="py-2 px-2">حساب مالی</th>
                      <th className="py-2 px-2">مبلغ</th>
                      <th className="py-2 px-2">وضعیت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {importRows.map((row) => (
                      <tr key={row.rowIndex} className={row.error ? 'bg-red-50/70' : ''}>
                        <td className="py-2 px-2 tabular-nums text-slate-500">
                          {toPersianDigits(row.rowIndex)}
                        </td>
                        <td
                          className={`py-2 px-2 font-semibold ${
                            row.type === 'receipt' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {row.type === 'receipt' ? 'دریافت' : 'پرداخت'}
                        </td>
                        <td className="py-2 px-2 tabular-nums">{formatJalaliDate(row.date)}</td>
                        <td className="py-2 px-2 font-medium text-slate-900">{row.contactName || '—'}</td>
                        <td className="py-2 px-2">{getPaymentMethodLabel(row.method)}</td>
                        <td className="py-2 px-2 text-slate-600">{row.financialAccountName ?? 'پیش‌فرض'}</td>
                        <td className="py-2 px-2 font-bold tabular-nums">{formatToman(row.amount)}</td>
                        <td className="py-2 px-2">
                          {row.error ? (
                            <span className="text-red-700 font-semibold">{row.error}</span>
                          ) : (
                            <span className="text-emerald-700 font-semibold">معتبر</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              بستن
            </button>
            <button
              type="button"
              disabled={validImportRows.length === 0}
              onClick={handleCommitImport}
              className="px-5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-lg"
            >
              ثبت {toPersianDigits(validImportRows.length)} سند و صدور اسناد حسابداری
            </button>
          </div>
        </div>
      </Modal>

      {/* Trace Preview Modals */}
      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
        onOpenInvoice={handleOpenInvoice}
      />
      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />
    </div>
  );
};
