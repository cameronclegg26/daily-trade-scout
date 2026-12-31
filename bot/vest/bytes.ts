// Hex, keccak, and secp256k1 helpers for Vest signing. No network I/O.

import { createHash, createHmac, createPrivateKey, createPublicKey } from "node:crypto";

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

export function keccak256(data: Uint8Array | string): Buffer {
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  return createHash("keccak-256").update(buf).digest();
}

export function strip0x(value: string): string {
  return value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : value;
}

export function with0x(value: string): string {
  return value.startsWith("0x") ? value : `0x${value}`;
}

export function hexToBytes(value: string): Buffer {
  const hex = strip0x(value);
  if (hex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(hex)) throw new Error("invalid hex");
  return Buffer.from(hex, "hex");
}

export function bytesToHex(bytes: Uint8Array): string {
  return `0x${Buffer.from(bytes).toString("hex")}`;
}

export function normalizePrivateKey(raw: string): Buffer {
  const bytes = hexToBytes(raw.trim());
  if (bytes.length !== 32) throw new Error("private key must be 32 bytes");
  return bytes;
}

export function addressFromPrivateKey(privateKey: string): string {
  const pub = uncompressedPublicKey(normalizePrivateKey(privateKey));
  return bytesToHex(keccak256(pub.subarray(1)).subarray(12)).toLowerCase();
}

export function uncompressedPublicKey(privateKey: Buffer): Buffer {
  const key = privateKeyFromBytes(privateKey);
  const spki = createPublicKey(key).export({ type: "spki", format: "der" });
  const uncompressed = Buffer.from(spki.subarray(-65));
  if (uncompressed.length !== 65 || uncompressed[0] !== 0x04) throw new Error("unexpected public key encoding");
  return uncompressed;
}

export function privateKeyFromBytes(privateKey: Buffer) {
  const jwk = {
    kty: "EC",
    crv: "secp256k1",
    d: privateKey.toString("base64url"),
    x: "",
    y: "",
  };
  const pub = publicPoint(bytesToBig(privateKey));
  jwk.x = bigToBytes(pub.x, 32).toString("base64url");
  jwk.y = bigToBytes(pub.y, 32).toString("base64url");
  return createPrivateKey({ key: jwk, format: "jwk" });
}

export function signDigest(digest: Buffer, privateKey: string): { r: Buffer; s: Buffer; v: number; compact: Buffer } {
  if (digest.length !== 32) throw new Error("digest must be 32 bytes");
  const keyBytes = normalizePrivateKey(privateKey);
  const d = bytesToBig(keyBytes);
  const e = bytesToBig(digest);
  let k = rfc6979(keyBytes, digest);
  let r = 0n;
  let s = 0n;
  let recId = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    const R = pointMul({ x: GX, y: GY }, k);
    if (!R) {
      k = mod(k + 1n, N - 1n) + 1n;
      continue;
    }
    r = mod(R.x, N);
    if (r === 0n) {
      k = mod(k + 1n, N - 1n) + 1n;
      continue;
    }
    s = mod(modInv(k, N) * (e + r * d), N);
    if (s === 0n) {
      k = mod(k + 1n, N - 1n) + 1n;
      continue;
    }
    recId = (R.y & 1n) === 1n ? 1 : 0;
    if (R.x >= N) recId += 2;
    if (s > N / 2n) {
      s = N - s;
      recId ^= 1;
    }
    break;
  }
  if (r === 0n || s === 0n) throw new Error("failed to produce signature");
  const rBuf = bigToBytes(r, 32);
  const sBuf = bigToBytes(s, 32);
  const expected = addressFromPrivateKey(privateKey);
  let chosen: number | null = recId < 2 ? recId : null;
  if (chosen == null || recoverAddress(digest, rBuf, sBuf, chosen) !== expected) {
    chosen = null;
    for (const candidate of [0, 1]) {
      if (recoverAddress(digest, rBuf, sBuf, candidate) === expected) {
        chosen = candidate;
        break;
      }
    }
  }
  if (chosen == null) throw new Error("could not recover signature parity");
  const v = 27 + chosen;
  return { r: rBuf, s: sBuf, v, compact: Buffer.concat([rBuf, sBuf, Buffer.from([v])]) };
}

function rfc6979(privateKey: Buffer, digest: Buffer): bigint {
  let v = Buffer.alloc(32, 0x01);
  let k = Buffer.alloc(32, 0x00);
  k = createHmac("sha256", k).update(Buffer.concat([v, Buffer.from([0x00]), privateKey, digest])).digest();
  v = createHmac("sha256", k).update(v).digest();
  k = createHmac("sha256", k).update(Buffer.concat([v, Buffer.from([0x01]), privateKey, digest])).digest();
  v = createHmac("sha256", k).update(v).digest();
  for (;;) {
    v = createHmac("sha256", k).update(v).digest();
    const candidate = bytesToBig(v);
    if (candidate > 0n && candidate < N) return candidate;
    k = createHmac("sha256", k).update(Buffer.concat([v, Buffer.from([0x00])])).digest();
    v = createHmac("sha256", k).update(v).digest();
  }
}

