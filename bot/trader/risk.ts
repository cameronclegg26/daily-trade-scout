// Position size, leverage, daily stops, and first-live-day dollar cap.

import {
  DAILY_STOP_R,
  DAILY_TARGET_R,
  DEFAULT_RISK_PCT,
  MAX_DAY_LOSSES,
  MAX_LEVERAGE,
  MAX_OPEN_PER_SYMBOL,
  MAX_OPEN_TOTAL,
  MAX_RISK_PCT,
} from "./config.js";

export type SizeInput = {
  equity: number;
  entry: number;
  stop: number;
  riskPct?: number;
  firstDayCapUsd?: number | null;
  sizeDecimals?: number;
};

export type SizeResult = {
  ok: boolean;
  reason: string | null;
  riskUsd: number;
  size: number;
  notional: number;
  leverage: number;
  stopDistance: number;
};

export type DayState = {
  date: string;
  realizedR: number;
  losses: number;
  halted: boolean;
  haltReason: string | null;
};

export type OpenSlot = {
  symbol: string;
  side: "long" | "short";
};

export function clampRiskPct(requested = DEFAULT_RISK_PCT): number {
  if (!Number.isFinite(requested) || requested <= 0) return DEFAULT_RISK_PCT;
  return Math.min(MAX_RISK_PCT, requested);
}

export function sizePosition(input: SizeInput): SizeResult {
  const empty = (reason: string): SizeResult => ({
    ok: false,
    reason,
    riskUsd: 0,
    size: 0,
    notional: 0,
    leverage: 0,
    stopDistance: 0,
  });
  if (!(input.equity > 0) || !(input.entry > 0) || !(input.stop > 0)) return empty("equity, entry, and stop must be positive");
  const stopDistance = Math.abs(input.entry - input.stop);
  if (!(stopDistance > 0)) return empty("stop distance is zero");
  const riskPct = clampRiskPct(input.riskPct ?? DEFAULT_RISK_PCT);
  let riskUsd = input.equity * riskPct;
  if (input.firstDayCapUsd != null && input.firstDayCapUsd > 0) riskUsd = Math.min(riskUsd, input.firstDayCapUsd);
  let size = riskUsd / stopDistance;
  let notional = size * input.entry;
  let leverage = notional / input.equity;
  if (leverage > MAX_LEVERAGE) {
    size = (input.equity * MAX_LEVERAGE) / input.entry;
    notional = size * input.entry;
    leverage = MAX_LEVERAGE;
    riskUsd = size * stopDistance;
  }
  const decimals = input.sizeDecimals ?? 4;
  const factor = 10 ** decimals;
  size = Math.floor(size * factor) / factor;
  notional = size * input.entry;
  leverage = input.equity > 0 ? notional / input.equity : 0;
  riskUsd = size * stopDistance;
  if (!(size > 0)) return empty("size rounds to zero");
  if (leverage > MAX_LEVERAGE + 1e-9) return empty("leverage cap");
  return { ok: true, reason: null, riskUsd, size, notional, leverage, stopDistance };
}

export function emptyDay(date: string): DayState {
  return { date, realizedR: 0, losses: 0, halted: false, haltReason: null };
}

export function applyClose(day: DayState, rMultiple: number): DayState {
  const next: DayState = {
    ...day,
    realizedR: day.realizedR + rMultiple,
    losses: day.losses + (rMultiple < 0 ? 1 : 0),
  };
  return withDailyStop(next);
}

export function withDailyStop(day: DayState): DayState {
  if (day.realizedR <= DAILY_STOP_R) return { ...day, halted: true, haltReason: "daily stop -2R" };
  if (day.losses >= MAX_DAY_LOSSES) return { ...day, halted: true, haltReason: "daily stop 2 losses" };
  if (day.realizedR >= DAILY_TARGET_R) return { ...day, halted: true, haltReason: "daily target +3R" };
  return day;
}

export function canOpen(open: readonly OpenSlot[], symbol: string): { ok: boolean; reason: string | null } {
  if (open.length >= MAX_OPEN_TOTAL) return { ok: false, reason: "max 2 open positions" };
  if (open.filter((row) => row.symbol === symbol).length >= MAX_OPEN_PER_SYMBOL) {
    return { ok: false, reason: "max 1 open position per symbol" };
  }
  return { ok: true, reason: null };
}

export function neverWidenStop(side: "long" | "short", current: number, proposed: number): number {
  if (side === "long") return Math.max(current, proposed);
  return Math.min(current, proposed);
}

export function dailyLossUsd(equity: number, riskPct: number): number {
  return equity * clampRiskPct(riskPct) * Math.abs(DAILY_STOP_R);
}
