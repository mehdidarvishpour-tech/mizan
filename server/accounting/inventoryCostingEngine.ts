import { Decimal, type DecimalInput } from '../../shared/decimal.ts';

export type CostingMethod = 'fifo' | 'weighted_avg';

export type CostingEventType =
  | 'purchase'
  | 'sale'
  | 'sale_return'
  | 'purchase_return'
  | 'transfer'
  | 'shortage'
  | 'surplus'
  | 'stocktaking';

export interface CostingEvent {
  id: string;
  date: string;
  type: CostingEventType;
  warehouseId: string;
  toWarehouseId?: string;
  /** Positive quantity for all ops except stocktaking (where this is physical counted qty) */
  quantity: DecimalInput;
  /** Required for purchase / purchase_return / surplus; optional fallback for sale_return */
  unitCost?: DecimalInput;
  /** Optional explicit cost for sale_return (e.g. original invoice COGS unit cost) */
  originalSaleUnitCost?: DecimalInput;
}

export interface CostingLayer {
  qty: Decimal;
  unitCost: Decimal;
}

export interface WarehouseCostState {
  warehouseId: string;
  layers: CostingLayer[];
  qty: Decimal;
  value: Decimal;
  avgCost: Decimal;
  /** Accumulated outbound quantity issued while stock was negative (deferred valuation) */
  negativeDeficitQty: Decimal;
}

export interface CostingEventResult {
  id: string;
  type: CostingEventType;
  warehouseId: string;
  toWarehouseId?: string;
  quantityDelta: string;
  /** Total cost assigned to this event (positive for COGS/loss/return value) */
  costAmount: string;
  unitCostApplied: string;
  endingWarehouseQty: string;
  endingWarehouseValue: string;
}

export interface InventoryCostingSummary {
  method: CostingMethod;
  events: CostingEventResult[];
  totalCogs: string;
  totalShortageLoss: string;
  totalSurplusGain: string;
  endingQuantity: string;
  endingValue: string;
  endingUnitCost: string;
  perWarehouse: Record<
    string,
    {
      quantity: string;
      value: string;
      avgUnitCost: string;
    }
  >;
}

function d(val: DecimalInput | undefined): Decimal {
  if (val === undefined || val === null || val === '') return Decimal.ZERO;
  return Decimal.from(val);
}

function getOrInitWarehouse(map: Map<string, WarehouseCostState>, warehouseId: string): WarehouseCostState {
  let state = map.get(warehouseId);
  if (!state) {
    state = {
      warehouseId,
      layers: [],
      qty: Decimal.ZERO,
      value: Decimal.ZERO,
      avgCost: Decimal.ZERO,
      negativeDeficitQty: Decimal.ZERO,
    };
    map.set(warehouseId, state);
  }
  return state;
}

function roundMoney(val: Decimal): Decimal {
  return val.round(0, 'HALF_UP');
}

function addInbound(
  state: WarehouseCostState,
  method: CostingMethod,
  qty: Decimal,
  unitCost: Decimal
): void {
  const addedValue = roundMoney(qty.mul(unitCost));
  if (method === 'fifo') {
    state.layers.push({ qty, unitCost });
    state.qty = state.qty.add(qty);
    state.value = state.value.add(addedValue);
  } else {
    state.qty = state.qty.add(qty);
    state.value = state.value.add(addedValue);
    if (state.qty.isPositive()) {
      state.avgCost = state.value.div(state.qty, 6);
    }
  }
  if (state.negativeDeficitQty.isPositive()) {
    const cleared = qty.cmp(state.negativeDeficitQty) <= 0 ? qty : state.negativeDeficitQty;
    state.negativeDeficitQty = state.negativeDeficitQty.sub(cleared);
  }
}

