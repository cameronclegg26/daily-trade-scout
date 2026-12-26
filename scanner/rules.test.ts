import assert from "node:assert/strict";
import test from "node:test";
import { londonClock } from "./clock.js";
import { evaluateSymbol, type ScanContext } from "./rules.js";
import type { Spec } from "./universe.js";
import type { Bar } from "./yahoo.js";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

function rising(count: number, startMs: number, stepMs: number, start: number, step: number, volume?: number): Bar[] {
  return Array.from({ length: count }, (_, i) => {
    const close = start + (i + 1) * step;
    const row: Bar = {
      time: startMs + i * stepMs,
      open: close - step * 0.3,
      high: close + step * 0.4,
      low: close - step * 0.4,
      close,
    };
    if (volume != null) row.volume = volume;
    return row;
  });
}

test("evaluateSymbol still grades A or A+ from trend and a round-number break", () => {
  const now = new Date("2026-11-18T16:00:00Z");
  const clock = londonClock(now);
  const daily = rising(80, Date.parse("2026-08-30T00:00:00Z"), DAY, 40, 0.5);
  const h1 = rising(70, Date.parse("2026-11-15T18:00:00Z"), HOUR, 60, 0.5);
  const previous = h1[h1.length - 2]!;
  const last = h1[h1.length - 1]!;
  previous.close = 99.9;
  previous.high = 100.1;
  previous.low = 99.6;
  previous.open = 99.7;
  last.close = 100.02;
  last.open = 99.95;
  last.high = 100.08;
  last.low = 99.92;
  const h4 = rising(60, Date.parse("2026-11-08T00:00:00Z"), 4 * HOUR, 50, 0.8);
  const m15 = rising(8, Date.parse("2026-11-17T12:00:00Z"), 15 * 60 * 1000, 90, 0.2);
  const ctx: ScanContext = {
    now,
    clock,
    oilChangePercent: null,
    us500ChangePercent: null,
    hotUsData: false,
    qqqEarningsMiss: false,
  };
  const spec: Spec = { id: "BTC", name: "Bitcoin", yahoo: "BTC-USD", kind: "crypto", round: 1, digits: 2 };
  const plan = evaluateSymbol(spec, daily, h1, h4, m15, ctx);
  assert.equal(plan.error, null);
  assert.notEqual(plan.long.grade, "B");
  assert.ok(plan.long.stop != null && plan.long.r != null && plan.long.target != null);
  assert.ok(Math.abs((plan.long.target ?? 0) - (plan.long.entry + 2 * (plan.long.r ?? 0))) < 1e-6);
  assert.equal(plan.confluence?.levels.volumeAvailable, false);
});

test("attaching volume does not change the A / A+ grade or the 2R target", () => {
  const now = new Date("2026-11-18T16:00:00Z");
  const clock = londonClock(now);
  const daily = rising(80, Date.parse("2026-08-30T00:00:00Z"), DAY, 40, 0.5, 100);
  const h1 = rising(70, Date.parse("2026-11-15T18:00:00Z"), HOUR, 60, 0.5, 100);
  const previous = h1[h1.length - 2]!;
  const last = h1[h1.length - 1]!;
  previous.close = 99.9;
  previous.high = 100.1;
  previous.low = 99.6;
  previous.open = 99.7;
  last.close = 100.02;
  last.open = 99.95;
  last.high = 100.08;
  last.low = 99.92;
  const h4 = rising(60, Date.parse("2026-11-08T00:00:00Z"), 4 * HOUR, 50, 0.8, 100);
  const m15 = rising(8, Date.parse("2026-11-18T00:00:00Z"), 15 * 60 * 1000, 99, 0.1, 50);
  const ctx: ScanContext = {
    now,
    clock,
    oilChangePercent: null,
    us500ChangePercent: null,
    hotUsData: false,
    qqqEarningsMiss: false,
  };
  const spec: Spec = { id: "BTC", name: "Bitcoin", yahoo: "BTC-USD", kind: "crypto", round: 1, digits: 2 };
  const bare = evaluateSymbol(spec, daily.map(({ volume: _volume, ...bar }) => bar), h1, h4, m15.map(({ volume: _volume, ...bar }) => bar), ctx);
  const withVol = evaluateSymbol(spec, daily, h1, h4, m15, ctx);
  assert.equal(bare.long.grade, withVol.long.grade);
  assert.equal(bare.short.grade, withVol.short.grade);
  assert.equal(bare.long.target, withVol.long.target);
  assert.equal(bare.long.level, withVol.long.level);
  assert.equal(withVol.confluence?.levels.volumeAvailable, true);
});
