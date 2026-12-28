import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  History,
  Link2,
  MessageSquare,
  Paperclip,
  PencilLine,
  Printer,
  Send,
  Share2,
  Smartphone,
} from 'lucide-react';
import type {
  Invoice,
  InvoiceActionMode,
  InvoicePrintTemplate,
  JournalVoucher,
  MessengerChannelConfig,
  MessengerChannelId,
  TransactionType,
} from '../types/store';
import { useStore } from '../context/StoreContext';
import { getInvoiceSettlementStatus, toPersianDigits } from '../utils/format';
import {
  ACTION_MODE_META,
  buildInvoiceShareLink,
  buildInvoiceShareMessage,
  buildMessengerActionLink,
  copyTextSafely,
  PRINT_TEMPLATE_META,
  resolvePrintSettings,
  resolveSharingSettings,
} from '../utils/printAndShare';
import { exportInvoiceToExcel } from '../utils/customLayouts';
import {
  dispatchPrintJob,
  formatPrinterEndpoint,
  getPrinterForStation,
  getStationAssignment,
  paperSizeToPrintTemplate,
  PRINTER_PAPER_META,
  resolvePrinterSettings,
} from '../utils/printers';
import { Modal } from './Modal';
import { PrintableInvoiceSheet } from './PrintableInvoiceSheet';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { AttachmentManager } from './AttachmentManager';
import { InvoiceAuditTimeline } from './InvoiceAuditTimeline';

interface InvoicePreviewModalProps {
  invoice: Invoice | null;
  onClose: () => void;
  onSettleRemaining?: (contactId: string, type: TransactionType, amount: number) => void;
  onEditInvoice?: (invoice: Invoice) => void;
  sharedView?: boolean;
}

const CHANNEL_BADGE_STYLES: Record<MessengerChannelId, string> = {
  bale: 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100',
  telegram: 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100',
  eitaa: 'bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100',
  rubika: 'bg-violet-50 text-violet-800 border-violet-200 hover:bg-violet-100',
  soroush: 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100',
  whatsapp: 'bg-green-50 text-green-800 border-green-200 hover:bg-green-100',
  sms: 'bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200',
};

