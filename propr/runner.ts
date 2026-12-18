// Propr execution loop. Dry-run is the default. Live orders need three gates.

import { ulid } from "ulid";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { londonClock } from "../scanner/clock.js";
import { dayChangePercent, evaluateSymbol } from "../scanner/rules.js";
import { fetchBars, resample4h, type Bar } from "../scanner/yahoo.js";
import { loadBook, saveBook } from "./book.js";
import { ProprAPIError, ProprClient, type ProprOrder } from "./client.js";
import { applyCli, describeSettings, loadDotEnv, resolveProprConfig, startupError, type ProprSettings } from "./env.js";
import { buildBracket, buildProtective, buildReduce, dispatchOrders, isExchangeId } from "./orders.js";
import {
  applyBars,
  applyManagement,
  entryConflict,
  entryGate,
  planEntry,
  riskBlock,
  shouldFlatten,
  WATCH_ONLY,
  type Book,
  type ManageAction,
  type ProprTrade,
} from "./risk.js";
import { PROPR_SYMBOLS, toSpec, type ProprSymbol } from "./symbols.js";

const LOOP_MS = 15 * 60 * 1000;

type Pack = { ok: true; symbol: ProprSymbol; daily: Bar[]; h1: Bar[]; h4: Bar[]; m15: Bar[] } | { ok: false; symbol: ProprSymbol; error: string };

async function main(): Promise<void> {
  const loop = process.argv.includes("--loop");
  await loadDotEnv();
  const settings = applyCli(resolveProprConfig(process.env), { forceDry: process.argv.includes("--dry-run") });
  const blocked = startupError(settings);
  if (blocked) {
    console.error(blocked);
    process.exit(1);
  }
  console.log(describeSettings(settings));
  const client = settings.execution === "dry" ? null : await connect(settings);
  do {
    try {
      const failures = await pass(settings, client);
      if (!loop && failures === PROPR_SYMBOLS.length) process.exitCode = 1;
    } catch (err) {
      if (err instanceof ProprAPIError && (err.statusCode === 401 || err.statusCode === 403)) {
        console.error(err.message);
        process.exit(1);
      }
      console.error(err instanceof Error ? err.message : "propr pass failed");
      if (!loop) process.exitCode = 1;
    }
    if (!loop) break;
    await new Promise((resolve) => setTimeout(resolve, LOOP_MS));
  } while (loop);
}

async function connect(settings: ProprSettings): Promise<ProprClient> {
  if (!settings.apiKey) throw new Error("PROPR_API_KEY is not set.");
  const client = new ProprClient({ apiKey: settings.apiKey, baseUrl: settings.baseUrl });
  const health = await client.health();
  const services = await client.healthServices();
  if (health.status !== "OK" || services.core !== "OK") {
    throw new Error("Propr health check failed. No orders were sent.");
  }
  const accountId = await client.setup(settings.accountId ?? undefined);
  console.log(`account ${accountId}`);
  return client;
}

