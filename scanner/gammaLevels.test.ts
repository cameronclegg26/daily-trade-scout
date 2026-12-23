import assert from "node:assert/strict";
import test from "node:test";
import {
  blackScholesGamma,
  callWall,
  computeGammaLevels,
  dealerGex,
  fetchGammaLevels,
  gammaFlip,
  gammaRegime,
  parseOcc,
  pickNearTermExpirations,
  putWall,
  strikeGex,
  type GammaTicker,
  type OptionContract,
} from "./gammaLevels.js";

const NOW = new Date("2026-12-23T16:00:00Z");
const SPY: GammaTicker = { id: "SPY", cboe: "SPY", roots: ["SPY"], label: "S&P 500", digits: 2 };

function chain(): OptionContract[] {
  return [
    { expiry: "2026-12-23", strike: 90, call: false, openInterest: 8000, gamma: 0.04, iv: 0.2 },
    { expiry: "2026-12-23", strike: 90, call: true, openInterest: 200, gamma: 0.01, iv: 0.2 },
    { expiry: "2026-12-24", strike: 100, call: true, openInterest: 1500, gamma: 0.03, iv: 0.18 },
    { expiry: "2026-12-24", strike: 100, call: false, openInterest: 1200, gamma: 0.03, iv: 0.18 },
    { expiry: "2026-12-26", strike: 110, call: true, openInterest: 9000, gamma: 0.05, iv: 0.22 },
    { expiry: "2026-12-26", strike: 110, call: false, openInterest: 300, gamma: 0.01, iv: 0.22 },
    { expiry: "2027-01-15", strike: 100, call: true, openInterest: 500, gamma: 0.02, iv: 0.2 },
    { expiry: "2027-03-19", strike: 80, call: false, openInterest: 20000, gamma: 0.08, iv: 0.25 },
  ];
}

test("OCC parser reads root, expiry, call/put, and strike", () => {
  assert.deepEqual(parseOcc("SPY261223C00730000"), {
    root: "SPY",
    expiry: "2026-12-23",
    call: true,
    strike: 730,
  });
  assert.equal(parseOcc("SPXW261223P07300000")?.root, "SPXW");
  assert.equal(parseOcc("B1SPY261224C00520000")?.root, "B1SPY");
  assert.equal(parseOcc("not-an-option"), null);
});

test("dealer GEX uses gamma times OI times 100 times spot squared times 0.01", () => {
  const call = dealerGex(0.05, 10, 100, true);
  const put = dealerGex(0.05, 10, 100, false);
  assert.equal(call, 0.05 * 10 * 100 * 100 * 100 * 0.01);
  assert.equal(put, -call);
});

function nearTermChain(): OptionContract[] {
  return chain().filter((contract) => contract.expiry <= "2027-01-15");
}

test("Call Wall is the strike with the largest positive call gamma", () => {
  const rows = strikeGex(nearTermChain(), 100, NOW);
  assert.equal(callWall(rows, 100), 110);
});

test("Put Wall is the strike with the largest negative put gamma", () => {
  const rows = strikeGex(nearTermChain(), 100, NOW);
  assert.equal(putWall(rows, 100), 90);
});

test("Gamma Flip is the price where net GEX crosses zero", () => {
  const contracts = nearTermChain();
  const rows = strikeGex(contracts, 100, NOW);
  const flip = gammaFlip(contracts, 100, NOW, rows);
  assert.ok(flip != null);
  assert.ok(flip > 90 && flip < 110);
});

test("near-term expirations keep 0DTE, next weekly, and nearest monthly only", () => {
  const picked = pickNearTermExpirations(
    ["2026-12-23", "2026-12-24", "2026-12-26", "2027-01-15", "2027-03-19"],
    "2026-12-23",
  );
  assert.deepEqual(picked, ["2026-12-23", "2026-12-26", "2027-01-15"]);
});

test("computeGammaLevels reports walls, flip, net GEX, and regime", () => {
  const snap = computeGammaLevels(SPY, 100, chain(), NOW);
  assert.equal(snap.ok, true);
  assert.equal(snap.callWall, 110);
  assert.equal(snap.putWall, 90);
  assert.ok(snap.gammaFlip != null && snap.gammaFlip > 90 && snap.gammaFlip < 110);
  assert.ok(snap.netGex != null);
  assert.equal(snap.regime, gammaRegime(snap.netGex ?? 0));
  assert.equal(snap.expirations.includes("2027-03-19"), false);
});

test("Black-Scholes gamma is positive and peaks near the money", () => {
  const atm = blackScholesGamma(100, 100, 0.2, 30 / 365);
  const wing = blackScholesGamma(100, 140, 0.2, 30 / 365);
  assert.ok(atm != null && atm > 0);
  assert.ok(wing != null && wing < atm);
});

test("CBOE outage or rate limit returns a non-blocking unavailable snapshot", async () => {
  const down = await fetchGammaLevels("SPY", async () => {
    throw new Error("CBOE rate-limited");
  }, NOW);
  assert.equal(down.ok, false);
  assert.match(down.error ?? "", /rate-limited/);
  assert.equal(down.callWall, null);
  assert.equal(down.putWall, null);
  assert.equal(down.gammaFlip, null);

  const bad = await fetchGammaLevels("SPY", async () => ({ data: { options: [] } }), NOW);
  assert.equal(bad.ok, false);
});

test("fetchGammaLevels uses CBOE gamma and skips adjusted roots", async () => {
  const snap = await fetchGammaLevels(
    "SPY",
    async () => ({
      data: {
        current_price: 100,
        options: [
          { option: "SPY261223P00090000", open_interest: 8000, gamma: 0.04, iv: 0.2 },
          { option: "SPY261223C00110000", open_interest: 9000, gamma: 0.05, iv: 0.2 },
          { option: "B1SPY261223C00110000", open_interest: 99999, gamma: 0.9, iv: 0.2 },
        ],
      },
    }),
    NOW,
  );
  assert.equal(snap.ok, true);
  assert.equal(snap.callWall, 110);
  assert.equal(snap.putWall, 90);
});
