// Free dealer gamma (GEX) from CBOE delayed option chains. No API key. No orders.
// Calls count positive and puts negative. Failures stay non-blocking.

export const CBOE_OPTIONS = "https://cdn.cboe.com/api/global/delayed_quotes/options";
export const DERIBIT_BOOK = "https://www.deribit.com/api/v2/public/get_book_summary_by_currency";
export const CONTRACT_MULTIPLIER = 100;
export const DERIBIT_MULTIPLIER = 1;
const TIMEOUT_MS = 20_000;
const RISK_FREE = 0.04;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type GammaTickerId = "SPX" | "SPY" | "QQQ" | "GLD" | "USO" | "IWM" | "NVDA" | "TSLA" | "AMD" | "BTC" | "ETH";

export type GammaTicker = {
  id: GammaTickerId;
  cboe: string;
  roots: readonly string[];
  label: string;
  digits: number;
  source: "cboe" | "deribit";
  multiplier: number;
};

export const GAMMA_TICKERS: readonly GammaTicker[] = [
  { id: "SPX", cboe: "_SPX", roots: ["SPX", "SPXW"], label: "S&P 500", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "SPY", cboe: "SPY", roots: ["SPY"], label: "S&P 500", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "QQQ", cboe: "QQQ", roots: ["QQQ"], label: "Nasdaq 100", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "GLD", cboe: "GLD", roots: ["GLD"], label: "Gold", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "USO", cboe: "USO", roots: ["USO"], label: "Oil", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "IWM", cboe: "IWM", roots: ["IWM"], label: "Russell 2000", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "NVDA", cboe: "NVDA", roots: ["NVDA"], label: "NVIDIA", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "TSLA", cboe: "TSLA", roots: ["TSLA"], label: "Tesla", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "AMD", cboe: "AMD", roots: ["AMD"], label: "AMD", digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
  { id: "BTC", cboe: "BTC", roots: ["BTC"], label: "Bitcoin", digits: 1, source: "deribit", multiplier: DERIBIT_MULTIPLIER },
  { id: "ETH", cboe: "ETH", roots: ["ETH"], label: "Ethereum", digits: 2, source: "deribit", multiplier: DERIBIT_MULTIPLIER },
];

export type GammaRegime = "POSITIVE_GAMMA" | "NEGATIVE_GAMMA";
export type GammaRole = "Call Wall" | "Put Wall" | "Gamma Flip" | "Pin / Brake" | "Accel Zone";
export const LADDER_RUNGS = 10;

export type OccContract = {
  root: string;
  expiry: string;
  call: boolean;
  strike: number;
};

export type OptionContract = {
  expiry: string;
  strike: number;
  call: boolean;
  openInterest: number;
  gamma: number | null;
  iv: number | null;
};

export type StrikeGex = {
  strike: number;
  callGex: number;
  putGex: number;
  netGex: number;
};

export type GammaLadderRung = {
  strike: number;
  closestToSpot: boolean;
  callHedge: number;
  putHedge: number;
  netHedge: number;
  role: GammaRole;
};

export type GammaSnapshot = {
  id: string;
  label: string;
  ok: boolean;
  error: string | null;
  spot: number | null;
  expirations: string[];
  callWall: number | null;
  putWall: number | null;
  gammaFlip: number | null;
  netGex: number | null;
  regime: GammaRegime | null;
  contracts: number;
  ladder: GammaLadderRung[];
  frontExpiry: string | null;
  frontCallWall: number | null;
  frontPutWall: number | null;
  frontNetGex: number | null;
  frontRegime: GammaRegime | null;
  frontLadder: GammaLadderRung[];
};

export type ChainGetter = (url: string) => Promise<unknown>;

const OCC = /^([A-Z][A-Z0-9]*?)(\d{6})([CP])(\d{8})$/;

export function gammaTicker(id: string): GammaTicker | null {
  return GAMMA_TICKERS.find((item) => item.id === id.trim().toUpperCase()) ?? null;
}

export function parseOcc(symbol: string): OccContract | null {
  const match = OCC.exec(symbol.trim().toUpperCase());
  if (!match) return null;
  const root = match[1];
  const ymd = match[2];
  const cp = match[3];
  const rawStrike = match[4];
  if (!root || !ymd || !cp || !rawStrike) return null;
  const strike = Number(rawStrike) / 1000;
  if (!(strike > 0)) return null;
  return {
    root,
    expiry: `20${ymd.slice(0, 2)}-${ymd.slice(2, 4)}-${ymd.slice(4, 6)}`,
    call: cp === "C",
    strike,
  };
}

export function blackScholesGamma(spot: number, strike: number, iv: number, years: number, rate = RISK_FREE): number | null {
  if (!(spot > 0) || !(strike > 0) || !(iv > 0) || !(years > 0)) return null;
  const sqrtT = Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate + (iv * iv) / 2) * years) / (iv * sqrtT);
  const pdf = Math.exp(-0.5 * d1 * d1) / Math.sqrt(2 * Math.PI);
  const gamma = pdf / (spot * iv * sqrtT);
  return Number.isFinite(gamma) && gamma >= 0 ? gamma : null;
}

