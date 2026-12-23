// Broker-agnostic MT5 symbol aliases. Scanner ids stay the desk names.

import type { MarketKind, Spec } from "../scanner/universe.js";

export type Mt5Symbol = {
  id: string;
  name: string;
  yahoo: string;
  kind: MarketKind;
  round: number;
  digits: number;
  aliases: readonly string[];
  weekendOk: boolean;
};

export const MT5_SYMBOLS: readonly Mt5Symbol[] = [
  {
    id: "GOLD",
    name: "Gold",
    yahoo: "GC=F",
    kind: "gold",
    round: 10,
    digits: 2,
    aliases: ["XAUUSD", "GOLD", "XAUUSDm", "XAUUSD.a"],
    weekendOk: false,
  },
  {
    id: "NAS100",
    name: "NAS100",
    yahoo: "^NDX",
    kind: "index",
    round: 50,
    digits: 2,
    aliases: ["NAS100", "USTEC", "US100", "NDX100", "USTECH"],
    weekendOk: false,
  },
  {
    id: "US500",
    name: "US500",
    yahoo: "ES=F",
    kind: "index",
    round: 25,
    digits: 2,
    aliases: ["US500", "SP500", "SPX500", "SPX", "USA500"],
    weekendOk: false,
  },
  {
    id: "US30",
    name: "US30",
    yahoo: "YM=F",
    kind: "index",
    round: 100,
    digits: 1,
    aliases: ["US30", "DJ30", "WS30", "DJIA"],
    weekendOk: false,
  },
  {
    id: "OIL",
    name: "Oil",
    yahoo: "CL=F",
    kind: "oil",
    round: 1,
    digits: 2,
    aliases: ["USOIL", "WTI", "XTIUSD", "USOUSD", "WTICOUSD", "CL-OIL"],
    weekendOk: false,
  },
  {
    id: "EURUSD",
    name: "EUR/USD",
    yahoo: "EURUSD=X",
    kind: "fx",
    round: 0.005,
    digits: 5,
    aliases: ["EURUSD"],
    weekendOk: false,
  },
  {
    id: "GBPUSD",
    name: "GBP/USD",
    yahoo: "GBPUSD=X",
    kind: "fx",
    round: 0.005,
    digits: 5,
    aliases: ["GBPUSD"],
    weekendOk: false,
  },
  {
    id: "USDJPY",
    name: "USD/JPY",
    yahoo: "JPY=X",
    kind: "fx",
    round: 0.5,
    digits: 3,
    aliases: ["USDJPY"],
    weekendOk: false,
  },
  {
    id: "BTC",
    name: "Bitcoin",
    yahoo: "BTC-USD",
    kind: "crypto",
    round: 500,
    digits: 2,
    aliases: ["BTCUSD", "BTCUSDT", "BTCUSD.a"],
    weekendOk: true,
  },
  {
    id: "ETH",
    name: "Ethereum",
    yahoo: "ETH-USD",
    kind: "crypto",
    round: 25,
    digits: 2,
    aliases: ["ETHUSD", "ETHUSDT", "ETHUSD.a"],
    weekendOk: true,
  },
];

export function envOverrideKey(id: string): string {
  return `MT5_SYMBOL_${id}`;
}

export function overrideFor(id: string, env: Record<string, string | undefined> = process.env): string | null {
  const value = env[envOverrideKey(id)]?.trim();
  return value ? value : null;
}

/** Exact alias, or alias plus a broker suffix such as `.a`, `m`, or `-ECN`. */
export function aliasMatches(brokerName: string, alias: string): boolean {
  const name = brokerName.trim().toUpperCase();
  const key = alias.trim().toUpperCase();
  if (!name || !key) return false;
  if (name === key) return true;
  if (!name.startsWith(key)) return false;
  const rest = name.slice(key.length);
  if (!rest) return true;
  if (!/^[A-Z0-9]/.test(rest)) return true;
  return /^[A-Z]$/.test(rest) || /^(PRO|RAW|CASH|MINI|MICRO|ECN|STD|STP)$/.test(rest);
}

export function resolveBrokerSymbol(
  spec: Mt5Symbol,
  available: readonly string[],
  env: Record<string, string | undefined> = process.env,
): string | null {
  const override = overrideFor(spec.id, env);
  if (override) {
    const hit = available.find((name) => name.toUpperCase() === override.toUpperCase());
    return hit ?? override;
  }
  const upper = available.map((name) => ({ raw: name, key: name.toUpperCase() }));
  for (const alias of spec.aliases) {
    const exact = upper.find((row) => row.key === alias.toUpperCase());
    if (exact) return exact.raw;
  }
  for (const alias of spec.aliases) {
    const suffix = upper.find((row) => aliasMatches(row.raw, alias));
    if (suffix) return suffix.raw;
  }
  return null;
}

export function toSpec(symbol: Mt5Symbol): Spec {
  return {
    id: symbol.id,
    name: symbol.name,
    yahoo: symbol.yahoo,
    kind: symbol.kind,
    round: symbol.round,
    digits: symbol.digits,
  };
}

export function findSymbol(id: string): Mt5Symbol | undefined {
  return MT5_SYMBOLS.find((symbol) => symbol.id === id);
}
