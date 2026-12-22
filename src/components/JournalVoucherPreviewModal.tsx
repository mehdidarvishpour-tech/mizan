import React from 'react';
import { CheckCircle2, Printer } from 'lucide-react';
import type { JournalVoucher } from '../types/store';
import { useStore } from '../context/StoreContext';
import { formatJalaliDate, formatToman } from '../utils/format';
import { Modal } from './Modal';

interface JournalVoucherPreviewModalProps {
  voucher: JournalVoucher | null;
  onClose: () => void;
}

const SOURCE_LABELS: Record<JournalVoucher['source'], string> = {
  sale_invoice: 'صدور خودکار — فاکتور فروش',
  purchase_invoice: 'صدور خودکار — فاکتور خرید',
  manual: 'سند حسابداری دستی',
};

export const JournalVoucherPreviewModal: React.FC<JournalVoucherPreviewModalProps> = ({
  voucher,
  onClose,
}) => {
  const { state } = useStore();
  if (!voucher) return null;

  return (
    <Modal
      open={Boolean(voucher)}
      onClose={onClose}
      title={`سند حسابداری شماره ${voucher.voucherNumber}`}
      subtitle={SOURCE_LABELS[voucher.source]}
      size="xl"
    >
      <div className="space-y-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h3 className="text-base font-extrabold text-slate-900">
                {state.settings.storeName}
              </h3>
              <p className="text-xs text-slate-600 mt-1">{voucher.description}</p>
            </div>
            <div className="sm:text-left space-y-1 text-xs">
              <div className="tabular-nums text-slate-600">
                شماره سند:{' '}
                <strong className="text-slate-900 font-bold">{voucher.voucherNumber}</strong>
              </div>
              <div className="tabular-nums text-slate-600">
                تاریخ سند:{' '}
                <strong className="text-slate-900">{formatJalaliDate(voucher.date)}</strong>
              </div>
              {voucher.linkedInvoiceNumber && (
                <div className="tabular-nums text-teal-800 font-medium">
                  فاکتور مرتبط: {voucher.linkedInvoiceNumber}
                </div>
              )}
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3 whitespace-nowrap">ردیف</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">کد حساب</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">عنوان حساب</th>
                  <th className="py-2.5 px-3">شرح</th>
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">بدهکار (تومان)</th>
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">بستانکار (تومان)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {voucher.lines.map((line, idx) => (
                  <tr key={line.id}>
                    <td className="py-2.5 px-3 text-slate-500 tabular-nums">{idx + 1}</td>
                    <td className="py-2.5 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                      {line.accountCode}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      {line.accountName}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{line.description}</td>
                    <td className="py-2.5 px-3 text-left tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {line.debit > 0 ? formatToman(line.debit) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-left tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {line.credit > 0 ? formatToman(line.credit) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                  <td colSpan={4} className="py-2.5 px-3">
                    <div className="flex items-center gap-3">
                      <span>جمع کل بدهکار و بستانکار</span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                          voucher.isBalanced ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{voucher.isBalanced ? 'تراز' : 'نامتراز'}</span>
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-left tabular-nums whitespace-nowrap">
                    {formatToman(voucher.totalDebit)}
                  </td>
                  <td className="py-2.5 px-3 text-left tabular-nums whitespace-nowrap">
                    {formatToman(voucher.totalCredit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 no-print">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
          >
            بستن
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
          >
            <Printer className="w-4 h-4" />
            <span>چاپ سند</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
