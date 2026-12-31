// Typed Vest REST client. Public market data needs no key. Private calls use X-API-KEY.

import { envString } from "./env.js";
import { buildClosePayload, buildOrderPayload } from "./orders.js";
import { signCancel } from "./signing.js";
import { apiSymbol, displaySymbol, SYMBOLS, tradeSymbol } from "./symbols.js";
import type {
  HttpClient,
  PlaceOrderInput,
  VestAccount,
  VestKline,
  VestOrderAck,
  VestPosition,
  VestTicker,
} from "./types.js";

export const DEFAULT_VEST_BASE = "https://serverprod.vest.exchange/v2";
export const FALLBACK_EXCHANGE = "https://api-gateway.hz.vestmarkets.com/v3";
export const FALLBACK_KLINES = "https://api-gateway.hz.vestmarkets.com/v2";

const TIMEOUT_MS = 12_000;

export type VestClientOptions = {
  baseUrl?: string;
  apiKey?: string;
  accountGroup?: string;
  signingKey?: string;
  http?: HttpClient;
  now?: () => number;
};

export class VestClient {
  readonly baseUrl: string;
  readonly accountGroup: string;
  private readonly apiKey: string;
  private readonly signingKey: string;
  private readonly http: HttpClient;
  private readonly now: () => number;
  private nonce: number;

