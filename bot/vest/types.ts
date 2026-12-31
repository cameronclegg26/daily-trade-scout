export type OrderType = "MARKET" | "LIMIT" | "STOP_LOSS" | "TAKE_PROFIT";
export type TimeInForce = "GTC" | "FOK" | "IOC";

export type VestTicker = {
  symbol: string;
  display: string;
  markPrice: number;
  indexPrice: number;
  status: string;
};

export type VestKline = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type VestPosition = {
  symbol: string;
  display: string;
  isLong: boolean;
  size: number;
  entryPrice: number;
  markPrice: number;
  unrealizedPnl: number;
};

export type VestAccount = {
  address: string;
  equity: number;
  collateral: number;
  withdrawable: number;
  positions: VestPosition[];
};

export type VestOrderRequest = {
  time: number;
  nonce: number;
  symbol: string;
  isBuy: boolean;
  size: string;
  orderType: OrderType;
  limitPrice: string;
  reduceOnly: boolean;
  timeInForce?: TimeInForce;
  tpPrice?: string;
  tpSignature?: string;
  slPrice?: string;
  slSignature?: string;
};

export type PlaceOrderInput = {
  symbol: string;
  isBuy: boolean;
  size: string;
  orderType: OrderType;
  limitPrice: string;
  reduceOnly: boolean;
  timeInForce?: TimeInForce;
  stopLoss?: string;
  takeProfit?: string;
};

export type VestOrderAck = {
  id: string;
  raw: unknown;
};

export type HttpClient = (url: string, init?: RequestInit) => Promise<Response>;
