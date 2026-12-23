// Session VWAP, volume profile, z-score, and level proximity.
// Pure math on Yahoo bars. Missing or zero volume is flagged, never thrown.

import { londonClock, londonDate, type LondonClock } from "./clock.js";
import type { Bar } from "./yahoo.js";

export const ASIA_START_MIN = 0;
export const ASIA_END_MIN = 8 * 60;
export const LONDON_START_MIN = 8 * 60;
export const LONDON_END_MIN = 16 * 60 + 30;
export const VALUE_AREA_FRACTION = 0.7;
const PROFILE_BINS = 48;

export type SessionVwap = {
  vwap: number | null;
  sigma: number | null;
  upper1: number | null;
  lower1: number | null;
  upper2: number | null;
  lower2: number | null;
  volumeAvailable: boolean;
  bars: number;
};

export type VolumeProfile = {
  poc: number | null;
  vah: number | null;
  val: number | null;
  volumeAvailable: boolean;
  totalVolume: number;
  bins: number;
};

export type NamedLevel = {
  name: string;
  price: number;
};

export type LevelProximity = {
  name: string;
  price: number;
  distance: number;
  distancePct: number;
};

export type SweepFlag = {
  name: string;
  side: "high" | "low";
  swept: boolean;
};

export type QuantLevels = {
  date: string;
  price: number;
  pdh: number | null;
  pdl: number | null;
  asiaHigh: number | null;
  asiaLow: number | null;
  londonHigh: number | null;
  londonLow: number | null;
  vwap: SessionVwap;
  profile: VolumeProfile;
  zScore: number | null;
  proximity: LevelProximity[];
  nearest: LevelProximity | null;
  sweeps: SweepFlag[];
  volumeAvailable: boolean;
};

export function typicalPrice(bar: Bar): number {
  return (bar.high + bar.low + bar.close) / 3;
}

export function barVolume(bar: Bar): number {
  return typeof bar.volume === "number" && Number.isFinite(bar.volume) && bar.volume > 0 ? bar.volume : 0;
}

export function volumeAvailable(bars: readonly Bar[]): boolean {
  return bars.some((bar) => barVolume(bar) > 0);
}

/** London calendar-day bars, which is the session the scanner already uses. */
export function sessionBars(bars: readonly Bar[], date: string): Bar[] {
  return bars.filter((bar) => londonDate(bar.time) === date);
}

export function sessionVwap(bars: readonly Bar[]): SessionVwap {
  const empty: SessionVwap = {
    vwap: null,
    sigma: null,
    upper1: null,
    lower1: null,
    upper2: null,
    lower2: null,
    volumeAvailable: false,
    bars: bars.length,
  };
  if (bars.length === 0) return empty;

  const weighted = volumeAvailable(bars);
  let weightSum = 0;
  let pv = 0;
  for (const bar of bars) {
    const weight = weighted ? barVolume(bar) : 1;
    if (!(weight > 0)) continue;
    weightSum += weight;
    pv += typicalPrice(bar) * weight;
  }
  if (!(weightSum > 0)) return { ...empty, volumeAvailable: weighted };

  const vwap = pv / weightSum;
  let varSum = 0;
  for (const bar of bars) {
    const weight = weighted ? barVolume(bar) : 1;
    if (!(weight > 0)) continue;
    const delta = typicalPrice(bar) - vwap;
    varSum += weight * delta * delta;
  }
  const sigma = Math.sqrt(varSum / weightSum);
  const safeSigma = Number.isFinite(sigma) ? sigma : 0;
  return {
    vwap,
    sigma: safeSigma,
    upper1: vwap + safeSigma,
    lower1: vwap - safeSigma,
    upper2: vwap + 2 * safeSigma,
    lower2: vwap - 2 * safeSigma,
    volumeAvailable: weighted,
    bars: bars.length,
  };
}

