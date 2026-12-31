# daily-trade-scout

Weekday market-research desk built with `@grok/agent-sdk` 0.5.0.

It fetches public quotes, ranks them by realized volatility, collects market headlines, and collects oil and geopolitics items from Reuters, Al Jazeera, Arab News, CNBC Oil, OPEC, EIA, and IEA. It saves a dated markdown brief in `briefs/`.

The brief is framed for **Sabio Trade** (the main prop account, where most of the note belongs) and a **small Phantom-wallet crypto sleeve** for BTC, SOL, and HYPE. Phantom and Sabio Trade are labels for the reader. This project does not connect to either one.

**This agent does not place live orders.** It has no broker client, no exchange client, and no wallet execution code. It does not sign transactions or send them. Every saved brief says the same thing. Use it for education and research only.

## What it watches

| Id | Market | Sleeve |
| --- | --- | --- |
| SPY, QQQ, IWM, AAPL, MSFT, NVDA, AMZN, XOM | Stocks and index ETFs | Sabio Trade |
| WHEAT (`ZW=F`), CORN (`ZC=F`), SOY (`ZS=F`) | CBOT grains | Sabio Trade |
| COPPER (`HG=F`) | COMEX copper | Sabio Trade |
| WTI (`CL=F`) | NYMEX crude, oil context | Sabio Trade |
| BTC, SOL, HYPE | Crypto | Phantom sleeve |

HYPE uses the Yahoo symbol `HYPE32196-USD`. If that chart is missing, the tool falls back to the CoinGecko `hyperliquid` series.

The strategy watchlist is also in the quote tool: GOLD (`GC=F`), US500 (`ES=F`), US30 (`YM=F`), QQQ, SQQQ, TQQQ, GBPUSD, EURUSD, USDJPY, WTI, BTC, ETH, SOL, and ZEC. Sabio cannot trade NAS100. Use US500, US30, QQQ, SQQQ, or TQQQ instead.

## Strategy scanner

`scanner/` is a rules check with no model and no tokens. It does not place orders. There is no broker client and no wallet client in this script.

It pulls Yahoo prices, checks that the daily, 4h, and 1h trends agree, looks for a break or retest of the previous day's high or low, the Asia and London session highs and lows, and round numbers, then applies the risk and UK timing rules in `bot/skills/daily-desk.md`. An A or A+ setup appends one line to `alerts/YYYY-MM-DD.md` (Europe/London date) and prints that line. The line includes the other side as a paired setup. A B grade by itself is not written.

```bash
npm run scan          # one pass
npm run scan:loop     # repeat every 15 minutes
npm run levels        # today's PDH/PDL, session VWAP, volume profile, z-score, Hyperliquid L2, and CBOE dealer gamma
npm run levels -- --ladder --symbol QQQ
npm run ladder        # gamma summary plus a strike-by-strike ladder
npm run ladder -- QQQ
npm run ladder -- BTC
npm run replay        # one-year research replay of baseline vs filtered exits
npm run trader        # Vest Primary paper loop, live market data, no orders
npm run trader:report # paper and live closed-trade summary
npm run trader:register # one-time Vest API key registration
npm test              # unit tests for levels, order flow, gamma, ladder, trader, and A / A+ grading
```

## Vest Primary auto-trader

`bot/trader/` is a local Node loop for Cameron's Vest **Primary** account. API trading is not available on Vest Capital / funded accounts. The loop uses CBOE gamma, Yahoo QQQ/SPY levels, and Vest marks for `NAS100-PERP` and `SP500-PERP` only. It makes no AI calls.

Paper is the default (`MODE=paper`). Live orders need `MODE=live` and `--confirm-live`. On Windows, `start-trader-paper.bat` runs paper and `start-trader-live.bat` runs live. Hard caps stay in code: 0.25% default risk, 0.5% max, 5x leverage, attached stop, daily -2R / 2 losses / +3R, one position per symbol, two total, 15:15–20:30 UK entries, holiday gate, and a `STOP` file or `npm run trader:kill`.

Vest has no UI for API keys. Copy `.env.example` to `.env`, put the Primary wallet key in `VEST_PRIMARY_PRIVATE_KEY` once, then run `npm run trader:register` or double-click `register-vest-key.bat`. The helper derives the Primary address, creates a signing key, calls `POST /register`, writes `VEST_PRIMARY_ADDR`, `VEST_SIGNING_KEY`, `VEST_API_KEY`, and `VEST_ACCOUNT_GROUP`, then deletes the Primary private key line. Optional Telegram keys send entry, exit, and daily-stop notices.

