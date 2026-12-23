// MT5 $50K demo loop. Dry-run is the default. Rules come from scanner/rules.ts.
// Zero model calls. The research scanner is unchanged and still writes alerts only.

import path from "node:path";
import { pathToFileURL } from "node:url";
import { londonClock } from "../scanner/clock.js";
import { dayChangePercent, evaluateSymbol } from "../scanner/rules.js";
import { fetchBars, resample4h, type Bar } from "../scanner/yahoo.js";
import { loadBook, saveBook } from "./book.js";
import { Mt5Bridge, type AccountInfo, type TerminalInfo } from "./bridge.js";
import { applyCli, describeSettings, loadDotEnv, resolveMt5Config, type Mt5Settings } from "./env.js";
import { orderGuard, startupGuard } from "./guard.js";
import { appendJournal, writeDailyPnl } from "./journal.js";
import {
  WATCH_ONLY,
  applyBars,
  applyManagement,
  DEFAULT_LIMITS,
  entryConflict,
  entryGate,
  planTarget,
  riskBlock,
  shouldFlatten,
  type Book,
  type ManageAction,
  type Mt5Trade,
} from "./risk.js";
import { lotsForRisk, plannedRiskUsd, type SymbolTradeInfo } from "./sizing.js";
import { MT5_SYMBOLS, resolveBrokerSymbol, toSpec, type Mt5Symbol } from "./symbols.js";

const LOOP_MS = 15 * 60 * 1000;

type Pack =
  | {
      ok: true;
      symbol: Mt5Symbol;
      broker: string | null;
      daily: Bar[];
      h1: Bar[];
      h4: Bar[];
      m15: Bar[];
      info: (SymbolTradeInfo & { digits: number }) | null;
    }
  | { ok: false; symbol: Mt5Symbol; error: string };

async function main(): Promise<void> {
  const loop = process.argv.includes("--loop");
  await loadDotEnv();
  const settings = applyCli(resolveMt5Config(process.env), { forceDry: process.argv.includes("--dry-run") });
  console.log(describeSettings(settings));

  const bridge = new Mt5Bridge(settings);
  let connected = false;
  try {
    await bridge.start();
    connected = true;
  } catch (err) {
    const message = err instanceof Error ? err.message : "MT5 bridge failed";
    if (!settings.dryRun) {
      console.error(message);
      process.exit(1);
    }
    console.log(`MT5 unavailable, dry-run continues on Yahoo bars | ${message}`);
  }

  if (connected) {
    const account = await bridge.account();
    const terminal = await bridge.terminal();
    printAccount(account, terminal);
    const blocked = startupGuard({
      account,
      terminal,
      allowLive: settings.allowLive,
      dryRun: settings.dryRun,
    });
    if (blocked) {
      console.error(blocked);
      await bridge.stop();
      process.exit(1);
    }
  }

  try {
    do {
      try {
        await pass(settings, connected ? bridge : null);
      } catch (err) {
        console.error(err instanceof Error ? err.message : "mt5 pass failed");
        if (!loop) process.exitCode = 1;
      }
      if (!loop) break;
      await new Promise((resolve) => setTimeout(resolve, LOOP_MS));
    } while (loop);
  } finally {
    if (connected) await bridge.stop();
  }
}

function printAccount(account: AccountInfo, terminal: TerminalInfo): void {
  console.log(
    `account ${account.login} | ${account.trade_mode_name} | balance ${account.balance} | equity ${account.equity} | Algo Trading ${terminal.trade_allowed}`,
  );
}

