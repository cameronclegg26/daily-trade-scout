// Human-readable 1-month demo journal. CSV plus JSONL. No secrets.

import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const JOURNAL_DIR = path.resolve("mt5/journal");
export const TRADES_CSV = path.join(JOURNAL_DIR, "trades.csv");
export const TRADES_JSONL = path.join(JOURNAL_DIR, "trades.jsonl");
export const DAILY_CSV = path.join(JOURNAL_DIR, "daily-pnl.csv");

const TRADE_HEADER = [
  "time",
  "london_date",
  "event",
  "symbol",
  "broker_symbol",
  "side",
  "grade",
  "lots",
  "entry",
  "stop",
  "target",
  "pnl",
  "equity",
  "dry_run",
  "note",
].join(",");

const DAILY_HEADER = ["london_date", "start_equity", "end_equity", "day_pnl", "losses", "open_trades", "note"].join(",");

export type JournalEvent = {
  time: string;
  londonDate: string;
  event: string;
  symbol?: string;
  brokerSymbol?: string;
  side?: string;
  grade?: string;
  lots?: number;
  entry?: number;
  stop?: number;
  target?: number;
  pnl?: number;
  equity?: number | null;
  dryRun: boolean;
  note?: string;
};

export async function appendJournal(event: JournalEvent, dir = JOURNAL_DIR): Promise<void> {
  await mkdir(dir, { recursive: true });
  const csvPath = path.join(dir, "trades.csv");
  const jsonlPath = path.join(dir, "trades.jsonl");
  await ensureHeader(csvPath, TRADE_HEADER);
  await appendFile(csvPath, `${tradeCsvLine(event)}\n`, "utf8");
  await appendFile(jsonlPath, `${JSON.stringify(event)}\n`, "utf8");
}

export async function writeDailyPnl(
  row: {
    londonDate: string;
    startEquity: number | null;
    endEquity: number | null;
    dayPnl: number;
    losses: number;
    openTrades: number;
    note?: string;
  },
  dir = JOURNAL_DIR,
): Promise<void> {
  await mkdir(dir, { recursive: true });
  const csvPath = path.join(dir, "daily-pnl.csv");
  await ensureHeader(csvPath, DAILY_HEADER);
  const existing = await readFile(csvPath, "utf8");
  const lines = existing.trimEnd().split("\n");
  const next = [
    row.londonDate,
    num(row.startEquity),
    num(row.endEquity),
    String(row.dayPnl),
    String(row.losses),
    String(row.openTrades),
    csv(row.note ?? ""),
  ].join(",");
  const kept = lines.filter((line, index) => index === 0 || !line.startsWith(`${row.londonDate},`));
  kept.push(next);
  await writeFile(csvPath, `${kept.join("\n")}\n`, "utf8");
}

function tradeCsvLine(event: JournalEvent): string {
  return [
    csv(event.time),
    csv(event.londonDate),
    csv(event.event),
    csv(event.symbol ?? ""),
    csv(event.brokerSymbol ?? ""),
    csv(event.side ?? ""),
    csv(event.grade ?? ""),
    num(event.lots),
    num(event.entry),
    num(event.stop),
    num(event.target),
    num(event.pnl),
    num(event.equity),
    event.dryRun ? "true" : "false",
    csv(event.note ?? ""),
  ].join(",");
}

async function ensureHeader(file: string, header: string): Promise<void> {
  try {
    const text = await readFile(file, "utf8");
    if (text.trim().length > 0) return;
  } catch {
    // create below
  }
  await writeFile(file, `${header}\n`, "utf8");
}

function csv(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, "\"\"")}"`;
  return value;
}

function num(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? "" : String(value);
}
