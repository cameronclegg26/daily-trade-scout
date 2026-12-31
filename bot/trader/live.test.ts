import assert from "node:assert/strict";
import test from "node:test";
import { VestClient } from "../vest/client.js";
import { assertLiveAllowed, loadTraderConfig } from "./config.js";
import { runLivePreflight } from "./preflight.js";
import { notifyTelegram } from "./telegram.js";
import { redactSecrets } from "../vest/env.js";

const KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

test("live mode refuses to start without --confirm-live", () => {
  const prev = process.env.MODE;
  process.env.MODE = "live";
  const config = loadTraderConfig([]);
  assert.throws(() => assertLiveAllowed(config), /confirm-live/);
  assert.doesNotThrow(() => assertLiveAllowed(loadTraderConfig(["--confirm-live"])));
  if (prev === undefined) delete process.env.MODE;
  else process.env.MODE = prev;
});

test("live preflight prints risk and aborts when equity cannot be read", async () => {
  process.env.VEST_API_KEY = "abc12345";
  process.env.VEST_SIGNING_KEY = KEY;
  process.env.VEST_PRIMARY_ADDR = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
  const okHttp = async (url: string) => {
    if (url.includes("/account/nonce")) return new Response(JSON.stringify({ lastNonce: 1 }), { status: 200 });
    if (url.includes("/account?")) {
      return new Response(JSON.stringify({ address: "0x1", totalAccountValue: "8000", positions: [] }), { status: 200 });
    }
    return new Response("{}", { status: 200 });
  };
  const client = new VestClient({ baseUrl: "https://example.test/v2", apiKey: "abc12345", signingKey: KEY, http: okHttp });
  const result = await runLivePreflight(client, loadTraderConfig(["--confirm-live"]));
  assert.equal(result.account.equity, 8000);
  assert.ok(result.riskUsd > 0);

  const bad = new VestClient({
    baseUrl: "https://example.test/v2",
    apiKey: "abc12345",
    signingKey: KEY,
    http: async () => new Response(JSON.stringify({ msg: "nope" }), { status: 401 }),
  });
  await assert.rejects(() => runLivePreflight(bad, loadTraderConfig(["--confirm-live"])), /preflight failed/);
});

test("telegram skips silently when credentials are missing", async () => {
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;
  let called = false;
  await notifyTelegram("hello", async () => {
    called = true;
    return new Response("{}", { status: 200 });
  });
  assert.equal(called, false);
});

test("secret redaction strips keys from log lines", () => {
  process.env.VEST_API_KEY = "super-secret-key";
  const line = redactSecrets("placed with super-secret-key");
  assert.equal(line.includes("super-secret-key"), false);
});
