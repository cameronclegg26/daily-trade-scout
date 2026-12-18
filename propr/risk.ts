// Prop-account risk and trade management. Pure functions. No I/O.

import { londonClock, minutesOfDay, timingBlock, type LondonClock } from "../scanner/clock.js";
import type { Side } from "../scanner/rules.js";

export type { Side };

export const WATCH_ONLY = "WATCH ONLY (before 15:15 UK rule)";
export const ENTRY_MINUTE = 15 * 60 + 15;
export const MAX_DAY_LOSSES = 2;

export type ProfileName = "5k" | "10k";

export type RiskLimits = {
  profile: ProfileName;
  accountUsd: number;
  riskUsd: number;
  dailyLossCapUsd: number;
  maxOpenRiskUsd: number;
  maxDayLosses: number;
  /** Hard ceiling: 1% of account size. */
  maxRiskUsd: number;
};

const PRESETS: Record<ProfileName, Omit<RiskLimits, "profile" | "riskUsd" | "maxDayLosses" | "maxRiskUsd">> = {
  "5k": { accountUsd: 5_000, dailyLossCapUsd: 50, maxOpenRiskUsd: 75 },
  "10k": { accountUsd: 10_000, dailyLossCapUsd: 100, maxOpenRiskUsd: 150 },
};

const DEFAULT_RISK: Record<ProfileName, number> = { "5k": 25, "10k": 50 };

export type TradeStatus = "pending" | "open" | "win" | "loss" | "scratch" | "rejected";

export type ProprTrade = {
  key: string;
  symbol: string;
  asset: string;
  side: Side;
  grade: "A+" | "A";
  entry: number;
  stop: number;
  r: number;
  target: number;
  quantity: number;
  remaining: number;
  riskUsd: number;
  openedAt: string;
  openedOn: string;
  status: TradeStatus;
  partial: boolean;
  pnl: number;
  /** Last processed bar time. Older bars are not replayed against a new stop. */
  lastBarTime: number;
  positionId: string | null;
  entryOrderId: string | null;
  stopOrderId: string | null;
  targetOrderId: string | null;
  groupId: string;
  entryIntentId: string;
  stopIntentId: string;
  targetIntentId: string;
  partialIntentId: string | null;
  /** Intent for the replacement stop. Reused if a pass retries. */
  nextStopIntentId: string | null;
  nextTargetIntentId: string | null;
  level: string | null;
};

export type Book = {
  date: string;
  dayPnl: number;
  losses: number;
  trades: ProprTrade[];
};

export type ManageAction =
  | { type: "close_half"; quantity: number }
  | { type: "move_stop"; stop: number; quantity: number }
  | { type: "resize_target"; quantity: number }
  | { type: "close_rest"; quantity: number; outcome: "win" | "loss" | "scratch" };

export type PlannedEntry = {
  entry: number;
  stop: number;
  target: number;
  r: number;
  quantity: number;
};

export function emptyBook(date: string): Book {
  return { date, dayPnl: 0, losses: 0, trades: [] };
}

export function rollBook(book: Book, date: string): Book {
  if (book.date === date) return book;
  return {
    date,
    dayPnl: 0,
    losses: 0,
    trades: book.trades.filter((trade) => trade.status === "open" || trade.status === "pending"),
  };
}

export function resolveLimits(profile: ProfileName, riskOverride: string | undefined): RiskLimits {
  const preset = PRESETS[profile];
  const maxRiskUsd = preset.accountUsd * 0.01;
  let riskUsd = DEFAULT_RISK[profile];
  if (riskOverride !== undefined && riskOverride.trim() !== "") {
    const parsed = Number(riskOverride);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error("RISK_USD must be a positive number.");
    }
    if (parsed > maxRiskUsd + 1e-6) {
      throw new Error(`RISK_USD ${parsed} exceeds the 1% ceiling of ${maxRiskUsd} on the ${profile} account.`);
    }
    riskUsd = parsed;
  }
  if (riskUsd > maxRiskUsd + 1e-6) {
    throw new Error(`Risk ${riskUsd} exceeds the 1% ceiling of ${maxRiskUsd}.`);
  }
  return { profile, ...preset, riskUsd, maxDayLosses: MAX_DAY_LOSSES, maxRiskUsd };
}

