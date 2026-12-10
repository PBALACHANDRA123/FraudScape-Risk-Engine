"""Explainable risk scoring over ordered transactions."""
from collections import defaultdict, deque

def evaluate(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("transactions"), list):
        raise ValueError("transactions must be an array")
    transactions = payload["transactions"]
    if len(transactions) > 1000:
        raise ValueError("At most 1000 transactions are supported")
    windows = defaultdict(deque)
    totals = defaultdict(int)
    previous = -1
    results = []
    for row in transactions:
        if not isinstance(row, dict):
            raise ValueError("Each transaction must be an object")
        account, timestamp, cents = (row.get(key) for key in ("account", "time", "cents"))
        if not isinstance(account, str) or not 1 <= len(account) <= 64:
            raise ValueError("Invalid account")
        if type(timestamp) is not int or timestamp < max(previous, 0):
            raise ValueError("Timestamps must be nonnegative and nondecreasing")
        if type(cents) is not int or not 1 <= cents <= 100_000_000:
            raise ValueError("Invalid amount in cents")
        previous = timestamp
        window = windows[account]
        while window and window[0][0] <= timestamp - 600:
            totals[account] -= window.popleft()[1]
        window.append((timestamp, cents))
        totals[account] += cents
        signals = []
        if cents >= 50_000:
            signals.append("large_payment")
        if len(window) >= 4:
            signals.append("payment_burst")
        if totals[account] >= 100_000:
            signals.append("high_window_spend")
        results.append({"score": 30 * len(signals), "signals": signals})
    return {"transactions": results}
