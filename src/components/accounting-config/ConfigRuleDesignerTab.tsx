import React, { useState } from 'react';
import { CheckCircle2, Eye, FlaskConical, Plus, Save, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import {
  APPROVAL_LEVEL_LABELS,
  INVENTORY_METHOD_LABELS,
  MODULE_LABELS,
  type ConfigAccountDto,
  type ConfigApprovalLevel,
  type ConfigModule,
  type ConfigRuleInventoryMethod,
  type OperationRuleDto,
  type OperationRuleLineDto,
  type RulePreviewResult,
  type RuleValidationReport,
} from '../../utils/accountingConfigApi';
import { formatToman } from '../../utils/format';

interface Props {
  rule: OperationRuleDto;
  onChange: (next: OperationRuleDto) => void;
  accounts: ConfigAccountDto[];
  existingRules: OperationRuleDto[];
  mode: 'designer' | 'validation';
  onPreview: (vars: Record<string, number>) => Promise<RulePreviewResult | null>;
  onValidate: () => Promise<RuleValidationReport | null>;
  onSaveRule: () => Promise<void>;
  previewResult: RulePreviewResult | null;
  validationReport: RuleValidationReport | null;
  sqlConnected: boolean;
}

const AMOUNT_SOURCES = [
  ['goodsAmount', 'مبلغ کالا / خدمات'],
  ['discountAmount', 'مبلغ تخفیف'],
  ['freightAmount', 'هزینه حمل'],
  ['incidentalAmount', 'هزینه‌های جانبی'],
  ['vatAmount', 'مالیات و عوارض'],
  ['costOfGoodsSold', 'بهای تمام‌شده (COGS)'],
  ['totalAmount', 'مبلغ کل فاکتور'],
  ['amount', 'مبلغ عملیات (دریافت/پرداخت/انبار)'],
] as const;

export const ConfigRuleDesignerTab: React.FC<Props> = ({
  rule,
  onChange,
  accounts,
  mode,
  onPreview,
  onValidate,
  onSaveRule,
  previewResult,
  validationReport,
  sqlConnected,
}) => {
  const [sampleVars, setSampleVars] = useState<Record<string, number>>({
    goodsAmount: 1_000_000,
    discountAmount: 50_000,
    freightAmount: 80_000,
    incidentalAmount: 20_000,
    vatAmount: 95_000,
    costOfGoodsSold: 600_000,
    totalAmount: 1_045_000,
    amount: 750_000,
  });
  const [busy, setBusy] = useState(false);

  const sortedAccounts = [...accounts].sort((a, b) => a.code.localeCompare(b.code));

  const updateLine = (idx: number, patch: Partial<OperationRuleLineDto>) => {
    const nextLines = rule.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l));
    onChange({ ...rule, lines: nextLines });
  };

  const addLine = () => {
    const first = sortedAccounts[0]?.code ?? '111101';
    const second = sortedAccounts[1]?.code ?? '211101';
    onChange({
      ...rule,
      lines: [
        ...rule.lines,
        {
          lineOrder: rule.lines.length + 1,
          debitAccountCode: first,
          creditAccountCode: second,
          amountSource: 'goodsAmount',
          conditionExpr: 'goodsAmount > 0',
          formulaExpr: 'goodsAmount',
          descriptionTemplate: rule.title,
        },
      ],
    });
  };

  const removeLine = (idx: number) => {
    const filtered = rule.lines
      .filter((_, i) => i !== idx)
      .map((l, i) => ({ ...l, lineOrder: i + 1 }));
    onChange({ ...rule, lines: filtered });
  };

  const runPreview = async () => {
    setBusy(true);
    try {
      await onPreview(sampleVars);
    } finally {
      setBusy(false);
    }
  };

  const runValidate = async () => {
    setBusy(true);
    try {
      await onValidate();
    } finally {
      setBusy(false);
    }
  };

  const runSave = async () => {
    setBusy(true);
    try {
      await onSaveRule();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Metadata Form */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {mode === 'designer' ? 'طراح الگوی سند چندردیفی' : 'تست و اعتبارسنجی پیش از فعال‌سازی الگو'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {rule.operationCode || 'کد جدید'} · نسخه {rule.versionNumber}
              {rule.previousVersion ? ` (قبلی: ${rule.previousVersion})` : ''} · {rule.status === 'active' ? 'فعال' : 'غیرفعال'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={runPreview}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>پیش‌نمایش و سند آزمایشی</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={runValidate}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>اجرای تست پیش از فعال‌سازی</span>
            </button>
            <button
              type="button"
              disabled={busy || !sqlConnected}
              onClick={runSave}
              title={!sqlConnected ? 'برای ذخیره در دیتابیس ابتدا به SQL Server متصل شوید' : ''}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>ذخیره نسخه جدید الگو</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">کد عملیات</span>
            <input
              value={rule.operationCode}
              onChange={(e) => onChange({ ...rule, operationCode: e.target.value })}
              placeholder="sale_credit"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">عنوان عملیات</span>
            <input
              value={rule.title}
              onChange={(e) => onChange({ ...rule, title: e.target.value })}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">ماژول</span>
            <select
              value={rule.module}
              onChange={(e) => onChange({ ...rule, module: e.target.value as ConfigModule })}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              {(Object.entries(MODULE_LABELS) as Array<[ConfigModule, string]>).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">روش موجودی</span>
            <select
              value={rule.inventoryMethod}
              onChange={(e) => onChange({ ...rule, inventoryMethod: e.target.value as ConfigRuleInventoryMethod })}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              {(Object.entries(INVENTORY_METHOD_LABELS) as Array<[ConfigRuleInventoryMethod, string]>).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">سطح تأیید</span>
            <select
              value={rule.approvalLevel}
              onChange={(e) => onChange({ ...rule, approvalLevel: e.target.value as ConfigApprovalLevel })}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              {(Object.entries(APPROVAL_LEVEL_LABELS) as Array<[ConfigApprovalLevel, string]>).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">وضعیت</span>
            <select
              value={rule.status}
              onChange={(e) => onChange({ ...rule, status: e.target.value as 'active' | 'inactive' })}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="active">فعال</option>
              <option value="inactive">غیرفعال</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">تاریخ اجرا</span>
            <input
              type="date"
              value={rule.effectiveDate ?? ''}
              onChange={(e) => onChange({ ...rule, effectiveDate: e.target.value })}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">دلیل تغییر (ثبت در نسخه)</span>
            <input
              value={rule.changeReason ?? ''}
              onChange={(e) => onChange({ ...rule, changeReason: e.target.value })}
              placeholder="علت تغییر یا ایجاد الگو"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </label>
        </div>
      </div>

      {/* Multi-line Rule Designer Table */}
      {mode === 'designer' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-900">ردیف‌های سند ({rule.lines.length})</span>
            <button
              type="button"
              onClick={addLine}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>افزودن ردیف</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3 w-12">#</th>
                  <th className="py-2.5 px-3 min-w-[180px]">حساب بدهکار</th>
                  <th className="py-2.5 px-3 min-w-[180px]">حساب بستانکار</th>
                  <th className="py-2.5 px-3 min-w-[150px]">منبع مبلغ</th>
                  <th className="py-2.5 px-3 min-w-[140px]">شرط ثبت</th>
                  <th className="py-2.5 px-3 min-w-[200px]">فرمول محاسبه</th>
                  <th className="py-2.5 px-3 w-12" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rule.lines.map((line, idx) => (
                  <tr key={`${line.lineOrder}-${idx}`}>
                    <td className="py-2 px-3 text-slate-500 tabular-nums">{idx + 1}</td>
                    <td className="py-2 px-3">
                      <select
                        value={line.debitAccountCode}
                        onChange={(e) => updateLine(idx, { debitAccountCode: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md tabular-nums"
                      >
                        {sortedAccounts.map((a) => (
                          <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <select
                        value={line.creditAccountCode}
                        onChange={(e) => updateLine(idx, { creditAccountCode: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md tabular-nums"
                      >
                        {sortedAccounts.map((a) => (
                          <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <select
                        value={line.amountSource}
                        onChange={(e) => updateLine(idx, { amountSource: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      >
                        {AMOUNT_SOURCES.map(([k, lbl]) => (
                          <option key={k} value={k}>{lbl}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <input
                        value={line.conditionExpr ?? ''}
                        onChange={(e) => updateLine(idx, { conditionExpr: e.target.value })}
                        placeholder="vatAmount > 0"
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono"
                        dir="ltr"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        value={line.formulaExpr}
                        onChange={(e) => updateLine(idx, { formulaExpr: e.target.value })}
                        placeholder="goodsAmount - discountAmount"
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono"
                        dir="ltr"
                      />
                    </td>
                    <td className="py-2 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => removeLine(idx)}
                        className="p-1.5 text-slate-400 hover:text-rose-700 rounded-md"
                        title="حذف ردیف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Sample Input Vars for Trial Voucher */}
          <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-100">
            <div className="text-[11px] font-semibold text-slate-600 mb-2 flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5 text-teal-700" />
              <span>مقادیر ورودی سند آزمایشی (ریال)</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {AMOUNT_SOURCES.map(([k, lbl]) => (
                <label key={k} className="space-y-0.5">
                  <span className="text-[10px] text-slate-500">{lbl}</span>
                  <input
                    type="number"
                    value={sampleVars[k] ?? 0}
                    onChange={(e) => setSampleVars((prev) => ({ ...prev, [k]: Number(e.target.value || 0) }))}
                    className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded tabular-nums"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Pre-activation Validation Report */}
      {validationReport && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <h4 className="text-xs font-bold text-slate-900">نتیجه آزمون پیش از فعال‌سازی</h4>
            <span className={`text-xs font-semibold ${validationReport.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
              {validationReport.ok ? 'تأیید‌شده و آماده فعال‌سازی' : 'نیاز به اصلاح پیش از فعال‌سازی'}
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {validationReport.checks.map((chk) => (
              <div key={chk.id} className="py-2.5 flex items-start gap-2.5">
                {chk.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900">{chk.title}</div>
                  <div className="text-[11px] text-slate-600 mt-0.5">{chk.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Trial Voucher Preview */}
      {previewResult && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-900">پیش‌نمایش سند آزمایشی تولیدشده</span>
            <span className={`text-xs font-semibold tabular-nums ${previewResult.balanced && previewResult.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
              {previewResult.ok
                ? previewResult.balanced
                  ? `تراز · بدهکار: ${formatToman(Number(previewResult.totalDebit))} · بستانکار: ${formatToman(Number(previewResult.totalCredit))}`
                  : `عدم توازن · اختلاف: ${previewResult.difference}`
                : previewResult.error}
            </span>
          </div>
          {previewResult.lines.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-3">کد حساب</th>
                    <th className="py-2 px-3">عنوان حساب</th>
                    <th className="py-2 px-3">شرح</th>
                    <th className="py-2 px-3 text-left">بدهکار</th>
                    <th className="py-2 px-3 text-left">بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {previewResult.lines.map((l, i) => (
                    <tr key={`${l.lineOrder}-${l.accountCode}-${i}`}>
                      <td className="py-2 px-3 font-mono text-teal-800">{l.accountCode}</td>
                      <td className="py-2 px-3 text-slate-800">{l.accountName}</td>
                      <td className="py-2 px-3 text-slate-500">{l.description}</td>
                      <td className="py-2 px-3 text-left font-medium text-slate-900">{Number(l.debit) > 0 ? formatToman(Number(l.debit)) : '—'}</td>
                      <td className="py-2 px-3 text-left font-medium text-slate-900">{Number(l.credit) > 0 ? formatToman(Number(l.credit)) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
