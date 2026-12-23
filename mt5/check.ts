// `npm run mt5:check` — connection, demo/live mode, Algo Trading, matched symbols.

import path from "node:path";
import { pathToFileURL } from "node:url";
import { Mt5Bridge } from "./bridge.js";
import { applyCli, describeSettings, loadDotEnv, resolveMt5Config } from "./env.js";
import { tradeModeName } from "./guard.js";
import { MT5_SYMBOLS, resolveBrokerSymbol } from "./symbols.js";

async function main(): Promise<void> {
  await loadDotEnv();
  const settings = applyCli(resolveMt5Config(process.env), { forceDry: process.argv.includes("--dry-run") });
  console.log(describeSettings(settings));
  const bridge = new Mt5Bridge(settings);
  try {
    await bridge.start();
    const account = await bridge.account();
    const terminal = await bridge.terminal();
    const names = await bridge.symbols();
    console.log(`login ${account.login}`);
    console.log(`server ${account.server}`);
    console.log(`company ${account.company}`);
    console.log(`balance ${account.balance} ${account.currency}`);
    console.log(`equity ${account.equity} ${account.currency}`);
    console.log(`trade_mode ${account.trade_mode} (${account.trade_mode_name || tradeModeName(account.trade_mode)})`);
    console.log(`account trade_allowed ${account.trade_allowed}`);
    console.log(`Algo Trading (terminal trade_allowed) ${terminal.trade_allowed}`);
    console.log(`terminal connected ${terminal.connected}`);
    if (account.trade_mode !== 0 && !settings.allowLive) {
      console.log("LIVE ACCOUNT: runner will refuse to trade unless MT5_ALLOW_LIVE=YES");
    }
    if (!terminal.trade_allowed) {
      console.log("Algo Trading is off. Turn on AutoTrading in MT5 before MT5_DRY_RUN=false.");
    }
    let matched = 0;
    for (const spec of MT5_SYMBOLS) {
      const broker = resolveBrokerSymbol(spec, names);
      if (!broker) {
        console.log(`${spec.id} -> unmatched (aliases ${spec.aliases.join(", ")})`);
        continue;
      }
      matched += 1;
      try {
        const info = await bridge.symbolInfo(broker);
        console.log(
          `${spec.id} -> ${broker} | tick ${info.trade_tick_size}/${info.trade_tick_value} | lots ${info.volume_min}-${info.volume_max} step ${info.volume_step}`,
        );
      } catch (err) {
        console.log(`${spec.id} -> ${broker} | symbol_info failed: ${err instanceof Error ? err.message : "error"}`);
      }
    }
    console.log(`matched ${matched}/${MT5_SYMBOLS.length} symbols`);
    if (matched === 0) process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : "mt5 check failed");
    process.exitCode = 1;
  } finally {
    await bridge.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
