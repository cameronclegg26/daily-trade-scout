import { spawnSync } from "node:child_process";

const candidates =
  process.platform === "win32"
    ? [
        ["py", "-3"],
        ["python"],
        ["python3"],
      ]
    : [
        ["python3"],
        ["python"],
      ];

const args = ["-m", "unittest", "tests.mt5.guard_test", "tests.mt5.bridge_test"];

for (const prefix of candidates) {
  const result = spawnSync(prefix[0], [...prefix.slice(1), ...args], { stdio: "inherit" });
  if (result.error && result.error.code === "ENOENT") continue;
  process.exit(result.status ?? 1);
}

console.error("Python 3 was not found. Install Python and re-run npm test.");
process.exit(1);