async function pass(settings: Mt5Settings, bridge: Mt5Bridge | null): Promise<void> {
  const now = new Date();
  const clock = londonClock(now);
  let book = await loadBook(clock.date);
  let equity: number | null = null;
  if (bridge) {
    const account = await bridge.account();
    const terminal = await bridge.terminal();
    const blocked = startupGuard({
      account,
      terminal,
      allowLive: settings.allowLive,
      dryRun: settings.dryRun,
    });
    if (blocked) throw new Error(blocked);
    equity = account.equity;
    if (book.startEquity == null) book = { ...book, startEquity: account.equity };
    book = await reconcile(book, bridge);
  }

  const names = bridge ? await bridge.symbols() : [];
  const packs = await mapPool(MT5_SYMBOLS, 2, (symbol) => loadPack(symbol, bridge, names));
  const flatten = shouldFlatten(clock, settings.fridayFlatten);

  for (const pack of packs) {
    if (!pack.ok) {
      console.log(`${clock.label} UK | ${pack.symbol.id} | data error | ${pack.error}`);
      continue;
    }
    const mine = book.trades.filter((trade) => trade.symbol === pack.symbol.id);
    for (const trade of mine) {
      book = await manageOne(settings, bridge, book, pack, trade, flatten, clock.date, now.toISOString(), equity);
    }
  }

  const oil = packs.find((pack) => pack.ok && pack.symbol.id === "OIL");
  const us500 = packs.find((pack) => pack.ok && pack.symbol.id === "US500");
  const ctx = {
    now,
    clock,
    oilChangePercent: oil && oil.ok ? dayChangePercent(oil.daily) : null,
    us500ChangePercent: us500 && us500.ok ? dayChangePercent(us500.daily) : null,
    hotUsData: process.env.SCAN_HOT_US_DATA === "1",
    qqqEarningsMiss: process.env.SCAN_QQQ_EARNINGS_MISS === "1",
  };

  let entries = 0;
  for (const pack of packs) {
    if (!pack.ok) continue;
    const gate = entryGate(clock, pack.symbol.weekendOk);
    if (gate === WATCH_ONLY) {
      console.log(`${clock.label} UK | ${pack.symbol.id} | ${WATCH_ONLY} | no order`);
    }
    const flattenBlock = flatten && !pack.symbol.weekendOk ? "flatten, no new trade" : null;
    const blocked = gate ?? flattenBlock ?? riskBlock(book, DEFAULT_LIMITS);
    if (blocked) {
      if (blocked !== WATCH_ONLY) console.log(`${clock.label} UK | ${pack.symbol.id} | no new trade | ${blocked}`);
      continue;
    }
    const plan = evaluateSymbol(toSpec(pack.symbol), pack.daily, pack.h1, pack.h4, pack.m15, ctx);
    for (const setup of [plan.long, plan.short]) {
      if (setup.grade !== "A+" && setup.grade !== "A") continue;
      if (setup.stop == null) continue;
      const conflict = entryConflict(book, setup.symbol, setup.side) ?? riskBlock(book, DEFAULT_LIMITS);
      if (conflict) {
        console.log(`${clock.label} UK | skip ${setup.grade} ${setup.side} ${setup.symbol} | ${conflict}`);
        continue;
      }
      if (!pack.broker || !pack.info) {
        console.log(`${clock.label} UK | skip ${setup.symbol} ${setup.side} | no MT5 symbol_info for lot sizing`);
        continue;
      }
      const lots = lotsForRisk(settings.riskUsd, Math.abs(setup.entry - setup.stop), pack.info);
      if (lots == null) {
        console.log(`${clock.label} UK | skip ${setup.symbol} ${setup.side} | lot size below minimum or above $${settings.riskUsd} risk`);
        continue;
      }
      const riskUsd = plannedRiskUsd(lots, Math.abs(setup.entry - setup.stop), pack.info) ?? settings.riskUsd;
      if (riskUsd > settings.riskUsd + 1e-6) {
        console.log(`${clock.label} UK | skip ${setup.symbol} | sized risk ${riskUsd} exceeds $${settings.riskUsd}`);
        continue;
      }
      const key = `${book.date}|${setup.symbol}|${setup.side}|${setup.level ?? "level"}`;
      if (book.trades.some((trade) => trade.key === key)) continue;
      const digits = pack.info.digits ?? pack.symbol.digits;
      const planned = planTarget(setup.side, setup.entry, setup.stop, digits);
      const trade: Mt5Trade = {
        key,
        symbol: setup.symbol,
        brokerSymbol: pack.broker,
        side: setup.side,
        grade: setup.grade,
        entry: setup.entry,
        stop: setup.stop,
        r: planned.r,
        target: planned.target,
        lots,
        remaining: lots,
        riskUsd,
        openedAt: now.toISOString(),
        openedOn: book.date,
        status: "pending",
        partial: false,
        pnl: 0,
        lastBarTime: now.getTime() - 15 * 60 * 1000,
        ticket: null,
        volumeStep: pack.info.volume_step,
        volumeMin: pack.info.volume_min,
        level: setup.level,
      };
      book = { ...book, trades: [...book.trades, trade] };
      await saveBook(book);
      book = await submitEntry(settings, bridge, book, trade, clock.date, equity);
      if (book.trades.some((item) => item.key === key && (item.status === "open" || item.status === "pending"))) entries += 1;
    }
  }

  await saveBook(book);
  await writeDailyPnl({
    londonDate: clock.date,
    startEquity: book.startEquity,
    endEquity: equity,
    dayPnl: book.dayPnl,
    losses: book.losses,
    openTrades: book.trades.filter((trade) => trade.status === "open").length,
    note: settings.dryRun ? "dry-run" : "demo",
  });
  const timing = entryGate(clock, false);
  console.log(
    `${clock.date} ${clock.label} UK | mt5 ${settings.dryRun ? "dry-run" : "demo"} | scanned ${MT5_SYMBOLS.length} | entries ${entries} | day pnl ${book.dayPnl} | losses ${book.losses} | open risk ${openRisk(book)}${timing ? ` | ${timing}` : ""}`,
  );
}

