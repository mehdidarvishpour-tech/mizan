import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Database,
  Download,
  Plus,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import { formatJalaliDate, formatToman, toPersianDigits } from '../utils/format';
import { loadSecondaryDbState } from '../utils/secondaryDb';
import { serializeStoreSqlBackup } from '../utils/backupDestinations';

export const SecondaryDatabaseView: React.FC = () => {
  const {
    state,
    activeDbId,
    activeDbMeta,
    secondaryDbs,
    switchToDatabase,
    createSecondaryDb,
    deleteSecondaryDb,
    transferToSecondaryDb,
    notify,
  } = useStore();

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPurpose, setNewPurpose] = useState<'tax' | 'audit' | 'sandbox'>('tax');
  const [newMode, setNewMode] = useState<'structure_only' | 'full_clone'>('structure_only');

  const [transferTargetId, setTransferTargetId] = useState('');
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const secondaryDraftPayload = useMemo(
    () => ({ newName, newDesc, newPurpose, newMode }),
    [newName, newDesc, newPurpose, newMode]
  );

  const { clearSavedDraft: clearSecondaryDraft } = useFormCrashDraft<typeof secondaryDraftPayload>({
    formId: 'secondary_db_create_form',
    view: 'secondary_db',
    label: 'فرم ایجاد بانک اطلاعاتی دوم',
    summary: newName.trim() || undefined,
    isDirty: newName.trim().length > 0 || newDesc.trim().length > 0,
    data: secondaryDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setNewName(d.newName || '');
      setNewDesc(d.newDesc || '');
      if (d.newPurpose) setNewPurpose(d.newPurpose);
      if (d.newMode) setNewMode(d.newMode);
    },
  });

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      notify('نام بانک دوم را وارد کنید.', 'error');
      return;
    }
    const created = createSecondaryDb({
      name: newName.trim(),
      description: newDesc.trim(),
      purpose: newPurpose,
      mode: newMode,
    });
    clearSecondaryDraft();
    setNewName('');
    setNewDesc('');
    setTransferTargetId(created.id);
  };

  const handleExportSecondarySql = (id: string, name: string) => {
    const dbState = loadSecondaryDbState(id);
    if (!dbState) {
      notify('خواندن اطلاعات بانک دوم ناموفق بود.', 'error');
      return;
    }
    const backup = serializeStoreSqlBackup(dbState);
    const blob = new Blob([backup.sql], { type: 'application/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mizan-secondary-${name.replace(/\s+/g, '_')}.sql`;
    a.click();
    URL.revokeObjectURL(url);
    notify(`فایل پشتیبان SQL برای «${name}» دانلود شد.`);
  };

  const toggleInvoice = (id: string) => {
    setSelectedInvoiceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleTransfer = () => {
    const targetId = transferTargetId || secondaryDbs[0]?.id;
    if (!targetId) {
      notify('ابتدا یک بانک دوم ایجاد کنید.', 'error');
      return;
    }
    if (selectedInvoiceIds.length === 0) {
      notify('حداقل یک فاکتور برای انتقال به بانک دوم انتخاب کنید.', 'info');
      return;
    }
    const res = transferToSecondaryDb({
      targetDbId: targetId,
      invoiceIds: selectedInvoiceIds,
      includeRelatedProductsAndContacts: true,
    });
    if (res.ok) {
      setSelectedInvoiceIds([]);
    }
  };

  const PURPOSE_LABELS: Record<'tax' | 'audit' | 'sandbox', string> = {
    tax: 'امور مالیاتی و اظهارنامه',
    audit: 'حسابرسی و اصلاحات',
    sandbox: 'آزمایشی / بررسی سناریو',
  };

  return (
    <div className="space-y-6">
      {/* Active database banner */}
      <div
        className={`rounded-2xl border p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          activeDbId === 'main'
            ? 'bg-white border-slate-200'
            : 'bg-amber-50 border-amber-300'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              activeDbId === 'main'
                ? 'bg-teal-700 text-white'
                : 'bg-amber-600 text-white'
            }`}
          >
            {activeDbId === 'main' ? (
              <Database className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              {activeDbId === 'main'
                ? 'بانک فعال فعلی: بانک اطلاعاتی اصلی'
                : `بانک فعال فعلی: بانک دوم «${activeDbMeta?.name ?? activeDbId}»`}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              {activeDbId === 'main'
                ? 'در این بخش می‌توانید یک یا چند بانک دوم ایزوله برای امور مالیاتی، اصلاح اسناد و گزارش‌گیری بسازید بدون اینکه کوچک‌ترین تغییری روی بانک اطلاعاتی اصلی ایجاد شود.'
                : 'تمام ویرایش‌ها و اصلاحات مالیاتی هم‌اکنون فقط روی این بانک دوم ذخیره می‌شوند و همگام‌سازی با بانک اصلی و سرور SQL متوقف است.'}
            </p>
          </div>
        </div>
        {activeDbId !== 'main' && (
          <button
            type="button"
            onClick={() => switchToDatabase('main')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shrink-0"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>بازگشت به بانک اصلی</span>
          </button>
        )}
      </div>

      {/* Create New Secondary Database */}
      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
          <Plus className="w-4 h-4 text-teal-700" />
          <h3 className="text-sm font-bold text-slate-900">ایجاد بانک دوم جدید</h3>
        </div>
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-700">نام بانک دوم</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="مثلاً: بانک مالیاتی ۱۴۰۵"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-700">کاربری</label>
            <select
              value={newPurpose}
              onChange={(e) => setNewPurpose(e.target.value as 'tax' | 'audit' | 'sandbox')}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="tax">امور مالیاتی و اظهارنامه</option>
              <option value="audit">حسابرسی و اصلاحات</option>
              <option value="sandbox">آزمایشی / بررسی سناریو</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-700">حالت ایجاد</label>
            <select
              value={newMode}
              onChange={(e) => setNewMode(e.target.value as 'structure_only' | 'full_clone')}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="structure_only">ساختار پایه (کدینگ، کالا و اشخاص — بدون اسناد)</option>
              <option value="full_clone">کپی کامل تمام اسناد و عملیات بانک اصلی</option>
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
          >
            <Plus className="w-4 h-4" />
            <span>ساخت بانک دوم</span>
          </button>
          <div className="lg:col-span-4 space-y-1">
            <label className="text-[11px] font-semibold text-slate-700">توضیحات (اختیاری)</label>
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="هدف ایجاد این بانک و دوره مالیاتی مربوطه..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </form>

      {/* Secondary Databases List */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-900">
            فهرست بانک‌های دوم ({toPersianDigits(secondaryDbs.length)})
          </h3>
        </div>
        {secondaryDbs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            هنوز هیچ بانک دومی ایجاد نشده است. از فرم بالا یک بانک مالیاتی جدید بسازید.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {secondaryDbs.map((db) => {
              const isActive = activeDbId === db.id;
              return (
                <div
                  key={db.id}
                  className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                    isActive ? 'bg-amber-50/70' : 'hover:bg-slate-50/60'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{db.name}</span>
                      <span className="px-2 py-0.5 text-[10px] font-semibold rounded border border-slate-200 bg-slate-100 text-slate-700">
                        {PURPOSE_LABELS[db.purpose]}
                      </span>
                      {isActive && (
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-600 text-white">
                          فعال
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                      <span>{toPersianDigits(db.invoiceCount)} فاکتور</span>
                      <span>{toPersianDigits(db.voucherCount)} سند حسابداری</span>
                      <span>{toPersianDigits(db.transactionCount)} تراکنش</span>
                      <span>ایجاد: {formatJalaliDate(db.createdAt.slice(0, 10))}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => switchToDatabase(db.id)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
                      >
                        ورود به این بانک
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleExportSecondarySql(db.id, db.name)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>خروجی SQL</span>
                    </button>
                    {confirmDeleteId === db.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            deleteSecondaryDb(db.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-bold text-white bg-rose-600 rounded-lg"
                        >
                          تأیید حذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1.5 text-[11px] text-slate-600 bg-slate-100 rounded-lg"
                        >
                          انصراف
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(db.id)}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                        title="حذف بانک دوم"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Transfer selected operations from Main DB into Secondary DB */}
      {activeDbId === 'main' && secondaryDbs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-teal-700" />
              <h3 className="text-sm font-bold text-slate-900">
                انتقال (کپی) انتخابی اسناد و فاکتورها از بانک اصلی به بانک دوم
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={transferTargetId || secondaryDbs[0]?.id || ''}
                onChange={(e) => setTransferTargetId(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                {secondaryDbs.map((db) => (
                  <option key={db.id} value={db.id}>
                    مقصد: {db.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={selectedInvoiceIds.length === 0}
                onClick={handleTransfer}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>کپی {toPersianDigits(selectedInvoiceIds.length)} فاکتور به بانک دوم</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-right border-collapse text-xs min-w-[650px]">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="p-2.5 w-10 text-center">انتخاب</th>
                  <th className="p-2.5">شماره فاکتور</th>
                  <th className="p-2.5">نوع</th>
                  <th className="p-2.5">تاریخ</th>
                  <th className="p-2.5">طرف‌حساب</th>
                  <th className="p-2.5">مبلغ کل</th>
                  <th className="p-2.5">مالیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.invoices.slice(0, 80).map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70">
                    <td className="p-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={selectedInvoiceIds.includes(inv.id)}
                        onChange={() => toggleInvoice(inv.id)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                    </td>
                    <td className="p-2.5 font-mono font-semibold text-slate-900">
                      {inv.invoiceNumber}
                    </td>
                    <td className="p-2.5">{inv.type === 'sale' ? 'فروش' : 'خرید'}</td>
                    <td className="p-2.5 tabular-nums">{formatJalaliDate(inv.date)}</td>
                    <td className="p-2.5">{inv.contactName}</td>
                    <td className="p-2.5 tabular-nums font-semibold">{formatToman(inv.totalAmount)}</td>
                    <td className="p-2.5 tabular-nums text-slate-600">{formatToman(inv.taxAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500">
            با انتقال هر فاکتور، سند حسابداری مرتبط، رسید/حواله انبار، تراکنش‌های تسویه، برگشتی‌ها و اطلاعات کالا/طرف‌حساب مرتبط نیز به‌صورت خودکار و بدون تکراری شدن در بانک دوم کپی می‌شوند.
          </div>
        </div>
      )}
    </div>
  );
};
