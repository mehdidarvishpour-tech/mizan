import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Save } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import { formatJalaliDate, formatToman, getRoleLabel, toPersianDigits } from '../utils/format';
import {
  downloadOpeningCashTemplate,
  parseOpeningCashExcel,
} from '../utils/excelImport';
import { ExcelImportModal, type ImportEntityType } from './ExcelImportModal';
import {
  CHECK_TYPE_LABELS,
  getCheckStatusLabel,
  getCheckStatusTextClass,
} from './ChecksView';

type OpeningTab = 'cash' | 'contacts' | 'products' | 'checks';

export const OpeningBalancesView: React.FC = () => {
  const {
    state,
    notify,
    updateSettings,
    updateOpeningContactBalance,
    updateOpeningProductStock,
  } = useStore();

  const [tab, setTab] = useState<OpeningTab>('cash');
  const [checkSub, setCheckSub] = useState<'all' | 'received' | 'paid' | 'in_transit'>('all');
  const [openingCash, setOpeningCash] = useState(String(state.settings.openingCash));
  const [openingBank, setOpeningBank] = useState(String(state.settings.openingBank));
  const [importModalOpen, setImportModalOpen] = useState(false);
  const cashFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setOpeningCash(String(state.settings.openingCash));
    setOpeningBank(String(state.settings.openingBank));
  }, [state.settings.openingCash, state.settings.openingBank]);

  const modalEntityType: ImportEntityType =
    tab === 'contacts' ? 'contacts' : tab === 'checks' ? 'checks' : 'products';

  const handleImportCashExcel = async (file: File) => {
    try {
      const parsed = await parseOpeningCashExcel(file);
      if (parsed.openingCash === null && parsed.openingBank === null) {
        notify('ستون یا ردیف «موجودی صندوق» یا «موجودی بانک» در فایل اکسل یافت نشد.', 'error');
        return;
      }
      const nextCash = parsed.openingCash ?? state.settings.openingCash;
      const nextBank = parsed.openingBank ?? state.settings.openingBank;
      setOpeningCash(String(nextCash));
      setOpeningBank(String(nextBank));
      updateSettings({
        openingCash: nextCash,
        openingBank: nextBank,
      });
      notify('موجودی نقد صندوق و بانک اول دوره از فایل اکسل وارد شد.');
    } catch {
      notify('خطا در خواندن فایل اکسل. لطفاً فایل معتبر (.xlsx / .csv) انتخاب کنید.', 'error');
    }
  };

  // Local editable drafts for contacts & products
  const [contactDrafts, setContactDrafts] = useState<
    Record<string, { type: 'none' | 'debtor' | 'creditor'; amount: string }>
  >({});

  const [productDrafts, setProductDrafts] = useState<
    Record<string, { qty: string; cost: string }>
  >({});

  // Compute current opening stock value for each product based on recorded movements
  const openingQtyByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of state.products) {
      const nonOpeningDelta = state.stockMovements
        .filter((m) => m.productId === p.id && m.type !== 'opening')
        .reduce((s, m) => s + m.quantityDelta, 0);
      map.set(p.id, Math.max(0, p.stock - nonOpeningDelta));
    }
    return map;
  }, [state.products, state.stockMovements]);

  // Live Opening Balance Sheet Summary
  const summary = useMemo(() => {
    const cashVal = state.settings.openingCash + state.settings.openingBank;
    let receivables = 0;
    let payables = 0;
    for (const c of state.contacts) {
      if (c.openingBalance > 0) receivables += c.openingBalance;
      else if (c.openingBalance < 0) payables += Math.abs(c.openingBalance);
    }
    let inventoryVal = 0;
    for (const p of state.products) {
      const qty = openingQtyByProduct.get(p.id) ?? 0;
      inventoryVal += qty * p.purchasePrice;
    }
    const openingChecks = (state.checks ?? []).filter((c) => c.isOpening);
    const openRecvChecks = openingChecks
      .filter((c) => c.type === 'received')
      .reduce((s, c) => s + c.amount, 0);
    const openPaidChecks = openingChecks
      .filter((c) => c.type === 'paid')
      .reduce((s, c) => s + c.amount, 0);
    const totalAssets = cashVal + receivables + inventoryVal + openRecvChecks;
    const netEquity = totalAssets - payables - openPaidChecks;
    return {
      cashVal,
      receivables,
      payables,
      inventoryVal,
      openRecvChecks,
      openPaidChecks,
      totalAssets,
      netEquity,
    };
  }, [state.settings, state.contacts, state.products, state.checks, openingQtyByProduct]);

  const handleSaveCash = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      openingCash: Math.max(0, Math.floor(Number(openingCash) || 0)),
      openingBank: Math.max(0, Math.floor(Number(openingBank) || 0)),
    });
  };

  const getContactDraft = (contactId: string, current: number) => {
    if (contactDrafts[contactId]) return contactDrafts[contactId];
    return {
      type: current > 0 ? 'debtor' : current < 0 ? 'creditor' : 'none',
      amount: current !== 0 ? String(Math.abs(current)) : '0',
    } as const;
  };

  const isOpeningDraftDirty =
    openingCash !== String(state.settings.openingCash) ||
    openingBank !== String(state.settings.openingBank) ||
    Object.keys(contactDrafts).length > 0 ||
    Object.keys(productDrafts).length > 0;

  const openingDraftPayload = useMemo(
    () => ({
      tab,
      openingCash,
      openingBank,
      contactDrafts,
      productDrafts,
    }),
    [tab, openingCash, openingBank, contactDrafts, productDrafts]
  );

  useFormCrashDraft<typeof openingDraftPayload>({
    formId: 'opening_balances_draft',
    view: 'opening_balances',
    label: 'فرم موجودی‌های اول دوره',
    summary: [
      openingCash !== String(state.settings.openingCash) ||
      openingBank !== String(state.settings.openingBank)
        ? 'نقد و بانک'
        : '',
      Object.keys(contactDrafts).length > 0
        ? `${toPersianDigits(Object.keys(contactDrafts).length)} طرف‌حساب`
        : '',
      Object.keys(productDrafts).length > 0
        ? `${toPersianDigits(Object.keys(productDrafts).length)} کالا`
        : '',
    ]
      .filter(Boolean)
      .join(' • '),
    isDirty: isOpeningDraftDirty,
    data: openingDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (d.tab) setTab(d.tab);
      if (typeof d.openingCash === 'string') setOpeningCash(d.openingCash);
      if (typeof d.openingBank === 'string') setOpeningBank(d.openingBank);
      if (d.contactDrafts && typeof d.contactDrafts === 'object') setContactDrafts(d.contactDrafts);
      if (d.productDrafts && typeof d.productDrafts === 'object') setProductDrafts(d.productDrafts);
    },
  });

  const handleSaveContactRow = (contactId: string, current: number) => {
    const draft = getContactDraft(contactId, current);
    const num = Math.max(0, Math.floor(Number(draft.amount) || 0));
    const finalBalance =
      draft.type === 'debtor' ? num : draft.type === 'creditor' ? -num : 0;
    updateOpeningContactBalance(contactId, finalBalance);
    setContactDrafts((prev) => {
      if (!(contactId in prev)) return prev;
      const next = { ...prev };
      delete next[contactId];
      return next;
    });
  };

  const getProductDraft = (productId: string, currentQty: number, currentCost: number) => {
    if (productDrafts[productId]) return productDrafts[productId];
    return {
      qty: String(currentQty),
      cost: String(currentCost),
    };
  };

  const handleSaveProductRow = (
    productId: string,
    currentQty: number,
    currentCost: number
  ) => {
    const draft = getProductDraft(productId, currentQty, currentCost);
    updateOpeningProductStock(
      productId,
      Math.max(0, Math.floor(Number(draft.qty) || 0)),
      Math.max(0, Math.floor(Number(draft.cost) || 0))
    );
    setProductDrafts((prev) => {
      if (!(productId in prev)) return prev;
      const next = { ...prev };
      delete next[productId];
      return next;
    });
  };

  return (
    <div className="space-y-6">
      {/* Opening Balance Sheet Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">نقد و بانک اول دوره</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(summary.cashVal)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">موجودی کالای اول دوره</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(summary.inventoryVal)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">مطالبات / بدهی اشخاص</div>
          <div className="mt-2 text-xs font-semibold tabular-nums space-y-1">
            <div className="text-emerald-700">طلب: {formatToman(summary.receivables)}</div>
            <div className="text-red-700">بدهی: {formatToman(summary.payables)}</div>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">سرمایه خالص اول دوره</div>
          <div className="mt-2 text-xl font-bold text-teal-800 tabular-nums">
            {formatToman(summary.netEquity)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            کل دارایی‌ها منهای بدهی‌های اول دوره
          </div>
        </div>
      </div>

      {/* Tabs Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                ['cash', 'صندوق و بانک اول دوره'],
                ['contacts', 'مانده اول دوره اشخاص'],
                ['products', 'موجودی اول دوره کالاها'],
                ['checks', 'چک‌های اول دوره (دریافتی، پرداختی، بین راهی)'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>ایمپورت اکسل اطلاعات اول دوره</span>
          </button>
        </div>

        {/* Tab 1: Opening Cash & Bank */}
        {tab === 'cash' && (
          <form onSubmit={handleSaveCash} className="p-6 max-w-2xl space-y-5">
            <p className="text-xs text-slate-600">
              مانده واقعی پول نقد صندوق و حساب بانکی فروشگاه در شروع دوره مالی را وارد کنید.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  موجودی نقد صندوق اول دوره (تومان)
                </label>
                <input
                  type="number"
                  min={0}
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  موجودی حساب بانکی اول دوره (تومان)
                </label>
                <input
                  type="number"
                  min={0}
                  value={openingBank}
                  onChange={(e) => setOpeningBank(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>
            </div>
            <div className="pt-2 flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                <Save className="w-4 h-4" />
                <span>ذخیره موجودی نقد و بانک اول دوره</span>
              </button>
              <button
                type="button"
                onClick={() => cashFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>ایمپورت اکسل نقد و بانک</span>
              </button>
              <button
                type="button"
                onClick={downloadOpeningCashTemplate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>دانلود نمونه اکسل</span>
              </button>
              <input
                ref={cashFileRef}
                type="file"
                accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImportCashExcel(f);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </div>
          </form>
        )}

        {/* Tab 2: Opening Contact Balances */}
        {tab === 'contacts' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">کد</th>
                  <th className="py-3 px-4">نام شخص / فروشگاه</th>
                  <th className="py-3 px-4 whitespace-nowrap">نقش</th>
                  <th className="py-3 px-4 w-48">وضعیت اول دوره</th>
                  <th className="py-3 px-4 w-48">مبلغ (تومان)</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">ثبت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {state.contacts.map((contact) => {
                  const draft = getContactDraft(contact.id, contact.openingBalance);
                  return (
                    <tr key={contact.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                        {contact.code}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{contact.name}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {getRoleLabel(contact.role)}
                      </td>
                      <td className="py-2.5 px-4">
                        <select
                          value={draft.type}
                          onChange={(e) =>
                            setContactDrafts((prev) => ({
                              ...prev,
                              [contact.id]: {
                                ...draft,
                                type: e.target.value as 'none' | 'debtor' | 'creditor',
                              },
                            }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                        >
                          <option value="none">تسویه (صفر)</option>
                          <option value="debtor">بدهکار به ما (طلب)</option>
                          <option value="creditor">بستانکار از ما (بدهی)</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-4">
                        <input
                          type="number"
                          min={0}
                          disabled={draft.type === 'none'}
                          value={draft.type === 'none' ? '0' : draft.amount}
                          onChange={(e) =>
                            setContactDrafts((prev) => ({
                              ...prev,
                              [contact.id]: { ...draft, amount: e.target.value },
                            }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md tabular-nums disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </td>
                      <td className="py-2.5 px-4 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            handleSaveContactRow(contact.id, contact.openingBalance)
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md transition-colors"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>ذخیره</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Opening Product Inventory */}
        {tab === 'products' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">کد</th>
                  <th className="py-3 px-4">نام کالا</th>
                  <th className="py-3 px-4 whitespace-nowrap">موجودی فعلی</th>
                  <th className="py-3 px-4 w-36">تعداد اول دوره</th>
                  <th className="py-3 px-4 w-44">فی خرید واحد (تومان)</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">ثبت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {state.products.map((product) => {
                  const openQty = openingQtyByProduct.get(product.id) ?? 0;
                  const draft = getProductDraft(product.id, openQty, product.purchasePrice);
                  return (
                    <tr key={product.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {product.sku}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{product.name}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {toPersianDigits(product.stock)} {product.unit}
                      </td>
                      <td className="py-2.5 px-4">
                        <input
                          type="number"
                          min={0}
                          value={draft.qty}
                          onChange={(e) =>
                            setProductDrafts((prev) => ({
                              ...prev,
                              [product.id]: { ...draft, qty: e.target.value },
                            }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md tabular-nums"
                        />
                      </td>
                      <td className="py-2.5 px-4">
                        <input
                          type="number"
                          min={0}
                          value={draft.cost}
                          onChange={(e) =>
                            setProductDrafts((prev) => ({
                              ...prev,
                              [product.id]: { ...draft, cost: e.target.value },
                            }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md tabular-nums"
                        />
                      </td>
                      <td className="py-2.5 px-4 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            handleSaveProductRow(product.id, openQty, product.purchasePrice)
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md transition-colors"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>ذخیره</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 4: Checks (Received, Paid, In-Transit) */}
        {tab === 'checks' && (
          <div>
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                {(
                  [
                    ['all', 'همه چک‌ها'],
                    ['received', 'چک‌های دریافتی'],
                    ['paid', 'چک‌های پرداختی'],
                    ['in_transit', 'چک‌های بین راهی'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCheckSub(id)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      checkSub === id
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                چک‌های دریافتی اول دوره: <strong className="text-emerald-700">{formatToman(summary.openRecvChecks)}</strong>
                <span className="mx-2 text-slate-300">·</span>
                چک‌های پرداختی اول دوره: <strong className="text-red-700">{formatToman(summary.openPaidChecks)}</strong>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">سریال / صیادی</th>
                    <th className="py-3 px-4 whitespace-nowrap">نوع</th>
                    <th className="py-3 px-4 whitespace-nowrap">بانک و شعبه</th>
                    <th className="py-3 px-4">طرف‌حساب</th>
                    <th className="py-3 px-4 whitespace-nowrap">سررسید</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">مبلغ (تومان)</th>
                    <th className="py-3 px-4 whitespace-nowrap">وضعیت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {(state.checks ?? [])
                    .filter((c) => {
                      if (checkSub === 'received') return c.type === 'received';
                      if (checkSub === 'paid') return c.type === 'paid';
                      if (checkSub === 'in_transit') return c.status === 'in_transit';
                      return true;
                    })
                    .map((chk) => (
                      <tr key={chk.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                          <div className="font-bold text-slate-900">
                            {toPersianDigits(chk.serialNumber)}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {chk.sayadId || '—'}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs">
                          <span
                            className={`font-semibold ${
                              chk.type === 'received' ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {CHECK_TYPE_LABELS[chk.type]}
                          </span>
                          {chk.isOpening && (
                            <div className="text-[11px] text-slate-400 mt-0.5">اول دوره</div>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs">
                          <div className="font-medium text-slate-900">{chk.bankName}</div>
                          <div className="text-slate-400">{chk.branchName || '—'}</div>
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-900">
                          {chk.contactName}
                        </td>
                        <td className="py-3 px-4 text-xs tabular-nums whitespace-nowrap text-slate-700">
                          {formatJalaliDate(chk.dueDate)}
                        </td>
                        <td className="py-3 px-4 text-left font-bold tabular-nums whitespace-nowrap text-slate-900">
                          {formatToman(chk.amount)}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <span className={`font-semibold ${getCheckStatusTextClass(chk.status)}`}>
                            {getCheckStatusLabel(chk.type, chk.status)}
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <ExcelImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        entityType={modalEntityType}
        allowEntitySwitch
        defaultIsOpening
      />
    </div>
  );
};
