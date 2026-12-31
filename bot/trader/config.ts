// Hard risk caps. Config can tighten them. It cannot raise them.

import { envNumber, envString } from "../vest/env.js";

export const DEFAULT_RISK_PCT = 0.0025;
export const MAX_RISK_PCT = 0.005;
export const MAX_LEVERAGE = 5;
export const DAILY_STOP_R = -2;
export const DAILY_TARGET_R = 3;
export const MAX_DAY_LOSSES = 2;
export const MAX_OPEN_PER_SYMBOL = 1;
export const MAX_OPEN_TOTAL = 2;
export const TARGET_R = 3;
export const ENTRY_START_MIN = 15 * 60 + 15;
export const ENTRY_END_MIN = 20 * 60 + 30;
export const DEFAULT_FIRST_DAY_MAX_RISK_USD = 10;

export type TraderMode = "paper" | "live";

export type TraderConfig = {
  mode: TraderMode;
  confirmLive: boolean;
  riskPct: number;
  firstDayMaxRiskUsd: number;
  loopMs: number;
};

export function loadTraderConfig(argv: readonly string[] = process.argv.slice(2)): TraderConfig {
  const modeRaw = envString("MODE", "paper").toLowerCase();
  const mode: TraderMode = modeRaw === "live" ? "live" : "paper";
  const requested = envNumber("RISK_PCT", DEFAULT_RISK_PCT);
  const riskPct = Math.min(MAX_RISK_PCT, Math.max(0, requested > 1 ? requested / 100 : requested));
  return {
    mode,
    confirmLive: argv.includes("--confirm-live"),
    riskPct: riskPct > 0 ? riskPct : DEFAULT_RISK_PCT,
    firstDayMaxRiskUsd: Math.max(0, envNumber("FIRST_DAY_MAX_RISK_USD", DEFAULT_FIRST_DAY_MAX_RISK_USD)),
    loopMs: Math.max(5_000, envNumber("TRADER_LOOP_MS", 30_000)),
  };
}

export function assertLiveAllowed(config: TraderConfig): void {
  if (config.mode !== "live") return;
  if (!config.confirmLive) {
    throw new Error("Live mode needs MODE=live and --confirm-live. Refusing to start.");
  }
}

export function liveWarning(): string {
  return [
    "============================================================",
    " LIVE VEST PRIMARY ACCOUNT TRADING",
    " Real orders will be sent. Funded / Vest Capital accounts cannot use the API.",
    " Hard caps: 0.25% default risk, 0.5% max, 5x leverage, daily -2R / 2 losses / +3R.",
    "============================================================",
  ].join("\n");
}
