import { Decimal, sumDecimals } from '../../shared/decimal.ts';
import type {
  ServerReportColumnDef,
  ServerReportKpiDef,
  ServerReportKpiResult,
  ServerReportRow,
} from './reportTypes.ts';

function toDec(val: unknown): Decimal | null {
  if (val === null || val === undefined || val === '') return null;
  try {
    return Decimal.from(String(val));
  } catch {
    return null;
  }
}

/**
 * Exact Decimal Calculation Engine for the centralized Report Engine.
 * Zero floating-point arithmetic for monetary totals, averages, margins, or KPIs.
 */
export class ReportCalculationEngine {
  computeTotals(rows: ServerReportRow[], columns: ServerReportColumnDef[]): Record<string, string> {
    const totals: Record<string, string> = {};
    for (const col of columns) {
      if (!col.summable) continue;
      const decimals: Decimal[] = [];
      for (const row of rows) {
        const d = toDec(row[col.key]);
        if (d) decimals.push(d);
      }
      totals[col.key] = decimals.length > 0 ? sumDecimals(decimals).round(2, 'HALF_UP').toString() : '0';
    }
    return totals;
  }

  computeKpis(rows: ServerReportRow[], kpiDefs: ServerReportKpiDef[]): ServerReportKpiResult[] {
    return kpiDefs.map((def) => {
      if (def.agg === 'count') {
        return {
          id: def.id,
          label: def.label,
          value: String(rows.length),
          unit: def.unit ?? 'number',
        };
      }

      if (def.agg === 'margin' || def.agg === 'diff') {
        const numKey = def.numeratorKey;
        const denKey = def.denominatorKey;
        if (!numKey || !denKey) {
          return { id: def.id, label: def.label, value: '0', unit: def.unit };
        }
        const numSum = sumDecimals(rows.map((r) => toDec(r[numKey]) ?? Decimal.ZERO));
        const denSum = sumDecimals(rows.map((r) => toDec(r[denKey]) ?? Decimal.ZERO));
        if (def.agg === 'diff') {
          return {
            id: def.id,
            label: def.label,
            value: numSum.sub(denSum).round(0, 'HALF_UP').toString(),
            unit: def.unit ?? 'currency',
          };
        }
        const pct = denSum.isPositive()
          ? numSum.div(denSum, 8).mul(Decimal.from(100)).round(2, 'HALF_UP').toString()
          : '0';
        return { id: def.id, label: def.label, value: pct, unit: def.unit ?? 'percent' };
      }

      const key = def.columnKey;
      if (!key || rows.length === 0) {
        return { id: def.id, label: def.label, value: '0', unit: def.unit };
      }
      const values: Decimal[] = [];
      for (const r of rows) {
        const d = toDec(r[key]);
        if (d) values.push(d);
      }
      if (values.length === 0) {
        return { id: def.id, label: def.label, value: '0', unit: def.unit };
      }

      let result = Decimal.ZERO;
      switch (def.agg) {
        case 'sum':
          result = sumDecimals(values).round(def.unit === 'currency' ? 0 : 2, 'HALF_UP');
          break;
        case 'avg':
          result = sumDecimals(values).div(Decimal.from(values.length), 6).round(2, 'HALF_UP');
          break;
        case 'max':
          result = values.reduce((best, cur) => (cur.gt(best) ? cur : best), values[0]);
          break;
        case 'min':
          result = values.reduce((best, cur) => (cur.lt(best) ? cur : best), values[0]);
          break;
      }

      return {
        id: def.id,
        label: def.label,
        value: result.toString(),
        unit: def.unit,
      };
    });
  }
}
