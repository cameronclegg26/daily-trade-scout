// Local MT5 book. Separate from scanner/state.json.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { emptyBook, rollBook, type Book, type Mt5Trade, type TradeStatus } from "./risk.js";

export const STATE_PATH = path.resolve("mt5/state.json");

export async function loadBook(date: string, file = STATE_PATH): Promise<Book> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
    return rollBook(normalize(parsed, date), date);
  } catch (err) {
    if (isEnoent(err)) return emptyBook(date);
    throw err;
  }
}

export async function saveBook(book: Book, file = STATE_PATH): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(book, null, 2)}\n`, "utf8");
}

function normalize(value: unknown, date: string): Book {
  if (!value || typeof value !== "object") return emptyBook(date);
  const raw = value as Partial<Book>;
  return {
    date: typeof raw.date === "string" ? raw.date : date,
    dayPnl: typeof raw.dayPnl === "number" && Number.isFinite(raw.dayPnl) ? raw.dayPnl : 0,
    losses: typeof raw.losses === "number" && Number.isFinite(raw.losses) ? raw.losses : 0,
    startEquity: typeof raw.startEquity === "number" && Number.isFinite(raw.startEquity) ? raw.startEquity : null,
    trades: Array.isArray(raw.trades) ? raw.trades.filter(isTrade).map(fillTrade) : [],
  };
}

function isTrade(value: unknown): value is Mt5Trade {
  if (!value || typeof value !== "object") return false;
  const trade = value as Partial<Mt5Trade>;
  return (
    typeof trade.key === "string" &&
    typeof trade.symbol === "string" &&
    (trade.side === "long" || trade.side === "short") &&
    isStatus(trade.status) &&
    typeof trade.entry === "number" &&
    typeof trade.stop === "number"
  );
}

function isStatus(value: unknown): value is TradeStatus {
  return value === "pending" || value === "open" || value === "win" || value === "loss" || value === "scratch" || value === "rejected";
}

function fillTrade(trade: Mt5Trade): Mt5Trade {
  return {
    ...trade,
    brokerSymbol: typeof trade.brokerSymbol === "string" ? trade.brokerSymbol : trade.symbol,
    grade: trade.grade === "A+" ? "A+" : "A",
    r: typeof trade.r === "number" ? trade.r : Math.abs(trade.entry - trade.stop),
    target: typeof trade.target === "number" ? trade.target : trade.entry,
    lots: typeof trade.lots === "number" ? trade.lots : 0,
    remaining: typeof trade.remaining === "number" ? trade.remaining : trade.lots,
    riskUsd: typeof trade.riskUsd === "number" ? trade.riskUsd : 0,
    openedAt: typeof trade.openedAt === "string" ? trade.openedAt : "",
    openedOn: typeof trade.openedOn === "string" ? trade.openedOn : "",
    partial: trade.partial === true,
    pnl: typeof trade.pnl === "number" ? trade.pnl : 0,
    lastBarTime: typeof trade.lastBarTime === "number" ? trade.lastBarTime : 0,
    ticket: typeof trade.ticket === "number" ? trade.ticket : null,
    volumeStep: typeof trade.volumeStep === "number" ? trade.volumeStep : 0.01,
    volumeMin: typeof trade.volumeMin === "number" ? trade.volumeMin : 0.01,
    level: trade.level ?? null,
  };
}

function isEnoent(err: unknown): boolean {
  return !!err && typeof err === "object" && "code" in err && (err as { code?: string }).code === "ENOENT";
}