async function pass(settings: ProprSettings, client: ProprClient | null): Promise<number> {
  const now = new Date();
  const clock = londonClock(now);
  let book = await loadBook(clock.date);
  const packs = await mapPool(PROPR_SYMBOLS, 3, loadPack);
  const failures = packs.filter((pack) => !pack.ok).length;
  const gate = entryGate(clock);
  const flatten = shouldFlatten(clock);

  for (const pack of packs) {
    if (!pack.ok) {
      console.log(`${clock.label} UK | ${pack.symbol.id} | data error | ${pack.error}`);
      continue;
    }
    const mine = book.trades.filter((trade) => trade.symbol === pack.symbol.id);
    for (const trade of mine) {
      book = await manageOne(settings, client, book, pack, trade, flatten);
    }
  }

  const oil = packs.find((pack) => pack.ok && pack.symbol.id === "OIL");
  const sp500 = packs.find((pack) => pack.ok && pack.symbol.id === "SP500");
  const ctx = {
    now,
    clock,
    oilChangePercent: oil && oil.ok ? dayChangePercent(oil.daily) : null,
    us500ChangePercent: sp500 && sp500.ok ? dayChangePercent(sp500.daily) : null,
    hotUsData: process.env.SCAN_HOT_US_DATA === "1",
    qqqEarningsMiss: process.env.SCAN_QQQ_EARNINGS_MISS === "1",
  };

  if (gate === WATCH_ONLY) console.log(`${clock.label} UK | ${WATCH_ONLY} | no order`);
  const blocked = gate ?? (flatten ? "flatten, no new trade" : riskBlock(book, settings.limits));
  let entries = 0;
  if (!blocked) {
    for (const pack of packs) {
      if (!pack.ok) continue;
      const plan = evaluateSymbol(toSpec(pack.symbol), pack.daily, pack.h1, pack.h4, pack.m15, ctx);
      for (const setup of [plan.long, plan.short]) {
        if (setup.grade !== "A+" && setup.grade !== "A") continue;
        if (setup.stop == null) continue;
        const conflict = entryConflict(book, setup.symbol, setup.side) ?? riskBlock(book, settings.limits);
        if (conflict) {
          console.log(`${clock.label} UK | skip ${setup.grade} ${setup.side} ${setup.symbol} | ${conflict}`);
          continue;
        }
        const planned = planEntry({
          side: setup.side,
          entry: setup.entry,
          stop: setup.stop,
          riskUsd: settings.limits.riskUsd,
          ceilingUsd: settings.limits.maxRiskUsd,
          step: pack.symbol.qtyStep,
          minQty: pack.symbol.minQty,
          priceDigits: pack.symbol.priceDigits,
        });
        if (!planned) {
          console.log(`${clock.label} UK | skip ${setup.symbol} ${setup.side} | size is below the minimum or above the risk ceiling`);
          continue;
        }
        const key = `${book.date}|${setup.symbol}|${setup.side}|${setup.level ?? "level"}`;
        if (book.trades.some((trade) => trade.key === key)) continue;
        const trade = pendingTrade(
          pack.symbol,
          setup.grade,
          setup.side,
          planned,
          settings.limits.riskUsd,
          key,
          now.toISOString(),
          book.date,
          setup.level,
        );
        book = { ...book, trades: [...book.trades, trade] };
        await saveBook(book);
        book = await submitEntry(settings, client, book, pack.symbol, trade);
        if (book.trades.some((item) => item.key === key && (item.status === "open" || item.status === "pending"))) entries += 1;
      }
    }
  } else if (gate && gate !== WATCH_ONLY) {
    console.log(`${clock.label} UK | no new trade | ${gate}`);
  } else if (!gate && blocked) {
    console.log(`${clock.label} UK | no new trade | ${blocked}`);
  }

  await saveBook(book);
  console.log(
    `${clock.date} ${clock.label} UK | propr ${settings.execution} | scanned ${PROPR_SYMBOLS.length} | entries ${entries} | day pnl ${book.dayPnl} | losses ${book.losses} | open risk ${openRisk(book)}`,
  );
  return failures;
}

function openRisk(book: Book): number {
  return book.trades.filter((trade) => trade.status === "open" && !trade.partial).reduce((sum, trade) => sum + trade.riskUsd, 0);
}

async function manageOne(
  settings: ProprSettings,
  client: ProprClient | null,
  book: Book,
  pack: Extract<Pack, { ok: true }>,
  trade: ProprTrade,
  flatten: boolean,
): Promise<Book> {
  if (trade.status === "pending") return submitEntry(settings, client, book, pack.symbol, trade);
  if (trade.status !== "open") return book;
  if (flatten) {
    const closed: ProprTrade = {
      ...trade,
      status: "scratch",
      remaining: 0,
      pnl: trade.partial ? trade.riskUsd / 2 : 0,
      nextTargetIntentId: null,
    };
    console.log(`${trade.symbol} ${trade.side} | flatten | no new trade`);
    if (settings.execution === "dry" || !isExchangeId(trade.entryOrderId)) {
      return applyManagement(book, trade, closed);
    }
    const intent = trade.nextTargetIntentId ?? ulid();
    book = replace(book, { ...trade, nextTargetIntentId: intent });
    await saveBook(book);
    await sendReduce(settings, client, pack.symbol, trade, trade.remaining, true, intent);
    return applyManagement(book, trade, closed);
  }
  const result = applyBars(trade, pack.m15, pack.symbol.qtyStep, pack.symbol.minQty);
  if (result.actions.length === 0) {
    return applyManagement(book, trade, result.trade);
  }
  const paper = settings.execution === "dry" || !isExchangeId(trade.entryOrderId);
  if (paper) {
    for (const action of result.actions) console.log(dryAction(trade, action));
    return applyManagement(book, trade, result.trade);
  }
  let current = trade;
  if (result.actions.some((action) => action.type === "close_half") && !current.partialIntentId) {
    current = { ...current, partialIntentId: ulid() };
  }
  if (result.actions.some((action) => action.type === "move_stop") && !current.nextStopIntentId) {
    current = { ...current, nextStopIntentId: ulid() };
  }
  if (
    result.actions.some((action) => action.type === "resize_target" || (action.type === "close_rest" && action.quantity > 0)) &&
    !current.nextTargetIntentId
  ) {
    current = { ...current, nextTargetIntentId: ulid() };
  }
  book = replace(book, current);
  await saveBook(book);
  const sent = await sendActions(settings, client, pack.symbol, current, result.actions);
  if (!sent) return book;
  const merged: ProprTrade = {
    ...result.trade,
    stopOrderId: sent.stopOrderId,
    targetOrderId: sent.targetOrderId,
    partialIntentId: current.partialIntentId,
    nextStopIntentId: null,
    nextTargetIntentId: null,
  };
  return applyManagement(book, trade, merged);
}

