import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BookOpen,
  ClipboardCheck,
  FileSpreadsheet,
  FolderTree,
  GitBranch,
  Globe,
  Layers,
  Package,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Store,
  Tag,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { ExcelImportModal, type ImportEntityType } from './ExcelImportModal';
import type { AccountLevel, ViewTab } from '../types/store';
import { WAREHOUSE_TYPE_LABELS } from '../utils/warehouse';
import {
  computeContactBalance,
  formatJalaliDate,
  formatToman,
  getRoleLabel,
  toPersianDigits,
} from '../utils/format';
import {
  CHECK_TYPE_LABELS,
  getCheckStatusLabel,
  getCheckStatusTextClass,
} from './ChecksView';

type OverviewTab = 'products' | 'coding' | 'contacts' | 'checks' | 'warehouses';
type CheckSubFilter = 'all' | 'received' | 'paid' | 'in_transit';

const LEVEL_LABELS: Record<AccountLevel, string> = {
  group: 'گروه',
  general: 'کل',
  subsidiary: 'معین',
  detail1: 'تفصیل سطح ۱',
  detail2: 'تفصیل سطح ۲',
  detail3: 'تفصیل سطح ۳',
};

const NATURE_LABELS: Record<'debit' | 'credit' | 'both', string> = {
  debit: 'بدهکار',
  credit: 'بستانکار',
  both: 'دوگانه',
};


interface MasterDataOverviewViewProps {
  onNavigate: (tab: ViewTab) => void;
}

