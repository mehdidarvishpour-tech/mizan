import React from 'react';
import type {
  Contact,
  Invoice,
  InvoicePrintSettings,
  InvoicePrintTemplate,
  JournalVoucher,
  StoreSettings,
} from '../types/store';
import {
  formatDecimal,
  formatJalaliDate,
  formatNumber,
  formatTimeFa,
  formatToman,
  getInvoiceSettlementStatus,
  getPaymentMethodLabel,
  toPersianDigits,
} from '../utils/format';
import { formatInvoiceItemVariants } from '../utils/productVariants';
import {
  ACCENT_STYLE_MAP,
  getActiveLayoutForModule,
  getLogoSizeClass,
} from '../utils/customLayouts';

interface PrintableInvoiceSheetProps {
  invoice: Invoice;
  settings: StoreSettings;
  printSettings: InvoicePrintSettings;
  template: InvoicePrintTemplate;
  contact?: Contact;
  linkedVoucher?: JournalVoucher | null;
  shareLink?: string;
}

export const PrintableInvoiceSheet: React.FC<PrintableInvoiceSheetProps> = ({
  invoice,
  settings,
  printSettings,
  template,
  contact,
  linkedVoucher,
  shareLink,
}) => {
  const isSale = invoice.type === 'sale';
  const activeLayout = getActiveLayoutForModule(
    settings,
    isSale ? 'invoice_sale' : 'invoice_purchase'
  );
  const accent = ACCENT_STYLE_MAP[activeLayout.accentColor] ?? ACCENT_STYLE_MAP.teal;
  const settlement = getInvoiceSettlementStatus(invoice);
  const footerText =
    activeLayout.footerText?.trim() ||
    printSettings.customFooterText?.trim() ||
    settings.invoiceFooterNote?.trim() ||
    '';
  const voucherNumber = linkedVoucher?.voucherNumber || invoice.journalVoucherNumber;
  const showLogoImg = Boolean(activeLayout.showLogo && settings.storeLogoUrl);
  const logoAlignClass =
    activeLayout.logoPosition === 'center'
      ? 'mx-auto'
      : activeLayout.logoPosition === 'left'
        ? 'mr-auto'
        : '';
  const effectiveHeaderSubtitle = activeLayout.headerSubtitle?.trim() || printSettings.headerSubtitle;
  const sigRight = activeLayout.signatureRightLabel?.trim() || 'مهر و امضاء فروشنده';
  const sigLeft = activeLayout.signatureLeftLabel?.trim() || 'امضاء خریدار';

  const orderTypeLabel =
    invoice.orderType === 'dine_in' && invoice.tableNumber
      ? `سرو در سالن (میز ${toPersianDigits(invoice.tableNumber)})`
      : invoice.orderType === 'takeaway'
        ? 'بیرون‌بر'
        : invoice.orderType === 'delivery'
          ? 'پیک / دلیوری'
          : '';

  const fontSizeClass =
    printSettings.fontScale === 'sm'
      ? 'text-[11px]'
      : printSettings.fontScale === 'lg'
        ? 'text-[14px]'
        : 'text-xs';

  /* ───────────── 1. Thermal Roll 8cm (80mm) Template ───────────── */
  if (template === 'roll_80mm') {
    const rollWidthClass =
      printSettings.rollWidthMm <= 62
        ? 'max-w-[240px]'
        : printSettings.rollWidthMm <= 74
          ? 'max-w-[290px]'
          : 'max-w-[320px]';

    return (
      <div
        id="printable-invoice"
        data-print-template="roll_80mm"
        className={`mx-auto w-full ${rollWidthClass} bg-white border border-slate-300 rounded-md p-3.5 text-slate-900 font-sans ${fontSizeClass} leading-5`}
      >
        {/* Thermal Header */}
        <div className="text-center pb-2.5 border-b border-dashed border-slate-400 space-y-0.5">
          {showLogoImg && (
            <img
              src={settings.storeLogoUrl}
              alt={settings.storeName}
              className={`${getLogoSizeClass(activeLayout.logoSize)} object-contain mx-auto mb-1`}
            />
          )}
          <div className="text-sm font-extrabold text-slate-900">{settings.storeName}</div>
          {effectiveHeaderSubtitle && (
            <div className="text-[10px] font-medium text-slate-600">
              {effectiveHeaderSubtitle}
            </div>
          )}
          {printSettings.showStoreAddress && settings.storeAddress && (
            <div className="text-[10px] text-slate-600">{settings.storeAddress}</div>
          )}
          {printSettings.showStorePhone && settings.storePhone && (
            <div className="text-[10px] text-slate-700 tabular-nums">
              تلفن: {settings.storePhone}
            </div>
          )}
          {printSettings.showTaxInfo && settings.economicCode && (
            <div className="text-[10px] text-slate-600 tabular-nums">
              کد اقتصادی: {settings.economicCode}
            </div>
          )}
        </div>

        {/* Receipt Meta */}
        <div className="py-2 border-b border-dashed border-slate-400 space-y-1 text-[10px]">
          <div className="text-center font-bold text-slate-900 text-[11px]">
            {isSale ? 'فیش فروش کالا' : 'فیش خرید کالا'}
            {orderTypeLabel ? ` · ${orderTypeLabel}` : ''}
          </div>
          {invoice.pickupNumber && (
            <div className="text-center py-1 my-1 bg-slate-900 text-white rounded text-xs font-extrabold tabular-nums">
              شماره نوبت تحویل: {invoice.pickupNumber}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 tabular-nums">
            <span className="text-slate-600">شماره فاکتور:</span>
            <span className="font-bold text-slate-900">{invoice.invoiceNumber}</span>
          </div>
          <div className="flex items-center justify-between gap-2 tabular-nums">
            <span className="text-slate-600">تاریخ و ساعت:</span>
            <span className="font-medium text-slate-900 inline-flex items-center gap-1">
              <span>{formatJalaliDate(invoice.date)}</span>
              {invoice.createdAt && formatTimeFa(invoice.createdAt, true) !== '—' && (
                <>
                  <span className="text-slate-400">·</span>
                  <span dir="ltr">{formatTimeFa(invoice.createdAt, true)}</span>
                </>
              )}
            </span>
          </div>
          {printSettings.showCustomerInfo && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">{isSale ? 'مشتری:' : 'فروشنده:'}</span>
              <span className="font-semibold text-slate-900 truncate">{invoice.contactName}</span>
            </div>
          )}
          {printSettings.showCustomerInfo && contact?.phone && (
            <div className="flex items-center justify-between gap-2 tabular-nums">
              <span className="text-slate-600">همراه:</span>
              <span>{toPersianDigits(contact.phone)}</span>
            </div>
          )}
          {printSettings.showVoucherRef && voucherNumber && (
            <div className="flex items-center justify-between gap-2 tabular-nums">
              <span className="text-slate-600">سند حسابداری:</span>
              <span className="font-semibold">{voucherNumber}</span>
            </div>
          )}
        </div>

        {/* Thermal Items List */}
        <div className="py-2 border-b border-dashed border-slate-400">
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-700 pb-1 border-b border-slate-200 mb-1.5">
            <span>شرح کالا / تعداد × فی</span>
            <span>مبلغ کل</span>
          </div>
          <div className="space-y-1.5">
            {invoice.items.map((item, idx) => (
              <div
                key={`${item.productId}-${idx}`}
                className="pb-1.5 border-b border-dotted border-slate-200 last:border-b-0 last:pb-0"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900 text-[11px] leading-4 block">
                      {toPersianDigits(idx + 1)}. {item.productName}
                    </span>
                    {formatInvoiceItemVariants(item) && (
                      <span className="block text-[9px] text-slate-600 leading-3.5 mt-0.5 tabular-nums">
                        {formatInvoiceItemVariants(item)}
                      </span>
                    )}
                  </div>
                  <span className="font-bold tabular-nums text-[11px] shrink-0">
                    {formatToman(item.lineTotal).replace(' تومان', '')}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-600 tabular-nums mt-0.5">
                  <span>
                    {formatDecimal(item.quantity)} {item.unit} ×{' '}
                    {formatToman(item.unitPrice).replace(' تومان', '')}
                    {printSettings.showSkuColumn && item.sku ? ` · ${item.sku}` : ''}
                  </span>
                  {printSettings.showDiscountColumn && item.lineDiscount > 0 && (
                    <span className="text-slate-700">
                      تخفیف: {formatToman(item.lineDiscount).replace(' تومان', '')}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Thermal Totals */}
        <div className="py-2 border-b border-dashed border-slate-400 space-y-1 text-[10px] tabular-nums">
          <div className="flex items-center justify-between">
            <span>جمع کل ({formatNumber(invoice.items.length)} قلم):</span>
            <span>{formatToman(invoice.subtotal)}</span>
          </div>
          {invoice.discount > 0 && (
            <div className="flex items-center justify-between">
              <span>تخفیف فاکتور:</span>
              <span>{formatToman(invoice.discount)}-</span>
            </div>
          )}
          {invoice.taxAmount > 0 && (
            <div className="flex items-center justify-between">
              <span>مالیات ({toPersianDigits(invoice.taxPercent)}٪):</span>
              <span>{formatToman(invoice.taxAmount)}</span>
            </div>
          )}
          {invoice.serviceFee && invoice.serviceFee > 0 && (
            <div className="flex items-center justify-between">
              <span>حق سرویس:</span>
              <span>{formatToman(invoice.serviceFee)}</span>
            </div>
          )}
          {invoice.hourlyFee && invoice.hourlyFee > 0 && (
            <div className="flex items-center justify-between">
              <span>هزینه ساعت اضافه:</span>
              <span>{formatToman(invoice.hourlyFee)}</span>
            </div>
          )}
          {invoice.packagingFee && invoice.packagingFee > 0 && (
            <div className="flex items-center justify-between">
              <span>بسته‌بندی:</span>
              <span>{formatToman(invoice.packagingFee)}</span>
            </div>
          )}
          {invoice.deliveryFee && invoice.deliveryFee > 0 && (
            <div className="flex items-center justify-between">
              <span>هزینه پیک:</span>
              <span>{formatToman(invoice.deliveryFee)}</span>
            </div>
          )}
          <div className="flex items-center justify-between pt-1.5 mt-1 border-t border-slate-900 text-xs font-extrabold">
            <span>قابل پرداخت:</span>
            <span>{formatToman(invoice.totalAmount)}</span>
          </div>
          <div className="flex items-center justify-between font-semibold">
            <span>{isSale ? 'دریافت‌شده:' : 'پرداخت‌شده:'}</span>
            <span>{formatToman(invoice.paidAmount)}</span>
          </div>
          {invoice.changeAmount && invoice.changeAmount > 0 && (
            <div className="flex items-center justify-between">
              <span>باقیمانده برگشتی:</span>
              <span>{formatToman(invoice.changeAmount)}</span>
            </div>
          )}
          {settlement.remaining > 0 && (
            <div className="flex items-center justify-between font-bold">
              <span>مانده (نسیه):</span>
              <span>{formatToman(settlement.remaining)}</span>
            </div>
          )}
        </div>

        {/* Thermal Settlement Lines */}
        {printSettings.showSettlementDetails && (
          <div className="py-2 border-b border-dashed border-slate-400 space-y-0.5 text-[10px]">
            <div className="font-bold text-slate-800">تسویه: {settlement.label}</div>
            {invoice.settlementLines && invoice.settlementLines.length > 0 ? (
              invoice.settlementLines.map((sl) => (
                <div key={sl.id} className="flex items-center justify-between gap-2 tabular-nums">
                  <span className="truncate">
                    {getPaymentMethodLabel(sl.method)}
                    {sl.financialAccountName ? ` (${sl.financialAccountName})` : ''}
                  </span>
                  <span className="shrink-0">{formatToman(sl.amount).replace(' تومان', '')}</span>
                </div>
              ))
            ) : invoice.paymentMethod ? (
              <div className="text-slate-700">
                {getPaymentMethodLabel(invoice.paymentMethod)}
                {invoice.financialAccountName ? ` — ${invoice.financialAccountName}` : ''}
              </div>
            ) : null}
          </div>
        )}

        {/* Footer & Link */}
        <div className="pt-2.5 text-center space-y-1.5 text-[10px] text-slate-600">
          {invoice.notes && <div className="text-slate-700">{invoice.notes}</div>}
          {printSettings.showShareLinkBox && shareLink && (
            <div
              dir="ltr"
              className="border border-dashed border-slate-300 rounded px-2 py-1 text-[9px] break-all text-center font-mono text-slate-700"
            >
              {shareLink}
            </div>
          )}
          {printSettings.showFooterNote && footerText && <div>{footerText}</div>}
          <div className="font-semibold text-slate-800 pt-1">با سپاس از خرید شما</div>
        </div>
      </div>
    );
  }

  /* ───────────── 2. A5 Compact Half-Page Template ───────────── */
  if (template === 'a5') {
    return (
      <div
        id="printable-invoice"
        data-print-template="a5"
        className={`mx-auto w-full max-w-[580px] bg-white border border-slate-300 rounded-lg p-4 space-y-4 text-slate-900 ${fontSizeClass}`}
      >
        <div className={`flex items-start justify-between gap-3 pb-3 border-b-2 ${accent.border}`}>
          <div className={`flex items-start gap-2.5 min-w-0 ${activeLayout.logoPosition === 'center' ? 'flex-col items-center text-center' : activeLayout.logoPosition === 'left' ? 'flex-row-reverse' : ''}`}>
            {showLogoImg && (
              <img
                src={settings.storeLogoUrl}
                alt={settings.storeName}
                className={`${getLogoSizeClass(activeLayout.logoSize)} object-contain shrink-0 ${logoAlignClass}`}
              />
            )}
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-slate-900">{settings.storeName}</h3>
              {effectiveHeaderSubtitle && (
                <div className={`text-[11px] font-medium ${accent.text}`}>
                  {effectiveHeaderSubtitle}
                </div>
              )}
            {printSettings.showStoreAddress && settings.storeAddress && (
              <p className="text-[10px] text-slate-600 mt-0.5">{settings.storeAddress}</p>
            )}
            <div className="text-[10px] text-slate-600 tabular-nums mt-0.5 flex flex-wrap gap-x-2">
              {printSettings.showStorePhone && settings.storePhone && (
                <span>تلفن: {settings.storePhone}</span>
              )}
              {printSettings.showTaxInfo && settings.economicCode && (
                <span>کد اقتصادی: {settings.economicCode}</span>
              )}
            </div>
            </div>
          </div>
          <div className="text-left shrink-0 space-y-0.5">
            <div className="text-xs font-extrabold text-teal-800">
              {isSale ? 'صورتحساب فروش' : 'صورتحساب خرید'}
            </div>
            {invoice.pickupNumber && (
              <div className="inline-block px-2 py-0.5 bg-slate-900 text-white rounded text-[11px] font-bold tabular-nums">
                نوبت تحویل: {invoice.pickupNumber}
              </div>
            )}
            <div className="text-[11px] tabular-nums">
              شماره: <span className="font-bold">{invoice.invoiceNumber}</span>
            </div>
            <div className="text-[11px] tabular-nums">
              تاریخ:{' '}
              <span className="font-semibold">{formatJalaliDate(invoice.date)}</span>
              {invoice.createdAt && formatTimeFa(invoice.createdAt, true) !== '—' && (
                <>
                  <span className="text-slate-400 mx-1">·</span>
                  <span>ساعت: </span>
                  <span dir="ltr" className="font-semibold">
                    {formatTimeFa(invoice.createdAt, true)}
                  </span>
                </>
              )}
            </div>
            {printSettings.showVoucherRef && voucherNumber && (
              <div className="text-[10px] text-teal-800 font-semibold tabular-nums">
                سند: {voucherNumber}
              </div>
            )}
          </div>
        </div>

        {printSettings.showCustomerInfo && (
          <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-[11px]">
            <div className="min-w-0">
              <span className="text-slate-500">{isSale ? 'خریدار: ' : 'فروشنده: '}</span>
              <span className="font-bold text-slate-900">{invoice.contactName}</span>
              {contact?.phone && (
                <span className="text-slate-600 mr-2 tabular-nums">
                  ({toPersianDigits(contact.phone)})
                </span>
              )}
            </div>
            <div
              className={`font-bold shrink-0 ${
                settlement.tone === 'settled'
                  ? 'text-emerald-700'
                  : settlement.tone === 'partial'
                    ? 'text-amber-700'
                    : 'text-red-700'
              }`}
            >
              {settlement.label}
            </div>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-[11px] text-right">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-semibold">
                <th className="py-1.5 px-2 w-8">#</th>
                {printSettings.showSkuColumn && <th className="py-1.5 px-2">کد</th>}
                <th className="py-1.5 px-2">شرح کالا</th>
                <th className="py-1.5 px-2 text-center">تعداد</th>
                <th className="py-1.5 px-2 text-left">فی</th>
                {printSettings.showDiscountColumn && (
                  <th className="py-1.5 px-2 text-left">تخفیف</th>
                )}
                <th className="py-1.5 px-2 text-left">جمع (تومان)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {invoice.items.map((item, idx) => (
                <tr key={`${item.productId}-${idx}`}>
                  <td className="py-1.5 px-2 text-slate-500 tabular-nums">
                    {toPersianDigits(idx + 1)}
                  </td>
                  {printSettings.showSkuColumn && (
                    <td className="py-1.5 px-2 text-slate-500 tabular-nums">{item.sku}</td>
                  )}
                  <td className="py-1.5 px-2 font-medium text-slate-900">
                    <div>{item.productName}</div>
                    {formatInvoiceItemVariants(item) && (
                      <div className="text-[9px] font-normal text-slate-500 mt-0.5 tabular-nums">
                        {formatInvoiceItemVariants(item)}
                      </div>
                    )}
                  </td>
                  <td className="py-1.5 px-2 text-center tabular-nums">
                    {formatDecimal(item.quantity)} {item.unit}
                  </td>
                  <td className="py-1.5 px-2 text-left tabular-nums">
                    {formatToman(item.unitPrice).replace(' تومان', '')}
                  </td>
                  {printSettings.showDiscountColumn && (
                    <td className="py-1.5 px-2 text-left text-slate-500 tabular-nums">
                      {item.lineDiscount > 0
                        ? formatToman(item.lineDiscount).replace(' تومان', '')
                        : '—'}
                    </td>
                  )}
                  <td className="py-1.5 px-2 text-left font-bold text-slate-900 tabular-nums">
                    {formatToman(item.lineTotal).replace(' تومان', '')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-2 gap-4 items-start pt-1">
          <div className="space-y-1.5 text-[10px] text-slate-600">
            {printSettings.showSettlementDetails && (
              <div className="bg-slate-50 border border-slate-200 rounded p-2 space-y-0.5">
                <div className="font-bold text-slate-800">جزئیات تسویه و حساب‌ها</div>
                {invoice.settlementLines && invoice.settlementLines.length > 0 ? (
                  invoice.settlementLines.map((sl) => (
                    <div key={sl.id} className="tabular-nums">
                      {getPaymentMethodLabel(sl.method)}
                      {sl.financialAccountName ? ` (${sl.financialAccountName})` : ''}:{' '}
                      {formatToman(sl.amount)}
                    </div>
                  ))
                ) : invoice.paymentMethod ? (
                  <div>
                    {getPaymentMethodLabel(invoice.paymentMethod)}
                    {invoice.financialAccountName ? ` — ${invoice.financialAccountName}` : ''}
                  </div>
                ) : null}
              </div>
            )}
            {invoice.notes && (
              <div>
                <span className="font-semibold text-slate-800">توضیحات: </span>
                {invoice.notes}
              </div>
            )}
            {printSettings.showFooterNote && footerText && (
              <div className="text-slate-500">{footerText}</div>
            )}
          </div>

          <div className="space-y-1 text-[11px] tabular-nums bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="flex justify-between">
              <span className="text-slate-600">جمع اقلام:</span>
              <span>{formatToman(invoice.subtotal)}</span>
            </div>
            {invoice.discount > 0 && (
              <div className="flex justify-between text-red-700">
                <span>تخفیف:</span>
                <span>{formatToman(invoice.discount)}-</span>
              </div>
            )}
            {invoice.taxAmount > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-600">مالیات ({toPersianDigits(invoice.taxPercent)}٪):</span>
                <span>{formatToman(invoice.taxAmount)}</span>
              </div>
            )}
            {invoice.serviceFee && invoice.serviceFee > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-600">حق سرویس:</span>
                <span>{formatToman(invoice.serviceFee)}</span>
              </div>
            )}
            {invoice.hourlyFee && invoice.hourlyFee > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-600">ساعت اضافه:</span>
                <span>{formatToman(invoice.hourlyFee)}</span>
              </div>
            )}
            {invoice.packagingFee && invoice.packagingFee > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-600">بسته‌بندی:</span>
                <span>{formatToman(invoice.packagingFee)}</span>
              </div>
            )}
            {invoice.deliveryFee && invoice.deliveryFee > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-600">هزینه پیک:</span>
                <span>{formatToman(invoice.deliveryFee)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1.5 border-t border-slate-300 font-extrabold text-slate-900">
              <span>مبلغ نهایی:</span>
              <span>{formatToman(invoice.totalAmount)}</span>
            </div>
            <div className="flex justify-between text-emerald-700 font-semibold">
              <span>{isSale ? 'دریافت‌شده:' : 'پرداخت‌شده:'}</span>
              <span>{formatToman(invoice.paidAmount)}</span>
            </div>
            {settlement.remaining > 0 && (
              <div className="flex justify-between text-red-700 font-semibold">
                <span>مانده حساب:</span>
                <span>{formatToman(settlement.remaining)}</span>
              </div>
            )}
          </div>
        </div>

        {(printSettings.showSignatures || (printSettings.showShareLinkBox && shareLink)) && (
          <div className="flex items-end justify-between gap-4 pt-4 border-t border-slate-200 text-[10px] text-slate-500">
            {printSettings.showSignatures ? (
              <div className="flex items-center gap-10">
                <span>{sigRight}</span>
                <span>{sigLeft}</span>
              </div>
            ) : (
              <div />
            )}
            {printSettings.showShareLinkBox && shareLink && (
              <div className="text-[9px] font-mono text-slate-500 truncate max-w-[230px]" dir="ltr">
                {shareLink}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  /* ───────────── 3. Full Formal A4 Commercial Invoice Template ───────────── */
  return (
    <div
      id="printable-invoice"
      data-print-template="a4"
      className={`bg-white border border-slate-200 rounded-lg p-6 space-y-6 text-slate-900 ${fontSizeClass}`}
    >
      {/* Store & Invoice Header */}
      <div className={`flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b-2 ${accent.border}`}>
        <div className={`flex items-start gap-3.5 ${activeLayout.logoPosition === 'center' ? 'flex-col items-center text-center' : activeLayout.logoPosition === 'left' ? 'flex-row-reverse' : ''}`}>
          {showLogoImg && (
            <img
              src={settings.storeLogoUrl}
              alt={settings.storeName}
              className={`${getLogoSizeClass(activeLayout.logoSize)} object-contain shrink-0 ${logoAlignClass}`}
            />
          )}
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">{settings.storeName}</h3>
            {effectiveHeaderSubtitle && (
              <p className={`text-xs font-semibold mt-0.5 ${accent.text}`}>
                {effectiveHeaderSubtitle}
              </p>
            )}
          {printSettings.showStoreAddress && settings.storeAddress && (
            <p className="text-xs text-slate-500 mt-1">{settings.storeAddress}</p>
          )}
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {printSettings.showStorePhone && settings.storePhone
              ? `تلفن: ${settings.storePhone}`
              : ''}
            {printSettings.showTaxInfo && settings.economicCode
              ? `${printSettings.showStorePhone && settings.storePhone ? ' · ' : ''}کد اقتصادی: ${settings.economicCode}`
              : ''}
            {printSettings.showTaxInfo && settings.nationalId
              ? ` · شناسه ملی: ${settings.nationalId}`
              : ''}
          </p>
          </div>
        </div>
        <div className="sm:text-left space-y-1">
          <div className="text-sm font-bold text-teal-800">
            {isSale ? 'صورتحساب فروش کالا' : 'صورتحساب خرید کالا'}
            {orderTypeLabel ? ` · ${orderTypeLabel}` : ''}
          </div>
          {invoice.pickupNumber && (
            <div className="inline-block px-2.5 py-0.5 bg-slate-900 text-white rounded text-xs font-bold tabular-nums">
              شماره نوبت تحویل: {invoice.pickupNumber}
            </div>
          )}
          <div className="text-xs text-slate-600 tabular-nums">
            شماره فاکتور: <span className="font-bold text-slate-900">{invoice.invoiceNumber}</span>
          </div>
          <div className="text-xs text-slate-600 tabular-nums">
            تاریخ صدور:{' '}
            <span className="font-semibold text-slate-900">{formatJalaliDate(invoice.date)}</span>
            {invoice.createdAt && formatTimeFa(invoice.createdAt, true) !== '—' && (
              <>
                <span className="text-slate-400 mx-1.5">·</span>
                <span>ساعت: </span>
                <span dir="ltr" className="font-semibold text-slate-900">
                  {formatTimeFa(invoice.createdAt, true)}
                </span>
              </>
            )}
          </div>
          {printSettings.showVoucherRef && voucherNumber && (
            <div className="text-xs text-teal-800 font-semibold tabular-nums">
              شماره سند حسابداری: {voucherNumber}
            </div>
          )}
        </div>
      </div>

      {/* Counterparty & Settlement Information */}
      {(printSettings.showCustomerInfo || printSettings.showSettlementDetails) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 p-4 rounded-lg border border-slate-200">
          {printSettings.showCustomerInfo && (
            <div className="space-y-1">
              <div className="text-slate-500">{isSale ? 'مشخصات خریدار:' : 'مشخصات فروشنده:'}</div>
              <div className="text-sm font-bold text-slate-900">{invoice.contactName}</div>
              {contact?.phone && (
                <div className="text-slate-600 tabular-nums">
                  تلفن تماس: {toPersianDigits(contact.phone)}
                </div>
              )}
              {contact?.nationalId && (
                <div className="text-slate-600 tabular-nums">
                  کد / شناسه ملی: {toPersianDigits(contact.nationalId)}
                </div>
              )}
              {contact?.address && <div className="text-slate-600">نشانی: {contact.address}</div>}
            </div>
          )}
          {printSettings.showSettlementDetails && (
            <div className="space-y-1 sm:text-left">
              <div className="text-slate-500">وضعیت تسویه فاکتور:</div>
              <div
                className={`text-sm font-bold ${
                  settlement.tone === 'settled'
                    ? 'text-emerald-700'
                    : settlement.tone === 'partial'
                      ? 'text-amber-700'
                      : 'text-red-700'
                }`}
              >
                {settlement.label}
              </div>
              {invoice.paymentMethod && (
                <div className="text-slate-600">
                  روش پرداخت: {getPaymentMethodLabel(invoice.paymentMethod)}
                  {invoice.financialAccountName ? ` — ${invoice.financialAccountName}` : ''}
                </div>
              )}
              {invoice.settlementLines && invoice.settlementLines.length > 1 && (
                <div className="text-[11px] text-slate-500 space-y-0.5 pt-1">
                  {invoice.settlementLines.map((sl) => (
                    <div key={sl.id} className="tabular-nums">
                      {getPaymentMethodLabel(sl.method)}
                      {sl.financialAccountName ? ` (${sl.financialAccountName})` : ''}:{' '}
                      {formatToman(sl.amount)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Line Items Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-lg">
        <table className="w-full text-xs text-right">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <th className="py-2.5 px-3 w-10">ردیف</th>
              {printSettings.showSkuColumn && <th className="py-2.5 px-3">کد</th>}
              <th className="py-2.5 px-3">شرح کالا</th>
              <th className="py-2.5 px-3 text-center">تعداد</th>
              <th className="py-2.5 px-3 text-left">فی واحد (تومان)</th>
              {printSettings.showDiscountColumn && (
                <th className="py-2.5 px-3 text-left">تخفیف ردیف</th>
              )}
              <th className="py-2.5 px-3 text-left">مبلغ کل (تومان)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {invoice.items.map((item, idx) => (
              <tr key={`${item.productId}-${idx}`}>
                <td className="py-2.5 px-3 text-slate-500 tabular-nums">
                  {toPersianDigits(idx + 1)}
                </td>
                {printSettings.showSkuColumn && (
                  <td className="py-2.5 px-3 text-slate-500 tabular-nums">{item.sku}</td>
                )}
                <td className="py-2.5 px-3 font-medium text-slate-900">
                  <div>{item.productName}</div>
                  {formatInvoiceItemVariants(item) && (
                    <div className="text-[10px] font-normal text-slate-500 mt-0.5 tabular-nums">
                      {formatInvoiceItemVariants(item)}
                    </div>
                  )}
                </td>
                <td className="py-2.5 px-3 text-center tabular-nums">
                  {formatDecimal(item.quantity)} {item.unit}
                </td>
                <td className="py-2.5 px-3 text-left tabular-nums">
                  {formatToman(item.unitPrice)}
                </td>
                {printSettings.showDiscountColumn && (
                  <td className="py-2.5 px-3 text-left text-slate-500 tabular-nums">
                    {item.lineDiscount > 0 ? formatToman(item.lineDiscount) : '—'}
                  </td>
                )}
                <td className="py-2.5 px-3 text-left font-semibold text-slate-900 tabular-nums">
                  {formatToman(item.lineTotal)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals Breakdown & Footer */}
      <div className="flex flex-col sm:flex-row justify-between gap-6 pt-2">
        <div className="text-xs text-slate-600 space-y-2 max-w-md">
          {invoice.notes && (
            <div>
              <span className="font-semibold text-slate-800">توضیحات فاکتور: </span>
              {invoice.notes}
            </div>
          )}
          {printSettings.showFooterNote && footerText && (
            <div className="text-slate-500">{footerText}</div>
          )}
          {printSettings.showShareLinkBox && shareLink && (
            <div className="bg-slate-50 border border-slate-200 rounded-md px-3 py-2 space-y-0.5">
              <div className="text-[10px] font-semibold text-slate-700">لینک مشاهده آنلاین فاکتور:</div>
              <div className="text-[10px] font-mono text-slate-600 break-all" dir="ltr">
                {shareLink}
              </div>
            </div>
          )}
          {printSettings.showSignatures && (
            <div className="pt-8 flex items-center gap-12 text-slate-500">
              <span>امضاء و مهر فروشنده</span>
              <span>امضاء خریدار</span>
            </div>
          )}
        </div>

        <div className="w-full sm:w-72 space-y-2 text-xs">
          <div className="flex items-center justify-between text-slate-600">
            <span>جمع کل اقلام:</span>
            <span className="tabular-nums font-medium">{formatToman(invoice.subtotal)}</span>
          </div>
          {invoice.discount > 0 && (
            <div className="flex items-center justify-between text-slate-600">
              <span>تخفیف فاکتور:</span>
              <span className="tabular-nums font-medium text-red-700">
                {formatToman(invoice.discount)}-
              </span>
            </div>
          )}
          {invoice.taxAmount > 0 && (
            <div className="flex items-center justify-between text-slate-600">
              <span>مالیات ({toPersianDigits(invoice.taxPercent)}٪):</span>
              <span className="tabular-nums font-medium">{formatToman(invoice.taxAmount)}</span>
            </div>
          )}
          {invoice.serviceFee && invoice.serviceFee > 0 && (
            <div className="flex items-center justify-between text-slate-600">
              <span>حق سرویس سالن:</span>
              <span className="tabular-nums font-medium">{formatToman(invoice.serviceFee)}</span>
            </div>
          )}
          {invoice.hourlyFee && invoice.hourlyFee > 0 && (
            <div className="flex items-center justify-between text-slate-600">
              <span>هزینه ساعت اضافه:</span>
              <span className="tabular-nums font-medium">{formatToman(invoice.hourlyFee)}</span>
            </div>
          )}
          {invoice.packagingFee && invoice.packagingFee > 0 && (
            <div className="flex items-center justify-between text-slate-600">
              <span>هزینه بسته‌بندی:</span>
              <span className="tabular-nums font-medium">{formatToman(invoice.packagingFee)}</span>
            </div>
          )}
          {invoice.deliveryFee && invoice.deliveryFee > 0 && (
            <div className="flex items-center justify-between text-slate-600">
              <span>هزینه پیک:</span>
              <span className="tabular-nums font-medium">{formatToman(invoice.deliveryFee)}</span>
            </div>
          )}
          <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-sm font-bold text-slate-900">
            <span>مبلغ قابل پرداخت:</span>
            <span className="tabular-nums">{formatToman(invoice.totalAmount)}</span>
          </div>
          <div className="flex items-center justify-between text-emerald-700">
            <span>{isSale ? 'مبلغ دریافت‌شده پای فاکتور:' : 'مبلغ پرداخت‌شده پای فاکتور:'}</span>
            <span className="tabular-nums font-semibold">{formatToman(invoice.paidAmount)}</span>
          </div>
          {invoice.cashReceived && invoice.cashReceived > 0 && (
            <div className="flex items-center justify-between text-slate-600">
              <span>نقد دریافتی از مشتری:</span>
              <span className="tabular-nums">{formatToman(invoice.cashReceived)}</span>
            </div>
          )}
          {invoice.changeAmount && invoice.changeAmount > 0 && (
            <div className="flex items-center justify-between text-teal-800 font-semibold">
              <span>مبلغ برگشتی به مشتری:</span>
              <span className="tabular-nums">{formatToman(invoice.changeAmount)}</span>
            </div>
          )}
          {settlement.remaining > 0 && (
            <div className="flex items-center justify-between text-red-700 font-semibold">
              <span>مانده فاکتور (در حساب):</span>
              <span className="tabular-nums">{formatToman(settlement.remaining)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
