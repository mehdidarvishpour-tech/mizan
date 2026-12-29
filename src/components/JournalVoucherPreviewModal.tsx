import React from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  FileCheck2,
  FileSpreadsheet,
  Package,
  Pencil,
  Printer,
  ReceiptText,
} from 'lucide-react';
import type { JournalVoucher } from '../types/store';
import { useStore } from '../context/StoreContext';
import { formatJalaliDate, formatTimeFa, formatToman, toPersianDigits } from '../utils/format';
import {
  ACCENT_STYLE_MAP,
  exportSingleVoucherToExcel,
  getActiveLayoutForModule,
  getLogoSizeClass,
} from '../utils/customLayouts';
import { Modal } from './Modal';

interface JournalVoucherPreviewModalProps {
  voucher: JournalVoucher | null;
  onClose: () => void;
  onOpenInvoice?: (invoiceId: string) => void;
  onOpenTransaction?: (txId: string) => void;
  onOpenCheck?: (checkId: string) => void;
  onEdit?: (voucher: JournalVoucher) => void;
}

export const JOURNAL_SOURCE_LABELS: Record<JournalVoucher['source'], string> = {
  sale_invoice: 'صدور خودکار — فاکتور فروش',
  purchase_invoice: 'صدور خودکار — فاکتور خرید',
  sale_return: 'صدور خودکار — برگشت از فروش',
  purchase_return: 'صدور خودکار — برگشت از خرید',
  receipt: 'صدور خودکار — دریافت وجه (خزانه)',
  payment: 'صدور خودکار — پرداخت وجه (خزانه)',
  check: 'صدور خودکار — عملیات چک',
  stock_adjustment: 'صدور خودکار — تعدیلات انبار',
  manual: 'سند حسابداری دستی',
};

