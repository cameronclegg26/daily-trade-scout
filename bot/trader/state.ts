import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { emptyDay, type DayState } from "./risk.js";
import type { PaperTrade } from "./paper.js";

export const STATE_PATH = path.resolve("bot/trader/state.json");

export type LiveTrade = {
  id: string;
  symbol: string;
  side: "long" | "short";
  entry: number;
  stop: number;
  target: number;
  size: number;
  r: number;
  riskUsd: number;
  openedAt: number;
  openedOn: string;
  reason: string;
};

export type TraderState = {
  day: DayState;
  directions: Record<string, "long" | "short">;
  paper: PaperTrade[];
  live: LiveTrade[];
  firstLiveDate: string | null;
};

export function emptyState(date: string): TraderState {
  return { day: emptyDay(date), directions: {}, paper: [], live: [], firstLiveDate: null };
}

export async function loadState(date: string): Promise<TraderState> {
  try {
    const parsed = JSON.parse(await readFile(STATE_PATH, "utf8")) as Partial<TraderState>;
    const state: TraderState = {
      day: parsed.day && parsed.day.date === date ? parsed.day : emptyDay(date),
      directions: parsed.day && parsed.day.date === date && parsed.directions ? parsed.directions : {},
      paper: Array.isArray(parsed.paper) ? parsed.paper : [],
      live: Array.isArray(parsed.live) ? parsed.live : [],
      firstLiveDate: typeof parsed.firstLiveDate === "string" ? parsed.firstLiveDate : null,
    };
    if (parsed.day && parsed.day.date !== date) {
      state.paper = state.paper.filter((trade) => trade.status === "open");
    }
    return state;
  } catch {
    return emptyState(date);
  }
}

export async function saveState(state: TraderState): Promise<void> {
  await mkdir(path.dirname(STATE_PATH), { recursive: true });
  await writeFile(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);
}
