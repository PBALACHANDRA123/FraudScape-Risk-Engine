# FraudScape-Risk-Engine

AI-assisted portfolio reconstruction; not original historical source code.

## Scope
Per-account deque and Decimal running total. Amortized constant window maintenance under bounded arithmetic; explicit eviction scans accounts in O(A). Eviction requires a trusted monotonic event-time watermark and is not automatically scheduled. In-memory single-process API only. Benchmark compares against a deliberately simple full-history scan, not a historical implementation.

## Run locally
Python 3.11 or compatible environment.
```sh
python -m pip install -r requirements.txt
python -m unittest discover -v
python benchmark.py
uvicorn app:app
```

## Evidence and limitations
Historical resume metrics are not independently reproduced. See [design](docs/design.md) and [contributions](docs/contributions.md). Local evaluation results are specific to the stated workload and environment.
