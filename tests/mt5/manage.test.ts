import assert from "node:assert/strict";
import test from "node:test";
import { applyBars, manageTrade, tightenStop, type Mt5Trade } from "../../mt5/risk.js";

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

test("1R closes 50% and moves the stop to breakeven, and a stop is never widened", () => {
  const first = manageTrade(trade(), 1.11, 1.095);
  assert.equal(first.trade.partial, true);
  assert.equal(first.trade.status, "open");
  assert.equal(first.trade.stop, 1.1);
  assert.equal(first.trade.remaining, 1.25);
  assert.deepEqual(first.actions[0], { type: "close_half", lots: 1.25 });
  const moved = first.actions.find((action) => action.type === "move_stop");
  assert.deepEqual(moved, { type: "move_stop", stop: 1.1, lots: 1.25 });

  const scratch = manageTrade(first.trade, 1.105, 1.1);
  assert.equal(scratch.trade.status, "scratch");
  assert.equal(scratch.trade.pnl, 125);

  const stayed = applyBars(first.trade, [{ time: 1, high: 1.112, low: 1.101 }]);
  assert.equal(stayed.trade.status, "open");
  assert.equal(stayed.trade.stop, 1.1);

  assert.equal(tightenStop("long", 1.1, 1.09), 1.1);
  assert.equal(tightenStop("long", 1.09, 1.1), 1.1);
  assert.equal(tightenStop("short", 1.1, 1.11), 1.1);
  assert.equal(tightenStop("short", 1.11, 1.1), 1.1);

  const short = manageTrade(trade({ side: "short", stop: 1.11, target: 1.08 }), 1.105, 1.09);
  assert.equal(short.trade.partial, true);
  assert.equal(short.trade.stop, 1.1);
  assert.ok(short.trade.stop < 1.11);

  const sameBar = manageTrade(trade(), 1.11, 1.09);
  assert.equal(sameBar.trade.status, "loss");
  assert.equal(sameBar.trade.partial, false);
});

test("2R target after the partial is a 1.5R win", () => {
  const partial = manageTrade(trade(), 1.11, 1.095);
  const win = manageTrade(partial.trade, 1.12, 1.101);
  assert.equal(win.trade.status, "win");
  assert.equal(win.trade.pnl, 375);
});
