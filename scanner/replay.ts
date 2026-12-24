// One-year research replay. Paper only. No orders.

import { writeFile } from "node:fs/promises";
import { londonClock, londonDate, timingBlock } from "./clock.js";
import { computeQuantLevels } from "./quantLevels.js";
import { alertable, dayChangePercent, evaluateSymbol, type Setup } from "./rules.js";
import { WATCHLIST, type Spec } from "./universe.js";
import { fetchBars, resample4h, type Bar } from "./yahoo.js";

const START = Date.parse("2025-12-24T00:00:00Z");
const END = Date.parse("2026-12-24T23:59:59Z");
const SPLIT = "2026-06-24";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const RISK = 200;
const DAY_LOSS = 400;
const MAX_LOSSES = 2;
const MAX_OPEN = 3;
const FILTER_SYMBOLS = new Set(["US500", "QQQ", "USDJPY"]);

type ExitMode = "half_2r" | "full_2r" | "full_3r" | "atr_trail";

type Pack = { spec: Spec; daily: Bar[]; h1: Bar[] };

type OpenTrade = {
  symbol: string;
  side: "long" | "short";
  grade: "A" | "A+";
  entry: number;
  stop: number;
  r: number;
  openedAt: number;
  openedOn: string;
  partial: boolean;
  atr: number;
};

type ClosedTrade = OpenTrade & {
  closedOn: string;
  pnl: number;
  rMultiple: number;
  status: "win" | "loss" | "scratch";
};

type Book = {
  date: string;
  dayPnl: number;
  losses: number;
  open: OpenTrade[];
};

type Report = {
  name: string;
  trades: number;
  wins: number;
  losses: number;
  scratches: number;
  winRate: number;
  netPnl: number;
  avgWinR: number | null;
  avgLossR: number | null;
  expectancyR: number | null;
  profitFactor: number | null;
  maxDrawdown: number;
  firstHalf: Split;
  secondHalf: Split;
  bySymbol: Array<{ symbol: string; trades: number; pnl: number; winRate: number }>;
};

type Split = {
  trades: number;
  netPnl: number;
  winRate: number;
  expectancyR: number | null;
};

async function main(): Promise<void> {
  const packs: Pack[] = [];
  for (const spec of WATCHLIST) {
    const [daily, h1] = await Promise.all([fetchBars(spec.yahoo, "1d", "2y"), fetchBars(spec.yahoo, "1h", "2y")]);
    if (daily.length < 60 || h1.length < 60) throw new Error(`${spec.id} short history`);
    packs.push({ spec, daily, h1 });
    console.error(`loaded ${spec.id}`);
  }

  const stamps = [...new Set(packs.flatMap((pack) => pack.h1.map((bar) => bar.time)))]
    .filter((time) => time >= START && time <= END)
    .sort((a, b) => a - b);

  const runs: Array<{ name: string; symbols: Set<string> | null; filter: boolean; exit: ExitMode }> = [
    { name: "baseline_all_half_2r", symbols: null, filter: false, exit: "half_2r" },
    { name: "filtered_half_2r", symbols: FILTER_SYMBOLS, filter: true, exit: "half_2r" },
    { name: "filtered_full_2r", symbols: FILTER_SYMBOLS, filter: true, exit: "full_2r" },
    { name: "filtered_full_3r", symbols: FILTER_SYMBOLS, filter: true, exit: "full_3r" },
    { name: "filtered_atr_trail", symbols: FILTER_SYMBOLS, filter: true, exit: "atr_trail" },
  ];

  const reports = runs.map((run) => replay(packs, stamps, run));
  const payload = {
    window: { start: "2025-12-24", end: "2026-12-24", split: SPLIT },
    method:
      "Hourly paper replay. 15m Yahoo history is only 60 days, so session VWAP, VAH/VAL, and Asia/London levels use 1h bars. Filtered runs keep US500, QQQ, and USDJPY. Fade when |z|>=1.5 or price is within 0.25% of PDH/PDL/VAH/VAL. Continuation only when price is on the VWAP side of the trade and 1h ATR is at least its recent average. Risk stays $200 with a 2-loss / $400 day cap.",
    reports,
  };
  await writeFile("/opt/cursor/artifacts/strategy_year_filtered_replay.json", `${JSON.stringify(payload, null, 2)}\n`);
  for (const report of reports) printReport(report);
}