export function dealerGex(
  gamma: number,
  openInterest: number,
  spot: number,
  call: boolean,
  multiplier = CONTRACT_MULTIPLIER,
): number {
  if (!(gamma > 0) || !(openInterest > 0) || !(spot > 0) || !(multiplier > 0)) return 0;
  const magnitude = gamma * openInterest * multiplier * spot * spot * 0.01;
  return call ? magnitude : -magnitude;
}

export function yearsToExpiry(expiry: string, now: Date): number {
  const end = Date.parse(`${expiry}T21:00:00Z`);
  if (!Number.isFinite(end)) return 0;
  const ms = Math.max(end - now.getTime(), 60 * 60 * 1000);
  return ms / (365.25 * 24 * 60 * 60 * 1000);
}

export function pickNearTermExpirations(expiries: readonly string[], today: string): string[] {
  const upcoming = [...new Set(expiries.filter((date) => date >= today))].sort();
  if (upcoming.length === 0) return [];
  const zeroDte = upcoming[0]!;
  const friday = nextFridayOnOrAfter(today);
  const weekly = upcoming.find((date) => date >= friday) ?? upcoming[Math.min(1, upcoming.length - 1)]!;
  const monthly = upcoming.find((date) => isMonthlyExpiry(date)) ?? upcoming[upcoming.length - 1]!;
  return [...new Set([zeroDte, weekly, monthly])].sort();
}

export function contractGamma(contract: OptionContract, spot: number, now: Date): number | null {
  if (contract.gamma != null && Number.isFinite(contract.gamma) && contract.gamma > 0) return contract.gamma;
  if (contract.iv == null || !(contract.iv > 0)) return null;
  return blackScholesGamma(spot, contract.strike, contract.iv, yearsToExpiry(contract.expiry, now));
}

export function strikeGex(
  contracts: readonly OptionContract[],
  spot: number,
  now: Date,
  reprice = false,
  multiplier = CONTRACT_MULTIPLIER,
): StrikeGex[] {
  const byStrike = new Map<number, StrikeGex>();
  for (const contract of contracts) {
    const gamma = reprice
      ? contract.iv != null && contract.iv > 0
        ? blackScholesGamma(spot, contract.strike, contract.iv, yearsToExpiry(contract.expiry, now))
        : contractGamma(contract, spot, now)
      : contractGamma(contract, spot, now);
    if (gamma == null) continue;
    const gex = dealerGex(gamma, contract.openInterest, spot, contract.call, multiplier);
    const row = byStrike.get(contract.strike) ?? { strike: contract.strike, callGex: 0, putGex: 0, netGex: 0 };
    if (contract.call) row.callGex += gex;
    else row.putGex += gex;
    row.netGex = row.callGex + row.putGex;
    byStrike.set(contract.strike, row);
  }
  return [...byStrike.values()].sort((a, b) => a.strike - b.strike);
}

export function callWall(rows: readonly StrikeGex[], spot?: number): number | null {
  const sided = spot != null ? rows.filter((row) => row.strike >= spot) : rows;
  return extremeCallWall(sided.length > 0 ? sided : rows);
}

