// Thin Propr REST client. The API key stays in the header and out of errors.

import { ulid } from "ulid";
import type { ProprSymbol } from "./symbols.js";

export class ProprAPIError extends Error {
  readonly statusCode: number;
  readonly code: number | null;

  constructor(statusCode: number, code: number | null, message: string) {
    super(`[${statusCode}] ${code ?? "none"}: ${message}`);
    this.name = "ProprAPIError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type OrderPayload = {
  accountId: string;
  intentId: string;
  exchange: "hyperliquid";
  type: "market" | "limit" | "stop_market" | "stop_limit" | "take_profit_market" | "take_profit_limit";
  side: "buy" | "sell";
  positionSide: "long" | "short";
  productType: "perp";
  timeInForce: "GTC" | "IOC" | "FOK" | "GTX";
  asset: string;
  base: string;
  quote: "USDC";
  quantity: string;
  reduceOnly: boolean;
  closePosition: boolean;
  price?: string;
  triggerPrice?: string;
  positionId?: string;
};

export type ProprOrder = {
  orderId: string;
  intentId: string;
  positionId: string | null;
  status: string;
  type: string;
  side: string;
  quantity: string;
  triggerPrice: string | null;
  reduceOnly: boolean;
};

export type ProprPosition = {
  positionId: string;
  asset: string;
  base: string;
  quote: string;
  positionSide: string;
  status: string;
  quantity: string;
  entryPrice: string;
  markPrice: string;
};

export type ChallengeAttempt = {
  attemptId: string;
  accountId: string;
  status: string;
};

export type LeverageLimits = {
  defaultMax: number | null;
  defaults: Record<string, number>;
  overrides: Record<string, number>;
};

export type ProprClientOptions = {
  apiKey?: string;
  baseUrl: string;
  accountId?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
};

type FetchLike = typeof fetch;

export class ProprClient {
  readonly baseUrl: string;
  accountId: string | null;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(options: ProprClientOptions) {
    this.apiKey = options.apiKey?.trim() ?? "";
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.accountId = options.accountId ?? null;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async health(): Promise<{ status?: string }> {
    return this.get("/health");
  }

  async healthServices(): Promise<{ core?: string; gateway?: string; identity?: string; analytics?: string; risk?: string }> {
    return this.get("/health/services");
  }

  async getUser(): Promise<{ userId?: string }> {
    this.requireKey();
    const body = await this.get<Record<string, unknown>>("/users/me");
    const userId = typeof body.userId === "string" ? body.userId : undefined;
    return { userId };
  }

  async getChallengeAttempts(params: { status?: "active" | "passed" | "failed"; limit?: number; offset?: number } = {}): Promise<ChallengeAttempt[]> {
    this.requireKey();
    const body = await this.get<unknown>("/challenge-attempts", { limit: 20, offset: 0, ...params });
    return rows(body).map((row) => ({
      attemptId: text(row, "attemptId"),
      accountId: text(row, "accountId"),
      status: text(row, "status"),
    }));
  }

  async setup(accountId?: string): Promise<string> {
    const chosen = accountId?.trim() || this.accountId;
    if (chosen) {
      this.accountId = assertId(chosen, "accountId");
      return this.accountId;
    }
    const attempts = await this.getChallengeAttempts({ status: "active" });
    const active = attempts.find((attempt) => attempt.accountId);
    if (!active) {
      throw new Error("No active challenge found. Open a Beta challenge at https://app.beta.propr.xyz first.");
    }
    this.accountId = assertId(active.accountId, "accountId");
    return this.accountId;
  }

  async getPositions(params: { base?: string; status?: string; positionSide?: string } = {}): Promise<ProprPosition[]> {
    const body = await this.get<unknown>(this.accountPath("/positions"), { limit: 20, offset: 0, ...params });
    return rows(body).map(readPosition).filter((position) => Number(position.quantity) !== 0);
  }

  async getOpenPositions(base?: string): Promise<ProprPosition[]> {
    return this.getPositions({ base, status: "open" });
  }

  async getOrders(params: { base?: string; status?: string; positionId?: string } = {}): Promise<ProprOrder[]> {
    const body = await this.get<unknown>(this.accountPath("/orders"), { limit: 20, offset: 0, ...params });
    return rows(body).map(readOrder);
  }

  /**
   * The public API has no order-modify route. A tighter stop is cancel + a new
   * `stop_market`. Same `intentId` is idempotent.
   */
  async createOrders(orders: OrderPayload[], orderGroupId?: string): Promise<ProprOrder[]> {
    this.requireKey();
    if (!this.accountId) throw new Error("accountId is not set. Call setup() before creating orders.");
    if (orders.length === 0) return [];
    const stamped = orders.map((order) => ({
      ...order,
      accountId: this.accountId as string,
      intentId: order.intentId || ulid(),
      exchange: "hyperliquid" as const,
      productType: "perp" as const,
      quote: "USDC" as const,
    }));
    const body: { orders: OrderPayload[]; orderGroupId?: string } = { orders: stamped };
    if (stamped.length > 1) body.orderGroupId = orderGroupId || ulid();
    const response = await this.post<unknown>(this.accountPath("/orders"), body);
    return rows(response).map(readOrder);
  }

  async cancelOrder(orderId: string): Promise<ProprOrder | null> {
    this.requireKey();
    const id = assertId(orderId, "orderId");
    try {
      const body = await this.post<unknown>(this.accountPath(`/orders/${id}/cancel`));
      return readOrder(unwrapOne(body));
    } catch (err) {
      if (err instanceof ProprAPIError && (err.statusCode === 400 || err.statusCode === 404)) return null;
      throw err;
    }
  }

  async getLeverageLimits(): Promise<LeverageLimits> {
    return readLeverage(await this.get<unknown>("/leverage-limits/effective"));
  }

  private requireKey(): void {
    if (!this.apiKey) throw new Error("PROPR_API_KEY is not set.");
  }

  private accountPath(suffix: string): string {
    if (!this.accountId) throw new Error("accountId is not set. Call setup() first.");
    return `/accounts/${assertId(this.accountId, "accountId")}${suffix}`;
  }

  private get<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
    return this.request<T>("GET", path, { params });
  }

