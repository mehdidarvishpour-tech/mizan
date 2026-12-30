import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
  ArrowDownLeft,
  ArrowUpRight,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type { Contact, ContactRole, Invoice, JournalVoucher, TransactionType } from '../types/store';
import {
  computeContactBalance,
  computeContactLedger,
  formatJalaliDate,
  formatNumber,
  formatToman,
  getRoleLabel,
  toPersianDigits,
} from '../utils/format';
import { getPendingDeleteIdSet } from '../utils/pendingDeletions';
import { Modal } from './Modal';
import { ExcelImportModal } from './ExcelImportModal';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { InvoicePreviewModal } from './InvoicePreviewModal';

type ContactFilter = 'all' | 'buyer' | 'seller' | 'debtors' | 'creditors';

interface ContactsViewProps {
  onQuickTransaction: (contactId: string, type: TransactionType, suggestedAmount?: number) => void;
  externalOpenCreate?: boolean;
  onExternalCreateHandled?: () => void;
}

interface ContactFormState {
  name: string;
  role: ContactRole;
  phone: string;
  nationalId: string;
  address: string;
  openingType: 'none' | 'debtor' | 'creditor';
  openingAmount: string;
  notes: string;
}

const EMPTY_FORM: ContactFormState = {
  name: '',
  role: 'buyer',
  phone: '',
  nationalId: '',
  address: '',
  openingType: 'none',
  openingAmount: '',
  notes: '',
};

