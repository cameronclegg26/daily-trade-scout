// Summarise paper or live closed trades from CSV.

import { readFile } from "node:fs/promises";

export type ClosedRow = {
  rMultiple: number;
  status: string;
};

export type TradeReport = {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  expectancyR: number | null;
  profitFactor: number | null;
  maxDrawdownR: number;
  netR: number;
};

export function summarizeTrades(rows: readonly ClosedRow[]): TradeReport {
  const closed = rows.filter((row) => Number.isFinite(row.rMultiple));
  const wins = closed.filter((row) => row.rMultiple > 0);
  const losses = closed.filter((row) => row.rMultiple < 0);
  const grossWin = wins.reduce((sum, row) => sum + row.rMultiple, 0);
  const grossLoss = Math.abs(losses.reduce((sum, row) => sum + row.rMultiple, 0));
  let equity = 0;
  let peak = 0;
  let maxDd = 0;
  for (const row of closed) {
    equity += row.rMultiple;
    peak = Math.max(peak, equity);
    maxDd = Math.min(maxDd, equity - peak);
  }
  return {
    trades: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? wins.length / closed.length : 0,
    expectancyR: closed.length ? closed.reduce((sum, row) => sum + row.rMultiple, 0) / closed.length : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Number.POSITIVE_INFINITY : null,
    maxDrawdownR: maxDd,
    netR: equity,
  };
}

export async function loadClosedCsv(path: string): Promise<ClosedRow[]> {
  let text = "";
  try {
    text = await readFile(path, "utf8");
  } catch {
    return [];
  }
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length <= 1) return [];
  const header = splitCsv(lines[0]!);
  const rIdx = header.indexOf("rMultiple");
  const statusIdx = header.indexOf("status");
  const out: ClosedRow[] = [];
  for (const line of lines.slice(1)) {
    const cols = splitCsv(line);
    const status = statusIdx >= 0 ? cols[statusIdx] ?? "" : "";
    const r = Number(rIdx >= 0 ? cols[rIdx] : "");
    if (status === "open" || !Number.isFinite(r)) continue;
    out.push({ rMultiple: r, status });
  }
  return out;
}

export function formatReport(title: string, report: TradeReport): string {
  const pf = report.profitFactor == null || !Number.isFinite(report.profitFactor) ? "-" : report.profitFactor.toFixed(2);
  const exp = report.expectancyR == null ? "-" : report.expectancyR.toFixed(2);
  return [
    title,
    `trades ${report.trades}`,
    `win rate ${(report.winRate * 100).toFixed(1)}%`,
    `expectancy ${exp} R`,
    `profit factor ${pf}`,
    `max DD ${report.maxDrawdownR.toFixed(2)} R`,
    `net ${report.netR.toFixed(2)} R`,
  ].join(" | ");
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === "\"" && line[i + 1] === "\"") {
        cur += "\"";
        i += 1;
      } else if (ch === "\"") quoted = false;
      else cur += ch;
    } else if (ch === "\"") quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
