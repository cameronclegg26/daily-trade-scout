import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { loadLiveConfluence } from "../../scanner/confluence.js";
import { fetchGammaBoard } from "../../scanner/gammaLevels.js";
import { WATCHLIST, type Spec } from "../../scanner/universe.js";

const XRP: Spec = { id: "XRP", name: "XRP", yahoo: "XRP-USD", kind: "crypto", round: 0.01, digits: 4 };

export default defineTool({
  description: prompt`
    Compute today's institutional levels for the strategy watchlist:
    PDH/PDL, Asia, London, and New York highs and lows, the 15-minute US opening range, session VWAP with 1 and 2 sigma bands,
    volume-profile POC/VAH/VAL, VWAP z-score, Hyperliquid L2 walls for mapped crypto perps,
    and dealer gamma walls, front-expiry walls, flip, regime, and strike ladder for CBOE names plus Deribit BTC and ETH.
    Public Yahoo, Hyperliquid, CBOE, and Deribit data only. Read-only. Never places an order.
    If Yahoo volume is missing, volumeAvailable is false. If Hyperliquid, CBOE, or Deribit is down, that feed is marked unavailable.
  `,
  inputSchema: z.object({
    ids: z
      .array(z.string().min(1).max(24))
      .max(16)
      .optional()
      .describe("Watchlist ids. Omit this to load GOLD, indices, FX, oil, BTC, ETH, SOL, ZEC, and XRP."),
  }),
  effect: "read",
  async execute({ ids }) {
    const selected = selectSpecs(ids);
    if (!selected.ok) {
      return { researchOnly: true as const, ok: false as const, error: selected.error, knownIds: knownLevelIds() };
    }
    const rows = [];
    const gamma = await fetchGammaBoard();
    for (const spec of selected.specs) {
      try {
        const snap = await loadLiveConfluence(spec);
        rows.push({
          id: spec.id,
          ok: true as const,
          price: snap.levels.price,
          pdh: snap.levels.pdh,
          pdl: snap.levels.pdl,
          asiaHigh: snap.levels.asiaHigh,
          asiaLow: snap.levels.asiaLow,
          londonHigh: snap.levels.londonHigh,
          londonLow: snap.levels.londonLow,
          nyHigh: snap.levels.nyHigh,
          nyLow: snap.levels.nyLow,
          nyDate: snap.levels.nyDate,
          or15High: snap.levels.or15High,
          or15Low: snap.levels.or15Low,
          vwap: snap.levels.vwap,
          profile: snap.levels.profile,
          zScore: snap.levels.zScore,
          nearest: snap.levels.nearest,
          sweeps: snap.levels.sweeps.filter((flag) => flag.swept),
          volumeAvailable: snap.levels.volumeAvailable,
          orderFlow: snap.orderFlow,
          note: snap.note,
        });
      } catch (err) {
        rows.push({
          id: spec.id,
          ok: false as const,
          error: err instanceof Error ? err.message : "levels fetch failed",
        });
      }
    }
    return {
      researchOnly: true as const,
      ok: true as const,
      instruments: rows,
      gamma,
      note: "Research levels only. Missing Yahoo volume is flagged. Hyperliquid and CBOE failures stay non-blocking. This tool does not place orders.",
    };
  },
});

function knownLevelIds(): string[] {
  return [...WATCHLIST.map((spec) => spec.id), "XRP"];
}

function selectSpecs(ids: string[] | undefined): { ok: true; specs: Spec[] } | { ok: false; error: string } {
  const universe = [...WATCHLIST];
  if (!universe.some((spec) => spec.id === "XRP")) universe.push(XRP);
  if (!ids || ids.length === 0) return { ok: true, specs: universe };
  const specs: Spec[] = [];
  const missing: string[] = [];
  for (const raw of ids) {
    const id = raw.trim().toUpperCase();
    const found = universe.find((spec) => spec.id === id);
    if (!found) missing.push(id);
    else if (!specs.some((spec) => spec.id === found.id)) specs.push(found);
  }
  if (missing.length > 0) {
    return { ok: false, error: `Unknown instrument id: ${missing.join(", ")}. Known ids: ${knownLevelIds().join(", ")}.` };
  }
  return { ok: true, specs };
}
