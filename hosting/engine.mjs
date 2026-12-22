// Explainable risk scoring over an time-ordered transaction batch.
//
// Rules are deliberately simple and stated in the output, so an analyst can see
// exactly why a transaction scored:
//   large_payment       a single payment of 500.00 or more
//   payment_burst       four or more payments from one account inside 10 minutes
//   high_window_spend   at least 1,000.00 from one account inside that window
// Score is 30 per signal. Nothing here is a fraud verdict; it is a triage list.

export class BatchError extends Error {
  constructor(message, code = "invalid_batch") {
    super(message);
    this.name = "BatchError";
    this.code = code;
    this.status = 400;
  }
}

export const WINDOW_SECONDS = 600;
export const MAX_TRANSACTIONS = 1000;
export const MAX_ACCOUNTS = 500;

export const RULES = Object.freeze([
  {id: "large_payment", label: "Large payment", detail: "a single payment of 500.00 or more"},
  {id: "payment_burst", label: "Payment burst", detail: "four or more payments in ten minutes"},
  {id: "high_window_spend", label: "High window spend", detail: "at least 1,000.00 in ten minutes"}
]);

function integer(value, name) {
  if (!Number.isSafeInteger(value)) throw new BatchError(`${name} must be a safe whole number.`, "invalid_type");
  return value;
}

/** Score an ordered list of {account, time, cents} rows. */
export function scoreTransactions(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new BatchError("Add at least one transaction.", "empty");
  if (rows.length > MAX_TRANSACTIONS) throw new BatchError(`A batch is limited to ${MAX_TRANSACTIONS} transactions.`, "too_large");

  const windows = new Map();
  let expired = 0;
  let previous = 0;
  const scored = [];

  rows.forEach((row, index) => {
    const position = index + 1;
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new BatchError(`Transaction ${position} must be an object.`, "invalid_row");
    const account = row.account;
    if (typeof account !== "string" || !account.trim() || account.length > 64) {
      throw new BatchError(`Transaction ${position}: account must be 1-64 characters.`, "invalid_account");
    }
    const time = integer(row.time, `Transaction ${position}: time`);
    if (time < 0 || time < previous) {
      throw new BatchError(`Transaction ${position}: time must be zero or more and never go backwards (previous was ${previous}).`, "invalid_time");
    }
    const cents = integer(row.cents, `Transaction ${position}: cents`);
    if (cents < 1 || cents > 100000000) {
      throw new BatchError(`Transaction ${position}: amount must be between 0.01 and 1,000,000.00.`, "invalid_amount");
    }
    previous = time;
    // The whole batch is time ordered. Each payment leaves the window once,
    // even if its account never appears again. Zero counts retain batch cardinality.
    while (expired < index && rows[expired].time <= time - WINDOW_SECONDS) {
      const old = rows[expired++];
      const ledger = windows.get(old.account);
      ledger.count -= 1;
      ledger.total -= old.cents;
    }
    if (!windows.has(account)) {
      if (windows.size >= MAX_ACCOUNTS) throw new BatchError(`A batch is limited to ${MAX_ACCOUNTS} accounts.`, "too_many_accounts");
      windows.set(account, {count: 0, total: 0});
    }
    const ledger = windows.get(account);
    ledger.count += 1;
    ledger.total += cents;

    const signals = [];
    if (cents >= 50000) signals.push("large_payment");
    if (ledger.count >= 4) signals.push("payment_burst");
    if (ledger.total >= 100000) signals.push("high_window_spend");
    scored.push({position, account, time, cents, score: 30 * signals.length, signals});
  });

  return scored;
}

/** Group scored rows into one case per account that triggered anything. */
export function summarise(rows) {
  const byAccount = new Map();
  for (const row of rows) {
    const entry = byAccount.get(row.account) || {account: row.account, transactions: 0, flagged: 0, score: 0, signals: new Set(), cents: 0};
    entry.transactions += 1;
    entry.cents += row.cents;
    if (row.score > 0) {
      entry.flagged += 1;
      entry.score = Math.max(entry.score, row.score);
      for (const signal of row.signals) entry.signals.add(signal);
    }
    byAccount.set(row.account, entry);
  }
  const cases = [...byAccount.values()]
    .filter(entry => entry.flagged > 0)
    .map(entry => ({
      account: entry.account,
      transactions: entry.transactions,
      flagged: entry.flagged,
      score: entry.score,
      signals: [...entry.signals].sort(),
      cents: entry.cents
    }))
    .sort((a, b) => b.score - a.score || b.cents - a.cents || (a.account < b.account ? -1 : 1));

  return {
    transactions: rows.length,
    accounts: byAccount.size,
    flagged_transactions: rows.filter(row => row.score > 0).length,
    flagged_accounts: cases.length,
    highest_score: cases.length ? cases[0].score : 0,
    total_cents: rows.reduce((sum, row) => sum + row.cents, 0),
    cases
  };
}

/** Parse a CSV of account,time,cents with an optional header row. */
export function parseCsv(text) {
  if (typeof text !== "string" || !text.trim()) throw new BatchError("Paste a CSV or JSON batch first.", "empty");
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim());
  if (!lines.length) throw new BatchError("The batch is empty.", "empty");
  const rows = [];
  for (const [index, line] of lines.entries()) {
    const cells = line.split(",").map(cell => cell.trim().replace(/^"|"$/g, ""));
    if (index === 0 && cells.join(",").toLowerCase() === "account,time,cents") continue;
    if (cells.length !== 3) throw new BatchError(`Line ${index + 1}: expected account,time,cents.`, "bad_csv");
    const [account, time, cents] = cells;
    rows.push({account, time: Number(time), cents: Number(cents)});
  }
  return rows;
}

/** Accept either a JSON batch ({transactions:[...]} or an array) or CSV text. */
export function parseBatch(body) {
  if (typeof body?.text === "string") return parseCsv(body.text);
  const value = body?.transactions ?? body;
  if (!Array.isArray(value)) throw new BatchError("Send {\"transactions\": [...]} or {\"text\": \"csv\"}.", "bad_shape");
  return value;
}

export function formatCents(cents) {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}

export function toCsv(cases, batchId) {
  const escape = value => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = ["batch", "account", "score", "signals", "flagged_transactions", "transactions", "total"];
  const lines = [header.join(",")];
  for (const item of cases) {
    lines.push([batchId, item.account, item.score, item.signals.join(" "), item.flagged, item.transactions, formatCents(item.cents)].map(escape).join(","));
  }
  return lines.join("\n") + "\n";
}
