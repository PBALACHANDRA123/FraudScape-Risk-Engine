# FraudScape Risk Engine

Inspect explainable risk signals in a synthetic stream of transactions.

The engine scores transactions independently per account using a ten-minute sliding window. It flags large payments, bursts, and high cumulative spend. These thresholds illustrate rules-based triage and have no measured predictive validity. Amounts are integer cents and timestamps are nondecreasing epoch seconds.

## Run locally

Use Python 3.11 or later. The core demo uses only the Python standard library.

```sh
python app.py
```

Open http://127.0.0.1:8000 to edit the checked-in sample and run the analysis.

```sh
python -m unittest -v
python benchmark.py
docker build -t portfolio-app .
docker run --rm -p 127.0.0.1:8000:8000 -v portfolio-data:/data portfolio-app
```

## Architecture

```mermaid
flowchart LR
  Browser[Browser] --> API[HTTP JSON API]
  API --> Engine[Analysis engine]
  API --> Store[SQLite run history]
  Tests[Tests and benchmark] --> Engine
```

`POST /api/run` accepts up to 64 KiB of JSON. The example input and expected output are in `public/sample.json` and `expected.json`. SQLite retains the last 100 successful results. The demo uses one shared on-disk store, so use synthetic data. It binds to loopback by default and needs a managed ingress with authentication and request limits for private data or an exposed deployment.

Benchmarks use 100 warm-up calls and 1,000 timed calls against the sample. They exclude HTTP and SQLite overhead. The workflow builds and smoke-tests the image when GitHub Actions executes the workflow.

## Browser demo

[Run the sample engine](https://pbalachandra123.github.io/demos.html?project=FraudScape-Risk-Engine). The browser runs the Python engine via WebAssembly. Run locally or use the container for the HTTP API and persistent run history. Successful main-branch CI runs export the smoke-tested image as a GitHub Actions artifact for seven days.

## Synthetic workload

Run `python workload.py` to regenerate [1,000 transactions](workload.json) and time 300 independent batches after 25 warmups. Seed 42 combines 980 purchases with a skewed account mix and lunchtime/evening peaks, plus four scripted bursts of five payments. Time is seconds since midnight. No bank data or verified fraud labels are used.

[Recorded run](workload-result.json) on Linux x86-64, Python 3.12.16. Median 0.925 ms, nearest-rank p95 1.137 ms per 1,000-row batch. 18 payments triggered at least one rule. This measures in-process scoring only, excluding parsing, network and database costs. Flag count does not measure accuracy.

## Offline evaluation and review

Run `python replay.py` for 100 independent batches of 1,000 generated payments. The [result](evidence/replay.json) excludes HTTP and persistence. Review checkboxes in the local UI reset on rerun.

Download [creditcard.csv](https://storage.googleapis.com/download.tensorflow.org/data/creditcard.csv) from the [TensorFlow example](https://www.tensorflow.org/tutorials/structured_data/imbalanced_data). Install pandas 2.2.3 and scikit-learn 1.8.0 separately and run `python classifier.py creditcard.csv`. See the [chronological holdout](evidence/holdout.json). Logistic regression missed 33 of 75 positives and flagged 7 negatives. The amount-only baseline detected 4 of 75. The dataset lacks account IDs, so this experiment cannot validate the sliding window. The classifier runs offline only.

## Local case review

Add a unique synthetic string `id` to each payment. Use `python review.py ingest < payments.json`, then `python review.py list` and `python review.py escalate --case HASH` or `dismiss`. The local SQLite queue retains hashed IDs, payment fingerprints, signals and timestamped decisions until its owner removes the database. Keep this single-operator demo on a private device with synthetic data. Hashes do not anonymize payments. Replay is idempotent for unchanged batches. The window resets between batches. Browser review ticks remain separate.

## Local API controls and load checks

When RUN_TOKEN is set, POST /api/run requires the matching bearer token. Use an API client in this mode. The sample UI sends no credentials. STORE_RESULTS=0 skips SQLite writes for future runs. It does not erase historical results. Neither setting creates user accounts. Keep this development server on loopback with synthetic inputs. Avoid sensitive information in saved runs. Run `python load_check.py` from the repository root to replay the bundled sample against a temporary local SQLite database. See evidence/load.json for measured latency and failures by concurrency level.
