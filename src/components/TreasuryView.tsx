import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { PaymentMethod, TransactionType } from '../types/store';
import {
  computeContactBalance,
  computeTreasurySummary,
  formatJalaliDate,
  formatToman,
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { Modal } from './Modal';
import { JalaliDatePicker } from './JalaliDatePicker';

type TxFilter = 'all' | 'receipt' | 'payment';

export interface PrefillTransactionRequest {
  contactId?: string;
  type: TransactionType;
  amount?: number;
}

interface TreasuryViewProps {
  prefillRequest: PrefillTransactionRequest | null;
  onPrefillHandled: () => void;
}

export const TreasuryView: React.FC<TreasuryViewProps> = ({
  prefillRequest,
  onPrefillHandled,
}) => {
  const { state, addTransaction, deleteTransaction } = useStore();

  const [filter, setFilter] = useState<TxFilter>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | PaymentMethod>('all');
  const [search, setSearch] = useState('');

  // New voucher modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [txType, setTxType] = useState<TransactionType>('receipt');
  const [date, setDate] = useState(todayISODate());
  const [contactId, setContactId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('pos');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (prefillRequest) {
      setTxType(prefillRequest.type);
      setDate(todayISODate());
      setContactId(prefillRequest.contactId ?? state.contacts[0]?.id ?? '');
      setAmount(prefillRequest.amount ? String(prefillRequest.amount) : '');
      setMethod(prefillRequest.type === 'receipt' ? 'pos' : 'bank_transfer');
      setReferenceNumber('');
      setDueDate('');
      setDescription('');
      setFormError('');
      setModalOpen(true);
      onPrefillHandled();
    }
  }, [prefillRequest, onPrefillHandled, state.contacts]);

  const treasury = useMemo(() => computeTreasurySummary(state), [state]);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.transactions.filter((tx) => {
      if (filter !== 'all' && tx.type !== filter) return false;
      if (methodFilter !== 'all' && tx.method !== methodFilter) return false;
      if (!q) return true;
      return (
        tx.voucherNumber.toLowerCase().includes(q) ||
        tx.contactName.toLowerCase().includes(q) ||
        tx.description.toLowerCase().includes(q) ||
        (tx.referenceNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [state.transactions, filter, methodFilter, search]);

  const selectedContactBalance = useMemo(() => {
    const c = state.contacts.find((item) => item.id === contactId);
    if (!c) return null;
    return computeContactBalance(c, state.invoices, state.transactions);
  }, [contactId, state.contacts, state.invoices, state.transactions]);

  const openVoucherModal = (initialType: TransactionType) => {
    setTxType(initialType);
    setDate(todayISODate());
    setContactId(state.contacts[0]?.id ?? '');
    setAmount('');
    setMethod(initialType === 'receipt' ? 'pos' : 'bank_transfer');
    setReferenceNumber('');
    setDueDate('');
    setDescription('');
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const numAmount = Math.floor(Number(amount) || 0);
    if (!contactId) {
      setFormError('طرف‌حساب را انتخاب کنید.');
      return;
    }
    if (numAmount <= 0) {
      setFormError('مبلغ باید بزرگتر از صفر باشد.');
      return;
    }

    addTransaction({
      type: txType,
      date,
      contactId,
      amount: numAmount,
      method,
      referenceNumber,
      dueDate: method === 'check' ? dueDate : undefined,
      description,
    });
    setModalOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Treasury Balance Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">موجودی صندوق فروشگاه (نقدی)</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(treasury.cashBalance)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">موجودی حساب بانکی</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(treasury.bankBalance)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">جمع کل دریافتی‌ها</div>
          <div className="mt-2 text-xl font-bold text-emerald-700 tabular-nums">
            {formatToman(treasury.totalReceipts)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">جمع کل پرداختی‌ها</div>
          <div className="mt-2 text-xl font-bold text-red-700 tabular-nums">
            {formatToman(treasury.totalPayments)}
          </div>
        </div>
      </div>

      {/* Transactions List Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', 'همه تراکنش‌ها'],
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
                      ? 'bg-white text-slate-900 shadow-xs'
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
              <option value="all">همه روش‌های پرداخت</option>
              <option value="cash">نقدی (صندوق)</option>
              <option value="pos">کارتی (پوز)</option>
              <option value="card_to_card">کارت به کارت</option>
              <option value="bank_transfer">واریز بانکی / شبا</option>
              <option value="barter">تهاتر</option>
              <option value="check">چک</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 lg:w-56">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجوی طرف‌حساب، سند یا شرح..."
                className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>
            <button
              type="button"
              onClick={() => openVoucherModal('receipt')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowDownLeft className="w-4 h-4" />
              <span>ثبت دریافت</span>
            </button>
            <button
              type="button"
              onClick={() => openVoucherModal('payment')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>ثبت پرداخت</span>
            </button>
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
                  <th className="py-3 px-4 whitespace-nowrap">روش / محل</th>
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
                      <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {tx.voucherNumber}
                      </td>
                      <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                        {formatJalaliDate(tx.date)}
                      </td>
                      <td
                        className={`py-3 px-4 text-xs font-semibold whitespace-nowrap ${
                          isReceipt ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {isReceipt ? 'دریافت وجه' : 'پرداخت وجه'}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                        {tx.contactName}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {getPaymentMethodLabel(tx.method)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        <div>{tx.description}</div>
                        {(tx.referenceNumber || tx.linkedInvoiceNumber || tx.dueDate) && (
                          <div className="text-slate-400 mt-0.5 tabular-nums">
                            {[
                              tx.linkedInvoiceNumber ? `فاکتور ${tx.linkedInvoiceNumber}` : null,
                              tx.referenceNumber ? `پیگیری: ${toPersianDigits(tx.referenceNumber)}` : null,
                              tx.dueDate ? `سررسید چک: ${formatJalaliDate(tx.dueDate)}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </td>
                      <td
                        className={`py-3 px-4 text-left font-bold tabular-nums whitespace-nowrap ${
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
                          title="حذف سند مالی"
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

      {/* Create Receipt / Payment Voucher Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={txType === 'receipt' ? 'ثبت سند دریافت وجه از طرف‌حساب' : 'ثبت سند پرداخت وجه به طرف‌حساب'}
        subtitle="مبلغ ثبت‌شده بلافاصله در موجودی صندوق/بانک و مانده حساب طرف‌حساب اعمال می‌شود."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTxType('receipt')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                txType === 'receipt'
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              دریافت وجه (ورود به خزانه)
            </button>
            <button
              type="button"
              onClick={() => setTxType('payment')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                txType === 'payment'
                  ? 'bg-white text-red-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              پرداخت وجه (خروج از خزانه)
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">طرف‌حساب *</label>
              <select
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                <option value="">— انتخاب کنید —</option>
                {state.contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {selectedContactBalance !== null && (
                <div className="mt-1.5 text-xs text-slate-500 tabular-nums flex items-center justify-between">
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
                        ? '(بدهکار به ما)'
                        : selectedContactBalance < 0
                          ? '(بستانکار از ما)'
                          : '(تسویه)'}
                    </strong>
                  </span>
                  {selectedContactBalance !== 0 && (
                    <button
                      type="button"
                      onClick={() => setAmount(String(Math.abs(selectedContactBalance)))}
                      className="text-teal-700 hover:underline font-medium"
                    >
                      درج کل مانده
                    </button>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تاریخ سند (شمسی)
              </label>
              <JalaliDatePicker value={date} onChange={setDate} align="left" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                مبلغ (تومان) *
              </label>
              <input
                type="number"
                min={1}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="مثلاً: ۵۰۰۰۰۰۰"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                روش و حساب خزانه
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                <option value="cash">نقدی — صندوق فروشگاه</option>
                <option value="pos">کارتی (پوز) — بانک</option>
                <option value="card_to_card">کارت به کارت — بانک</option>
                <option value="bank_transfer">واریز بانکی / شبا — بانک</option>
                <option value="barter">تهاتر (غیرنقدی)</option>
                <option value="check">چک — بانک</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {method === 'check' ? 'شماره صیادی / شماره چک' : 'شماره پیگیری / فیش'}
              </label>
              <input
                type="text"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder="اختیاری"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>

            {method === 'check' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  تاریخ سررسید چک (شمسی)
                </label>
                <JalaliDatePicker value={dueDate} onChange={setDueDate} allowClear />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">شرح سند</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="بابت تسویه فاکتور، علی‌الحساب و..."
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
              className={`px-5 py-2 text-sm font-medium text-white rounded-lg transition-colors ${
                txType === 'receipt'
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : 'bg-slate-900 hover:bg-slate-800'
              }`}
            >
              {txType === 'receipt' ? 'ثبت نهایی دریافت' : 'ثبت نهایی پرداخت'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