export function stepDecimals(step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return 0;
  const fixed = step.toFixed(12).replace(/0+$/, "").replace(/\.$/, "");
  const dot = fixed.indexOf(".");
  return dot === -1 ? 0 : fixed.length - dot - 1;
}

/** Round down so a fill cannot risk more than `riskUsd`. */
export function roundDownToStep(value: number, step: number): number {
  if (!(value > 0) || !(step > 0)) return 0;
  const scaled = Math.floor((value + step * 1e-9) / step);
  if (scaled <= 0) return 0;
  return Number((scaled * step).toFixed(stepDecimals(step)));
}

export function formatStep(value: number, step: number): string {
  return value.toFixed(stepDecimals(step));
}

export function priceString(value: number, digits: number): string {
  return value.toFixed(digits);
}

export function sizeForRisk(
  riskUsd: number,
  entry: number,
  stop: number,
  step: number,
  minQty: number,
  ceilingUsd?: number,
): number | null {
  if (ceilingUsd !== undefined && riskUsd > ceilingUsd + 1e-6) return null;
  const distance = Math.abs(entry - stop);
  if (!(riskUsd > 0) || !(distance > 0)) return null;
  const quantity = roundDownToStep(riskUsd / distance, step);
  if (!(quantity >= minQty)) return null;
  if (quantity * distance > riskUsd * (1 + 1e-8)) return null;
  return quantity;
}

export function planEntry(input: {
  side: Side;
  entry: number;
  stop: number;
  riskUsd: number;
  ceilingUsd: number;
  step: number;
  minQty: number;
  priceDigits: number;
}): PlannedEntry | null {
  if (input.riskUsd > input.ceilingUsd + 1e-6) return null;
  const entry = Number(input.entry.toFixed(input.priceDigits));
  const stop = Number(input.stop.toFixed(input.priceDigits));
  if (input.side === "long" && !(stop < entry)) return null;
  if (input.side === "short" && !(stop > entry)) return null;
  const quantity = sizeForRisk(input.riskUsd, entry, stop, input.step, input.minQty, input.ceilingUsd);
  if (quantity == null) return null;
  const r = Math.abs(entry - stop);
  const target = Number((input.side === "long" ? entry + 2 * r : entry - 2 * r).toFixed(input.priceDigits));
  return { entry, stop, target, r, quantity };
}

export function beforeEntryCutoff(clock: LondonClock): boolean {
  return minutesOfDay(clock) < ENTRY_MINUTE;
}

/** Weekday entries are blocked until 15:15 Europe/London. */
export function entryGate(clock: LondonClock): string | null {
  if (clock.weekday === 0 || clock.weekday === 6) return timingBlock(clock);
  if (beforeEntryCutoff(clock)) return WATCH_ONLY;
  return timingBlock(clock);
}

export function shouldFlatten(clock: LondonClock): boolean {
  const timing = timingBlock(clock);
  return timing != null && (timing.includes("weekend") || timing.includes("Friday"));
}

export function londonNow(now: Date): LondonClock {
  return londonClock(now);
}

export function openRiskUsd(trades: readonly Pick<ProprTrade, "status" | "partial" | "riskUsd">[]): number {
  return trades
    .filter((trade) => trade.status === "open" && !trade.partial)
    .reduce((sum, trade) => sum + trade.riskUsd, 0);
}

export function riskBlock(book: Book, limits: RiskLimits): string | null {
  if (book.losses >= limits.maxDayLosses) return `${book.losses} losses, no new trades today`;
  if (book.dayPnl <= -limits.dailyLossCapUsd) {
    return `day pnl ${book.dayPnl}, daily loss cap ${limits.dailyLossCapUsd}`;
  }
  if (openRiskUsd(book.trades) + limits.riskUsd > limits.maxOpenRiskUsd + 1e-9) {
    return `open risk would pass ${limits.maxOpenRiskUsd}`;
  }
  return null;
}

export function entryConflict(book: Book, symbol: string, side: Side): string | null {
  if (book.trades.some((trade) => trade.symbol === symbol && (trade.status === "open" || trade.status === "pending"))) {
    return `${symbol} already has a working position`;
  }
  if (
    book.trades.some(
      (trade) => trade.symbol === symbol && trade.side !== side && trade.openedOn === book.date && trade.status !== "rejected",
    )
  ) {
    return `${symbol} already traded the other direction today`;
  }
  return null;
}

