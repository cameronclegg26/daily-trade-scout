// Live startup checks. Abort before any order if auth or equity fails.

import { signingAddress } from "../vest/signing.js";
import { envString } from "../vest/env.js";
import type { VestClient } from "../vest/client.js";
import type { VestAccount } from "../vest/types.js";
import { dailyLossUsd, sizePosition } from "./risk.js";
import type { TraderConfig } from "./config.js";

export type PreflightOk = {
  account: VestAccount;
  riskUsd: number;
  maxDailyLossUsd: number;
  signingAddr: string;
};

export async function runLivePreflight(client: VestClient, config: TraderConfig): Promise<PreflightOk> {
  const signingKey = envString("VEST_SIGNING_KEY");
  const apiKey = envString("VEST_API_KEY");
  const primary = envString("VEST_PRIMARY_ADDR");
  if (!apiKey) throw new Error("Live preflight failed: VEST_API_KEY is missing.");
  if (!signingKey) throw new Error("Live preflight failed: VEST_SIGNING_KEY is missing.");
  if (!primary) throw new Error("Live preflight failed: VEST_PRIMARY_ADDR is missing.");
  let signingAddr = "";
  try {
    signingAddr = signingAddress(signingKey);
  } catch {
    throw new Error("Live preflight failed: signing key is invalid.");
  }
  let account;
  try {
    await client.lastNonce().catch(() => 0);
    account = await client.account();
  } catch (err) {
    const message = err instanceof Error ? err.message : "account read failed";
    throw new Error(`Live preflight failed: auth or equity read failed (${message}).`);
  }
  if (!(account.equity > 0)) throw new Error("Live preflight failed: account equity could not be read.");
  const sample = sizePosition({
    equity: account.equity,
    entry: 100,
    stop: 99,
    riskPct: config.riskPct,
    firstDayCapUsd: config.firstDayMaxRiskUsd,
  });
  const riskUsd = Math.min(account.equity * config.riskPct, config.firstDayMaxRiskUsd || Number.POSITIVE_INFINITY);
  const maxDailyLossUsd = dailyLossUsd(account.equity, config.riskPct);
  console.log("Live preflight ok");
  console.log(`equity USD ${account.equity.toFixed(2)}`);
  console.log(`open positions ${account.positions.length}`);
  for (const pos of account.positions) {
    console.log(`  ${pos.display} ${pos.isLong ? "long" : "short"} size ${pos.size} entry ${pos.entryPrice}`);
  }
  console.log(`risk per trade USD ${riskUsd.toFixed(2)} (first-day cap ${config.firstDayMaxRiskUsd})`);
  console.log(`max daily loss USD ${maxDailyLossUsd.toFixed(2)} (-2R)`);
  console.log(`signing address ${signingAddr}`);
  void sample;
  return { account, riskUsd, maxDailyLossUsd, signingAddr };
}
