"""Demo-only and Algo Trading gates. No MetaTrader5 import, so tests run on Linux."""

from __future__ import annotations

ACCOUNT_TRADE_MODE_DEMO = 0
ACCOUNT_TRADE_MODE_CONTEST = 1
ACCOUNT_TRADE_MODE_REAL = 2

LIVE_REFUSAL = (
    "Refusing to trade a live MT5 account. Set MT5_ALLOW_LIVE=YES only if you "
    "explicitly intend to leave demo. The default path is demo-only."
)
ALGO_REFUSAL = (
    "Algo Trading is off. Enable AutoTrading / Algo Trading in the MT5 terminal "
    "(terminal_info().trade_allowed must be True) before any order."
)


def trade_mode_name(trade_mode: int | None) -> str:
    if trade_mode == ACCOUNT_TRADE_MODE_DEMO:
        return "demo"
    if trade_mode == ACCOUNT_TRADE_MODE_CONTEST:
        return "contest"
    if trade_mode == ACCOUNT_TRADE_MODE_REAL:
        return "live"
    return "unknown"


def allow_live_flag(value: str | None) -> bool:
    return value == "YES"


def dry_run_flag(value: str | None) -> bool:
    if value is None or str(value).strip() == "":
        return True
    return str(value).strip().lower() != "false"


def account_guard(
    trade_mode: int | None,
    trade_allowed: bool | None,
    *,
    allow_live: bool,
    require_algo: bool,
) -> str | None:
    """Return a refusal reason, or None when the account may proceed."""
    if trade_mode is None:
        return "MT5 account_info() is unavailable. No order was sent."
    if trade_mode != ACCOUNT_TRADE_MODE_DEMO and not allow_live:
        mode = trade_mode_name(trade_mode)
        return f"{LIVE_REFUSAL} Account trade_mode is {trade_mode} ({mode})."
    if require_algo and trade_allowed is not True:
        return ALGO_REFUSAL
    return None
