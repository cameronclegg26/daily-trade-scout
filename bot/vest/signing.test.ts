import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbi } from "./abi.js";
import { addressFromPrivateKey, keccak256, verifyDigest } from "./bytes.js";
import { buildOrderPayload } from "./orders.js";
import { hashOrder, personalSignDigest, signCancel, signOrder, signRegisterProof, signingAddress } from "./signing.js";

const KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

test("signing address matches the Hardhat account for the fixture key", () => {
  assert.equal(signingAddress(KEY), "0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
  assert.equal(addressFromPrivateKey(KEY), signingAddress(KEY));
});

test("order signature is 65 bytes, starts with 0x, and recovers to the signing address", () => {
  const fields = {
    time: 1683849600076,
    nonce: 7,
    orderType: "MARKET",
    symbol: "NDX-USD-PERP",
    isBuy: true,
    size: "0.0100",
    limitPrice: "28000.00",
    reduceOnly: false,
  };
  const signed = signOrder(KEY, fields);
  assert.equal(signed.signature.startsWith("0x"), true);
  assert.equal(signed.signature.length, 132);
  assert.equal(signed.signer, signingAddress(KEY));
  const digest = personalSignDigest(hashOrder(fields));
  assert.equal(verifyDigest(digest, Buffer.from(signed.signature.slice(2), "hex"), signed.signer), true);
});

test("cancel and register signatures have the documented shape", () => {
  const cancel = signCancel(KEY, { time: 1, nonce: 2, id: "0xabc" });
  assert.equal(cancel.signature.startsWith("0x"), true);
  assert.equal(cancel.signature.length, 132);
  const proof = signRegisterProof(KEY, signingAddress(KEY), 1_800_000_000_000);
  assert.equal(proof.signature.startsWith("0x"), true);
  assert.equal(proof.signature.length, 132);
});

test("ABI encoder writes strings as dynamic offsets", () => {
  const encoded = encodeAbi(["uint256", "string"], [1, "MARKET"]);
  assert.equal(encoded.length, 32 + 32 + 32 + 32);
  assert.equal(keccak256("abc").length, 32);
});

test("order payload attaches a reduce-only stop and take profit", () => {
  const built = buildOrderPayload(
    {
      symbol: "NAS100-PERP",
      isBuy: true,
      size: "0.0100",
      orderType: "MARKET",
      limitPrice: "28000.00",
      reduceOnly: false,
      stopLoss: "27800.00",
      takeProfit: "28600.00",
    },
    KEY,
    11,
    1_700_000_000_000,
  );
  assert.equal(built.order.symbol, "NDX-USD-PERP");
  assert.equal(built.order.slPrice, "27800.00");
  assert.equal(built.order.tpPrice, "28600.00");
  assert.equal(built.order.slSignature?.startsWith("0x"), true);
  assert.equal(built.order.tpSignature?.startsWith("0x"), true);
  assert.equal(built.signature.startsWith("0x"), true);
  assert.throws(() =>
    buildOrderPayload(
      {
        symbol: "SP500-PERP",
        isBuy: false,
        size: "0.0100",
        orderType: "MARKET",
        limitPrice: "7000.00",
        reduceOnly: false,
      },
      KEY,
      12,
    ),
  );
});