export const ContactsView: React.FC<ContactsViewProps> = ({
  onQuickTransaction,
  externalOpenCreate,
  onExternalCreateHandled,
}) => {
  const { state, addContact, updateContact, deleteContact, pendingDeletions } = useStore();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ContactFilter>('all');

  const [formModalOpen, setFormModalOpen] = useState(false);
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ContactFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');

  const [ledgerContactId, setLedgerContactId] = useState<string | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);

  React.useEffect(() => {
    if (externalOpenCreate) {
      setEditingId(null);
      setForm(EMPTY_FORM);
      setFormError('');
      setFormModalOpen(true);
      onExternalCreateHandled?.();
    }
  }, [externalOpenCreate, onExternalCreateHandled]);

  const pendingDeleteContactIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'contact'),
    [pendingDeletions]
  );

  const enrichedContacts = useMemo(() => {
    return state.contacts
      .filter((contact) => !pendingDeleteContactIds.has(contact.id))
      .map((contact) => {
        const balance = computeContactBalance(contact, state.invoices, state.transactions);
        const salesCount = state.invoices.filter(
          (i) => i.contactId === contact.id && i.type === 'sale'
        ).length;
        const purchaseCount = state.invoices.filter(
          (i) => i.contactId === contact.id && i.type === 'purchase'
        ).length;
        return { contact, balance, salesCount, purchaseCount };
      });
  }, [state.contacts, state.invoices, state.transactions, pendingDeleteContactIds]);

  const summary = useMemo(() => {
    let buyers = 0;
    let sellers = 0;
    let totalReceivable = 0;
    let totalPayable = 0;

    for (const item of enrichedContacts) {
      if (item.contact.role === 'buyer' || item.contact.role === 'both') buyers++;
      if (item.contact.role === 'seller' || item.contact.role === 'both') sellers++;
      if (item.balance > 0) totalReceivable += item.balance;
      if (item.balance < 0) totalPayable += Math.abs(item.balance);
    }

    return { buyers, sellers, totalReceivable, totalPayable };
  }, [enrichedContacts]);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedContacts.filter(({ contact, balance }) => {
      if (filter === 'buyer' && contact.role !== 'buyer' && contact.role !== 'both') return false;
      if (filter === 'seller' && contact.role !== 'seller' && contact.role !== 'both') return false;
      if (filter === 'debtors' && balance <= 0) return false;
      if (filter === 'creditors' && balance >= 0) return false;

      if (!q) return true;
      return (
        contact.name.toLowerCase().includes(q) ||
        contact.phone.toLowerCase().includes(q) ||
        contact.code.includes(q) ||
        (contact.nationalId ?? '').includes(q)
      );
    });
  }, [enrichedContacts, filter, search]);

  const openCreateModal = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setFormModalOpen(true);
  };

  const openEditModal = (contact: Contact) => {
    setEditingId(contact.id);
    setForm({
      name: contact.name,
      role: contact.role,
      phone: contact.phone,
      nationalId: contact.nationalId ?? '',
      address: contact.address ?? '',
      openingType:
        contact.openingBalance > 0
          ? 'debtor'
          : contact.openingBalance < 0
            ? 'creditor'
            : 'none',
      openingAmount: contact.openingBalance !== 0 ? String(Math.abs(contact.openingBalance)) : '',
      notes: contact.notes ?? '',
    });
    setFormError('');
    setFormModalOpen(true);
  };

  const isContactDraftDirty =
    formModalOpen &&
    (form.name.trim().length > 0 ||
      form.phone.trim().length > 0 ||
      form.nationalId.trim().length > 0 ||
      form.address.trim().length > 0 ||
      form.openingAmount.trim().length > 0 ||
      form.notes.trim().length > 0 ||
      Boolean(editingId));

  const contactDraftPayload = useMemo(
    () => ({ editingId, form }),
    [editingId, form]
  );

  const { clearSavedDraft: clearContactSavedDraft } = useFormCrashDraft<typeof contactDraftPayload>({
    formId: 'contact_form',
    view: 'contacts',
    label: 'فرم طرف‌حساب',
    summary: form.name.trim() || form.phone.trim() || undefined,
    isDirty: isContactDraftDirty,
    data: contactDraftPayload,
    onRestore: (d) => {
      if (!d || !d.form) return;
      setEditingId(d.editingId ?? null);
      setForm(d.form);
      setFormError('');
      setFormModalOpen(true);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setFormError('لطفاً نام و نام خانوادگی یا عنوان فروشگاه را وارد کنید.');
      return;
    }
    if (!form.phone.trim()) {
      setFormError('وارد کردن شماره تماس الزامی است.');
      return;
    }

    const rawAmount = Number(form.openingAmount.replace(/,/g, '')) || 0;
    const openingBalance =
      form.openingType === 'debtor'
        ? rawAmount
        : form.openingType === 'creditor'
          ? -rawAmount
          : 0;

    const payload = {
      name: form.name.trim(),
      role: form.role,
      phone: form.phone.trim(),
      nationalId: form.nationalId.trim() || undefined,
      address: form.address.trim() || undefined,
      openingBalance,
      notes: form.notes.trim() || undefined,
    };

    if (editingId) {
      updateContact(editingId, payload);
    } else {
      addContact(payload);
    }

    clearContactSavedDraft();
    setFormModalOpen(false);
  };

  const ledgerContact = useMemo(
    () => state.contacts.find((c) => c.id === ledgerContactId) ?? null,
    [state.contacts, ledgerContactId]
  );

  const ledgerRows = useMemo(() => {
    if (!ledgerContact) return [];
    return computeContactLedger(ledgerContact, state.invoices, state.transactions);
  }, [ledgerContact, state.invoices, state.transactions]);

  const ledgerCurrentBalance = ledgerRows.length
    ? ledgerRows[ledgerRows.length - 1].runningBalance
    : ledgerContact?.openingBalance ?? 0;

  return (
    <div className="space-y-6">
      {/* Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">تعداد خریداران</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatNumber(summary.buyers)} <span className="text-xs font-normal text-slate-500">شخص / فروشگاه</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">تعداد فروشندگان (تأمین‌کنندگان)</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatNumber(summary.sellers)} <span className="text-xs font-normal text-slate-500">تأمین‌کننده</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">جمع مطالبات از مشتریان (بدهکاران)</div>
          <div className="mt-2 text-xl font-bold text-emerald-700 tabular-nums">
            {formatToman(summary.totalReceivable)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">جمع بدهی به فروشندگان (بستانکاران)</div>
          <div className="mt-2 text-xl font-bold text-red-700 tabular-nums">
            {formatToman(summary.totalPayable)}
          </div>
        </div>
      </div>

      {/* Main Table Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  ['all', 'همه'],
                  ['buyer', 'خریداران'],
                  ['seller', 'فروشندگان'],
                  ['debtors', 'بدهکاران به ما'],
                  ['creditors', 'طلبکار از ما'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    filter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 lg:w-60">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجوی نام، تلفن یا کد..."
                className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>
            <button
              type="button"
              onClick={() => setExcelModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-teal-800 bg-white border border-teal-200 hover:bg-teal-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>ایمپورت اکسل</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>تعریف طرف‌حساب</span>
            </button>
          </div>
        </div>

        {filteredContacts.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-sm font-medium text-slate-700">هیچ طرف‌حسابی با این شرایط یافت نشد.</p>
            <p className="text-xs text-slate-500 mt-1">
              می‌توانید فیلتر جستجو را تغییر دهید یا مشتری/فروشنده جدیدی تعریف کنید.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>افزودن اولین طرف‌حساب</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">کد</th>
                  <th className="py-3 px-4 whitespace-nowrap">نام طرف‌حساب</th>
                  <th className="py-3 px-4 whitespace-nowrap">نقش</th>
                  <th className="py-3 px-4 whitespace-nowrap">شماره تماس</th>
                  <th className="py-3 px-4 whitespace-nowrap">تعداد فاکتور</th>
                  <th className="py-3 px-4 whitespace-nowrap text-left">مانده حساب</th>
                  <th className="py-3 px-4 whitespace-nowrap">وضعیت حساب</th>
                  <th className="py-3 px-4 whitespace-nowrap text-left">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredContacts.map(({ contact, balance, salesCount, purchaseCount }) => {
                  const statusText =
                    balance > 0
                      ? 'بدهکار به فروشگاه'
                      : balance < 0
                        ? 'بستانکار (طلبکار از ما)'
                        : 'تسویه شده';
                  const statusClass =
                    balance > 0
                      ? 'text-emerald-700'
                      : balance < 0
                        ? 'text-red-700'
                        : 'text-slate-500';

                  return (
                    <tr
                      key={contact.id}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="py-3 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                        {contact.code}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => setLedgerContactId(contact.id)}
                          className="font-semibold text-slate-900 hover:text-teal-700 transition-colors text-right"
                        >
                          {contact.name}
                        </button>
                        {contact.address && (
                          <div className="text-xs text-slate-500 truncate max-w-xs mt-0.5">
                            {contact.address}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {getRoleLabel(contact.role)}
                      </td>
                      <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap" dir="ltr">
                        <span className="inline-block text-right">{toPersianDigits(contact.phone)}</span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatNumber(salesCount)} فروش · {formatNumber(purchaseCount)} خرید
                      </td>
                      <td className="py-3 px-4 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatToman(Math.abs(balance))}
                      </td>
                      <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${statusClass}`}>
                        {statusText}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setLedgerContactId(contact.id)}
                            className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                            title="مشاهده کارت حساب و گردش"
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onQuickTransaction(
                                contact.id,
                                balance < 0 ? 'payment' : 'receipt',
                                balance !== 0 ? Math.abs(balance) : undefined
                              )
                            }
                            className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md transition-colors"
                            title={balance < 0 ? 'ثبت پرداخت به این شخص' : 'ثبت دریافت از این شخص'}
                          >
                            {balance < 0 ? (
                              <ArrowUpRight className="w-4 h-4" />
                            ) : (
                              <ArrowDownLeft className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(contact)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                            title="ویرایش مشخصات"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteContact(contact.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                            title="حذف طرف‌حساب"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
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

      {/* Create / Edit Contact Modal */}
      <Modal
        open={formModalOpen}
        onClose={() => setFormModalOpen(false)}
        title={editingId ? 'ویرایش اطلاعات طرف‌حساب' : 'تعریف مشتری / فروشنده جدید'}
        subtitle="نقش طرف‌حساب (خریدار، فروشنده یا هر دو) و مانده اول دوره را مشخص کنید."
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نام و نام خانوادگی / نام فروشگاه *
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="مثلاً: بازرگانی نوین یا علی رضایی"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نوع طرف‌حساب *
              </label>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    ['buyer', 'خریدار'],
                    ['seller', 'فروشنده'],
                    ['both', 'هر دو'],
                  ] as const
                ).map(([roleKey, roleTitle]) => (
                  <button
                    key={roleKey}
                    type="button"
                    onClick={() => setForm({ ...form, role: roleKey })}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      form.role === roleKey
                        ? 'bg-white text-teal-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {roleTitle}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                شماره تماس *
              </label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="۰۹۱۲-۳۴۵۶۷۸۹"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                کد ملی / شناسه اقتصادی
              </label>
              <input
                type="text"
                value={form.nationalId}
                onChange={(e) => setForm({ ...form, nationalId: e.target.value })}
                placeholder="اختیاری"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                وضعیت مانده اول دوره
              </label>
              <select
                value={form.openingType}
                onChange={(e) =>
                  setForm({
                    ...form,
                    openingType: e.target.value as ContactFormState['openingType'],
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                <option value="none">بی‌حساب (صفر)</option>
                <option value="debtor">بدهکار به فروشگاه (طلب ما)</option>
                <option value="creditor">بستانکار از فروشگاه (بدهی ما)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                مبلغ مانده اول دوره (تومان)
              </label>
              <input
                type="number"
                min={0}
                disabled={form.openingType === 'none'}
                value={form.openingAmount}
                onChange={(e) => setForm({ ...form, openingAmount: e.target.value })}
                placeholder="۰"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">نشانی</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="شهر، خیابان، پلاک..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">توضیحات</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="شرایط تسویه، شماره کارت یا یادداشت داخلی..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setFormModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              {editingId ? 'ذخیره تغییرات' : 'ثبت طرف‌حساب'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Contact Account Statement / Ledger Modal */}
      <Modal
        open={Boolean(ledgerContact)}
        onClose={() => setLedgerContactId(null)}
        title={ledgerContact ? `کارت حساب و ریز گردش — ${ledgerContact.name}` : ''}
        subtitle={
          ledgerContact
            ? `${getRoleLabel(ledgerContact.role)} · کد ${ledgerContact.code} · تلفن ${toPersianDigits(ledgerContact.phone)}`
            : undefined
        }
        size="xl"
      >
        {ledgerContact && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <div className="text-xs text-slate-500">مانده نهایی حساب</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-xl font-bold text-slate-900 tabular-nums">
                    {formatToman(Math.abs(ledgerCurrentBalance))}
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      ledgerCurrentBalance > 0
                        ? 'text-emerald-700'
                        : ledgerCurrentBalance < 0
                          ? 'text-red-700'
                          : 'text-slate-500'
                    }`}
                  >
                    {ledgerCurrentBalance > 0
                      ? '(بدهکار به فروشگاه)'
                      : ledgerCurrentBalance < 0
                        ? '(بستانکار از فروشگاه)'
                        : '(تسویه کامل)'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLedgerContactId(null);
                    onQuickTransaction(
                      ledgerContact.id,
                      'receipt',
                      ledgerCurrentBalance > 0 ? ledgerCurrentBalance : undefined
                    );
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  ثبت دریافت از این شخص
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLedgerContactId(null);
                    onQuickTransaction(
                      ledgerContact.id,
                      'payment',
                      ledgerCurrentBalance < 0 ? Math.abs(ledgerCurrentBalance) : undefined
                    );
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  ثبت پرداخت به این شخص
                </button>
              </div>
            </div>

            {ledgerRows.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                تاکنون هیچ فاکتور یا سند مالی برای این طرف‌حساب ثبت نشده است.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3 whitespace-nowrap">تاریخ</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">شماره سند</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">سند حسابداری</th>
                      <th className="py-2.5 px-3">شرح عملیات</th>
                      <th className="py-2.5 px-3 text-left whitespace-nowrap">بدهکار (تومان)</th>
                      <th className="py-2.5 px-3 text-left whitespace-nowrap">بستانکار (تومان)</th>
                      <th className="py-2.5 px-3 text-left whitespace-nowrap">مانده لحظه‌ای</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {ledgerRows.map((row) => {
                      const invMatch = row.id.startsWith('inv-')
                        ? state.invoices.find((i) => i.id === row.id.slice(4))
                        : undefined;
                      const txMatch = row.id.startsWith('tx-')
                        ? state.transactions.find((t) => t.id === row.id.slice(3))
                        : undefined;
                      const jvMatch = invMatch
                        ? state.journalVouchers.find(
                            (v) => v.id === invMatch.journalVoucherId || v.linkedInvoiceId === invMatch.id
                          )
                        : txMatch
                          ? state.journalVouchers.find(
                              (v) => v.id === txMatch.journalVoucherId || v.linkedTransactionId === txMatch.id
                            )
                          : undefined;

                      return (
                        <tr key={row.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                            {formatJalaliDate(row.date)}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-800 tabular-nums whitespace-nowrap">
                            {invMatch ? (
                              <button
                                type="button"
                                onClick={() => setPreviewInvoice(invMatch)}
                                className="text-teal-800 font-semibold hover:underline"
                              >
                                {row.reference}
                              </button>
                            ) : (
                              row.reference
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                            {jvMatch ? (
                              <button
                                type="button"
                                onClick={() => setPreviewVoucher(jvMatch)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 hover:bg-indigo-100 border border-indigo-200 text-[10px] font-semibold"
                              >
                                <BookOpen className="w-2.5 h-2.5" />
                                <span>{jvMatch.voucherNumber}</span>
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">{row.description}</td>
                          <td className="py-2.5 px-3 text-left text-slate-900 tabular-nums whitespace-nowrap">
                            {row.debit > 0 ? formatToman(row.debit) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-left text-slate-900 tabular-nums whitespace-nowrap">
                            {row.credit > 0 ? formatToman(row.credit) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-left font-semibold tabular-nums whitespace-nowrap">
                            <span
                              className={
                                row.runningBalance > 0
                                  ? 'text-emerald-700'
                                  : row.runningBalance < 0
                                    ? 'text-red-700'
                                    : 'text-slate-600'
                              }
                            >
                              {formatToman(Math.abs(row.runningBalance))}{' '}
                              {row.runningBalance > 0 ? 'بد' : row.runningBalance < 0 ? 'بس' : ''}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ExcelImportModal
        open={excelModalOpen}
        onClose={() => setExcelModalOpen(false)}
        entityType="contacts"
      />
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
    </div>
  );
};
