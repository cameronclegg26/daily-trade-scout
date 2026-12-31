import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { addressFromPrivateKey } from "./bytes.js";
import { REGISTER_BASES, registerVestKey } from "./register.js";
import { hashRegisterProof, signRegisterProof } from "./signing.js";

const PRIMARY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const SIGNING = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const PRIMARY_ADDR = addressFromPrivateKey(PRIMARY);

async function tempEnv(contents: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "vest-register-"));
  const envPath = path.join(dir, ".env");
  await writeFile(envPath, contents);
  return envPath;
}

function clearPrimaryEnv(): void {
  delete process.env.VEST_PRIMARY_PRIVATE_KEY;
  delete process.env.VEST_PRIMARY_ADDR;
  delete process.env.VEST_SIGNING_KEY;
  delete process.env.VEST_API_KEY;
  delete process.env.VEST_ACCOUNT_GROUP;
}

test("register rejects a missing Primary private key", async () => {
  clearPrimaryEnv();
  const envPath = await tempEnv("MODE=paper\n");
  await assert.rejects(() => registerVestKey({ envPath, http: async () => new Response("{}", { status: 500 }) }), /missing/);
});

test("register rejects an invalid Primary private key", async () => {
  clearPrimaryEnv();
  const envPath = await tempEnv("VEST_PRIMARY_PRIVATE_KEY=not-a-key\n");
  await assert.rejects(() => registerVestKey({ envPath, http: async () => new Response("{}", { status: 500 }) }), /invalid/);
});

test("register signs the documented payload, writes credentials, and deletes the Primary key", async () => {
  clearPrimaryEnv();
  const envPath = await tempEnv(`MODE=paper\nVEST_PRIMARY_PRIVATE_KEY=${PRIMARY}\nVEST_API_KEY=\n`);
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const logs: string[] = [];
  const result = await registerVestKey({
    envPath,
    now: () => 1_700_000_000_000,
    randomKey: () => SIGNING,
    log: (line) => logs.push(line),
    http: async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
      return new Response(JSON.stringify({ apiKey: "live-api-key-value", accGroup: 4 }), { status: 200 });
    },
  });

  assert.equal(result.primaryAddr, PRIMARY_ADDR);
  assert.equal(result.accountGroup, "4");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, `${REGISTER_BASES[0]}/register`);
  assert.equal(calls[0]?.body.primaryAddr, PRIMARY_ADDR);
  assert.equal(calls[0]?.body.signingAddr, addressFromPrivateKey(SIGNING));
  assert.equal(calls[0]?.body.networkType, 0);
  assert.equal(calls[0]?.body.expiryTime, 1_700_000_000_000 + 7 * 24 * 3600 * 1000);
  const expected = signRegisterProof(PRIMARY, addressFromPrivateKey(SIGNING), Number(calls[0]?.body.expiryTime));
  assert.equal(calls[0]?.body.signature, expected.signature);
  assert.equal(hashRegisterProof(addressFromPrivateKey(SIGNING), Number(calls[0]?.body.expiryTime)).length, 32);

  const written = await readFile(envPath, "utf8");
  assert.equal(written.includes("VEST_PRIMARY_PRIVATE_KEY"), false);
  assert.match(written, new RegExp(`VEST_PRIMARY_ADDR=${PRIMARY_ADDR}`));
  assert.match(written, /VEST_SIGNING_KEY=0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a/);
  assert.match(written, /VEST_API_KEY=live-api-key-value/);
  assert.match(written, /VEST_ACCOUNT_GROUP=4/);

  const printed = logs.join("\n");
  assert.match(printed, /succeeded/);
  assert.match(printed, new RegExp(PRIMARY_ADDR));
  assert.match(printed, /Account group: 4/);
  assert.equal(printed.includes(PRIMARY), false);
  assert.equal(printed.includes(SIGNING), false);
  assert.equal(printed.includes("live-api-key-value"), false);
});

test("register falls back to the hz production base when serverprod fails", async () => {
  clearPrimaryEnv();
  const envPath = await tempEnv(`VEST_PRIMARY_PRIVATE_KEY=${PRIMARY}\n`);
  const urls: string[] = [];
  await registerVestKey({
    envPath,
    randomKey: () => SIGNING,
    log: () => undefined,
    http: async (url) => {
      urls.push(url);
      if (url.startsWith(REGISTER_BASES[0])) {
        return new Response(JSON.stringify({ msg: "origin down" }), { status: 530 });
      }
      return new Response(JSON.stringify({ apiKey: "fallback-key", accGroup: 0 }), { status: 200 });
    },
  });
  assert.deepEqual(urls, [`${REGISTER_BASES[0]}/register`, `${REGISTER_BASES[1]}/register`]);
  const written = await readFile(envPath, "utf8");
  assert.match(written, /VEST_ACCOUNT_GROUP=0/);
  assert.equal(written.includes("VEST_PRIMARY_PRIVATE_KEY"), false);
});

test("register prints HTTP status and server message without secrets when both hosts reject", async () => {
  clearPrimaryEnv();
  const envPath = await tempEnv(`VEST_PRIMARY_PRIVATE_KEY=${PRIMARY}\n`);
  await assert.rejects(
    () =>
      registerVestKey({
        envPath,
        randomKey: () => SIGNING,
        http: async () => new Response(JSON.stringify({ code: 1022, msg: "INVALID_SIGNATURE" }), { status: 401 }),
      }),
    (err: unknown) => {
      const message = err instanceof Error ? err.message : "";
      assert.match(message, /HTTP 401/);
      assert.match(message, /INVALID_SIGNATURE/);
      assert.equal(message.includes(PRIMARY), false);
      assert.equal(message.includes(SIGNING), false);
      return true;
    },
  );
  const leftover = await readFile(envPath, "utf8");
  assert.match(leftover, /VEST_PRIMARY_PRIVATE_KEY=/);
});
