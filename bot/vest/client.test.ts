import assert from "node:assert/strict";
import test from "node:test";
import { parseAccount, parseKlines, parseTickers, VestClient } from "./client.js";

test("public ticker and kline parsers accept gateway shapes", () => {
  const tickers = parseTickers({
    tickers: [{ symbol: "NDX-USD-PERP", markPrice: "28000.5", indexPrice: "27999.0", status: "TRADING" }],
  });
  assert.equal(tickers[0]?.display, "NAS100-PERP");
  assert.equal(tickers[0]?.markPrice, 28000.5);
  const klines = parseKlines({
    data: [[1_700_000_000_000, 1, 2, 0.5, 1.5, 10, 1_700_000_360_000, 0, 0]],
  });
  assert.equal(klines[0]?.close, 1.5);
});

test("account parser reads equity and positions", () => {
  const account = parseAccount({
    address: "0xabc",
    totalAccountValue: "1234.5",
    collateral: "1200",
    withdrawable: "1000",
    positions: [{ symbol: "SPX-USD-PERP", isLong: false, size: "0.2", entryPrice: "7000", markPrice: "6990", unrealizedPnl: "2" }],
  });
  assert.equal(account.equity, 1234.5);
  assert.equal(account.positions[0]?.display, "SP500-PERP");
});

test("client sends xrestservermm and X-API-KEY, and never needs a live network", async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const http = async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, headers });
    if (url.includes("/ticker/latest")) {
      return new Response(JSON.stringify({ tickers: [{ symbol: "NDX-USD-PERP", markPrice: "1", indexPrice: "1", status: "TRADING" }] }), { status: 200 });
    }
    if (url.includes("/account?")) {
      return new Response(JSON.stringify({ address: "0x1", totalAccountValue: "5000", positions: [] }), { status: 200 });
    }
    return new Response("{}", { status: 200 });
  };
  const client = new VestClient({
    baseUrl: "https://example.test/v2",
    apiKey: "test-key",
    accountGroup: "3",
    signingKey: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    http,
    now: () => 1_700_000_000_000,
  });
  const tickers = await client.tickers(["NAS100-PERP"]);
  assert.equal(tickers.length, 1);
  const account = await client.account();
  assert.equal(account.equity, 5000);
  assert.equal(calls[0]?.headers.xrestservermm, "restserver3");
  assert.equal(calls[1]?.headers["X-API-KEY"], "test-key");
});
