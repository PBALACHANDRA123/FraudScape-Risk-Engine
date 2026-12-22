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

test("ten minutes excludes the left endpoint, spend includes exactly 100000 cents", () => {
  for (const [last, at, score] of [[29999, 599, 0], [30000, 599, 30], [30001, 599, 30], [30000, 600, 0]]) {
    const batch = [35000, 35000, last].map((cents, i) => ({account: "a", time: [0, 1, at][i], cents}));
    assert.equal(scoreTransactions(batch).at(-1).score, score);
  }
});

test("multiple accounts can expire together before a new burst", () => {
  const batch = ["a", "b", "a", "b", "a", "a", "a", "a"].map((account, i) =>
    ({account, time: i < 4 ? 1 : 601, cents: 1000}));
  assert.deepEqual(scoreTransactions(batch).map(row => row.score), [0, 0, 0, 0, 0, 0, 0, 30]);
});

test("account IDs are data even when they include the word account", () => {
  assert.equal(parseCsv("account-01,10,400")[0].account, "account-01");
  assert.equal(parseCsv("ACCOUNT, TIME, CENTS\naccount,11,300")[0].account, "account");
});

test("the distinct-account cap covers the batch even after old payments expire", () => {
  const batch = Array.from({length: 501}, (_, i) => ({account: String(i), time: 601*i, cents: 1}));
  assert.equal(scoreTransactions(batch.slice(0, 500)).length, 500);
  assert.throws(() => scoreTransactions(batch), {code: "too_many_accounts"});
});
