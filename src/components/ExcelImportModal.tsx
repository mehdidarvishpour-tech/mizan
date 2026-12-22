import React, { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { Modal } from './Modal';
import {
  downloadAccountsTemplate,
  downloadChecksTemplate,
  downloadContactsTemplate,
  downloadProductsTemplate,
  downloadWarehousesTemplate,
  parseAccountsExcel,
  parseChecksExcel,
  parseContactsExcel,
  parseProductsExcel,
  parseWarehousesExcel,
  type ParsedAccountRow,
  type ParsedCheckRow,
  type ParsedContactRow,
  type ParsedProductRow,
  type ParsedWarehouseRow,
} from '../utils/excelImport';
import { formatJalaliDate, formatToman, getRoleLabel, toPersianDigits } from '../utils/format';
import { useStore } from '../context/StoreContext';
import { CHECK_TYPE_LABELS, getCheckStatusLabel } from './ChecksView';

export type ImportEntityType = 'contacts' | 'products' | 'accounts' | 'warehouses' | 'checks';

const ENTITY_META: Record<
  ImportEntityType,
  {
    shortLabel: string;
    title: string;
    columnsHint: string;
    downloadTemplate: () => void;
  }
> = {
  products: {
    shortLabel: 'کالاها',
    title: 'ایمپورت اکسل کالاها و موجودی',
    columnsHint:
      'کد کالا · بارکد · نام کالا · دسته‌بندی · زیرگروه · واحد · واحد کل · نسبت تبدیل · انبار · لاین · قفسه · قیمت خرید · قیمت فروش · موجودی · حداقل موجودی · مالیات',
    downloadTemplate: downloadProductsTemplate,
  },
  contacts: {
    shortLabel: 'اشخاص',
    title: 'ایمپورت اکسل اشخاص (مشتریان و فروشندگان)',
    columnsHint:
      'نام · نقش (خریدار / فروشنده / هر دو) · شماره تماس · کد ملی · مانده اول دوره · نشانی · توضیحات',
    downloadTemplate: downloadContactsTemplate,
  },
  accounts: {
    shortLabel: 'کدینگ حسابداری',
    title: 'ایمپورت اکسل کدینگ حسابداری',
    columnsHint:
      'کد حساب · نام حساب · سطح (گروه / کل / معین / تفصیل سطح ۱ تا ۳) · کد والد · ماهیت (بدهکار / بستانکار / دوگانه) · توضیحات',
    downloadTemplate: downloadAccountsTemplate,
  },
  warehouses: {
    shortLabel: 'انبارها',
    title: 'ایمپورت اکسل انبارها',
    columnsHint: 'کد انبار · نام انبار · نوع انبار (اصلی / فروشگاه / شعبه / ضایعات / مجازی) · مسئول · تلفن · نشانی · فعال',
    downloadTemplate: downloadWarehousesTemplate,
  },
  checks: {
    shortLabel: 'چک‌ها',
    title: 'ایمپورت اکسل چک‌های دریافتی، پرداختی و بین راهی',
    columnsHint:
      'شماره چک · شناسه صیادی · نوع چک (دریافتی / پرداختی) · وضعیت (نزد صندوق / بین راهی / وصول‌شده / برگشتی) · نام بانک · شعبه · مبلغ · تاریخ صدور · سررسید · طرف حساب',
    downloadTemplate: downloadChecksTemplate,
  },
};

const LEVEL_LABELS: Record<string, string> = {
  group: 'گروه',
  general: 'کل',
  subsidiary: 'معین',
  detail1: 'تفصیل سطح ۱',
  detail2: 'تفصیل سطح ۲',
  detail3: 'تفصیل سطح ۳',
};

interface ExcelImportModalProps {
  open: boolean;
  onClose: () => void;
  entityType: ImportEntityType;
  allowEntitySwitch?: boolean;
  defaultIsOpening?: boolean;
}

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  open,
  onClose,
  entityType,
  allowEntitySwitch = false,
  defaultIsOpening = false,
}) => {
  const {
    importContactsBatch,
    importProductsBatch,
    importAccountsBatch,
    importWarehousesBatch,
    importChecksBatch,
  } = useStore();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [activeEntity, setActiveEntity] = useState<ImportEntityType>(entityType);
  const [fileName, setFileName] = useState('');
  const [duplicateMode, setDuplicateMode] = useState<'skip_existing' | 'update_existing'>(
    'update_existing'
  );
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState('');

  const [contactRows, setContactRows] = useState<ParsedContactRow[]>([]);
  const [productRows, setProductRows] = useState<ParsedProductRow[]>([]);
  const [accountRows, setAccountRows] = useState<ParsedAccountRow[]>([]);
  const [warehouseRows, setWarehouseRows] = useState<ParsedWarehouseRow[]>([]);
  const [checkRows, setCheckRows] = useState<ParsedCheckRow[]>([]);

  useEffect(() => {
    if (open) {
      setActiveEntity(entityType);
    }
  }, [open, entityType]);

  const resetState = () => {
    setFileName('');
    setError('');
    setContactRows([]);
    setProductRows([]);
    setAccountRows([]);
    setWarehouseRows([]);
    setCheckRows([]);
    setParsing(false);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleSwitchEntity = (next: ImportEntityType) => {
    if (next === activeEntity) return;
    resetState();
    setActiveEntity(next);
  };

  const handleFileSelected = async (file: File) => {
    resetState();
    setParsing(true);
    setFileName(file.name);
    try {
      let empty = false;
      if (activeEntity === 'contacts') {
        const parsed = await parseContactsExcel(file);
        empty = parsed.length === 0;
        setContactRows(parsed);
      } else if (activeEntity === 'products') {
        const parsed = await parseProductsExcel(file);
        empty = parsed.length === 0;
        setProductRows(parsed);
      } else if (activeEntity === 'accounts') {
        const parsed = await parseAccountsExcel(file);
        empty = parsed.length === 0;
        setAccountRows(parsed);
      } else if (activeEntity === 'warehouses') {
        const parsed = await parseWarehousesExcel(file);
        empty = parsed.length === 0;
        setWarehouseRows(parsed);
      } else {
        const parsed = await parseChecksExcel(file);
        empty = parsed.length === 0;
        setCheckRows(parsed);
      }
      if (empty) {
        setError('هیچ ردیف اطلاعاتی در شیت اول فایل اکسل یافت نشد.');
      }
    } catch {
      setError('خطا در خواندن فایل. لطفاً یک فایل اکسل معتبر (.xlsx / .xls / .csv) انتخاب کنید.');
    } finally {
      setParsing(false);
    }
  };

  const validContacts = contactRows.filter((r) => !r.error);
  const validProducts = productRows.filter((r) => !r.error);
  const validAccounts = accountRows.filter((r) => !r.error);
  const validWarehouses = warehouseRows.filter((r) => !r.error);
  const validChecks = checkRows.filter((r) => !r.error);

  const totalCount =
    activeEntity === 'contacts'
      ? contactRows.length
      : activeEntity === 'products'
        ? productRows.length
        : activeEntity === 'accounts'
          ? accountRows.length
          : activeEntity === 'warehouses'
            ? warehouseRows.length
            : checkRows.length;

  const validCount =
    activeEntity === 'contacts'
      ? validContacts.length
      : activeEntity === 'products'
        ? validProducts.length
        : activeEntity === 'accounts'
          ? validAccounts.length
          : activeEntity === 'warehouses'
            ? validWarehouses.length
            : validChecks.length;

  const invalidCount = totalCount - validCount;
  const meta = ENTITY_META[activeEntity];

  const handleConfirmImport = () => {
    if (validCount === 0) return;
    if (activeEntity === 'contacts') {
      importContactsBatch(validContacts.map((r) => r.data), duplicateMode);
    } else if (activeEntity === 'products') {
      importProductsBatch(validProducts.map((r) => r.data), duplicateMode);
    } else if (activeEntity === 'accounts') {
      importAccountsBatch(validAccounts.map((r) => r.data), duplicateMode);
    } else if (activeEntity === 'warehouses') {
      importWarehousesBatch(validWarehouses.map((r) => r.data), duplicateMode);
    } else {
      importChecksBatch(
        validChecks.map((r) => ({
          ...r.data,
          isOpening: defaultIsOpening ? true : r.data.isOpening,
        })),
        duplicateMode
      );
    }
    handleClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={meta.title}
      subtitle="فایل اکسل (.xlsx، .xls یا .csv) را انتخاب کنید تا پیش‌نمایش و اعتبارسنجی پیش از ثبت نهایی نمایش داده شود."
      size="xl"
    >
      <div className="space-y-5">
        {allowEntitySwitch && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(Object.keys(ENTITY_META) as ImportEntityType[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => handleSwitchEntity(key)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeEntity === key
                    ? 'bg-white text-teal-800 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {ENTITY_META[key].shortLabel}
              </button>
            ))}
          </div>
        )}

        {/* Template & Instructions Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
          <div className="text-xs text-slate-600 space-y-1">
            <div className="font-bold text-slate-800">ستون‌های پیشنهادی فایل اکسل:</div>
            <div className="leading-6">{meta.columnsHint}</div>
          </div>
          <button
            type="button"
            onClick={meta.downloadTemplate}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-white border border-teal-200 hover:bg-teal-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>دانلود فایل نمونه اکسل</span>
          </button>
        </div>

        {/* Upload Dropzone */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) handleFileSelected(f);
          }}
          className="border-2 border-dashed border-slate-300 hover:border-teal-600 rounded-xl p-6 text-center transition-colors bg-white"
        >
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFileSelected(f);
              e.target.value = '';
            }}
            className="hidden"
          />

          <div className="flex flex-col items-center gap-2">
            <FileSpreadsheet className="w-9 h-9 text-teal-700" />
            {fileName ? (
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <span>{fileName}</span>
                <button
                  type="button"
                  onClick={resetState}
                  className="p-0.5 text-slate-400 hover:text-red-700"
                  aria-label="حذف فایل"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <p className="text-sm font-medium text-slate-700">
                فایل اکسل {meta.shortLabel} را اینجا رها کنید یا از سیستم انتخاب نمایید
              </p>
            )}
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="mt-1 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>{fileName ? 'انتخاب فایل دیگر' : 'انتخاب فایل اکسل (.xlsx / .csv)'}</span>
            </button>
          </div>
        </div>

        {parsing && (
          <div className="text-xs text-slate-600 text-center py-2">
            در حال خواندن و بررسی ردیف‌های فایل اکسل...
          </div>
        )}

        {error && (
          <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}

        {/* Parsed Preview Section */}
        {totalCount > 0 && (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 tabular-nums flex items-center gap-2">
                <span>
                  مجموع ردیف‌ها: <strong>{toPersianDigits(totalCount)}</strong>
                </span>
                <span className="text-slate-300">·</span>
                <span className="text-emerald-700 font-semibold">
                  معتبر: {toPersianDigits(validCount)}
                </span>
                {invalidCount > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-red-700 font-semibold">
                      دارای خطا: {toPersianDigits(invalidCount)}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setDuplicateMode('update_existing')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    duplicateMode === 'update_existing'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  بروزرسانی موارد تکراری
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicateMode('skip_existing')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    duplicateMode === 'skip_existing'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  رد کردن موارد تکراری
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="max-h-64 overflow-auto">
                <table className="w-full text-xs text-right">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    {activeEntity === 'contacts' && (
                      <tr>
                        <th className="py-2 px-3">ردیف</th>
                        <th className="py-2 px-3">نام</th>
                        <th className="py-2 px-3">نقش</th>
                        <th className="py-2 px-3">شماره تماس</th>
                        <th className="py-2 px-3 text-left">مانده اول دوره</th>
                        <th className="py-2 px-3">وضعیت</th>
                      </tr>
                    )}
                    {activeEntity === 'products' && (
                      <tr>
                        <th className="py-2 px-3">ردیف</th>
                        <th className="py-2 px-3">کد کالا</th>
                        <th className="py-2 px-3">نام کالا</th>
                        <th className="py-2 px-3">دسته / واحد</th>
                        <th className="py-2 px-3 text-left">قیمت فروش</th>
                        <th className="py-2 px-3 text-center">موجودی</th>
                        <th className="py-2 px-3">وضعیت</th>
                      </tr>
                    )}
                    {activeEntity === 'accounts' && (
                      <tr>
                        <th className="py-2 px-3">ردیف</th>
                        <th className="py-2 px-3">کد حساب</th>
                        <th className="py-2 px-3">عنوان حساب</th>
                        <th className="py-2 px-3">سطح</th>
                        <th className="py-2 px-3">کد والد</th>
                        <th className="py-2 px-3">وضعیت</th>
                      </tr>
                    )}
                    {activeEntity === 'warehouses' && (
                      <tr>
                        <th className="py-2 px-3">ردیف</th>
                        <th className="py-2 px-3">کد انبار</th>
                        <th className="py-2 px-3">نام انبار</th>
                        <th className="py-2 px-3">مسئول</th>
                        <th className="py-2 px-3">تلفن</th>
                        <th className="py-2 px-3">وضعیت</th>
                      </tr>
                    )}
                    {activeEntity === 'checks' && (
                      <tr>
                        <th className="py-2 px-3">ردیف</th>
                        <th className="py-2 px-3">شماره چک</th>
                        <th className="py-2 px-3">نوع / وضعیت</th>
                        <th className="py-2 px-3">بانک / طرف‌حساب</th>
                        <th className="py-2 px-3">سررسید</th>
                        <th className="py-2 px-3 text-left">مبلغ</th>
                        <th className="py-2 px-3">اعتبارسنجی</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {activeEntity === 'contacts' &&
                      contactRows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber} className={r.error ? 'bg-red-50/60' : ''}>
                          <td className="py-2 px-3 tabular-nums text-slate-500">{toPersianDigits(r.rowNumber)}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">{r.data.name || '—'}</td>
                          <td className="py-2 px-3 text-slate-600">{getRoleLabel(r.data.role)}</td>
                          <td className="py-2 px-3 tabular-nums text-slate-600">{toPersianDigits(r.data.phone)}</td>
                          <td className="py-2 px-3 text-left tabular-nums text-slate-800">{formatToman(r.data.openingBalance)}</td>
                          <td className={`py-2 px-3 font-medium ${r.error ? 'text-red-700' : 'text-emerald-700'}`}>
                            {r.error ?? 'آماده ورود'}
                          </td>
                        </tr>
                      ))}

                    {activeEntity === 'products' &&
                      productRows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber} className={r.error ? 'bg-red-50/60' : ''}>
                          <td className="py-2 px-3 tabular-nums text-slate-500">{toPersianDigits(r.rowNumber)}</td>
                          <td className="py-2 px-3 tabular-nums text-slate-600">{r.data.sku || '(خودکار)'}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">{r.data.name || '—'}</td>
                          <td className="py-2 px-3 text-slate-600">{r.data.category} · {r.data.unit}</td>
                          <td className="py-2 px-3 text-left tabular-nums text-slate-800">{formatToman(r.data.salePrice)}</td>
                          <td className="py-2 px-3 text-center tabular-nums">{toPersianDigits(r.data.stock)}</td>
                          <td className={`py-2 px-3 font-medium ${r.error ? 'text-red-700' : 'text-emerald-700'}`}>
                            {r.error ?? 'آماده ورود'}
                          </td>
                        </tr>
                      ))}

                    {activeEntity === 'accounts' &&
                      accountRows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber} className={r.error ? 'bg-red-50/60' : ''}>
                          <td className="py-2 px-3 tabular-nums text-slate-500">{toPersianDigits(r.rowNumber)}</td>
                          <td className="py-2 px-3 tabular-nums font-semibold text-slate-900">{r.data.code || '—'}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">{r.data.name || '—'}</td>
                          <td className="py-2 px-3 text-slate-600">{LEVEL_LABELS[r.data.level] ?? r.data.level}</td>
                          <td className="py-2 px-3 tabular-nums text-slate-500">{r.data.parentCode || '—'}</td>
                          <td className={`py-2 px-3 font-medium ${r.error ? 'text-red-700' : 'text-emerald-700'}`}>
                            {r.error ?? 'آماده ورود'}
                          </td>
                        </tr>
                      ))}

                    {activeEntity === 'warehouses' &&
                      warehouseRows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber} className={r.error ? 'bg-red-50/60' : ''}>
                          <td className="py-2 px-3 tabular-nums text-slate-500">{toPersianDigits(r.rowNumber)}</td>
                          <td className="py-2 px-3 tabular-nums font-semibold text-slate-900">{r.data.code || '—'}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">{r.data.name || '—'}</td>
                          <td className="py-2 px-3 text-slate-600">{r.data.manager || '—'}</td>
                          <td className="py-2 px-3 tabular-nums text-slate-600">{r.data.phone || '—'}</td>
                          <td className={`py-2 px-3 font-medium ${r.error ? 'text-red-700' : 'text-emerald-700'}`}>
                            {r.error ?? 'آماده ورود'}
                          </td>
                        </tr>
                      ))}

                    {activeEntity === 'checks' &&
                      checkRows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber} className={r.error ? 'bg-red-50/60' : ''}>
                          <td className="py-2 px-3 tabular-nums text-slate-500">{toPersianDigits(r.rowNumber)}</td>
                          <td className="py-2 px-3 tabular-nums font-semibold text-slate-900">{toPersianDigits(r.data.serialNumber) || '—'}</td>
                          <td className="py-2 px-3 text-slate-700">
                            {CHECK_TYPE_LABELS[r.data.type]} · {getCheckStatusLabel(r.data.type, r.data.status)}
                          </td>
                          <td className="py-2 px-3 text-slate-700">{r.data.bankName} — {r.data.contactName}</td>
                          <td className="py-2 px-3 tabular-nums text-slate-600">{formatJalaliDate(r.data.dueDate)}</td>
                          <td className="py-2 px-3 text-left tabular-nums font-semibold text-slate-900">{formatToman(r.data.amount)}</td>
                          <td className={`py-2 px-3 font-medium ${r.error ? 'text-red-700' : 'text-emerald-700'}`}>
                            {r.error ?? 'آماده ورود'}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
          >
            انصراف
          </button>
          <button
            type="button"
            disabled={validCount === 0}
            onClick={handleConfirmImport}
            className="px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors"
          >
            تأیید و ایمپورت {validCount > 0 ? `(${toPersianDigits(validCount)} ردیف)` : ''}
          </button>
        </div>
      </div>
    </Modal>
  );
};
