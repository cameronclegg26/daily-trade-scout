// $50K MT5 risk and trade management. Pure functions. No I/O.

import { minutesOfDay, timingBlock, type LondonClock } from "../scanner/clock.js";
import type { Side } from "../scanner/rules.js";
import { DAILY_LOSS_CAP_USD, MAX_DAY_LOSSES, MAX_OPEN_RISK_USD, RISK_USD } from "./env.js";
import { halfLots, roundDownToStep } from "./sizing.js";

export type { Side };

export const WATCH_ONLY = "WATCH ONLY (before 15:15 UK rule)";
export const ENTRY_MINUTE = 15 * 60 + 15;

export type TradeStatus = "pending" | "open" | "win" | "loss" | "scratch" | "rejected";

export type Mt5Trade = {
  key: string;
  symbol: string;
  brokerSymbol: string;
  side: Side;
  grade: "A+" | "A";
  entry: number;
  stop: number;
  r: number;
  target: number;
  lots: number;
  remaining: number;
  riskUsd: number;
  openedAt: string;
  openedOn: string;
  status: TradeStatus;
  partial: boolean;
  pnl: number;
  lastBarTime: number;
  ticket: number | null;
  volumeStep: number;
  volumeMin: number;
  level: string | null;
};

export type Book = {
  date: string;
  dayPnl: number;
  losses: number;
  startEquity: number | null;
  trades: Mt5Trade[];
};

export type ManageAction =
  | { type: "close_half"; lots: number }
  | { type: "move_stop"; stop: number; lots: number }
  | { type: "close_rest"; lots: number; outcome: "win" | "loss" | "scratch" };

export type RiskLimits = {
  riskUsd: number;
  dailyLossCapUsd: number;
  maxOpenRiskUsd: number;
  maxDayLosses: number;
};

export const DEFAULT_LIMITS: RiskLimits = {
  riskUsd: RISK_USD,
  dailyLossCapUsd: DAILY_LOSS_CAP_USD,
  maxOpenRiskUsd: MAX_OPEN_RISK_USD,
  maxDayLosses: MAX_DAY_LOSSES,
};

export function emptyBook(date: string): Book {
  return { date, dayPnl: 0, losses: 0, startEquity: null, trades: [] };
}

export function rollBook(book: Book, date: string): Book {
  if (book.date === date) return book;
  return {
    date,
    dayPnl: 0,
    losses: 0,
    startEquity: null,
    trades: book.trades.filter((trade) => trade.status === "open" || trade.status === "pending"),
  };
}

export function beforeEntryCutoff(clock: LondonClock): boolean {
  return minutesOfDay(clock) < ENTRY_MINUTE;
}

export function entryGate(clock: LondonClock, weekendOk: boolean): string | null {
  if ((clock.weekday === 0 || clock.weekday === 6) && !weekendOk) return timingBlock(clock);
  if (clock.weekday === 5 && minutesOfDay(clock) >= 20 * 60) {
    return "Friday after 20:00 UK, close before the weekend";
  }
  if (beforeEntryCutoff(clock)) return WATCH_ONLY;
  if (weekendOk) return null;
  return timingBlock(clock);
}

export function shouldFlatten(clock: LondonClock, fridayFlatten: boolean): boolean {
  if (clock.weekday === 0 || clock.weekday === 6) return true;
  if (!fridayFlatten) return false;
  return clock.weekday === 5 && minutesOfDay(clock) >= 20 * 60;
}

export function openRiskUsd(trades: readonly Pick<Mt5Trade, "status" | "partial" | "riskUsd">[]): number {
  return trades
    .filter((trade) => trade.status === "open" && !trade.partial)
    .reduce((sum, trade) => sum + trade.riskUsd, 0);
}

export function riskBlock(book: Book, limits: RiskLimits = DEFAULT_LIMITS): string | null {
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

export function manageTrade(
  trade: Mt5Trade,
  high: number,
  low: number,
): { trade: Mt5Trade; actions: ManageAction[] } {
  if (trade.status !== "open") return { trade, actions: [] };
  const next: Mt5Trade = { ...trade };
  const actions: ManageAction[] = [];
  const hitStop = next.side === "long" ? low <= next.stop : high >= next.stop;
  const oneR = next.side === "long" ? next.entry + next.r : next.entry - next.r;
  const hitOneR = next.side === "long" ? high >= oneR : low <= oneR;
  const hitTarget = next.side === "long" ? high >= next.target : low <= next.target;

  if (!next.partial && hitStop) {
    next.status = "loss";
    next.pnl = -next.riskUsd;
    next.remaining = 0;
    actions.push({ type: "close_rest", lots: trade.remaining, outcome: "loss" });
    return { trade: next, actions };
  }

  if (!next.partial && hitOneR) {
    const half = halfLots(next.remaining, next.volumeStep, next.volumeMin);
    if (half != null) {
      next.partial = true;
      next.remaining = roundDownToStep(next.remaining - half, next.volumeStep);
      next.stop = tightenStop(next.side, next.stop, next.entry);
      actions.push({ type: "close_half", lots: half });
      if (hitTarget) {
        actions.push({ type: "close_rest", lots: next.remaining, outcome: "win" });
        next.status = "win";
        next.pnl = next.riskUsd * 1.5;
        next.remaining = 0;
        return { trade: next, actions };
      }
      actions.push({ type: "move_stop", stop: next.stop, lots: next.remaining });
      return { trade: next, actions };
    }
    next.stop = tightenStop(next.side, next.stop, next.entry);
    next.partial = true;
    actions.push({ type: "move_stop", stop: next.stop, lots: next.remaining });
    return { trade: next, actions };
  }

  if (next.partial && hitStop) {
    next.status = "scratch";
    next.pnl = next.riskUsd / 2;
    next.remaining = 0;
    actions.push({ type: "close_rest", lots: trade.remaining, outcome: "scratch" });
    return { trade: next, actions };
  }

  if (hitTarget) {
    const outcomePnl = next.partial ? next.riskUsd * 1.5 : next.riskUsd * 2;
    actions.push({ type: "close_rest", lots: next.remaining, outcome: "win" });
    next.status = "win";
    next.pnl = outcomePnl;
    next.remaining = 0;
    return { trade: next, actions };
  }

  return { trade, actions: [] };
}

export function applyBars(
  trade: Mt5Trade,
  bars: readonly { time: number; high: number; low: number }[],
): { trade: Mt5Trade; actions: ManageAction[] } {
  const actions: ManageAction[] = [];
  let current = trade;
  const fresh = bars.filter((bar) => bar.time > current.lastBarTime).sort((a, b) => a.time - b.time);
  let last = current.lastBarTime;
  for (const bar of fresh) {
    const stepResult = manageTrade(current, bar.high, bar.low);
    current = stepResult.trade;
    actions.push(...stepResult.actions);
    last = bar.time;
    if (current.status !== "open") break;
  }
  if (last !== trade.lastBarTime) current = { ...current, lastBarTime: last };
  return { trade: current, actions };
}

export function applyManagement(book: Book, before: Mt5Trade, after: Mt5Trade): Book {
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

export function planTarget(side: Side, entry: number, stop: number, digits: number): { r: number; target: number } {
  const r = Math.abs(entry - stop);
  const target = Number((side === "long" ? entry + 2 * r : entry - 2 * r).toFixed(digits));
  return { r, target };
}
