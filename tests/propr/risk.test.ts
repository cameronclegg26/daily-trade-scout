import assert from "node:assert/strict";
import test from "node:test";
import { londonClock } from "../../scanner/clock.js";
import {
  WATCH_ONLY,
  applyBars,
  applyManagement,
  emptyBook,
  entryConflict,
  entryGate,
  halfQuantity,
  manageTrade,
  planEntry,
  resolveLimits,
  riskBlock,
  rollBook,
  sizeForRisk,
  tightenStop,
  type ProprTrade,
} from "../../propr/risk.js";

function trade(overrides: Partial<ProprTrade> = {}): ProprTrade {
  return {
    key: "k",
    symbol: "BTC",
    asset: "BTC",
    side: "long",
    grade: "A",
    entry: 100,
    stop: 90,
    r: 10,
    target: 120,
    quantity: 2,
    remaining: 2,
    riskUsd: 25,
    openedAt: "2026-12-18T15:16:00.000Z",
    openedOn: "2026-12-18",
    status: "open",
    partial: false,
    pnl: 0,
    lastBarTime: 0,
    positionId: null,
    entryOrderId: "urn:prp-order:entry",
    stopOrderId: "urn:prp-order:stop",
    targetOrderId: "urn:prp-order:target",
    groupId: "group",
    entryIntentId: "entry",
    stopIntentId: "stop",
    targetIntentId: "target",
    partialIntentId: null,
    nextStopIntentId: null,
    nextTargetIntentId: null,
    level: "PDH",
    ...overrides,
  };
}

test("$25 and $50 presets, 1% ceiling, and rounded size", () => {
  const five = resolveLimits("5k", undefined);
  const ten = resolveLimits("10k", undefined);
  assert.equal(five.riskUsd, 25);
  assert.equal(five.dailyLossCapUsd, 50);
  assert.equal(five.maxOpenRiskUsd, 75);
  assert.equal(five.maxRiskUsd, 50);
  assert.equal(ten.riskUsd, 50);
  assert.equal(ten.dailyLossCapUsd, 100);
  assert.equal(ten.maxOpenRiskUsd, 150);
  assert.equal(ten.maxRiskUsd, 100);

  assert.equal(sizeForRisk(25, 110, 100, 0.01, 0.01, 50), 2.5);
  assert.equal(sizeForRisk(50, 110, 100, 0.01, 0.01, 100), 5);
  assert.equal(planEntry({
    side: "long",
    entry: 110,
    stop: 100,
    riskUsd: 25,
    ceilingUsd: 50,
    step: 0.01,
    minQty: 0.01,
    priceDigits: 2,
  })?.target, 130);

  assert.equal(resolveLimits("5k", "50").riskUsd, 50);
  assert.equal(resolveLimits("10k", "100").riskUsd, 100);
  assert.throws(() => resolveLimits("5k", "50.01"), /1% ceiling/);
  assert.throws(() => resolveLimits("10k", "100.01"), /1% ceiling/);
  assert.throws(() => resolveLimits("5k", "0"), /positive/);
  assert.equal(sizeForRisk(51, 110, 100, 0.01, 0.01, 50), null);

  const rounded = sizeForRisk(25, 103, 100, 0.01, 0.01, 50);
  assert.equal(rounded, 8.33);
  assert.ok(rounded != null && rounded * 3 <= 25);
  assert.equal(sizeForRisk(25, 100_000, 10_000, 0.001, 0.001, 50), null);
});

test("no entries before 15:15 Europe/London", () => {
  const tooEarly = londonClock(new Date("2026-12-18T15:14:00Z"));
  const open = londonClock(new Date("2026-12-18T15:15:00Z"));
  assert.equal(tooEarly.label, "15:14");
  assert.equal(open.label, "15:15");
  assert.equal(entryGate(tooEarly), WATCH_ONLY);
  assert.equal(entryGate(open), null);

  const bstEarly = londonClock(new Date("2026-07-15T14:14:00Z"));
  const bstOpen = londonClock(new Date("2026-07-15T14:15:00Z"));
  assert.equal(bstEarly.label, "15:14");
  assert.equal(bstOpen.label, "15:15");
  assert.equal(entryGate(bstEarly), WATCH_ONLY);
  assert.equal(entryGate(bstOpen), null);
});

