// Kill switch: STOP file or trader:kill flattens and cancels.

import { access, writeFile } from "node:fs/promises";
import path from "node:path";
import type { VestClient } from "../vest/client.js";
import { logLiveOrder } from "./logs.js";

export const STOP_PATH = path.resolve("STOP");

export async function stopRequested(): Promise<boolean> {
  try {
    await access(STOP_PATH);
    return true;
  } catch {
    return false;
  }
}

export async function flattenAll(client: VestClient, live: boolean): Promise<void> {
  if (!live) {
    console.log("Kill switch: paper mode, no live orders to flatten.");
    return;
  }
  const account = await client.account();
  const orders = await client.openOrders().catch(() => []);
  for (const order of orders) {
    try {
      const ack = await client.cancelOrder(order.id);
      await logLiveOrder({ action: "cancel", request: { id: order.id }, response: ack.raw });
    } catch (err) {
      await logLiveOrder({ action: "cancel", request: { id: order.id }, error: err instanceof Error ? err.message : "cancel failed" });
    }
  }
  for (const pos of account.positions) {
    try {
      const ack = await client.closePosition(pos, pos.markPrice || pos.entryPrice);
      await logLiveOrder({ action: "close", request: { symbol: pos.symbol, size: pos.size }, response: ack.raw });
    } catch (err) {
      await logLiveOrder({ action: "close", request: { symbol: pos.symbol }, error: err instanceof Error ? err.message : "close failed" });
    }
  }
}

export async function writeStopFile(): Promise<void> {
  await writeFile(STOP_PATH, "stop\n");
}

