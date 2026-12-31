// One trader cycle. Paper logs would-be trades. Live places signed orders.

import { londonClock } from "../../scanner/clock.js";
import { VestClient } from "../vest/client.js";
import { roundToTick } from "../vest/orders.js";
import { SYMBOLS } from "../vest/symbols.js";
import type { TraderConfig } from "./config.js";
import { loadFeeds, type FeedPack } from "./feeds.js";
import { flattenAll, stopRequested } from "./kill.js";
import { appendCsv, LIVE_CSV_HEADER, LIVE_TRADES, logLiveOrder, PAPER_CSV } from "./logs.js";
import { markPaperTrade, openPaperTrade, PAPER_CSV_HEADER, paperCsvRow, type PaperTrade } from "./paper.js";
import { applyClose, canOpen, sizePosition } from "./risk.js";
import { evaluateSignal } from "./signals.js";
import { loadState, saveState, type LiveTrade, type TraderState } from "./state.js";
import { notifyTelegram } from "./telegram.js";
import { entryWindowBlock } from "./window.js";

export type CycleDeps = {
  client: VestClient;
  config: TraderConfig;
  now?: Date;
  load?: typeof loadFeeds;
};

export async function runCycle(deps: CycleDeps): Promise<string[]> {
  const now = deps.now ?? new Date();
  const clock = londonClock(now);
  const notes: string[] = [];
  const state = await loadState(clock.date);
  if (await stopRequested()) {
    notes.push("STOP file present, flattening");
    await flattenAll(deps.client, deps.config.mode === "live" && deps.config.confirmLive);
    await saveState(state);
    return notes;
  }

  const feeds = await (deps.load ?? loadFeeds)(deps.client, now);
  if (!feeds.ok) {
    notes.push(`feed failure, no trade: ${feeds.error}`);
    await saveState(state);
    return notes;
  }

  markOpenTrades(state, feeds.packs, clock.date, notes);
  await persistClosed(state, deps.config.mode);

  const window = entryWindowBlock(now, clock);
  if (window) {
    notes.push(`no entries: ${window}`);
    await saveState(state);
    return notes;
  }
  if (state.day.halted) {
    notes.push(`no entries: ${state.day.haltReason}`);
    await saveState(state);
    return notes;
  }

  const equity = await readEquity(deps);
  if (!(equity > 0)) {
    notes.push("equity unavailable, no trade");
    await saveState(state);
    return notes;
  }

  for (const pack of feeds.packs) {
    const signal = evaluateSignal(pack.levels, pack.atr1h, pack.atrAvg);
    if (!signal) continue;
    if (state.directions[pack.symbol] && state.directions[pack.symbol] !== signal.side) {
      notes.push(`${pack.symbol} already traded ${state.directions[pack.symbol]} today`);
      continue;
    }
    const open = [
      ...state.paper.filter((trade) => trade.status === "open").map((trade) => ({ symbol: trade.symbol, side: trade.side })),
      ...state.live.map((trade) => ({ symbol: trade.symbol, side: trade.side })),
    ];
    const slot = canOpen(open, pack.symbol);
    if (!slot.ok) {
      notes.push(`${pack.symbol} ${slot.reason}`);
      continue;
    }
    const firstDay =
      deps.config.mode === "live" && (state.firstLiveDate == null || state.firstLiveDate === clock.date)
        ? deps.config.firstDayMaxRiskUsd
        : null;
    const sized = sizePosition({
      equity,
      entry: signal.entry,
      stop: signal.stop,
      riskPct: deps.config.riskPct,
      firstDayCapUsd: firstDay,
      sizeDecimals: SYMBOLS[pack.symbol].sizeDecimals,
    });
    if (!sized.ok) {
      notes.push(`${pack.symbol} size blocked: ${sized.reason}`);
      continue;
    }
    if (deps.config.mode === "paper") {
      const trade = openPaperTrade({
        symbol: pack.symbol,
        side: signal.side,
        entry: signal.entry,
        stop: signal.stop,
        target: signal.target,
        size: sized.size,
        r: signal.r,
        openedAt: now.getTime(),
        openedOn: clock.date,
        reason: signal.reason,
      });
      state.paper.push(trade);
      state.directions[pack.symbol] = signal.side;
      await appendCsv(PAPER_CSV, PAPER_CSV_HEADER, paperCsvRow(trade, { riskUsd: sized.riskUsd.toFixed(2) }));
      notes.push(
        `PAPER ${trade.symbol} ${trade.side} entry ${trade.entry} stop ${trade.stop} target ${trade.target} size ${trade.size} | ${trade.reason}`,
      );
      continue;
    }
    await placeLive(deps, state, pack, signal, sized.size, sized.riskUsd, clock.date, now, notes);
  }

  await saveState(state);
  return notes;
}