export function volumeProfile(bars: readonly Bar[], binCount = PROFILE_BINS): VolumeProfile {
  const unavailable: VolumeProfile = {
    poc: null,
    vah: null,
    val: null,
    volumeAvailable: false,
    totalVolume: 0,
    bins: 0,
  };
  if (bars.length === 0 || !volumeAvailable(bars)) return unavailable;

  const low = Math.min(...bars.map((bar) => bar.low));
  const high = Math.max(...bars.map((bar) => bar.high));
  if (!(high > 0) || !(low > 0)) return unavailable;

  const bins = Math.max(8, Math.min(120, Math.floor(binCount)));
  const span = high - low;
  const step = span > 0 ? span / bins : Math.max(Math.abs(high) * 1e-6, 1e-8);
  const volumes = new Array<number>(bins).fill(0);

  for (const bar of bars) {
    const vol = barVolume(bar);
    if (!(vol > 0)) continue;
    if (!(bar.high > bar.low) || span === 0) {
      const idx = clampBin(Math.floor((typicalPrice(bar) - low) / step), bins);
      volumes[idx] = (volumes[idx] ?? 0) + vol;
      continue;
    }
    const start = clampBin(Math.floor((bar.low - low) / step), bins);
    const end = clampBin(Math.floor((bar.high - low) / step), bins);
    const width = end - start + 1;
    const share = vol / width;
    for (let i = start; i <= end; i++) volumes[i] = (volumes[i] ?? 0) + share;
  }

  const totalVolume = volumes.reduce((sum, value) => sum + value, 0);
  if (!(totalVolume > 0)) return unavailable;

  let pocIdx = 0;
  for (let i = 1; i < bins; i++) {
    if ((volumes[i] ?? 0) > (volumes[pocIdx] ?? 0)) pocIdx = i;
  }

  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  let covered = volumes[pocIdx] ?? 0;
  const target = totalVolume * VALUE_AREA_FRACTION;
  while (covered < target && (lowIdx > 0 || highIdx < bins - 1)) {
    const below = lowIdx > 0 ? (volumes[lowIdx - 1] ?? 0) : -1;
    const above = highIdx < bins - 1 ? (volumes[highIdx + 1] ?? 0) : -1;
    if (above > below) {
      highIdx += 1;
      covered += volumes[highIdx] ?? 0;
    } else if (below > above) {
      lowIdx -= 1;
      covered += volumes[lowIdx] ?? 0;
    } else {
      if (lowIdx > 0) {
        lowIdx -= 1;
        covered += volumes[lowIdx] ?? 0;
      }
      if (covered >= target) break;
      if (highIdx < bins - 1) {
        highIdx += 1;
        covered += volumes[highIdx] ?? 0;
      }
    }
  }

  return {
    poc: binMid(low, step, pocIdx),
    vah: binHigh(low, step, highIdx, high),
    val: binLow(low, step, lowIdx),
    volumeAvailable: true,
    totalVolume,
    bins,
  };
}

export function vwapZScore(price: number, vwap: SessionVwap): number | null {
  if (vwap.vwap == null || vwap.sigma == null) return null;
  if (!(vwap.sigma > 0) || !Number.isFinite(price)) return vwap.sigma === 0 && price === vwap.vwap ? 0 : null;
  return (price - vwap.vwap) / vwap.sigma;
}

export function priorDayLevels(daily: readonly Bar[], date: string): { pdh: number | null; pdl: number | null } {
  const previous = [...daily].reverse().find((bar) => londonDate(bar.time) < date);
  if (!previous) return { pdh: null, pdl: null };
  return { pdh: previous.high, pdl: previous.low };
}

export function sessionExtreme(
  bars: readonly Bar[],
  date: string,
  startMin: number,
  endMin: number,
): { high: number; low: number } | null {
  const inside = bars.filter((bar) => {
    const clock = londonClock(new Date(bar.time));
    if (clock.date !== date) return false;
    const mins = clock.hour * 60 + clock.minute;
    return mins >= startMin && mins < endMin;
  });
  if (inside.length === 0) return null;
  return {
    high: Math.max(...inside.map((bar) => bar.high)),
    low: Math.min(...inside.map((bar) => bar.low)),
  };
}

export function proximityTo(price: number, levels: readonly NamedLevel[]): LevelProximity[] {
  return levels
    .filter((level) => Number.isFinite(level.price))
    .map((level) => {
      const distance = price - level.price;
      const distancePct = level.price !== 0 ? (distance / level.price) * 100 : 0;
      return { name: level.name, price: level.price, distance, distancePct };
    })
    .sort((a, b) => Math.abs(a.distance) - Math.abs(b.distance));
}

