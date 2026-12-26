// Live institutional levels table. Research only. No orders.

import { londonClock } from "./clock.js";
import { formatLevelCell, loadLiveConfluence, type ConfluenceSnapshot } from "./confluence.js";
import {
  fetchGammaBoard,
  formatGammaLadder,
  gammaTicker,
  type GammaSnapshot,
} from "./gammaLevels.js";
import { perpCoin } from "./orderFlow.js";
import { WATCHLIST, type Spec } from "./universe.js";

const XRP: Spec = { id: "XRP", name: "XRP", yahoo: "XRP-USD", kind: "crypto", round: 0.01, digits: 4 };

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.symbol && !gammaTicker(args.symbol)) {
    console.error(`Unknown gamma symbol ${args.symbol}. Use SPX, SPY, QQQ, GLD, USO, IWM, NVDA, TSLA, AMD, BTC, or ETH.`);
    process.exitCode = 1;
    return;
  }

  const clock = londonClock(new Date());
  if (!args.ladderOnly) {
    await printLevels(clock);
  } else {
    console.log(`${clock.date} ${clock.label} UK | gamma ladder | research only, no orders`);
  }

  console.log("");
  console.log("Dealer gamma from CBOE and Deribit public chains (no key)");
  const gamma = await fetchGammaBoard(undefined, new Date(), args.symbol ? [args.symbol] : undefined);
  printTable(
    ["SYM", "MKT", "SPOT", "CALL_WALL", "PUT_WALL", "FLIP", "NET_GEX", "FRONT", "F_CALL", "F_PUT", "F_GEX", "REGIME"],
    gamma.map((row) => gammaRow(row)),
  );

  if (args.ladder) {
    for (const row of gamma) {
      console.log("");
      for (const line of formatGammaLadder(row)) console.log(line);
    }
  }

  if (!args.ladderOnly) await printOrderFlow();
}

