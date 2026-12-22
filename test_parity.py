"""Independent full rescans for valid, time-ordered synthetic batches."""
import json
import random
import shutil
import subprocess
import unittest
from pathlib import Path

from engine import evaluate
from workload import generate


def reference(rows):
    results = []
    for i, row in enumerate(rows):
        active = [item["cents"] for item in rows[:i+1]
                  if item["account"] == row["account"] and row["time"] - item["time"] < 600]
        signals = []
        if row["cents"] >= 50_000:
            signals.append("large_payment")
        if len(active) >= 4:
            signals.append("payment_burst")
        if sum(active) >= 100_000:
            signals.append("high_window_spend")
        results.append({"signals": signals, "score": len(signals) * 30})
    return results


def batches():
    for cents, second in [(29_999, 599), (30_000, 599), (30_001, 599), (30_000, 600)]:
        yield [{"account": "test", "time": t, "cents": c}
               for t, c in [(0, 35_000), (1, 35_000), (second, cents)]]
    rng = random.Random(127)
    for _ in range(20):
        rows, t = [], 0
        for _ in range(100):
            t += rng.choice([0, 1, 5, 10, 599, 600, 601])
            rows.append({"time": t, "account": rng.choice("abc"),
                         "cents": rng.choice([1, 49_999, 50_000, 50_001, 100_000])})
        yield rows
    yield generate()["transactions"]


class ParityTest(unittest.TestCase):
    def test_python_matches_rescan(self):
        for i, rows in enumerate(batches()):
            with self.subTest(batch=i):
                self.assertEqual(evaluate({"transactions": rows})["transactions"], reference(rows))

    @unittest.skipUnless(shutil.which("node"), "Node is needed to check the Worker")
    def test_worker_matches_rescan(self):
        script = """
        import {readFileSync} from 'node:fs';
        import {scoreTransactions} from './hosting/engine.mjs';
        const inputs = JSON.parse(readFileSync(0, 'utf8'));
        console.log(JSON.stringify(inputs.map(batch =>
          scoreTransactions(batch).map(({score, signals}) => ({score, signals})))));
        """
        cases = list(batches())
        result = subprocess.run(["node", "--input-type=module", "-e", script],
                                input=json.dumps(cases), cwd=Path(__file__).resolve().parent,
                                text=True, capture_output=True, timeout=15, check=True)
        for i, (actual, rows) in enumerate(zip(json.loads(result.stdout), cases, strict=True)):
            with self.subTest(batch=i):
                self.assertEqual(actual, reference(rows))
