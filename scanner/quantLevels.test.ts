import assert from "node:assert/strict";
import test from "node:test";
import { londonClock } from "./clock.js";
import {
  activeNySessionDate,
  computeQuantLevels,
  detectSweeps,
  nyClock,
  nySessionExtreme,
  openingRangeBarsAvailable,
  proximityTo,
  sessionVwap,
  volumeAvailable,
  volumeProfile,
  vwapZScore,
} from "./quantLevels.js";
import type { Bar } from "./yahoo.js";

function bar(time: string, o: number, h: number, l: number, c: number, volume?: number): Bar {
  const row: Bar = { time: Date.parse(time), open: o, high: h, low: l, close: c };
  if (volume != null) row.volume = volume;
  return row;
}

test("session VWAP is volume-weighted typical price with 1 and 2 sigma bands", () => {
  const bars = [
    bar("2026-12-23T08:00:00Z", 10, 12, 10, 11, 1),
    bar("2026-12-23T08:15:00Z", 11, 13, 11, 12, 3),
  ];
  const vwap = sessionVwap(bars);
  const tp1 = (12 + 10 + 11) / 3;
  const tp2 = (13 + 11 + 12) / 3;
  const expected = (tp1 * 1 + tp2 * 3) / 4;
  const variance = (1 * (tp1 - expected) ** 2 + 3 * (tp2 - expected) ** 2) / 4;
  const sigma = Math.sqrt(variance);
  assert.equal(vwap.volumeAvailable, true);
  assert.ok(vwap.vwap != null && Math.abs(vwap.vwap - expected) < 1e-12);
  assert.ok(vwap.sigma != null && Math.abs(vwap.sigma - sigma) < 1e-12);
  assert.ok(vwap.upper1 != null && Math.abs(vwap.upper1 - (expected + sigma)) < 1e-12);
  assert.ok(vwap.lower2 != null && Math.abs(vwap.lower2 - (expected - 2 * sigma)) < 1e-12);
});

test("missing or zero Yahoo volume still yields an unweighted VWAP and a volume flag", () => {
  const missing = [bar("2026-12-23T08:00:00Z", 10, 10, 10, 10), bar("2026-12-23T08:15:00Z", 12, 12, 12, 12)];
  const zeros = missing.map((row) => ({ ...row, volume: 0 }));
  assert.equal(volumeAvailable(missing), false);
  assert.equal(volumeAvailable(zeros), false);
  const a = sessionVwap(missing);
  const b = sessionVwap(zeros);
  assert.equal(a.volumeAvailable, false);
  assert.equal(b.volumeAvailable, false);
  assert.equal(a.vwap, 11);
  assert.equal(b.vwap, 11);
  assert.ok(a.sigma != null && a.sigma > 0);
});

test("volume profile finds POC and a 70 percent value area", () => {
  const bars = [
    bar("2026-12-23T08:00:00Z", 10, 10.2, 9.8, 10, 10),
    bar("2026-12-23T08:15:00Z", 10, 10.2, 9.8, 10, 50),
    bar("2026-12-23T08:30:00Z", 12, 12.2, 11.8, 12, 10),
    bar("2026-12-23T08:45:00Z", 11, 11.2, 10.8, 11, 20),
  ];
  const profile = volumeProfile(bars, 24);
  assert.equal(profile.volumeAvailable, true);
  assert.ok(profile.poc != null && profile.poc > 9.7 && profile.poc < 10.4);
  assert.ok(profile.val != null && profile.vah != null);
  assert.ok(profile.val <= profile.poc && profile.poc <= profile.vah);
  assert.ok(profile.totalVolume > 80);
});

test("volume profile flags unavailable volume instead of throwing", () => {
  const bars = [bar("2026-12-23T08:00:00Z", 10, 11, 9, 10, 0), bar("2026-12-23T08:15:00Z", 10, 11, 9, 10)];
  const profile = volumeProfile(bars);
  assert.equal(profile.volumeAvailable, false);
  assert.equal(profile.poc, null);
  assert.equal(profile.vah, null);
  assert.equal(profile.val, null);
});

test("z-score is distance from VWAP in session standard deviations", () => {
  const vwap = sessionVwap([
    bar("2026-12-23T08:00:00Z", 10, 10, 10, 10, 1),
    bar("2026-12-23T08:15:00Z", 12, 12, 12, 12, 1),
  ]);
  assert.ok(vwap.vwap != null && vwap.sigma != null);
  const z = vwapZScore(vwap.vwap + vwap.sigma, vwap);
  assert.ok(z != null && Math.abs(z - 1) < 1e-12);
  assert.equal(vwapZScore(vwap.vwap, { ...vwap, sigma: 0 }), 0);
});

