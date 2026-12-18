// `npm run propr:check` — public health, then /users/me when a key is set.

import path from "node:path";
import { pathToFileURL } from "node:url";
import { leverageFor, ProprAPIError, ProprClient } from "./client.js";
import { describeSettings, loadDotEnv, resolveProprConfig, startupError } from "./env.js";
import { PROPR_SYMBOLS } from "./symbols.js";

export async function runHealthCheck(client: ProprClient, hasKey: boolean): Promise<{ ok: boolean; lines: string[] }> {
  const lines: string[] = [];
  let ok = true;
  try {
    const health = await client.health();
    lines.push(`GET /health -> ${JSON.stringify(health)}`);
    if (health.status !== "OK") ok = false;
  } catch (err) {
    ok = false;
    lines.push(`GET /health failed: ${errorText(err)}`);
  }
  try {
    const services = await client.healthServices();
    lines.push(`GET /health/services -> ${JSON.stringify(services)}`);
    if (services.core !== "OK") ok = false;
  } catch (err) {
    ok = false;
    lines.push(`GET /health/services failed: ${errorText(err)}`);
  }
  if (!hasKey) {
    lines.push("GET /users/me -> skipped (PROPR_API_KEY unset)");
  } else {
    try {
      const user = await client.getUser();
      lines.push(`GET /users/me -> ok userId=${user.userId ?? "unknown"}`);
    } catch (err) {
      ok = false;
      lines.push(`GET /users/me failed: ${errorText(err)}`);
    }
  }
  try {
    const limits = await client.getLeverageLimits();
    for (const symbol of PROPR_SYMBOLS) {
      const max = leverageFor(limits, symbol);
      lines.push(`leverage ${symbol.asset} -> ${max ?? "unknown"}`);
    }
  } catch (err) {
    lines.push(`GET /leverage-limits/effective skipped: ${errorText(err)}`);
  }
  return { ok, lines };
}

async function main(): Promise<void> {
  await loadDotEnv();
  const settings = resolveProprConfig(process.env);
  const client = new ProprClient({
    apiKey: settings.apiKey ?? undefined,
    baseUrl: settings.baseUrl,
    accountId: settings.accountId ?? undefined,
  });
  console.log(describeSettings(settings));
  console.log(`app ${settings.appUrl}`);
  console.log(`ws ${settings.wsUrl} (not connected)`);
  const report = await runHealthCheck(client, !!settings.apiKey);
  for (const line of report.lines) console.log(line);
  const blocked = startupError(settings);
  if (blocked) console.log(blocked);
  if (!report.ok) process.exitCode = 1;
}

function errorText(err: unknown): string {
  if (err instanceof ProprAPIError) return err.message;
  return err instanceof Error ? err.message : "request failed";
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