export function putWall(rows: readonly StrikeGex[], spot?: number): number | null {
  const sided = spot != null ? rows.filter((row) => row.strike <= spot) : rows;
  return extremePutWall(sided.length > 0 ? sided : rows);
}

export function netGex(rows: readonly StrikeGex[]): number {
  return rows.reduce((sum, row) => sum + row.netGex, 0);
}

export function gammaRegime(total: number): GammaRegime {
  return total >= 0 ? "POSITIVE_GAMMA" : "NEGATIVE_GAMMA";
}

export function gammaFlip(
  contracts: readonly OptionContract[],
  spot: number,
  now: Date,
  rows: readonly StrikeGex[],
  multiplier = CONTRACT_MULTIPLIER,
): number | null {
  const priced = flipFromSpotGrid(contracts, spot, now, multiplier);
  if (priced != null) return priced;
  return flipFromStrikeProfile(rows);
}

export function computeGammaLevels(
  ticker: GammaTicker,
  spot: number,
  contracts: readonly OptionContract[],
  now: Date,
): GammaSnapshot {
  const today = now.toISOString().slice(0, 10);
  const expirations = pickNearTermExpirations(
    contracts.map((contract) => contract.expiry),
    today,
  );
  const near = contracts.filter((contract) => expirations.includes(contract.expiry) && contract.openInterest > 0);
  const rows = strikeGex(near, spot, now, false, ticker.multiplier);
  const total = netGex(rows);
  const walls = {
    callWall: callWall(rows, spot),
    putWall: putWall(rows, spot),
    gammaFlip: gammaFlip(near, spot, now, rows, ticker.multiplier),
  };
  const frontExpiry = nearestExpiry(
    contracts.map((contract) => contract.expiry),
    today,
  );
  const frontContracts = contracts.filter((contract) => contract.expiry === frontExpiry && contract.openInterest > 0);
  const frontRows = strikeGex(frontContracts, spot, now, false, ticker.multiplier);
  const frontTotal = netGex(frontRows);
  const frontWalls = {
    callWall: callWall(frontRows, spot),
    putWall: putWall(frontRows, spot),
    gammaFlip: gammaFlip(frontContracts, spot, now, frontRows, ticker.multiplier),
  };
  return {
    id: ticker.id,
    label: ticker.label,
    ok: rows.length > 0 && spot > 0,
    error: rows.length > 0 && spot > 0 ? null : "no usable near-term gamma",
    spot,
    expirations,
    callWall: walls.callWall,
    putWall: walls.putWall,
    gammaFlip: walls.gammaFlip,
    netGex: rows.length > 0 ? total : null,
    regime: rows.length > 0 ? gammaRegime(total) : null,
    contracts: near.length,
    ladder: buildGammaLadder(rows, spot, walls),
    frontExpiry,
    frontCallWall: frontWalls.callWall,
    frontPutWall: frontWalls.putWall,
    frontNetGex: frontRows.length > 0 ? frontTotal : null,
    frontRegime: frontRows.length > 0 ? gammaRegime(frontTotal) : null,
    frontLadder: buildGammaLadder(frontRows, spot, frontWalls),
  };
}

export function nearestExpiry(expiries: readonly string[], today: string): string | null {
  const upcoming = [...new Set(expiries.filter((date) => date >= today))].sort();
  return upcoming[0] ?? null;
}

export function buildGammaLadder(
  rows: readonly StrikeGex[],
  spot: number,
  marks: { callWall: number | null; putWall: number | null; gammaFlip: number | null },
  limit = LADDER_RUNGS,
): GammaLadderRung[] {
  if (!(spot > 0) || rows.length === 0) return [];
  const closest = [...rows].sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot) || a.strike - b.strike);
  const picked = closest.slice(0, Math.max(1, Math.min(limit, closest.length)));
  const nearestStrike = picked[0]?.strike ?? null;
  const flipStrike = nearestTo(picked, marks.gammaFlip);
  return picked
    .slice()
    .sort((a, b) => b.strike - a.strike)
    .map((row) => ({
      strike: row.strike,
      closestToSpot: nearestStrike != null && row.strike === nearestStrike,
      callHedge: row.callGex,
      putHedge: row.putGex,
      netHedge: row.netGex,
      role: ladderRole(row, marks, flipStrike),
    }));
}