export const InvoicePreviewModal: React.FC<InvoicePreviewModalProps> = ({
  invoice,
  onClose,
  onSettleRemaining,
  onEditInvoice,
  sharedView = false,
}) => {
  const { state, notify, updateInvoiceAttachments } = useStore();
  const printSettings = useMemo(() => resolvePrintSettings(state.settings), [state.settings]);
  const printerSettings = useMemo(() => resolvePrinterSettings(state.settings), [state.settings]);
  const cashierAssignment = useMemo(
    () => getStationAssignment(state.settings, 'cashier'),
    [state.settings]
  );
  const defaultCashierPrinter = useMemo(
    () => getPrinterForStation(state.settings, 'cashier'),
    [state.settings]
  );
  const sharingSettings = useMemo(() => resolveSharingSettings(state.settings), [state.settings]);

  const [selectedPrinterId, setSelectedPrinterId] = useState<string>(
    defaultCashierPrinter?.id ?? ''
  );
  const [selectedTemplate, setSelectedTemplate] = useState<InvoicePrintTemplate>(
    defaultCashierPrinter
      ? paperSizeToPrintTemplate(defaultCashierPrinter.paperSize)
      : printSettings.defaultTemplate
  );
  const [actionMode, setActionMode] = useState<InvoiceActionMode>(
    sharedView ? 'print_only' : printSettings.defaultActionMode
  );
  const [recipientPhone, setRecipientPhone] = useState('');
  const [customMessage, setCustomMessage] = useState('');
  const [copiedKey, setCopiedKey] = useState<'link' | 'message' | MessengerChannelId | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [modalSection, setModalSection] = useState<'print' | 'attachments' | 'audit'>('print');

  const activePrinter = useMemo(
    () =>
      selectedPrinterId
        ? printerSettings.printers.find((p) => p.id === selectedPrinterId) ?? null
        : null,
    [selectedPrinterId, printerSettings.printers]
  );

  const contact = useMemo(
    () => (invoice ? state.contacts.find((c) => c.id === invoice.contactId) : undefined),
    [invoice, state.contacts]
  );

  const linkedVoucher = useMemo(() => {
    if (!invoice) return null;
    return (
      (invoice.journalVoucherId
        ? state.journalVouchers.find((v) => v.id === invoice.journalVoucherId)
        : undefined) ??
      state.journalVouchers.find((v) => v.linkedInvoiceId === invoice.id) ??
      null
    );
  }, [invoice, state.journalVouchers]);

  const shareLink = useMemo(
    () => (invoice ? buildInvoiceShareLink(invoice, state.settings) : ''),
    [invoice, state.settings]
  );

  useEffect(() => {
    if (!invoice) return;
    setSelectedPrinterId(defaultCashierPrinter?.id ?? '');
    setSelectedTemplate(
      defaultCashierPrinter
        ? paperSizeToPrintTemplate(defaultCashierPrinter.paperSize)
        : printSettings.defaultTemplate
    );
    if (sharedView || !sharingSettings.enabled) {
      setActionMode('print_only');
    } else {
      setActionMode(printSettings.defaultActionMode);
    }
    setRecipientPhone(contact?.phone ?? '');
    setCustomMessage(
      buildInvoiceShareMessage({
        invoice,
        settings: state.settings,
        contact,
        linkedVoucher,
        link: buildInvoiceShareLink(invoice, state.settings),
      })
    );
    setCopiedKey(null);
    setModalSection('print');
  }, [
    invoice,
    contact,
    linkedVoucher,
    defaultCashierPrinter,
    printSettings.defaultTemplate,
    printSettings.defaultActionMode,
    sharingSettings.enabled,
    sharedView,
    state.settings,
  ]);

  if (!invoice) return null;

  const settlement = getInvoiceSettlementStatus(invoice);
  const isSale = invoice.type === 'sale';
  const enabledChannels = sharingSettings.enabled
    ? sharingSettings.channels.filter((c) => c.enabled)
    : [];

  const markCopied = (key: 'link' | 'message' | MessengerChannelId) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2200);
  };

  const handleCopyLink = async () => {
    const ok = await copyTextSafely(shareLink);
    if (ok) {
      markCopied('link');
      notify('لینک فاکتور در حافظه کپی شد.', 'success');
    } else {
      notify('امکان کپی خودکار وجود نداشت؛ لینک را به‌صورت دستی کپی کنید.', 'error');
    }
  };

  const handleCopyMessage = async () => {
    const ok = await copyTextSafely(customMessage);
    if (ok) {
      markCopied('message');
      notify('متن و لینک فاکتور کپی شد.', 'success');
    } else {
      notify('خطا در کپی متن فاکتور.', 'error');
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${state.settings.storeName} — فاکتور ${invoice.invoiceNumber}`,
          text: customMessage,
          url: shareLink,
        });
        notify('پنجره اشتراک‌گذاری سیستم باز شد.', 'success');
      } catch {
        // User cancelled native share sheet
      }
    } else {
      await handleCopyMessage();
    }
  };

  const handleChannelClick = async (channel: MessengerChannelConfig) => {
    await copyTextSafely(customMessage);
    markCopied(channel.id);
    const meta = buildMessengerActionLink({
      channel,
      message: customMessage,
      link: shareLink,
      phone: recipientPhone,
    });
    if (meta.copyFirst) {
      notify(
        `متن و لینک فاکتور کپی شد؛ پس از باز شدن ${channel.label} آن را برای مشتری ارسال (Paste) کنید.`,
        'info'
      );
    } else {
      notify(`در حال باز کردن ${channel.label} با متن آماده فاکتور...`, 'success');
    }
  };

  const handlePrintNow = async () => {
    const fallbackPaper =
      selectedTemplate === 'roll_80mm'
        ? printSettings.rollWidthMm <= 60
          ? 'roll_58mm'
          : 'roll_80mm'
        : selectedTemplate;
    const res = await dispatchPrintJob({
      elementId: 'printable-invoice',
      printer: activePrinter,
      fallbackPaperSize: fallbackPaper,
      station: 'cashier',
      copies: cashierAssignment.copies,
      title: `فاکتور ${invoice.invoiceNumber}`,
      payload: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        template: selectedTemplate,
      },
    });
    notify(
      res.message,
      res.status === 'bridge_sent'
        ? 'success'
        : res.status === 'bridge_failed_fallback'
          ? 'error'
          : 'info'
    );
  };

  const handlePrintAndSend = async () => {
    await copyTextSafely(customMessage);
    markCopied('message');
    await handlePrintNow();
  };

  const handleExportExcel = () => {
    exportInvoiceToExcel(invoice, state.settings, contact);
    notify('فایل اکسل فاکتور دانلود شد.', 'success');
  };

  const canShare = sharingSettings.enabled && !sharedView;

  return (
    <Modal
      open={Boolean(invoice)}
      onClose={onClose}
      title={`${isSale ? 'چاپ و ارسال فاکتور فروش' : 'چاپ و ارسال فاکتور خرید'} — ${invoice.invoiceNumber}`}
      size="2xl"
    >
      <div className="space-y-4">
        {!sharedView && (
          <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setModalSection('print')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  modalSection === 'print'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>نمای چاپ و ارسال</span>
              </button>
              <button
                type="button"
                onClick={() => setModalSection('attachments')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors tabular-nums ${
                  modalSection === 'attachments'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Paperclip className="w-3.5 h-3.5" />
                <span>
                  پیوست‌ها ({toPersianDigits((state.invoices.find((i) => i.id === invoice.id)?.attachments ?? invoice.attachments ?? []).length)})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setModalSection('audit')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors tabular-nums ${
                  modalSection === 'audit'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>
                  تاریخچه تغییرات ({toPersianDigits((state.invoices.find((i) => i.id === invoice.id)?.auditHistory ?? invoice.auditHistory ?? []).length)})
                </span>
              </button>
            </div>
            {onEditInvoice && (
              <button
                type="button"
                onClick={() => {
                  const fresh = state.invoices.find((i) => i.id === invoice.id) ?? invoice;
                  onClose();
                  onEditInvoice(fresh);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors"
              >
                <PencilLine className="w-3.5 h-3.5" />
                <span>ویرایش فاکتور</span>
              </button>
            )}
          </div>
        )}

        {!sharedView && modalSection === 'attachments' ? (
          <AttachmentManager
            attachments={
              state.invoices.find((i) => i.id === invoice.id)?.attachments ??
              invoice.attachments ??
              []
            }
            onChange={(next) => updateInvoiceAttachments(invoice.id, next)}
            title="پیوست‌های تصویری و فایلی فاکتور"
          />
        ) : !sharedView && modalSection === 'audit' ? (
          <InvoiceAuditTimeline
            entries={
              state.invoices.find((i) => i.id === invoice.id)?.auditHistory ??
              invoice.auditHistory ??
              []
            }
          />
        ) : (
        <>
        {/* Top Controls: Print Template + Action Mode */}
        <div className="no-print bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Template Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5 ml-1">
              <FileText className="w-3.5 h-3.5 text-teal-700" />
              قالب چاپی:
            </span>
            <div className="inline-flex items-center gap-1 bg-white p-1 rounded-lg border border-slate-200">
              {(['roll_80mm', 'a5', 'a4'] as InvoicePrintTemplate[]).map((tpl) => {
                const active = selectedTemplate === tpl;
                return (
                  <button
                    key={tpl}
                    type="button"
                    onClick={() => setSelectedTemplate(tpl)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-teal-700 text-white font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {PRINT_TEMPLATE_META[tpl].shortLabel}
                  </button>
                );
              })}
            </div>
            <span className="text-[11px] text-slate-500 hidden xl:inline tabular-nums">
              {PRINT_TEMPLATE_META[selectedTemplate].dimensions}
            </span>
          </div>

          {/* Cashier Printer Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5">
              <Printer className="w-3.5 h-3.5 text-teal-700" />
              پرینتر:
            </span>
            <select
              value={selectedPrinterId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedPrinterId(nextId);
                const found = printerSettings.printers.find((p) => p.id === nextId);
                if (found) {
                  setSelectedTemplate(paperSizeToPrintTemplate(found.paperSize));
                }
              }}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg max-w-[230px]"
            >
              <option value="">پرینتر پیش‌فرض سیستم</option>
              {printerSettings.printers
                .filter((p) => p.isActive)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({PRINTER_PAPER_META[p.paperSize].shortLabel} · {formatPrinterEndpoint(p)})
                  </option>
                ))}
            </select>
          </div>

          {/* Action Mode Selector */}
          {canShare && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5 ml-1">
                <Send className="w-3.5 h-3.5 text-teal-700" />
                حالت:
              </span>
              <div className="inline-flex items-center gap-1 bg-white p-1 rounded-lg border border-slate-200">
                {(['print_only', 'send_only', 'print_and_send'] as InvoiceActionMode[]).map(
                  (mode) => {
                    const active = actionMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setActionMode(mode)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-slate-900 text-white font-semibold'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        {ACTION_MODE_META[mode].label}
                      </button>
                    );
                  }
                )}
              </div>
            </div>
          )}
        </div>

        {/* Main Workspace Area */}
        <div
          className={
            actionMode === 'print_and_send' && canShare
              ? 'grid grid-cols-1 xl:grid-cols-12 gap-4 items-start'
              : 'block'
          }
        >
          {/* Printable Invoice Preview */}
          {actionMode !== 'send_only' && (
            <div
              className={`${
                actionMode === 'print_and_send' && canShare ? 'xl:col-span-7' : 'w-full'
              } bg-slate-100/70 border border-slate-200 rounded-xl p-3 sm:p-4 overflow-x-auto`}
            >
              <PrintableInvoiceSheet
                invoice={invoice}
                settings={state.settings}
                printSettings={printSettings}
                template={selectedTemplate}
                contact={contact}
                linkedVoucher={linkedVoucher}
                shareLink={sharingSettings.enabled ? shareLink : undefined}
              />
            </div>
          )}

          {/* Share Link & Messengers Panel */}
          {canShare && actionMode !== 'print_only' && (
            <div
              className={`${
                actionMode === 'print_and_send' ? 'xl:col-span-5' : 'max-w-2xl mx-auto'
              } no-print bg-white border border-slate-200 rounded-xl p-4 space-y-4`}
            >
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-teal-700" />
                    <span>ارسال لینک فاکتور به پیام‌رسان‌ها</span>
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    لینک و متن آماده فاکتور را در بله، تلگرام یا پیام‌رسان‌های داخلی ارسال کنید.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleNativeShare}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shrink-0"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>اشتراک</span>
                </button>
              </div>

              {/* Share URL Box */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  لینک مستقیم فاکتور
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    dir="ltr"
                    value={shareLink}
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors shrink-0"
                  >
                    {copiedKey === 'link' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'link' ? 'کپی شد' : 'کپی لینک'}</span>
                  </button>
                </div>
              </div>

              {/* Recipient Phone */}
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                  <span>شماره همراه گیرنده (برای پیامک و واتساپ)</span>
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={recipientPhone}
                  onChange={(e) => setRecipientPhone(e.target.value)}
                  placeholder="09123456789"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              {/* Editable Message Preview */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                    <span>متن ارسالی همراه لینک</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleCopyMessage}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:text-teal-800"
                  >
                    {copiedKey === 'message' ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedKey === 'message' ? 'کپی شد' : 'کپی کل متن'}</span>
                  </button>
                </div>
                <textarea
                  rows={5}
                  value={customMessage}
                  onChange={(e) => setCustomMessage(e.target.value)}
                  className="w-full px-3 py-2 text-xs leading-5 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              {/* Messenger Buttons Grid */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  انتخاب سامانه / پیام‌رسان ({toPersianDigits(enabledChannels.length)} فعال)
                </div>
                {enabledChannels.length === 0 ? (
                  <div className="p-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg">
                    هیچ پیام‌رسانی فعال نیست. از بخش «تنظیمات نرم‌افزار ← ارسال لینک و پیام‌رسان‌ها» سامانه‌های دلخواه را فعال کنید.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {enabledChannels.map((channel) => {
                      const action = buildMessengerActionLink({
                        channel,
                        message: customMessage,
                        link: shareLink,
                        phone: recipientPhone,
                      });
                      const wasClicked = copiedKey === channel.id;
                      return (
                        <a
                          key={channel.id}
                          href={action.href}
                          target={action.external ? '_blank' : undefined}
                          rel={action.external ? 'noopener noreferrer' : undefined}
                          onClick={() => handleChannelClick(channel)}
                          className={`flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-semibold rounded-lg border transition-colors ${CHANNEL_BADGE_STYLES[channel.id]}`}
                        >
                          <span className="truncate">{channel.label}</span>
                          {wasClicked ? (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-70" />
                          )}
                        </a>
                      );
                    })}
                  </div>
                )}
                <p className="text-[10px] text-slate-500 leading-4">
                  در تلگرام، واتساپ و پیامک متن به‌صورت خودکار وارد می‌شود. در بله، ایتا، روبیکا و سروش‌پلاس همزمان با باز شدن برنامه، متن و لینک در حافظه کپی می‌شوند تا سریع ارسال کنید.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Action Buttons Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 no-print">
          <div className="flex flex-wrap items-center gap-2">
            {linkedVoucher && !sharedView && (
              <button
                type="button"
                onClick={() => setPreviewVoucher(linkedVoucher)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors"
              >
                <BookOpen className="w-4 h-4" />
                <span>مشاهده سند حسابداری ({linkedVoucher.voucherNumber})</span>
              </button>
            )}
            {settlement.remaining > 0 && onSettleRemaining && !sharedView && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSettleRemaining(
                    invoice.contactId,
                    isSale ? 'receipt' : 'payment',
                    settlement.remaining
                  );
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors"
              >
                <Banknote className="w-4 h-4" />
                <span>
                  {isSale ? 'ثبت سند دریافت مانده فاکتور' : 'ثبت سند پرداخت مانده فاکتور'}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>خروجی اکسل</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              بستن
            </button>

            {actionMode === 'send_only' && canShare ? (
              <button
                type="button"
                onClick={handleCopyMessage}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                <Copy className="w-4 h-4" />
                <span>کپی متن و لینک فاکتور</span>
              </button>
            ) : actionMode === 'print_and_send' && canShare ? (
              <>
                <button
                  type="button"
                  onClick={() => void handlePrintNow()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  <Printer className="w-4 h-4" />
                  <span>فقط چاپ</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrintAndSend()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                >
                  <Printer className="w-4 h-4" />
                  <span>چاپ ({PRINT_TEMPLATE_META[selectedTemplate].shortLabel}) و کپی لینک</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void handlePrintNow()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>
                  {activePrinter
                    ? `چاپ در ${activePrinter.name}`
                    : `چاپ فاکتور (${PRINT_TEMPLATE_META[selectedTemplate].shortLabel})`}
                </span>
              </button>
            )}
          </div>
        </div>
        </>
        )}
      </div>

      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
      />
    </Modal>
  );
};