function openRisk(book: Book): number {
  return book.trades.filter((trade) => trade.status === "open" && !trade.partial).reduce((sum, trade) => sum + trade.riskUsd, 0);
}

async function reconcile(book: Book, bridge: Mt5Bridge): Promise<Book> {
  const positions = await bridge.positions();
  const byTicket = new Map(positions.map((pos) => [pos.ticket, pos]));
  const trades = book.trades.map((trade) => {
    if (trade.status !== "open" || trade.ticket == null) return trade;
    const live = byTicket.get(trade.ticket);
    if (!live) {
      return { ...trade, status: "scratch" as const, remaining: 0 };
    }
    return { ...trade, remaining: live.volume, stop: live.sl || trade.stop };
  });
  return { ...book, trades };
}

async function manageOne(
  settings: Mt5Settings,
  bridge: Mt5Bridge | null,
  book: Book,
  pack: Extract<Pack, { ok: true }>,
  trade: Mt5Trade,
  flatten: boolean,
  londonDate: string,
  nowIso: string,
  equity: number | null,
): Promise<Book> {
  if (trade.status === "pending") return submitEntry(settings, bridge, book, trade, londonDate, equity);
  if (trade.status !== "open") return book;
  if (flatten && !pack.symbol.weekendOk) {
    const closed: Mt5Trade = {
      ...trade,
      status: "scratch",
      remaining: 0,
      pnl: trade.partial ? trade.riskUsd / 2 : 0,
    };
    console.log(`${trade.symbol} ${trade.side} | flatten | no new trade`);
    if (!settings.dryRun && bridge && trade.ticket != null) {
      await assertOrderAllowed(settings, bridge);
      await bridge.closePartial(trade.ticket, trade.remaining);
    }
    await appendJournal({
      time: nowIso,
      londonDate,
      event: "flatten",
      symbol: trade.symbol,
      brokerSymbol: trade.brokerSymbol,
      side: trade.side,
      lots: trade.remaining,
      pnl: closed.pnl,
      equity,
      dryRun: settings.dryRun,
      note: "weekend or Friday 20:00 UK",
    });
    return applyManagement(book, trade, closed);
  }
  const result = applyBars(trade, pack.m15);
  if (result.actions.length === 0) return applyManagement(book, trade, result.trade);
  if (settings.dryRun || !bridge || trade.ticket == null) {
    for (const action of result.actions) console.log(dryAction(trade, action));
    await journalActions(trade, result.actions, londonDate, nowIso, equity, true);
    return applyManagement(book, trade, result.trade);
  }
  await assertOrderAllowed(settings, bridge);
  for (const action of result.actions) {
    if (action.type === "close_half") await bridge.closePartial(trade.ticket, action.lots);
    else if (action.type === "close_rest" && action.lots > 0) await bridge.closePartial(trade.ticket, action.lots);
    else if (action.type === "move_stop") await bridge.modifySltp(trade.ticket, action.stop, trade.target);
    console.log(`${trade.symbol} ${trade.side} | ${action.type}`);
  }
  await journalActions(trade, result.actions, londonDate, nowIso, equity, false);
  return applyManagement(book, trade, result.trade);
}

async function submitEntry(
  settings: Mt5Settings,
  bridge: Mt5Bridge | null,
  book: Book,
  trade: Mt5Trade,
  londonDate: string,
  equity: number | null,
): Promise<Book> {
  if (settings.dryRun || !bridge) {
    console.log(dryEntry(trade));
    await appendJournal({
      time: trade.openedAt,
      londonDate,
      event: "dry-entry",
      symbol: trade.symbol,
      brokerSymbol: trade.brokerSymbol,
      side: trade.side,
      grade: trade.grade,
      lots: trade.lots,
      entry: trade.entry,
      stop: trade.stop,
      target: trade.target,
      equity,
      dryRun: true,
      note: "no order sent",
    });
    return replace(book, { ...trade, status: "open" });
  }
  await assertOrderAllowed(settings, bridge);
  try {
    const result = await bridge.orderSend({
      symbol: trade.brokerSymbol,
      side: trade.side,
      volume: trade.lots,
      sl: trade.stop,
      tp: trade.target,
    });
    const positions = await bridge.positions();
    const live = positions.find((pos) => pos.symbol === trade.brokerSymbol);
    const opened: Mt5Trade = {
      ...trade,
      status: "open",
      ticket: live?.ticket ?? (result.order || result.deal || null),
      entry: live?.price_open || (result.price > 0 ? result.price : trade.entry),
      remaining: live?.volume ?? trade.lots,
    };
    console.log(`${trade.symbol} ${trade.side} | demo order accepted | lots ${trade.lots} | ticket ${opened.ticket}`);
    await appendJournal({
      time: trade.openedAt,
      londonDate,
      event: "entry",
      symbol: trade.symbol,
      brokerSymbol: trade.brokerSymbol,
      side: trade.side,
      grade: trade.grade,
      lots: trade.lots,
      entry: opened.entry,
      stop: trade.stop,
      target: trade.target,
      equity,
      dryRun: false,
      note: `ticket ${opened.ticket ?? "unknown"}`,
    });
    return replace(book, opened);
  } catch (err) {
    const message = err instanceof Error ? err.message : "order failed";
    console.error(`${trade.symbol} ${trade.side} | order rejected | ${message}`);
    await appendJournal({
      time: trade.openedAt,
      londonDate,
      event: "reject",
      symbol: trade.symbol,
      brokerSymbol: trade.brokerSymbol,
      side: trade.side,
      dryRun: false,
      note: message,
    });
    return replace(book, { ...trade, status: "rejected" });
  }
}