async function submitEntry(
  settings: ProprSettings,
  client: ProprClient | null,
  book: Book,
  symbol: ProprSymbol,
  trade: ProprTrade,
): Promise<Book> {
  const body = buildBracket({
    accountId: client?.accountId ?? "unset",
    asset: symbol.asset,
    side: trade.side,
    quantity: trade.quantity,
    step: symbol.qtyStep,
    stop: trade.stop,
    target: trade.target,
    priceDigits: symbol.priceDigits,
    ids: {
      groupId: trade.groupId,
      entryIntentId: trade.entryIntentId,
      stopIntentId: trade.stopIntentId,
      targetIntentId: trade.targetIntentId,
    },
  });
  try {
    const result = await dispatchOrders(settings.execution, client, body);
    if (!result.sent) {
      console.log(dryEntry(trade, symbol));
      const opened = markOpen(trade, body.orders.map((order, index) => ({ ...fakeOrder(order.intentId, index), positionId: null })));
      return replace(book, opened);
    }
    console.log(`${trade.symbol} ${trade.side} | sandbox/live order accepted | qty ${trade.quantity}`);
    return replace(book, markOpen(trade, result.orders));
  } catch (err) {
    const message = err instanceof Error ? err.message : "order failed";
    console.error(`${trade.symbol} ${trade.side} | order rejected | ${message}`);
    if (err instanceof ProprAPIError && (err.statusCode === 401 || err.statusCode === 403)) throw err;
    if (err instanceof ProprAPIError && (err.statusCode === 400 || err.statusCode === 422)) {
      return replace(book, { ...trade, status: "rejected" });
    }
    return book;
  }
}

async function sendActions(
  settings: ProprSettings,
  client: ProprClient | null,
  symbol: ProprSymbol,
  trade: ProprTrade,
  actions: ManageAction[],
): Promise<{ stopOrderId: string | null; targetOrderId: string | null } | null> {
  if (!client) return null;
  let stopOrderId = trade.stopOrderId;
  let targetOrderId = trade.targetOrderId;
  const positionId = trade.positionId;
  try {
    for (const action of actions) {
      if (action.type === "close_half") {
        await sendReduce(settings, client, symbol, trade, action.quantity, false, trade.partialIntentId ?? ulid());
      } else if (action.type === "close_rest" && action.quantity > 0) {
        await sendReduce(settings, client, symbol, trade, action.quantity, true, trade.nextTargetIntentId ?? ulid());
      } else if (action.type === "move_stop") {
        if (isExchangeId(stopOrderId)) await client.cancelOrder(stopOrderId);
        const created = await client.createOrders([
          buildProtective({
            accountId: client.accountId ?? "unset",
            asset: symbol.asset,
            side: trade.side,
            quantity: action.quantity,
            step: symbol.qtyStep,
            trigger: action.stop,
            priceDigits: symbol.priceDigits,
            intentId: trade.nextStopIntentId ?? ulid(),
            kind: "stop_market",
            positionId,
          }),
        ]);
        stopOrderId = created[0]?.orderId ?? stopOrderId;
      } else if (action.type === "resize_target") {
        if (isExchangeId(targetOrderId)) await client.cancelOrder(targetOrderId);
        const created = await client.createOrders([
          buildProtective({
            accountId: client.accountId ?? "unset",
            asset: symbol.asset,
            side: trade.side,
            quantity: action.quantity,
            step: symbol.qtyStep,
            trigger: trade.target,
            priceDigits: symbol.priceDigits,
            intentId: trade.nextTargetIntentId ?? ulid(),
            kind: "take_profit_market",
            positionId,
          }),
        ]);
        targetOrderId = created[0]?.orderId ?? targetOrderId;
      }
      console.log(`${trade.symbol} ${trade.side} | ${action.type}`);
    }
    return { stopOrderId, targetOrderId };
  } catch (err) {
    console.error(`${trade.symbol} management failed: ${err instanceof Error ? err.message : "order failed"}`);
    if (err instanceof ProprAPIError && (err.statusCode === 401 || err.statusCode === 403)) throw err;
    return null;
  }
}

