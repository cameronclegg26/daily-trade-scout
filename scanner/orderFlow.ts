// Free Hyperliquid L2 and trade flow. Public REST, no API key, no orders.
// Failures stay non-blocking: callers get ok:false instead of a throw.

export const HYPERLIQUID_INFO = "https://api.hyperliquid.xyz/info";
export const WALL_BAND = 0.02;
export const DEFAULT_IMBALANCE_LEVELS = 10;
export const DEFAULT_WALLS = 3;
const TIMEOUT_MS = 8_000;
const USER_AGENT = "daily-trade-scout/0.1 (educational research; alerts only)";

/** Scanner ids mapped to Hyperliquid perp coins. */
export const PERP_COINS: Readonly<Record<string, string>> = {
  BTC: "BTC",
  ETH: "ETH",
  SOL: "SOL",
  XRP: "XRP",
  ZEC: "ZEC",
  HYPE: "HYPE",
};

export type BookLevel = {
  px: number;
  sz: number;
  n: number;
};

export type L2Book = {
  bids: BookLevel[];
  asks: BookLevel[];
};

export type PublicTrade = {
  px: number;
  sz: number;
  side: "buy" | "sell";
  time: number;
};

export type LiquidityWall = {
  side: "bid" | "ask";
  price: number;
  size: number;
  notional: number;
};

export type TradeFlow = {
  buyVolume: number;
  sellVolume: number;
  delta: number;
  displacement: number;
  absorption: number;
  trades: number;
};

export type OrderFlowSnapshot = {
  coin: string;
  ok: boolean;
  error: string | null;
  mid: number | null;
  imbalance: number | null;
  imbalanceRatio: number | null;
  bidDepth: number | null;
  askDepth: number | null;
  bidWalls: LiquidityWall[];
  askWalls: LiquidityWall[];
  flow: TradeFlow | null;
};

export type InfoPoster = (body: Record<string, unknown>) => Promise<unknown>;

export function perpCoin(symbol: string): string | null {
  return PERP_COINS[symbol.trim().toUpperCase()] ?? null;
}

export function parseL2Book(value: unknown): L2Book | null {
  if (!value || typeof value !== "object") return null;
  const levels = (value as { levels?: unknown }).levels;
  if (!Array.isArray(levels) || levels.length < 2) return null;
  const bids = parseSide(levels[0]);
  const asks = parseSide(levels[1]);
  if (!bids || !asks) return null;
  return { bids, asks };
}

export function parseRecentTrades(value: unknown): PublicTrade[] {
  if (!Array.isArray(value)) return [];
  const trades: PublicTrade[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const item = row as { px?: unknown; sz?: unknown; side?: unknown; time?: unknown };
    const px = Number(item.px);
    const sz = Number(item.sz);
    const time = typeof item.time === "number" ? item.time : Number(item.time);
    if (!(px > 0) || !(sz > 0) || !Number.isFinite(time)) continue;
    const side = item.side === "B" ? "buy" : item.side === "A" ? "sell" : null;
    if (!side) continue;
    trades.push({ px, sz, side, time });
  }
  return trades.sort((a, b) => a.time - b.time);
}

export function midPrice(book: L2Book): number | null {
  const bid = book.bids[0]?.px;
  const ask = book.asks[0]?.px;
  if (bid != null && ask != null && bid > 0 && ask > 0) return (bid + ask) / 2;
  if (bid != null && bid > 0) return bid;
  if (ask != null && ask > 0) return ask;
  return null;
}

export function bookImbalance(
  book: L2Book,
  depth = DEFAULT_IMBALANCE_LEVELS,
): { bidDepth: number; askDepth: number; ratio: number | null; imbalance: number | null } {
  const n = Math.max(1, Math.floor(depth));
  const bidDepth = book.bids.slice(0, n).reduce((sum, level) => sum + level.sz, 0);
  const askDepth = book.asks.slice(0, n).reduce((sum, level) => sum + level.sz, 0);
  const total = bidDepth + askDepth;
  return {
    bidDepth,
    askDepth,
    ratio: askDepth > 0 ? bidDepth / askDepth : bidDepth > 0 ? Number.POSITIVE_INFINITY : null,
    imbalance: total > 0 ? (bidDepth - askDepth) / total : null,
  };
}

export function liquidityWalls(
  book: L2Book,
  mid: number,
  band = WALL_BAND,
  top = DEFAULT_WALLS,
): { bidWalls: LiquidityWall[]; askWalls: LiquidityWall[] } {
  return {
    bidWalls: clusterWalls(book.bids, "bid", mid, band, top),
    askWalls: clusterWalls(book.asks, "ask", mid, band, top),
  };
}

