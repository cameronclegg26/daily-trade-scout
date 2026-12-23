// Spawn the Python MT5 bridge and speak JSON lines. Passwords stay in the child env.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Bar } from "../scanner/yahoo.js";
import type { Mt5Settings } from "./env.js";
import type { SymbolTradeInfo } from "./sizing.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export type AccountInfo = {
  login: number;
  trade_mode: number;
  trade_mode_name: string;
  balance: number;
  equity: number;
  profit: number;
  currency: string;
  server: string;
  company: string;
  leverage: number;
  trade_allowed: boolean;
  trade_expert: boolean;
};

export type TerminalInfo = {
  trade_allowed: boolean;
  connected: boolean;
  name: string;
  company: string;
  path: string;
  build: number;
};

export type Mt5Position = {
  ticket: number;
  symbol: string;
  type: number;
  volume: number;
  price_open: number;
  sl: number;
  tp: number;
  profit: number;
  magic: number;
  comment: string;
};

export type OrderResult = {
  retcode: number;
  order: number;
  deal: number;
  volume: number;
  price: number;
  comment: string;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
};

export class Mt5BridgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Mt5BridgeError";
  }
}

export class Mt5Bridge {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private closed = false;

  constructor(private readonly settings: Mt5Settings) {}

  async start(): Promise<void> {
    if (this.child) return;
    const script = this.settings.mock
      ? path.join(ROOT, "mt5/python/mock_bridge.py")
      : path.join(ROOT, "mt5/python/bridge.py");
    const args = pythonArgs(this.settings.python, script);
    const child = spawn(args.cmd, args.argv, {
      cwd: ROOT,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.onData(chunk));
    child.stderr.on("data", (chunk: string) => {
      const text = chunk.trim();
      if (text) console.error(text);
    });
    child.on("exit", (code) => {
      this.closed = true;
      const err = new Mt5BridgeError(`MT5 bridge exited (${code ?? "null"})`);
      for (const wait of this.pending.values()) wait.reject(err);
      this.pending.clear();
    });
    child.on("error", (err) => {
      this.closed = true;
      const wrapped = new Mt5BridgeError(
        `Could not start Python (${this.settings.python}). Install Python 3 and, on Windows, py -3 -m pip install -r mt5/requirements.txt. ${err.message}`,
      );
      for (const wait of this.pending.values()) wait.reject(wrapped);
      this.pending.clear();
    });
    await this.call("initialize", this.settings.path ? { path: this.settings.path } : {});
  }

  async stop(): Promise<void> {
    if (!this.child || this.closed) return;
    try {
      await this.call("shutdown", {});
    } catch {
      // process may already be gone
    }
    this.child.kill();
    this.child = null;
  }

  account(): Promise<AccountInfo> {
    return this.call("account", {}) as Promise<AccountInfo>;
  }

  terminal(): Promise<TerminalInfo> {
    return this.call("terminal", {}) as Promise<TerminalInfo>;
  }

  async symbols(): Promise<string[]> {
    const result = (await this.call("symbols", {})) as { symbols: string[] };
    return result.symbols;
  }

  symbolInfo(symbol: string): Promise<SymbolTradeInfo & { name: string; digits: number; bid: number; ask: number }> {
    return this.call("symbol_info", { symbol }) as Promise<SymbolTradeInfo & { name: string; digits: number; bid: number; ask: number }>;
  }

  async copyRates(symbol: string, timeframe: "M15" | "H1" | "D1", count: number): Promise<Bar[]> {
    const result = (await this.call("copy_rates", { symbol, timeframe, count })) as { bars: Bar[] };
    return result.bars;
  }

  async positions(): Promise<Mt5Position[]> {
    const result = (await this.call("positions", {})) as { positions: Mt5Position[] };
    return result.positions;
  }

  orderSend(input: { symbol: string; side: "long" | "short"; volume: number; sl: number; tp: number }): Promise<OrderResult> {
    return this.call("order_send", input) as Promise<OrderResult>;
  }

  closePartial(ticket: number, volume: number): Promise<OrderResult> {
    return this.call("close_partial", { ticket, volume }) as Promise<OrderResult>;
  }

  modifySltp(ticket: number, sl: number, tp: number): Promise<OrderResult> {
    return this.call("modify_sltp", { ticket, sl, tp }) as Promise<OrderResult>;
  }

  private call(cmd: string, payload: Record<string, unknown>): Promise<unknown> {
    if (!this.child || this.closed) return Promise.reject(new Mt5BridgeError("MT5 bridge is not running."));
    const id = this.nextId;
    this.nextId += 1;
    const line = `${JSON.stringify({ id, cmd, ...payload })}\n`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child?.stdin.write(line, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let idx = this.buffer.indexOf("\n");
    while (idx >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (line) this.onLine(line);
      idx = this.buffer.indexOf("\n");
    }
  }

  private onLine(line: string): void {
    let parsed: { id?: number; ok?: boolean; result?: unknown; error?: string };
    try {
      parsed = JSON.parse(line) as { id?: number; ok?: boolean; result?: unknown; error?: string };
    } catch {
      return;
    }
    if (typeof parsed.id !== "number") return;
    const wait = this.pending.get(parsed.id);
    if (!wait) return;
    this.pending.delete(parsed.id);
    if (parsed.ok) wait.resolve(parsed.result);
    else wait.reject(new Mt5BridgeError(parsed.error || "MT5 bridge error"));
  }
}

function pythonArgs(python: string, script: string): { cmd: string; argv: string[] } {
  if (python === "py") return { cmd: "py", argv: ["-3", script] };
  return { cmd: python, argv: [script] };
}
