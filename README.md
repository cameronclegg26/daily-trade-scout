# daily-trade-scout

Weekday market-research desk built with `@grok/agent-sdk` 0.5.0.

It fetches public quotes, ranks them by realized volatility, collects market headlines, and collects oil and geopolitics items from Reuters, Al Jazeera, Arab News, CNBC Oil, OPEC, EIA, and IEA. It saves a dated markdown brief in `briefs/`.

The brief is framed for **Sabio Trade** (the main prop account, where most of the note belongs) and a **small Phantom-wallet crypto sleeve** for BTC, SOL, and HYPE. Phantom and Sabio Trade are labels for the reader. This project does not connect to either one.

**The research agent in `bot/` does not place orders.** It has no broker client and it does not sign transactions. Every saved brief says the same thing.

`propr/` is a separate connector for the [Propr trading API](https://www.propr.xyz/developers). It defaults to the free Beta sandbox and to dry-run, so a normal run does not POST an order. Live orders also need `PROPR_ENV=live`, `PROPR_ALLOW_LIVE=YES`, and an API key that starts with `pk_live_`.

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
```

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

## Propr Beta sandbox

Use this when you want the same A / A+ rules on Propr. B setups are ignored. The scanner script itself is unchanged and still only writes alerts.

The connector trades Propr perps: BTC, ETH, SOL, XRP, `xyz:SP500`, `xyz:XYZ100`, `xyz:CL`, and `xyz:GOLD`. Signals still come from Yahoo bars. `xyz:SP500` uses `^GSPC`. `xyz:XYZ100` uses `^NDX` as a proxy (XYZ100 is trade.xyz's own index, not the Nasdaq-100). Gold and oil use the same `GC=F` and `CL=F` series as the scanner.

### Get a free Beta key

1. Open [https://app.beta.propr.xyz](https://app.beta.propr.xyz) and sign in.
2. Open **Settings** and generate an API key.
3. Copy `.env.example` to `.env`.
4. Put the key in `PROPR_API_KEY`. Leave `PROPR_ENV=beta` and `PROPR_DRY_RUN=true` until a later step.

The key is read from the environment. It is not printed and it is not committed. `.env` is gitignored.

### Check the API

```bash
npm run propr:check
```

That calls `GET /health`, `GET /health/services`, and, when `PROPR_API_KEY` is set, `GET /users/me`. It also prints public leverage limits when that route answers. It does not place an order.

### Dry-run and the Beta sandbox

```bash
npm run propr:dry       # one pass, forces dry-run, no order POST
npm run propr:sandbox   # every 15 minutes
```

On the ThinkCentre, double-click `start-propr-sandbox.bat`. The command window title is `Propr Sandbox Bot`. With the default `.env`, that loop is a dry-run.

To send orders to the Beta sandbox, set `PROPR_DRY_RUN=false`, keep `PROPR_ENV=beta`, set the Beta key, then run `npm run propr:sandbox` again. Beta orders go to `https://api.beta.propr.xyz/v1`.

### 5k and 10k profiles

`PROPR_ACCOUNT_PROFILE=5k` is the default. It matches the $45 Pro 1-Step $5K account and its 5% / $250 static max drawdown, with tighter desk limits:

| Profile | Account | Risk | Daily loss cap | Max open risk | Daily stop |
| --- | --- | --- | --- | --- | --- |
| `5k` | $5,000 | $25 (0.5%) | $50 | $75 | 2 losses |
| `10k` | $10,000 | $50 (0.5%) | $100 | $150 | 2 losses |

Set `PROPR_ACCOUNT_PROFILE=10k` and restart the bot to use the $10K plan. `RISK_USD` can raise the risk, but not past 1% of the account ($50 on 5k, $100 on 10k). The bot refuses to start if the override is higher.

The day is the Europe/London date. Two losses or the daily loss cap stops new entries. No new entry before 15:15 UK. The log line is `WATCH ONLY (before 15:15 UK rule)`. Size is `RISK_USD / abs(entry - stop)`, rounded down to the venue step. A size below the minimum is skipped. Every entry carries a stop and a 2R target. At 1R the bot closes half and moves the stop to entry. A stop is never widened. One symbol does not flip direction on the same London day.

### Live accounts

Do this only after the Beta sandbox behaves the way you want.

1. Set `PROPR_ENV=live`.
2. Set `PROPR_ALLOW_LIVE=YES` (the word must be exact).
3. Set `PROPR_API_KEY` to a key that starts with `pk_live_`.
4. Set `PROPR_DRY_RUN=false` when you want real orders.

If any one of those is missing, the bot refuses to start. Live orders go only to `https://api.propr.xyz/v1`.

### ThinkCentre commands

From the repo folder, in `cmd`:

```bat
copy .env.example .env
npm install
npm run propr:check
npm run propr:dry
start-propr-sandbox.bat
```

Node.js 22.13 or newer is required. Do not use Bun.

### Endpoints

Checked from this workspace without an API key:

| Call | Result |
| --- | --- |
| `GET https://api.beta.propr.xyz/v1/health` | 200 `{"status":"OK"}` |
| `GET https://api.beta.propr.xyz/v1/health/services` | 200, `core` is `OK`. The body also includes `gateway`, `identity`, `analytics`, and `risk`. |
| `GET https://api.propr.xyz/v1/health` and `/health/services` | 200, same idea |
| `GET https://api.propr.xyz/v1/leverage-limits/effective` | 200. Overrides include `xyz:SP500`, `xyz:XYZ100`, `xyz:CL`, and `xyz:GOLD`. |
| `GET https://api.beta.propr.xyz/v1/leverage-limits/effective` | 200. The sample overrides were only BTC and ETH. |

Confirm these with your Beta key before trusting a sandbox fill:

| Call | Why |
| --- | --- |
| `GET /users/me` | 401 without a key |
| `GET /challenge-attempts?status=active` | 401 without a key. This is how the bot finds `accountId`. |
| `GET /challenges` | The public docs say no auth. Beta and live both returned 401 `unauthorized` without a key. |
| `GET /accounts/{accountId}/positions` | Not called. Needs your account id. |
| `POST /accounts/{accountId}/orders` | Not called. The body matches the public docs: `exchange: "hyperliquid"`, `productType: "perp"`, `quote: "USDC"`, a ULID `intentId`, and `orderGroupId` when the entry, stop, and target go together. |
| `POST /accounts/{accountId}/orders/{orderId}/cancel` | Not called. The public docs have no modify route. A breakeven stop is cancel, then a new `stop_market`. Confirm that on Beta. |
| `GET /accounts/{accountId}/margin-config/{asset}` | Confirm `xyz:SP500`, `xyz:XYZ100`, `xyz:CL`, and `xyz:GOLD` on Beta, and confirm the minimum quantity. Crypto minimums come from the Propr docs. HIP-3 steps come from Hyperliquid `szDecimals`. |

`PROPR_API_URL` and `PROPR_WS_URL` can override the hosts. Beta refuses `api.propr.xyz`. Live refuses any host other than `api.propr.xyz`.

## Deploy

Do this from your own terminal so the alias token is not captured in a log.

```bash
npx agent-sdk validate --dir .
npx agent-sdk deploy --dir . --dry-run
npx agent-sdk deploy --dir .
```

Hosting egress and the optional secret names are declared in `bot/agent.ts`.
