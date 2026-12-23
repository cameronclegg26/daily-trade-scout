import assert from "node:assert/strict";
import test from "node:test";
import { londonClock } from "../../scanner/clock.js";
import {
  DEFAULT_LIMITS,
  WATCH_ONLY,
  applyManagement,
  emptyBook,
  entryConflict,
  entryGate,
  manageTrade,
  riskBlock,
  rollBook,
  type Mt5Trade,
} from "../../mt5/risk.js";

function trade(overrides: Partial<Mt5Trade> = {}): Mt5Trade {
  return {
    key: "k",
    symbol: "EURUSD",
    brokerSymbol: "EURUSD",
    side: "long",
    grade: "A",
    entry: 1.1,
    stop: 1.09,
    r: 0.01,
    target: 1.12,
    lots: 2.5,
    remaining: 2.5,
    riskUsd: 250,
    openedAt: "2026-12-18T15:16:00.000Z",
    openedOn: "2026-12-18",
    status: "open",
    partial: false,
    pnl: 0,
    lastBarTime: 0,
    ticket: 1,
    volumeStep: 0.01,
    volumeMin: 0.01,
    level: "PDH",
    ...overrides,
  };
}

test("$50K profile is $250 risk, $500 daily cap, $750 open risk, 2 losses", () => {
  assert.equal(DEFAULT_LIMITS.riskUsd, 250);
  assert.equal(DEFAULT_LIMITS.dailyLossCapUsd, 500);
  assert.equal(DEFAULT_LIMITS.maxOpenRiskUsd, 750);
  assert.equal(DEFAULT_LIMITS.maxDayLosses, 2);
});

test("no entries before 15:15 Europe/London", () => {
  const tooEarly = londonClock(new Date("2026-12-18T15:14:00Z"));
  const open = londonClock(new Date("2026-12-18T15:15:00Z"));
  assert.equal(tooEarly.label, "15:14");
  assert.equal(open.label, "15:15");
  assert.equal(entryGate(tooEarly, false), WATCH_ONLY);
  assert.equal(entryGate(open, false), null);

  const bstEarly = londonClock(new Date("2026-07-15T14:14:00Z"));
  const bstOpen = londonClock(new Date("2026-07-15T14:15:00Z"));
  assert.equal(bstEarly.label, "15:14");
  assert.equal(bstOpen.label, "15:15");
  assert.equal(entryGate(bstEarly, false), WATCH_ONLY);
  assert.equal(entryGate(bstOpen, false), null);
});

test("two London-day losses and the $500 daily loss cap block new entries", () => {
  let book = { ...emptyBook("2026-12-18"), trades: [trade()] };
  const first = manageTrade(book.trades[0]!, 1.1, 1.09);
  assert.equal(first.trade.status, "loss");
  assert.equal(first.trade.pnl, -250);
  book = applyManagement(book, book.trades[0]!, first.trade);
  assert.equal(book.losses, 1);
  assert.equal(book.dayPnl, -250);
  assert.equal(riskBlock(book), null);

  const second = trade({ key: "k2", symbol: "GBPUSD" });
  book = { ...book, trades: [...book.trades, second] };
  const stopped = manageTrade(second, 1.11, 1.09);
  book = applyManagement(book, second, stopped.trade);
  assert.equal(book.losses, 2);
  assert.match(riskBlock(book) ?? "", /2 losses/);

  const capped = { ...emptyBook("2026-12-18"), dayPnl: -500, losses: 0, trades: [] };
  assert.match(riskBlock(capped) ?? "", /daily loss cap 500/);
  assert.equal(riskBlock({ ...capped, dayPnl: -499.99 }), null);

  const friday = londonClock(new Date("2026-12-18T16:00:00Z")).date;
  const saturday = londonClock(new Date("2026-12-19T16:00:00Z")).date;
  const rolled = rollBook({ ...book, date: friday }, saturday);
  assert.equal(rolled.losses, 0);
  assert.equal(rolled.dayPnl, 0);
  assert.notEqual(friday, saturday);
});

test("one direction per symbol per London day, and $750 open risk cap", () => {
  const used = {
    ...emptyBook("2026-12-18"),
    trades: [trade({ status: "loss", pnl: -250 })],
  };
  assert.match(entryConflict(used, "EURUSD", "short") ?? "", /other direction/);
  assert.equal(entryConflict(used, "EURUSD", "long"), null);
  assert.equal(entryConflict(used, "GBPUSD", "short"), null);

  const two = { ...emptyBook("2026-12-18"), trades: [trade(), trade({ key: "b", symbol: "GBPUSD" })] };
  assert.equal(riskBlock(two), null);
  const three = { ...two, trades: [...two.trades, trade({ key: "c", symbol: "GOLD" })] };
  assert.match(riskBlock(three) ?? "", /open risk would pass 750/);
});
