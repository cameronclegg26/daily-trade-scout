// Paper fills and 3R / stop exits. No orders.

export type PaperTrade = {
  id: string;
  symbol: string;
  side: "long" | "short";
  entry: number;
  stop: number;
  target: number;
  size: number;
  r: number;
  openedAt: number;
  openedOn: string;
  reason: string;
  status: "open" | "win" | "loss";
  exit: number | null;
  rMultiple: number | null;
  closedAt: number | null;
};

export function openPaperTrade(input: Omit<PaperTrade, "status" | "exit" | "rMultiple" | "closedAt" | "id"> & { id?: string }): PaperTrade {
  return {
    ...input,
    id: input.id ?? `${input.symbol}-${input.openedAt}`,
    status: "open",
    exit: null,
    rMultiple: null,
    closedAt: null,
  };
}

export function markPaperTrade(
  trade: PaperTrade,
  bar: { high: number; low: number; close: number; time: number },
): PaperTrade {
  if (trade.status !== "open") return trade;
  const hitStop = trade.side === "long" ? bar.low <= trade.stop : bar.high >= trade.stop;
  const hitTarget = trade.side === "long" ? bar.high >= trade.target : bar.low <= trade.target;
  if (hitStop) {
    return closePaper(trade, trade.stop, -1, bar.time);
  }
  if (hitTarget) {
    return closePaper(trade, trade.target, 3, bar.time);
  }
  return trade;
}

export function paperCsvRow(trade: PaperTrade, extra: Record<string, string | number> = {}): string {
  const cols = [
    trade.openedOn,
    new Date(trade.openedAt).toISOString(),
    trade.symbol,
    trade.side,
    trade.entry,
    trade.stop,
    trade.target,
    trade.size,
    trade.reason,
    trade.status,
    trade.exit ?? "",
    trade.rMultiple ?? "",
    extra.riskUsd ?? "",
  ];
  return cols.map(csv).join(",");
}

export const PAPER_CSV_HEADER =
  "date,openedAt,symbol,side,entry,stop,target,size,reason,status,exit,rMultiple,riskUsd";

function closePaper(trade: PaperTrade, exit: number, rMultiple: number, time: number): PaperTrade {
  return {
    ...trade,
    status: rMultiple > 0 ? "win" : "loss",
    exit,
    rMultiple,
    closedAt: time,
  };
}

function csv(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
}
