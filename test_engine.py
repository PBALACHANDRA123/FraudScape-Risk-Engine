import unittest
from engine import evaluate

class WindowTests(unittest.TestCase):
    def test_expires_at_exact_boundary_and_isolates_accounts(self):
        rows = [
            {"account": "a", "time": 1, "cents": 60_000},
            {"account": "b", "time": 1, "cents": 60_000},
            {"account": "a", "time": 601, "cents": 60_000},
        ]
        self.assertEqual([r["score"] for r in evaluate({"transactions": rows})["transactions"]], [30, 30, 30])

    def test_rejects_decreasing_time(self):
        rows = [{"account": "a", "time": t, "cents": 200} for t in (10, 9)]
        with self.assertRaisesRegex(ValueError, "nondecreasing"):
            evaluate({"transactions": rows})
