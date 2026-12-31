// Minimal ABI encoder for the Vest order and cancel signatures.

export type AbiType = "uint256" | "bool" | "string" | "address";

export function encodeAbi(types: readonly AbiType[], values: readonly unknown[]): Buffer {
  if (types.length !== values.length) throw new Error("ABI type/value length mismatch");
  const heads: Buffer[] = [];
  const tails: Buffer[] = [];
  let dynamicOffset = types.length * 32;
  for (let i = 0; i < types.length; i++) {
    const type = types[i]!;
    const value = values[i];
    if (type === "string") {
      heads.push(uint256(dynamicOffset));
      const encoded = encodeString(String(value ?? ""));
      tails.push(encoded);
      dynamicOffset += encoded.length;
      continue;
    }
    heads.push(encodeStatic(type, value));
  }
  return Buffer.concat([...heads, ...tails]);
}

function encodeStatic(type: AbiType, value: unknown): Buffer {
  if (type === "uint256") return uint256(value);
  if (type === "bool") return uint256(value ? 1 : 0);
  if (type === "address") {
    const hex = String(value ?? "").replace(/^0x/i, "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(hex)) throw new Error("invalid address");
    return Buffer.concat([Buffer.alloc(12), Buffer.from(hex, "hex")]);
  }
  throw new Error(`unsupported static type ${type}`);
}

function encodeString(value: string): Buffer {
  const data = Buffer.from(value, "utf8");
  const padded = Math.ceil(data.length / 32) * 32;
  return Buffer.concat([uint256(data.length), data, Buffer.alloc(padded - data.length)]);
}

export function uint256(value: unknown): Buffer {
  let n: bigint;
  if (typeof value === "bigint") n = value;
  else if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) throw new Error("uint256 number must be a non-negative integer");
    n = BigInt(value);
  } else if (typeof value === "string" && value.trim() !== "") n = BigInt(value);
  else n = 0n;
  if (n < 0n) throw new Error("uint256 cannot be negative");
  const hex = n.toString(16).padStart(64, "0");
  if (hex.length > 64) throw new Error("uint256 overflow");
  return Buffer.from(hex, "hex");
}