export function detectSweeps(
  bars: readonly Bar[],
  price: number,
  levels: { pdh: number | null; pdl: number | null; asiaHigh: number | null; asiaLow: number | null; londonHigh: number | null; londonLow: number | null },
): SweepFlag[] {
  if (bars.length === 0) return [];
  const high = Math.max(...bars.map((bar) => bar.high));
  const low = Math.min(...bars.map((bar) => bar.low));
  const flags: SweepFlag[] = [];
  const highs: Array<[string, number | null]> = [
    ["PDH", levels.pdh],
    ["Asia high", levels.asiaHigh],
    ["London high", levels.londonHigh],
  ];
  const lows: Array<[string, number | null]> = [
    ["PDL", levels.pdl],
    ["Asia low", levels.asiaLow],
    ["London low", levels.londonLow],
  ];
  for (const [name, level] of highs) {
    if (level == null) continue;
    flags.push({ name, side: "high", swept: high > level && price < level });
  }
  for (const [name, level] of lows) {
    if (level == null) continue;
    flags.push({ name, side: "low", swept: low < level && price > level });
  }
  return flags;
}

export function computeQuantLevels(input: {
  daily: readonly Bar[];
  intraday: readonly Bar[];
  clock: LondonClock;
  price?: number | null;
}): QuantLevels {
  const date = input.clock.date;
  const today = sessionBars(input.intraday, date);
  const price = input.price ?? today.at(-1)?.close ?? input.daily.at(-1)?.close ?? 0;
  const prior = priorDayLevels(input.daily, date);
  const asia = sessionExtreme(input.intraday, date, ASIA_START_MIN, ASIA_END_MIN);
  const london = sessionExtreme(input.intraday, date, LONDON_START_MIN, LONDON_END_MIN);
  const vwap = sessionVwap(today);
  const profile = volumeProfile(today);
  const named: NamedLevel[] = [];
  pushLevel(named, "PDH", prior.pdh);
  pushLevel(named, "PDL", prior.pdl);
  pushLevel(named, "Asia high", asia?.high ?? null);
  pushLevel(named, "Asia low", asia?.low ?? null);
  pushLevel(named, "London high", london?.high ?? null);
  pushLevel(named, "London low", london?.low ?? null);
  pushLevel(named, "VWAP", vwap.vwap);
  pushLevel(named, "POC", profile.poc);
  pushLevel(named, "VAH", profile.vah);
  pushLevel(named, "VAL", profile.val);
  const proximity = proximityTo(price, named);
  return {
    date,
    price,
    pdh: prior.pdh,
    pdl: prior.pdl,
    asiaHigh: asia?.high ?? null,
    asiaLow: asia?.low ?? null,
    londonHigh: london?.high ?? null,
    londonLow: london?.low ?? null,
    vwap,
    profile,
    zScore: vwapZScore(price, vwap),
    proximity,
    nearest: proximity[0] ?? null,
    sweeps: detectSweeps(today, price, {
      pdh: prior.pdh,
      pdl: prior.pdl,
      asiaHigh: asia?.high ?? null,
      asiaLow: asia?.low ?? null,
      londonHigh: london?.high ?? null,
      londonLow: london?.low ?? null,
    }),
    volumeAvailable: vwap.volumeAvailable || profile.volumeAvailable,
  };
}

function pushLevel(levels: NamedLevel[], name: string, price: number | null): void {
  if (price != null && Number.isFinite(price)) levels.push({ name, price });
}

function clampBin(index: number, bins: number): number {
  if (index < 0) return 0;
  if (index >= bins) return bins - 1;
  return index;
}

function binLow(low: number, step: number, index: number): number {
  return low + index * step;
}

function binHigh(low: number, step: number, index: number, sessionHigh: number): number {
  return Math.min(sessionHigh, low + (index + 1) * step);
}

function binMid(low: number, step: number, index: number): number {
  return low + (index + 0.5) * step;
}