function replay(
  packs: Pack[],
  stamps: number[],
  run: { name: string; symbols: Set<string> | null; filter: boolean; exit: ExitMode },
): Report {
  const ends = packs.map(() => 0);
  let book: Book = { date: londonClock(new Date(stamps[0] ?? START)).date, dayPnl: 0, losses: 0, open: [] };
  const closed: ClosedTrade[] = [];
  let equity = 0;
  let peak = 0;
  let maxDd = 0;

  for (const time of stamps) {
    const now = new Date(time + HOUR - 1);
    const clock = londonClock(now);
    if (book.date !== clock.date) book = { date: clock.date, dayPnl: 0, losses: 0, open: book.open };

    const sliced = packs.map((pack, index) => {
      while (ends[index]! < pack.h1.length && pack.h1[ends[index]!]!.time <= time) ends[index] = ends[index]! + 1;
      return viewPack(pack, ends[index]!, time, clock.date);
    });

    for (const pack of sliced) {
      const still: OpenTrade[] = [];
      for (const trade of book.open) {
        if (trade.symbol !== pack.spec.id) {
          still.push(trade);
          continue;
        }
        const done = markTrade(trade, pack.h1, time, run.exit);
        if (!done) {
          still.push(trade);
          continue;
        }
        closed.push({ ...trade, ...done, closedOn: clock.date });
        book.dayPnl += done.pnl;
        if (done.pnl < 0) book.losses += 1;
        equity += done.pnl;
        peak = Math.max(peak, equity);
        maxDd = Math.min(maxDd, equity - peak);
      }
      book.open = still;
    }

    if (timingBlock(clock)?.includes("weekend")) {
      for (const trade of book.open) {
        closed.push({
          ...trade,
          closedOn: clock.date,
          pnl: 0,
          rMultiple: 0,
          status: "scratch",
        });
      }
      book.open = [];
    }

    const oil = sliced.find((pack) => pack.spec.id === "OIL");
    const us500 = sliced.find((pack) => pack.spec.id === "US500");
    const ctx = {
      now,
      clock,
      oilChangePercent: oil ? dayChangePercent(oil.daily) : null,
      us500ChangePercent: us500 ? dayChangePercent(us500.daily) : null,
      hotUsData: false,
      qqqEarningsMiss: false,
    };

    for (const pack of sliced) {
      if (run.symbols && !run.symbols.has(pack.spec.id)) continue;
      if (pack.daily.length < 50 || pack.h1.length < 50) continue;
      if (pack.h1.at(-1)?.time !== time) continue;
      if (book.open.length >= MAX_OPEN) break;
      if (book.losses >= MAX_LOSSES || book.dayPnl <= -DAY_LOSS) break;
      const plan = evaluateSymbol(pack.spec, pack.daily, pack.h1, pack.h4, pack.session, ctx, { confluence: false });
      const levels = computeQuantLevels({ daily: pack.daily, intraday: pack.session, clock, price: plan.price });
      for (const setup of [plan.long, plan.short]) {
        if (setup.grade === "B" || setup.stop == null || setup.r == null) continue;
        if (!alertable(setup, clock).ok) continue;
        if (book.open.some((trade) => trade.symbol === setup.symbol)) continue;
        if (book.open.some((trade) => trade.symbol === setup.symbol && trade.side !== setup.side)) continue;
        if (run.filter && !passesFilter(setup, levels, pack.h1)) continue;
        book.open.push({
          symbol: setup.symbol,
          side: setup.side,
          grade: setup.grade === "A+" ? "A+" : "A",
          entry: setup.entry,
          stop: setup.stop,
          r: setup.r,
          openedAt: now.getTime(),
          openedOn: clock.date,
          partial: false,
          atr: atr(pack.h1, 14) ?? setup.r,
        });
        if (book.open.length >= MAX_OPEN) break;
      }
    }
  }

  return summarize(run.name, closed, maxDd);
}

