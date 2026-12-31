import { loadEnvFile } from "../vest/env.js";
import { VestClient } from "../vest/client.js";
import { flattenAll, writeStopFile } from "./kill.js";

await loadEnvFile();
await writeStopFile();
const client = new VestClient();
console.log("STOP file written.");
try {
  await flattenAll(client, true);
  console.log("Flatten and cancel requested.");
} catch (err) {
  console.error(err instanceof Error ? err.message : "kill flatten failed");
  process.exitCode = 1;
}
