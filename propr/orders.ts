// Order payloads in the shape from the Propr REST docs.
// There is no modify route. A stop change is cancel, then a new stop_market.

import type { OrderPayload, ProprOrder } from "./client.js";
import { formatStep, priceString, type Side } from "./risk.js";

export type BracketIds = {
  groupId: string;
  entryIntentId: string;
  stopIntentId: string;
  targetIntentId: string;
};

export function entrySide(side: Side): "buy" | "sell" {
  return side === "long" ? "buy" : "sell";
}

export function exitSide(side: Side): "buy" | "sell" {
  return side === "long" ? "sell" : "buy";
}

export function isExchangeId(id: string | null): id is string {
  return !!id && !id.startsWith("dry:");
}

export function buildBracket(input: {
  accountId: string;
  asset: string;
  side: Side;
  quantity: number;
  step: number;
  stop: number;
  target: number;
  priceDigits: number;
  ids: BracketIds;
}): { orderGroupId: string; orders: OrderPayload[] } {
  const quantity = formatStep(input.quantity, input.step);
  const stop = priceString(input.stop, input.priceDigits);
  const target = priceString(input.target, input.priceDigits);
  const base = {
    accountId: input.accountId,
    exchange: "hyperliquid" as const,
    positionSide: input.side,
    productType: "perp" as const,
    asset: input.asset,
    base: input.asset,
    quote: "USDC" as const,
    quantity,
  };
  const orders: OrderPayload[] = [
    {
      ...base,
      intentId: input.ids.entryIntentId,
      type: "market",
      side: entrySide(input.side),
      timeInForce: "IOC",
      reduceOnly: false,
      closePosition: false,
    },
    {
      ...base,
      intentId: input.ids.stopIntentId,
      type: "stop_market",
      side: exitSide(input.side),
      timeInForce: "GTC",
      triggerPrice: stop,
      reduceOnly: true,
      closePosition: false,
    },
    {
      ...base,
      intentId: input.ids.targetIntentId,
      type: "take_profit_market",
      side: exitSide(input.side),
      timeInForce: "GTC",
      triggerPrice: target,
      reduceOnly: true,
      closePosition: false,
    },
  ];
  return { orderGroupId: input.ids.groupId, orders };
}

export function buildReduce(input: {
  accountId: string;
  asset: string;
  side: Side;
  quantity: number;
  step: number;
  intentId: string;
  closeAll: boolean;
  positionId?: string | null;
}): OrderPayload {
  return {
    accountId: input.accountId,
    intentId: input.intentId,
    exchange: "hyperliquid",
    type: "market",
    side: exitSide(input.side),
    positionSide: input.side,
    productType: "perp",
    timeInForce: "IOC",
    asset: input.asset,
    base: input.asset,
    quote: "USDC",
    quantity: formatStep(input.quantity, input.step),
    reduceOnly: true,
    closePosition: input.closeAll,
    ...(input.positionId ? { positionId: input.positionId } : {}),
  };
}

export function buildProtective(input: {
  accountId: string;
  asset: string;
  side: Side;
  quantity: number;
  step: number;
  trigger: number;
  priceDigits: number;
  intentId: string;
  kind: "stop_market" | "take_profit_market";
  positionId?: string | null;
}): OrderPayload {
  return {
    accountId: input.accountId,
    intentId: input.intentId,
    exchange: "hyperliquid",
    type: input.kind,
    side: exitSide(input.side),
    positionSide: input.side,
    productType: "perp",
    timeInForce: "GTC",
    asset: input.asset,
    base: input.asset,
    quote: "USDC",
    quantity: formatStep(input.quantity, input.step),
    triggerPrice: priceString(input.trigger, input.priceDigits),
    reduceOnly: true,
    closePosition: false,
    ...(input.positionId ? { positionId: input.positionId } : {}),
  };
}

export type OrderSender = {
  createOrders(orders: OrderPayload[], orderGroupId?: string): Promise<ProprOrder[]>;
};

/** Dry mode returns the body and does not call the client. */
export async function dispatchOrders(
  execution: "dry" | "sandbox" | "live",
  client: OrderSender | null,
  body: { orderGroupId?: string; orders: OrderPayload[] },
): Promise<{ sent: false; preview: { orderGroupId?: string; orders: OrderPayload[] } } | { sent: true; orders: ProprOrder[] }> {
  if (execution === "dry") return { sent: false, preview: body };
  if (!client) throw new Error("Propr client is required when dry-run is off.");
  const orders = await client.createOrders(body.orders, body.orderGroupId);
  return { sent: true, orders };
}
