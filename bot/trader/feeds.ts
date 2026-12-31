// Live CBOE, Yahoo, and Vest snapshots. Any failure blocks that cycle.

import { fetchGammaLevels } from "../../scanner/gammaLevels.js";
import { computeQuantLevels, type QuantLevels } from "../../scanner/quantLevels.js";
import { londonClock } from "../../scanner/clock.js";
import { fetchBars } from "../../scanner/yahoo.js";
import type { VestClient } from "../vest/client.js";
import { SYMBOLS, type TradeSymbol } from "../vest/symbols.js";
import { atr, atrAverage, mapLevels, type MappedLevels } from "./signals.js";

export type FeedPack = {
  symbol: TradeSymbol;
  mark: number;
  status: string;
  levels: MappedLevels;
  atr1h: number | null;
  atrAvg: number | null;
  lastBar: { time: number; high: number; low: number; close: number };
};

export type FeedResult = { ok: true; packs: FeedPack[] } | { ok: false; error: string };

export async function loadFeeds(client: VestClient, now = new Date()): Promise<FeedResult> {
  try {
    const tickers = await client.tickers(["NAS100-PERP", "SP500-PERP"]);
    const packs: FeedPack[] = [];
    for (const display of ["NAS100-PERP", "SP500-PERP"] as const) {
      const spec = SYMBOLS[display];
      const ticker = tickers.find((row) => row.display === display || row.symbol === spec.api);
      if (!ticker || ticker.status === "HALT" || !(ticker.markPrice > 0)) {
        return { ok: false, error: `Vest ticker missing for ${display}` };
      }
      const [daily, m15, h1, gamma] = await Promise.all([
        fetchBars(spec.yahoo, "1d", "10d"),
        fetchBars(spec.yahoo, "15m", "5d"),
        client.klines(display, "1h", 80),
        fetchGammaLevels(spec.gamma),
      ]);
      if (daily.length < 2 || m15.length < 10) return { ok: false, error: `Yahoo bars missing for ${spec.yahoo}` };
      if (!gamma.ok || gamma.spot == null) return { ok: false, error: `CBOE gamma missing for ${spec.gamma}` };
      if (h1.length < 20) return { ok: false, error: `Vest klines missing for ${display}` };
      const clock = londonClock(now);
      const quant: QuantLevels = computeQuantLevels({
        daily,
        intraday: m15,
        clock,
        price: m15.at(-1)?.close ?? daily.at(-1)?.close ?? null,
        now,
      });
      const mapped = mapLevels({ perpPrice: ticker.markPrice, etfSpot: gamma.spot, quant, gamma });
      if (!mapped) return { ok: false, error: `could not map ${spec.yahoo} levels onto ${display}` };
      const last = h1.at(-1)!;
      packs.push({
        symbol: display,
        mark: ticker.markPrice,
        status: ticker.status,
        levels: mapped,
        atr1h: atr(h1, 14),
        atrAvg: atrAverage(h1, 14, 20),
        lastBar: { time: last.time, high: last.high, low: last.low, close: last.close },
      });
    }
    return { ok: true, packs };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "feed failure" };
  }
}
