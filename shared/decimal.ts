/**
 * Exact Decimal arithmetic kernel for Mizan financial & ERP calculations.
 *
 * Uses BigInt scaled integers internally — NEVER IEEE-754 floating-point math
 * for monetary totals, taxes, discounts, quantities, or ledger balancing.
 *
 * Rule 15: تمام محاسبات مالی با Decimal انجام شوند، نه Float.
 */

export type DecimalInput = Decimal | string | number | bigint;

export type RoundingMode = 'HALF_UP' | 'HALF_EVEN' | 'TRUNC';

const DEFAULT_MAX_SCALE = 12;

function pow10(exp: number): bigint {
  if (exp < 0 || !Number.isInteger(exp)) {
    throw new Error(`Invalid decimal scale exponent: ${exp}`);
  }
  return 10n ** BigInt(exp);
}

function normalizeNumericString(raw: string): string {
  const s = raw
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٬,،_\s]/g, '')
    .trim();
  if (!s) {
    throw new Error('Empty decimal value');
  }
  return s;
}

function absBigInt(v: bigint): bigint {
  return v < 0n ? -v : v;
}

function divAndRound(
  numerator: bigint,
  denominator: bigint,
  mode: RoundingMode
): bigint {
  if (denominator === 0n) {
    throw new Error('Division by zero in Decimal');
  }
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNum = absBigInt(numerator);
  const absDen = absBigInt(denominator);
  const q = absNum / absDen;
  const r = absNum % absDen;

  if (r === 0n || mode === 'TRUNC') {
    return negative ? -q : q;
  }

  const twiceR = r * 2n;
  let roundUp = false;
  if (mode === 'HALF_UP') {
    roundUp = twiceR >= absDen;
  } else if (mode === 'HALF_EVEN') {
    if (twiceR > absDen) {
      roundUp = true;
    } else if (twiceR === absDen) {
      roundUp = (q % 2n) !== 0n;
    }
  }
  const mag = roundUp ? q + 1n : q;
  return negative ? -mag : mag;
}

export class Decimal {
  readonly unscaled: bigint;
  readonly scale: number;

  private constructor(unscaled: bigint, scale: number) {
    if (scale < 0 || !Number.isInteger(scale) || scale > DEFAULT_MAX_SCALE + 12) {
      throw new Error(`Invalid Decimal scale: ${scale}`);
    }
    this.unscaled = unscaled === 0n ? 0n : unscaled;
    this.scale = this.unscaled === 0n ? 0 : scale;
  }

  static readonly ZERO = new Decimal(0n, 0);
  static readonly ONE = new Decimal(1n, 0);

