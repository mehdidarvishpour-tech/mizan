import React, { useState } from 'react';
import { GitCompare, Play, Save, ShieldCheck } from 'lucide-react';
import {
  COSTING_METHOD_LABELS,
  MODULE_LABELS,
  accountingConfigApi,
  type ConfigAccountDto,
  type ConfigCostingMethod,
  type ConfigInventoryMethod,
  type ConfigModule,
  type SavedScenarioDto,
  type SimulationComparisonDto,
  type SimulationRequestDto,
  type SimulationResultDto,
} from '../../utils/accountingConfigApi';

const OPERATIONS_BY_MODULE: Record<ConfigModule, Array<{ code: string; label: string }>> = {
  purchases: [
    { code: 'purchase_cash', label: 'خرید نقدی' },
    { code: 'purchase_credit', label: 'خرید نسیه' },
    { code: 'purchase_check', label: 'خرید چکی' },
    { code: 'purchase_return', label: 'برگشت از خرید' },
    { code: 'purchase_vat', label: 'خرید با مالیات ارزش افزوده' },
    { code: 'purchase_freight', label: 'هزینه حمل خرید' },
  ],
  sales: [
    { code: 'sale_cash', label: 'فروش نقدی' },
    { code: 'sale_credit', label: 'فروش نسیه' },
    { code: 'sale_pos', label: 'فروش کارت‌خوان' },
    { code: 'sale_check', label: 'فروش چکی' },
    { code: 'sale_return', label: 'برگشت از فروش' },
    { code: 'sale_discount', label: 'تخفیف فروش' },
  ],
  receipts: [
    { code: 'receipt_customer', label: 'دریافت از مشتری' },
    { code: 'receipt_bank', label: 'دریافت بانکی' },
    { code: 'receipt_check', label: 'دریافت چک' },
    { code: 'check_cleared', label: 'وصول چک دریافتی' },
    { code: 'check_bounced', label: 'برگشت چک دریافتی' },
  ],
  payments: [
    { code: 'payment_supplier', label: 'پرداخت به تأمین‌کننده' },
    { code: 'payment_expense', label: 'پرداخت هزینه' },
    { code: 'check_issued', label: 'صدور چک پرداختی' },
    { code: 'fund_transfer', label: 'انتقال بین صندوق و بانک' },
  ],
  contacts: [
    { code: 'contact_opening_balance', label: 'مانده افتتاحیه شخص' },
    { code: 'contact_advance_applied', label: 'تسویه پیش‌دریافت مشتری' },
    { code: 'contact_settlement', label: 'تسویه حساب طرف حساب' },
  ],
  inventory: [
    { code: 'inv_receipt', label: 'رسید ورود به انبار' },
    { code: 'inv_issue', label: 'حواله خروج از انبار' },
    { code: 'inv_shortage', label: 'کسری انبارگردانی' },
    { code: 'inv_surplus', label: 'اضافی انبارگردانی' },
    { code: 'inv_waste', label: 'ضایعات انبار' },
  ],
};

interface Props {
  companyId: string;
  branchId: string;
  defaultInventoryMethod: ConfigInventoryMethod;
  defaultCostingMethod: ConfigCostingMethod;
  accounts: ConfigAccountDto[];
  sqlConnected: boolean;
  onNotify: (msg: string, severity?: 'success' | 'error' | 'info') => void;
}