async function placeLive(
  deps: CycleDeps,
  state: TraderState,
  pack: FeedPack,
  signal: NonNullable<ReturnType<typeof evaluateSignal>>,
  size: number,
  riskUsd: number,
  date: string,
  now: Date,
  notes: string[],
): Promise<void> {
  const spec = SYMBOLS[pack.symbol];
  const payload = {
    symbol: pack.symbol,
    isBuy: signal.side === "long",
    size: size.toFixed(spec.sizeDecimals),
    orderType: "MARKET" as const,
    limitPrice: roundToTick(signal.entry, spec.tickSize, spec.priceDecimals),
    reduceOnly: false,
    stopLoss: roundToTick(signal.stop, spec.tickSize, spec.priceDecimals),
    takeProfit: roundToTick(signal.target, spec.tickSize, spec.priceDecimals),
  };
  try {
    const ack = await deps.client.placeOrder(payload);
    await logLiveOrder({ action: "place", request: payload, response: ack.raw });
  } catch (err) {
    const message = err instanceof Error ? err.message : "place failed";
    await logLiveOrder({ action: "place", request: payload, error: message });
    try {
      const ack = await deps.client.placeOrder({ ...payload, stopLoss: payload.stopLoss, takeProfit: undefined });
      await logLiveOrder({ action: "place-retry-without-tp", request: payload, response: ack.raw });
      await deps.client.placeExitOrder({
        symbol: pack.symbol,
        isBuy: signal.side !== "long",
        size: payload.size,
        orderType: "STOP_LOSS",
        limitPrice: payload.stopLoss,
      });
      await deps.client.placeExitOrder({
        symbol: pack.symbol,
        isBuy: signal.side !== "long",
        size: payload.size,
        orderType: "TAKE_PROFIT",
        limitPrice: payload.takeProfit,
      });
    } catch (retryErr) {
      notes.push(`live order failed ${pack.symbol}: ${retryErr instanceof Error ? retryErr.message : message}`);
      return;
    }
  }
  if (state.firstLiveDate == null) state.firstLiveDate = date;
  const trade: LiveTrade = {
    id: `${pack.symbol}-${now.getTime()}`,
    symbol: pack.symbol,
    side: signal.side,
    entry: signal.entry,
    stop: signal.stop,
    target: signal.target,
    size,
    r: signal.r,
    riskUsd,
    openedAt: now.getTime(),
    openedOn: date,
    reason: signal.reason,
  };
  state.live.push(trade);
  state.directions[pack.symbol] = signal.side;
  notes.push(`LIVE ${trade.symbol} ${trade.side} entry ${trade.entry} stop ${trade.stop} target ${trade.target} size ${trade.size}`);
  await notifyTelegram(`Vest entry ${trade.symbol} ${trade.side} size ${trade.size} stop ${trade.stop} target ${trade.target}`);
}

function markOpenTrades(state: TraderState, packs: FeedPack[], date: string, notes: string[]): void {
  for (const pack of packs) {
    state.paper = state.paper.map((trade) => {
      if (trade.status !== "open" || trade.symbol !== pack.symbol) return trade;
      const marked = markPaperTrade(trade, pack.lastBar);
      if (marked.status !== "open") {
        state.day = applyClose(state.day, marked.rMultiple ?? 0);
        notes.push(`PAPER exit ${marked.symbol} ${marked.status} ${marked.rMultiple}R`);
      }
      return marked;
    });
    const still: LiveTrade[] = [];
    for (const trade of state.live) {
      if (trade.symbol !== pack.symbol) {
        still.push(trade);
        continue;
      }
      const hitStop = trade.side === "long" ? pack.lastBar.low <= trade.stop : pack.lastBar.high >= trade.stop;
      const hitTarget = trade.side === "long" ? pack.lastBar.high >= trade.target : pack.lastBar.low <= trade.target;
      if (!hitStop && !hitTarget) {
        still.push(trade);
        continue;
      }
      const rMultiple = hitStop ? -1 : 3;
      state.day = applyClose(state.day, rMultiple);
      notes.push(`LIVE exit ${trade.symbol} ${hitStop ? "stop" : "target"} ${rMultiple}R`);
      void appendCsv(
        LIVE_TRADES,
        LIVE_CSV_HEADER,
        [
          date,
          new Date(pack.lastBar.time).toISOString(),
          trade.symbol,
          trade.side,
          trade.entry,
          trade.stop,
          trade.target,
          trade.size,
          trade.reason,
          hitStop ? "loss" : "win",
          hitStop ? trade.stop : trade.target,
          rMultiple,
          (rMultiple * trade.riskUsd).toFixed(2),
        ].join(","),
      );
      void notifyTelegram(`Vest exit ${trade.symbol} ${hitStop ? "stop" : "target"} ${rMultiple}R`);
    }
    state.live = still;
  }
  if (state.day.halted) {
    notes.push(state.day.haltReason ?? "daily stop");
    void notifyTelegram(`Vest daily stop: ${state.day.haltReason}`);
  }
}

async function persistClosed(state: TraderState, mode: string): Promise<void> {
  if (mode !== "paper") return;
  for (const trade of state.paper) {
    if (trade.status !== "open" && trade.closedAt && !(trade as PaperTrade & { loggedClose?: boolean }).loggedClose) {
      await appendCsv(PAPER_CSV, PAPER_CSV_HEADER, paperCsvRow(trade));
      (trade as PaperTrade & { loggedClose?: boolean }).loggedClose = true;
    }
  }
}

async function readEquity(deps: CycleDeps): Promise<number> {
  if (deps.config.mode === "paper") {
    const raw = Number(process.env.PAPER_EQUITY ?? "10000");
    if (process.env.VEST_API_KEY) {
      try {
        const account = await deps.client.account();
        if (account.equity > 0) return account.equity;
      } catch {
        // paper can size off PAPER_EQUITY when the private account read is unavailable
      }
    }
    return raw > 0 ? raw : 10000;
  }
  const account = await deps.client.account();
  return account.equity;
}
