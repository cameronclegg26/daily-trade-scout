// Display names used by the desk vs API symbols on the current Vest gateway.

export const TRADE_SYMBOLS = ["NAS100-PERP", "SP500-PERP"] as const;
export type TradeSymbol = (typeof TRADE_SYMBOLS)[number];

export type SymbolMap = {
  display: TradeSymbol;
  api: string;
  gamma: "QQQ" | "SPY";
  yahoo: "QQQ" | "SPY";
  sizeDecimals: number;
  priceDecimals: number;
  tickSize: number;
};

export const SYMBOLS: Record<TradeSymbol, SymbolMap> = {
  "NAS100-PERP": {
    display: "NAS100-PERP",
    api: "NDX-USD-PERP",
    gamma: "QQQ",
    yahoo: "QQQ",
    sizeDecimals: 4,
    priceDecimals: 2,
    tickSize: 0.25,
  },
  "SP500-PERP": {
    display: "SP500-PERP",
    api: "SPX-USD-PERP",
    gamma: "SPY",
    yahoo: "SPY",
    sizeDecimals: 4,
    priceDecimals: 2,
    tickSize: 0.25,
  },
};

const ALIASES: Record<string, TradeSymbol> = {
  "NAS100-PERP": "NAS100-PERP",
  "NDX-USD-PERP": "NAS100-PERP",
  "SP500-PERP": "SP500-PERP",
  "SPX-USD-PERP": "SP500-PERP",
};

export function tradeSymbol(raw: string): TradeSymbol | null {
  return ALIASES[raw.trim().toUpperCase()] ?? null;
}

export function apiSymbol(raw: string): string {
  const display = tradeSymbol(raw);
  return display ? SYMBOLS[display].api : raw;
}

export function displaySymbol(raw: string): string {
  return tradeSymbol(raw) ?? raw;
}

export function isTradeSymbol(raw: string): boolean {
  return tradeSymbol(raw) != null;
}