export function formatHedgeMillions(value: number): string {
  const millions = value / 1_000_000;
  const sign = millions > 0 ? "+" : millions < 0 ? "-" : "";
  return `${sign}$${Math.abs(millions).toFixed(2)}M`;
}

export function formatGammaLadder(snapshot: GammaSnapshot): string[] {
  if (!snapshot.ok || snapshot.ladder.length === 0) {
    return [`${snapshot.id} ladder unavailable${snapshot.error ? ` | ${snapshot.error}` : ""}`];
  }
  const lines = [
    `${snapshot.id} ${snapshot.label} | spot ${snapshot.spot?.toFixed(2) ?? "-"} | ${snapshot.regime ?? "-"} | near-term ${snapshot.expirations.join(",")}`,
    "STRIKE     CALL_HEDGE   PUT_HEDGE    NET_HEDGE    ROLE",
    ...formatLadderRows(snapshot.ladder),
  ];
  if (snapshot.frontExpiry && snapshot.frontLadder.length > 0) {
    lines.push("");
    lines.push(
      `${snapshot.id} front ${snapshot.frontExpiry} | call ${snapshot.frontCallWall ?? "-"} | put ${snapshot.frontPutWall ?? "-"} | net ${snapshot.frontNetGex == null ? "-" : formatHedgeMillions(snapshot.frontNetGex)} | ${snapshot.frontRegime ?? "-"}`,
    );
    lines.push("STRIKE     CALL_HEDGE   PUT_HEDGE    NET_HEDGE    ROLE");
    lines.push(...formatLadderRows(snapshot.frontLadder));
  }
  return lines;
}

function formatLadderRows(ladder: readonly GammaLadderRung[]): string[] {
  return ladder.map((rung) => {
    const mark = rung.closestToSpot ? ">" : " ";
    return `${mark}${rung.strike.toFixed(2).padEnd(9)} ${formatHedgeMillions(rung.callHedge).padEnd(12)} ${formatHedgeMillions(rung.putHedge).padEnd(12)} ${formatHedgeMillions(rung.netHedge).padEnd(12)} ${rung.role}`;
  });
}

export function parseCboeChain(
  payload: unknown,
  ticker: GammaTicker,
): { spot: number; contracts: OptionContract[] } | null {
  if (!payload || typeof payload !== "object") return null;
  const data = (payload as { data?: unknown }).data;
  if (!data || typeof data !== "object") return null;
  const row = data as { current_price?: unknown; close?: unknown; options?: unknown };
  const spot = finite(row.current_price) ?? finite(row.close);
  if (spot == null || !(spot > 0) || !Array.isArray(row.options)) return null;
  const contracts: OptionContract[] = [];
  for (const item of row.options) {
    if (!item || typeof item !== "object") continue;
    const option = item as { option?: unknown; open_interest?: unknown; gamma?: unknown; iv?: unknown };
    if (typeof option.option !== "string") continue;
    const occ = parseOcc(option.option);
    if (!occ || !ticker.roots.includes(occ.root)) continue;
    contracts.push({
      expiry: occ.expiry,
      strike: occ.strike,
      call: occ.call,
      openInterest: Math.max(0, finite(option.open_interest) ?? 0),
      gamma: finite(option.gamma),
      iv: finite(option.iv),
    });
  }
  return { spot, contracts };
}

export function unavailableGamma(ticker: GammaTicker, error: string): GammaSnapshot {
  return {
    id: ticker.id,
    label: ticker.label,
    ok: false,
    error,
    spot: null,
    expirations: [],
    callWall: null,
    putWall: null,
    gammaFlip: null,
    netGex: null,
    regime: null,
    contracts: 0,
    ladder: [],
    frontExpiry: null,
    frontCallWall: null,
    frontPutWall: null,
    frontNetGex: null,
    frontRegime: null,
    frontLadder: [],
  };
}