function consumeOutbound(
  state: WarehouseCostState,
  method: CostingMethod,
  qtyNeeded: Decimal,
  allowNegativeStock: boolean,
  fallbackCost: Decimal
): { totalCost: Decimal; consumedLayers: CostingLayer[] } {
  if (qtyNeeded.cmp(state.qty) > 0 && !allowNegativeStock) {
    throw new Error(
      `موجودی منفی مجاز نیست: موجودی فعلی انبار «${state.warehouseId}» برابر ${state.qty.toString()} و مقدار خروجی ${qtyNeeded.toString()} است.`
    );
  }

  const consumedLayers: CostingLayer[] = [];
  let totalCost = Decimal.ZERO;

  if (method === 'fifo') {
    let remaining = qtyNeeded;
    while (remaining.isPositive() && state.layers.length > 0) {
      const head = state.layers[0];
      const take = remaining.cmp(head.qty) <= 0 ? remaining : head.qty;
      const layerCost = roundMoney(take.mul(head.unitCost));
      totalCost = totalCost.add(layerCost);
      consumedLayers.push({ qty: take, unitCost: head.unitCost });
      head.qty = head.qty.sub(take);
      remaining = remaining.sub(take);
      if (head.qty.isZero()) {
        state.layers.shift();
      }
    }
    if (remaining.isPositive()) {
      // Only reachable when allowNegativeStock === true
      const estCost = roundMoney(remaining.mul(fallbackCost));
      totalCost = totalCost.add(estCost);
      consumedLayers.push({ qty: remaining, unitCost: fallbackCost });
      state.negativeDeficitQty = state.negativeDeficitQty.add(remaining);
    }
    state.qty = state.qty.sub(qtyNeeded);
    state.value = state.value.sub(totalCost);
    return { totalCost: roundMoney(totalCost), consumedLayers };
  }

  // Weighted average (moving weighted average across chronological events)
  const effectiveUnit = state.avgCost.isPositive() ? state.avgCost : fallbackCost;
  if (qtyNeeded.cmp(state.qty) === 0 && state.qty.isPositive()) {
    // Exact depletion — avoid rounding residue leaving phantom 1-rial balance
    totalCost = roundMoney(state.value);
    state.qty = Decimal.ZERO;
    state.value = Decimal.ZERO;
  } else if (qtyNeeded.cmp(state.qty) > 0) {
    // Negative stock allowed
    const deficit = qtyNeeded.sub(state.qty);
    const availableVal = state.qty.isPositive() ? state.value : Decimal.ZERO;
    const deficitVal = roundMoney(deficit.mul(effectiveUnit));
    totalCost = roundMoney(availableVal.add(deficitVal));
    state.qty = state.qty.sub(qtyNeeded);
    state.value = state.value.sub(totalCost);
    state.negativeDeficitQty = state.negativeDeficitQty.add(deficit);
  } else {
    totalCost = roundMoney(qtyNeeded.mul(effectiveUnit));
    state.qty = state.qty.sub(qtyNeeded);
    state.value = state.value.sub(totalCost);
  }
  consumedLayers.push({ qty: qtyNeeded, unitCost: effectiveUnit });
  return { totalCost, consumedLayers };
}

/**
 * Pure exact-Decimal inventory costing engine supporting FIFO and Weighted Average
 * across multi-warehouse transfers, purchase returns, sale returns, shortages,
 * surpluses, negative inventory rules, and stocktaking variances.
 */
