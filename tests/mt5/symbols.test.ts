import assert from "node:assert/strict";
import test from "node:test";
import { aliasMatches, findSymbol, resolveBrokerSymbol } from "../../mt5/symbols.js";

test("broker aliases resolve NAS100, gold, oil, and suffix names", () => {
  const nas = findSymbol("NAS100");
  const gold = findSymbol("GOLD");
  const oil = findSymbol("OIL");
  const us500 = findSymbol("US500");
  assert.ok(nas && gold && oil && us500);

  assert.equal(resolveBrokerSymbol(nas, ["EURUSD", "USTEC", "XAUUSD"]), "USTEC");
  assert.equal(resolveBrokerSymbol(gold, ["GOLD.a", "EURUSD"]), "GOLD.a");
  assert.equal(resolveBrokerSymbol(oil, ["XTIUSD"]), "XTIUSD");
  assert.equal(resolveBrokerSymbol(us500, ["SPX500m"]), "SPX500m");
  assert.equal(resolveBrokerSymbol(nas, ["EURUSD"]), null);

  assert.equal(aliasMatches("EURUSD.a", "EURUSD"), true);
  assert.equal(aliasMatches("US5000", "US500"), false);
  assert.equal(resolveBrokerSymbol(gold, ["XAUUSD"], { MT5_SYMBOL_GOLD: "XAUUSD" }), "XAUUSD");
});