function passesFilter(
  setup: Setup,
  levels: ReturnType<typeof computeQuantLevels>,
  h1: readonly Bar[],
): boolean {
  const price = setup.entry;
  const z = levels.zScore;
  const near = (value: number | null) => value != null && Math.abs(price - value) / Math.max(Math.abs(price), 1e-9) <= 0.0025;
  const stretched = z != null && Math.abs(z) >= 1.5;
  const fadeLong = setup.side === "long" && ((z != null && z <= -1.5) || near(levels.pdl) || near(levels.profile.val));
  const fadeShort = setup.side === "short" && ((z != null && z >= 1.5) || near(levels.pdh) || near(levels.profile.vah));
  if (fadeLong || fadeShort) return true;
  if (stretched || near(levels.pdh) || near(levels.pdl) || near(levels.profile.vah) || near(levels.profile.val)) {
    return false;
  }
  const vwap = levels.vwap.vwap;
  if (vwap == null) return false;
  const aligned = setup.side === "long" ? price >= vwap : price <= vwap;
  const current = atr(h1, 14);
  const baseline = atrAverage(h1, 14, 20);
  const regime = current != null && baseline != null && current >= baseline * 0.9;
  return aligned && regime;
}

function markTrade(
  trade: OpenTrade,
  bars: readonly Bar[],
  time: number,
  exit: ExitMode,
): { pnl: number; rMultiple: number; status: "win" | "loss" | "scratch" } | null {
  const relevant = bars.filter((bar) => bar.time >= trade.openedAt && bar.time <= time);
  if (relevant.length === 0) return null;
  const high = Math.max(...relevant.map((bar) => bar.high));
  const low = Math.min(...relevant.map((bar) => bar.low));
  if (exit === "half_2r") {
    const hitStop = trade.side === "long" ? low <= trade.stop : high >= trade.stop;
    const half = trade.side === "long" ? trade.entry + trade.r : trade.entry - trade.r;
    const target = trade.side === "long" ? trade.entry + 2 * trade.r : trade.entry - 2 * trade.r;
    const hitHalf = trade.side === "long" ? high >= half : low <= half;
    const hitTarget = trade.side === "long" ? high >= target : low <= target;
    if (!trade.partial && hitStop) return closed(-RISK, "loss");
    if (!trade.partial && hitHalf) {
      trade.partial = true;
      trade.stop = trade.entry;
    }
    if (trade.partial && (trade.side === "long" ? low <= trade.stop : high >= trade.stop)) return closed(RISK / 2, "scratch");
    if (trade.partial && hitTarget) return closed(RISK * 1.5, "win");
    return null;
  }
  if (exit === "atr_trail") {
    const last = relevant.at(-1)!;
    if (trade.side === "long") {
      trade.stop = Math.max(trade.stop, high - 1.5 * trade.atr);
      if (low <= trade.stop) return closed(((trade.stop - trade.entry) / trade.r) * RISK, trade.stop >= trade.entry ? "scratch" : "loss");
    } else {
      trade.stop = Math.min(trade.stop, low + 1.5 * trade.atr);
      if (high >= trade.stop) return closed(((trade.entry - trade.stop) / trade.r) * RISK, trade.stop <= trade.entry ? "scratch" : "loss");
    }
    void last;
    return null;
  }
  const multiple = exit === "full_3r" ? 3 : 2;
  const target = trade.side === "long" ? trade.entry + multiple * trade.r : trade.entry - multiple * trade.r;
  const hitStop = trade.side === "long" ? low <= trade.stop : high >= trade.stop;
  const hitTarget = trade.side === "long" ? high >= target : low <= target;
  if (hitStop) return closed(-RISK, "loss");
  if (hitTarget) return closed(RISK * multiple, "win");
  return null;
}

function closed(pnl: number, status: "win" | "loss" | "scratch") {
  return { pnl, rMultiple: pnl / RISK, status };
}

