"""JSON-line MetaTrader5 bridge. One request per stdin line, one response per stdout line.

The TypeScript runner owns the A / A+ rules. This process only talks to the
Windows MT5 terminal. Order commands re-check the demo-only guard.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
from typing import Any

from guard import account_guard, allow_live_flag, trade_mode_name

MAGIC = 50050
COMMENT = "dts50k"


def _env(name: str) -> str | None:
    value = os.environ.get(name)
    if value is None:
        return None
    trimmed = value.strip()
    return trimmed or None


def _allow_live() -> bool:
    return allow_live_flag(_env("MT5_ALLOW_LIVE"))


class BridgeError(Exception):
    pass


class Mt5Bridge:
    def __init__(self) -> None:
        self.mt5: Any = None

    def initialize(self, path: str | None = None) -> dict[str, Any]:
        try:
            import MetaTrader5 as mt5  # type: ignore
        except ImportError as err:
            raise BridgeError(
                "The MetaTrader5 Python package is missing. On Windows run: "
                "py -3 -m pip install -r mt5/requirements.txt"
            ) from err
        self.mt5 = mt5
        terminal_path = path or _env("MT5_PATH")
        ok = mt5.initialize(terminal_path) if terminal_path else mt5.initialize()
        if not ok:
            raise BridgeError(f"mt5.initialize failed: {mt5.last_error()}")
        login = _env("MT5_LOGIN")
        password = _env("MT5_PASSWORD")
        server = _env("MT5_SERVER")
        if login and password and server:
            if not mt5.login(int(login), password=password, server=server):
                raise BridgeError(f"mt5.login failed: {mt5.last_error()}")
        return {"initialized": True}

    def shutdown(self) -> dict[str, Any]:
        if self.mt5 is not None:
            self.mt5.shutdown()
        return {"shutdown": True}

    def account(self) -> dict[str, Any]:
        info = self._mt5().account_info()
        if info is None:
            raise BridgeError(f"account_info failed: {self._mt5().last_error()}")
        trade_mode = int(info.trade_mode)
        return {
            "login": int(info.login),
            "trade_mode": trade_mode,
            "trade_mode_name": trade_mode_name(trade_mode),
            "balance": float(info.balance),
            "equity": float(info.equity),
            "profit": float(info.profit),
            "currency": str(info.currency),
            "server": str(info.server),
            "company": str(info.company),
            "leverage": int(info.leverage),
            "trade_allowed": bool(info.trade_allowed),
            "trade_expert": bool(getattr(info, "trade_expert", False)),
        }

    def terminal(self) -> dict[str, Any]:
        info = self._mt5().terminal_info()
        if info is None:
            raise BridgeError(f"terminal_info failed: {self._mt5().last_error()}")
        return {
            "trade_allowed": bool(info.trade_allowed),
            "connected": bool(getattr(info, "connected", False)),
            "name": str(getattr(info, "name", "")),
            "company": str(getattr(info, "company", "")),
            "path": str(getattr(info, "path", "")),
            "build": int(getattr(info, "build", 0) or 0),
        }

    def symbols(self) -> dict[str, Any]:
        rows = self._mt5().symbols_get()
        if rows is None:
            raise BridgeError(f"symbols_get failed: {self._mt5().last_error()}")
        names = [str(row.name) for row in rows]
        return {"symbols": names}

    def symbol_select(self, symbol: str) -> dict[str, Any]:
        ok = bool(self._mt5().symbol_select(symbol, True))
        return {"symbol": symbol, "selected": ok}

    def symbol_info(self, symbol: str) -> dict[str, Any]:
        self.symbol_select(symbol)
        info = self._mt5().symbol_info(symbol)
        if info is None:
            raise BridgeError(f"symbol_info({symbol}) failed: {self._mt5().last_error()}")
        tick_value = float(info.trade_tick_value)
        tick_value_loss = float(getattr(info, "trade_tick_value_loss", 0.0) or 0.0)
        return {
            "name": str(info.name),
            "digits": int(info.digits),
            "point": float(info.point),
            "trade_tick_value": tick_value,
            "trade_tick_value_loss": tick_value_loss,
            "trade_tick_size": float(info.trade_tick_size),
            "trade_contract_size": float(info.trade_contract_size),
            "volume_min": float(info.volume_min),
            "volume_max": float(info.volume_max),
            "volume_step": float(info.volume_step),
            "filling_mode": int(info.filling_mode),
            "trade_mode": int(info.trade_mode),
            "bid": float(info.bid),
            "ask": float(info.ask),
        }

    def copy_rates(self, symbol: str, timeframe: str, count: int) -> dict[str, Any]:
        self.symbol_select(symbol)
        tf = self._timeframe(timeframe)
        rates = self._mt5().copy_rates_from_pos(symbol, tf, 0, int(count))
        if rates is None:
            raise BridgeError(f"copy_rates({symbol},{timeframe}) failed: {self._mt5().last_error()}")
        bars = []
        for row in rates:
            bars.append(
                {
                    "time": int(row["time"]) * 1000,
                    "open": float(row["open"]),
                    "high": float(row["high"]),
                    "low": float(row["low"]),
                    "close": float(row["close"]),
                }
            )
        return {"bars": bars}

    def positions(self) -> dict[str, Any]:
        rows = self._mt5().positions_get()
        if rows is None:
            return {"positions": []}
        out = []
        for row in rows:
            if int(getattr(row, "magic", 0) or 0) != MAGIC:
                continue
            out.append(
                {
                    "ticket": int(row.ticket),
                    "symbol": str(row.symbol),
                    "type": int(row.type),
                    "volume": float(row.volume),
                    "price_open": float(row.price_open),
                    "sl": float(row.sl),
                    "tp": float(row.tp),
                    "profit": float(row.profit),
                    "magic": int(row.magic),
                    "comment": str(row.comment),
                }
            )
        return {"positions": out}

    def order_send(self, payload: dict[str, Any]) -> dict[str, Any]:
        self._require_trade()
        mt5 = self._mt5()
        symbol = str(payload["symbol"])
        self.symbol_select(symbol)
        info = mt5.symbol_info(symbol)
        tick = mt5.symbol_info_tick(symbol)
        if info is None or tick is None:
            raise BridgeError(f"No quote for {symbol}")
        side = str(payload["side"])
        volume = float(payload["volume"])
        price = float(tick.ask if side == "long" else tick.bid)
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": symbol,
            "volume": volume,
            "type": mt5.ORDER_TYPE_BUY if side == "long" else mt5.ORDER_TYPE_SELL,
            "price": price,
            "sl": float(payload["sl"]),
            "tp": float(payload["tp"]),
            "deviation": int(payload.get("deviation") or 30),
            "magic": MAGIC,
            "comment": COMMENT,
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": self._filling(info),
        }
        return self._send(request)

    def close_partial(self, payload: dict[str, Any]) -> dict[str, Any]:
        self._require_trade()
        mt5 = self._mt5()
        ticket = int(payload["ticket"])
        volume = float(payload["volume"])
        positions = mt5.positions_get(ticket=ticket)
        if not positions:
            raise BridgeError(f"position {ticket} not found")
        pos = positions[0]
        if int(getattr(pos, "magic", 0) or 0) != MAGIC:
            raise BridgeError("Refusing to close a position this runner did not open.")
        symbol = str(pos.symbol)
        info = mt5.symbol_info(symbol)
        tick = mt5.symbol_info_tick(symbol)
        if info is None or tick is None:
            raise BridgeError(f"No quote for {symbol}")
        is_long = int(pos.type) == mt5.POSITION_TYPE_BUY
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": symbol,
            "volume": volume,
            "type": mt5.ORDER_TYPE_SELL if is_long else mt5.ORDER_TYPE_BUY,
            "position": ticket,
            "price": float(tick.bid if is_long else tick.ask),
            "deviation": int(payload.get("deviation") or 30),
            "magic": MAGIC,
            "comment": COMMENT,
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": self._filling(info),
        }
        return self._send(request)

    def modify_sltp(self, payload: dict[str, Any]) -> dict[str, Any]:
        self._require_trade()
        mt5 = self._mt5()
        ticket = int(payload["ticket"])
        positions = mt5.positions_get(ticket=ticket)
        if not positions:
            raise BridgeError(f"position {ticket} not found")
        pos = positions[0]
        if int(getattr(pos, "magic", 0) or 0) != MAGIC:
            raise BridgeError("Refusing to modify a position this runner did not open.")
        new_sl = float(payload["sl"])
        current_sl = float(pos.sl)
        is_long = int(pos.type) == mt5.POSITION_TYPE_BUY
        if current_sl > 0:
            if is_long and new_sl + 1e-12 < current_sl:
                raise BridgeError("Refusing to widen a long stop.")
            if (not is_long) and new_sl - 1e-12 > current_sl:
                raise BridgeError("Refusing to widen a short stop.")
        request = {
            "action": mt5.TRADE_ACTION_SLTP,
            "symbol": str(pos.symbol),
            "position": ticket,
            "sl": new_sl,
            "tp": float(payload.get("tp") if payload.get("tp") is not None else pos.tp),
            "magic": MAGIC,
            "comment": COMMENT,
        }
        return self._send(request)

    def _require_trade(self) -> None:
        account = self.account()
        terminal = self.terminal()
        reason = account_guard(
            account["trade_mode"],
            terminal["trade_allowed"],
            allow_live=_allow_live(),
            require_algo=True,
        )
        if reason:
            raise BridgeError(reason)

    def _send(self, request: dict[str, Any]) -> dict[str, Any]:
        mt5 = self._mt5()
        result = mt5.order_send(request)
        if result is None:
            raise BridgeError(f"order_send returned None: {mt5.last_error()}")
        retcode = int(result.retcode)
        done = {int(mt5.TRADE_RETCODE_DONE), int(getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", 10010))}
        if retcode not in done:
            raise BridgeError(f"order_send retcode {retcode}: {getattr(result, 'comment', '')}")
        return {
            "retcode": retcode,
            "order": int(getattr(result, "order", 0) or 0),
            "deal": int(getattr(result, "deal", 0) or 0),
            "volume": float(getattr(result, "volume", 0.0) or 0.0),
            "price": float(getattr(result, "price", 0.0) or 0.0),
            "comment": str(getattr(result, "comment", "")),
        }

    def _filling(self, info: Any) -> int:
        mt5 = self._mt5()
        mode = int(getattr(info, "filling_mode", 0) or 0)
        if mode & 2:
            return int(mt5.ORDER_FILLING_IOC)
        if mode & 1:
            return int(mt5.ORDER_FILLING_FOK)
        return int(mt5.ORDER_FILLING_RETURN)

    def _timeframe(self, name: str) -> int:
        mt5 = self._mt5()
        mapping = {
            "M15": mt5.TIMEFRAME_M15,
            "H1": mt5.TIMEFRAME_H1,
            "H4": mt5.TIMEFRAME_H4,
            "D1": mt5.TIMEFRAME_D1,
        }
        if name not in mapping:
            raise BridgeError(f"Unsupported timeframe {name}")
        return mapping[name]

    def _mt5(self) -> Any:
        if self.mt5 is None:
            raise BridgeError("MT5 is not initialized.")
        return self.mt5


def handle(bridge: Mt5Bridge, message: dict[str, Any]) -> dict[str, Any]:
    cmd = message.get("cmd")
    if cmd == "initialize":
        return bridge.initialize(message.get("path"))
    if cmd == "shutdown":
        return bridge.shutdown()
    if cmd == "account":
        return bridge.account()
    if cmd == "terminal":
        return bridge.terminal()
    if cmd == "symbols":
        return bridge.symbols()
    if cmd == "symbol_select":
        return bridge.symbol_select(str(message["symbol"]))
    if cmd == "symbol_info":
        return bridge.symbol_info(str(message["symbol"]))
    if cmd == "copy_rates":
        return bridge.copy_rates(str(message["symbol"]), str(message["timeframe"]), int(message["count"]))
    if cmd == "positions":
        return bridge.positions()
    if cmd == "order_send":
        return bridge.order_send(message)
    if cmd == "close_partial":
        return bridge.close_partial(message)
    if cmd == "modify_sltp":
        return bridge.modify_sltp(message)
    raise BridgeError(f"Unknown command {cmd}")


def main() -> None:
    bridge = Mt5Bridge()
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        req_id = None
        try:
            message = json.loads(line)
            req_id = message.get("id")
            result = handle(bridge, message)
            sys.stdout.write(json.dumps({"id": req_id, "ok": True, "result": result}) + "\n")
            sys.stdout.flush()
            if message.get("cmd") == "shutdown":
                break
        except Exception as err:  # noqa: BLE001 — bridge must stay up and report
            sys.stdout.write(
                json.dumps({"id": req_id, "ok": False, "error": str(err)}) + "\n"
            )
            sys.stdout.flush()
            if os.environ.get("MT5_BRIDGE_TRACE") == "1":
                traceback.print_exc(file=sys.stderr)


if __name__ == "__main__":
    main()
