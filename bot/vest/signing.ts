// Isolated Vest signing. Docs are incomplete in places; keep every scheme here.
// Register: EIP-712 SignerProof, signed by the primary key.
// Orders/cancels: keccak(abi.encode(...)) then personal_sign, signed by the signing key.

import { encodeAbi } from "./abi.js";
import { addressFromPrivateKey, bytesToHex, keccak256, signDigest } from "./bytes.js";

export const VERIFYING_CONTRACT = "0x919386306C47b2Fe1036e3B4F7C40D22D2461a23";
export const EIP712_DOMAIN_NAME = "VestRouterV2";
export const EIP712_DOMAIN_VERSION = "0.0.1";

export type OrderSignFields = {
  time: number;
  nonce: number;
  orderType: string;
  symbol: string;
  isBuy: boolean;
  size: string;
  limitPrice: string;
  reduceOnly: boolean;
};

export type CancelSignFields = {
  time: number;
  nonce: number;
  id: string;
};

export type SignedBytes = {
  digest: string;
  signature: string;
  signer: string;
};

/** EIP-712 hash of VestRouterV2 / SignerProof. Isolated because chainId is omitted in the docs. */
export function hashRegisterProof(signingAddr: string, expiryTime: number): Buffer {
  const domainType = keccak256("EIP712Domain(string name,string version,address verifyingContract)");
  const domain = keccak256(
    Buffer.concat([
      domainType,
      keccak256(EIP712_DOMAIN_NAME),
      keccak256(EIP712_DOMAIN_VERSION),
      encodeAbi(["address"], [VERIFYING_CONTRACT]),
    ]),
  );
  const proofType = keccak256("SignerProof(address approvedSigner,uint256 signerExpiry)");
  const proof = keccak256(Buffer.concat([proofType, encodeAbi(["address", "uint256"], [signingAddr, expiryTime])]));
  return keccak256(Buffer.concat([Buffer.from("1901", "hex"), domain, proof]));
}

export function signRegisterProof(primaryKey: string, signingAddr: string, expiryTime: number): SignedBytes {
  const digest = hashRegisterProof(signingAddr, expiryTime);
  const signed = signDigest(digest, primaryKey);
  return {
    digest: bytesToHex(digest),
    signature: bytesToHex(signed.compact),
    signer: addressFromPrivateKey(primaryKey),
  };
}

export function hashOrder(fields: OrderSignFields): Buffer {
  return keccak256(
    encodeAbi(
      ["uint256", "uint256", "string", "string", "bool", "string", "string", "bool"],
      [fields.time, fields.nonce, fields.orderType, fields.symbol, fields.isBuy, fields.size, fields.limitPrice, fields.reduceOnly],
    ),
  );
}

export function personalSignDigest(hash: Buffer): Buffer {
  const prefix = Buffer.from(`\x19Ethereum Signed Message:\n${hash.length}`, "utf8");
  return keccak256(Buffer.concat([prefix, hash]));
}

export function signOrder(signingKey: string, fields: OrderSignFields): SignedBytes {
  const hashed = hashOrder(fields);
  const digest = personalSignDigest(hashed);
  const signed = signDigest(digest, signingKey);
  return {
    digest: bytesToHex(digest),
    signature: bytesToHex(signed.compact),
    signer: addressFromPrivateKey(signingKey),
  };
}

export function hashCancel(fields: CancelSignFields): Buffer {
  return keccak256(encodeAbi(["uint256", "uint256", "string"], [fields.time, fields.nonce, fields.id]));
}

export function signCancel(signingKey: string, fields: CancelSignFields): SignedBytes {
  const hashed = hashCancel(fields);
  const digest = personalSignDigest(hashed);
  const signed = signDigest(digest, signingKey);
  return {
    digest: bytesToHex(digest),
    signature: bytesToHex(signed.compact),
    signer: addressFromPrivateKey(signingKey),
  };
}

export function signingAddress(signingKey: string): string {
  return addressFromPrivateKey(signingKey);
}
