# FraudScape Risk Engine

[Live app](https://fraudscape-risk-engine.pbalachandra002.workers.dev/) · [Code](https://github.com/PBALACHANDRA123/FraudScape-Risk-Engine)

Sign-in is limited to one Google account, so the screenshot is the running console rather than a public demo.

![A batch scored: one flagged account at 90, the three rules that fired, and the cases list](docs/screenshots/console.png)

Score a batch of transactions, see exactly why each one scored, and review the flagged accounts as cases.

The original Python demo is still here and still tested. The product is the hosted Worker in `hosting/`.

## What it does

- **Scores a batch with three stated rules.** A payment of 500.00 or more, four or more payments from one account inside ten minutes, or more than 1,000.00 from one account inside that window. Thirty points per rule. Every scored row lists the rules that fired, so the score is never a black box.
- **Groups flagged accounts into cases.** One case per account per batch, worst first, with the rules that fired, how many payments were flagged, and the total moved.
- **Keeps a review decision.** Open, confirmed or dismissed, with a note and a timestamp, stored per account and filterable.
- **Stays private per account.** Every batch, transaction, case and decision is scoped to the signed-in account. Another account gets a 404, never a peek.
- **Ships a real console.** Paste CSV or JSON, score it, see the batch summary and its cases, open a case to see the flagged payments on a timeline, and record the decision. Batch history with per-batch delete and a CSV export of cases.

## What it does not do

- **No model and no learning.** The rules are fixed, deterministic and printed in the interface. There is no training, scoring drift or probability.
- **No real money movement and no bank integration.** Amounts are integer cents in a batch you paste.
- **Not a fraud verdict.** It is a triage list; confirming a case records your judgement, it does not prove anything.
- **No streaming or real-time ingestion.** A batch is scored once, up to 1,000 transactions and 500 accounts.
- **No team views, roles or assignment.**

## Run it locally

The product is a Cloudflare Worker with a D1 database. Node 22+ is enough for the tests.

```sh
npm ci
npm run check
npm test        # rules, sliding window, validation, isolation, reviews, limits
npm run build   # dist/server/index.js
```

`npx wrangler dev` with a D1 binding named `DB` runs it locally.

The original Python demo:

```sh
python app.py
python -m unittest -v
```

## API

Every `/api` route except `/api/session` requires a verified Google session for the configured owner. The public Worker does not accept identity headers as credentials.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/session` | `{signedIn}` |
| POST | `/api/batches` | `{transactions:[...]}` or `{text:"csv"}` -> batch summary and cases |
| GET | `/api/batches?cursor=&limit=` | Batch history, keyset paginated |
| GET | `/api/batches/:id` | Batch detail: every scored transaction and every case |
| DELETE | `/api/batches/:id` | Delete a batch with its transactions and cases |
| GET | `/api/cases?decision=` | Cases across batches, filtered by decision |
| POST | `/api/batches/:id/cases/:account/review` | `{decision, note}` -> updated case |
| GET | `/api/stats` | Batch, transaction, flagged and decision counts |
| GET | `/api/export.csv` | Cases as CSV |
| GET | `/health` | `{ok, db, version, rules}`; `503` when D1 is unreachable |
| GET | `/metrics` | Request counters |

Limits: 64 KiB request body, 1,000 transactions, 500 accounts, 120 requests per account per minute.

## Data

`batches`, `scored_transactions` and `cases` in D1, every row carrying `owner_id`. See `drizzle/0001_risk.sql`. The Worker creates the same schema on first use.

## Tests

13 tests: each rule fires for its stated reason, the ten-minute window slides, bad input is rejected with the position that failed, grouping and ordering, CSV and JSON parsing, CSV export, account isolation on read/delete/review/list, review persistence and filtering, stats, request-size and rate limits.

## Layout

```
hosting/engine.mjs   rules, window, grouping, CSV
hosting/store.mjs    D1 queries, always scoped by owner
hosting/worker.mjs   routing, identity, limits, health, metrics
hosting/ui.client    console
test/                rule and worker tests
engine.py, app.py    original Python demo
```

MIT.
