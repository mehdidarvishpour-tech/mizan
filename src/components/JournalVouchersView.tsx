import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  GitMerge,
  ListOrdered,
  Lock,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  Replace,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type {
  CheckRecord,
  Invoice,
  JournalVoucher,
  JournalVoucherSource,
  Transaction,
} from '../types/store';
import {
  formatJalaliDate,
  formatTimeFa,
  formatToman,
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { exportJournalVouchersToExcel } from '../utils/treasuryExcel';
import { getPendingDeleteIdSet } from '../utils/pendingDeletions';
import { JalaliDatePicker } from './JalaliDatePicker';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { Modal } from './Modal';
import { DocumentCommitModal } from './DocumentCommitModal';
import {
  type DocumentCommitPayload,
  createBrowserDocumentCommitTransport,
  createOperationIdForDocument,
} from '../utils/documentCommitClient';
import type { OfflineSyncCoordinator } from '../utils/offlineQueueDb';

const SOURCE_LABELS: Record<JournalVoucherSource, string> = {
  sale_invoice: 'فاکتور فروش',
  purchase_invoice: 'فاکتور خرید',
  sale_return: 'برگشت از فروش',
  purchase_return: 'برگشت از خرید',
  receipt: 'دریافت وجه',
  payment: 'پرداخت وجه',
  check: 'عملیات چک',
  stock_adjustment: 'تعدیل انبار',
  manual: 'دستی',
};

const SOURCE_BADGE_STYLES: Record<JournalVoucherSource, string> = {
  sale_invoice: 'bg-teal-50 text-teal-800 border-teal-200',
  purchase_invoice: 'bg-sky-50 text-sky-800 border-sky-200',
  sale_return: 'bg-orange-50 text-orange-800 border-orange-200',
  purchase_return: 'bg-purple-50 text-purple-800 border-purple-200',
  receipt: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  payment: 'bg-rose-50 text-rose-800 border-rose-200',
  check: 'bg-amber-50 text-amber-800 border-amber-200',
  stock_adjustment: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  manual: 'bg-slate-100 text-slate-700 border-slate-300',
};

type ViewTab = 'active' | 'hidden';
type SortField = 'date' | 'voucherNumber' | 'totalDebit' | 'source';

interface ManualLineDraft {
  uid: string;
  accountCode: string;
  accountName: string;
  description: string;
  debit: string;
  credit: string;
}

const normalizeAmountInput = (raw: string): string =>
  String(raw ?? '')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[^\d]/g, '');

const parseAmount = (raw: string): number => {
  const cleaned = normalizeAmountInput(raw);
  return cleaned ? Number(cleaned) || 0 : 0;
};

const parseVoucherNumeric = (voucherNumber: string): number => {
  const en = String(voucherNumber ?? '').replace(/[۰-۹]/g, (d) =>
    String(d.charCodeAt(0) - 1776)
  );
  const m = en.match(/(\d+)/);
  return m ? Number(m[1]) : 0;
};

