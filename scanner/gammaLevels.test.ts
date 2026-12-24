import assert from "node:assert/strict";
import test from "node:test";
import {
  GAMMA_TICKERS,
  blackScholesGamma,
  buildGammaLadder,
  callWall,
  computeGammaLevels,
  dealerGex,
  fetchGammaBoard,
  fetchGammaLevels,
  formatGammaLadder,
  formatHedgeMillions,
  gammaFlip,
  gammaRegime,
  parseDeribitChain,
  parseDeribitInstrument,
  parseOcc,
  pickNearTermExpirations,
  putWall,
  strikeGex,
  type GammaTicker,
  type OptionContract,
} from "./gammaLevels.js";

const NOW = new Date("2026-12-23T16:00:00Z");
const SPY: GammaTicker = {
  id: "SPY",
  cboe: "SPY",
  roots: ["SPY"],
  label: "S&P 500",
  digits: 2,
  source: "cboe",
  multiplier: 100,
};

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
  assert.ok(snap.ladder.length > 0);
});

test("gamma board includes Vest names and keeps going when one ticker fails", async () => {
  assert.deepEqual(
    GAMMA_TICKERS.map((ticker) => ticker.id),
    ["SPX", "SPY", "QQQ", "GLD", "USO", "IWM", "NVDA", "TSLA", "AMD", "BTC", "ETH"],
  );
  const board = await fetchGammaBoard(async (url) => {
    if (url.includes("/NVDA.json")) throw new Error("CBOE timed out");
    const symbol = url.includes("/IWM.json") ? "IWM" : url.includes("/TSLA.json") ? "TSLA" : "SPY";
    return {
      data: {
        current_price: 100,
        options: [
          { option: `${symbol}261223P00090000`, open_interest: 8000, gamma: 0.04, iv: 0.2 },
          { option: `${symbol}261223C00110000`, open_interest: 9000, gamma: 0.05, iv: 0.2 },
        ],
      },
    };
  }, NOW, ["IWM", "NVDA", "TSLA"]);
  assert.equal(board.length, 3);
  assert.equal(board[0]?.id, "IWM");
  assert.equal(board[0]?.ok, true);
  assert.equal(board[1]?.id, "NVDA");
  assert.equal(board[1]?.ok, false);
  assert.match(board[1]?.error ?? "", /timed out/);
  assert.equal(board[2]?.id, "TSLA");
  assert.equal(board[2]?.ok, true);
});

test("gamma ladder keeps the closest strikes, sorts high to low, and tags roles", () => {
  const rows = [
    { strike: 90, callGex: 1e6, putGex: -9e6, netGex: -8e6 },
    { strike: 95, callGex: 2e6, putGex: -3e6, netGex: -1e6 },
    { strike: 100, callGex: 4e6, putGex: -2e6, netGex: 2e6 },
    { strike: 105, callGex: 3e6, putGex: -1e6, netGex: 2e6 },
    { strike: 110, callGex: 8e6, putGex: -1e6, netGex: 7e6 },
    { strike: 130, callGex: 1e6, putGex: -0.2e6, netGex: 0.8e6 },
  ];
  const ladder = buildGammaLadder(rows, 101, { callWall: 110, putWall: 90, gammaFlip: 96 }, 4);
  assert.deepEqual(
    ladder.map((rung) => rung.strike),
    [110, 105, 100, 95],
  );
  assert.equal(ladder.find((rung) => rung.closestToSpot)?.strike, 100);
  assert.equal(ladder.find((rung) => rung.strike === 110)?.role, "Call Wall");
  assert.equal(ladder.find((rung) => rung.strike === 95)?.role, "Gamma Flip");
  assert.equal(ladder.find((rung) => rung.strike === 105)?.role, "Pin / Brake");
  assert.equal(formatHedgeMillions(8e6), "+$8.00M");
  assert.equal(formatHedgeMillions(-9e6), "-$9.00M");
  const snap = computeGammaLevels(SPY, 100, chain(), NOW);
  const text = formatGammaLadder(snap).join("\n");
  assert.match(text, /STRIKE/);
  assert.match(text, /Call Wall|Put Wall|Pin \/ Brake|Accel Zone|Gamma Flip/);
  assert.match(text, />/);
  assert.equal(snap.frontExpiry, "2026-12-23");
  assert.ok(snap.frontLadder.length > 0);
});

test("front-expiry walls ignore later monthly open interest", () => {
  const snap = computeGammaLevels(SPY, 100, chain(), NOW);
  assert.equal(snap.frontExpiry, "2026-12-23");
  assert.equal(snap.frontPutWall, 90);
  assert.notEqual(snap.callWall, snap.frontCallWall);
});

test("Deribit parser reads instrument, converts mark IV, and survives a timeout", async () => {
  assert.deepEqual(parseDeribitInstrument("BTC-25DEC26-50000-C"), {
    root: "BTC",
    expiry: "2026-12-25",
    call: true,
    strike: 50000,
  });
  const parsed = parseDeribitChain(
    {
      result: [
        {
          instrument_name: "BTC-25DEC26-48000-P",
          open_interest: 12,
          mark_iv: 55,
          underlying_price: 49000,
        },
        {
          instrument_name: "BTC-25DEC26-50000-C",
          open_interest: 20,
          mark_iv: 50,
          underlying_price: 49000,
        },
      ],
    },
    GAMMA_TICKERS.find((ticker) => ticker.id === "BTC")!,
  );
  assert.equal(parsed?.spot, 49000);
  assert.equal(parsed?.contracts[0]?.iv, 0.55);
  const down = await fetchGammaLevels("ETH", async () => {
    throw new Error("Deribit timed out");
  }, NOW);
  assert.equal(down.ok, false);
  assert.match(down.error ?? "", /timed out/);
});