export async function fetchGammaLevels(
  id: string,
  getter: ChainGetter = getCboeJson,
  now = new Date(),
): Promise<GammaSnapshot> {
  const ticker = gammaTicker(id);
  if (!ticker) {
    return unavailableGamma(
      { id: "SPY", cboe: "SPY", roots: ["SPY"], label: id, digits: 2, source: "cboe", multiplier: CONTRACT_MULTIPLIER },
      "unknown gamma ticker",
    );
  }
  try {
    if (ticker.source === "deribit") {
      const payload = await getter(`${DERIBIT_BOOK}?currency=${ticker.id}&kind=option`);
      const parsed = parseDeribitChain(payload, ticker);
      if (!parsed) return unavailableGamma(ticker, "Deribit chain missing or invalid");
      return computeGammaLevels(ticker, parsed.spot, parsed.contracts, now);
    }
    const payload = await getter(`${CBOE_OPTIONS}/${ticker.cboe}.json`);
    const parsed = parseCboeChain(payload, ticker);
    if (!parsed) return unavailableGamma(ticker, "CBOE chain missing or invalid");
    return computeGammaLevels(ticker, parsed.spot, parsed.contracts, now);
  } catch (err) {
    const message = err instanceof Error ? err.message : `${ticker.source} request failed`;
    return unavailableGamma(ticker, message);
  }
}

export async function fetchGammaBoard(
  getter: ChainGetter = getCboeJson,
  now = new Date(),
  ids?: readonly string[],
): Promise<GammaSnapshot[]> {
  const selected = selectGammaTickers(ids);
  return Promise.all(selected.map((ticker) => fetchGammaLevels(ticker.id, getter, now)));
}

export function selectGammaTickers(ids?: readonly string[]): GammaTicker[] {
  if (!ids || ids.length === 0) return [...GAMMA_TICKERS];
  const out: GammaTicker[] = [];
  for (const raw of ids) {
    const ticker = gammaTicker(raw);
    if (ticker && !out.some((item) => item.id === ticker.id)) out.push(ticker);
  }
  return out;
}

const MONTHS: Record<string, string> = {
  JAN: "01",
  FEB: "02",
  MAR: "03",
  APR: "04",
  MAY: "05",
  JUN: "06",
  JUL: "07",
  AUG: "08",
  SEP: "09",
  OCT: "10",
  NOV: "11",
  DEC: "12",
};

export function parseDeribitInstrument(name: string): OccContract | null {
  const match = /^(BTC|ETH)-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/.exec(name.trim().toUpperCase());
  if (!match) return null;
  const root = match[1];
  const day = match[2];
  const mon = match[3];
  const year = match[4];
  const strikeRaw = match[5];
  const cp = match[6];
  const month = mon ? MONTHS[mon] : undefined;
  const strike = Number(strikeRaw);
  if (!root || !day || !month || !year || !(strike > 0) || !cp) return null;
  return {
    root,
    expiry: `20${year}-${month}-${day.padStart(2, "0")}`,
    call: cp === "C",
    strike,
  };
}

export function parseDeribitChain(
  payload: unknown,
  ticker: GammaTicker,
): { spot: number; contracts: OptionContract[] } | null {
  if (!payload || typeof payload !== "object") return null;
  const result = (payload as { result?: unknown }).result;
  if (!Array.isArray(result) || result.length === 0) return null;
  let spot: number | null = null;
  const contracts: OptionContract[] = [];
  for (const item of result) {
    if (!item || typeof item !== "object") continue;
    const row = item as {
      instrument_name?: unknown;
      open_interest?: unknown;
      mark_iv?: unknown;
      underlying_price?: unknown;
    };
    if (typeof row.instrument_name !== "string") continue;
    const parsed = parseDeribitInstrument(row.instrument_name);
    if (!parsed || parsed.root !== ticker.id) continue;
    const under = finite(row.underlying_price);
    if (under != null && under > 0) spot = under;
    const ivPct = finite(row.mark_iv);
    contracts.push({
      expiry: parsed.expiry,
      strike: parsed.strike,
      call: parsed.call,
      openInterest: Math.max(0, finite(row.open_interest) ?? 0),
      gamma: null,
      iv: ivPct != null && ivPct > 0 ? ivPct / 100 : null,
    });
  }
  if (spot == null || contracts.length === 0) return null;
  return { spot, contracts };
}

