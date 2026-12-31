// Filtered 3R rules on mapped QQQ/SPY levels. No orders.

import type { GammaSnapshot } from "../../scanner/gammaLevels.js";
import type { QuantLevels } from "../../scanner/quantLevels.js";
import { TARGET_R } from "./config.js";

export type Side = "long" | "short";

export type MappedLevels = {
  price: number;
  vwap: number | null;
  zScore: number | null;
  pdh: number | null;
  pdl: number | null;
  vah: number | null;
  val: number | null;
  callWall: number | null;
  putWall: number | null;
  flip: number | null;
  regime: "POSITIVE_GAMMA" | "NEGATIVE_GAMMA" | null;
  asiaHigh: number | null;
  asiaLow: number | null;
  londonHigh: number | null;
  londonLow: number | null;
  nyHigh: number | null;
  nyLow: number | null;
  or15High: number | null;
  or15Low: number | null;
};

export type Signal = {
  side: Side;
  entry: number;
  stop: number;
  target: number;
  r: number;
  reason: string;
  level: string;
};

const NEAR = 0.0025;

export function liveRatio(perpPrice: number, etfSpot: number): number | null {
  if (!(perpPrice > 0) || !(etfSpot > 0)) return null;
  return perpPrice / etfSpot;
}

export function mapPrice(level: number | null, ratio: number | null): number | null {
  if (level == null || ratio == null || !(ratio > 0) || !Number.isFinite(level)) return null;
  return level * ratio;
}

export function mapLevels(input: {
  perpPrice: number;
  etfSpot: number;
  quant: QuantLevels;
  gamma: GammaSnapshot;
}): MappedLevels | null {
  const ratio = liveRatio(input.perpPrice, input.etfSpot);
  if (ratio == null) return null;
  const regime = input.gamma.frontRegime ?? input.gamma.regime;
  return {
    price: input.perpPrice,
    vwap: mapPrice(input.quant.vwap.vwap, ratio),
    zScore: input.quant.zScore,
    pdh: mapPrice(input.quant.pdh, ratio),
    pdl: mapPrice(input.quant.pdl, ratio),
    vah: mapPrice(input.quant.profile.vah, ratio),
    val: mapPrice(input.quant.profile.val, ratio),
    callWall: mapPrice(input.gamma.frontCallWall ?? input.gamma.callWall, ratio),
    putWall: mapPrice(input.gamma.frontPutWall ?? input.gamma.putWall, ratio),
    flip: mapPrice(input.gamma.gammaFlip, ratio),
    regime,
    asiaHigh: mapPrice(input.quant.asiaHigh, ratio),
    asiaLow: mapPrice(input.quant.asiaLow, ratio),
    londonHigh: mapPrice(input.quant.londonHigh, ratio),
    londonLow: mapPrice(input.quant.londonLow, ratio),
    nyHigh: mapPrice(input.quant.nyHigh, ratio),
    nyLow: mapPrice(input.quant.nyLow, ratio),
    or15High: mapPrice(input.quant.or15High, ratio),
    or15Low: mapPrice(input.quant.or15Low, ratio),
  };
}

export function evaluateSignal(
  levels: MappedLevels,
  atr1h: number | null,
  atrAvg: number | null,
): Signal | null {
  if (!levels.regime || levels.vwap == null) return null;
  if (levels.regime === "POSITIVE_GAMMA") return fadeSignal(levels);
  return continuationSignal(levels, atr1h, atrAvg);
}

export function atr(bars: ReadonlyArray<{ high: number; low: number; close: number }>, period = 14): number | null {
  if (bars.length < period + 1) return null;
  let sum = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    const bar = bars[i];
    const prev = bars[i - 1];
    if (!bar || !prev) return null;
    sum += Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close));
  }
  return sum / period;
}

export function atrAverage(
  bars: ReadonlyArray<{ high: number; low: number; close: number }>,
  period = 14,
  lookback = 20,
): number | null {
  if (bars.length < period + lookback) return null;
  let sum = 0;
  for (let i = 0; i < lookback; i++) {
    const value = atr(bars.slice(0, bars.length - i), period);
    if (value == null) return null;
    sum += value;
  }
  return sum / lookback;
}