export function tradeDeltaAbsorption(trades: readonly PublicTrade[], mid: number | null): TradeFlow | null {
  if (trades.length === 0) return null;
  let buyVolume = 0;
  let sellVolume = 0;
  let minPx = trades[0]!.px;
  let maxPx = trades[0]!.px;
  const buckets = new Map<string, number>();
  for (const trade of trades) {
    if (trade.side === "buy") buyVolume += trade.sz;
    else sellVolume += trade.sz;
    minPx = Math.min(minPx, trade.px);
    maxPx = Math.max(maxPx, trade.px);
    const key = trade.px.toPrecision(6);
    buckets.set(key, (buckets.get(key) ?? 0) + trade.sz);
  }
  const total = buyVolume + sellVolume;
  const ref = mid != null && mid > 0 ? mid : (minPx + maxPx) / 2;
  const displacement = ref > 0 ? (maxPx - minPx) / ref : 0;
  let dominant = 0;
  for (const size of buckets.values()) dominant = Math.max(dominant, size);
  const share = total > 0 ? dominant / total : 0;
  const stuck = 1 - Math.min(1, displacement / 0.0015);
  const absorption = clamp01(share * stuck);
  return {
    buyVolume,
    sellVolume,
    delta: buyVolume - sellVolume,
    displacement,
    absorption,
    trades: trades.length,
  };
}

export function snapshotFromBook(
  coin: string,
  book: L2Book,
  trades: readonly PublicTrade[],
  depth = DEFAULT_IMBALANCE_LEVELS,
): OrderFlowSnapshot {
  const mid = midPrice(book);
  const depthStats = bookImbalance(book, depth);
  const walls = mid == null ? { bidWalls: [], askWalls: [] } : liquidityWalls(book, mid);
  return {
    coin,
    ok: true,
    error: null,
    mid,
    imbalance: depthStats.imbalance,
    imbalanceRatio: finiteOrNull(depthStats.ratio),
    bidDepth: depthStats.bidDepth,
    askDepth: depthStats.askDepth,
    bidWalls: walls.bidWalls,
    askWalls: walls.askWalls,
    flow: tradeDeltaAbsorption(trades, mid),
  };
}

export function unavailableOrderFlow(coin: string, error: string): OrderFlowSnapshot {
  return {
    coin,
    ok: false,
    error,
    mid: null,
    imbalance: null,
    imbalanceRatio: null,
    bidDepth: null,
    askDepth: null,
    bidWalls: [],
    askWalls: [],
    flow: null,
  };
}

export async function fetchOrderFlow(
  symbol: string,
  poster: InfoPoster = postInfo,
): Promise<OrderFlowSnapshot> {
  const coin = perpCoin(symbol);
  if (!coin) return unavailableOrderFlow(symbol, "no Hyperliquid perp mapping");
  try {
    const [bookRaw, tradesRaw] = await Promise.all([
      poster({ type: "l2Book", coin }),
      poster({ type: "recentTrades", coin }),
    ]);
    const book = parseL2Book(bookRaw);
    if (!book || (book.bids.length === 0 && book.asks.length === 0)) {
      return unavailableOrderFlow(coin, "empty or invalid L2 book");
    }
    return snapshotFromBook(coin, book, parseRecentTrades(tradesRaw));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Hyperliquid request failed";
    return unavailableOrderFlow(coin, message);
  }
}

export async function postInfo(body: Record<string, unknown>): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(HYPERLIQUID_INFO, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify(body),
    });
    if (response.status === 429) throw new Error("Hyperliquid rate-limited");
    if (!response.ok) throw new Error(`Hyperliquid HTTP ${response.status}`);
    return (await response.json()) as unknown;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw new Error("Hyperliquid timed out");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function parseSide(value: unknown): BookLevel[] | null {
  if (!Array.isArray(value)) return null;
  const levels: BookLevel[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const item = row as { px?: unknown; sz?: unknown; n?: unknown };
    const px = Number(item.px);
    const sz = Number(item.sz);
    const n = Number(item.n);
    if (!(px > 0) || !(sz >= 0) || !Number.isFinite(sz)) continue;
    levels.push({ px, sz, n: Number.isFinite(n) ? n : 0 });
  }
  return levels;
}

function clusterWalls(
  levels: readonly BookLevel[],
  side: "bid" | "ask",
  mid: number,
  band: number,
  top: number,
): LiquidityWall[] {
  if (!(mid > 0)) return [];
  const near = levels.filter((level) => Math.abs(level.px - mid) / mid <= band && level.sz > 0);
  const clusterGap = mid * 0.0005;
  const clusters: LiquidityWall[] = [];
  for (const level of near) {
    const last = clusters.at(-1);
    if (last && Math.abs(level.px - last.price) <= clusterGap) {
      const size = last.size + level.sz;
      last.price = (last.price * last.size + level.px * level.sz) / size;
      last.size = size;
      last.notional = last.price * last.size;
      continue;
    }
    clusters.push({ side, price: level.px, size: level.sz, notional: level.px * level.sz });
  }
  return clusters.sort((a, b) => b.size - a.size).slice(0, Math.max(1, top));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function finiteOrNull(value: number | null): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return value;
}
