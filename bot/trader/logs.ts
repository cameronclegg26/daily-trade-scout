import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { redactSecrets } from "../vest/env.js";

export const LOG_DIR = path.resolve("logs");
export const PAPER_CSV = path.join(LOG_DIR, "paper-trades.csv");
export const LIVE_ORDERS = path.join(LOG_DIR, "live-orders.log");
export const LIVE_TRADES = path.join(LOG_DIR, "live-trades.csv");

export const LIVE_CSV_HEADER =
  "date,closedAt,symbol,side,entry,stop,target,size,reason,status,exit,rMultiple,pnlUsd";

export async function ensureLogs(): Promise<void> {
  await mkdir(LOG_DIR, { recursive: true });
}

export async function appendCsv(file: string, header: string, row: string): Promise<void> {
  await ensureLogs();
  try {
    await appendFile(file, "", { flag: "a" });
  } catch {
    // created below
  }
  const { readFile } = await import("node:fs/promises");
  let existing = "";
  try {
    existing = await readFile(file, "utf8");
  } catch {
    existing = "";
  }
  if (!existing.trim()) await appendFile(file, `${header}\n`);
  await appendFile(file, `${row}\n`);
}

export async function logLiveOrder(entry: unknown): Promise<void> {
  await ensureLogs();
  const line = redactSecrets(JSON.stringify({ at: new Date().toISOString(), ...asObject(entry) }));
  await appendFile(LIVE_ORDERS, `${line}\n`);
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : { value };
}
