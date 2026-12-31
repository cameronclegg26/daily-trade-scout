// Local Vest Primary auto-trader. Zero AI calls.

import { loadEnvFile } from "../vest/env.js";
import { VestClient } from "../vest/client.js";
import { assertLiveAllowed, liveWarning, loadTraderConfig } from "./config.js";
import { runCycle } from "./engine.js";
import { flattenAll, stopRequested } from "./kill.js";
import { runLivePreflight } from "./preflight.js";

async function main(): Promise<void> {
  await loadEnvFile();
  const config = loadTraderConfig();
  assertLiveAllowed(config);
  const client = new VestClient();
  if (config.mode === "live") {
    console.log(liveWarning());
    await runLivePreflight(client, config);
  } else {
    console.log("PAPER mode. Live Vest market data, no orders.");
  }

  const loop = !process.argv.includes("--once");
  do {
    if (await stopRequested()) {
      console.log("STOP file found. Flattening and exiting.");
      await flattenAll(client, config.mode === "live");
      break;
    }
    try {
      const notes = await runCycle({ client, config });
      const clock = new Date().toISOString();
      for (const note of notes) console.log(`${clock} ${note}`);
      if (notes.length === 0) console.log(`${clock} cycle idle`);
    } catch (err) {
      console.error(err instanceof Error ? err.message : "cycle failed");
    }
    if (!loop) break;
    await new Promise((resolve) => setTimeout(resolve, config.loopMs));
  } while (loop);
}

await main();