export const ConfigSimulationTab: React.FC<Props> = ({
  companyId,
  branchId,
  defaultInventoryMethod,
  defaultCostingMethod,
  accounts,
  sqlConnected,
  onNotify,
}) => {
  const [sourceModule, setSourceModule] = useState<ConfigModule>('sales');
  const [operation, setOperation] = useState<string>('sale_credit');
  const [fiscalPeriodId, setFiscalPeriodId] = useState<string>('1405');
  const [postingDate, setPostingDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [inventoryMethod, setInventoryMethod] = useState<ConfigInventoryMethod>(defaultInventoryMethod);
  const [costingMethod, setCostingMethod] = useState<ConfigCostingMethod>(defaultCostingMethod);
  const [goodsAmount, setGoodsAmount] = useState<string>('10000000');
  const [discountAmount, setDiscountAmount] = useState<string>('0');
  const [vatAmount, setVatAmount] = useState<string>('1000000');
  const [freightAmount, setFreightAmount] = useState<string>('0');
  const [costOfGoodsSold, setCostOfGoodsSold] = useState<string>('6500000');
  const [contactName, setContactName] = useState<string>('مشتری آزمایشی');
  const [scenarioTitle, setScenarioTitle] = useState<string>('');

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SimulationResultDto | null>(null);
  const [comparison, setComparison] = useState<SimulationComparisonDto | null>(null);
  const [scenarios, setScenarios] = useState<SavedScenarioDto[]>([]);

  const handleModuleChange = (next: ConfigModule) => {
    setSourceModule(next);
    setOperation(OPERATIONS_BY_MODULE[next][0]?.code ?? '');
    setResult(null);
    setComparison(null);
  };

  const buildPayload = (): SimulationRequestDto => ({
    companyId,
    branchId,
    fiscalPeriodId,
    sourceModule,
    operation,
    postingDate,
    inventoryMethod,
    costingMethod,
    goodsAmount: Number(goodsAmount) || 0,
    amount: Number(goodsAmount) || 0,
    discountAmount: Number(discountAmount) || 0,
    vatAmount: Number(vatAmount) || 0,
    freightAmount: Number(freightAmount) || 0,
    costOfGoodsSold: Number(costOfGoodsSold) || 0,
    contactName,
    accounts,
  });

  const handleRun = async () => {
    setRunning(true);
    setComparison(null);
    try {
      const res = await accountingConfigApi.simulatePosting(buildPayload());
      setResult(res.result);
      onNotify('شبیه‌سازی سند در محیط کاملاً ایزوله انجام شد (بدون تغییر در اطلاعات واقعی).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در اجرای شبیه‌ساز سند.', 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleCompare = async () => {
    setRunning(true);
    try {
      const payload = buildPayload();
      const { inventoryMethod: _unused, ...rest } = payload;
      const res = await accountingConfigApi.compareSimulationMethods(rest);
      setComparison(res.comparison);
      setResult(res.comparison[inventoryMethod]);
      onNotify('مقایسه هم‌زمان روش دائمی و ادواری آماده شد.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در مقایسه روش‌ها.', 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleSaveScenario = async () => {
    if (!result) {
      onNotify('ابتدا شبیه‌سازی را اجرا کنید تا سناریو ذخیره شود.', 'error');
      return;
    }
    const title = scenarioTitle.trim() || `${MODULE_LABELS[sourceModule]} · ${operation}`;
    try {
      const res = await accountingConfigApi.saveScenario(title, buildPayload(), result);
      setScenarios((prev) => [res.scenario, ...prev]);
      setScenarioTitle('');
      onNotify('سناریوی آزمایشی در جدول ایزوله ذخیره شد.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ذخیره سناریو نیازمند اتصال SQL Server است.', 'error');
    }
  };

  const fmt = (val: string) => Number(val || 0).toLocaleString('fa-IR');

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">شبیه‌ساز ثبت اسناد حسابداری (محیط ایزوله)</h3>
            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
              هیچ سندی در دفتر کل ثبت نمی‌شود، شماره سند واقعی مصرف نمی‌گردد و موجودی انبار تغییر نمی‌کند.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">ماژول عملیاتی</span>
            <select
              value={sourceModule}
              onChange={(e) => handleModuleChange(e.target.value as ConfigModule)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              {(Object.entries(MODULE_LABELS) as Array<[ConfigModule, string]>).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">نوع عملیات</span>
            <select
              value={operation}
              onChange={(e) => setOperation(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              {OPERATIONS_BY_MODULE[sourceModule].map((op) => (
                <option key={op.code} value={op.code}>{op.label}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">روش نگهداری موجودی</span>
            <select
              value={inventoryMethod}
              onChange={(e) => setInventoryMethod(e.target.value as ConfigInventoryMethod)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="perpetual">دائمی (ثبت لحظه‌ای COGS)</option>
              <option value="periodic">ادواری (محاسبه پایان دوره)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">روش بهای تمام‌شده</span>
            <select
              value={costingMethod}
              onChange={(e) => setCostingMethod(e.target.value as ConfigCostingMethod)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              {(Object.entries(COSTING_METHOD_LABELS) as Array<[ConfigCostingMethod, string]>).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">مبلغ اصلی / کالا (ریال)</span>
            <input
              type="number"
              value={goodsAmount}
              onChange={(e) => setGoodsAmount(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">تخفیف (ریال)</span>
            <input
              type="number"
              value={discountAmount}
              onChange={(e) => setDiscountAmount(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">مالیات و عوارض (ریال)</span>
            <input
              type="number"
              value={vatAmount}
              onChange={(e) => setVatAmount(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">بهای تمام‌شده / COGS (ریال)</span>
            <input
              type="number"
              value={costOfGoodsSold}
              onChange={(e) => setCostOfGoodsSold(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">هزینه حمل (ریال)</span>
            <input
              type="number"
              value={freightAmount}
              onChange={(e) => setFreightAmount(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">دوره مالی</span>
            <input
              value={fiscalPeriodId}
              onChange={(e) => setFiscalPeriodId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">تاریخ آزمایشی</span>
            <input
              type="date"
              value={postingDate}
              onChange={(e) => setPostingDate(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-slate-700">طرف حساب / تفصیلی</span>
            <input
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>اجرای شبیه‌سازی</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCompare()}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
          >
            <GitCompare className="w-3.5 h-3.5" />
            <span>مقایسه دائمی در برابر ادواری</span>
          </button>
          <div className="flex items-center gap-2 mr-auto">
            <input
              value={scenarioTitle}
              onChange={(e) => setScenarioTitle(e.target.value)}
              placeholder="عنوان سناریو برای ذخیره..."
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg w-48"
            />
            <button
              type="button"
              onClick={() => void handleSaveScenario()}
              disabled={!result || !sqlConnected}
              title={!sqlConnected ? 'ذخیره سناریو نیازمند اتصال SQL Server است' : 'ذخیره سناریوی آزمایشی'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>ذخیره سناریو</span>
            </button>
          </div>
        </div>
      </div>

      {/* Preview Table (9 required columns) */}
      {result && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-bold text-slate-900">
              پیش‌نمایش سند حسابداری شبیه‌سازی‌شده · {result.inventoryMethod === 'perpetual' ? 'روش دائمی' : 'روش ادواری'}
            </div>
            <div className={`font-semibold tabular-nums ${result.isBalanced ? 'text-emerald-700' : 'text-rose-700'}`}>
              {result.isBalanced ? 'سند متوازن است' : `عدم تراز: ${fmt(result.difference)} ریال`}
              {' · '}
              نسخه قانون: {result.ruleVersion}
            </div>
          </div>

          {result.warnings.length > 0 && (
            <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 space-y-1">
              {result.warnings.map((w, i) => <div key={i}>• {w}</div>)}
            </div>
          )}
          {result.errors.length > 0 && (
            <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-900 space-y-1">
              {result.errors.map((e, i) => <div key={i}>• {e}</div>)}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3">ردیف</th>
                  <th className="py-2.5 px-3">کد حساب</th>
                  <th className="py-2.5 px-3">نام حساب</th>
                  <th className="py-2.5 px-3">تفصیلی / طرف حساب</th>
                  <th className="py-2.5 px-3">شرح</th>
                  <th className="py-2.5 px-3">بدهکار</th>
                  <th className="py-2.5 px-3">بستانکار</th>
                  <th className="py-2.5 px-3">منبع محاسبه</th>
                  <th className="py-2.5 px-3">نسخه قانون</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {result.rows.map((r) => (
                  <tr key={r.rowNo} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 text-slate-500">{r.rowNo}</td>
                    <td className="py-2.5 px-3 font-mono text-teal-800 whitespace-nowrap">{r.accountCode}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">{r.accountName}</td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{r.detail}</td>
                    <td className="py-2.5 px-3 text-slate-700">{r.description}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">{fmt(r.debit)}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">{fmt(r.credit)}</td>
                    <td className="py-2.5 px-3 text-slate-500 text-[11px]">{r.calculationSource}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{r.ruleVersion}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900 tabular-nums">
                  <td colSpan={5} className="py-2.5 px-3 text-left">جمع کل سند آزمایشی</td>
                  <td className="py-2.5 px-3">{fmt(result.totalDebit)}</td>
                  <td className="py-2.5 px-3">{fmt(result.totalCredit)}</td>
                  <td colSpan={2} className="py-2.5 px-3 text-xs font-normal text-slate-500">ریال</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Side-by-side comparison */}
      {comparison && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 font-bold text-xs text-slate-900">
            مقایسه کنار هم دو روش حسابداری (دائمی در برابر ادواری)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3">معیار مقایسه</th>
                  <th className="py-2.5 px-3">روش دائمی</th>
                  <th className="py-2.5 px-3">روش ادواری</th>
                  <th className="py-2.5 px-3">تحلیل تفاوت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {comparison.differences.map((d) => (
                  <tr key={d.aspect}>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">{d.aspect}</td>
                    <td className="py-2.5 px-3 text-teal-800">{d.perpetualValue}</td>
                    <td className="py-2.5 px-3 text-slate-700">{d.periodicValue}</td>
                    <td className="py-2.5 px-3 text-slate-500">{d.explanation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {scenarios.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="text-xs font-bold text-slate-900">سناریوهای ذخیره‌شده در این نشست</div>
          <div className="divide-y divide-slate-100 text-xs">
            {scenarios.map((s) => (
              <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800">{s.title}</span>
                <span className="text-slate-500 tabular-nums">
                  {s.inventoryMethod === 'perpetual' ? 'دائمی' : 'ادواری'} · {s.ruleVersion}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
