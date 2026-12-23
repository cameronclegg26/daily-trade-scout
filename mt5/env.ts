// MT5 process settings. Defaults cannot place an order.

import { readFile } from "node:fs/promises";

export const ACCOUNT_USD = 50_000;
export const RISK_USD = 250;
export const DAILY_LOSS_CAP_USD = 500;
export const MAX_OPEN_RISK_USD = 750;
export const MAX_DAY_LOSSES = 2;
export const MAGIC = 50050;

export type Mt5Settings = {
  dryRun: boolean;
  allowLive: boolean;
  fridayFlatten: boolean;
  python: string;
  mock: boolean;
  path: string | null;
  riskUsd: number;
  dailyLossCapUsd: number;
  maxOpenRiskUsd: number;
  maxDayLosses: number;
};

type EnvMap = Record<string, string | undefined>;

export const LIVE_START_MESSAGE =
  "Refusing to trade a live MT5 account. Set MT5_ALLOW_LIVE=YES only if you explicitly intend to leave demo.";

/** Fill empty process env keys from `.env`. Never overrides, never prints values. */
export async function loadDotEnv(file = ".env"): Promise<void> {
  let text = "";
  try {
    text = await readFile(file, "utf8");
  } catch {
    return;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export function resolveMt5Config(env: EnvMap): Mt5Settings {
  const dryRaw = env.MT5_DRY_RUN;
  const dryRun = dryRaw === undefined || dryRaw.trim() === "" ? true : dryRaw.trim().toLowerCase() !== "false";
  const allowLive = env.MT5_ALLOW_LIVE === "YES";
  const fridayRaw = env.MT5_FRIDAY_FLATTEN;
  const fridayFlatten = fridayRaw === undefined || fridayRaw.trim() === "" ? true : fridayRaw.trim().toLowerCase() !== "false";
  const python = env.MT5_PYTHON?.trim() || defaultPython();
  const mock = env.MT5_MOCK === "1" || env.MT5_MOCK?.trim().toLowerCase() === "true";
  const path = env.MT5_PATH?.trim() || null;
  return {
    dryRun,
    allowLive,
    fridayFlatten,
    python,
    mock,
    path,
    riskUsd: RISK_USD,
    dailyLossCapUsd: DAILY_LOSS_CAP_USD,
    maxOpenRiskUsd: MAX_OPEN_RISK_USD,
    maxDayLosses: MAX_DAY_LOSSES,
  };
}

export function applyCli(settings: Mt5Settings, flags: { forceDry: boolean }): Mt5Settings {
  if (!flags.forceDry) return settings;
  return { ...settings, dryRun: true };
}

export function describeSettings(settings: Mt5Settings): string {
  return [
    `dry-run ${settings.dryRun ? "true" : "false"}`,
    `allow-live ${settings.allowLive ? "YES" : "no"}`,
    `risk $${settings.riskUsd}`,
    `daily cap $${settings.dailyLossCapUsd}`,
    `max open $${settings.maxOpenRiskUsd}`,
    `friday flatten ${settings.fridayFlatten ? "on" : "off"}`,
    `mock ${settings.mock ? "on" : "off"}`,
  ].join(" | ");
}

function defaultPython(): string {
  return process.platform === "win32" ? "py" : "python3";
}
