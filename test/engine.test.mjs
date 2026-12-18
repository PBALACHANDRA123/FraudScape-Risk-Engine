import test from "node:test";
import assert from "node:assert/strict";
import {scoreTransactions, summarise, parseCsv, parseBatch, BatchError, toCsv} from "../hosting/engine.mjs";

const rows = [
  {account: "demo-1", time: 1000, cents: 2000},
  {account: "demo-1", time: 1010, cents: 3000},
  {account: "demo-1", time: 1020, cents: 60000},
  {account: "demo-1", time: 1030, cents: 50000},
  {account: "demo-2", time: 1040, cents: 1500}
];

test("each rule fires for the reason it names", () => {
  const scored = scoreTransactions(rows);
  assert.equal(scored.length, 5);
  assert.deepEqual(scored[0].signals, []);
  assert.equal(scored[2].signals.includes("large_payment"), true);
  assert.equal(scored[3].signals.includes("payment_burst"), true);
  assert.equal(scored[3].signals.includes("high_window_spend"), true);
  assert.equal(scored[3].score, 90);
  assert.deepEqual(scored[4].signals, []);
});

test("the window slides: old payments stop counting", () => {
  const scored = scoreTransactions([
    {account: "a", time: 0, cents: 90000},
    {account: "a", time: 700, cents: 90000}
  ]);
  assert.deepEqual(scored[1].signals, ["large_payment"]);
});

test("bad input is rejected with the position that failed", () => {
  const cases = [
    [[], "empty"],
    [[{account: "", time: 1, cents: 100}], "invalid_account"],
    [[{account: "a", time: 5, cents: 100}, {account: "a", time: 4, cents: 100}], "invalid_time"],
    [[{account: "a", time: 1, cents: 0}], "invalid_amount"],
    [[{account: "a", time: 1, cents: 1.5}], "invalid_type"],
    ["nope", "empty"]
  ];
  for (const [input, code] of cases) {
    assert.throws(() => scoreTransactions(input), error => error instanceof BatchError && error.code === code, code);
  }
});

test("summarise groups accounts into cases, worst first", () => {
  const summary = summarise(scoreTransactions(rows));
  assert.equal(summary.transactions, 5);
  assert.equal(summary.accounts, 2);
  assert.equal(summary.flagged_accounts, 1);
  assert.equal(summary.cases[0].account, "demo-1");
  assert.deepEqual(summary.cases[0].signals, ["high_window_spend", "large_payment", "payment_burst"]);
  assert.equal(summary.total_cents, 116500);
});

test("CSV and JSON batches both parse", () => {
  const csv = "account,time,cents\ndemo-1,1000,2000\ndemo-1,1010,3000";
  assert.equal(parseCsv(csv).length, 2);
  assert.deepEqual(parseBatch({text: csv})[0], {account: "demo-1", time: 1000, cents: 2000});
  assert.equal(parseBatch({transactions: rows}).length, 5);
  assert.equal(parseBatch(rows).length, 5);
  assert.throws(() => parseCsv("a,b"), BatchError);
  assert.throws(() => parseBatch({nope: true}), BatchError);
});

test("CSV export names the rules that fired", () => {
  const summary = summarise(scoreTransactions(rows));
  const csv = toCsv(summary.cases, "batch-1");
  const [header, row] = csv.trim().split("\n");
  assert.match(header, /account,score,signals/);
  assert.match(row, /demo-1,90,high_window_spend large_payment payment_burst,2,4,1150\.00/);
});