export const MasterDataOverviewView: React.FC<MasterDataOverviewViewProps> = ({
  onNavigate,
}) => {
  const { state } = useStore();
  const checks = state.checks ?? [];

  const [tab, setTab] = useState<OverviewTab>('products');
  const [checkSubFilter, setCheckSubFilter] = useState<CheckSubFilter>('all');
  const [search, setSearch] = useState('');
  const [importModalOpen, setImportModalOpen] = useState(false);

  const importEntityMap: Record<OverviewTab, ImportEntityType> = {
    products: 'products',
    coding: 'accounts',
    contacts: 'contacts',
    checks: 'checks',
    warehouses: 'warehouses',
  };

  const accountNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of state.accounts) {
      map.set(acc.id, `${acc.code} — ${acc.name}`);
    }
    return map;
  }, [state.accounts]);

  const checkStats = useMemo(() => {
    const received = checks.filter((c) => c.type === 'received');
    const paid = checks.filter((c) => c.type === 'paid');
    const inTransit = checks.filter((c) => c.status === 'in_transit');
    return {
      total: checks.length,
      receivedCount: received.length,
      receivedSum: received.reduce((s, c) => s + c.amount, 0),
      paidCount: paid.length,
      paidSum: paid.reduce((s, c) => s + c.amount, 0),
      inTransitCount: inTransit.length,
      inTransitSum: inTransit.reduce((s, c) => s + c.amount, 0),
    };
  }, [checks]);

  const q = search.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    if (!q) return state.products;
    return state.products.filter(
      (p) =>
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        (p.alternateBarcodes ?? []).some((b) => b.toLowerCase().includes(q)) ||
        p.category.toLowerCase().includes(q) ||
        (p.subCategory ?? '').toLowerCase().includes(q) ||
        (p.warehouseNumber ?? '').toLowerCase().includes(q)
    );
  }, [state.products, q]);

  const filteredAccounts = useMemo(() => {
    if (!q) return state.accounts;
    return state.accounts.filter(
      (a) =>
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        LEVEL_LABELS[a.level].includes(q)
    );
  }, [state.accounts, q]);

  const filteredContacts = useMemo(() => {
    if (!q) return state.contacts;
    return state.contacts.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.nationalId ?? '').toLowerCase().includes(q) ||
        (c.address ?? '').toLowerCase().includes(q)
    );
  }, [state.contacts, q]);

  const filteredChecks = useMemo(() => {
    return checks.filter((c) => {
      if (checkSubFilter === 'received' && c.type !== 'received') return false;
      if (checkSubFilter === 'paid' && c.type !== 'paid') return false;
      if (checkSubFilter === 'in_transit' && c.status !== 'in_transit') return false;
      if (!q) return true;
      return (
        c.serialNumber.toLowerCase().includes(q) ||
        (c.sayadId ?? '').toLowerCase().includes(q) ||
        c.bankName.toLowerCase().includes(q) ||
        c.contactName.toLowerCase().includes(q) ||
        (c.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [checks, checkSubFilter, q]);

  const filteredWarehouses = useMemo(() => {
    if (!q) return state.warehouses;
    return state.warehouses.filter(
      (w) =>
        w.code.toLowerCase().includes(q) ||
        w.name.toLowerCase().includes(q) ||
        (w.manager ?? '').toLowerCase().includes(q) ||
        (w.address ?? '').toLowerCase().includes(q)
    );
  }, [state.warehouses, q]);

  const manageTargetMap: Record<OverviewTab, { label: string; tab: ViewTab }> = {
    products: { label: 'مدیریت کامل کالاها', tab: 'inventory' },
    coding: { label: 'مدیریت کدینگ حسابداری', tab: 'accounting_coding' },
    contacts: { label: 'مدیریت اشخاص', tab: 'contacts' },
    checks: { label: 'مدیریت چک‌ها', tab: 'checks' },
    warehouses: { label: 'مدیریت انبارها', tab: 'warehouses' },
  };

  const hubGroups: Array<{
    id: string;
    title: string;
    subtitle: string;
    icon: React.FC<{ className?: string }>;
    items: Array<{
      label: string;
      desc: string;
      count?: string;
      tab: ViewTab;
      icon: React.FC<{ className?: string }>;
    }>;
  }> = [
    {
      id: 'goods',
      title: 'کالا، انبار و قیمت‌گذاری',
      subtitle: 'تعاریف کالا، انبارها، انبارگردانی و چاپ لیبل',
      icon: Package,
      items: [
        {
          label: 'تعریف کالا و موجودی',
          desc: 'کد، بارکد، سریال، سایز و رنگ',
          count: `${toPersianDigits(state.products.length)} کالا`,
          tab: 'inventory',
          icon: Package,
        },
        {
          label: 'شعبه‌ها و انبارها',
          desc: 'لوکیشن‌ها و انتقال بین انبار',
          count: `${toPersianDigits(state.warehouses.length)} انبار`,
          tab: 'warehouses',
          icon: Warehouse,
        },
        {
          label: 'انبارگردانی و حواله‌ها',
          desc: 'شمارش، مغایرت و روش قیمت‌گذاری',
          count: `${toPersianDigits((state.stocktakingSessions ?? []).length)} دوره`,
          tab: 'stocktaking',
          icon: ClipboardCheck,
        },
        {
          label: 'استودیو لیبل، تگ و اتیکت',
          desc: 'قالب چاپی محصول و تگ انبارگردانی',
          tab: 'labels_studio',
          icon: Tag,
        },
      ],
    },
    {
      id: 'accounting',
      title: 'حسابداری و کدینگ مالی',
      subtitle: 'درخت حساب‌ها، نگاشت سند خودکار و تراز اول دوره',
      icon: FolderTree,
      items: [
        {
          label: 'کدینگ حسابداری',
          desc: 'گروه، کل، معین و تفصیل ۳ سطحی',
          count: `${toPersianDigits(state.accounts.length)} حساب`,
          tab: 'accounting_coding',
          icon: FolderTree,
        },
        {
          label: 'تنظیمات سند و اتصال کدینگ',
          desc: 'صدور خودکار اسناد حسابداری و حواله',
          count: `${toPersianDigits((state.settings.accountingCodingConfig?.rules ?? []).length || 19)} قاعده`,
          tab: 'voucher_coding',
          icon: GitBranch,
        },
        {
          label: 'دفتر اسناد حسابداری',
          desc: 'مرور و کنترل اسناد دوبل',
          count: `${toPersianDigits(state.journalVouchers.length)} سند`,
          tab: 'journal_vouchers',
          icon: BookOpen,
        },
        {
          label: 'اطلاعات و تراز اول دوره',
          desc: 'ثبت مانده‌های ابتدای سال مالی',
          tab: 'opening_balances',
          icon: Scale,
        },
      ],
    },
    {
      id: 'contacts_checks',
      title: 'اشخاص، خزانه و چک‌ها',
      subtitle: 'مشتریان، تأمین‌کنندگان و اسناد دریافتنی و پرداختنی',
      icon: Users,
      items: [
        {
          label: 'اشخاص و طرف‌حساب‌ها',
          desc: 'خریداران، فروشندگان و اعتبارسنجی',
          count: `${toPersianDigits(state.contacts.length)} شخص`,
          tab: 'contacts',
          icon: Users,
        },
        {
          label: 'مدیریت چک‌ها',
          desc: 'دریافتی، پرداختی، بین راهی و صیادی',
          count: `${toPersianDigits(checkStats.total)} چک`,
          tab: 'checks',
          icon: Layers,
        },
        {
          label: 'ماژول‌های تخصصی اصناف',
          desc: 'فروشگاهی، هایپر، رستوران و تولیدی',
          tab: 'industry_modules',
          icon: Store,
        },
        {
          label: 'فروشگاه اینترنتی وردپرس',
          desc: 'ارسال کالا، قیمت و دریافت سفارشات',
          tab: 'wordpress_store',
          icon: Globe,
        },
      ],
    },
    {
      id: 'system',
      title: 'تنظیمات، کاربران و کنترل داخلی',
      subtitle: 'پیکربندی نرم‌افزار، دسترسی‌ها و پایش جداول',
      icon: Settings,
      items: [
        {
          label: 'تنظیمات نرم‌افزار',
          desc: 'چاپگر، دیتابیس SQL، فروش و پشتیبان',
          tab: 'settings',
          icon: Settings,
        },
        {
          label: 'کاربران و سطوح دسترسی',
          desc: 'تعریف نقش، حالت موبایل یا ویندوز',
          count: `${toPersianDigits(state.users.length)} کاربر`,
          tab: 'users',
          icon: ShieldCheck,
        },
        {
          label: 'اتاق کنترل نرم‌افزار',
          desc: 'پایش جداول SQL و تاریخچه ذخیره‌سازی',
          tab: 'system_control',
          icon: Activity,
        },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      {/* Clean Organized Hub Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {hubGroups.map((group) => {
          const GroupIcon = group.icon;
          return (
            <section
              key={group.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4"
            >
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-100 flex items-center justify-center shrink-0">
                    <GroupIcon className="w-4 h-4 text-teal-700" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900 truncate">{group.title}</h2>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">{group.subtitle}</p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {group.items.map((item) => {
                  const ItemIcon = item.icon;
                  return (
                    <button
                      key={item.tab}
                      type="button"
                      onClick={() => onNavigate(item.tab)}
                      className="group text-right p-3.5 rounded-lg border border-slate-200/80 bg-slate-50/50 hover:bg-teal-50/60 hover:border-teal-300 transition-colors flex flex-col justify-between gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <ItemIcon className="w-4 h-4 text-teal-700 shrink-0" />
                          <span className="text-xs font-bold text-slate-900 group-hover:text-teal-900 truncate">
                            {item.label}
                          </span>
                        </span>
                        <ArrowLeft className="w-3.5 h-3.5 text-slate-300 group-hover:text-teal-700 transition-colors shrink-0 mt-0.5" />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-500 truncate">{item.desc}</span>
                        {item.count && (
                          <span className="font-semibold text-teal-800 tabular-nums shrink-0">
                            {item.count}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* 5-Column Master Data Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => setTab('products')}
          className={`text-right bg-white border rounded-xl p-4 transition-colors ${
            tab === 'products' ? 'border-teal-700 bg-teal-50/30' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">کالاهای تعریف‌شده</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(state.products.length)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {toPersianDigits(state.products.filter((p) => p.isActive !== false).length)} فعال ·{' '}
            {toPersianDigits(state.products.filter((p) => p.isWeighted).length)} وزنی
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('coding')}
          className={`text-right bg-white border rounded-xl p-4 transition-colors ${
            tab === 'coding' ? 'border-teal-700 bg-teal-50/30' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">حساب‌های کدینگ</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(state.accounts.length)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            در ۶ سطح (گروه تا تفصیل ۳)
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('contacts')}
          className={`text-right bg-white border rounded-xl p-4 transition-colors ${
            tab === 'contacts' ? 'border-teal-700 bg-teal-50/30' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">اشخاص و طرف‌حساب‌ها</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(state.contacts.length)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {toPersianDigits(state.contacts.filter((c) => c.role === 'buyer').length)} خریدار ·{' '}
            {toPersianDigits(state.contacts.filter((c) => c.role === 'seller').length)} فروشنده
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('checks')}
          className={`text-right bg-white border rounded-xl p-4 transition-colors ${
            tab === 'checks' ? 'border-teal-700 bg-teal-50/30' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">چک‌های ثبت‌شده</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(checkStats.total)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {toPersianDigits(checkStats.receivedCount)} دریافتی · {toPersianDigits(checkStats.paidCount)} پرداختی ·{' '}
            <span className="text-amber-700 font-medium">
              {toPersianDigits(checkStats.inTransitCount)} بین راهی
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('warehouses')}
          className={`text-right bg-white border rounded-xl p-4 transition-colors col-span-2 md:col-span-1 ${
            tab === 'warehouses' ? 'border-teal-700 bg-teal-50/30' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">انبارهای تعریف‌شده</div>
          <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(state.warehouses.length)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {toPersianDigits(state.warehouses.filter((w) => w.isActive).length)} انبار فعال
          </div>
        </button>
      </div>

      {/* Unified Master Data Explorer Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          {/* Global Search & Import Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-xl">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجوی یکپارچه در کالاها، بارکد، کدینگ حسابداری، اشخاص، چک‌ها و انبارها..."
                className="w-full pr-9 pl-9 py-2.5 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 focus:bg-white transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="p-1 text-slate-400 hover:text-slate-700 absolute left-2 top-1/2 -translate-y-1/2"
                  aria-label="پاک کردن جستجو"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>ایمپورت اکسل</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate(manageTargetMap[tab].tab)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <span>{manageTargetMap[tab].label}</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Section Tabs with Live Match Counts */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                ['products', 'کالاها', filteredProducts.length],
                ['coding', 'کدینگ حسابداری', filteredAccounts.length],
                ['contacts', 'اشخاص', filteredContacts.length],
                ['checks', 'چک‌ها', filteredChecks.length],
                ['warehouses', 'انبارها', filteredWarehouses.length],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  tab === id
                    ? 'bg-white text-teal-800 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label} ({toPersianDigits(count)})
              </button>
            ))}
          </div>

          {q && (
            <div className="text-xs text-slate-500 tabular-nums">
              نتایج جستجو برای «<strong className="text-slate-800">{search.trim()}</strong>»:{' '}
              {toPersianDigits(
                filteredProducts.length +
                  filteredAccounts.length +
                  filteredContacts.length +
                  filteredChecks.length +
                  filteredWarehouses.length
              )}{' '}
              مورد یافت شد.
            </div>
          )}
        </div>

        {/* Sub-filter bar for Checks */}
        {tab === 'checks' && (
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
              {(
                [
                  ['all', `همه چک‌ها (${toPersianDigits(checkStats.total)})`],
                  ['received', `دریافتی (${toPersianDigits(checkStats.receivedCount)})`],
                  ['paid', `پرداختی (${toPersianDigits(checkStats.paidCount)})`],
                  ['in_transit', `بین راهی (${toPersianDigits(checkStats.inTransitCount)})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCheckSubFilter(id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                    checkSubFilter === id
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="text-xs text-slate-500 tabular-nums flex flex-wrap gap-3">
              <span>
                جمع دریافتی: <strong className="text-emerald-700">{formatToman(checkStats.receivedSum)}</strong>
              </span>
              <span>
                جمع پرداختی: <strong className="text-red-700">{formatToman(checkStats.paidSum)}</strong>
              </span>
              <span>
                جمع بین راهی: <strong className="text-amber-700">{formatToman(checkStats.inTransitSum)}</strong>
              </span>
            </div>
          </div>
        )}

        {/* 1. ALL PRODUCTS */}
        {tab === 'products' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-3 whitespace-nowrap">کد / بارکد</th>
                  <th className="py-3 px-3">نام کالا و گروه</th>
                  <th className="py-3 px-3 whitespace-nowrap">واحد جز / کل</th>
                  <th className="py-3 px-3 whitespace-nowrap">محل انبار / لاین / قفسه</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">موجودی</th>
                  <th className="py-3 px-3 text-left whitespace-nowrap">قیمت خرید / فروش</th>
                  <th className="py-3 px-3 whitespace-nowrap">مالیات / قوانین قیمت</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">وضعیت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredProducts.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 whitespace-nowrap tabular-nums">
                      <div className="font-bold text-slate-900">{p.sku}</div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {p.barcode || '—'}
                        {p.alternateBarcodes?.length
                          ? ` (+${toPersianDigits(p.alternateBarcodes.length)})`
                          : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {p.category}
                        {p.subCategory ? ` / ${p.subCategory}` : ''}
                        {p.isWeighted ? ' · وزنی' : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap tabular-nums text-slate-700">
                      <div>جز: {p.unit}</div>
                      <div className="text-[11px] text-slate-400">
                        کل: {p.majorUnit ?? '—'} (×{toPersianDigits(p.unitConversionRatio ?? 1)})
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-slate-700">
                      {[p.warehouseNumber, p.aisleNumber, p.shelfNumber].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-3 px-3 text-center font-bold tabular-nums whitespace-nowrap">
                      <span className={p.stock <= p.minStock ? 'text-amber-700' : 'text-slate-900'}>
                        {toPersianDigits(p.stock)} {p.unit}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-left whitespace-nowrap tabular-nums">
                      <div className="font-bold text-slate-900">{formatToman(p.salePrice)}</div>
                      <div className="text-[11px] text-slate-400">
                        خرید: {formatToman(p.purchasePrice)}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-slate-600 tabular-nums">
                      <div>
                        {p.isTaxable !== false
                          ? `مشمول (${toPersianDigits(p.taxRate ?? 10)}٪)`
                          : 'معاف از مالیات'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {p.priceRules?.length
                          ? `${toPersianDigits(p.priceRules.length)} قانون قیمت`
                          : 'قیمت پایه'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          p.isActive !== false ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {p.isActive !== false ? 'فعال' : 'غیرفعال'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 2. ALL ACCOUNTING CODING */}
        {tab === 'coding' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4 whitespace-nowrap">کد حساب</th>
                  <th className="py-3 px-4">عنوان حساب</th>
                  <th className="py-3 px-4 whitespace-nowrap">سطح حساب</th>
                  <th className="py-3 px-4">حساب بالاسری (والد)</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">ماهیت</th>
                  <th className="py-3 px-4">توضیحات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredAccounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      {acc.code}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{acc.name}</td>
                    <td className="py-2.5 px-4 text-teal-800 font-medium whitespace-nowrap">
                      {LEVEL_LABELS[acc.level]}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500">
                      {acc.parentId ? accountNameById.get(acc.parentId) ?? '—' : 'سطح ریشه'}
                    </td>
                    <td className="py-2.5 px-4 text-center whitespace-nowrap text-slate-700">
                      {NATURE_LABELS[acc.nature]}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500">{acc.description || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 3. ALL CONTACTS */}
        {tab === 'contacts' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4 whitespace-nowrap">کد</th>
                  <th className="py-3 px-4">نام شخص / شرکت</th>
                  <th className="py-3 px-4 whitespace-nowrap">نوع / نقش</th>
                  <th className="py-3 px-4 whitespace-nowrap">تلفن / کد ملی</th>
                  <th className="py-3 px-4">نشانی</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">مانده اول دوره</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">مانده فعلی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredContacts.map((c) => {
                  const balance = computeContactBalance(c, state.invoices, state.transactions);
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-500 tabular-nums whitespace-nowrap">
                        {c.code}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{c.name}</td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {getRoleLabel(c.role)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                        <div>{c.phone || '—'}</div>
                        <div className="text-[11px] text-slate-400">{c.nationalId || '—'}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-500 max-w-xs truncate">
                        {c.address || '—'}
                      </td>
                      <td className="py-3 px-4 text-left tabular-nums whitespace-nowrap text-slate-700">
                        {c.openingBalance === 0
                          ? 'صفر'
                          : `${formatToman(Math.abs(c.openingBalance))} ${
                              c.openingBalance > 0 ? '(بدهکار)' : '(بستانکار)'
                            }`}
                      </td>
                      <td
                        className={`py-3 px-4 text-left font-bold tabular-nums whitespace-nowrap ${
                          balance > 0
                            ? 'text-emerald-700'
                            : balance < 0
                              ? 'text-red-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {balance === 0
                          ? 'تسویه'
                          : `${formatToman(Math.abs(balance))} ${balance > 0 ? '(بدهکار)' : '(بستانکار)'}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* 4. ALL CHECKS (Received / Paid / In-Transit) */}
        {tab === 'checks' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4 whitespace-nowrap">سریال / صیادی</th>
                  <th className="py-3 px-4 whitespace-nowrap">نوع چک</th>
                  <th className="py-3 px-4 whitespace-nowrap">بانک و شعبه</th>
                  <th className="py-3 px-4">طرف‌حساب</th>
                  <th className="py-3 px-4 whitespace-nowrap">تاریخ سررسید</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">مبلغ (تومان)</th>
                  <th className="py-3 px-4 whitespace-nowrap">وضعیت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredChecks.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      چکی در این دسته یافت نشد.
                    </td>
                  </tr>
                ) : (
                  filteredChecks.map((chk) => (
                    <tr key={chk.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                        <div className="font-bold text-slate-900">
                          {toPersianDigits(chk.serialNumber)}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {chk.sayadId || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            chk.type === 'received' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {CHECK_TYPE_LABELS[chk.type]}
                        </span>
                        {chk.isOpening && (
                          <span className="mr-1.5 text-[11px] text-slate-400">· اول دوره</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-slate-900 font-medium">{chk.bankName}</div>
                        <div className="text-[11px] text-slate-400">{chk.branchName || '—'}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{chk.contactName}</div>
                        <div className="text-[11px] text-slate-400">
                          {chk.endorsedTo ? `خرج به: ${chk.endorsedTo}` : chk.description || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap tabular-nums font-medium text-slate-900">
                        {formatJalaliDate(chk.dueDate)}
                      </td>
                      <td className="py-3 px-4 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatToman(chk.amount)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`font-semibold ${getCheckStatusTextClass(chk.status)}`}>
                          {getCheckStatusLabel(chk.type, chk.status)}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* 5. ALL WAREHOUSES */}
        {tab === 'warehouses' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4 whitespace-nowrap">کد انبار</th>
                  <th className="py-3 px-4">نام و نوع</th>
                  <th className="py-3 px-4">مسئول / تماس</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">تعداد کالا</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">ارزش موجودی</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">وضعیت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredWarehouses.map((w) => {
                  const prods = state.products.filter(
                    (p) => p.warehouseNumber === w.code || p.warehouseNumber === w.name
                  );
                  const val = prods.reduce((s, p) => s + p.stock * p.purchasePrice, 0);
                  return (
                    <tr key={w.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap tabular-nums">
                        {w.code}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{w.name}</div>
                        <div className="text-[11px] text-slate-400">
                          {WAREHOUSE_TYPE_LABELS[w.type]}
                          {w.isDefault ? ' · پیش‌فرض' : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800">{w.manager || '—'}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {w.phone || w.address || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-center font-semibold tabular-nums">
                        {toPersianDigits(prods.length)}
                      </td>
                      <td className="py-3 px-4 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatToman(val)}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            w.isActive ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {w.isActive ? 'فعال' : 'غیرفعال'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ExcelImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        entityType={importEntityMap[tab]}
        allowEntitySwitch
      />
    </div>
  );
};
