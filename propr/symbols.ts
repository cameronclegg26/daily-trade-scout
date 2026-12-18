// Propr perp symbols. Scanner ids stay in scanner/universe.ts so the
// research scan does not grow a new market.

import type { MarketKind, Spec } from "../scanner/universe.js";

export type ProprSymbol = {
  id: string;
  name: string;
  yahoo: string;
  /** Propr `asset` / `base`. HIP-3 names keep the `xyz:` prefix. */
  asset: string;
  kind: MarketKind;
  /** Round-number spacing used by the existing level rules. */
  round: number;
  /** Decimal places for order prices. */
  priceDigits: number;
  /** Quantity step. Sizes are rounded down to this. */
  qtyStep: number;
  /** Smallest quantity Propr or the exchange documents for this market. */
  minQty: number;
  /** Leverage category on GET /leverage-limits/effective. */
  leverageClass: "crypto" | "index" | "commodity";
  /** Present in the public Propr asset table. */
  minQtySource: "propr-docs" | "hyperliquid-szDecimals";
};

export const PROPR_SYMBOLS: readonly ProprSymbol[] = [
  {
    id: "BTC",
    name: "Bitcoin",
    yahoo: "BTC-USD",
    asset: "BTC",
    kind: "crypto",
    round: 500,
    priceDigits: 1,
    qtyStep: 0.001,
    minQty: 0.001,
    leverageClass: "crypto",
    minQtySource: "propr-docs",
  },
  {
    id: "ETH",
    name: "Ethereum",
    yahoo: "ETH-USD",
    asset: "ETH",
    kind: "crypto",
    round: 25,
    priceDigits: 2,
    qtyStep: 0.01,
    minQty: 0.01,
    leverageClass: "crypto",
    minQtySource: "propr-docs",
  },
  {
    id: "SOL",
    name: "Solana",
    yahoo: "SOL-USD",
    asset: "SOL",
    kind: "crypto",
    round: 1,
    priceDigits: 2,
    qtyStep: 0.1,
    minQty: 0.1,
    leverageClass: "crypto",
    minQtySource: "propr-docs",
  },
  {
    id: "XRP",
    name: "XRP",
    yahoo: "XRP-USD",
    asset: "XRP",
    kind: "crypto",
    round: 0.05,
    priceDigits: 4,
    qtyStep: 1,
    minQty: 1,
    leverageClass: "crypto",
    minQtySource: "propr-docs",
  },
  {
    id: "SP500",
    name: "S&P 500",
    yahoo: "^GSPC",
    asset: "xyz:SP500",
    kind: "index",
    round: 25,
    priceDigits: 2,
    qtyStep: 0.001,
    minQty: 0.001,
    leverageClass: "index",
    minQtySource: "hyperliquid-szDecimals",
  },
  {
    id: "XYZ100",
    name: "XYZ100",
    yahoo: "^NDX",
    asset: "xyz:XYZ100",
    kind: "index",
    round: 50,
    priceDigits: 2,
    qtyStep: 0.0001,
    minQty: 0.0001,
    leverageClass: "index",
    minQtySource: "hyperliquid-szDecimals",
  },
  {
    id: "OIL",
    name: "WTI crude",
    yahoo: "CL=F",
    asset: "xyz:CL",
    kind: "oil",
    round: 1,
    priceDigits: 2,
    qtyStep: 0.001,
    minQty: 0.001,
    leverageClass: "commodity",
    minQtySource: "hyperliquid-szDecimals",
  },
  {
    id: "GOLD",
    name: "Gold",
    yahoo: "GC=F",
    asset: "xyz:GOLD",
    kind: "gold",
    round: 10,
    priceDigits: 2,
    qtyStep: 0.0001,
    minQty: 0.0001,
    leverageClass: "commodity",
    minQtySource: "hyperliquid-szDecimals",
  },
];

export function findSymbol(id: string): ProprSymbol | undefined {
  return PROPR_SYMBOLS.find((symbol) => symbol.id === id);
}

/** Spec for the existing A / A+ rules. No Sabio contract multiplier. */
export function toSpec(symbol: ProprSymbol): Spec {
  return {
    id: symbol.id,
    name: symbol.name,
    yahoo: symbol.yahoo,
    kind: symbol.kind,
    round: symbol.round,
    digits: symbol.priceDigits,
  };
}
