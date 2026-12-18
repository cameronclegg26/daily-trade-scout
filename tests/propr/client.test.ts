import assert from "node:assert/strict";
import test from "node:test";
import { ProprAPIError, ProprClient, leverageFor, readLeverage } from "../../propr/client.js";
import { runHealthCheck } from "../../propr/check.js";
import { buildBracket } from "../../propr/orders.js";
import { PROPR_SYMBOLS } from "../../propr/symbols.js";

const KEY = "pk_live_TESTKEYVALUE";

type Call = { url: URL; method: string; headers: Headers; body: unknown };

function installFetch(respond: (call: Call) => { status: number; body: unknown }): { calls: Call[]; fetchImpl: typeof fetch } {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null;
    const call = { url, method: init?.method ?? "GET", headers, body };
    calls.push(call);
    const result = respond(call);
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetchImpl };
}

test("client calls health, the user, the active challenge, and the order shape", async () => {
  const { calls, fetchImpl } = installFetch((call) => {
    const path = call.url.pathname;
    if (path.endsWith("/health/services")) {
      return { status: 200, body: { gateway: "OK", core: "OK", identity: "OK", analytics: "OK", risk: "OK" } };
    }
    if (path.endsWith("/health")) return { status: 200, body: { status: "OK" } };
    if (path.endsWith("/users/me")) return { status: 200, body: { userId: "urn:prp-user:abc", email: "hidden@example.com" } };
    if (path.endsWith("/challenge-attempts")) {
      return { status: 200, body: { data: [{ attemptId: "att-1", accountId: "acct-1", status: "active" }] } };
    }
    if (path.endsWith("/positions")) {
      return {
        status: 200,
        body: { data: [{ positionId: "pos-1", asset: "BTC", base: "BTC", quote: "USDC", positionSide: "long", status: "open", quantity: "0.025", entryPrice: "100", markPrice: "101" }, { positionId: "flat", asset: "ETH", base: "ETH", quote: "USDC", positionSide: "long", status: "open", quantity: "0", entryPrice: "1", markPrice: "1" }] },
      };
    }
    if (path.endsWith("/orders") && call.method === "POST") {
      const sent = call.body as { orders: { intentId: string }[] };
      return {
        status: 201,
        body: { data: sent.orders.map((order) => ({ orderId: `id-${order.intentId}`, intentId: order.intentId, positionId: null, status: "open", type: "market", side: "buy", quantity: "0.025", triggerPrice: null, reduceOnly: false })) },
      };
    }
    if (path.endsWith("/leverage-limits/effective")) {
      return { status: 200, body: { defaults: { crypto: 2, index: 4, commodity: 4 }, overrides: { BTC: 10, ETH: 10 } } };
    }
    return { status: 404, body: { code: 404, message: "missing" } };
  });

  const client = new ProprClient({ apiKey: KEY, baseUrl: "https://api.beta.propr.xyz/v1", fetch: fetchImpl });
  const report = await runHealthCheck(client, true);
  assert.equal(report.ok, true);
  assert.match(report.lines.join("\n"), /userId=urn:prp-user:abc/);
  assert.equal(report.lines.join("\n").includes("hidden@example.com"), false);

  const accountId = await client.setup();
  assert.equal(accountId, "acct-1");
  const attemptCall = calls.find((call) => call.url.pathname.endsWith("/challenge-attempts"));
  assert.equal(attemptCall?.url.searchParams.get("status"), "active");
  assert.equal(attemptCall?.headers.get("x-api-key"), KEY);

  const positions = await client.getOpenPositions("BTC");
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.positionId, "pos-1");
  const positionCall = calls.find((call) => call.url.pathname.includes("/positions"));
  assert.match(positionCall?.url.pathname ?? "", /\/accounts\/acct-1\/positions$/);

  const bracket = buildBracket({
    accountId: "ignored",
    asset: "BTC",
    side: "long",
    quantity: 0.025,
    step: 0.001,
    stop: 99_000,
    target: 102_000,
    priceDigits: 1,
    ids: { groupId: "group-1", entryIntentId: "entry-1", stopIntentId: "stop-1", targetIntentId: "target-1" },
  });
  const orders = await client.createOrders(bracket.orders, bracket.orderGroupId);
  assert.equal(orders.length, 3);
  const post = calls.find((call) => call.method === "POST");
  assert.match(post?.url.pathname ?? "", /\/accounts\/acct-1\/orders$/);
  const payload = post?.body as { orderGroupId: string; orders: Record<string, unknown>[] };
  assert.equal(payload.orderGroupId, "group-1");
  assert.equal(payload.orders[0]?.type, "market");
  assert.equal(payload.orders[0]?.side, "buy");
  assert.equal(payload.orders[0]?.positionSide, "long");
  assert.equal(payload.orders[0]?.exchange, "hyperliquid");
  assert.equal(payload.orders[0]?.productType, "perp");
  assert.equal(payload.orders[0]?.quote, "USDC");
  assert.equal(payload.orders[0]?.reduceOnly, false);
  assert.equal(payload.orders[0]?.timeInForce, "IOC");
  assert.equal(payload.orders[1]?.type, "stop_market");
  assert.equal(payload.orders[1]?.reduceOnly, true);
  assert.equal(payload.orders[1]?.triggerPrice, "99000.0");
  assert.equal(payload.orders[2]?.type, "take_profit_market");
  assert.equal(payload.orders[2]?.reduceOnly, true);
  assert.equal(payload.orders[2]?.triggerPrice, "102000.0");
  assert.equal(JSON.stringify(payload).includes(KEY), false);
  assert.equal(post?.headers.get("x-api-key"), KEY);

  const health = calls.find((call) => call.url.pathname.endsWith("/health"));
  assert.equal(health?.headers.get("x-api-key"), KEY);
});

