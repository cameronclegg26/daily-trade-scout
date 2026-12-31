import assert from "node:assert/strict";
import test from "node:test";
import { evaluateSignal, liveRatio, mapPrice, type MappedLevels } from "./signals.js";
import { markPaperTrade, openPaperTrade } from "./paper.js";
import { formatReport, summarizeTrades } from "./report.js";

function base(overrides: Partial<MappedLevels> = {}): MappedLevels {
  return {
    price: 100,
    vwap: 99,
    zScore: 0.2,
    pdh: 101,
    pdl: 97,
    vah: 100.8,
    val: 97.2,
    callWall: 100.1,
    putWall: 97.1,
    flip: 99.5,
    regime: "POSITIVE_GAMMA",
    asiaHigh: 100.5,
    asiaLow: 98,
    londonHigh: 100.4,
    londonLow: 98.2,
    nyHigh: 100.3,
    nyLow: 98.4,
    or15High: 100.2,
    or15Low: 98.6,
    ...overrides,
  };
}

test("live ratio maps a QQQ strike onto the NAS100 perp", () => {
  assert.equal(liveRatio(20_000, 500), 40);
  assert.equal(mapPrice(510, 40), 20_400);
});

test("positive gamma fades a call-wall rejection back toward VWAP", () => {
  const signal = evaluateSignal(base({ price: 100.1, vwap: 99, zScore: 1.6, regime: "POSITIVE_GAMMA" }), 1, 1);
  assert.ok(signal);
  assert.equal(signal?.side, "short");
  assert.ok((signal?.target ?? 0) < (signal?.entry ?? 0));
  assert.equal(Number(((signal!.entry - signal!.target) / signal!.r).toFixed(5)), 3);
});

test("positive gamma needs stretch or proximity", () => {
  const signal = evaluateSignal(base({ price: 99.4, vwap: 99, zScore: 0.2, callWall: 102, pdh: 102, vah: 102 }), 1, 1);
  assert.equal(signal, null);
});

test("negative gamma only continues with VWAP and enough ATR", () => {
  const quiet = evaluateSignal(
    base({ regime: "NEGATIVE_GAMMA", price: 101, vwap: 99, pdh: 100.5, or15High: 100.4 }),
    0.5,
    1,
  );
  assert.equal(quiet, null);
  const go = evaluateSignal(
    base({ regime: "NEGATIVE_GAMMA", price: 101, vwap: 99, pdh: 100.5, or15High: 100.4 }),
    1,
    1,
  );
  assert.equal(go?.side, "long");
});

test("paper simulator fills the 3R target and prefers the stop when both print", () => {
  const trade = openPaperTrade({
    symbol: "NAS100-PERP",
    side: "long",
    entry: 100,
    stop: 99,
    target: 103,
    size: 1,
    r: 1,
    openedAt: 1,
    openedOn: "2026-12-30",
    reason: "fixture",
  });
  const win = markPaperTrade(trade, { high: 103.2, low: 99.5, close: 103, time: 2 });
  assert.equal(win.status, "win");
  assert.equal(win.rMultiple, 3);
  const stopped = markPaperTrade(trade, { high: 103.2, low: 98.9, close: 100, time: 3 });
  assert.equal(stopped.status, "loss");
  assert.equal(stopped.rMultiple, -1);
});

test("report summarises win rate, expectancy, profit factor, and drawdown", () => {
  const report = summarizeTrades([
    { rMultiple: 3, status: "win" },
    { rMultiple: -1, status: "loss" },
    { rMultiple: -1, status: "loss" },
  ]);
  assert.equal(report.trades, 3);
  assert.equal(report.wins, 1);
  assert.ok(Math.abs((report.expectancyR ?? 0) - 1 / 3) < 1e-9);
  assert.equal(report.profitFactor, 1.5);
  assert.ok(report.maxDrawdownR <= 0);
  assert.match(formatReport("paper", report), /trades 3/);
});
