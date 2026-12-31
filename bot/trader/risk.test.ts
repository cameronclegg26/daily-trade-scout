import assert from "node:assert/strict";
import test from "node:test";
import { londonClock } from "../../scanner/clock.js";
import { clampRiskPct, applyClose, canOpen, dailyLossUsd, emptyDay, neverWidenStop, sizePosition } from "./risk.js";
import { holidayBlock } from "./holidays.js";
import { entryWindowBlock } from "./window.js";
import { loadTraderConfig, MAX_RISK_PCT } from "./config.js";

test("position size uses stop distance and stays inside the 5x cap", () => {
  const sized = sizePosition({ equity: 10_000, entry: 20_000, stop: 19_800, riskPct: 0.0025, sizeDecimals: 4 });
  assert.equal(sized.ok, true);
  assert.equal(sized.riskUsd, 25);
  assert.equal(sized.size, 0.125);
  const capped = sizePosition({ equity: 1_000, entry: 20_000, stop: 19_999, riskPct: 0.005, sizeDecimals: 4 });
  assert.equal(capped.ok, true);
  assert.ok(capped.leverage <= 5 + 1e-9);
});

test("risk percent cannot be configured above 0.5 percent", () => {
  assert.equal(clampRiskPct(0.02), MAX_RISK_PCT);
  const prev = process.env.RISK_PCT;
  process.env.RISK_PCT = "0.02";
  assert.equal(loadTraderConfig([]).riskPct, MAX_RISK_PCT);
  if (prev === undefined) delete process.env.RISK_PCT;
  else process.env.RISK_PCT = prev;
});

test("first-day dollar cap shrinks risk without raising the percent cap", () => {
  const sized = sizePosition({
    equity: 20_000,
    entry: 20_000,
    stop: 19_800,
    riskPct: 0.0025,
    firstDayCapUsd: 10,
    sizeDecimals: 4,
  });
  assert.equal(sized.ok, true);
  assert.ok(sized.riskUsd <= 10 + 1e-9);
});

test("daily stop trips at -2R, two losses, or +3R", () => {
  let day = emptyDay("2026-12-30");
  day = applyClose(day, -1);
  assert.equal(day.halted, false);
  day = applyClose(day, -1);
  assert.equal(day.halted, true);
  assert.match(day.haltReason ?? "", /2/);
  let target = emptyDay("2026-12-30");
  target = applyClose(target, 3);
  assert.equal(target.halted, true);
  assert.match(target.haltReason ?? "", /\+3R/);
});

test("max one position per symbol and two total", () => {
  assert.equal(canOpen([], "NAS100-PERP").ok, true);
  assert.equal(canOpen([{ symbol: "NAS100-PERP", side: "long" }], "NAS100-PERP").ok, false);
  assert.equal(
    canOpen(
      [
        { symbol: "NAS100-PERP", side: "long" },
        { symbol: "SP500-PERP", side: "short" },
      ],
      "NAS100-PERP",
    ).ok,
    false,
  );
});

test("stops never widen", () => {
  assert.equal(neverWidenStop("long", 100, 99), 100);
  assert.equal(neverWidenStop("long", 100, 101), 101);
  assert.equal(neverWidenStop("short", 100, 101), 100);
  assert.equal(neverWidenStop("short", 100, 99), 99);
});

test("entry window is 15:15 to 20:30 UK and holidays block", () => {
  assert.equal(entryWindowBlock(new Date("2026-12-30T15:00:00Z")), "before 15:15 UK");
  assert.equal(entryWindowBlock(new Date("2026-12-30T15:15:00Z")), null);
  assert.equal(entryWindowBlock(new Date("2026-12-30T20:30:00Z")), null);
  assert.equal(entryWindowBlock(new Date("2026-12-30T20:31:00Z")), "after 20:30 UK");
  assert.match(holidayBlock(new Date("2026-12-25T16:00:00Z")) ?? "", /holiday/);
  assert.match(holidayBlock(new Date("2026-12-24T19:00:00Z")) ?? "", /early-close/);
  assert.equal(londonClock(new Date("2026-12-30T15:15:00Z")).label, "15:15");
});

test("daily loss dollars are two times the per-trade risk", () => {
  assert.equal(dailyLossUsd(10_000, 0.0025), 50);
});