/** A higher long stop, or a lower short stop, is tighter. The other way is ignored. */
export function tightenStop(side: Side, current: number, proposed: number): number {
  if (!Number.isFinite(proposed)) return current;
  if (side === "long") return proposed > current ? proposed : current;
  return proposed < current ? proposed : current;
}

export function halfQuantity(quantity: number, step: number, minQty: number): number | null {
  const half = roundDownToStep(quantity * 0.5, step);
  const rest = roundDownToStep(quantity - half, step);
  if (half + 1e-12 < minQty || rest + 1e-12 < minQty) return null;
  return half;
}

export function manageTrade(
  trade: ProprTrade,
  high: number,
  low: number,
  step: number,
  minQty: number,
): { trade: ProprTrade; actions: ManageAction[] } {
  if (trade.status !== "open") return { trade, actions: [] };
  const next: ProprTrade = { ...trade };
  const actions: ManageAction[] = [];
  const hitStop = next.side === "long" ? low <= next.stop : high >= next.stop;
  const oneR = next.side === "long" ? next.entry + next.r : next.entry - next.r;
  const hitOneR = next.side === "long" ? high >= oneR : low <= oneR;
  const hitTarget = next.side === "long" ? high >= next.target : low <= next.target;

  if (!next.partial && hitStop) {
    next.status = "loss";
    next.pnl = -next.riskUsd;
    next.remaining = 0;
    actions.push({ type: "close_rest", quantity: trade.remaining, outcome: "loss" });
    return { trade: next, actions };
  }

  if (!next.partial && hitOneR) {
    const half = halfQuantity(next.remaining, step, minQty);
    if (half != null) {
      next.partial = true;
      next.remaining = roundDownToStep(next.remaining - half, step);
      next.stop = tightenStop(next.side, next.stop, next.entry);
      actions.push({ type: "close_half", quantity: half });
      if (hitTarget) {
        actions.push({ type: "close_rest", quantity: next.remaining, outcome: "win" });
        next.status = "win";
        next.pnl = next.riskUsd * 1.5;
        next.remaining = 0;
        return { trade: next, actions };
      }
      actions.push({ type: "move_stop", stop: next.stop, quantity: next.remaining });
      actions.push({ type: "resize_target", quantity: next.remaining });
      return { trade: next, actions };
    }
  }

  if (next.partial && hitStop) {
    next.status = "scratch";
    next.pnl = next.riskUsd / 2;
    next.remaining = 0;
    actions.push({ type: "close_rest", quantity: trade.remaining, outcome: "scratch" });
    return { trade: next, actions };
  }

  if (hitTarget) {
    const outcomePnl = next.partial ? next.riskUsd * 1.5 : next.riskUsd * 2;
    actions.push({ type: "close_rest", quantity: next.remaining, outcome: "win" });
    next.status = "win";
    next.pnl = outcomePnl;
    next.remaining = 0;
    return { trade: next, actions };
  }

  return { trade, actions: [] };
}

export function applyBars(
  trade: ProprTrade,
  bars: readonly { time: number; high: number; low: number }[],
  step: number,
  minQty: number,
): { trade: ProprTrade; actions: ManageAction[] } {
  const actions: ManageAction[] = [];
  let current = trade;
  const fresh = bars.filter((bar) => bar.time > current.lastBarTime).sort((a, b) => a.time - b.time);
  let last = current.lastBarTime;
  for (const bar of fresh) {
    const stepResult = manageTrade(current, bar.high, bar.low, step, minQty);
    current = stepResult.trade;
    actions.push(...stepResult.actions);
    last = bar.time;
    if (current.status !== "open") break;
  }
  if (last !== trade.lastBarTime) current = { ...current, lastBarTime: last };
  return { trade: current, actions };
}

export function applyManagement(book: Book, before: ProprTrade, after: ProprTrade): Book {
  const trades = book.trades.some((trade) => trade.key === after.key)
    ? book.trades.map((trade) => (trade.key === after.key ? after : trade))
    : [...book.trades, after];
  let dayPnl = book.dayPnl;
  let losses = book.losses;
  if (before.status === "open" && after.status !== "open" && after.status !== "pending") {
    dayPnl += after.pnl - before.pnl;
    if (after.status === "loss") losses += 1;
  }
  return { ...book, trades, dayPnl, losses };
}