export const JournalVoucherPreviewModal: React.FC<JournalVoucherPreviewModalProps> = ({
  voucher,
  onClose,
  onOpenInvoice,
  onOpenTransaction,
  onOpenCheck,
  onEdit,
}) => {
  const { state, notify } = useStore();
  if (!voucher) return null;
  const activeLayout = getActiveLayoutForModule(state.settings, 'journal_voucher');
  const accent = ACCENT_STYLE_MAP[activeLayout.accentColor] ?? ACCENT_STYLE_MAP.teal;

  const hasTraceLinks = Boolean(
    voucher.linkedInvoiceId ||
      voucher.linkedInvoiceNumber ||
      voucher.linkedTransactionId ||
      voucher.linkedTransactionNumber ||
      voucher.linkedCheckId ||
      voucher.linkedCheckSerial ||
      voucher.linkedStockMovementId
  );

  return (
    <Modal
      open={Boolean(voucher)}
      onClose={onClose}
      title={`سند حسابداری شماره ${voucher.voucherNumber}`}
      subtitle={JOURNAL_SOURCE_LABELS[voucher.source]}
      size="xl"
    >
      <div className="space-y-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className={`flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b-2 ${accent.border}`}>
            <div className={`flex items-start gap-3 ${activeLayout.logoPosition === 'center' ? 'flex-col items-center text-center' : activeLayout.logoPosition === 'left' ? 'flex-row-reverse' : ''}`}>
              {activeLayout.showLogo && state.settings.storeLogoUrl && (
                <img
                  src={state.settings.storeLogoUrl}
                  alt={state.settings.storeName}
                  className={`${getLogoSizeClass(activeLayout.logoSize)} object-contain shrink-0`}
                />
              )}
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  {state.settings.storeName}
                </h3>
                {activeLayout.headerSubtitle && (
                  <p className={`text-[11px] font-semibold ${accent.text}`}>
                    {activeLayout.headerSubtitle}
                  </p>
                )}
                <p className="text-xs text-slate-600 mt-1">{voucher.description}</p>
                {voucher.contactName && (
                  <p className="text-xs text-slate-500 mt-1">
                    طرف‌حساب: <strong className="text-slate-800">{voucher.contactName}</strong>
                  </p>
                )}
              </div>
            </div>
            <div className="sm:text-left space-y-1 text-xs">
              <div className={`font-bold ${accent.text}`}>
                {activeLayout.headerTitle || 'سند حسابداری'}
              </div>
              <div className="tabular-nums text-slate-600">
                شماره سند:{' '}
                <strong className="text-slate-900 font-bold">{voucher.voucherNumber}</strong>
              </div>
              <div className="tabular-nums text-slate-600">
                تاریخ سند:{' '}
                <strong className="text-slate-900">{formatJalaliDate(voucher.date)}</strong>
                {voucher.createdAt && formatTimeFa(voucher.createdAt, true) !== '—' && (
                  <span dir="ltr" className="mr-1.5 text-slate-500">
                    ({formatTimeFa(voucher.createdAt, true)})
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Traceability Reference Strip */}
          {hasTraceLinks && (
            <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs no-print">
              <span className="font-semibold text-slate-600 ml-1">ردگیری اسناد مرتبط:</span>
              {(voucher.linkedInvoiceId || voucher.linkedInvoiceNumber) && (
                <button
                  type="button"
                  disabled={!voucher.linkedInvoiceId || !onOpenInvoice}
                  onClick={() => voucher.linkedInvoiceId && onOpenInvoice?.(voucher.linkedInvoiceId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-teal-200 text-teal-800 font-semibold hover:bg-teal-50 disabled:cursor-default tabular-nums"
                >
                  <ReceiptText className="w-3.5 h-3.5" />
                  <span>فاکتور {voucher.linkedInvoiceNumber ?? 'مرتبط'}</span>
                </button>
              )}
              {(voucher.linkedTransactionId || voucher.linkedTransactionNumber) && (
                <button
                  type="button"
                  disabled={!voucher.linkedTransactionId || !onOpenTransaction}
                  onClick={() =>
                    voucher.linkedTransactionId && onOpenTransaction?.(voucher.linkedTransactionId)
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-300 text-slate-800 font-semibold hover:bg-slate-100 disabled:cursor-default tabular-nums"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>سند خزانه {voucher.linkedTransactionNumber ?? 'مرتبط'}</span>
                </button>
              )}
              {(voucher.linkedCheckId || voucher.linkedCheckSerial) && (
                <button
                  type="button"
                  disabled={!voucher.linkedCheckId || !onOpenCheck}
                  onClick={() => voucher.linkedCheckId && onOpenCheck?.(voucher.linkedCheckId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-amber-200 text-amber-900 font-semibold hover:bg-amber-50 disabled:cursor-default tabular-nums"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>چک {voucher.linkedCheckSerial ?? 'مرتبط'}</span>
                </button>
              )}
              {voucher.linkedStockMovementId && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 text-slate-700 font-medium">
                  <Package className="w-3.5 h-3.5" />
                  <span>سند تعدیل انبار</span>
                </span>
              )}
            </div>
          )}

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
                    <td className="py-2.5 px-3 text-slate-500 tabular-nums">
                      {toPersianDigits(idx + 1)}
                    </td>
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
          {activeLayout.showSignatures && (
            <div className="flex items-center justify-between gap-4 pt-8 border-t border-slate-200 text-xs font-semibold text-slate-600">
              <span>{activeLayout.signatureRightLabel || 'تنظیم‌کننده / حسابدار'}</span>
              {activeLayout.signatureCenterLabel && (
                <span>{activeLayout.signatureCenterLabel}</span>
              )}
              <span>{activeLayout.signatureLeftLabel || 'تأیید مدیریت'}</span>
            </div>
          )}
          {activeLayout.footerText && (
            <div className="text-center text-[11px] text-slate-500 pt-1">
              {activeLayout.footerText}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 no-print">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
          >
            بستن
          </button>
          <button
            type="button"
            onClick={() => {
              exportSingleVoucherToExcel(voucher, state.settings, activeLayout);
              notify('فایل اکسل سند حسابداری دانلود شد.', 'success');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>خروجی اکسل</span>
          </button>
          {onEdit && (
            <button
              type="button"
              onClick={() => onEdit(voucher)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg transition-colors"
            >
              <Pencil className="w-4 h-4" />
              <span>ویرایش سند</span>
            </button>
          )}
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
