// Local Propr book. Separate from scanner/state.json.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { emptyBook, rollBook, type Book, type ProprTrade, type TradeStatus } from "./risk.js";

export const STATE_PATH = path.resolve("propr/state.json");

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
  const bookDate = typeof raw.date === "string" ? raw.date : date;
  return {
    date: bookDate,
    dayPnl: typeof raw.dayPnl === "number" && Number.isFinite(raw.dayPnl) ? raw.dayPnl : 0,
    losses: typeof raw.losses === "number" && Number.isFinite(raw.losses) ? raw.losses : 0,
    trades: Array.isArray(raw.trades) ? raw.trades.filter(isTrade).map(fillTrade) : [],
  };
}

function isTrade(value: unknown): value is ProprTrade {
  if (!value || typeof value !== "object") return false;
  const trade = value as Partial<ProprTrade>;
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

function fillTrade(trade: ProprTrade): ProprTrade {
  return {
    ...trade,
    partialIntentId: trade.partialIntentId ?? null,
    nextStopIntentId: trade.nextStopIntentId ?? null,
    nextTargetIntentId: trade.nextTargetIntentId ?? null,
    positionId: trade.positionId ?? null,
    entryOrderId: trade.entryOrderId ?? null,
    stopOrderId: trade.stopOrderId ?? null,
    targetOrderId: trade.targetOrderId ?? null,
    level: trade.level ?? null,
    lastBarTime: typeof trade.lastBarTime === "number" ? trade.lastBarTime : 0,
    remaining: typeof trade.remaining === "number" ? trade.remaining : trade.quantity,
    riskUsd: typeof trade.riskUsd === "number" ? trade.riskUsd : 0,
    pnl: typeof trade.pnl === "number" ? trade.pnl : 0,
    partial: trade.partial === true,
    quantity: typeof trade.quantity === "number" ? trade.quantity : 0,
    r: typeof trade.r === "number" ? trade.r : Math.abs(trade.entry - trade.stop),
    target: typeof trade.target === "number" ? trade.target : trade.entry,
    asset: typeof trade.asset === "string" ? trade.asset : trade.symbol,
    grade: trade.grade === "A+" ? "A+" : "A",
    openedAt: typeof trade.openedAt === "string" ? trade.openedAt : "",
    openedOn: typeof trade.openedOn === "string" ? trade.openedOn : "",
    groupId: typeof trade.groupId === "string" ? trade.groupId : "",
    entryIntentId: typeof trade.entryIntentId === "string" ? trade.entryIntentId : "",
    stopIntentId: typeof trade.stopIntentId === "string" ? trade.stopIntentId : "",
    targetIntentId: typeof trade.targetIntentId === "string" ? trade.targetIntentId : "",
  };
}

function isEnoent(err: unknown): boolean {
  return !!err && typeof err === "object" && "code" in err && (err as { code?: string }).code === "ENOENT";
}
