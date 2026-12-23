"""Fake MT5 bridge for unit tests. Speaks the same JSON-line protocol. Never imports MetaTrader5."""

from __future__ import annotations

import json
import os
import sys

from guard import account_guard, allow_live_flag

MAGIC = 50050

STATE = {
    "trade_mode": int(os.environ.get("MT5_MOCK_TRADE_MODE", "0")),
    "trade_allowed": os.environ.get("MT5_MOCK_TRADE_ALLOWED", "true").lower() != "false",
    "balance": 50000.0,
    "equity": 50000.0,
    "symbols": [
        "EURUSD",
        "GBPUSD",
        "XAUUSD",
        "USTEC",
        "US500",
        "USOIL",
        "BTCUSD",
        "ETHUSD",
        "USDJPY",
        "US30",
    ],
    "positions": [],
    "orders": [],
}


def account() -> dict:
    mode = STATE["trade_mode"]
    name = "demo" if mode == 0 else "contest" if mode == 1 else "live" if mode == 2 else "unknown"
    return {
        "login": 505000,
        "trade_mode": mode,
        "trade_mode_name": name,
        "balance": STATE["balance"],
        "equity": STATE["equity"],
        "profit": 0.0,
        "currency": "USD",
        "server": "Mock-Demo",
        "company": "Mock Broker",
        "leverage": 100,
        "trade_allowed": True,
        "trade_expert": True,
    }


def terminal() -> dict:
    return {
        "trade_allowed": STATE["trade_allowed"],
        "connected": True,
        "name": "Mock Terminal",
        "company": "Mock Broker",
        "path": "",
        "build": 0,
    }


def symbol_info(symbol: str) -> dict:
    presets = {
        "EURUSD": dict(digits=5, point=0.00001, trade_tick_value=1.0, trade_tick_size=0.00001, volume_min=0.01, volume_max=100.0, volume_step=0.01, bid=1.1, ask=1.1002),
        "GBPUSD": dict(digits=5, point=0.00001, trade_tick_value=1.0, trade_tick_size=0.00001, volume_min=0.01, volume_max=100.0, volume_step=0.01, bid=1.27, ask=1.2702),
        "XAUUSD": dict(digits=2, point=0.01, trade_tick_value=1.0, trade_tick_size=0.01, volume_min=0.01, volume_max=50.0, volume_step=0.01, bid=2650.0, ask=2650.3),
        "USTEC": dict(digits=2, point=0.01, trade_tick_value=0.01, trade_tick_size=0.01, volume_min=0.1, volume_max=50.0, volume_step=0.1, bid=21000.0, ask=21001.0),
        "US500": dict(digits=2, point=0.01, trade_tick_value=0.01, trade_tick_size=0.01, volume_min=0.1, volume_max=50.0, volume_step=0.1, bid=5900.0, ask=5900.5),
        "USOIL": dict(digits=2, point=0.01, trade_tick_value=0.1, trade_tick_size=0.01, volume_min=0.01, volume_max=50.0, volume_step=0.01, bid=70.0, ask=70.04),
        "BTCUSD": dict(digits=2, point=0.01, trade_tick_value=0.01, trade_tick_size=0.01, volume_min=0.01, volume_max=10.0, volume_step=0.01, bid=95000.0, ask=95020.0),
        "ETHUSD": dict(digits=2, point=0.01, trade_tick_value=0.01, trade_tick_size=0.01, volume_min=0.01, volume_max=20.0, volume_step=0.01, bid=3400.0, ask=3401.0),
        "USDJPY": dict(digits=3, point=0.001, trade_tick_value=0.67, trade_tick_size=0.001, volume_min=0.01, volume_max=100.0, volume_step=0.01, bid=157.0, ask=157.02),
        "US30": dict(digits=1, point=0.1, trade_tick_value=0.1, trade_tick_size=0.1, volume_min=0.1, volume_max=50.0, volume_step=0.1, bid=43000.0, ask=43002.0),
    }
    row = presets.get(symbol)
    if not row:
        raise RuntimeError(f"unknown mock symbol {symbol}")
    return {
        "name": symbol,
        "trade_tick_value_loss": row["trade_tick_value"],
        "trade_contract_size": 100000.0 if symbol.endswith("USD") and len(symbol) == 6 else 1.0,
        "filling_mode": 2,
        "trade_mode": 4,
        **row,
    }


def copy_rates(symbol: str, timeframe: str, count: int) -> dict:
    info = symbol_info(symbol)
    price = info["bid"]
    step_ms = {"M15": 15 * 60_000, "H1": 60 * 60_000, "H4": 4 * 60 * 60_000, "D1": 24 * 60 * 60_000}[timeframe]
    now = 1_766_500_000_000
    bars = []
    for i in range(count):
        close = price + (i % 7) * info["point"] * 10
        bars.append(
            {
                "time": now - (count - i) * step_ms,
                "open": close,
                "high": close + info["point"] * 20,
                "low": close - info["point"] * 20,
                "close": close,
            }
        )
    return {"bars": bars}


def require_trade() -> None:
    reason = account_guard(
        STATE["trade_mode"],
        STATE["trade_allowed"],
        allow_live=allow_live_flag(os.environ.get("MT5_ALLOW_LIVE")),
        require_algo=True,
    )
    if reason:
        raise RuntimeError(reason)


def handle(message: dict) -> dict:
    cmd = message.get("cmd")
    if cmd == "initialize":
        return {"initialized": True, "mock": True}
    if cmd == "shutdown":
        return {"shutdown": True}
    if cmd == "account":
        return account()
    if cmd == "terminal":
        return terminal()
    if cmd == "symbols":
        return {"symbols": list(STATE["symbols"])}
    if cmd == "symbol_select":
        return {"symbol": message["symbol"], "selected": message["symbol"] in STATE["symbols"]}
    if cmd == "symbol_info":
        return symbol_info(str(message["symbol"]))
    if cmd == "copy_rates":
        return copy_rates(str(message["symbol"]), str(message["timeframe"]), int(message["count"]))
    if cmd == "positions":
        return {"positions": list(STATE["positions"])}
    if cmd in {"order_send", "close_partial", "modify_sltp"}:
        require_trade()
        STATE["orders"].append(message)
        return {"retcode": 10009, "order": 1, "deal": 1, "volume": float(message.get("volume") or 0), "price": 0.0, "comment": "mock"}
    raise RuntimeError(f"Unknown command {cmd}")


def main() -> None:
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        req_id = None
        try:
            message = json.loads(line)
            req_id = message.get("id")
            result = handle(message)
            sys.stdout.write(json.dumps({"id": req_id, "ok": True, "result": result}) + "\n")
            sys.stdout.flush()
            if message.get("cmd") == "shutdown":
                break
        except Exception as err:  # noqa: BLE001
            sys.stdout.write(json.dumps({"id": req_id, "ok": False, "error": str(err)}) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