export function recoverAddress(digest: Buffer, r: Buffer, s: Buffer, recId: number): string {
  const pub = recoverPublicKey(digest, bytesToBig(r), bytesToBig(s), recId);
  const uncompressed = Buffer.concat([Buffer.from([0x04]), bigToBytes(pub.x, 32), bigToBytes(pub.y, 32)]);
  return bytesToHex(keccak256(uncompressed.subarray(1)).subarray(12)).toLowerCase();
}

export function verifyDigest(digest: Buffer, signature: Buffer, address: string): boolean {
  if (signature.length !== 65) return false;
  const recId = signature[64]! >= 27 ? signature[64]! - 27 : signature[64]!;
  try {
    return recoverAddress(digest, signature.subarray(0, 32), signature.subarray(32, 64), recId) === address.toLowerCase();
  } catch {
    return false;
  }
}

type Point = { x: bigint; y: bigint } | null;

function recoverPublicKey(digest: Buffer, r: bigint, s: bigint, recId: number): { x: bigint; y: bigint } {
  if (r <= 0n || r >= N || s <= 0n || s >= N) throw new Error("invalid signature scalars");
  const x = r + (recId >= 2 ? N : 0n);
  if (x >= P) throw new Error("invalid recovery x");
  const y = recoverY(x, recId & 1);
  const R = { x, y };
  const e = bytesToBig(digest);
  const rInv = modInv(r, N);
  const sR = pointMul(R, s);
  const eG = pointMul({ x: GX, y: GY }, e);
  const sum = pointAdd(sR, pointNeg(eG));
  const Q = pointMul(sum, rInv);
  if (!Q) throw new Error("recovery failed");
  return Q;
}

function recoverY(x: bigint, odd: number): bigint {
  const y2 = mod(x ** 3n + 7n, P);
  let y = modPow(y2, (P + 1n) / 4n, P);
  if ((y & 1n) !== BigInt(odd)) y = P - y;
  if (mod(y * y, P) !== y2) throw new Error("invalid recovery y");
  return y;
}

function publicPoint(secret: bigint): { x: bigint; y: bigint } {
  const point = pointMul({ x: GX, y: GY }, secret);
  if (!point) throw new Error("invalid private key");
  return point;
}

function pointNeg(point: Point): Point {
  if (!point) return null;
  return { x: point.x, y: mod(-point.y, P) };
}

function pointAdd(a: Point, b: Point): Point {
  if (!a) return b;
  if (!b) return a;
  if (a.x === b.x) {
    if (mod(a.y + b.y, P) === 0n) return null;
    return pointDouble(a);
  }
  const slope = mod((b.y - a.y) * modInv(mod(b.x - a.x, P), P), P);
  const x = mod(slope * slope - a.x - b.x, P);
  const y = mod(slope * (a.x - x) - a.y, P);
  return { x, y };
}

function pointDouble(a: Point): Point {
  if (!a || a.y === 0n) return null;
  const slope = mod((3n * a.x * a.x) * modInv(2n * a.y, P), P);
  const x = mod(slope * slope - 2n * a.x, P);
  const y = mod(slope * (a.x - x) - a.y, P);
  return { x, y };
}

function pointMul(point: Point, scalar: bigint): Point {
  let n = mod(scalar, N);
  let base = point;
  let acc: Point = null;
  while (n > 0n) {
    if (n & 1n) acc = pointAdd(acc, base);
    base = pointDouble(base);
    n >>= 1n;
  }
  return acc;
}

function mod(value: bigint, m: bigint): bigint {
  const out = value % m;
  return out >= 0n ? out : out + m;
}

function modInv(value: bigint, m: bigint): bigint {
  return modPow(mod(value, m), m - 2n, m);
}

function modPow(base: bigint, exp: bigint, m: bigint): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = mod(result * b, m);
    b = mod(b * b, m);
    e >>= 1n;
  }
  return result;
}

function bytesToBig(bytes: Uint8Array): bigint {
  return BigInt(bytesToHex(bytes));
}

function bigToBytes(value: bigint, size: number): Buffer {
  const hex = value.toString(16).padStart(size * 2, "0");
  return Buffer.from(hex, "hex");
}

export function publicKeyExportSmoke(privateKey: string): boolean {
  const key = privateKeyFromBytes(normalizePrivateKey(privateKey));
  return createPublicKey(key).export({ type: "spki", format: "der" }).length > 0;
}