test("health without a key does not send X-API-Key, and errors redact the key", async () => {
  const { calls, fetchImpl } = installFetch((call) => {
    if (call.url.pathname.endsWith("/health")) return { status: 200, body: { status: "OK" } };
    return { status: 401, body: { code: 10002, message: `unauthorized ${KEY}` } };
  });
  const client = new ProprClient({ baseUrl: "https://api.beta.propr.xyz/v1", fetch: fetchImpl });
  const health = await client.health();
  assert.equal(health.status, "OK");
  assert.equal(calls[0]?.headers.has("x-api-key"), false);

  const authed = new ProprClient({ apiKey: KEY, baseUrl: "https://api.beta.propr.xyz/v1", fetch: fetchImpl });
  await assert.rejects(authed.getUser(), (err: unknown) => {
    assert.ok(err instanceof ProprAPIError);
    assert.equal(err.statusCode, 401);
    assert.equal(err.message.includes(KEY), false);
    assert.match(err.message, /\[redacted\]/);
    return true;
  });
});

test("leverage limits accept the beta defaults shape and the live override shape", () => {
  const beta = readLeverage({ defaults: { crypto: 2, index: 4, commodity: 4 }, overrides: { BTC: 10, ETH: 10 } });
  const live = readLeverage({
    defaults: { crypto: 2, equity: 4, index: 5, commodity: 5 },
    overrides: { BTC: 6, ETH: 6, SOL: 6, "xyz:SP500": 10, "xyz:XYZ100": 10, "xyz:CL": 8, "xyz:GOLD": 8 },
  });
  const legacy = readLeverage({ defaultMax: 2, overrides: { BTC: 5 } });
  const btc = PROPR_SYMBOLS.find((symbol) => symbol.id === "BTC");
  const sp = PROPR_SYMBOLS.find((symbol) => symbol.id === "SP500");
  assert.ok(btc && sp);
  assert.equal(leverageFor(beta, btc), 10);
  assert.equal(leverageFor(beta, sp), 4);
  assert.equal(leverageFor(live, sp), 10);
  assert.equal(leverageFor(legacy, btc), 5);
  assert.equal(leverageFor(legacy, sp), 2);
});
