import assert from "node:assert/strict";
import test from "node:test";
import { halfLots, lotsForRisk, lossPerLot, plannedRiskUsd, roundDownToStep, type SymbolTradeInfo } from "../../mt5/sizing.js";

const eurusd: SymbolTradeInfo = {
  trade_tick_value: 1,
  trade_tick_value_loss: 1,
  trade_tick_size: 0.00001,
  volume_min: 0.01,
  volume_max: 100,
  volume_step: 0.01,
};

const gold: SymbolTradeInfo = {
  trade_tick_value: 1,
  trade_tick_size: 0.01,
  volume_min: 0.01,
  volume_max: 50,
  volume_step: 0.01,
};

test("EURUSD $250 risk uses tick value and rounds lots down", () => {
  const stop = 0.001; // 10 pips
  assert.equal(lossPerLot(stop, eurusd), 100);
  const lots = lotsForRisk(250, stop, eurusd);
  assert.equal(lots, 2.5);
  assert.equal(plannedRiskUsd(lots!, stop, eurusd), 250);

  const awkward = lotsForRisk(250, 0.0013, eurusd);
  assert.ok(awkward != null);
  assert.ok(awkward * (lossPerLot(0.0013, eurusd) ?? 0) <= 250 + 1e-8);
  assert.equal(awkward, roundDownToStep(250 / (lossPerLot(0.0013, eurusd) ?? 1), 0.01));
});

test("gold lots never risk more than $250 after rounding down", () => {
  const stop = 8.37;
  const lots = lotsForRisk(250, stop, gold);
  assert.ok(lots != null);
  const risk = plannedRiskUsd(lots, stop, gold);
  assert.ok(risk != null && risk <= 250 + 1e-8);
  const bumped = roundDownToStep(lots + gold.volume_step, gold.volume_step);
  const bumpedRisk = plannedRiskUsd(bumped, stop, gold);
  assert.ok(bumpedRisk != null && bumpedRisk > 250);
});

test("size below volume_min is refused so the runner cannot overshoot $250", () => {
  const tiny: SymbolTradeInfo = { ...eurusd, volume_min: 1, volume_step: 1 };
  assert.equal(lotsForRisk(250, 0.01, tiny), null);
});

test("half close respects volume_min and volume_step", () => {
  assert.equal(halfLots(2.5, 0.01, 0.01), 1.25);
  assert.equal(halfLots(0.01, 0.01, 0.01), null);
  assert.equal(halfLots(0.03, 0.01, 0.01), 0.01);
});

test("loss tick value is used when it is larger than trade_tick_value", () => {
  const info: SymbolTradeInfo = { ...eurusd, trade_tick_value: 1, trade_tick_value_loss: 1.2 };
  assert.equal(lossPerLot(0.001, info), 120);
  assert.equal(lotsForRisk(250, 0.001, info), 2.08);
});
