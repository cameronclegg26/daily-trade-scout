// Live institutional levels table. Research only. No orders.

import { londonClock } from "./clock.js";
import { formatLevelCell, loadLiveConfluence, type ConfluenceSnapshot } from "./confluence.js";
import { perpCoin } from "./orderFlow.js";
import { WATCHLIST, type Spec } from "./universe.js";

const XRP: Spec = { id: "XRP", name: "XRP", yahoo: "XRP-USD", kind: "crypto", round: 0.01, digits: 4 };

async function main(): Promise<void> {
  const clock = londonClock(new Date());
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
    ["SYM", "PX", "PDH", "PDL", "ASIA_H", "ASIA_L", "LON_H", "LON_L", "VWAP", "+1s", "-1s", "+2s", "-2s", "POC", "VAH", "VAL", "Z", "VOL"],
    rows.map(({ spec, snap, error }) => {
      if (!snap) return [spec.id, error ?? "error", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-"];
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

  const crypto = rows.filter((row) => perpCoin(row.spec.id));
  if (crypto.length > 0) {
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
}

function levelsUniverse(): Spec[] {
  const list = [...WATCHLIST];
  if (!list.some((spec) => spec.id === "XRP")) list.push(XRP);
  return list;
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