`scanner/quantLevels.ts` computes session VWAP (±1σ / ±2σ) from the London day, plus volume-profile POC / VAH / VAL. If Yahoo volume is missing or zero, the row is flagged `volume unavailable` and the scan still grades. `scanner/orderFlow.ts` reads Hyperliquid's public `l2Book` and `recentTrades` for BTC, ETH, SOL, XRP, ZEC, and HYPE. A timeout or rate limit leaves order flow unavailable and does not stop the scanner. `scanner/gammaLevels.ts` reads CBOE's free delayed option chains for SPX, SPY, QQQ, GLD, USO, IWM, NVDA, TSLA, and AMD, plus Deribit's public BTC and ETH option summaries. It prints near-term and front-expiry call wall, put wall, gamma flip, net GEX, regime, and an optional strike ladder. Deribit does not publish gamma on that summary, so gamma is computed from mark IV. One failed ticker does not stop the rest of the board. These figures are research only. They do not change the A / A+ trigger rules.

`NTFY_TOPIC` in `.env` sends that same line to `https://ntfy.sh/<topic>`. Leave it empty and push stays off. The topic is 1–64 letters, digits, `_`, or `-`.

Two optional switches stay off unless you set them to `1`: `SCAN_HOT_US_DATA` blocks gold after 13:00 UK, and `SCAN_QQQ_EARNINGS_MISS` blocks a QQQ long until the 1h chart makes a higher low. The scanner cannot see headlines, earnings, midterms, or Iran nights by itself. The brief applies those from the news tools.

Paper results live in `scanner/state.json` (not committed). Two losses or -$400 stops new alerts for the London day. Open risk is capped at $600. A stop is never widened. See `alerts/README.md`.

Volatility is the sample standard deviation of daily log returns over 20 sessions, annualized with `sqrt(252)`. Names with too little history stay unranked.

## Setup

Requires Node.js 22.13 or newer. Do not use Bun.

```bash
npm install
cp .env.example .env   # optional; public sources work with the keys empty
```

API keys are optional. Leave them blank to use Yahoo Finance charts and public RSS.

| Variable | Used when |
| --- | --- |
| `FINNHUB_API_KEY` | Yahoo fails for a stock. Last price only, so that name is not ranked. |
| `ALPHA_VANTAGE_API_KEY` | Yahoo fails for a stock. Daily history, so the rank can include it. |
| `COINGECKO_API_KEY` | Optional demo key for the BTC, SOL, and HYPE fallback. The public endpoint works without it. |
| `NEWSAPI_KEY` | Optional extra business headlines. |

On Cursor hosting, set those names with `npx agent-sdk secret set` and pipe the value on stdin. Do not put secrets in argv.

## Check

```bash
npx agent-sdk validate --dir .
npx tsc --noEmit -p .
npx agent-sdk info --dir . --json
```

Call one tool with no model turn:

```bash
npx agent-sdk tool call fetch_quotes --dir . --input '{}' --json
npx agent-sdk tool call rank_volatility --dir . --input '{}' --json
```

## Run

A model turn needs a Cursor credential (`CURSOR_API_KEY`, or `npx agent-sdk login`).

```bash
npx agent-sdk dev
```

Open the playground URL the command prints. Ask it to run the desk and save today's brief.

One shot, without the playground:

```bash
npx agent-sdk run --dir . --message "Run the weekday research desk and save today's brief. Do not place orders."
```

The weekday schedule is `bot/schedules/weekday-open.md`: `0 7 * * 1-5`, which is 07:00 UTC Monday through Friday. `agent-sdk dev` does not fire schedules. Dispatch it by hand. The HTTP slug is the directory name (`npx agent-sdk info --dir .` prints `slug`). A checkout named `daily-trade-scout` uses:

```bash
curl -X POST http://127.0.0.1:3000/daily-trade-scout/v1/dev/schedules/weekday-open
```

The smoke eval is `evals/smoke.eval.ts`. It needs a Cursor credential:

```bash
npx agent-sdk eval --dir . --tag smoke
```

## Briefs

`save_daily_brief` writes `briefs/YYYY-MM-DD.md`, stores the same markdown in the agent file store, and tags a `daily-brief` artifact. A second run on the same UTC date overwrites that file. See `briefs/README.md`.

## Sources

Quotes come from Yahoo Finance chart data. Crypto can fall back to CoinGecko. Stocks can fall back to Alpha Vantage or Finnhub when those keys are set.

Headlines come from the Yahoo Finance RSS and Google News RSS.

Oil and geopolitics outlets:

- Reuters and OPEC and IEA are read through Google News headlines that cite those sites. Direct Reuters RSS is unpublished, and the OPEC and IEA sites block this agent's direct fetch.
- Al Jazeera, Arab News, CNBC Oil, and EIA are read from their public RSS feeds. Al Jazeera and Arab News are filtered to oil and geopolitics titles.

## Deploy

Do this from your own terminal so the alias token is not captured in a log.

```bash
npx agent-sdk validate --dir .
npx agent-sdk deploy --dir . --dry-run
npx agent-sdk deploy --dir .
```

Hosting egress and the optional secret names are declared in `bot/agent.ts`.