test("two London-day losses and the daily loss cap block new entries", () => {
  const limits = resolveLimits("5k", undefined);
  let book = { ...emptyBook("2026-12-18"), trades: [trade()] };
  const first = manageTrade(book.trades[0]!, 100, 90, 1, 1);
  assert.equal(first.trade.status, "loss");
  assert.equal(first.trade.partial, false);
  assert.equal(first.trade.pnl, -25);
  book = applyManagement(book, book.trades[0]!, first.trade);
  assert.equal(book.losses, 1);
  assert.equal(book.dayPnl, -25);
  assert.equal(riskBlock(book, limits), null);

  const second = trade({ key: "k2" });
  book = { ...book, trades: [...book.trades, second] };
  const stopped = manageTrade(second, 110, 90, 1, 1);
  book = applyManagement(book, second, stopped.trade);
  assert.equal(book.losses, 2);
  assert.match(riskBlock(book, limits) ?? "", /2 losses/);

  const capped = { ...emptyBook("2026-12-18"), dayPnl: -50, losses: 0, trades: [] };
  assert.match(riskBlock(capped, limits) ?? "", /daily loss cap 50/);
  assert.equal(riskBlock({ ...capped, dayPnl: -49.99 }, limits), null);

  const friday = londonClock(new Date("2026-12-18T16:00:00Z")).date;
  const saturday = londonClock(new Date("2026-12-19T16:00:00Z")).date;
  const rolled = rollBook({ ...book, date: friday }, saturday);
  assert.equal(rolled.losses, 0);
  assert.equal(rolled.dayPnl, 0);
  assert.notEqual(friday, saturday);
});

test("1R closes half and moves the stop to entry, and a stop is never widened", () => {
  const first = manageTrade(trade(), 110, 96, 1, 1);
  assert.equal(first.trade.partial, true);
  assert.equal(first.trade.status, "open");
  assert.equal(first.trade.stop, 100);
  assert.equal(first.trade.remaining, 1);
  assert.deepEqual(first.actions[0], { type: "close_half", quantity: 1 });
  const moved = first.actions.find((action) => action.type === "move_stop");
  assert.deepEqual(moved, { type: "move_stop", stop: 100, quantity: 1 });
  assert.equal(halfQuantity(2, 1, 1), 1);

  const scratch = manageTrade(first.trade, 105, 100, 1, 1);
  assert.equal(scratch.trade.status, "scratch");
  assert.equal(scratch.trade.pnl, 12.5);

  const stayed = applyBars(
    first.trade,
    [{ time: first.trade.lastBarTime + 1, high: 112, low: 101 }],
    1,
    1,
  );
  assert.equal(stayed.trade.status, "open");
  assert.equal(stayed.trade.stop, 100);

  assert.equal(tightenStop("long", 100, 90), 100);
  assert.equal(tightenStop("long", 90, 100), 100);
  assert.equal(tightenStop("short", 100, 110), 100);
  assert.equal(tightenStop("short", 110, 100), 100);

  const short = manageTrade(trade({ side: "short", stop: 110, target: 80, riskUsd: 50 }), 105, 90, 1, 1);
  assert.equal(short.trade.partial, true);
  assert.equal(short.trade.stop, 100);
  assert.ok(short.trade.stop < 110);

  const sameBar = manageTrade(trade(), 110, 90, 1, 1);
  assert.equal(sameBar.trade.status, "loss");
  assert.equal(sameBar.trade.partial, false);
});

test("one direction per symbol per London day, and open risk cap", () => {
  const limits = resolveLimits("5k", undefined);
  const used = {
    ...emptyBook("2026-12-18"),
    trades: [trade({ status: "loss", pnl: -25 })],
  };
  assert.match(entryConflict(used, "BTC", "short") ?? "", /other direction/);
  assert.equal(entryConflict(used, "BTC", "long"), null);
  assert.equal(entryConflict(used, "ETH", "short"), null);

  const two = { ...emptyBook("2026-12-18"), trades: [trade(), trade({ key: "b" })] };
  assert.equal(riskBlock(two, limits), null);
  const three = { ...two, trades: [...two.trades, trade({ key: "c" })] };
  assert.match(riskBlock(three, limits) ?? "", /open risk would pass 75/);
});
