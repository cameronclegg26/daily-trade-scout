// MT5 lot sizing from live symbol_info. Rounds down so risk never exceeds the dollar cap.

export type SymbolTradeInfo = {
  trade_tick_value: number;
  trade_tick_value_loss?: number;
  trade_tick_size: number;
  volume_min: number;
  volume_max: number;
  volume_step: number;
  digits?: number;
};

export function stepDecimals(step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return 0;
  const fixed = step.toFixed(12).replace(/0+$/, "").replace(/\.$/, "");
  const dot = fixed.indexOf(".");
  return dot === -1 ? 0 : fixed.length - dot - 1;
}

export function roundDownToStep(value: number, step: number): number {
  if (!(value > 0) || !(step > 0)) return 0;
  const scaled = Math.floor((value + step * 1e-9) / step);
  if (scaled <= 0) return 0;
  return Number((scaled * step).toFixed(stepDecimals(step)));
}

/** Dollars lost by 1.00 lot if price moves `stopDistance` against the trade. */
export function lossPerLot(stopDistance: number, info: SymbolTradeInfo): number | null {
  if (!(stopDistance > 0) || !(info.trade_tick_size > 0)) return null;
  const tickValue = Math.max(info.trade_tick_value, info.trade_tick_value_loss ?? 0);
  if (!(tickValue > 0)) return null;
  return (stopDistance / info.trade_tick_size) * tickValue;
}

export function lotsForRisk(riskUsd: number, stopDistance: number, info: SymbolTradeInfo): number | null {
  const perLot = lossPerLot(stopDistance, info);
  if (perLot == null || !(riskUsd > 0)) return null;
  const step = info.volume_step > 0 ? info.volume_step : 0.01;
  let lots = roundDownToStep(riskUsd / perLot, step);
  const maxLots = roundDownToStep(info.volume_max, step);
  if (maxLots > 0 && lots > maxLots) lots = maxLots;
  while (lots + 1e-12 >= info.volume_min && lots * perLot > riskUsd + 1e-8) {
    lots = roundDownToStep(lots - step, step);
  }
  if (!(lots + 1e-12 >= info.volume_min)) return null;
  if (lots * perLot > riskUsd + 1e-8) return null;
  return lots;
}

export function halfLots(volume: number, step: number, minQty: number): number | null {
  const half = roundDownToStep(volume * 0.5, step);
  const rest = roundDownToStep(volume - half, step);
  if (half + 1e-12 < minQty || rest + 1e-12 < minQty) return null;
  return half;
}

export function plannedRiskUsd(lots: number, stopDistance: number, info: SymbolTradeInfo): number | null {
  const perLot = lossPerLot(stopDistance, info);
  if (perLot == null) return null;
  return lots * perLot;
}
