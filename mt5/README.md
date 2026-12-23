# MT5 $50K demo runner

Standalone Windows runner for a 1-month forward test on a **$50,000 MetaTrader 5 demo** account.

It uses the same A / A+ rules as `scanner/rules.ts`: daily, 4H, and 1H alignment, plus a break or retest of PDH/PDL, Asia high/low, London high/low, and round numbers. There are no model calls and no tokens.

The research desk in `bot/` and the scanner in `scanner/` still do not place orders. This folder is the only MT5 execution path.

## Safety

- Default is `MT5_DRY_RUN=true`. A normal start logs intended orders and does not send them.
- On startup, and again before every order, the runner checks `account_info().trade_mode == ACCOUNT_TRADE_MODE_DEMO` and `terminal_info().trade_allowed == True`.
- A live account is refused unless `MT5_ALLOW_LIVE=YES` is set exactly.
- Passwords stay in `.env`. They are not printed and they are not committed.

## $50K rules

| Limit | Value |
| --- | --- |
| Account | $50,000 demo |
| Risk per trade | 0.5% = $250 |
| Daily stop | 2 losses, or $500 |
| Max open risk | $750 |
| Entries | A or A+ only |
| Session | `WATCH ONLY` before 15:15 Europe/London |
| Direction | One direction per symbol per London day |
| Exit | Hard SL and 2R TP on entry. At 1R close 50% and move SL to entry. Never widen a stop. |
| Weekend | Optional Friday 20:00 UK flatten (`MT5_FRIDAY_FLATTEN`, default on) |

Lot size uses live `symbol_info`: `trade_tick_value`, `trade_tick_size`, `volume_min`, `volume_max`, `volume_step`. Size is rounded **down** so planned risk never exceeds $250. If the minimum lot would risk more than $250, the trade is skipped.

## Windows setup (ThinkCentre)

1. Install [MetaTrader 5](https://www.metatrader5.com/) and log into the $50K **demo** account.
2. Turn on **Algo Trading** in the MT5 toolbar.
3. Install Node.js 22.13 or newer. Do not use Bun.
4. Install Python 3 from [python.org](https://www.python.org/downloads/). Tick **Add python.exe to PATH**.
5. In the repo folder:

```bat
copy .env.example .env
npm install
py -3 -m pip install -r mt5/requirements.txt
mt5-check.bat
```

`mt5-check.bat` prints balance, equity, demo vs live, Algo Trading status, and the broker symbol matched for each desk name.

Leave `MT5_DRY_RUN=true` until the check looks right. Then:

```bat
start-mt5-demo.bat
```

That window stays open and repeats every 15 minutes. To send real **demo** orders, set `MT5_DRY_RUN=false` in `.env` and start again.

Keep MT5 open while the runner is open. The Python package talks to the running terminal. It does not log in through a web API.

## Commands

```bat
npm run mt5:check
npm run mt5:dry
npm run mt5:demo
npm test
```

`npm test` runs the TypeScript unit tests and the Python guard / mock-bridge tests. It uses `py -3` on Windows.

- `mt5:check` — connection diagnostic. No orders.
- `mt5:dry` — one pass, forces dry-run.
- `mt5:demo` — 15-minute loop. Honours `MT5_DRY_RUN`.

## Symbol mapping

The runner looks in Market Watch for common aliases:

| Desk id | Aliases |
| --- | --- |
| GOLD | `XAUUSD`, `GOLD` |
| NAS100 | `NAS100`, `USTEC`, `US100` |
| US500 | `US500`, `SP500`, `SPX500` |
| OIL | `USOIL`, `WTI`, `XTIUSD` |
| BTC / ETH | `BTCUSD`, `ETHUSD` |
| EURUSD / GBPUSD / USDJPY / US30 | same names, plus broker suffixes such as `.a` or `m` |

Override a name in `.env` when the broker uses something else:

```
MT5_SYMBOL_GOLD=XAUUSD.a
MT5_SYMBOL_NAS100=USTEC
```

## Journal and restarts

Daily state lives in `mt5/state.json` (not committed): London date, losses, direction lock, partial-taken flags, tickets.

The 1-month journal is:

- `mt5/journal/trades.csv`
- `mt5/journal/trades.jsonl`
- `mt5/journal/daily-pnl.csv`

Restarting the runner reloads that state. It does not reset the London-day loss count.

## Optional `.env` keys

| Key | Default | Meaning |
| --- | --- | --- |
| `MT5_DRY_RUN` | `true` | `false` sends demo orders |
| `MT5_ALLOW_LIVE` | empty | must be exactly `YES` to trade a live account |
| `MT5_FRIDAY_FLATTEN` | `true` | flatten non-crypto at Friday 20:00 UK |
| `MT5_PATH` | empty | full path to `terminal64.exe` if initialize cannot find it |
| `MT5_LOGIN` / `MT5_PASSWORD` / `MT5_SERVER` | empty | only if the terminal is not already logged in |
| `MT5_PYTHON` | `py` on Windows | Python launcher |
| `MT5_SYMBOL_*` | empty | broker symbol override |

This runner is for a demo forward test. It is not investment advice.