export const JournalVouchersView: React.FC<{
  offlineCoordinator?: OfflineSyncCoordinator;
  isAdmin?: boolean;
}> = ({ offlineCoordinator, isAdmin = true }) => {
  const {
    state,
    notify,
    addManualJournalVoucher,
    updateJournalVoucher,
    hideJournalVouchers,
    restoreJournalVouchers,
    permanentlyDeleteJournalVouchers,
    duplicateJournalVoucher,
    transferAccountCoding,
    mergeJournalVouchers,
    renumberJournalVouchers,
    syncMissingJournalVouchers,
    pendingDeletions,
  } = useStore();

  const [viewTab, setViewTab] = useState<ViewTab>('active');
  const [commitModalOpen, setCommitModalOpen] = useState(false);
  const [commitPayload, setCommitPayload] = useState<DocumentCommitPayload | null>(null);
  const pendingVoucherRef = React.useRef<{
    date: string;
    description: string;
    contactId?: string;
    lines: Array<{
      accountCode: string;
      accountName: string;
      description: string;
      debit: number;
      credit: number;
    }>;
  } | null>(null);
  const commitTransport = useMemo(
    () => createBrowserDocumentCommitTransport(offlineCoordinator),
    [offlineCoordinator]
  );
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | JournalVoucherSource>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<SortField>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Selection states (separate per tab)
  const [selectedActiveIds, setSelectedActiveIds] = useState<string[]>([]);
  const [selectedHiddenIds, setSelectedHiddenIds] = useState<string[]>([]);

  // Cross-module traceability preview modals
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewTx, setPreviewTx] = useState<Transaction | null>(null);
  const [previewCheck, setPreviewCheck] = useState<CheckRecord | null>(null);

  // Create / Edit voucher modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<JournalVoucher | null>(null);
  const [editorDate, setEditorDate] = useState(todayISODate());
  const [editorContactId, setEditorContactId] = useState('');
  const [editorDesc, setEditorDesc] = useState('');
  const [editorError, setEditorError] = useState('');
  const [editorLines, setEditorLines] = useState<ManualLineDraft[]>([
    { uid: 'ml-1', accountCode: '', accountName: '', description: '', debit: '', credit: '' },
    { uid: 'ml-2', accountCode: '', accountName: '', description: '', debit: '', credit: '' },
  ]);

  // Bulk account coding transfer modal
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferFromCode, setTransferFromCode] = useState('');
  const [transferToCode, setTransferToCode] = useState('');
  const [transferDateFrom, setTransferDateFrom] = useState('');
  const [transferDateTo, setTransferDateTo] = useState('');
  const [transferOnlySelected, setTransferOnlySelected] = useState(false);
  const [transferError, setTransferError] = useState('');

  // Merge modal
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeDate, setMergeDate] = useState(todayISODate());
  const [mergeDesc, setMergeDesc] = useState('');
  const [mergeConsolidate, setMergeConsolidate] = useState(true);
  const [mergeOriginalAction, setMergeOriginalAction] = useState<'hide' | 'delete'>('hide');
  const [mergeError, setMergeError] = useState('');

  // Renumber & sort modal
  const [renumberOpen, setRenumberOpen] = useState(false);
  const [renumberSortBy, setRenumberSortBy] = useState<SortField>('date');
  const [renumberDir, setRenumberDir] = useState<'asc' | 'desc'>('asc');
  const [renumberStart, setRenumberStart] = useState('1001');

  // Hide (soft-delete) confirmation modal
  const [hideTargetIds, setHideTargetIds] = useState<string[]>([]);
  const [hideReason, setHideReason] = useState('');

  // Permanent delete confirmation modal
  const [permDeleteIds, setPermDeleteIds] = useState<string[]>([]);

  const pendingDeleteVoucherIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'journal_voucher'),
    [pendingDeletions]
  );

  const activeVouchers = useMemo(
    () => state.journalVouchers.filter((v) => !v.isHidden && !pendingDeleteVoucherIds.has(v.id)),
    [state.journalVouchers, pendingDeleteVoucherIds]
  );

  const hiddenVouchers = useMemo(
    () => state.journalVouchers.filter((v) => v.isHidden),
    [state.journalVouchers]
  );

  const matchFilters = (v: JournalVoucher) => {
    const q = search.trim().toLowerCase();
    if (sourceFilter !== 'all' && v.source !== sourceFilter) return false;
    if (dateFrom && v.date < dateFrom) return false;
    if (dateTo && v.date > dateTo) return false;
    if (!q) return true;
    return (
      v.voucherNumber.toLowerCase().includes(q) ||
      (v.linkedInvoiceNumber ?? '').toLowerCase().includes(q) ||
      (v.linkedTransactionNumber ?? '').toLowerCase().includes(q) ||
      (v.linkedCheckSerial ?? '').toLowerCase().includes(q) ||
      (v.contactName ?? '').toLowerCase().includes(q) ||
      (v.hiddenReason ?? '').toLowerCase().includes(q) ||
      v.description.toLowerCase().includes(q) ||
      v.lines.some(
        (l) =>
          l.accountCode.toLowerCase().includes(q) ||
          l.accountName.toLowerCase().includes(q) ||
          l.description.toLowerCase().includes(q)
      )
    );
  };

  const filteredActive = useMemo(() => {
    const list = activeVouchers.filter(matchFilters);
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === 'date') {
        const cmp = a.date.localeCompare(b.date);
        return cmp !== 0 ? cmp * dir : (parseVoucherNumeric(a.voucherNumber) - parseVoucherNumeric(b.voucherNumber)) * dir;
      }
      if (sortBy === 'totalDebit') {
        return (a.totalDebit - b.totalDebit) * dir;
      }
      if (sortBy === 'source') {
        const cmp = a.source.localeCompare(b.source);
        return cmp !== 0 ? cmp * dir : a.date.localeCompare(b.date) * dir;
      }
      return (parseVoucherNumeric(a.voucherNumber) - parseVoucherNumeric(b.voucherNumber)) * dir;
    });
  }, [activeVouchers, search, sourceFilter, dateFrom, dateTo, sortBy, sortDir]);

  const filteredHidden = useMemo(() => {
    return [...hiddenVouchers]
      .filter(matchFilters)
      .sort((a, b) => (b.hiddenAt ?? '').localeCompare(a.hiddenAt ?? ''));
  }, [hiddenVouchers, search, sourceFilter, dateFrom, dateTo]);

  // Keep selections clean when items disappear or switch status
  const validSelectedActiveIds = useMemo(
    () => selectedActiveIds.filter((id) => activeVouchers.some((v) => v.id === id)),
    [selectedActiveIds, activeVouchers]
  );
  const validSelectedHiddenIds = useMemo(
    () => selectedHiddenIds.filter((id) => hiddenVouchers.some((v) => v.id === id)),
    [selectedHiddenIds, hiddenVouchers]
  );

  // Integrity audit (active vouchers only for totals/balance; full list for missing link check)
  const audit = useMemo(() => {
    const unlinkedInvoices = state.invoices.filter(
      (inv) => !state.journalVouchers.some((v) => v.linkedInvoiceId === inv.id)
    ).length;
    const unlinkedTxs = state.transactions.filter(
      (tx) =>
        !tx.linkedInvoiceId &&
        !state.journalVouchers.some((v) => v.linkedTransactionId === tx.id)
    ).length;
    const unbalancedCount = activeVouchers.filter((v) => !v.isBalanced).length;
    const totalDebit = filteredActive.reduce((s, v) => s + v.totalDebit, 0);
    const totalCredit = filteredActive.reduce((s, v) => s + v.totalCredit, 0);
    return {
      unlinkedInvoices,
      unlinkedTxs,
      missingTotal: unlinkedInvoices + unlinkedTxs,
      unbalancedCount,
      totalDebit,
      totalCredit,
      allBalanced: totalDebit === totalCredit,
    };
  }, [state.invoices, state.transactions, state.journalVouchers, activeVouchers, filteredActive]);

  const editorTotals = useMemo(() => {
    const debit = editorLines.reduce((s, l) => s + Math.max(0, parseAmount(l.debit)), 0);
    const credit = editorLines.reduce((s, l) => s + Math.max(0, parseAmount(l.credit)), 0);
    return { debit, credit, diff: debit - credit, balanced: debit > 0 && debit === credit };
  }, [editorLines]);

  const selectableAccounts = useMemo(
    () =>
      [...state.accounts]
        .filter((a) => a.level !== 'group')
        .sort((a, b) => a.code.localeCompare(b.code)),
    [state.accounts]
  );

  // Accounts actually used in active vouchers (for source dropdown in coding transfer)
  const usedAccounts = useMemo(() => {
    const map = new Map<string, { code: string; name: string; count: number }>();
    for (const v of activeVouchers) {
      for (const l of v.lines) {
        const cur = map.get(l.accountCode) ?? {
          code: l.accountCode,
          name: l.accountName,
          count: 0,
        };
        cur.count += 1;
        map.set(l.accountCode, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [activeVouchers]);

  // Live preview of account coding transfer impact
  const transferPreview = useMemo(() => {
    if (!transferFromCode) return { lines: 0, vouchers: 0, debit: 0, credit: 0 };
    const idFilter =
      transferOnlySelected && validSelectedActiveIds.length > 0
        ? new Set(validSelectedActiveIds)
        : null;
    let lines = 0;
    let vouchers = 0;
    let debit = 0;
    let credit = 0;
    for (const v of activeVouchers) {
      if (idFilter && !idFilter.has(v.id)) continue;
      if (transferDateFrom && v.date < transferDateFrom) continue;
      if (transferDateTo && v.date > transferDateTo) continue;
      let hit = false;
      for (const l of v.lines) {
        if (l.accountCode === transferFromCode) {
          lines += 1;
          debit += l.debit;
          credit += l.credit;
          hit = true;
        }
      }
      if (hit) vouchers += 1;
    }
    return { lines, vouchers, debit, credit };
  }, [activeVouchers, transferFromCode, transferDateFrom, transferDateTo, transferOnlySelected, validSelectedActiveIds]);

  const mergeSelectedVouchers = useMemo(
    () => activeVouchers.filter((v) => validSelectedActiveIds.includes(v.id)),
    [activeVouchers, validSelectedActiveIds]
  );

  const openInvoiceById = (id: string) => {
    const found = state.invoices.find((i) => i.id === id);
    if (found) setPreviewInvoice(found);
  };

  const openTxById = (id: string) => {
    const found = state.transactions.find((t) => t.id === id);
    if (found) setPreviewTx(found);
  };

  const openCheckById = (id: string) => {
    const found = (state.checks ?? []).find((c) => c.id === id);
    if (found) setPreviewCheck(found);
  };

  // Selection helpers
  const allActiveSelected =
    filteredActive.length > 0 &&
    filteredActive.every((v) => validSelectedActiveIds.includes(v.id));
  const toggleSelectAllActive = () => {
    if (allActiveSelected) {
      setSelectedActiveIds([]);
    } else {
      setSelectedActiveIds(filteredActive.map((v) => v.id));
    }
  };
  const toggleSelectActive = (id: string) => {
    setSelectedActiveIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const allHiddenSelected =
    filteredHidden.length > 0 &&
    filteredHidden.every((v) => validSelectedHiddenIds.includes(v.id));
  const toggleSelectAllHidden = () => {
    if (allHiddenSelected) {
      setSelectedHiddenIds([]);
    } else {
      setSelectedHiddenIds(filteredHidden.map((v) => v.id));
    }
  };
  const toggleSelectHidden = (id: string) => {
    setSelectedHiddenIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const ensureAdmin = (): boolean => {
    if (!isAdmin) {
      notify('درج سند دستی و ویرایش اسناد حسابداری فقط توسط مدیریت سیستم مجاز است.', 'error');
      return false;
    }
    return true;
  };

  // Editor modal handlers (Create & Edit)
  const handleOpenManual = () => {
    if (!ensureAdmin()) return;
    setEditingVoucher(null);
    setEditorDate(todayISODate());
    setEditorContactId('');
    setEditorDesc('');
    setEditorError('');
    setEditorLines([
      { uid: `ml-${Date.now()}-1`, accountCode: '', accountName: '', description: '', debit: '', credit: '' },
      { uid: `ml-${Date.now()}-2`, accountCode: '', accountName: '', description: '', debit: '', credit: '' },
    ]);
    setEditorOpen(true);
  };

  const handleOpenEdit = (v: JournalVoucher) => {
    if (!ensureAdmin()) return;
    setEditingVoucher(v);
    setEditorDate(v.date);
    setEditorContactId(v.contactId ?? '');
    setEditorDesc(v.description);
    setEditorError('');
    setEditorLines(
      v.lines.map((l, idx) => ({
        uid: `ed-${Date.now()}-${idx}`,
        accountCode: l.accountCode,
        accountName: l.accountName,
        description: l.description,
        debit: l.debit > 0 ? String(l.debit) : '',
        credit: l.credit > 0 ? String(l.credit) : '',
      }))
    );
    setEditorOpen(true);
  };

  const isVoucherDraftDirty =
    editorOpen &&
    (editorDesc.trim().length > 0 ||
      Boolean(editorContactId) ||
      editorLines.some(
        (l) =>
          Boolean(l.accountCode.trim()) ||
          Boolean(l.description.trim()) ||
          Boolean(l.debit.trim()) ||
          Boolean(l.credit.trim())
      ));

  const voucherDraftPayload = useMemo(
    () => ({
      editingVoucherId: editingVoucher?.id ?? null,
      editorDate,
      editorContactId,
      editorDesc,
      editorLines,
    }),
    [editingVoucher, editorDate, editorContactId, editorDesc, editorLines]
  );

  const { clearSavedDraft: clearVoucherSavedDraft } = useFormCrashDraft<typeof voucherDraftPayload>({
    formId: 'journal_voucher_editor',
    view: 'journal_vouchers',
    label: 'فرم ثبت سند حسابداری',
    summary: `${toPersianDigits(editorLines.length)} سطر سند${editorDesc.trim() ? ` — ${editorDesc.trim().slice(0, 32)}` : ''}`,
    isDirty: isVoucherDraftDirty,
    data: voucherDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      const existing = d.editingVoucherId
        ? state.journalVouchers.find((v) => v.id === d.editingVoucherId) ?? null
        : null;
      setEditingVoucher(existing);
      setEditorDate(d.editorDate || todayISODate());
      setEditorContactId(d.editorContactId || '');
      setEditorDesc(d.editorDesc || '');
      setEditorLines(
        Array.isArray(d.editorLines) && d.editorLines.length > 0
          ? d.editorLines
          : [
              { uid: 'ml-r1', accountCode: '', accountName: '', description: '', debit: '', credit: '' },
              { uid: 'ml-r2', accountCode: '', accountName: '', description: '', debit: '', credit: '' },
            ]
      );
      setEditorError('');
      setEditorOpen(true);
    },
  });

  const handleSelectAccountForLine = (uid: string, code: string) => {
    const matched = state.accounts.find((a) => a.code === code);
    setEditorLines((prev) =>
      prev.map((l) =>
        l.uid === uid ? { ...l, accountCode: code, accountName: matched?.name ?? l.accountName } : l
      )
    );
  };

  const handleAutoBalanceLine = (uid: string) => {
    const otherDebit = editorLines
      .filter((l) => l.uid !== uid)
      .reduce((s, l) => s + Math.max(0, parseAmount(l.debit)), 0);
    const otherCredit = editorLines
      .filter((l) => l.uid !== uid)
      .reduce((s, l) => s + Math.max(0, parseAmount(l.credit)), 0);
    const diff = otherDebit - otherCredit;
    if (diff === 0) return;
    setEditorLines((prev) =>
      prev.map((l) =>
        l.uid === uid
          ? {
              ...l,
              debit: diff < 0 ? String(Math.abs(diff)) : '',
              credit: diff > 0 ? String(diff) : '',
            }
          : l
      )
    );
  };

  const handleSubmitEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureAdmin()) return;
    setEditorError('');
    const normalizedLines = editorLines.map((l) => ({
      accountCode: l.accountCode.trim(),
      accountName: l.accountName.trim(),
      description: l.description.trim(),
      debit: parseAmount(l.debit),
      credit: parseAmount(l.credit),
    }));
    const nonZeroLines = normalizedLines.filter((l) => l.debit > 0 || l.credit > 0);
    if (nonZeroLines.some((l) => !l.accountCode || !l.accountName)) {
      setEditorError('برای تمام سطرهای دارای مبلغ باید یک حساب معتبر از کدینگ انتخاب کنید.');
      return;
    }
    if (nonZeroLines.length < 2) {
      setEditorError('سند باید حداقل شامل دو سطر (بدهکار و بستانکار) با حساب معتبر باشد.');
      return;
    }
    const payload = {
      date: editorDate,
      description: editorDesc,
      contactId: editorContactId || undefined,
      lines: nonZeroLines,
    };
    if (editingVoucher) {
      const res = updateJournalVoucher(editingVoucher.id, payload);
      if (!res.ok) {
        setEditorError(res.error ?? 'خطا در ثبت تغییرات سند');
        return;
      }
      clearVoucherSavedDraft();
      setEditorOpen(false);
      setEditingVoucher(null);
      return;
    }

    pendingVoucherRef.current = payload;
    setCommitPayload({
      operationId: createOperationIdForDocument(),
      docType: 'journal_voucher',
      date: payload.date,
      contactId: payload.contactId,
      notes: payload.description,
      journalLines: payload.lines,
    });
    setCommitModalOpen(true);
  };

  // Coding transfer modal handlers
  const handleOpenTransfer = (onlySelected = false) => {
    if (!ensureAdmin()) return;
    setTransferFromCode(usedAccounts[0]?.code ?? '');
    setTransferToCode('');
    setTransferDateFrom('');
    setTransferDateTo('');
    setTransferOnlySelected(onlySelected && validSelectedActiveIds.length > 0);
    setTransferError('');
    setTransferOpen(true);
  };

  const handleSubmitTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureAdmin()) return;
    setTransferError('');
    const res = transferAccountCoding({
      fromCode: transferFromCode,
      toCode: transferToCode,
      dateFrom: transferDateFrom || undefined,
      dateTo: transferDateTo || undefined,
      voucherIds: transferOnlySelected ? validSelectedActiveIds : undefined,
    });
    if (!res.ok) {
      setTransferError(res.error ?? 'خطا در انتقال کدینگ');
      return;
    }
    setTransferOpen(false);
  };

  // Merge modal handlers
  const handleOpenMerge = () => {
    if (!ensureAdmin()) return;
    if (validSelectedActiveIds.length < 2) return;
    const nums = mergeSelectedVouchers.map((v) => v.voucherNumber).join('، ');
    setMergeDate(todayISODate());
    setMergeDesc(`سند ادغامی از اسناد: ${nums}`);
    setMergeConsolidate(true);
    setMergeOriginalAction('hide');
    setMergeError('');
    setMergeOpen(true);
  };

  const handleSubmitMerge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureAdmin()) return;
    setMergeError('');
    const res = mergeJournalVouchers({
      voucherIds: validSelectedActiveIds,
      date: mergeDate,
      description: mergeDesc,
      consolidateByAccount: mergeConsolidate,
      originalAction: mergeOriginalAction,
    });
    if (!res.ok) {
      setMergeError(res.error ?? 'خطا در ادغام اسناد');
      return;
    }
    setSelectedActiveIds([]);
    setMergeOpen(false);
  };

  // Renumber modal handler
  const handleSubmitRenumber = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureAdmin()) return;
    const startNum = Number(renumberStart) || 1001;
    renumberJournalVouchers({
      sortBy: renumberSortBy,
      direction: renumberDir,
      startNumber: startNum,
    });
    setSortBy(renumberSortBy);
    setSortDir(renumberDir);
    setRenumberOpen(false);
  };

  // Hide confirmation handler
  const handleConfirmHide = () => {
    if (!ensureAdmin()) return;
    if (hideTargetIds.length === 0) return;
    hideJournalVouchers(hideTargetIds, hideReason);
    setSelectedActiveIds((prev) => prev.filter((id) => !hideTargetIds.includes(id)));
    setHideTargetIds([]);
    setHideReason('');
  };

  // Permanent delete confirmation handler
  const handleConfirmPermDelete = () => {
    if (!ensureAdmin()) return;
    if (permDeleteIds.length === 0) return;
    permanentlyDeleteJournalVouchers(permDeleteIds);
    setSelectedHiddenIds((prev) => prev.filter((id) => !permDeleteIds.includes(id)));
    setPermDeleteIds([]);
  };

  const hasFilters = Boolean(search || sourceFilter !== 'all' || dateFrom || dateTo);

  return (
    <div className="space-y-5">
      {/* KPI & Audit Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">اسناد فعال / مخفی‌شده</div>
          <div className="mt-1.5 flex items-baseline gap-2.5 tabular-nums">
            <span className="text-2xl font-bold text-slate-900">
              {toPersianDigits(filteredActive.length)}
            </span>
            <span className="text-xs font-normal text-slate-500">فعال</span>
            {hiddenVouchers.length > 0 && (
              <button
                type="button"
                onClick={() => setViewTab('hidden')}
                className="text-xs font-semibold text-amber-700 hover:underline mr-auto"
              >
                {toPersianDigits(hiddenVouchers.length)} مخفی
              </button>
            )}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">جمع گردش بدهکار (اسناد فعال)</div>
          <div className="mt-1.5 text-xl font-bold text-teal-800 tabular-nums">
            {formatToman(audit.totalDebit)}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">جمع گردش بستانکار (اسناد فعال)</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(audit.totalCredit)}
          </div>
        </div>
        <div className="p-4 sm:p-5 flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-slate-500">وضعیت تراز و ردگیری کل</div>
          <div className="flex items-center justify-between gap-2">
            {audit.allBalanced && audit.missingTotal === 0 && audit.unbalancedCount === 0 ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>تراز کامل و متصل</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {audit.missingTotal > 0
                    ? `${toPersianDigits(audit.missingTotal)} عملیات بدون سند`
                    : `${toPersianDigits(audit.unbalancedCount)} سند نامتراز`}
                </span>
              </span>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={syncMissingJournalVouchers}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap"
                title="بررسی و صدور اسناد حسابداری برای کلیه عملیات جامانده"
              >
                <RefreshCw className="w-3 h-3" />
                <span>همگام‌سازی</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Card with Active / Hidden Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Top Section Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-3 border-b border-slate-200 bg-slate-50/70">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewTab('active')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
                viewTab === 'active'
                  ? 'border-teal-700 text-teal-800 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-4 h-4" />
              <span>مدیریت اسناد فعال</span>
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                ({toPersianDigits(activeVouchers.length)})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab('hidden')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
                viewTab === 'hidden'
                  ? 'border-amber-600 text-amber-800 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <EyeOff className="w-4 h-4" />
              <span>اسناد حذف‌شده و مخفی</span>
              <span
                className={`text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-full ${
                  hiddenVouchers.length > 0
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {toPersianDigits(hiddenVouchers.length)}
              </span>
            </button>
          </div>

          {viewTab === 'active' && (
            <div className="flex flex-wrap items-center gap-2 pb-2">
              {isAdmin ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleOpenTransfer(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Replace className="w-3.5 h-3.5 text-teal-700" />
                    <span>انتقال بین کدینگ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!ensureAdmin()) return;
                      setRenumberSortBy(sortBy);
                      setRenumberDir('asc');
                      setRenumberStart('1001');
                      setRenumberOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <ListOrdered className="w-3.5 h-3.5 text-sky-700" />
                    <span>شماره‌گذاری مجدد</span>
                  </button>
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg whitespace-nowrap">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>حالت مشاهده — درج و ویرایش در اختیار مدیریت است</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => exportJournalVouchersToExcel(filteredActive)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>خروجی اکسل</span>
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleOpenManual}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>ثبت سند دستی</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Hidden Tab Notice Banner */}
        {viewTab === 'hidden' && (
          <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                اسناد این بخش کاملاً <strong>مخفی</strong> هستند و در هیچ‌یک از گزارش‌های حسابداری، تراز آزمایشی و دفاتر الکترونیک مالیاتی نمایش داده نمی‌شوند. با <strong>فعال‌سازی مجدد</strong>، سند بلافاصله به لیست اصلی و تمامی گزارش‌ها بازمی‌گردد.
              </span>
            </div>
          </div>
        )}

        {/* Filters & Sort Toolbar */}
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  ['all', 'همه اسناد'],
                  ['sale_invoice', 'فروش'],
                  ['purchase_invoice', 'خرید'],
                  ['receipt', 'دریافت'],
                  ['payment', 'پرداخت'],
                  ['check', 'چک'],
                  ['stock_adjustment', 'انبار'],
                  ['manual', 'دستی'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSourceFilter(k)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    sourceFilter === k
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {viewTab === 'active' && (
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                  <span className="hidden sm:inline">مرتب‌سازی:</span>
                </div>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortField)}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
                >
                  <option value="date">تاریخ سند</option>
                  <option value="voucherNumber">شماره سند</option>
                  <option value="totalDebit">مبلغ سند</option>
                  <option value="source">نوع / مبدأ</option>
                </select>
                <button
                  type="button"
                  onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-white hover:bg-slate-50 text-slate-700"
                  title="تغییر جهت مرتب‌سازی"
                >
                  {sortDir === 'asc' ? (
                    <>
                      <ArrowUp className="w-3.5 h-3.5 text-teal-700" />
                      <span>صعودی</span>
                    </>
                  ) : (
                    <>
                      <ArrowDown className="w-3.5 h-3.5 text-teal-700" />
                      <span>نزولی</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[230px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجو شماره سند، فاکتور، سند خزانه، چک، طرف‌حساب، شرح یا کد حساب..."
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
                  setSearch('');
                  setSourceFilter('all');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>پاک‌سازی</span>
              </button>
            )}
          </div>

          {/* Contextual Bulk Action Bar (Active Tab) */}
          {isAdmin && viewTab === 'active' && validSelectedActiveIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-teal-50 border border-teal-200 rounded-lg text-xs">
              <div className="font-bold text-teal-900 tabular-nums">
                {toPersianDigits(validSelectedActiveIds.length)} سند انتخاب شده است
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenTransfer(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-teal-900 bg-white hover:bg-teal-100 border border-teal-300 rounded-md"
                >
                  <Replace className="w-3.5 h-3.5" />
                  <span>انتقال کدینگ روی انتخاب‌شده‌ها</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenMerge}
                  disabled={validSelectedActiveIds.length < 2}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-md"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  <span>ادغام اسناد</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!ensureAdmin()) return;
                    setHideTargetIds(validSelectedActiveIds);
                    setHideReason('');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>حذف موقت و مخفی‌سازی</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedActiveIds([])}
                  className="px-2 py-1.5 text-slate-600 hover:text-slate-900"
                >
                  لغو انتخاب
                </button>
              </div>
            </div>
          )}

          {/* Contextual Bulk Action Bar (Hidden Tab) */}
          {isAdmin && viewTab === 'hidden' && validSelectedHiddenIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs">
              <div className="font-bold text-amber-900 tabular-nums">
                {toPersianDigits(validSelectedHiddenIds.length)} سند مخفی انتخاب شده است
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!ensureAdmin()) return;
                    restoreJournalVouchers(validSelectedHiddenIds);
                    setSelectedHiddenIds([]);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>فعال‌سازی مجدد و نمایش در گزارش‌ها</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!ensureAdmin()) return;
                    setPermDeleteIds(validSelectedHiddenIds);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف دائم</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedHiddenIds([])}
                  className="px-2 py-1.5 text-slate-600 hover:text-slate-900"
                >
                  لغو انتخاب
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ACTIVE VOUCHERS TABLE */}
        {viewTab === 'active' ? (
          filteredActive.length === 0 ? (
            <div className="py-16 px-6 text-center text-sm text-slate-500">
              <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              سند حسابداری فعالی با این فیلترها یافت نشد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={allActiveSelected}
                        onChange={toggleSelectAllActive}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                        aria-label="انتخاب همه اسناد فعال"
                      />
                    </th>
                    <th className="py-3 px-3 whitespace-nowrap">شماره سند</th>
                    <th className="py-3 px-3 whitespace-nowrap">تاریخ</th>
                    <th className="py-3 px-3 whitespace-nowrap">مبدأ</th>
                    <th className="py-3 px-3 whitespace-nowrap">مرجع و ردگیری</th>
                    <th className="py-3 px-3">شرح سند</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">جمع بدهکار</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">جمع بستانکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">تراز</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">عملیات مدیریت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredActive.map((v) => {
                    const checked = validSelectedActiveIds.includes(v.id);
                    return (
                      <tr
                        key={v.id}
                        className={`transition-colors ${
                          checked ? 'bg-teal-50/50' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-3 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectActive(v.id)}
                            className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                            aria-label={`انتخاب سند ${v.voucherNumber}`}
                          />
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewVoucher(v)}
                            className="hover:text-teal-700"
                          >
                            {v.voucherNumber}
                          </button>
                        </td>
                        <td className="py-3 px-3 text-slate-600 tabular-nums whitespace-nowrap text-xs">
                          <div>{formatJalaliDate(v.date)}</div>
                          {v.createdAt && formatTimeFa(v.createdAt, true) !== '—' && (
                            <div dir="ltr" className="text-[11px] text-slate-400 text-right mt-0.5">
                              {formatTimeFa(v.createdAt, true)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold border ${SOURCE_BADGE_STYLES[v.source]}`}
                          >
                            {SOURCE_LABELS[v.source]}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
                            {v.linkedInvoiceId && v.linkedInvoiceNumber && (
                              <button
                                type="button"
                                onClick={() => openInvoiceById(v.linkedInvoiceId!)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200"
                                title="مشاهده فاکتور مرتبط"
                              >
                                <ReceiptText className="w-3 h-3" />
                                <span>{v.linkedInvoiceNumber}</span>
                              </button>
                            )}
                            {v.linkedTransactionId && v.linkedTransactionNumber && (
                              <button
                                type="button"
                                onClick={() => openTxById(v.linkedTransactionId!)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-200"
                                title="مشاهده سند دریافت/پرداخت"
                              >
                                <ArrowLeftRight className="w-3 h-3" />
                                <span>{v.linkedTransactionNumber}</span>
                              </button>
                            )}
                            {v.linkedCheckId && v.linkedCheckSerial && (
                              <button
                                type="button"
                                onClick={() => openCheckById(v.linkedCheckId!)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-200"
                                title="مشاهده چک مرتبط"
                              >
                                <FileCheck2 className="w-3 h-3" />
                                <span>چک {v.linkedCheckSerial}</span>
                              </button>
                            )}
                            {!v.linkedInvoiceNumber &&
                              !v.linkedTransactionNumber &&
                              !v.linkedCheckSerial && (
                                <span className="text-slate-400">
                                  {v.linkedStockMovementId ? 'کاردکس انبار' : '—'}
                                </span>
                              )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-700 max-w-xs truncate" title={v.description}>
                          {v.description}
                        </td>
                        <td className="py-3 px-3 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap text-xs">
                          {formatToman(v.totalDebit)}
                        </td>
                        <td className="py-3 px-3 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap text-xs">
                          {formatToman(v.totalCredit)}
                        </td>
                        <td
                          className={`py-3 px-3 text-xs font-semibold whitespace-nowrap ${
                            v.isBalanced ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {v.isBalanced ? 'تراز' : 'نامتراز'}
                        </td>
                        <td className="py-3 px-3 text-left whitespace-nowrap">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => setPreviewVoucher(v)}
                              className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                              title="مشاهده و چاپ سند"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {isAdmin && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(v)}
                                  className="p-1.5 text-slate-500 hover:text-sky-700 hover:bg-sky-50 rounded-md transition-colors"
                                  title="ویرایش سند و تغییر کدینگ"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!ensureAdmin()) return;
                                    duplicateJournalVoucher(v.id);
                                  }}
                                  className="p-1.5 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-md transition-colors"
                                  title="کپی سند"
                                >
                                  <Copy className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!ensureAdmin()) return;
                                    setHideTargetIds([v.id]);
                                    setHideReason('');
                                  }}
                                  className="p-1.5 text-slate-400 hover:text-amber-700 hover:bg-amber-50 rounded-md transition-colors"
                                  title="حذف موقت و مخفی‌سازی از گزارش‌ها"
                                >
                                  <EyeOff className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : (
          /* HIDDEN / SOFT-DELETED VOUCHERS TABLE */
          filteredHidden.length === 0 ? (
            <div className="py-16 px-6 text-center text-sm text-slate-500">
              <EyeOff className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              هیچ سند مخفی یا حذف‌شده موقتی وجود ندارد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead>
                  <tr className="bg-amber-50/60 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={allHiddenSelected}
                        onChange={toggleSelectAllHidden}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-600"
                        aria-label="انتخاب همه اسناد مخفی"
                      />
                    </th>
                    <th className="py-3 px-3 whitespace-nowrap">شماره سند</th>
                    <th className="py-3 px-3 whitespace-nowrap">تاریخ سند</th>
                    <th className="py-3 px-3 whitespace-nowrap">مبدأ</th>
                    <th className="py-3 px-3">شرح سند</th>
                    <th className="py-3 px-3">دلیل مخفی‌سازی</th>
                    <th className="py-3 px-3 whitespace-nowrap">زمان مخفی‌سازی</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">مبلغ سند</th>
                    <th className="py-3 px-3 text-left whitespace-nowrap">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredHidden.map((v) => {
                    const checked = validSelectedHiddenIds.includes(v.id);
                    return (
                      <tr
                        key={v.id}
                        className={`transition-colors ${
                          checked ? 'bg-amber-50/70' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-3 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectHidden(v.id)}
                            className="rounded border-slate-300 text-amber-600 focus:ring-amber-600"
                            aria-label={`انتخاب سند مخفی ${v.voucherNumber}`}
                          />
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-700 tabular-nums whitespace-nowrap">
                          {v.voucherNumber}
                        </td>
                        <td className="py-3 px-3 text-slate-600 tabular-nums whitespace-nowrap text-xs">
                          {formatJalaliDate(v.date)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold border ${SOURCE_BADGE_STYLES[v.source]}`}
                          >
                            {SOURCE_LABELS[v.source]}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-700 max-w-xs truncate">
                          {v.description}
                        </td>
                        <td className="py-3 px-3 text-xs text-amber-800 max-w-xs truncate">
                          {v.hiddenReason || 'مخفی‌شده توسط کاربر'}
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {v.hiddenAt ? formatJalaliDate(v.hiddenAt.slice(0, 10)) : '—'}
                        </td>
                        <td className="py-3 px-3 text-left font-semibold text-slate-700 tabular-nums whitespace-nowrap text-xs">
                          {formatToman(v.totalDebit)}
                        </td>
                        <td className="py-3 px-3 text-left whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setPreviewVoucher(v)}
                              className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md"
                              title="مشاهده جزئیات سند"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {isAdmin && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!ensureAdmin()) return;
                                    restoreJournalVouchers([v.id]);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md"
                                  title="فعال‌سازی مجدد و بازگشت به گزارش‌ها"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>فعال‌سازی</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!ensureAdmin()) return;
                                    setPermDeleteIds([v.id]);
                                  }}
                                  className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md"
                                  title="حذف کامل و دائم"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {/* Voucher Preview with Clickable Cross-Module Trace Links */}
      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
        onOpenInvoice={openInvoiceById}
        onOpenTransaction={openTxById}
        onOpenCheck={openCheckById}
        onEdit={
          isAdmin
            ? (v) => {
                setPreviewVoucher(null);
                handleOpenEdit(v);
              }
            : undefined
        }
      />

      {/* Trace Preview: Linked Invoice */}
      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />

      {/* Trace Preview: Linked Treasury Transaction */}
      <Modal
        open={Boolean(previewTx)}
        onClose={() => setPreviewTx(null)}
        title={previewTx ? `جزئیات سند خزانه ${previewTx.voucherNumber}` : ''}
        subtitle={previewTx?.type === 'receipt' ? 'دریافت وجه' : 'پرداخت وجه'}
        size="md"
      >
        {previewTx && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <div>
                <div className="text-slate-500">تاریخ</div>
                <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                  {formatJalaliDate(previewTx.date)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">مبلغ</div>
                <div
                  className={`font-extrabold mt-0.5 tabular-nums ${
                    previewTx.type === 'receipt' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {formatToman(previewTx.amount)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">طرف‌حساب</div>
                <div className="font-semibold text-slate-900 mt-0.5">{previewTx.contactName}</div>
              </div>
              <div>
                <div className="text-slate-500">روش / حساب</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {getPaymentMethodLabel(previewTx.method)}
                  {previewTx.financialAccountName ? ` — ${previewTx.financialAccountName}` : ''}
                </div>
              </div>
              {previewTx.referenceNumber && (
                <div>
                  <div className="text-slate-500">شماره پیگیری</div>
                  <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {toPersianDigits(previewTx.referenceNumber)}
                  </div>
                </div>
              )}
              {previewTx.linkedInvoiceNumber && (
                <div>
                  <div className="text-slate-500">فاکتور مرتبط</div>
                  <div className="font-bold text-teal-800 mt-0.5 tabular-nums">
                    {previewTx.linkedInvoiceNumber}
                  </div>
                </div>
              )}
            </div>
            <div className="p-3 rounded-lg border border-slate-200 text-slate-700">
              <strong className="text-slate-900">شرح: </strong>
              {previewTx.description}
            </div>
          </div>
        )}
      </Modal>

      {/* Trace Preview: Linked Check */}
      <Modal
        open={Boolean(previewCheck)}
        onClose={() => setPreviewCheck(null)}
        title={previewCheck ? `جزئیات چک شماره ${previewCheck.serialNumber}` : ''}
        subtitle={previewCheck?.type === 'received' ? 'چک دریافتی' : 'چک پرداختی'}
        size="md"
      >
        {previewCheck && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <div>
                <div className="text-slate-500">مبلغ چک</div>
                <div className="font-extrabold text-slate-900 mt-0.5 tabular-nums">
                  {formatToman(previewCheck.amount)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">سررسید</div>
                <div className="font-bold text-amber-800 mt-0.5 tabular-nums">
                  {formatJalaliDate(previewCheck.dueDate)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">بانک / شعبه</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {previewCheck.bankName}
                  {previewCheck.branchName ? ` — ${previewCheck.branchName}` : ''}
                </div>
              </div>
              <div>
                <div className="text-slate-500">طرف‌حساب</div>
                <div className="font-semibold text-slate-900 mt-0.5">{previewCheck.contactName}</div>
              </div>
              {previewCheck.sayadId && (
                <div className="col-span-2">
                  <div className="text-slate-500">شناسه صیادی</div>
                  <div className="font-bold text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                    {previewCheck.sayadId}
                  </div>
                </div>
              )}
            </div>
            {previewCheck.description && (
              <div className="p-3 rounded-lg border border-slate-200 text-slate-700">
                {previewCheck.description}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Create / Edit Voucher & Coding Modal */}
      <Modal
        open={editorOpen}
        onClose={() => {
          setEditorOpen(false);
          setEditingVoucher(null);
        }}
        title={
          editingVoucher
            ? `ویرایش ${editingVoucher.source === 'manual' ? 'سند دستی' : 'سند خودکار'} ${editingVoucher.voucherNumber}`
            : 'ثبت سند حسابداری دستی (دوطرفه)'
        }
        subtitle="برای ذخیره، جمع ستون بدهکار و بستانکار باید دقیقاً برابر و بزرگتر از صفر باشد."
        size="xl"
      >
        <form onSubmit={handleSubmitEditor} className="space-y-4">
          {editorError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {editorError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">تاریخ سند</label>
              <JalaliDatePicker value={editorDate} onChange={setEditorDate} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                طرف‌حساب (اختیاری)
              </label>
              <select
                value={editorContactId}
                onChange={(e) => setEditorContactId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">— بدون طرف‌حساب —</option>
                {state.contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">شرح کلی سند</label>
              <input
                type="text"
                value={editorDesc}
                onChange={(e) => setEditorDesc(e.target.value)}
                placeholder="مثلاً: ثبت هزینه اجاره / سند تعدیل"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2 px-2">حساب (از کدینگ)</th>
                  <th className="py-2 px-2">شرح سطر</th>
                  <th className="py-2 px-2 w-32">بدهکار (تومان)</th>
                  <th className="py-2 px-2 w-32">بستانکار (تومان)</th>
                  <th className="py-2 px-2 w-20 text-center">تراز / حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {editorLines.map((line) => {
                  const accountMissing =
                    line.accountCode && !selectableAccounts.some((a) => a.code === line.accountCode);
                  return (
                    <tr key={line.uid}>
                      <td className="py-2 px-2 min-w-[220px]">
                        <select
                          value={line.accountCode}
                          onChange={(e) => handleSelectAccountForLine(line.uid, e.target.value)}
                          className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded bg-white"
                        >
                          <option value="">انتخاب حساب...</option>
                          {accountMissing && (
                            <option value={line.accountCode}>
                              {line.accountCode} — {line.accountName} (فعلی)
                            </option>
                          )}
                          {selectableAccounts.map((a) => (
                            <option key={a.id} value={a.code}>
                              {a.code} — {a.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-2 min-w-[160px]">
                        <input
                          type="text"
                          value={line.description}
                          onChange={(e) =>
                            setEditorLines((prev) =>
                              prev.map((l) =>
                                l.uid === line.uid ? { ...l, description: e.target.value } : l
                              )
                            )
                          }
                          placeholder="شرح سطر..."
                          className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          value={line.debit}
                          onChange={(e) => {
                            const next = normalizeAmountInput(e.target.value);
                            setEditorLines((prev) =>
                              prev.map((l) =>
                                l.uid === line.uid ? { ...l, debit: next, credit: '' } : l
                              )
                            );
                          }}
                          placeholder="0"
                          className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded tabular-nums text-left"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          value={line.credit}
                          onChange={(e) => {
                            const next = normalizeAmountInput(e.target.value);
                            setEditorLines((prev) =>
                              prev.map((l) =>
                                l.uid === line.uid ? { ...l, credit: next, debit: '' } : l
                              )
                            );
                          }}
                          placeholder="0"
                          className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded tabular-nums text-left"
                        />
                      </td>
                      <td className="py-2 px-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleAutoBalanceLine(line.uid)}
                          className="px-1.5 py-1 text-[10px] font-semibold text-teal-700 hover:bg-teal-50 rounded"
                          title="تراز خودکار با اختلاف سند"
                        >
                          تراز
                        </button>
                        {editorLines.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditorLines((prev) => prev.filter((l) => l.uid !== line.uid))
                            }
                            className="p-1 text-slate-400 hover:text-red-600 rounded"
                            aria-label="حذف سطر"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() =>
                setEditorLines((prev) => [
                  ...prev,
                  {
                    uid: `ml-${Date.now()}`,
                    accountCode: '',
                    accountName: '',
                    description: '',
                    debit: '',
                    credit: '',
                  },
                ])
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>افزودن سطر</span>
            </button>

            <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
              <span>
                بدهکار: <strong>{formatToman(editorTotals.debit)}</strong>
              </span>
              <span>
                بستانکار: <strong>{formatToman(editorTotals.credit)}</strong>
              </span>
              <span
                className={`font-bold ${
                  editorTotals.balanced ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {editorTotals.balanced
                  ? '✓ سند تراز است'
                  : `اختلاف: ${formatToman(Math.abs(editorTotals.diff))}`}
              </span>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                setEditorOpen(false);
                setEditingVoucher(null);
              }}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={!editorTotals.balanced}
              className="px-5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-lg"
            >
              {editingVoucher ? 'ذخیره تغییرات و کدینگ' : 'ثبت نهایی سند دستی'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Bulk Account Coding Transfer Modal */}
      <Modal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        title="انتقال گروهی بین کدینگ حساب‌ها"
        subtitle="تمام سطرهای ثبت‌شده در کد حساب مبدأ به حساب مقصد منتقل می‌شوند."
        size="lg"
      >
        <form onSubmit={handleSubmitTransfer} className="space-y-4 text-xs">
          {transferError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-medium">
              {transferError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">کد حساب مبدأ</label>
              <select
                value={transferFromCode}
                onChange={(e) => setTransferFromCode(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">انتخاب حساب مبدأ...</option>
                {usedAccounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} — {a.name} ({toPersianDigits(a.count)} سطر)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">کد حساب مقصد</label>
              <select
                value={transferToCode}
                onChange={(e) => setTransferToCode(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">انتخاب حساب مقصد...</option>
                {selectableAccounts.map((a) => (
                  <option key={a.id} value={a.code}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">از تاریخ (اختیاری)</label>
              <JalaliDatePicker value={transferDateFrom} onChange={setTransferDateFrom} allowClear />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">تا تاریخ (اختیاری)</label>
              <JalaliDatePicker value={transferDateTo} onChange={setTransferDateTo} allowClear align="left" />
            </div>
          </div>

          {validSelectedActiveIds.length > 0 && (
            <label className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={transferOnlySelected}
                onChange={(e) => setTransferOnlySelected(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
              />
              <span>
                فقط روی <strong>{toPersianDigits(validSelectedActiveIds.length)} سند انتخاب‌شده</strong> اعمال شود
              </span>
            </label>
          )}

          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
            <div>
              <div className="text-slate-500">اسناد تحت تأثیر</div>
              <div className="font-bold text-slate-900 mt-0.5 text-sm">
                {toPersianDigits(transferPreview.vouchers)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">تعداد سطرها</div>
              <div className="font-bold text-slate-900 mt-0.5 text-sm">
                {toPersianDigits(transferPreview.lines)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">جمع بدهکار انتقالی</div>
              <div className="font-bold text-teal-800 mt-0.5">{formatToman(transferPreview.debit)}</div>
            </div>
            <div>
              <div className="text-slate-500">جمع بستانکار انتقالی</div>
              <div className="font-bold text-slate-900 mt-0.5">{formatToman(transferPreview.credit)}</div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setTransferOpen(false)}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={!transferFromCode || !transferToCode || transferPreview.lines === 0}
              className="px-5 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-lg"
            >
              اجرای انتقال کدینگ
            </button>
          </div>
        </form>
      </Modal>

      {/* Merge Vouchers Modal */}
      <Modal
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title={`ادغام ${toPersianDigits(validSelectedActiveIds.length)} سند انتخاب‌شده`}
        subtitle="تمام سطرهای اسناد انتخابی در یک سند تراز واحد ترکیب می‌شوند."
        size="lg"
      >
        <form onSubmit={handleSubmitMerge} className="space-y-4 text-xs">
          {mergeError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-medium">
              {mergeError}
            </div>
          )}

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="font-semibold text-slate-700">اسناد انتخابی برای ادغام:</div>
            <div className="flex flex-wrap gap-1.5 tabular-nums">
              {mergeSelectedVouchers.map((v) => (
                <span
                  key={v.id}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-800 font-semibold"
                >
                  {v.voucherNumber} ({formatToman(v.totalDebit)})
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">تاریخ سند ادغامی</label>
              <JalaliDatePicker value={mergeDate} onChange={setMergeDate} />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">شرح سند ادغامی</label>
              <input
                type="text"
                value={mergeDesc}
                onChange={(e) => setMergeDesc(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={mergeConsolidate}
              onChange={(e) => setMergeConsolidate(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
            />
            <span>تجمیع سطرهای هم‌کد (جمع زدن بدهکار و بستانکار حساب‌های مشابه)</span>
          </label>

          <div className="space-y-2">
            <div className="font-semibold text-slate-700">وضعیت اسناد اصلی پس از ادغام:</div>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
              <input
                type="radio"
                name="mergeOriginalAction"
                checked={mergeOriginalAction === 'hide'}
                onChange={() => setMergeOriginalAction('hide')}
                className="text-teal-700"
              />
              <span>مخفی‌سازی اسناد اصلی (پیشنهادی — قابل مشاهده و بازیابی در تب «اسناد حذف‌شده و مخفی»)</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
              <input
                type="radio"
                name="mergeOriginalAction"
                checked={mergeOriginalAction === 'delete'}
                onChange={() => setMergeOriginalAction('delete')}
                className="text-red-600"
              />
              <span>حذف کامل اسناد اصلی و انتقال مراجع فاکتور/خزانه به سند ادغامی جدید</span>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setMergeOpen(false)}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 font-bold text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
            >
              ایجاد سند ادغامی
            </button>
          </div>
        </form>
      </Modal>

      {/* Sort & Renumber Modal */}
      <Modal
        open={renumberOpen}
        onClose={() => setRenumberOpen(false)}
        title="مرتب‌سازی و شماره‌گذاری مجدد اسناد"
        subtitle="تمام اسناد فعال بر اساس ترتیب انتخابی مجدداً شماره‌گذاری می‌شوند و مراجع فاکتورها، خزانه و چک‌ها به‌روزرسانی خواهد شد."
        size="md"
      >
        <form onSubmit={handleSubmitRenumber} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">معیار مرتب‌سازی</label>
            <select
              value={renumberSortBy}
              onChange={(e) => setRenumberSortBy(e.target.value as SortField)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="date">تاریخ سند (کرونولوژیک)</option>
              <option value="voucherNumber">شماره فعلی سند</option>
              <option value="totalDebit">مبلغ سند</option>
              <option value="source">نوع / مبدأ سند</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">جهت مرتب‌سازی</label>
              <select
                value={renumberDir}
                onChange={(e) => setRenumberDir(e.target.value as 'asc' | 'desc')}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="asc">صعودی (قدیمی به جدید)</option>
                <option value="desc">نزولی (جدید به قدیمی)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">شماره شروع</label>
              <input
                type="number"
                min={1}
                value={renumberStart}
                onChange={(e) => setRenumberStart(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 tabular-nums">
            پیش‌نمایش شماره‌گذاری برای <strong>{toPersianDigits(activeVouchers.length)} سند فعال</strong>:
            <div className="mt-1 font-bold">
              س-{toPersianDigits(Number(renumberStart) || 1001)} تا س-
              {toPersianDigits((Number(renumberStart) || 1001) + Math.max(0, activeVouchers.length - 1))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setRenumberOpen(false)}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={activeVouchers.length === 0}
              className="px-5 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-lg"
            >
              اجرای مرتب‌سازی و شماره‌گذاری
            </button>
          </div>
        </form>
      </Modal>

      {/* Soft-Delete / Hide Confirmation Modal */}
      <Modal
        open={hideTargetIds.length > 0}
        onClose={() => {
          setHideTargetIds([]);
          setHideReason('');
        }}
        title={`حذف موقت و مخفی‌سازی ${toPersianDigits(hideTargetIds.length)} سند`}
        subtitle="این اسناد از لیست اصلی، تمامی گزارش‌ها، تراز آزمایشی و دفاتر الکترونیک مالیاتی کاملاً مخفی می‌شوند."
        size="md"
      >
        <div className="space-y-4 text-xs">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
            اطلاعات سند پاک نمی‌شود؛ هر زمان از تب <strong>«اسناد حذف‌شده و مخفی»</strong> می‌توانید آن را مجدداً فعال کنید تا در گزارش‌ها نمایش داده شود.
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">دلیل مخفی‌سازی (اختیاری)</label>
            <input
              type="text"
              value={hideReason}
              onChange={(e) => setHideReason(e.target.value)}
              placeholder="مثلاً: ثبت تکراری / نیازمند بررسی مدیر مالی"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                setHideTargetIds([]);
                setHideReason('');
              }}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleConfirmHide}
              className="px-5 py-2 font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
            >
              تایید و مخفی‌سازی
            </button>
          </div>
        </div>
      </Modal>

      {/* Permanent Delete Confirmation Modal */}
      <Modal
        open={permDeleteIds.length > 0}
        onClose={() => setPermDeleteIds([])}
        title={`حذف کامل و دائم ${toPersianDigits(permDeleteIds.length)} سند`}
        subtitle="این عملیات غیرقابل بازگشت است."
        size="md"
      >
        <div className="space-y-4 text-xs">
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800">
            با تایید این عملیات، اسناد انتخاب‌شده برای همیشه از سیستم حذف می‌شوند و امکان بازیابی آن‌ها وجود نخواهد داشت.
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setPermDeleteIds([])}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleConfirmPermDelete}
              className="px-5 py-2 font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg"
            >
              حذف دائم
            </button>
          </div>
        </div>
      </Modal>

      <DocumentCommitModal
        open={commitModalOpen}
        title="ثبت سند حسابداری دستی"
        payload={commitPayload}
        transport={commitTransport}
        onCommitted={() => {
          const pv = pendingVoucherRef.current;
          pendingVoucherRef.current = null;
          if (pv) {
            addManualJournalVoucher(pv);
            clearVoucherSavedDraft();
            setEditorOpen(false);
            setEditingVoucher(null);
          }
        }}
        onQueuedOffline={() => {
          pendingVoucherRef.current = null;
          clearVoucherSavedDraft();
          setEditorOpen(false);
          setEditingVoucher(null);
        }}
        onClose={() => {
          setCommitModalOpen(false);
          setCommitPayload(null);
        }}
      />
    </div>
  );
};
