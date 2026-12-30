import React, { useMemo, useState } from 'react';
import { BookOpenCheck, Check, Eye, RotateCcw, Save } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type { AccountingCodingRule, AccountingCodingSettings } from '../types/store';
import {
  CODING_CATEGORY_LABELS,
  DEFAULT_ACCOUNTING_CODING_RULES,
  renderCodingDescription,
  resolveAccountingCodingSettings,
} from '../utils/accountingCoding';
import { formatToman } from '../utils/format';

export const VoucherCodingSettingsView: React.FC = () => {
  const { state, updateSettings, notify } = useStore();
  const [draft, setDraft] = useState<AccountingCodingSettings>(() =>
    resolveAccountingCodingSettings(state.settings)
  );
  const [categoryFilter, setCategoryFilter] = useState<'all' | AccountingCodingRule['category']>('all');
  const [previewOp, setPreviewOp] = useState<AccountingCodingRule['operation']>('sale');

  const sortedAccounts = useMemo(
    () => [...state.accounts].sort((a, b) => a.code.localeCompare(b.code)),
    [state.accounts]
  );

  const visibleRules = useMemo(
    () =>
      categoryFilter === 'all'
        ? draft.rules
        : draft.rules.filter((r) => r.category === categoryFilter),
    [draft.rules, categoryFilter]
  );

  const updateRule = (
    operation: AccountingCodingRule['operation'],
    patch: Partial<AccountingCodingRule>
  ) => {
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.map((r) => (r.operation === operation ? { ...r, ...patch } : r)),
    }));
  };

  const savedSnapshotJson = useMemo(
    () => JSON.stringify(resolveAccountingCodingSettings(state.settings)),
    [state.settings]
  );
  const currentDraftJson = useMemo(() => JSON.stringify(draft), [draft]);

  const { clearSavedDraft: clearVoucherCodingDraft } = useFormCrashDraft<AccountingCodingSettings>({
    formId: 'voucher_coding_settings_form',
    view: 'voucher_coding',
    label: 'تنظیمات اتصال کدینگ اسناد',
    summary: 'تغییرات ذخیره‌نشده قواعد صدور سند',
    isDirty: currentDraftJson !== savedSnapshotJson,
    data: draft,
    onRestore: (d) => {
      if (d && Array.isArray(d.rules)) setDraft(d);
    },
  });

  const handleSave = () => {
    updateSettings({ accountingCodingConfig: draft });
    clearVoucherCodingDraft();
    notify('تنظیمات اتصال کدینگ به عملیات و صدور خودکار سند ذخیره شد.');
  };

  const handleReset = () => {
    setDraft({
      autoPostInvoices: true,
      autoPostTreasury: true,
      autoPostInventory: true,
      autoPostProduction: true,
      rules: DEFAULT_ACCOUNTING_CODING_RULES.map((r) => ({ ...r })),
    });
    notify('قوانین کدینگ اسناد به حالت استاندارد بازنشانی شد (برای ثبت نهایی ذخیره را بزنید).', 'info');
  };

  const previewRule = draft.rules.find((r) => r.operation === previewOp) ?? draft.rules[0];
  const debitAcc = state.accounts.find((a) => a.code === previewRule.debitAccountCode);
  const creditAcc = state.accounts.find((a) => a.code === previewRule.creditAccountCode);
  const sampleAmount = 1_500_000;

  return (
    <div className="space-y-5">
      {/* Header & Global Automation Switches */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <BookOpenCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                تنظیمات سند حسابداری و اتصال کدینگ به عملیات
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                هر عملیات (فروش، خرید، دریافت/پرداخت، چک، حواله انبار، انبارگردانی و تولید) را به حساب بدهکار و بستانکار متصل کنید تا سند و حواله خودکار صادر شود.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>بازنشانی استاندارد</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>ذخیره تنظیمات کدینگ</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
          {(
            [
              ['autoPostInvoices', 'صدور خودکار سند فاکتورها', 'فروش، خرید و برگشتی'],
              ['autoPostTreasury', 'صدور خودکار سند خزانه‌داری', 'دریافت، پرداخت و چک'],
              ['autoPostInventory', 'صدور خودکار سند حواله‌های انبار', 'ورود، خروج، ضایعات و تعدیل'],
              ['autoPostProduction', 'صدور خودکار سند تولید', 'مصرف مواد و محصول ساخته شده'],
            ] as const
          ).map(([key, label, sub]) => {
            const active = draft[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, [key]: !prev[key] }))}
                className={`text-right p-3 rounded-lg border transition-colors flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-teal-50/70 border-teal-300 text-teal-900'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">{label}</div>
                  <div className="text-[11px] opacity-75 mt-0.5 truncate">{sub}</div>
                </div>
                <span
                  className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                    active ? 'bg-teal-700 text-white' : 'bg-white border border-slate-300 text-transparent'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Category Filter */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto w-fit max-w-full">
        {(
          [
            ['all', 'همه عملیات'],
            ['sales_purchase', 'خرید و فروش'],
            ['treasury', 'خزانه‌داری و چک'],
            ['inventory', 'انبار و انبارگردانی'],
            ['production', 'تولیدی و صنعتی'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setCategoryFilter(id)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              categoryFilter === id
                ? 'bg-white text-teal-800 font-semibold shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Rules Mapping Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-3 whitespace-nowrap">عملیات</th>
                <th className="py-3 px-3 whitespace-nowrap">دسته</th>
                <th className="py-3 px-3 whitespace-nowrap">سند حسابداری خودکار</th>
                <th className="py-3 px-3 whitespace-nowrap">حواله انبار خودکار</th>
                <th className="py-3 px-3 min-w-[185px]">حساب بدهکار</th>
                <th className="py-3 px-3 min-w-[185px]">حساب بستانکار</th>
                <th className="py-3 px-3 min-w-[220px]">الگوی شرح آرتیکل</th>
                <th className="py-3 px-3 text-center whitespace-nowrap">پیش‌نمایش</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {visibleRules.map((rule) => (
                <tr key={rule.operation} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                    {rule.label}
                  </td>
                  <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                    {CODING_CATEGORY_LABELS[rule.category]}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        updateRule(rule.operation, { autoCreateVoucher: !rule.autoCreateVoucher })
                      }
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                        rule.autoCreateVoucher
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-slate-100 text-slate-500 border-slate-200'
                      }`}
                    >
                      {rule.autoCreateVoucher ? 'فعال' : 'غیرفعال'}
                    </button>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {rule.autoCreateInventoryVoucher !== undefined ? (
                      <button
                        type="button"
                        onClick={() =>
                          updateRule(rule.operation, {
                            autoCreateInventoryVoucher: !rule.autoCreateInventoryVoucher,
                          })
                        }
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                          rule.autoCreateInventoryVoucher
                            ? 'bg-teal-50 text-teal-800 border-teal-200'
                            : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}
                      >
                        {rule.autoCreateInventoryVoucher ? 'فعال' : 'غیرفعال'}
                      </button>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    <select
                      value={rule.debitAccountCode}
                      onChange={(e) =>
                        updateRule(rule.operation, { debitAccountCode: e.target.value })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:border-teal-700 focus:outline-none tabular-nums"
                    >
                      {sortedAccounts.map((acc) => (
                        <option key={acc.id} value={acc.code}>
                          {acc.code} — {acc.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 px-3">
                    <select
                      value={rule.creditAccountCode}
                      onChange={(e) =>
                        updateRule(rule.operation, { creditAccountCode: e.target.value })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:border-teal-700 focus:outline-none tabular-nums"
                    >
                      {sortedAccounts.map((acc) => (
                        <option key={acc.id} value={acc.code}>
                          {acc.code} — {acc.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 px-3">
                    <input
                      type="text"
                      value={rule.descriptionTemplate}
                      onChange={(e) =>
                        updateRule(rule.operation, { descriptionTemplate: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:border-teal-700 focus:outline-none"
                    />
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <button
                      type="button"
                      onClick={() => setPreviewOp(rule.operation)}
                      className={`p-1.5 rounded-md transition-colors ${
                        previewOp === rule.operation
                          ? 'bg-teal-700 text-white'
                          : 'text-slate-500 hover:bg-slate-100 hover:text-teal-700'
                      }`}
                      title="پیش‌نمایش سند خودکار"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500">
          متغیرهای مجاز در الگوی شرح: <code className="font-mono text-teal-800">{'{ref}'}</code> شماره فاکتور/حواله ·{' '}
          <code className="font-mono text-teal-800">{'{contact}'}</code> نام طرف حساب ·{' '}
          <code className="font-mono text-teal-800">{'{warehouse}'}</code> نام انبار
        </div>
      </div>

      {/* Live Balanced Voucher Preview */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              پیش‌نمایش نمونه سند حسابداری: {previewRule.label}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              این سند بر اساس کدینگ فعلی به‌صورت خودکار و تراز تولید می‌شود (مبلغ نمونه: {formatToman(sampleAmount)})
            </p>
          </div>
          <span className="text-xs font-semibold text-emerald-700">تراز</span>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-right">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3 whitespace-nowrap">کد حساب</th>
                <th className="py-2.5 px-3">عنوان حساب</th>
                <th className="py-2.5 px-3">شرح آرتیکل</th>
                <th className="py-2.5 px-3 text-left whitespace-nowrap">بدهکار</th>
                <th className="py-2.5 px-3 text-left whitespace-nowrap">بستانکار</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              <tr>
                <td className="py-2.5 px-3 font-bold text-slate-900">{previewRule.debitAccountCode}</td>
                <td className="py-2.5 px-3 font-medium text-slate-800">
                  {debitAcc?.name ?? 'حساب تعریف‌نشده در کدینگ'}
                </td>
                <td className="py-2.5 px-3 text-slate-600">
                  {renderCodingDescription(previewRule.descriptionTemplate, {
                    ref: '۱۰۰۱',
                    contact: 'فروشگاه نمونه',
                    warehouse: 'انبار مرکزی',
                  })}
                </td>
                <td className="py-2.5 px-3 text-left font-bold text-emerald-700">
                  {formatToman(sampleAmount)}
                </td>
                <td className="py-2.5 px-3 text-left text-slate-400">۰</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-bold text-slate-900">{previewRule.creditAccountCode}</td>
                <td className="py-2.5 px-3 font-medium text-slate-800">
                  {creditAcc?.name ?? 'حساب تعریف‌نشده در کدینگ'}
                </td>
                <td className="py-2.5 px-3 text-slate-600">
                  {renderCodingDescription(previewRule.descriptionTemplate, {
                    ref: '۱۰۰۱',
                    contact: 'فروشگاه نمونه',
                    warehouse: 'انبار مرکزی',
                  })}
                </td>
                <td className="py-2.5 px-3 text-left text-slate-400">۰</td>
                <td className="py-2.5 px-3 text-left font-bold text-rose-700">
                  {formatToman(sampleAmount)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