  static from(value: DecimalInput): Decimal {
    if (value instanceof Decimal) return value;
    if (typeof value === 'bigint') return new Decimal(value, 0);
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new Error(`Non-finite number passed to Decimal: ${value}`);
      }
      // Convert scientific notation safely (e.g. 1e-7)
      const str = value.toString();
      if (/[eE]/.test(str)) {
        return Decimal.fromScientific(str);
      }
      return Decimal.fromString(str);
    }
    return Decimal.fromString(value);
  }

  static fromMoneyString(value: string): Decimal {
    return Decimal.from(value).round(0, 'HALF_UP');
  }

  static fromScaled(unscaled: bigint, scale: number): Decimal {
    return new Decimal(unscaled, scale);
  }

  private static fromScientific(raw: string): Decimal {
    const m = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(raw.trim());
    if (!m) throw new Error(`Invalid scientific decimal: ${raw}`);
    const sign = m[1] === '-' ? -1n : 1n;
    const intPart = m[2];
    const fracPart = m[3] || '';
    const exp = Number(m[4]);
    const digits = intPart + fracPart;
    const baseScale = fracPart.length - exp;
    if (baseScale >= 0) {
      return new Decimal(sign * BigInt(digits), baseScale);
    }
    return new Decimal(sign * BigInt(digits) * pow10(-baseScale), 0);
  }

  private static fromString(raw: string): Decimal {
    const s = normalizeNumericString(raw);
    if (/[eE]/.test(s)) return Decimal.fromScientific(s);
    const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(s);
    if (!m) {
      throw new Error(`Invalid decimal string: "${raw}"`);
    }
    const sign = m[1] === '-' ? -1n : 1n;
    const intPart = m[2];
    const fracPart = m[3] || '';
    const unscaled = sign * BigInt(intPart + fracPart);
    return new Decimal(unscaled, fracPart.length);
  }

  private static align(a: Decimal, b: Decimal): { ua: bigint; ub: bigint; scale: number } {
    if (a.scale === b.scale) {
      return { ua: a.unscaled, ub: b.unscaled, scale: a.scale };
    }
    if (a.scale > b.scale) {
      return {
        ua: a.unscaled,
        ub: b.unscaled * pow10(a.scale - b.scale),
        scale: a.scale,
      };
    }
    return {
      ua: a.unscaled * pow10(b.scale - a.scale),
      ub: b.unscaled,
      scale: b.scale,
    };
  }

  add(other: DecimalInput): Decimal {
    const b = Decimal.from(other);
    const { ua, ub, scale } = Decimal.align(this, b);
    return new Decimal(ua + ub, scale);
  }

  sub(other: DecimalInput): Decimal {
    const b = Decimal.from(other);
    const { ua, ub, scale } = Decimal.align(this, b);
    return new Decimal(ua - ub, scale);
  }

  mul(other: DecimalInput): Decimal {
    const b = Decimal.from(other);
    return new Decimal(this.unscaled * b.unscaled, this.scale + b.scale);
  }

  div(other: DecimalInput, scale = DEFAULT_MAX_SCALE, mode: RoundingMode = 'HALF_UP'): Decimal {
    const b = Decimal.from(other);
    if (b.unscaled === 0n) {
      throw new Error('Division by zero in Decimal');
    }
    const shift = scale + b.scale - this.scale;
    const num = shift >= 0 ? this.unscaled * pow10(shift) : this.unscaled;
    const den = shift >= 0 ? b.unscaled : b.unscaled * pow10(-shift);
    return new Decimal(divAndRound(num, den, mode), scale);
  }

  percentOf(percent: DecimalInput, scale = 0, mode: RoundingMode = 'HALF_UP'): Decimal {
    return this.mul(percent).div(100, scale, mode);
  }

  round(targetScale: number, mode: RoundingMode = 'HALF_UP'): Decimal {
    if (targetScale < 0 || !Number.isInteger(targetScale)) {
      throw new Error(`Invalid rounding scale: ${targetScale}`);
    }
    if (this.scale <= targetScale) {
      return new Decimal(this.unscaled * pow10(targetScale - this.scale), targetScale);
    }
    const factor = pow10(this.scale - targetScale);
    return new Decimal(divAndRound(this.unscaled, factor, mode), targetScale);
  }

  abs(): Decimal {
    return new Decimal(absBigInt(this.unscaled), this.scale);
  }

  neg(): Decimal {
    return new Decimal(-this.unscaled, this.scale);
  }

  cmp(other: DecimalInput): -1 | 0 | 1 {
    const { ua, ub } = Decimal.align(this, Decimal.from(other));
    if (ua < ub) return -1;
    if (ua > ub) return 1;
    return 0;
  }

  eq(other: DecimalInput): boolean {
    return this.cmp(other) === 0;
  }

  lt(other: DecimalInput): boolean {
    return this.cmp(other) === -1;
  }

  lte(other: DecimalInput): boolean {
    return this.cmp(other) <= 0;
  }

  gt(other: DecimalInput): boolean {
    return this.cmp(other) === 1;
  }

  gte(other: DecimalInput): boolean {
    return this.cmp(other) >= 0;
  }

  isZero(): boolean {
    return this.unscaled === 0n;
  }

  isNegative(): boolean {
    return this.unscaled < 0n;
  }

  isPositive(): boolean {
    return this.unscaled > 0n;
  }

  /**
   * Formats exact canonical decimal string without trailing fractional zeros
   * (unless fixedScale is requested). Safe for SQL DECIMAL parameters and JSON DTOs.
   */
  toString(fixedScale?: number): string {
    const value = fixedScale !== undefined ? this.round(fixedScale, 'HALF_UP') : this;
    if (value.unscaled === 0n) {
      if (fixedScale && fixedScale > 0) return `0.${'0'.repeat(fixedScale)}`;
      return '0';
    }
    const negative = value.unscaled < 0n;
    const digits = absBigInt(value.unscaled).toString();
    if (value.scale === 0) {
      return negative ? `-${digits}` : digits;
    }
    const padded = digits.padStart(value.scale + 1, '0');
    const splitIdx = padded.length - value.scale;
    const intPart = padded.slice(0, splitIdx);
    let fracPart = padded.slice(splitIdx);
    if (fixedScale === undefined) {
      fracPart = fracPart.replace(/0+$/, '');
    }
    const body = fracPart ? `${intPart}.${fracPart}` : intPart;
    return negative ? `-${body}` : body;
  }

  toSQLDecimal19_0(): string {
    const rounded = this.round(0, 'HALF_UP');
    const max = 9999999999999999999n;
    if (absBigInt(rounded.unscaled) > max) {
      throw new Error(`Value exceeds DECIMAL(19,0) range: ${rounded.toString()}`);
    }
    return rounded.toString(0);
  }

  toSQLDecimal19_4(): string {
    const rounded = this.round(4, 'HALF_UP');
    const max = 9999999999999999999n;
    if (absBigInt(rounded.unscaled) > max) {
      throw new Error(`Value exceeds DECIMAL(19,4) range: ${rounded.toString()}`);
    }
    return rounded.toString(4);
  }

  /**
   * Splits a total across weighted parts such that the sum of returned parts
   * equals the exact total (remainder distributed deterministically by largest remainder).
   */
  allocate(weights: DecimalInput[], scale = 0): Decimal[] {
    if (weights.length === 0) return [];
    const wDecs = weights.map((w) => Decimal.from(w));
    const totalWeight = sumDecimals(wDecs);
    if (totalWeight.isZero() || totalWeight.isNegative()) {
      throw new Error('Allocation weights must sum to a positive value');
    }

    const scaledTotal = this.round(scale, 'HALF_UP').unscaled;
    const exactParts = wDecs.map((w, idx) => {
      const scaled = Decimal.fromScaled(scaledTotal, scale).mul(w).div(totalWeight, scale + 6, 'TRUNC');
      const truncated = scaled.round(scale, 'TRUNC');
      const remainder = scaled.sub(truncated).abs();
      return { idx, truncated, remainder };
    });

    const allocatedSum = exactParts.reduce((s, p) => s + p.truncated.unscaled, 0n);
    const diff = scaledTotal - allocatedSum;
    const step = diff >= 0n ? 1n : -1n;
    const stepsNeeded = absBigInt(diff);

    const ranked = [...exactParts].sort((a, b) => {
      const c = b.remainder.cmp(a.remainder);
      return c !== 0 ? c : a.idx - b.idx;
    });

    for (let i = 0n; i < stepsNeeded; i++) {
      const target = ranked[Number(i % BigInt(ranked.length))];
      target.truncated = new Decimal(target.truncated.unscaled + step, scale);
    }

    return exactParts.map((p) => p.truncated);
  }
}