export function runInventoryCostingLedger(params: {
  method: CostingMethod;
  events: CostingEvent[];
  allowNegativeStock?: boolean;
  fallbackUnitCost?: DecimalInput;
}): InventoryCostingSummary {
  const { method, events, allowNegativeStock = false } = params;
  const fallback = d(params.fallbackUnitCost);
  const warehouses = new Map<string, WarehouseCostState>();
  const results: CostingEventResult[] = [];
  let totalCogs = Decimal.ZERO;
  let totalShortageLoss = Decimal.ZERO;
  let totalSurplusGain = Decimal.ZERO;
  let lastKnownUnitCost = fallback;

  for (const ev of events) {
    const state = getOrInitWarehouse(warehouses, ev.warehouseId);
    const qty = d(ev.quantity);
    if (ev.type !== 'stocktaking' && !qty.isPositive()) {
      throw new Error(`تعداد در رویداد «${ev.id}» باید بزرگ‌تر از صفر باشد.`);
    }

    switch (ev.type) {
      case 'purchase': {
        const uc = d(ev.unitCost);
        if (uc.isNegative()) throw new Error(`بهای واحد خرید در «${ev.id}» نمی‌تواند منفی باشد.`);
        lastKnownUnitCost = uc;
        addInbound(state, method, qty, uc);
        results.push({
          id: ev.id,
          type: ev.type,
          warehouseId: ev.warehouseId,
          quantityDelta: qty.toString(),
          costAmount: roundMoney(qty.mul(uc)).toSQLDecimal19_0(),
          unitCostApplied: roundMoney(uc).toSQLDecimal19_0(),
          endingWarehouseQty: state.qty.toString(),
          endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
        });
        break;
      }

      case 'sale': {
        const out = consumeOutbound(state, method, qty, allowNegativeStock, lastKnownUnitCost);
        totalCogs = totalCogs.add(out.totalCost);
        const effUc = out.totalCost.div(qty, 2).round(0, 'HALF_UP');
        results.push({
          id: ev.id,
          type: ev.type,
          warehouseId: ev.warehouseId,
          quantityDelta: qty.neg().toString(),
          costAmount: out.totalCost.toSQLDecimal19_0(),
          unitCostApplied: effUc.toSQLDecimal19_0(),
          endingWarehouseQty: state.qty.toString(),
          endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
        });
        break;
      }

      case 'sale_return': {
        const uc = d(ev.originalSaleUnitCost ?? ev.unitCost ?? (state.avgCost.isPositive() ? state.avgCost : lastKnownUnitCost));
        addInbound(state, method, qty, uc);
        const costVal = roundMoney(qty.mul(uc));
        totalCogs = totalCogs.sub(costVal);
        results.push({
          id: ev.id,
          type: ev.type,
          warehouseId: ev.warehouseId,
          quantityDelta: qty.toString(),
          costAmount: costVal.toSQLDecimal19_0(),
          unitCostApplied: roundMoney(uc).toSQLDecimal19_0(),
          endingWarehouseQty: state.qty.toString(),
          endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
        });
        break;
      }

      case 'purchase_return': {
        const explicitUc = d(ev.unitCost);
        if (explicitUc.isPositive()) {
          if (qty.cmp(state.qty) > 0 && !allowNegativeStock) {
            throw new Error(`موجودی انبار «${ev.warehouseId}» برای برگشت از خرید کافی نیست.`);
          }
          const costVal = roundMoney(qty.mul(explicitUc));
          if (method === 'fifo') {
            // Remove matching layer cost first (or oldest available layer)
            let remaining = qty;
            for (let i = state.layers.length - 1; i >= 0 && remaining.isPositive(); i--) {
              if (state.layers[i].unitCost.cmp(explicitUc) === 0) {
                const take = remaining.cmp(state.layers[i].qty) <= 0 ? remaining : state.layers[i].qty;
                state.layers[i].qty = state.layers[i].qty.sub(take);
                remaining = remaining.sub(take);
                if (state.layers[i].qty.isZero()) state.layers.splice(i, 1);
              }
            }
            if (remaining.isPositive()) {
              // Fallback: drain from remaining layers
              consumeOutbound(state, 'fifo', remaining, allowNegativeStock, explicitUc);
            } else {
              state.qty = state.qty.sub(qty);
              state.value = state.value.sub(costVal);
            }
          } else {
            state.qty = state.qty.sub(qty);
            state.value = state.value.sub(costVal);
            state.avgCost = state.qty.isPositive() ? state.value.div(state.qty, 6) : Decimal.ZERO;
          }
          results.push({
            id: ev.id,
            type: ev.type,
            warehouseId: ev.warehouseId,
            quantityDelta: qty.neg().toString(),
            costAmount: costVal.toSQLDecimal19_0(),
            unitCostApplied: roundMoney(explicitUc).toSQLDecimal19_0(),
            endingWarehouseQty: state.qty.toString(),
            endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
          });
        } else {
          const out = consumeOutbound(state, method, qty, allowNegativeStock, lastKnownUnitCost);
          results.push({
            id: ev.id,
            type: ev.type,
            warehouseId: ev.warehouseId,
            quantityDelta: qty.neg().toString(),
            costAmount: out.totalCost.toSQLDecimal19_0(),
            unitCostApplied: out.totalCost.div(qty, 2).round(0, 'HALF_UP').toSQLDecimal19_0(),
            endingWarehouseQty: state.qty.toString(),
            endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
          });
        }
        break;
      }

      case 'transfer': {
        if (!ev.toWarehouseId || ev.toWarehouseId === ev.warehouseId) {
          throw new Error(`انتقال بین انبار در «${ev.id}» نیازمند انبار مقصد معتبر و متمایز است.`);
        }
        const out = consumeOutbound(state, method, qty, allowNegativeStock, lastKnownUnitCost);
        const dest = getOrInitWarehouse(warehouses, ev.toWarehouseId);
        // Transfer preserves exact cost layers in FIFO and exact transferred value in weighted avg
        if (method === 'fifo') {
          for (const layer of out.consumedLayers) {
            addInbound(dest, 'fifo', layer.qty, layer.unitCost);
          }
        } else {
          const uc = out.totalCost.div(qty, 6);
          addInbound(dest, 'weighted_avg', qty, uc);
        }
        results.push({
          id: ev.id,
          type: ev.type,
          warehouseId: ev.warehouseId,
          toWarehouseId: ev.toWarehouseId,
          quantityDelta: qty.neg().toString(),
          costAmount: out.totalCost.toSQLDecimal19_0(),
          unitCostApplied: out.totalCost.div(qty, 2).round(0, 'HALF_UP').toSQLDecimal19_0(),
          endingWarehouseQty: state.qty.toString(),
          endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
        });
        break;
      }

      case 'shortage': {
        const out = consumeOutbound(state, method, qty, allowNegativeStock, lastKnownUnitCost);
        totalShortageLoss = totalShortageLoss.add(out.totalCost);
        results.push({
          id: ev.id,
          type: ev.type,
          warehouseId: ev.warehouseId,
          quantityDelta: qty.neg().toString(),
          costAmount: out.totalCost.toSQLDecimal19_0(),
          unitCostApplied: out.totalCost.div(qty, 2).round(0, 'HALF_UP').toSQLDecimal19_0(),
          endingWarehouseQty: state.qty.toString(),
          endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
        });
        break;
      }

      case 'surplus': {
        const uc = d(ev.unitCost ?? (state.avgCost.isPositive() ? state.avgCost : lastKnownUnitCost));
        addInbound(state, method, qty, uc);
        const val = roundMoney(qty.mul(uc));
        totalSurplusGain = totalSurplusGain.add(val);
        results.push({
          id: ev.id,
          type: ev.type,
          warehouseId: ev.warehouseId,
          quantityDelta: qty.toString(),
          costAmount: val.toSQLDecimal19_0(),
          unitCostApplied: roundMoney(uc).toSQLDecimal19_0(),
          endingWarehouseQty: state.qty.toString(),
          endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
        });
        break;
      }

      case 'stocktaking': {
        const variance = qty.sub(state.qty);
        if (variance.isZero()) {
          results.push({
            id: ev.id,
            type: ev.type,
            warehouseId: ev.warehouseId,
            quantityDelta: '0',
            costAmount: '0',
            unitCostApplied: '0',
            endingWarehouseQty: state.qty.toString(),
            endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
          });
        } else if (variance.isPositive()) {
          const uc = d(ev.unitCost ?? (state.avgCost.isPositive() ? state.avgCost : lastKnownUnitCost));
          addInbound(state, method, variance, uc);
          const val = roundMoney(variance.mul(uc));
          totalSurplusGain = totalSurplusGain.add(val);
          results.push({
            id: ev.id,
            type: ev.type,
            warehouseId: ev.warehouseId,
            quantityDelta: variance.toString(),
            costAmount: val.toSQLDecimal19_0(),
            unitCostApplied: roundMoney(uc).toSQLDecimal19_0(),
            endingWarehouseQty: state.qty.toString(),
            endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
          });
        } else {
          const shortageQty = variance.abs();
          const out = consumeOutbound(state, method, shortageQty, allowNegativeStock, lastKnownUnitCost);
          totalShortageLoss = totalShortageLoss.add(out.totalCost);
          results.push({
            id: ev.id,
            type: ev.type,
            warehouseId: ev.warehouseId,
            quantityDelta: variance.toString(),
            costAmount: out.totalCost.toSQLDecimal19_0(),
            unitCostApplied: out.totalCost.div(shortageQty, 2).round(0, 'HALF_UP').toSQLDecimal19_0(),
            endingWarehouseQty: state.qty.toString(),
            endingWarehouseValue: roundMoney(state.value).toSQLDecimal19_0(),
          });
        }
        break;
      }
    }
  }

  let endQty = Decimal.ZERO;
  let endVal = Decimal.ZERO;
  const perWarehouse: InventoryCostingSummary['perWarehouse'] = {};
  for (const [whId, st] of warehouses.entries()) {
    endQty = endQty.add(st.qty);
    endVal = endVal.add(roundMoney(st.value));
    const avg = st.qty.isPositive() ? st.value.div(st.qty, 2).round(0, 'HALF_UP') : Decimal.ZERO;
    perWarehouse[whId] = {
      quantity: st.qty.toString(),
      value: roundMoney(st.value).toSQLDecimal19_0(),
      avgUnitCost: avg.toSQLDecimal19_0(),
    };
  }

  const endUc = endQty.isPositive() ? endVal.div(endQty, 2).round(0, 'HALF_UP') : Decimal.ZERO;

  return {
    method,
    events: results,
    totalCogs: roundMoney(totalCogs).toSQLDecimal19_0(),
    totalShortageLoss: roundMoney(totalShortageLoss).toSQLDecimal19_0(),
    totalSurplusGain: roundMoney(totalSurplusGain).toSQLDecimal19_0(),
    endingQuantity: endQty.toString(),
    endingValue: roundMoney(endVal).toSQLDecimal19_0(),
    endingUnitCost: endUc.toSQLDecimal19_0(),
    perWarehouse,
  };
}
