// Optional institutional-levels helper. Grades in rules.ts stay unchanged.

import { londonClock, type LondonClock } from "./clock.js";
import { computeQuantLevels, type QuantLevels } from "./quantLevels.js";
import { fetchOrderFlow, perpCoin, type OrderFlowSnapshot } from "./orderFlow.js";
import { formatPrice, type Spec } from "./universe.js";
import { fetchBars, type Bar } from "./yahoo.js";

export type ConfluenceSnapshot = {
  symbol: string;
  levels: QuantLevels;
  orderFlow: OrderFlowSnapshot | null;
  note: string;
};

export function levelsFromBars(
  spec: Spec,
  daily: readonly Bar[],
  intraday: readonly Bar[],
  clock: LondonClock,
  price?: number | null,
): QuantLevels {
  return computeQuantLevels({ daily, intraday, clock, price });
}

export function levelsFromBarsAt(
  spec: Spec,
  daily: readonly Bar[],
  intraday: readonly Bar[],
  clock: LondonClock,
  price: number | null | undefined,
  now: Date,
): QuantLevels {
  return computeQuantLevels({ daily, intraday, clock, price, now });
}

export function confluenceNote(levels: QuantLevels, orderFlow: OrderFlowSnapshot | null): string {
  const parts: string[] = [];
  if (levels.zScore != null) parts.push(`z ${levels.zScore.toFixed(2)}`);
  if (levels.nearest) parts.push(`near ${levels.nearest.name}`);
  if (!levels.volumeAvailable) parts.push("volume unavailable");
  const swept = levels.sweeps.filter((flag) => flag.swept).map((flag) => flag.name);
  if (swept.length > 0) parts.push(`sweep ${swept.join(",")}`);
  if (orderFlow?.ok && orderFlow.imbalance != null) {
    parts.push(`L2 ${orderFlow.imbalance >= 0 ? "bid" : "ask"} ${Math.abs(orderFlow.imbalance).toFixed(2)}`);
  } else if (orderFlow && !orderFlow.ok) {
    parts.push("order flow unavailable");
  }
  return parts.join(" | ") || "levels only";
}

export function attachConfluence(
  spec: Spec,
  daily: readonly Bar[],
  intraday: readonly Bar[],
  clock: LondonClock,
  price: number | null,
  orderFlow: OrderFlowSnapshot | null = null,
): ConfluenceSnapshot {
  const levels = computeQuantLevels({ daily, intraday, clock, price });
  return {
    symbol: spec.id,
    levels,
    orderFlow,
    note: confluenceNote(levels, orderFlow),
  };
}

export async function loadLiveConfluence(spec: Spec, now = new Date()): Promise<ConfluenceSnapshot> {
  const clock = londonClock(now);
  const [daily, m15, m5] = await Promise.all([
    fetchBars(spec.yahoo, "1d", "10d"),
    fetchBars(spec.yahoo, "15m", "5d"),
    fetchBars(spec.yahoo, "5m", "5d").catch(() => [] as Bar[]),
  ]);
  const intraday = m5.length >= m15.length && m5.length > 0 ? m5 : m15;
  const price = intraday.at(-1)?.close ?? daily.at(-1)?.close ?? null;
  let orderFlow: OrderFlowSnapshot | null = null;
  if (perpCoin(spec.id)) {
    orderFlow = await fetchOrderFlow(spec.id);
  }
  const levels = levelsFromBarsAt(spec, daily, intraday, clock, price, now);
  return {
    symbol: spec.id,
    levels,
    orderFlow,
    note: confluenceNote(levels, orderFlow),
  };
}

export function formatLevelCell(spec: Spec, value: number | null): string {
  return value == null || !Number.isFinite(value) ? "-" : formatPrice(spec, value);
}
