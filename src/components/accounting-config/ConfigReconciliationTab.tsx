import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, Search } from 'lucide-react';
import {
  RECON_STATUS_LABELS,
  accountingConfigApi,
  type ConfigInventoryMethod,
  type ReconciliationResultDto,
  type ReconciliationStatusDto,
} from '../../utils/accountingConfigApi';

const TYPE_LABELS: Record<ReconciliationResultDto['ReconciliationType'], string> = {
  contacts: 'اشخاص',
  inventory: 'موجودی کالا',
  cash: 'صندوق',
  bank: 'بانک',
  notes_receivable: 'اسناد دریافتنی',
  notes_payable: 'اسناد پرداختنی',
};

const STATUS_TONE: Record<ReconciliationStatusDto, string> = {
  matched: 'text-emerald-700',
  resolved: 'text-teal-800',
  investigating: 'text-amber-700',
  pending_approval: 'text-amber-800',
  mismatched: 'text-rose-700',
  unresolved: 'text-rose-800',
};

interface Props {
  companyId: string;
  branchId: string;
  inventoryMethod: ConfigInventoryMethod;
  onNotify: (msg: string, severity?: 'success' | 'error' | 'info') => void;
  onChanged?: () => void;
}

export const ConfigReconciliationTab: React.FC<Props> = ({
  companyId,
  branchId,
  inventoryMethod,
  onNotify,
  onChanged,
}) => {
  const [reconDate, setReconDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [invMethod, setInvMethod] = useState<ConfigInventoryMethod>(inventoryMethod);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReconciliationStatusDto>('all');
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<ReconciliationResultDto[]>([]);
  const [duplicateCount, setDuplicateCount] = useState(0);

  // Sample control inputs (editable for live reconciliation verification)
  const [custSub, setCustSub] = useState('50000000');
  const [custGl, setCustGl] = useState('50000000');
  const [whVal, setWhVal] = useState('80000000');
  const [invGl, setInvGl] = useState('80000000');
  const [cashReg, setCashReg] = useState('12000000');
  const [cashGl, setCashGl] = useState('12000000');
  const [bankOps, setBankOps] = useState('95000000');
  const [bankGl, setBankGl] = useState('95000000');
  const [bankStmt, setBankStmt] = useState('95000000');

  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [explicitApproval, setExplicitApproval] = useState(false);

  const loadList = async () => {
    try {
      const res = await accountingConfigApi.listReconciliations({
        companyId: companyId || undefined,
        branchId: branchId || undefined,
        search: search || undefined,
        status: statusFilter === 'all' ? undefined : statusFilter,
      });
      setResults(res.results);
    } catch {
      // keep current state
    }
  };

  useEffect(() => {
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, branchId, statusFilter]);

  const handleRun = async () => {
    setRunning(true);
    try {
      const res = await accountingConfigApi.runReconciliation({
        companyId: companyId || 'default',
        branchId: branchId || 'default',
        reconciliationDate: reconDate,
        inventoryMethod: invMethod,
        contacts: {
          customerSubledgerBalance: Number(custSub) || 0,
          customerControlGlBalance: Number(custGl) || 0,
          supplierSubledgerBalance: 0,
          supplierControlGlBalance: 0,
        },
        inventory: {
          warehouseValuation: Number(whVal) || 0,
          inventoryGlBalance: Number(invGl) || 0,
        },
        cash: {
          registerBalance: Number(cashReg) || 0,
          cashGlBalance: Number(cashGl) || 0,
        },
        bank: {
          internalOperationalBankBalance: Number(bankOps) || 0,
          bankGlBalance: Number(bankGl) || 0,
          externalBankStatementBalance: Number(bankStmt) || 0,
        },
      });
      setDuplicateCount(res.duplicateCount);
      setResults(res.results);
      onNotify(
        res.duplicateCount > 0
          ? `مغایرت‌گیری اجرا شد؛ ${res.duplicateCount} مورد تکراری شناسایی و از ثبت مجدد جلوگیری شد.`
          : 'مغایرت‌گیری ۵ حوزه مالی و عملیاتی با موفقیت انجام شد.'
      );
      onChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در اجرای مغایرت‌گیری.', 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleResolve = async (
    id: string,
    resolutionType: 'adjusting_entry' | 'source_corrected' | 'timing_difference_accepted' | 'note_only'
  ) => {
    try {
      await accountingConfigApi.resolveReconciliation(id, {
        resolutionType,
        note: noteText || 'بررسی‌شده توسط حسابدار',
        explicitlyApproved: explicitApproval,
      });
      setActiveNoteId(null);
      setNoteText('');
      setExplicitApproval(false);
      onNotify(
        resolutionType === 'note_only'
          ? 'یادداشت حسابدار ثبت و وضعیت به «در حال بررسی» منتقل شد.'
          : 'وضعیت مغایرت با موفقیت به‌روزرسانی شد.'
      );
      void loadList();
      onChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'امکان ثبت اصلاح وجود ندارد.', 'error');
      void loadList();
    }
  };

  const fmt = (val: string) => Number(val || 0).toLocaleString('fa-IR');

  const visible = results.filter((r) => {
    if (statusFilter !== 'all' && r.Status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      if (!r.AccountID.toLowerCase().includes(q) && !r.Description.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">مغایرت‌گیری حسابداری و عملیاتی</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              اشخاص، انبار (با لحاظ تفاوت روش ادواری و دائمی)، صندوق، بانک (تفکیک صورت‌حساب خارجی از ثبت داخلی) و اسناد دریافتنی/پرداختنی.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg self-start sm:self-auto"
          >
            <Play className="w-3.5 h-3.5" />
            <span>اجرای مغایرت‌گیری</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-600">تاریخ مغایرت‌گیری</span>
            <input type="date" value={reconDate} onChange={(e) => setReconDate(e.target.value)} className="w-full px-3 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">روش موجودی شرکت</span>
            <select value={invMethod} onChange={(e) => setInvMethod(e.target.value as ConfigInventoryMethod)} className="w-full px-3 py-1.5 border border-slate-200 rounded-lg bg-white">
              <option value="perpetual">دائمی (مطابقت مستقیم با دفتر کل)</option>
              <option value="periodic">ادواری (تفاوت ساختاری خطا نیست)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">مشتریان (تفصیلی / کل)</span>
            <div className="grid grid-cols-2 gap-1.5">
              <input value={custSub} onChange={(e) => setCustSub(e.target.value)} placeholder="تفصیلی" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
              <input value={custGl} onChange={(e) => setCustGl(e.target.value)} placeholder="کل" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
            </div>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">انبار (عملیاتی / کل)</span>
            <div className="grid grid-cols-2 gap-1.5">
              <input value={whVal} onChange={(e) => setWhVal(e.target.value)} placeholder="ارزش انبار" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
              <input value={invGl} onChange={(e) => setInvGl(e.target.value)} placeholder="دفتر کل" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
            </div>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">صندوق (عملیاتی / کل)</span>
            <div className="grid grid-cols-2 gap-1.5">
              <input value={cashReg} onChange={(e) => setCashReg(e.target.value)} placeholder="صندوق" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
              <input value={cashGl} onChange={(e) => setCashGl(e.target.value)} placeholder="دفتر کل" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
            </div>
          </label>
          <label className="space-y-1 sm:col-span-2 lg:col-span-3">
            <span className="text-slate-600">بانک (عملیات داخلی / دفتر کل / صورت‌حساب بانکی خارجی)</span>
            <div className="grid grid-cols-3 gap-1.5">
              <input value={bankOps} onChange={(e) => setBankOps(e.target.value)} placeholder="عملیات داخلی" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
              <input value={bankGl} onChange={(e) => setBankGl(e.target.value)} placeholder="دفتر کل" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
              <input value={bankStmt} onChange={(e) => setBankStmt(e.target.value)} placeholder="صورت‌حساب بانک" className="px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums" />
            </div>
          </label>
        </div>

        {duplicateCount > 0 && (
          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2">
            گزارش مغایرت تکراری: {duplicateCount} رکورد قبلاً برای همین تاریخ و حساب ثبت شده بود و دوباره ایجاد نشد.
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="جستجوی کد حساب یا شرح مغایرت..."
            className="w-full pr-9 pl-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | ReconciliationStatusDto)}
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
        >
          <option value="all">همه وضعیت‌ها</option>
          {(Object.keys(RECON_STATUS_LABELS) as Array<keyof typeof RECON_STATUS_LABELS>)
            .filter((k) => k !== 'not_run')
            .map((k) => (
              <option key={k} value={k}>{RECON_STATUS_LABELS[k]}</option>
            ))}
        </select>
      </div>

      {/* Results table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3">نوع مغایرت</th>
                <th className="py-2.5 px-3">کد حساب</th>
                <th className="py-2.5 px-3">مانده عملیاتی</th>
                <th className="py-2.5 px-3">مانده حسابداری</th>
                <th className="py-2.5 px-3">اختلاف</th>
                <th className="py-2.5 px-3">وضعیت</th>
                <th className="py-2.5 px-3">توضیحات / تحلیل</th>
                <th className="py-2.5 px-3">اقدام</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    هنوز مغایرت‌گیری اجرا نشده است؛ دکمه «اجرای مغایرت‌گیری» را بزنید.
                  </td>
                </tr>
              ) : (
                visible.map((r) => (
                  <React.Fragment key={r.ReconciliationID}>
                    <tr className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">{TYPE_LABELS[r.ReconciliationType]}</td>
                      <td className="py-2.5 px-3 font-mono text-teal-800 whitespace-nowrap">{r.AccountID}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">{fmt(r.SourceBalance)}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">{fmt(r.AccountingBalance)}</td>
                      <td className={`py-2.5 px-3 font-bold whitespace-nowrap ${Number(r.DifferenceAmount) === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {fmt(r.DifferenceAmount)}
                      </td>
                      <td className={`py-2.5 px-3 font-semibold whitespace-nowrap ${STATUS_TONE[r.Status]}`}>
                        {r.StatusLabel}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-[300px]">
                        <div>{r.Description}</div>
                        {r.accountantNote && (
                          <div className="text-[11px] text-slate-500 mt-0.5">یادداشت حسابدار: {r.accountantNote}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {r.Status === 'resolved' ? (
                          <span className="inline-flex items-center gap-1 text-teal-800 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            بسته‌شده
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveNoteId(activeNoteId === r.ReconciliationID ? null : r.ReconciliationID);
                              setNoteText(r.accountantNote ?? '');
                              setExplicitApproval(false);
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 rounded-md"
                          >
                            بررسی / اصلاح
                          </button>
                        )}
                      </td>
                    </tr>
                    {activeNoteId === r.ReconciliationID && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={8} className="p-3.5">
                          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                            <input
                              value={noteText}
                              onChange={(e) => setNoteText(e.target.value)}
                              placeholder="یادداشت حسابدار یا دلیل اختلاف..."
                              className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                            />
                            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={explicitApproval}
                                onChange={(e) => setExplicitApproval(e.target.checked)}
                              />
                              تأیید صریح مدیر مالی برای سند اصلاحی
                            </label>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleResolve(r.ReconciliationID, 'note_only')}
                                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                              >
                                ثبت یادداشت
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleResolve(r.ReconciliationID, 'adjusting_entry')}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                              >
                                ثبت سند اصلاحی
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
