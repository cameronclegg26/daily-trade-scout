import json
import os
import subprocess
import sys
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BRIDGE = os.path.join(ROOT, "mt5", "python", "mock_bridge.py")


def run_bridge(lines, env=None):
    merged = os.environ.copy()
    if env:
        merged.update(env)
    proc = subprocess.run(
        [sys.executable, BRIDGE],
        input="".join(json.dumps(line) + "\n" for line in lines),
        text=True,
        capture_output=True,
        cwd=ROOT,
        env=merged,
        check=False,
    )
    replies = [json.loads(row) for row in proc.stdout.splitlines() if row.strip()]
    return proc.returncode, replies


class MockBridgeTest(unittest.TestCase):
    def test_demo_account_and_symbol_map(self):
        code, replies = run_bridge(
            [
                {"id": 1, "cmd": "initialize"},
                {"id": 2, "cmd": "account"},
                {"id": 3, "cmd": "terminal"},
                {"id": 4, "cmd": "symbols"},
                {"id": 5, "cmd": "symbol_info", "symbol": "USTEC"},
                {"id": 6, "cmd": "shutdown"},
            ]
        )
        self.assertEqual(code, 0)
        self.assertTrue(replies[1]["ok"])
        self.assertEqual(replies[1]["result"]["trade_mode"], 0)
        self.assertEqual(replies[1]["result"]["balance"], 50000.0)
        self.assertTrue(replies[2]["result"]["trade_allowed"])
        self.assertIn("USTEC", replies[3]["result"]["symbols"])
        self.assertEqual(replies[4]["result"]["volume_step"], 0.1)

    def test_live_account_refuses_orders_without_allow_live(self):
        code, replies = run_bridge(
            [
                {"id": 1, "cmd": "initialize"},
                {"id": 2, "cmd": "order_send", "symbol": "EURUSD", "side": "long", "volume": 0.1, "sl": 1.09, "tp": 1.12},
                {"id": 3, "cmd": "shutdown"},
            ],
            env={"MT5_MOCK_TRADE_MODE": "2"},
        )
        self.assertEqual(code, 0)
        self.assertFalse(replies[1]["ok"])
        self.assertIn("live MT5 account", replies[1]["error"])

    def test_algo_trading_off_refuses_orders(self):
        code, replies = run_bridge(
            [
                {"id": 1, "cmd": "initialize"},
                {"id": 2, "cmd": "order_send", "symbol": "EURUSD", "side": "long", "volume": 0.1, "sl": 1.09, "tp": 1.12},
                {"id": 3, "cmd": "shutdown"},
            ],
            env={"MT5_MOCK_TRADE_ALLOWED": "false"},
        )
        self.assertEqual(code, 0)
        self.assertFalse(replies[1]["ok"])
        self.assertIn("Algo Trading is off", replies[1]["error"])


if __name__ == "__main__":
    unittest.main()