async function printLevels(clock: ReturnType<typeof londonClock>): Promise<void> {
  const universe = levelsUniverse();
  console.log(`${clock.date} ${clock.label} UK | institutional levels | research only, no orders`);
  const rows: Array<{ spec: Spec; snap: ConfluenceSnapshot | null; error: string | null }> = [];
  for (const spec of universe) {
    try {
      const snap = await loadLiveConfluence(spec);
      rows.push({ spec, snap, error: null });
    } catch (err) {
      rows.push({ spec, snap: null, error: err instanceof Error ? err.message : "fetch failed" });
    }
  }
  printTable(
    ["SYM", "PX", "PDH", "PDL", "ASIA_H", "ASIA_L", "LON_H", "LON_L", "NY_H", "NY_L", "OR15_H", "OR15_L", "VWAP", "+1s", "-1s", "+2s", "-2s", "POC", "VAH", "VAL", "Z", "VOL"],
    rows.map(({ spec, snap, error }) => {
      if (!snap) return [spec.id, error ?? "error", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-"];
      const lv = snap.levels;
      return [
        spec.id,
        formatLevelCell(spec, lv.price),
        formatLevelCell(spec, lv.pdh),
        formatLevelCell(spec, lv.pdl),
        formatLevelCell(spec, lv.asiaHigh),
        formatLevelCell(spec, lv.asiaLow),
        formatLevelCell(spec, lv.londonHigh),
        formatLevelCell(spec, lv.londonLow),
        formatLevelCell(spec, lv.nyHigh),
        formatLevelCell(spec, lv.nyLow),
        formatLevelCell(spec, lv.or15High),
        formatLevelCell(spec, lv.or15Low),
        formatLevelCell(spec, lv.vwap.vwap),
        formatLevelCell(spec, lv.vwap.upper1),
        formatLevelCell(spec, lv.vwap.lower1),
        formatLevelCell(spec, lv.vwap.upper2),
        formatLevelCell(spec, lv.vwap.lower2),
        formatLevelCell(spec, lv.profile.poc),
        formatLevelCell(spec, lv.profile.vah),
        formatLevelCell(spec, lv.profile.val),
        lv.zScore == null ? "-" : lv.zScore.toFixed(2),
        lv.volumeAvailable ? "yes" : "n/a",
      ];
    }),
  );
  lastRows = rows;
}

let lastRows: Array<{ spec: Spec; snap: ConfluenceSnapshot | null; error: string | null }> = [];

async function printOrderFlow(): Promise<void> {
  const crypto = lastRows.filter((row) => perpCoin(row.spec.id));
  if (crypto.length === 0) return;
  console.log("");
  console.log("Hyperliquid L2 walls and imbalance (public, no key)");
  printTable(
    ["SYM", "MID", "IMB", "RATIO", "BID_WALL", "ASK_WALL", "DELTA", "ABSORB", "NOTE"],
    crypto.map(({ spec, snap, error }) => {
      const flow = snap?.orderFlow;
      if (!flow) return [spec.id, "-", "-", "-", "-", "-", "-", "-", error ?? "unavailable"];
      if (!flow.ok) return [spec.id, "-", "-", "-", "-", "-", "-", "-", flow.error ?? "unavailable"];
      return [
        spec.id,
        formatLevelCell(spec, flow.mid),
        flow.imbalance == null ? "-" : flow.imbalance.toFixed(2),
        flow.imbalanceRatio == null ? "-" : flow.imbalanceRatio.toFixed(2),
        wallText(spec, flow.bidWalls[0]),
        wallText(spec, flow.askWalls[0]),
        flow.flow == null ? "-" : flow.flow.delta.toFixed(3),
        flow.flow == null ? "-" : flow.flow.absorption.toFixed(2),
        snap?.note ?? "",
      ];
    }),
  );
}

function parseArgs(argv: string[]): { ladder: boolean; ladderOnly: boolean; symbol: string | null } {
  const ladder = argv.includes("--ladder") || process.env.npm_lifecycle_event === "ladder";
  const symbolFlag = argv.findIndex((item) => item === "--symbol");
  const flagged = symbolFlag >= 0 ? argv[symbolFlag + 1] : undefined;
  const positional = argv.find((item) => !item.startsWith("-") && item !== flagged);
  const symbol = (flagged ?? positional ?? "").trim().toUpperCase() || null;
  return { ladder, ladderOnly: process.env.npm_lifecycle_event === "ladder", symbol };
}

function levelsUniverse(): Spec[] {
  const list = [...WATCHLIST];
  if (!list.some((spec) => spec.id === "XRP")) list.push(XRP);
  return list;
}

function gammaRow(row: GammaSnapshot): string[] {
  if (!row.ok) {
    return [row.id, row.label, "-", "-", "-", "-", "-", "-", "-", "-", "-", row.error ?? "unavailable"];
  }
  return [
    row.id,
    row.label,
    fmt(row.spot, 2),
    fmt(row.callWall, 2),
    fmt(row.putWall, 2),
    fmt(row.gammaFlip, 2),
    row.netGex == null ? "-" : compactGex(row.netGex),
    row.frontExpiry ?? "-",
    fmt(row.frontCallWall, 2),
    fmt(row.frontPutWall, 2),
    row.frontNetGex == null ? "-" : compactGex(row.frontNetGex),
    row.regime ?? "-",
  ];
}

function fmt(value: number | null, digits: number): string {
  return value == null || !Number.isFinite(value) ? "-" : value.toFixed(digits);
}

function compactGex(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(0);
}

function wallText(spec: Spec, wall: { price: number; size: number } | undefined): string {
  if (!wall) return "-";
  return `${formatLevelCell(spec, wall.price)} x ${wall.size.toFixed(2)}`;
}

function printTable(headers: string[], rows: string[][]): void {
  const widths = headers.map((header, i) => Math.max(header.length, ...rows.map((row) => (row[i] ?? "").length)));
  const line = (cols: string[]) => cols.map((col, i) => col.padEnd(widths[i] ?? col.length)).join("  ");
  console.log(line(headers));
  console.log(widths.map((width) => "-".repeat(width)).join("  "));
  for (const row of rows) console.log(line(row));
}

await main();
