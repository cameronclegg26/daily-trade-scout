import assert from "node:assert/strict";
import test from "node:test";
import { describeSettings, resolveMt5Config } from "../../mt5/env.js";
import {
  ACCOUNT_TRADE_MODE_DEMO,
  ACCOUNT_TRADE_MODE_REAL,
  ALGO_REFUSAL,
  LIVE_REFUSAL,
  accountGuard,
  orderGuard,
  startupGuard,
} from "../../mt5/guard.js";

test("defaults are dry-run demo and live needs exact MT5_ALLOW_LIVE=YES", () => {
  const dry = resolveMt5Config({});
  assert.equal(dry.dryRun, true);
  assert.equal(dry.allowLive, false);
  assert.equal(dry.riskUsd, 250);
  assert.equal(dry.dailyLossCapUsd, 500);
  assert.equal(dry.maxOpenRiskUsd, 750);
  assert.equal(dry.maxDayLosses, 2);

  const exec = resolveMt5Config({ MT5_DRY_RUN: "false" });
  assert.equal(exec.dryRun, false);

  const soft = resolveMt5Config({ MT5_ALLOW_LIVE: "yes" });
  assert.equal(soft.allowLive, false);
  const live = resolveMt5Config({ MT5_ALLOW_LIVE: "YES" });
  assert.equal(live.allowLive, true);
  assert.equal(describeSettings(live).includes("YES"), true);
});

test("demo-only guard refuses live accounts and disabled Algo Trading", () => {
  assert.equal(
    accountGuard({ tradeMode: ACCOUNT_TRADE_MODE_DEMO, tradeAllowed: true, allowLive: false, requireAlgo: true }),
    null,
  );

  const live = accountGuard({
    tradeMode: ACCOUNT_TRADE_MODE_REAL,
    tradeAllowed: true,
    allowLive: false,
    requireAlgo: true,
  });
  assert.match(live ?? "", /live MT5 account/);
  assert.equal(live?.startsWith(LIVE_REFUSAL), true);

  assert.equal(
    accountGuard({ tradeMode: ACCOUNT_TRADE_MODE_REAL, tradeAllowed: true, allowLive: true, requireAlgo: true }),
    null,
  );

  assert.equal(
    accountGuard({ tradeMode: ACCOUNT_TRADE_MODE_DEMO, tradeAllowed: false, allowLive: false, requireAlgo: true }),
    ALGO_REFUSAL,
  );

  assert.equal(
    startupGuard({
      account: { trade_mode: ACCOUNT_TRADE_MODE_DEMO },
      terminal: { trade_allowed: false },
      allowLive: false,
      dryRun: true,
    }),
    null,
  );
  assert.equal(
    startupGuard({
      account: { trade_mode: ACCOUNT_TRADE_MODE_DEMO },
      terminal: { trade_allowed: false },
      allowLive: false,
      dryRun: false,
    }),
    ALGO_REFUSAL,
  );
  assert.equal(
    orderGuard({
      account: { trade_mode: ACCOUNT_TRADE_MODE_REAL },
      terminal: { trade_allowed: true },
      allowLive: false,
    })?.includes("MT5_ALLOW_LIVE=YES"),
    true,
  );
});