  constructor(options: VestClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? envString("VEST_API_BASE", DEFAULT_VEST_BASE)).replace(/\/$/, "");
    this.accountGroup = options.accountGroup ?? envString("VEST_ACCOUNT_GROUP", "0");
    this.apiKey = options.apiKey ?? envString("VEST_API_KEY");
    this.signingKey = options.signingKey ?? envString("VEST_SIGNING_KEY");
    this.http = options.http ?? fetch;
    this.now = options.now ?? Date.now;
    this.nonce = this.now();
  }

  headers(privateCall = false): Record<string, string> {
    const headers: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/json",
      xrestservermm: `restserver${this.accountGroup || "0"}`,
    };
    if (privateCall) {
      if (!this.apiKey) throw new Error("VEST_API_KEY is missing");
      headers["X-API-KEY"] = this.apiKey;
    }
    return headers;
  }

  nextNonce(): number {
    this.nonce += 1;
    return this.nonce;
  }

  async exchangeInfo(symbols?: readonly string[]): Promise<unknown> {
    const query = symbols?.length ? `?symbols=${symbols.map(apiSymbol).join(",")}` : "";
    return this.getPublic(`/exchangeInfo${query}`, [`${FALLBACK_EXCHANGE}/exchangeInfo${query}`]);
  }

  async tickers(symbols: readonly string[] = ["NAS100-PERP", "SP500-PERP"]): Promise<VestTicker[]> {
    const query = `?symbols=${symbols.map(apiSymbol).join(",")}`;
    const body = await this.getPublic(`/ticker/latest${query}`, [`${FALLBACK_EXCHANGE}/ticker/latest${query}`]);
    return parseTickers(body);
  }

  async klines(symbol: string, interval: string, limit = 200): Promise<VestKline[]> {
    const query = `?symbol=${encodeURIComponent(apiSymbol(symbol))}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
    const body = await this.getPublic(`/klines${query}`, [`${FALLBACK_KLINES}/klines${query}`]);
    return parseKlines(body);
  }

  async account(): Promise<VestAccount> {
    const time = this.now();
    const body = await this.getPrivate(`/account?time=${time}`);
    return parseAccount(body);
  }

  async lastNonce(): Promise<number> {
    const time = this.now();
    const body = (await this.getPrivate(`/account/nonce?time=${time}`)) as { lastNonce?: unknown };
    const value = Number(body.lastNonce);
    if (Number.isFinite(value) && value >= this.nonce) this.nonce = value;
    return Number.isFinite(value) ? value : this.nonce;
  }

  async placeOrder(input: PlaceOrderInput): Promise<VestOrderAck> {
    if (!this.signingKey) throw new Error("VEST_SIGNING_KEY is missing");
    const built = buildOrderPayload(input, this.signingKey, this.nextNonce(), this.now());
    const body = await this.postPrivate("/orders", { order: built.order, recvWindow: built.recvWindow, signature: built.signature });
    return parseAck(body);
  }

  async placeExitOrder(input: {
    symbol: string;
    isBuy: boolean;
    size: string;
    orderType: "STOP_LOSS" | "TAKE_PROFIT";
    limitPrice: string;
  }): Promise<VestOrderAck> {
    if (!this.signingKey) throw new Error("VEST_SIGNING_KEY is missing");
    const time = this.now();
    const nonce = this.nextNonce();
    const order = {
      time,
      nonce,
      symbol: apiSymbol(input.symbol),
      isBuy: input.isBuy,
      size: input.size,
      orderType: input.orderType,
      limitPrice: input.limitPrice,
      reduceOnly: true,
    };
    const { signOrder } = await import("./signing.js");
    const signed = signOrder(this.signingKey, order);
    const body = await this.postPrivate("/orders", { order, recvWindow: 60_000, signature: signed.signature });
    return parseAck(body);
  }

  async closePosition(position: Pick<VestPosition, "symbol" | "isLong" | "size">, markPrice: number): Promise<VestOrderAck> {
    if (!this.signingKey) throw new Error("VEST_SIGNING_KEY is missing");
    const spec = SYMBOLS[tradeSymbol(position.symbol) ?? "NAS100-PERP"];
    const built = buildClosePayload(
      {
        symbol: position.symbol,
        isLong: position.isLong,
        size: position.size.toFixed(spec.sizeDecimals),
        limitPrice: markPrice.toFixed(spec.priceDecimals),
      },
      this.signingKey,
      this.nextNonce(),
      this.now(),
    );
    const body = await this.postPrivate("/orders", { order: built.order, recvWindow: built.recvWindow, signature: built.signature });
    return parseAck(body);
  }

  async cancelOrder(id: string): Promise<VestOrderAck> {
    if (!this.signingKey) throw new Error("VEST_SIGNING_KEY is missing");
    const time = this.now();
    const nonce = this.nextNonce();
    const signed = signCancel(this.signingKey, { time, nonce, id });
    const body = await this.postPrivate("/orders/cancel", {
      order: { time, nonce, id },
      recvWindow: 60_000,
      signature: signed.signature,
    });
    return parseAck(body);
  }

  async openOrders(): Promise<Array<{ id: string; symbol: string; status: string }>> {
    const time = this.now();
    const body = await this.getPrivate(`/orders?time=${time}&status=NEW`);
    const rows = Array.isArray(body) ? body : [];
    return rows
      .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
      .map((row) => ({
        id: String(row.id ?? ""),
        symbol: displaySymbol(String(row.symbol ?? "")),
        status: String(row.status ?? ""),
      }))
      .filter((row) => row.id);
  }

  private async getPublic(path: string, fallbacks: string[]): Promise<unknown> {
    try {
      return await this.request(`${this.baseUrl}${path}`, { method: "GET", headers: this.headers(false) });
    } catch (primary) {
      for (const url of fallbacks) {
        try {
          return await this.request(url, { method: "GET", headers: this.headers(false) });
        } catch {
          // try the next public host
        }
      }
      throw primary;
    }
  }

  private async getPrivate(path: string): Promise<unknown> {
    return this.request(`${this.baseUrl}${path}`, { method: "GET", headers: this.headers(true) });
  }

  private async postPrivate(path: string, payload: unknown): Promise<unknown> {
    return this.request(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(payload),
    });
  }

  private async request(url: string, init: RequestInit): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await this.http(url, { ...init, signal: controller.signal });
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { msg: text.slice(0, 200) };
      }
      if (!response.ok) {
        const msg = parsed && typeof parsed === "object" && "msg" in parsed ? String((parsed as { msg: unknown }).msg) : `HTTP ${response.status}`;
        throw new Error(msg);
      }
      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function parseTickers(body: unknown): VestTicker[] {
  const rows = body && typeof body === "object" && Array.isArray((body as { tickers?: unknown }).tickers)
    ? ((body as { tickers: unknown[] }).tickers)
    : [];
  const out: VestTicker[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const symbol = String(item.symbol ?? "");
    const mark = Number(item.markPrice);
    const index = Number(item.indexPrice);
    if (!symbol || !(mark > 0)) continue;
    out.push({
      symbol,
      display: displaySymbol(symbol),
      markPrice: mark,
      indexPrice: index > 0 ? index : mark,
      status: String(item.status ?? ""),
    });
  }
  return out;
}

export function parseKlines(body: unknown): VestKline[] {
  const rows = Array.isArray(body)
    ? body
    : body && typeof body === "object" && Array.isArray((body as { data?: unknown }).data)
      ? ((body as { data: unknown[] }).data)
      : [];
  const out: VestKline[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const time = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5] ?? row[6] ?? 0);
    if (![time, open, high, low, close].every((value) => Number.isFinite(value) && value > 0)) continue;
    out.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  return out.sort((a, b) => a.time - b.time);
}

export function parseAccount(body: unknown): VestAccount {
  if (!body || typeof body !== "object") throw new Error("account payload missing");
  const row = body as Record<string, unknown>;
  const equity = Number(row.totalAccountValue ?? row.collateral);
  if (!(equity > 0)) throw new Error("account equity could not be read");
  const positions: VestPosition[] = [];
  if (Array.isArray(row.positions)) {
    for (const item of row.positions) {
      if (!item || typeof item !== "object") continue;
      const pos = item as Record<string, unknown>;
      const size = Number(pos.size);
      if (!(size > 0)) continue;
      positions.push({
        symbol: String(pos.symbol ?? ""),
        display: displaySymbol(String(pos.symbol ?? "")),
        isLong: pos.isLong === true,
        size,
        entryPrice: Number(pos.entryPrice) || 0,
        markPrice: Number(pos.markPrice) || 0,
        unrealizedPnl: Number(pos.unrealizedPnl) || 0,
      });
    }
  }
  return {
    address: String(row.address ?? ""),
    equity,
    collateral: Number(row.collateral) || equity,
    withdrawable: Number(row.withdrawable) || 0,
    positions,
  };
}

function parseAck(body: unknown): VestOrderAck {
  if (body && typeof body === "object" && "id" in body) {
    return { id: String((body as { id: unknown }).id), raw: body };
  }
  return { id: "", raw: body };
}