async function assertOrderAllowed(settings: Mt5Settings, bridge: Mt5Bridge): Promise<void> {
  const account = await bridge.account();
  const terminal = await bridge.terminal();
  const blocked = orderGuard({ account, terminal, allowLive: settings.allowLive });
  if (blocked) throw new Error(blocked);
}

async function journalActions(
  trade: Mt5Trade,
  actions: ManageAction[],
  londonDate: string,
  nowIso: string,
  equity: number | null,
  dryRun: boolean,
): Promise<void> {
  for (const action of actions) {
    await appendJournal({
      time: nowIso,
      londonDate,
      event: action.type,
      symbol: trade.symbol,
      brokerSymbol: trade.brokerSymbol,
      side: trade.side,
      lots: action.type === "move_stop" ? action.lots : action.lots,
      stop: action.type === "move_stop" ? action.stop : trade.stop,
      target: trade.target,
      equity,
      dryRun,
      note: action.type === "close_rest" ? action.outcome : action.type === "close_half" ? "1R partial, stop to entry" : "breakeven",
    });
  }
}

function replace(book: Book, trade: Mt5Trade): Book {
  return { ...book, trades: book.trades.map((item) => (item.key === trade.key ? trade : item)) };
}

function dryEntry(trade: Mt5Trade): string {
  return [
    "DRY RUN",
    trade.grade,
    trade.side.toUpperCase(),
    `${trade.symbol} ${trade.brokerSymbol}`,
    `entry ${trade.entry}`,
    `stop ${trade.stop}`,
    `2R ${trade.target}`,
    `lots ${trade.lots}`,
    `risk $${trade.riskUsd.toFixed(2)}`,
    "no order sent",
  ].join(" | ");
}

function dryAction(trade: Mt5Trade, action: ManageAction): string {
  if (action.type === "close_half") return `DRY RUN | ${trade.symbol} ${trade.side} | close half ${action.lots} | no order sent`;
  if (action.type === "move_stop") return `DRY RUN | ${trade.symbol} ${trade.side} | stop to ${action.stop} | no order sent`;
  return `DRY RUN | ${trade.symbol} ${trade.side} | ${action.outcome} | no order sent`;
}

async function loadPack(symbol: Mt5Symbol, bridge: Mt5Bridge | null, names: readonly string[]): Promise<Pack> {
  const broker = bridge ? resolveBrokerSymbol(symbol, names) : null;
  try {
    if (bridge && broker) {
      const [daily, h1, m15, info] = await Promise.all([
        bridge.copyRates(broker, "D1", 500),
        bridge.copyRates(broker, "H1", 1500),
        bridge.copyRates(broker, "M15", 500),
        bridge.symbolInfo(broker),
      ]);
      if (daily.length < 50 || h1.length < 50) {
        return { ok: false, symbol, error: `short MT5 history daily=${daily.length} h1=${h1.length}` };
      }
      return { ok: true, symbol, broker, daily, h1, h4: resample4h(h1), m15, info };
    }
    const [daily, h1, m15] = await Promise.all([
      fetchBars(symbol.yahoo, "1d", "2y"),
      fetchBars(symbol.yahoo, "1h", "60d"),
      fetchBars(symbol.yahoo, "15m", "5d"),
    ]);
    if (daily.length < 50 || h1.length < 50) {
      return { ok: false, symbol, error: `short history daily=${daily.length} h1=${h1.length}` };
    }
    return { ok: true, symbol, broker, daily, h1, h4: resample4h(h1), m15, info: null };
  } catch (err) {
    return { ok: false, symbol, error: err instanceof Error ? err.message : "fetch failed" };
  }
}

async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item === undefined) continue;
      out[index] = await fn(item);
    }
  });
  await Promise.all(workers);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
