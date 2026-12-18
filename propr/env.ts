// Propr process settings. Defaults cannot place an order.

import { readFile } from "node:fs/promises";
import { resolveLimits, type RiskLimits } from "./risk.js";

export const PROPR_HOSTS = {
  beta: {
    rest: "https://api.beta.propr.xyz/v1",
    ws: "wss://api.beta.propr.xyz/ws",
    app: "https://app.beta.propr.xyz",
  },
  live: {
    rest: "https://api.propr.xyz/v1",
    ws: "wss://api.propr.xyz/ws",
    app: "https://app.propr.xyz",
  },
} as const;

export type ProprEnvName = keyof typeof PROPR_HOSTS;
export type ExecutionMode = "dry" | "sandbox" | "live";

export type ProprSettings = {
  env: ProprEnvName;
  dryRun: boolean;
  allowLive: boolean;
  apiKey: string | null;
  accountId: string | null;
  baseUrl: string;
  wsUrl: string;
  appUrl: string;
  profile: "5k" | "10k";
  limits: RiskLimits;
  execution: ExecutionMode;
};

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

export const LIVE_START_MESSAGE =
  "Refusing to start live. Live execution needs PROPR_ENV=live, PROPR_ALLOW_LIVE=YES, and a PROPR_API_KEY that starts with pk_live_.";

type EnvMap = Record<string, string | undefined>;

export function resolveProprConfig(env: EnvMap): ProprSettings {
  const name = (env.PROPR_ENV ?? "beta").trim().toLowerCase();
  if (name !== "beta" && name !== "live") {
    throw new Error(`PROPR_ENV must be beta or live. Refusing "${name}".`);
  }
  const dryRaw = env.PROPR_DRY_RUN;
  const dryRun = dryRaw === undefined || dryRaw.trim() === "" ? true : dryRaw.trim().toLowerCase() !== "false";
  const allowLive = env.PROPR_ALLOW_LIVE === "YES";
  const apiKey = env.PROPR_API_KEY?.trim() || null;
  const accountId = env.PROPR_ACCOUNT_ID?.trim() || null;
  const profileRaw = (env.PROPR_ACCOUNT_PROFILE ?? "5k").trim().toLowerCase();
  if (profileRaw !== "5k" && profileRaw !== "10k") {
    throw new Error("PROPR_ACCOUNT_PROFILE must be 5k or 10k.");
  }
  const hosts = PROPR_HOSTS[name];
  const baseUrl = cleanBaseUrl(env.PROPR_API_URL?.trim() || hosts.rest, name);
  const wsUrl = env.PROPR_WS_URL?.trim() || hosts.ws;
  const limits = resolveLimits(profileRaw, env.RISK_USD);
  const execution: ExecutionMode = dryRun ? "dry" : name === "live" ? "live" : "sandbox";
  return {
    env: name,
    dryRun,
    allowLive,
    apiKey,
    accountId,
    baseUrl,
    wsUrl,
    appUrl: hosts.app,
    profile: profileRaw,
    limits,
    execution,
  };
}

export function applyCli(settings: ProprSettings, flags: { forceDry: boolean }): ProprSettings {
  if (!flags.forceDry) return settings;
  return { ...settings, dryRun: true, execution: "dry" };
}

export function liveGatesOpen(settings: Pick<ProprSettings, "env" | "allowLive" | "apiKey">): boolean {
  return settings.env === "live" && settings.allowLive && !!settings.apiKey?.startsWith("pk_live_");
}

/** Null when this process may continue. Live mode fails closed. */
export function startupError(settings: ProprSettings): string | null {
  if (settings.env === "live" && !liveGatesOpen(settings)) return LIVE_START_MESSAGE;
  if (settings.execution !== "dry" && !settings.apiKey) {
    return "Refusing to send orders without PROPR_API_KEY. Keep PROPR_DRY_RUN=true to run with no key.";
  }
  return null;
}

export function describeSettings(settings: ProprSettings): string {
  let host = settings.baseUrl;
  try {
    host = new URL(settings.baseUrl).host;
  } catch {
    host = "invalid-host";
  }
  return [
    `env ${settings.env}`,
    `execution ${settings.execution}`,
    `host ${host}`,
    `profile ${settings.profile}`,
    `risk ${settings.limits.riskUsd}`,
    `daily cap ${settings.limits.dailyLossCapUsd}`,
    `max open ${settings.limits.maxOpenRiskUsd}`,
    `key ${settings.apiKey ? "set" : "unset"}`,
  ].join(" | ");
}

function cleanBaseUrl(value: string, env: ProprEnvName): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("PROPR_API_URL is not a valid URL.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("PROPR_API_URL must not include a user, query, or fragment.");
  }
  if (url.protocol !== "https:") throw new Error("PROPR_API_URL must use https.");
  if (env === "beta" && url.host === "api.propr.xyz") {
    throw new Error("Refusing beta config pointed at the live host api.propr.xyz.");
  }
  if (env === "live" && url.host !== "api.propr.xyz") {
    throw new Error("Live orders only go to api.propr.xyz. Refusing a different PROPR_API_URL.");
  }
  return value.replace(/\/$/, "");
}