  private post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>("POST", path, { body });
  }

  private async request<T>(
    method: string,
    path: string,
    options: { params?: Record<string, string | number | undefined>; body?: unknown } = {},
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
      }
    }
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.apiKey) headers["X-API-Key"] = this.apiKey;
    if (options.body !== undefined) headers["content-type"] = "application/json";
    const response = await this.fetchImpl(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const raw = await response.text();
    let parsed: unknown = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw) as unknown;
      } catch {
        parsed = null;
      }
    }
    if (!response.ok) {
      const record = parsed && typeof parsed === "object" ? (parsed as { code?: unknown; message?: unknown }) : {};
      const code = typeof record.code === "number" ? record.code : null;
      const message = typeof record.message === "string" ? record.message : response.statusText || "request failed";
      throw new ProprAPIError(response.status, code, this.redact(message));
    }
    return parsed as T;
  }

  private redact(message: string): string {
    if (!this.apiKey || !message.includes(this.apiKey)) return message;
    return message.split(this.apiKey).join("[redacted]");
  }
}

export function readLeverage(body: unknown): LeverageLimits {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const overrides = numberMap(record.overrides);
  const defaults = numberMap(record.defaults);
  const defaultMax = typeof record.defaultMax === "number" ? record.defaultMax : null;
  return { defaultMax, defaults, overrides };
}

export function leverageFor(limits: LeverageLimits, symbol: Pick<ProprSymbol, "asset" | "leverageClass">): number | null {
  const override = limits.overrides[symbol.asset];
  if (override != null) return override;
  const byClass = limits.defaults[symbol.leverageClass];
  if (byClass != null) return byClass;
  return limits.defaultMax;
}

function numberMap(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "number" && Number.isFinite(item)) out[key] = item;
  }
  return out;
}

function rows(body: unknown): Record<string, unknown>[] {
  const list = Array.isArray(body)
    ? body
    : body && typeof body === "object" && Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: unknown[] }).data
      : [];
  return list.filter((item): item is Record<string, unknown> => !!item && typeof item === "object");
}

function text(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : "";
}

function unwrapOne(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const record = body as Record<string, unknown>;
  if (record.data && typeof record.data === "object" && !Array.isArray(record.data)) {
    return record.data as Record<string, unknown>;
  }
  return record;
}

function readOrder(row: Record<string, unknown>): ProprOrder {
  return {
    orderId: text(row, "orderId"),
    intentId: text(row, "intentId"),
    positionId: text(row, "positionId") || null,
    status: text(row, "status"),
    type: text(row, "type"),
    side: text(row, "side"),
    quantity: text(row, "quantity"),
    triggerPrice: text(row, "triggerPrice") || null,
    reduceOnly: row.reduceOnly === true,
  };
}

function readPosition(row: Record<string, unknown>): ProprPosition {
  return {
    positionId: text(row, "positionId"),
    asset: text(row, "asset"),
    base: text(row, "base"),
    quote: text(row, "quote"),
    positionSide: text(row, "positionSide"),
    status: text(row, "status"),
    quantity: text(row, "quantity"),
    entryPrice: text(row, "entryPrice"),
    markPrice: text(row, "markPrice"),
  };
}

function assertId(id: string, label: string): string {
  if (!id || /[/\\?#\s]/.test(id) || id.includes("..")) {
    throw new Error(`${label} is not a usable id.`);
  }
  return id;
}
