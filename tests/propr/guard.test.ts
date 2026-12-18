import assert from "node:assert/strict";
import test from "node:test";
import {
  LIVE_START_MESSAGE,
  PROPR_HOSTS,
  applyCli,
  describeSettings,
  resolveProprConfig,
  startupError,
} from "../../propr/env.js";
import { buildBracket, dispatchOrders } from "../../propr/orders.js";

const SECRET = "pk_test_SUPERSECRETVALUE";

test("defaults to beta dry-run and refuses a misconfigured live start", () => {
  const dry = resolveProprConfig({});
  assert.equal(dry.env, "beta");
  assert.equal(dry.dryRun, true);
  assert.equal(dry.execution, "dry");
  assert.equal(dry.profile, "5k");
  assert.equal(dry.limits.riskUsd, 25);
  assert.equal(dry.baseUrl, PROPR_HOSTS.beta.rest);
  assert.equal(dry.wsUrl, PROPR_HOSTS.beta.ws);
  assert.equal(dry.appUrl, PROPR_HOSTS.beta.app);
  assert.equal(startupError(dry), null);

  const sandbox = resolveProprConfig({
    PROPR_ENV: "beta",
    PROPR_DRY_RUN: "false",
    PROPR_API_KEY: "pk_live_sandbox_example",
  });
  assert.equal(sandbox.execution, "sandbox");
  assert.equal(sandbox.baseUrl, PROPR_HOSTS.beta.rest);
  assert.equal(startupError(sandbox), null);

  assert.throws(
    () => resolveProprConfig({ PROPR_ENV: "beta", PROPR_API_URL: "https://api.propr.xyz/v1" }),
    /live host/,
  );
  assert.throws(
    () => resolveProprConfig({ PROPR_ENV: "live", PROPR_ALLOW_LIVE: "YES", PROPR_API_KEY: "pk_live_ok", PROPR_API_URL: "https://api.beta.propr.xyz/v1" }),
    /api\.propr\.xyz/,
  );

  const missingAllow = resolveProprConfig({ PROPR_ENV: "live", PROPR_API_KEY: "pk_live_ok", PROPR_DRY_RUN: "false" });
  assert.equal(startupError(missingAllow), LIVE_START_MESSAGE);

  const wrongPrefix = resolveProprConfig({
    PROPR_ENV: "live",
    PROPR_ALLOW_LIVE: "YES",
    PROPR_API_KEY: SECRET,
    PROPR_DRY_RUN: "false",
  });
  const refused = startupError(wrongPrefix);
  assert.equal(refused, LIVE_START_MESSAGE);
  assert.equal(refused?.includes(SECRET), false);
  assert.equal(describeSettings(wrongPrefix).includes(SECRET), false);

  const softYes = resolveProprConfig({
    PROPR_ENV: "live",
    PROPR_ALLOW_LIVE: "yes",
    PROPR_API_KEY: "pk_live_ok",
    PROPR_DRY_RUN: "false",
  });
  assert.equal(startupError(softYes), LIVE_START_MESSAGE);

  const live = resolveProprConfig({
    PROPR_ENV: "live",
    PROPR_ALLOW_LIVE: "YES",
    PROPR_API_KEY: "pk_live_ok",
    PROPR_DRY_RUN: "false",
    PROPR_ACCOUNT_PROFILE: "10k",
  });
  assert.equal(live.execution, "live");
  assert.equal(live.baseUrl, PROPR_HOSTS.live.rest);
  assert.equal(live.limits.riskUsd, 50);
  assert.equal(startupError(live), null);
  assert.equal(describeSettings(live).includes("pk_live_ok"), false);

  const forced = applyCli(live, { forceDry: true });
  assert.equal(forced.execution, "dry");
  assert.equal(startupError(forced), null);

  const noKey = resolveProprConfig({ PROPR_DRY_RUN: "false" });
  assert.match(startupError(noKey) ?? "", /PROPR_API_KEY/);
});

test("dry-run does not call the order client", async () => {
  const body = buildBracket({
    accountId: "acct-1",
    asset: "BTC",
    side: "long",
    quantity: 0.025,
    step: 0.001,
    stop: 99_000,
    target: 102_000,
    priceDigits: 1,
    ids: { groupId: "group-1", entryIntentId: "entry-1", stopIntentId: "stop-1", targetIntentId: "target-1" },
  });
  assert.equal(body.orders[0]?.type, "market");
  assert.equal(body.orders[0]?.reduceOnly, false);
  assert.equal(body.orders[1]?.type, "stop_market");
  assert.equal(body.orders[1]?.reduceOnly, true);
  assert.equal(body.orders[1]?.triggerPrice, "99000.0");
  assert.equal(body.orders[2]?.type, "take_profit_market");
  assert.equal(body.orders[2]?.triggerPrice, "102000.0");
  assert.equal(body.orders[1]?.quote, "USDC");
  assert.equal(body.orders[1]?.exchange, "hyperliquid");

  let calls = 0;
  const client = {
    async createOrders(): Promise<never[]> {
      calls += 1;
      return [];
    },
  };
  const preview = await dispatchOrders("dry", client, body);
  assert.equal(preview.sent, false);
  assert.equal(calls, 0);
  if (!preview.sent) assert.equal(preview.preview.orderGroupId, "group-1");

  const sent = await dispatchOrders("sandbox", client, body);
  assert.equal(sent.sent, true);
  assert.equal(calls, 1);
  await assert.rejects(() => dispatchOrders("live", null, body), /client is required/);
});
