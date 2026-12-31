// One-time Vest API registration. Reads the Primary key from .env, never prints secrets.

import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { addressFromPrivateKey, bytesToHex, normalizePrivateKey } from "./bytes.js";
import { loadEnvFile, redactSecrets } from "./env.js";
import { signRegisterProof, signingAddress } from "./signing.js";
import type { HttpClient } from "./types.js";

export const REGISTER_BASES = [
  "https://serverprod.vest.exchange/v2",
  "https://server-prod.hz.vestmarkets.com/v2",
] as const;

export const REGISTER_EXPIRY_MS = 7 * 24 * 3600 * 1000;
export const REGISTER_NETWORK_TYPE = 0;

export type RegisterResult = {
  primaryAddr: string;
  accountGroup: string;
};

export type RegisterOptions = {
  envPath?: string;
  http?: HttpClient;
  now?: () => number;
  randomKey?: () => string;
  bases?: readonly string[];
  log?: (line: string) => void;
};

export async function registerVestKey(options: RegisterOptions = {}): Promise<RegisterResult> {
  const envPath = options.envPath ?? ".env";
  const log = options.log ?? console.log;
  await loadEnvFile(envPath);

  const primaryKey = readPrimaryKey();
  if (!primaryKey) {
    throw new Error("VEST_PRIMARY_PRIVATE_KEY is missing from .env. Add it once, then run register again.");
  }
  try {
    normalizePrivateKey(primaryKey);
  } catch {
    throw new Error("VEST_PRIMARY_PRIVATE_KEY is invalid. It must be a 32-byte hex private key.");
  }

  const primaryAddr = addressFromPrivateKey(primaryKey).toLowerCase();
  const signingKey = (options.randomKey ?? freshSigningKey)();
  const signingAddr = signingAddress(signingKey).toLowerCase();
  const now = options.now ?? Date.now;
  const expiryTime = now() + REGISTER_EXPIRY_MS;
  const signed = signRegisterProof(primaryKey, signingAddr, expiryTime);
  const payload = {
    signingAddr,
    primaryAddr,
    signature: signed.signature.startsWith("0x") ? signed.signature : `0x${signed.signature}`,
    expiryTime,
    networkType: REGISTER_NETWORK_TYPE,
  };

  const http = options.http ?? fetch;
  const bases = options.bases ?? REGISTER_BASES;
  let lastError = "registration failed";
  for (const base of bases) {
    try {
      const registered = await postRegister(http, `${base.replace(/\/$/, "")}/register`, payload);
      await writeRegisteredEnv(envPath, {
        VEST_PRIMARY_ADDR: primaryAddr,
        VEST_SIGNING_KEY: signingKey.startsWith("0x") ? signingKey : `0x${signingKey}`,
        VEST_API_KEY: registered.apiKey,
        VEST_ACCOUNT_GROUP: registered.accountGroup,
      });
      log("Vest API registration succeeded.");
      log(`Primary address: ${primaryAddr}`);
      log(`Account group: ${registered.accountGroup}`);
      return { primaryAddr, accountGroup: registered.accountGroup };
    } catch (err) {
      lastError = err instanceof Error ? err.message : "registration failed";
    }
  }
  throw new Error(redactSecrets(lastError));
}

export function freshSigningKey(): string {
  return bytesToHex(randomBytes(32));
}

export async function writeRegisteredEnv(
  envPath: string,
  values: Record<"VEST_PRIMARY_ADDR" | "VEST_SIGNING_KEY" | "VEST_API_KEY" | "VEST_ACCOUNT_GROUP", string>,
): Promise<void> {
  let text = "";
  try {
    text = await readFile(envPath, "utf8");
  } catch {
    text = "";
  }
  const lines = text.length ? text.split(/\r?\n/) : [];
  const seen = new Set<string>();
  const next: string[] = [];
  for (const line of lines) {
    const key = envKey(line);
    if (key === "VEST_PRIMARY_PRIVATE_KEY") continue;
    if (key && key in values) {
      next.push(`${key}=${values[key as keyof typeof values]}`);
      seen.add(key);
      continue;
    }
    next.push(line);
  }
  for (const [key, value] of Object.entries(values)) {
    if (!seen.has(key)) next.push(`${key}=${value}`);
  }
  const body = next.join("\n").replace(/\n*$/, "\n");
  await writeFile(envPath, body, { encoding: "utf8", mode: 0o600 });
}

function readPrimaryKey(): string {
  return (process.env.VEST_PRIMARY_PRIVATE_KEY ?? "").trim();
}

async function postRegister(
  http: HttpClient,
  url: string,
  payload: Record<string, unknown>,
): Promise<{ apiKey: string; accountGroup: string }> {
  let response: Response;
  try {
    response = await http(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        xrestservermm: "restserver0",
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "network error";
    throw new Error(`Register request failed: ${message}`);
  }
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const server = serverMessage(parsed, text);
    throw new Error(`Register rejected: HTTP ${response.status}${server ? ` ${server}` : ""}`);
  }
  const apiKey = parsed && typeof parsed === "object" ? String((parsed as { apiKey?: unknown }).apiKey ?? "") : "";
  const groupRaw =
    parsed && typeof parsed === "object"
      ? ((parsed as { accGroup?: unknown; accountGroup?: unknown }).accGroup ??
        (parsed as { accountGroup?: unknown }).accountGroup)
      : undefined;
  if (!apiKey) throw new Error(`Register rejected: HTTP ${response.status} response missing apiKey`);
  if (groupRaw == null || groupRaw === "") {
    throw new Error(`Register rejected: HTTP ${response.status} response missing accGroup`);
  }
  return { apiKey, accountGroup: String(groupRaw) };
}

function serverMessage(parsed: unknown, text: string): string {
  if (parsed && typeof parsed === "object") {
    const row = parsed as { msg?: unknown; message?: unknown; error?: unknown };
    const value = row.msg ?? row.message ?? row.error;
    if (value != null && String(value).trim()) return String(value).trim();
  }
  return text.trim().slice(0, 200);
}

function envKey(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const eq = trimmed.indexOf("=");
  if (eq <= 0) return null;
  return trimmed.slice(0, eq).trim();
}

async function main(): Promise<void> {
  try {
    await registerVestKey();
  } catch (err) {
    console.error(redactSecrets(err instanceof Error ? err.message : "registration failed"));
    process.exitCode = 1;
  }
}

const invoked = process.argv[1] ?? "";
if (invoked.endsWith("register.ts") || invoked.endsWith("register.js")) {
  await main();
}
