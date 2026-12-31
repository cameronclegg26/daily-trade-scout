// Builds Vest order payloads, including attached SL/TP signatures.

import { apiSymbol } from "./symbols.js";
import { signOrder, type OrderSignFields } from "./signing.js";
import type { PlaceOrderInput, VestOrderRequest } from "./types.js";

export type BuiltOrder = {
  order: VestOrderRequest;
  signature: string;
  recvWindow: number;
};

export function buildOrderPayload(
  input: PlaceOrderInput,
  signingKey: string,
  nonce: number,
  time = Date.now(),
  recvWindow = 60_000,
): BuiltOrder {
  if (input.stopLoss == null || input.stopLoss === "") {
    throw new Error("every order must carry a hard stop");
  }
  const symbol = apiSymbol(input.symbol);
  const order: VestOrderRequest = {
    time,
    nonce,
    symbol,
    isBuy: input.isBuy,
    size: input.size,
    orderType: input.orderType,
    limitPrice: input.limitPrice,
    reduceOnly: input.reduceOnly,
  };
  if (input.orderType === "LIMIT") order.timeInForce = input.timeInForce ?? "GTC";

  const parent = signOrder(signingKey, fieldsFrom(order));
  if (input.takeProfit) {
    const tp = attachedExit(order, "TAKE_PROFIT", input.takeProfit, signingKey, nonce + 1, time);
    order.tpPrice = input.takeProfit;
    order.tpSignature = tp;
  }
  const sl = attachedExit(order, "STOP_LOSS", input.stopLoss, signingKey, nonce + 2, time);
  order.slPrice = input.stopLoss;
  order.slSignature = sl;
  return { order, signature: parent.signature, recvWindow };
}

export function buildClosePayload(
  input: { symbol: string; isLong: boolean; size: string; limitPrice: string },
  signingKey: string,
  nonce: number,
  time = Date.now(),
): BuiltOrder {
  const order: VestOrderRequest = {
    time,
    nonce,
    symbol: apiSymbol(input.symbol),
    isBuy: !input.isLong,
    size: input.size,
    orderType: "MARKET",
    limitPrice: input.limitPrice,
    reduceOnly: true,
  };
  const signed = signOrder(signingKey, fieldsFrom(order));
  return { order, signature: signed.signature, recvWindow: 60_000 };
}

export function formatDecimal(value: number, decimals: number): string {
  if (!Number.isFinite(value)) throw new Error("non-finite decimal");
  return value.toFixed(decimals);
}

export function roundToTick(price: number, tick: number, decimals: number): string {
  const rounded = Math.round(price / tick) * tick;
  return formatDecimal(rounded, decimals);
}

function attachedExit(
  parent: VestOrderRequest,
  orderType: "STOP_LOSS" | "TAKE_PROFIT",
  price: string,
  signingKey: string,
  nonce: number,
  time: number,
): string {
  const fields: OrderSignFields = {
    time,
    nonce,
    orderType,
    symbol: parent.symbol,
    isBuy: !parent.isBuy,
    size: parent.size,
    limitPrice: price,
    reduceOnly: true,
  };
  return signOrder(signingKey, fields).signature;
}

function fieldsFrom(order: VestOrderRequest): OrderSignFields {
  return {
    time: order.time,
    nonce: order.nonce,
    orderType: order.orderType,
    symbol: order.symbol,
    isBuy: order.isBuy,
    size: order.size,
    limitPrice: order.limitPrice,
    reduceOnly: order.reduceOnly,
  };
}
