// Local .env loader. Never logs values.

import { readFile } from "node:fs/promises";

export async function loadEnvFile(path = ".env"): Promise<void> {
  let text = "";
  try {
    text = await readFile(path, "utf8");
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

export function envString(name: string, fallback = ""): string {
  return (process.env[name] ?? fallback).trim();
}

export function envNumber(name: string, fallback: number): number {
  const raw = envString(name);
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export function redactSecrets(text: string): string {
  let out = text;
  for (const name of [
    "VEST_API_KEY",
    "VEST_SIGNING_KEY",
    "VEST_PRIMARY_KEY",
    "VEST_PRIMARY_PRIVATE_KEY",
    "TELEGRAM_BOT_TOKEN",
  ]) {
    const value = envString(name);
    if (value.length >= 6) out = out.split(value).join(`[${name}]`);
  }
  return out.replace(/0x[0-9a-fA-F]{64}/g, "[redacted-key]");
}
