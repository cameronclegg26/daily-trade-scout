import assert from "node:assert/strict";
import test from "node:test";
import {
  bookImbalance,
  fetchOrderFlow,
  liquidityWalls,
  parseL2Book,
  parseRecentTrades,
  snapshotFromBook,
  tradeDeltaAbsorption,
  type L2Book,
} from "./orderFlow.js";

const book: L2Book = {
  bids: [
    { px: 100, sz: 2, n: 1 },
    { px: 99.9, sz: 8, n: 2 },
    { px: 99.8, sz: 1, n: 1 },
    { px: 97, sz: 50, n: 4 },
  ],
  asks: [
    { px: 100.2, sz: 1, n: 1 },
    { px: 100.3, sz: 1, n: 1 },
    { px: 101.5, sz: 20, n: 3 },
  ],
};

test("L2 imbalance uses top N bid versus ask depth", () => {
  const stats = bookImbalance(book, 2);
  assert.equal(stats.bidDepth, 10);
  assert.equal(stats.askDepth, 2);
  assert.equal(stats.ratio, 5);
  assert.ok(stats.imbalance != null && Math.abs(stats.imbalance - 8 / 12) < 1e-12);
});

test("resting walls keep the largest clusters inside two percent of mid", () => {
  const mid = 100.1;
  const walls = liquidityWalls(book, mid, 0.02, 2);
  assert.equal(walls.bidWalls[0]?.price, 99.9);
  assert.equal(walls.bidWalls[0]?.size, 8);
  assert.equal(walls.askWalls[0]?.price, 101.5);
  assert.equal(
    walls.bidWalls.some((wall) => wall.price === 97),
    false,
  );
});

test("trade delta and absorption rise when heavy volume prints with little displacement", () => {
  const absorbed = tradeDeltaAbsorption(
    [
      { px: 100, sz: 8, side: "buy", time: 1 },
      { px: 100, sz: 7, side: "sell", time: 2 },
      { px: 100.01, sz: 1, side: "buy", time: 3 },
    ],
    100,
  );
  const displaced = tradeDeltaAbsorption(
    [
      { px: 100, sz: 2, side: "buy", time: 1 },
      { px: 101, sz: 2, side: "buy", time: 2 },
      { px: 102, sz: 2, side: "buy", time: 3 },
    ],
    100,
  );
  assert.ok(absorbed);
  assert.ok(displaced);
  assert.equal(absorbed.delta, 2);
  assert.ok(absorbed.absorption > displaced.absorption);
  assert.ok(absorbed.absorption > 0.7);
});

test("parsers accept Hyperliquid string prices and skip junk", () => {
  const parsed = parseL2Book({
    coin: "BTC",
    levels: [
      [{ px: "100.5", sz: "1.2", n: 2 }],
      [{ px: "100.6", sz: "0.4", n: 1 }, { px: "bad", sz: "1", n: 1 }],
    ],
  });
  assert.equal(parsed?.bids[0]?.px, 100.5);
  assert.equal(parsed?.asks.length, 1);
  const trades = parseRecentTrades([
    { px: "100.5", sz: "0.2", side: "B", time: 2 },
    { px: "100.4", sz: "0.1", side: "A", time: 1 },
    { px: "x", sz: "1", side: "B", time: 3 },
  ]);
  assert.equal(trades.length, 2);
  assert.equal(trades[0]?.side, "sell");
});

test("Hyperliquid outage or rate limit returns a non-blocking unavailable snapshot", async () => {
  const down = await fetchOrderFlow("BTC", async () => {
    throw new Error("Hyperliquid rate-limited");
  });
  assert.equal(down.ok, false);
  assert.match(down.error ?? "", /rate-limited/);
  assert.equal(down.imbalance, null);
  assert.deepEqual(down.bidWalls, []);

  const unmapped = await fetchOrderFlow("GOLD", async () => {
    throw new Error("should not be called");
  });
  assert.equal(unmapped.ok, false);
  assert.match(unmapped.error ?? "", /mapping/);
});

test("snapshotFromBook fills mid, walls, imbalance, and flow", () => {
  const snap = snapshotFromBook("BTC", book, [{ px: 100.1, sz: 3, side: "buy", time: 1 }]);
  assert.equal(snap.ok, true);
  assert.equal(snap.mid, 100.1);
  assert.ok(snap.imbalance != null);
  assert.ok((snap.bidWalls[0]?.size ?? 0) > 0);
  assert.equal(snap.flow?.delta, 3);
});
