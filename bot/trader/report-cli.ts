import { formatReport, loadClosedCsv, summarizeTrades } from "./report.js";
import { LIVE_TRADES, PAPER_CSV } from "./logs.js";

async function main(): Promise<void> {
  const paper = summarizeTrades(await loadClosedCsv(PAPER_CSV));
  const live = summarizeTrades(await loadClosedCsv(LIVE_TRADES));
  console.log(formatReport("paper", paper));
  console.log(formatReport("live", live));
}

await main();