async function sendReduce(
  settings: ProprSettings,
  client: ProprClient | null,
  symbol: ProprSymbol,
  trade: ProprTrade,
  quantity: number,
  closeAll: boolean,
  intentId: string,
): Promise<void> {
  if (settings.execution === "dry" || !client || !(quantity > 0)) return;
  await dispatchOrders(settings.execution, client, {
    orders: [
      buildReduce({
        accountId: client.accountId ?? "unset",
        asset: symbol.asset,
        side: trade.side,
        quantity,
        step: symbol.qtyStep,
        intentId,
        closeAll,
        positionId: trade.positionId,
      }),
    ],
  });
}

function pendingTrade(
  symbol: ProprSymbol,
  grade: "A+" | "A",
  side: ProprTrade["side"],
  planned: { entry: number; stop: number; target: number; r: number; quantity: number },
  riskUsd: number,
  key: string,
  openedAt: string,
  openedOn: string,
  level: string | null,
): ProprTrade {
  return {
    key,
    symbol: symbol.id,
    asset: symbol.asset,
    side,
    grade,
    entry: planned.entry,
    stop: planned.stop,
    r: planned.r,
    target: planned.target,
    quantity: planned.quantity,
    remaining: planned.quantity,
    riskUsd,
    openedAt,
    openedOn,
    status: "pending",
    partial: false,
    pnl: 0,
    lastBarTime: Date.parse(openedAt) - 15 * 60 * 1000,
    positionId: null,
    entryOrderId: null,
    stopOrderId: null,
    targetOrderId: null,
    groupId: ulid(),
    entryIntentId: ulid(),
    stopIntentId: ulid(),
    targetIntentId: ulid(),
    partialIntentId: null,
    nextStopIntentId: null,
    nextTargetIntentId: null,
    level,
  };
}

function markOpen(trade: ProprTrade, orders: ProprOrder[]): ProprTrade {
  const entry = orders.find((order) => order.intentId === trade.entryIntentId);
  const stop = orders.find((order) => order.intentId === trade.stopIntentId);
  const target = orders.find((order) => order.intentId === trade.targetIntentId);
  const positionId = orders.find((order) => order.positionId)?.positionId ?? trade.positionId;
  return {
    ...trade,
    status: "open",
    riskUsd: trade.riskUsd > 0 ? trade.riskUsd : riskFrom(trade),
    positionId,
    entryOrderId: entry?.orderId ?? trade.entryOrderId,
    stopOrderId: stop?.orderId ?? trade.stopOrderId,
    targetOrderId: target?.orderId ?? trade.targetOrderId,
  };
}

function riskFrom(trade: ProprTrade): number {
  return trade.quantity * Math.abs(trade.entry - trade.stop);
}

function fakeOrder(intentId: string, index: number): ProprOrder {
  const name = index === 0 ? "entry" : index === 1 ? "stop" : "target";
  return {
    orderId: `dry:${name}:${intentId}`,
    intentId,
    positionId: null,
    status: "dry",
    type: name,
    side: "",
    quantity: "",
    triggerPrice: null,
    reduceOnly: index !== 0,
  };
}

function replace(book: Book, trade: ProprTrade): Book {
  return { ...book, trades: book.trades.map((item) => (item.key === trade.key ? trade : item)) };
}

function dryEntry(trade: ProprTrade, symbol: ProprSymbol): string {
  return [
    "DRY RUN",
    trade.grade,
    trade.side.toUpperCase(),
    `${symbol.id} ${symbol.asset}`,
    `entry ${trade.entry}`,
    `stop ${trade.stop}`,
    `2R ${trade.target}`,
    `qty ${trade.quantity}`,
    "no order sent",
  ].join(" | ");
}

function dryAction(trade: ProprTrade, action: ManageAction): string {
  if (action.type === "close_half") return `DRY RUN | ${trade.symbol} ${trade.side} | close half ${action.quantity} | no order sent`;
  if (action.type === "move_stop") return `DRY RUN | ${trade.symbol} ${trade.side} | stop to ${action.stop} | no order sent`;
  if (action.type === "resize_target") return `DRY RUN | ${trade.symbol} ${trade.side} | target qty ${action.quantity} | no order sent`;
  return `DRY RUN | ${trade.symbol} ${trade.side} | ${action.outcome} | no order sent`;
}

async function loadPack(symbol: ProprSymbol): Promise<Pack> {
  try {
    const [daily, h1, m15] = await Promise.all([
      fetchBars(symbol.yahoo, "1d", "2y"),
      fetchBars(symbol.yahoo, "1h", "60d"),
      fetchBars(symbol.yahoo, "15m", "5d"),
    ]);
    if (daily.length < 50 || h1.length < 50) {
      return { ok: false, symbol, error: `short history daily=${daily.length} h1=${h1.length}` };
    }
    return { ok: true, symbol, daily, h1, h4: resample4h(h1), m15 };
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