export async function getCboeJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        accept: "application/json,text/plain,*/*",
        "user-agent": USER_AGENT,
        referer: "https://www.cboe.com/",
      },
    });
    if (response.status === 429) throw new Error(url.includes("deribit.com") ? "Deribit rate-limited" : "CBOE rate-limited");
    if (!response.ok) throw new Error(`${url.includes("deribit.com") ? "Deribit" : "CBOE"} HTTP ${response.status}`);
    return (await response.json()) as unknown;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(url.includes("deribit.com") ? "Deribit timed out" : "CBOE timed out");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function extremeCallWall(rows: readonly StrikeGex[]): number | null {
  let best: StrikeGex | null = null;
  for (const row of rows) {
    if (!(row.callGex > 0)) continue;
    if (!best || row.callGex > best.callGex) best = row;
  }
  return best?.strike ?? null;
}

function extremePutWall(rows: readonly StrikeGex[]): number | null {
  let best: StrikeGex | null = null;
  for (const row of rows) {
    if (!(row.putGex < 0)) continue;
    if (!best || row.putGex < best.putGex) best = row;
  }
  return best?.strike ?? null;
}

function flipFromSpotGrid(
  contracts: readonly OptionContract[],
  spot: number,
  now: Date,
  multiplier = CONTRACT_MULTIPLIER,
): number | null {
  const withIv = contracts.filter((contract) => contract.iv != null && contract.iv > 0 && contract.openInterest > 0);
  if (withIv.length < 4 || !(spot > 0)) return null;
  const lo = spot * 0.92;
  const hi = spot * 1.08;
  const steps = 48;
  let prevSpot = lo;
  let prevGex = netGex(strikeGex(withIv, lo, now, true, multiplier));
  for (let i = 1; i <= steps; i++) {
    const nextSpot = lo + ((hi - lo) * i) / steps;
    const nextGex = netGex(strikeGex(withIv, nextSpot, now, true, multiplier));
    if (prevGex === 0) return prevSpot;
    if (prevGex * nextGex < 0) {
      const weight = prevGex / (prevGex - nextGex);
      return prevSpot + weight * (nextSpot - prevSpot);
    }
    prevSpot = nextSpot;
    prevGex = nextGex;
  }
  return null;
}

function flipFromStrikeProfile(rows: readonly StrikeGex[]): number | null {
  if (rows.length === 0) return null;
  let prev = rows[0]!;
  if (prev.netGex === 0) return prev.strike;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.netGex === 0) return row.strike;
    if (prev.netGex * row.netGex < 0) {
      const weight = prev.netGex / (prev.netGex - row.netGex);
      return prev.strike + weight * (row.strike - prev.strike);
    }
    prev = row;
  }
  return null;
}

function nextFridayOnOrAfter(today: string): string {
  const date = new Date(`${today}T00:00:00Z`);
  const day = date.getUTCDay();
  const add = (5 - day + 7) % 7;
  date.setUTCDate(date.getUTCDate() + add);
  return date.toISOString().slice(0, 10);
}

function isMonthlyExpiry(date: string): boolean {
  const value = new Date(`${date}T00:00:00Z`);
  return value.getUTCDay() === 5 && value.getUTCDate() >= 15 && value.getUTCDate() <= 21;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nearestTo(rows: readonly StrikeGex[], price: number | null): number | null {
  if (price == null || rows.length === 0) return null;
  let best = rows[0]!;
  for (const row of rows) {
    if (Math.abs(row.strike - price) < Math.abs(best.strike - price)) best = row;
  }
  return best.strike;
}

function ladderRole(
  row: StrikeGex,
  marks: { callWall: number | null; putWall: number | null; gammaFlip: number | null },
  flipStrike: number | null,
): GammaRole {
  if (marks.callWall != null && row.strike === marks.callWall) return "Call Wall";
  if (marks.putWall != null && row.strike === marks.putWall) return "Put Wall";
  if (flipStrike != null && row.strike === flipStrike) return "Gamma Flip";
  return row.netGex >= 0 ? "Pin / Brake" : "Accel Zone";
}