function summarize(name: string, closed: ClosedTrade[], maxDrawdown: number): Report {
  const wins = closed.filter((trade) => trade.pnl > 0);
  const losses = closed.filter((trade) => trade.pnl < 0);
  const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const symbols = [...new Set(closed.map((trade) => trade.symbol))];
  return {
    name,
    trades: closed.length,
    wins: wins.length,
    losses: losses.length,
    scratches: closed.filter((trade) => trade.pnl === 0).length,
    winRate: closed.length ? wins.length / closed.length : 0,
    netPnl: closed.reduce((sum, trade) => sum + trade.pnl, 0),
    avgWinR: wins.length ? wins.reduce((sum, trade) => sum + trade.rMultiple, 0) / wins.length : null,
    avgLossR: losses.length ? losses.reduce((sum, trade) => sum + trade.rMultiple, 0) / losses.length : null,
    expectancyR: closed.length ? closed.reduce((sum, trade) => sum + trade.rMultiple, 0) / closed.length : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Number.POSITIVE_INFINITY : null,
    maxDrawdown,
    firstHalf: split(closed.filter((trade) => trade.closedOn <= SPLIT)),
    secondHalf: split(closed.filter((trade) => trade.closedOn > SPLIT)),
    bySymbol: symbols.map((symbol) => {
      const rows = closed.filter((trade) => trade.symbol === symbol);
      return {
        symbol,
        trades: rows.length,
        pnl: rows.reduce((sum, trade) => sum + trade.pnl, 0),
        winRate: rows.length ? rows.filter((trade) => trade.pnl > 0).length / rows.length : 0,
      };
    }),
  };
}

function split(rows: ClosedTrade[]): Split {
  return {
    trades: rows.length,
    netPnl: rows.reduce((sum, trade) => sum + trade.pnl, 0),
    winRate: rows.length ? rows.filter((trade) => trade.pnl > 0).length / rows.length : 0,
    expectancyR: rows.length ? rows.reduce((sum, trade) => sum + trade.rMultiple, 0) / rows.length : null,
  };
}

function viewPack(pack: Pack, end: number, time: number, date: string) {
  const h1All = pack.h1.slice(Math.max(0, end - 1600), end);
  const h1 = h1All.filter((bar) => bar.time >= time - 60 * DAY);
  const session = h1.filter((bar) => bar.time >= time - 3 * DAY);
  const completed = pack.daily.filter((bar) => londonDate(bar.time) < date).slice(-260);
  const today = session.filter((bar) => londonDate(bar.time) === date);
  const daily = today.length
    ? [
        ...completed,
        {
          time: today[0]!.time,
          open: today[0]!.open,
          high: Math.max(...today.map((bar) => bar.high)),
          low: Math.min(...today.map((bar) => bar.low)),
          close: today.at(-1)!.close,
        },
      ]
    : completed;
  return { spec: pack.spec, daily, h1, h4: resample4h(h1), session };
}

function atr(bars: readonly Bar[], period: number): number | null {
  if (bars.length < period + 1) return null;
  let sum = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    const bar = bars[i];
    const prev = bars[i - 1];
    if (!bar || !prev) return null;
    sum += Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close));
  }
  return sum / period;
}

function atrAverage(bars: readonly Bar[], period: number, lookback: number): number | null {
  if (bars.length < period + lookback) return null;
  let sum = 0;
  for (let i = 0; i < lookback; i++) {
    const slice = bars.slice(0, bars.length - i);
    const value = atr(slice, period);
    if (value == null) return null;
    sum += value;
  }
  return sum / lookback;
}

function printReport(report: Report): void {
  console.log(
    [
      report.name,
      `pnl ${report.netPnl.toFixed(0)}`,
      `trades ${report.trades}`,
      `win ${(report.winRate * 100).toFixed(1)}%`,
      `avgWinR ${fmt(report.avgWinR)}`,
      `avgLossR ${fmt(report.avgLossR)}`,
      `expR ${fmt(report.expectancyR)}`,
      `pf ${fmt(report.profitFactor)}`,
      `maxDD ${report.maxDrawdown.toFixed(0)}`,
      `H1 ${report.firstHalf.netPnl.toFixed(0)}/${report.firstHalf.trades}`,
      `H2 ${report.secondHalf.netPnl.toFixed(0)}/${report.secondHalf.trades}`,
    ].join(" | "),
  );
  for (const row of report.bySymbol) {
    console.log(`  ${row.symbol} trades ${row.trades} pnl ${row.pnl.toFixed(0)} win ${(row.winRate * 100).toFixed(1)}%`);
  }
}

function fmt(value: number | null): string {
  return value == null || !Number.isFinite(value) ? "-" : value.toFixed(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