function fadeSignal(levels: MappedLevels): Signal | null {
  const stretched = levels.zScore != null && Math.abs(levels.zScore) >= 1.5;
  const shortLevel = firstNear(levels.price, [
    ["call wall", levels.callWall],
    ["PDH", levels.pdh],
    ["VAH", levels.vah],
  ]);
  const longLevel = firstNear(levels.price, [
    ["put wall", levels.putWall],
    ["PDL", levels.pdl],
    ["VAL", levels.val],
  ]);
  if ((stretched && (levels.zScore ?? 0) >= 1.5) || shortLevel) {
    if (levels.price <= (levels.vwap ?? levels.price)) return null;
    const level = shortLevel ?? { name: "z-score", price: levels.price };
    return build("short", levels.price, stopAbove(level.price, levels.price), `positive gamma fade ${level.name} toward VWAP`, level.name);
  }
  if ((stretched && (levels.zScore ?? 0) <= -1.5) || longLevel) {
    if (levels.price >= (levels.vwap ?? levels.price)) return null;
    const level = longLevel ?? { name: "z-score", price: levels.price };
    return build("long", levels.price, stopBelow(level.price, levels.price), `positive gamma fade ${level.name} toward VWAP`, level.name);
  }
  return null;
}

function continuationSignal(levels: MappedLevels, atr1h: number | null, atrAvg: number | null): Signal | null {
  if (atr1h == null || atrAvg == null || !(atrAvg > 0) || atr1h < atrAvg * 0.9) return null;
  if (levels.vwap == null) return null;
  const longBreak = brokeHigh(levels);
  const shortBreak = brokeLow(levels);
  if (levels.price >= levels.vwap && longBreak) {
    const stop = Math.min(levels.vwap, levels.price - Math.max(atr1h * 0.5, levels.price * 0.0015));
    return build("long", levels.price, stop, `negative gamma continuation long through ${longBreak}`, longBreak);
  }
  if (levels.price <= levels.vwap && shortBreak) {
    const stop = Math.max(levels.vwap, levels.price + Math.max(atr1h * 0.5, levels.price * 0.0015));
    return build("short", levels.price, stop, `negative gamma continuation short through ${shortBreak}`, shortBreak);
  }
  return null;
}

function brokeHigh(levels: MappedLevels): string | null {
  const checks: Array<[string, number | null]> = [
    ["OR15 high", levels.or15High],
    ["PDH", levels.pdh],
    ["NY high", levels.nyHigh],
    ["London high", levels.londonHigh],
    ["call wall", levels.callWall],
  ];
  for (const [name, price] of checks) {
    if (price != null && levels.price > price) return name;
  }
  return null;
}

function brokeLow(levels: MappedLevels): string | null {
  const checks: Array<[string, number | null]> = [
    ["OR15 low", levels.or15Low],
    ["PDL", levels.pdl],
    ["NY low", levels.nyLow],
    ["London low", levels.londonLow],
    ["put wall", levels.putWall],
  ];
  for (const [name, price] of checks) {
    if (price != null && levels.price < price) return name;
  }
  return null;
}

function firstNear(price: number, levels: Array<[string, number | null]>): { name: string; price: number } | null {
  for (const [name, level] of levels) {
    if (level != null && near(price, level)) return { name, price: level };
  }
  return null;
}

function near(price: number, level: number): boolean {
  return Math.abs(price - level) / Math.max(Math.abs(price), 1e-9) <= NEAR;
}

function stopAbove(level: number, price: number): number {
  return Math.max(level, price) * 1.0015;
}

function stopBelow(level: number, price: number): number {
  return Math.min(level, price) * 0.9985;
}

function build(side: Side, entry: number, stop: number, reason: string, level: string): Signal | null {
  const r = Math.abs(entry - stop);
  if (!(r > 0)) return null;
  if (side === "long" && !(stop < entry)) return null;
  if (side === "short" && !(stop > entry)) return null;
  const target = side === "long" ? entry + TARGET_R * r : entry - TARGET_R * r;
  return { side, entry, stop, target, r, reason, level };
}