export function sumDecimals(values: DecimalInput[]): Decimal {
  let acc = Decimal.ZERO;
  for (const v of values) {
    acc = acc.add(v);
  }
  return acc;
}

export interface ExactInvoiceLineInput {
  quantity: DecimalInput;
  unitPrice: DecimalInput;
  lineDiscount?: DecimalInput;
}

export interface ExactInvoiceLineResult {
  quantity: string; // DECIMAL(19,4)
  unitPrice: string; // DECIMAL(19,0)
  grossAmount: string; // DECIMAL(19,0)
  lineDiscount: string; // DECIMAL(19,0)
  netAmount: string; // DECIMAL(19,0)
}

export interface ExactInvoiceTotalsResult {
  lines: ExactInvoiceLineResult[];
  subtotal: string;
  lineDiscountTotal: string;
  orderDiscount: string;
  taxableAmount: string;
  taxPercent: string;
  taxAmount: string;
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
}

/**
 * Computes invoice lines, discounts, configurable tax rate, and remaining balance
 * strictly using exact BigInt Decimal arithmetic (zero floating-point drift).
 */
export function calculateExactInvoiceTotals(input: {
  items: ExactInvoiceLineInput[];
  orderDiscount?: DecimalInput;
  taxPercent?: DecimalInput;
  paidAmount?: DecimalInput;
  roundingMode?: RoundingMode;
}): ExactInvoiceTotalsResult {
  const mode = input.roundingMode ?? 'HALF_UP';
  const taxPct = Decimal.from(input.taxPercent ?? 0);
  if (taxPct.isNegative() || taxPct.gt(100)) {
    throw new Error('Tax percent must be between 0 and 100');
  }

  let subtotalDec = Decimal.ZERO;
  let lineDiscountTotalDec = Decimal.ZERO;
  let netAfterLineDec = Decimal.ZERO;

  const lines: ExactInvoiceLineResult[] = input.items.map((item) => {
    const qty = Decimal.from(item.quantity).round(4, mode);
    if (!qty.isPositive()) {
      throw new Error('Invoice item quantity must be strictly positive');
    }
    const unitPrice = Decimal.from(item.unitPrice).round(0, mode);
    if (unitPrice.isNegative()) {
      throw new Error('Invoice item unit price cannot be negative');
    }
    const gross = qty.mul(unitPrice).round(0, mode);
    const lineDisc = Decimal.from(item.lineDiscount ?? 0).round(0, mode);
    if (lineDisc.isNegative() || lineDisc.gt(gross)) {
      throw new Error('Line discount must be between 0 and gross line amount');
    }
    const net = gross.sub(lineDisc);

    subtotalDec = subtotalDec.add(gross);
    lineDiscountTotalDec = lineDiscountTotalDec.add(lineDisc);
    netAfterLineDec = netAfterLineDec.add(net);

    return {
      quantity: qty.toSQLDecimal19_4(),
      unitPrice: unitPrice.toSQLDecimal19_0(),
      grossAmount: gross.toSQLDecimal19_0(),
      lineDiscount: lineDisc.toSQLDecimal19_0(),
      netAmount: net.toSQLDecimal19_0(),
    };
  });

  const orderDisc = Decimal.from(input.orderDiscount ?? 0).round(0, mode);
  if (orderDisc.isNegative() || orderDisc.gt(netAfterLineDec)) {
    throw new Error('Order discount must be between 0 and invoice net subtotal');
  }

  const taxable = netAfterLineDec.sub(orderDisc);
  const taxAmount = taxPct.isZero() ? Decimal.ZERO : taxable.percentOf(taxPct, 0, mode);
  const total = taxable.add(taxAmount);
  const paid = Decimal.from(input.paidAmount ?? 0).round(0, mode);
  if (paid.isNegative()) {
    throw new Error('Paid amount cannot be negative');
  }
  const remaining = total.sub(paid);

  return {
    lines,
    subtotal: subtotalDec.toSQLDecimal19_0(),
    lineDiscountTotal: lineDiscountTotalDec.toSQLDecimal19_0(),
    orderDiscount: orderDisc.toSQLDecimal19_0(),
    taxableAmount: taxable.toSQLDecimal19_0(),
    taxPercent: taxPct.toString(),
    taxAmount: taxAmount.toSQLDecimal19_0(),
    totalAmount: total.toSQLDecimal19_0(),
    paidAmount: paid.toSQLDecimal19_0(),
    remainingAmount: remaining.toSQLDecimal19_0(),
  };
}