test("computeQuantLevels reports PDH Asia London proximity and a PDH sweep", () => {
  const clock = londonClock(new Date("2026-12-23T15:00:00Z"));
  const daily = [
    bar("2026-12-21T00:00:00Z", 100, 110, 90, 105, 1000),
    bar("2026-12-22T00:00:00Z", 105, 120, 100, 118, 1000),
    bar("2026-12-23T00:00:00Z", 118, 119, 117, 118, 1000),
  ];
  const intraday = [
    bar("2026-12-23T01:00:00Z", 118, 119, 116, 117, 10),
    bar("2026-12-23T07:45:00Z", 117, 118, 115, 116, 10),
    bar("2026-12-23T09:00:00Z", 116, 121.5, 116, 119, 20),
    bar("2026-12-23T14:45:00Z", 119, 119.5, 118, 118.5, 20),
  ];
  const levels = computeQuantLevels({ daily, intraday, clock, price: 118.5 });
  assert.equal(levels.pdh, 120);
  assert.equal(levels.pdl, 100);
  assert.equal(levels.asiaHigh, 119);
  assert.equal(levels.asiaLow, 115);
  assert.equal(levels.londonHigh, 121.5);
  assert.ok(levels.vwap.vwap != null);
  assert.equal(levels.volumeAvailable, true);
  assert.ok(levels.nearest != null);
  const sweeps = detectSweeps(intraday, 118.5, {
    pdh: 120,
    pdl: 100,
    asiaHigh: 119,
    asiaLow: 115,
    londonHigh: 121.5,
    londonLow: 116,
  });
  assert.equal(sweeps.find((flag) => flag.name === "PDH")?.swept, true);
  const near = proximityTo(118.5, [
    { name: "PDH", price: 120 },
    { name: "PDL", price: 100 },
  ]);
  assert.equal(near[0]?.name, "PDH");
});

test("NY session high and low follow America/New_York across winter and summer", () => {
  assert.equal(nyClock(Date.parse("2026-12-23T14:30:00Z")).minutes, 9 * 60 + 30);
  assert.equal(nyClock(Date.parse("2026-07-15T13:30:00Z")).minutes, 9 * 60 + 30);
  const winter = [
    bar("2026-12-23T14:15:00Z", 10, 11, 9, 10),
    bar("2026-12-23T14:30:00Z", 10, 12, 9.5, 11),
    bar("2026-12-23T15:00:00Z", 11, 13, 10, 12),
    bar("2026-12-23T21:00:00Z", 12, 14, 11, 13),
  ];
  const summer = [
    bar("2026-07-15T13:15:00Z", 20, 21, 19, 20),
    bar("2026-07-15T13:30:00Z", 20, 22, 19.5, 21),
    bar("2026-07-15T14:00:00Z", 21, 24, 20, 23),
    bar("2026-07-15T20:00:00Z", 23, 25, 22, 24),
  ];
  assert.deepEqual(nySessionExtreme(winter, "2026-12-23", 9 * 60 + 30, 16 * 60), { high: 13, low: 9.5 });
  assert.deepEqual(nySessionExtreme(summer, "2026-07-15", 9 * 60 + 30, 16 * 60), { high: 24, low: 19.5 });
});

test("before the NY open the board uses the prior NY session", () => {
  const bars = [
    bar("2026-12-22T14:30:00Z", 10, 15, 9, 12),
    bar("2026-12-22T18:00:00Z", 12, 16, 11, 14),
    bar("2026-12-23T13:00:00Z", 14, 14.5, 13.5, 14),
  ];
  assert.equal(activeNySessionDate(bars, Date.parse("2026-12-23T13:00:00Z")), "2026-12-22");
  assert.equal(activeNySessionDate(bars, Date.parse("2026-12-22T16:00:00Z")), "2026-12-22");
});

test("OR15 uses the first 15 NY minutes only when 15m or 5m bars exist", () => {
  const fine = [
    bar("2026-12-23T14:30:00Z", 10, 11, 9.8, 10.5),
    bar("2026-12-23T14:45:00Z", 10.5, 12, 10.4, 11.5),
    bar("2026-12-23T15:00:00Z", 11.5, 12.5, 11, 12),
  ];
  const hourly = [
    bar("2026-12-23T14:00:00Z", 10, 11, 9, 10),
    bar("2026-12-23T15:00:00Z", 10, 13, 10, 12),
  ];
  assert.equal(openingRangeBarsAvailable(fine), true);
  assert.equal(openingRangeBarsAvailable(hourly), false);
  assert.deepEqual(nySessionExtreme(fine, "2026-12-23", 9 * 60 + 30, 9 * 60 + 45), { high: 11, low: 9.8 });
  const clock = londonClock(new Date("2026-12-23T16:00:00Z"));
  const levels = computeQuantLevels({
    daily: [bar("2026-12-22T00:00:00Z", 10, 12, 9, 11)],
    intraday: fine,
    clock,
    price: 12,
  });
  assert.equal(levels.or15High, 11);
  assert.equal(levels.or15Low, 9.8);
  assert.equal(levels.nyHigh, 12.5);
  const coarse = computeQuantLevels({
    daily: [bar("2026-12-22T00:00:00Z", 10, 12, 9, 11)],
    intraday: hourly,
    clock,
    price: 12,
  });
  assert.equal(coarse.or15High, null);
  assert.equal(coarse.or15Low, null);
});

test("NY high sweep is flagged with the other session sweeps", () => {
  const bars = [
    bar("2026-12-23T14:30:00Z", 100, 106, 99, 104),
    bar("2026-12-23T16:00:00Z", 104, 105, 101, 102),
  ];
  const sweeps = detectSweeps(bars, 102, {
    pdh: null,
    pdl: null,
    asiaHigh: null,
    asiaLow: null,
    londonHigh: null,
    londonLow: null,
    nyHigh: 105,
    nyLow: 99,
  });
  assert.equal(sweeps.find((flag) => flag.name === "NY high")?.swept, true);
});
