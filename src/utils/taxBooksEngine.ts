import { Decimal, sumDecimals } from '../../shared/decimal';
import type { Invoice, StoreState } from '../types/store';
import { getReportableStoreState } from './reportDataFilter';

export type TaxSeasonKey = 'all' | 'q1' | 'q2' | 'q3' | 'q4';

export interface SeasonalPartyRow {
  key: string;
  contactName: string;
  nationalId: string;
  economicCode: string;
  postalCode: string;
  phone: string;
  invoiceCount: number;
  grossAmount: number;
  discountAmount: number;
  taxableAmount: number;
  vatAmount: number;
  totalAmount: number;
  missingTaxInfo: boolean;
}

export interface VatSummaryMetrics {
  taxableSales: string;
  salesVat: string;
  taxablePurchases: string;
  purchaseVat: string;
  netVatPayable: string;
  saleCount: number;
  purchaseCount: number;
}

export function getJalaliSeason(isoDate: string): TaxSeasonKey {
  if (!isoDate) return 'q1';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 'q1';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  try {
    const mStr = new Intl.DateTimeFormat('en-US-u-ca-persian', { month: 'numeric' }).format(dt);
    const m = Number(mStr);
    if (m >= 1 && m <= 3) return 'q1';
    if (m >= 4 && m <= 6) return 'q2';
    if (m >= 7 && m <= 9) return 'q3';
    return 'q4';
  } catch {
    return 'q1';
  }
}

export function buildVatSummaryExact(invoices: Invoice[]): VatSummaryMetrics {
  const taxableSales: Decimal[] = [];
  const salesVat: Decimal[] = [];
  const taxablePurchases: Decimal[] = [];
  const purchaseVat: Decimal[] = [];
  let saleCount = 0;
  let purchaseCount = 0;

  for (const inv of invoices) {
    const gross = Decimal.from(String(inv.subtotal ?? 0));
    const disc = Decimal.from(String(inv.discount ?? 0));
    const vat = Decimal.from(String(inv.taxAmount ?? 0));
    const taxable = gross.sub(disc);
    if (inv.type === 'sale') {
      saleCount += 1;
      taxableSales.push(taxable);
      salesVat.push(vat);
    } else {
      purchaseCount += 1;
      taxablePurchases.push(taxable);
      purchaseVat.push(vat);
    }
  }

  const ts = sumDecimals(taxableSales);
  const sv = sumDecimals(salesVat);
  const tp = sumDecimals(taxablePurchases);
  const pv = sumDecimals(purchaseVat);

  return {
    taxableSales: ts.toString(),
    salesVat: sv.toString(),
    taxablePurchases: tp.toString(),
    purchaseVat: pv.toString(),
    netVatPayable: sv.sub(pv).toString(),
    saleCount,
    purchaseCount,
  };
}

export function buildReportableTaxState(state: StoreState) {
  return getReportableStoreState(state);
}

export function buildSeasonal169Rows(
  invoices: Invoice[],
  contacts: StoreState['contacts'],
  direction: 'sale' | 'purchase',
  season: TaxSeasonKey
): SeasonalPartyRow[] {
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  const map = new Map<
    string,
    {
      contactName: string;
      nationalId: string;
      economicCode: string;
      postalCode: string;
      phone: string;
      invoiceCount: number;
      gross: Decimal[];
      disc: Decimal[];
      vat: Decimal[];
      total: Decimal[];
    }
  >();

  for (const inv of invoices) {
    if (inv.type !== direction) continue;
    if (season !== 'all' && getJalaliSeason(inv.date) !== season) continue;

    const c = inv.contactId ? contactById.get(inv.contactId) : undefined;
    const key = inv.contactId || inv.contactName || 'unknown';
    let entry = map.get(key);
    if (!entry) {
      entry = {
        contactName: inv.contactName || c?.name || 'نامشخص',
        nationalId: c?.nationalId ?? '',
        economicCode: '',
        postalCode: '',
        phone: c?.phone ?? '',
        invoiceCount: 0,
        gross: [],
        disc: [],
        vat: [],
        total: [],
      };
      map.set(key, entry);
    }
    entry.invoiceCount += 1;
    entry.gross.push(Decimal.from(String(inv.subtotal ?? 0)));
    entry.disc.push(Decimal.from(String(inv.discount ?? 0)));
    entry.vat.push(Decimal.from(String(inv.taxAmount ?? 0)));
    entry.total.push(Decimal.from(String(inv.totalAmount ?? 0)));
  }

  return Array.from(map.entries())
    .map(([key, e]) => {
      const grossSum = sumDecimals(e.gross);
      const discSum = sumDecimals(e.disc);
      const vatSum = sumDecimals(e.vat);
      const totalSum = sumDecimals(e.total);
      return {
        key,
        contactName: e.contactName,
        nationalId: e.nationalId,
        economicCode: e.economicCode,
        postalCode: e.postalCode,
        phone: e.phone,
        invoiceCount: e.invoiceCount,
        grossAmount: Number(grossSum.toString()),
        discountAmount: Number(discSum.toString()),
        taxableAmount: Number(grossSum.sub(discSum).toString()),
        vatAmount: Number(vatSum.toString()),
        totalAmount: Number(totalSum.toString()),
        missingTaxInfo: !e.nationalId && !e.economicCode,
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount);
}
