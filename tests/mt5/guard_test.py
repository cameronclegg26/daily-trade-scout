import os
import sys
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "mt5", "python"))

from guard import (  # noqa: E402
    ACCOUNT_TRADE_MODE_DEMO,
    ACCOUNT_TRADE_MODE_REAL,
    ALGO_REFUSAL,
    account_guard,
    allow_live_flag,
    dry_run_flag,
)


class GuardTest(unittest.TestCase):
    def test_dry_run_defaults_true(self):
        self.assertTrue(dry_run_flag(None))
        self.assertTrue(dry_run_flag(""))
        self.assertTrue(dry_run_flag("true"))
        self.assertFalse(dry_run_flag("false"))

    def test_live_requires_exact_yes(self):
        self.assertFalse(allow_live_flag(None))
        self.assertFalse(allow_live_flag("yes"))
        self.assertTrue(allow_live_flag("YES"))

    def test_demo_and_algo_gates(self):
        self.assertIsNone(
            account_guard(ACCOUNT_TRADE_MODE_DEMO, True, allow_live=False, require_algo=True)
        )
        live = account_guard(ACCOUNT_TRADE_MODE_REAL, True, allow_live=False, require_algo=True)
        self.assertIsNotNone(live)
        self.assertIn("live MT5 account", live)
        self.assertIsNone(
            account_guard(ACCOUNT_TRADE_MODE_REAL, True, allow_live=True, require_algo=True)
        )
        self.assertEqual(
            account_guard(ACCOUNT_TRADE_MODE_DEMO, False, allow_live=False, require_algo=True),
            ALGO_REFUSAL,
        )


if __name__ == "__main__":
    unittest.main()
