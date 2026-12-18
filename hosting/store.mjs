// D1 persistence for scored batches and review decisions.
// Every statement is scoped by owner_id; nothing here can read another account's rows.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS batches (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     created_at TEXT NOT NULL,
     transactions INTEGER NOT NULL,
     accounts INTEGER NOT NULL,
     flagged INTEGER NOT NULL,
     highest_score INTEGER NOT NULL,
     total_cents INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS batches_owner_created ON batches(owner_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS scored_transactions (
     batch_id TEXT NOT NULL,
     owner_id TEXT NOT NULL,
     position INTEGER NOT NULL,
     account TEXT NOT NULL,
     time INTEGER NOT NULL,
     cents INTEGER NOT NULL,
     score INTEGER NOT NULL,
     signals TEXT NOT NULL,
     PRIMARY KEY (batch_id, position)
   )`,
  `CREATE INDEX IF NOT EXISTS scored_owner_account ON scored_transactions(owner_id, account)`,
  `CREATE TABLE IF NOT EXISTS cases (
     batch_id TEXT NOT NULL,
     owner_id TEXT NOT NULL,
     account TEXT NOT NULL,
     score INTEGER NOT NULL,
     signals TEXT NOT NULL,
     flagged INTEGER NOT NULL,
     transactions INTEGER NOT NULL,
     cents INTEGER NOT NULL,
     decision TEXT NOT NULL DEFAULT 'open',
     note TEXT NOT NULL DEFAULT '',
     reviewed_at TEXT,
     PRIMARY KEY (batch_id, account)
   )`,
  `CREATE INDEX IF NOT EXISTS cases_owner ON cases(owner_id, decision)`
];

const ready = new WeakMap();

export function ensureSchema(db) {
  if (!db) return Promise.reject(new Error("DB binding is not configured."));
  let pending = ready.get(db);
  if (pending) return pending;
  pending = (async () => {
    for (const statement of SCHEMA) await db.prepare(statement).run();
  })();
  ready.set(db, pending);
  pending.catch(() => ready.delete(db));
  return pending;
}

export async function saveBatch(db, ownerId, {id, createdAt, rows, summary}) {
  await ensureSchema(db);
  const statements = [
    db.prepare(
      `INSERT INTO batches(id, owner_id, created_at, transactions, accounts, flagged, highest_score, total_cents)
       VALUES (?,?,?,?,?,?,?,?)`
    ).bind(id, ownerId, createdAt, summary.transactions, summary.accounts, summary.flagged_accounts, summary.highest_score, summary.total_cents)
  ];
  for (const row of rows) {
    statements.push(db.prepare(
      `INSERT INTO scored_transactions(batch_id, owner_id, position, account, time, cents, score, signals)
       VALUES (?,?,?,?,?,?,?,?)`
    ).bind(id, ownerId, row.position, row.account, row.time, row.cents, row.score, JSON.stringify(row.signals)));
  }
  for (const item of summary.cases) {
    statements.push(db.prepare(
      `INSERT INTO cases(batch_id, owner_id, account, score, signals, flagged, transactions, cents, decision)
       VALUES (?,?,?,?,?,?,?,?, 'open')`
    ).bind(id, ownerId, item.account, item.score, JSON.stringify(item.signals), item.flagged, item.transactions, item.cents));
  }
  await db.batch(statements);
  return {id, createdAt};
}

export async function listBatches(db, ownerId, {cursor = null, limit = 20} = {}) {
  await ensureSchema(db);
  const size = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const clauses = ["owner_id = ?"];
  const args = [ownerId];
  if (cursor) {
    const [time, id] = String(cursor).split("|");
    clauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
    args.push(time, time, id || "");
  }
  const result = await db.prepare(
    `SELECT * FROM batches WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`
  ).bind(...args, size + 1).all();
  const rows = result?.results || [];
  const page = rows.slice(0, size);
  return {
    batches: page.map(row => ({
      id: row.id,
      created_at: row.created_at,
      transactions: row.transactions,
      accounts: row.accounts,
      flagged: row.flagged,
      highest_score: row.highest_score,
      total_cents: row.total_cents
    })),
    nextCursor: rows.length > size ? `${page[page.length - 1].created_at}|${page[page.length - 1].id}` : null
  };
}

export async function getBatch(db, ownerId, id) {
  await ensureSchema(db);
  const batch = await db.prepare("SELECT * FROM batches WHERE owner_id=? AND id=?").bind(ownerId, id).first();
  if (!batch) return null;
  const rows = await db.prepare(
    "SELECT position, account, time, cents, score, signals FROM scored_transactions WHERE owner_id=? AND batch_id=? ORDER BY position"
  ).bind(ownerId, id).all();
  const cases = await db.prepare(
    "SELECT account, score, signals, flagged, transactions, cents, decision, note, reviewed_at FROM cases WHERE owner_id=? AND batch_id=? ORDER BY score DESC, account"
  ).bind(ownerId, id).all();
  return {
    batch: {
      id: batch.id,
      created_at: batch.created_at,
      transactions: batch.transactions,
      accounts: batch.accounts,
      flagged: batch.flagged,
      highest_score: batch.highest_score,
      total_cents: batch.total_cents
    },
    transactions: (rows?.results || []).map(row => ({
      position: row.position,
      account: row.account,
      time: row.time,
      cents: row.cents,
      score: row.score,
      signals: JSON.parse(row.signals)
    })),
    cases: (cases?.results || []).map(row => ({
      account: row.account,
      score: row.score,
      signals: JSON.parse(row.signals),
      flagged: row.flagged,
      transactions: row.transactions,
      cents: row.cents,
      decision: row.decision,
      note: row.note,
      reviewed_at: row.reviewed_at
    }))
  };
}

export async function deleteBatch(db, ownerId, id) {
  await ensureSchema(db);
  const owned = await db.prepare("SELECT id FROM batches WHERE owner_id=? AND id=?").bind(ownerId, id).first();
  if (!owned) return false;
  await db.batch([
    db.prepare("DELETE FROM scored_transactions WHERE owner_id=? AND batch_id=?").bind(ownerId, id),
    db.prepare("DELETE FROM cases WHERE owner_id=? AND batch_id=?").bind(ownerId, id),
    db.prepare("DELETE FROM batches WHERE owner_id=? AND id=?").bind(ownerId, id)
  ]);
  return true;
}

export async function listCases(db, ownerId, {decision = null, limit = 100} = {}) {
  await ensureSchema(db);
  const size = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const clauses = ["owner_id = ?"];
  const args = [ownerId];
  if (decision) {
    clauses.push("decision = ?");
    args.push(decision);
  }
  const result = await db.prepare(
    `SELECT batch_id, account, score, signals, flagged, transactions, cents, decision, note, reviewed_at
       FROM cases WHERE ${clauses.join(" AND ")} ORDER BY score DESC, account LIMIT ?`
  ).bind(...args, size).all();
  return (result?.results || []).map(row => ({
    batch_id: row.batch_id,
    account: row.account,
    score: row.score,
    signals: JSON.parse(row.signals),
    flagged: row.flagged,
    transactions: row.transactions,
    cents: row.cents,
    decision: row.decision,
    note: row.note,
    reviewed_at: row.reviewed_at
  }));
}

export async function reviewCase(db, ownerId, batchId, account, {decision, note = ""}) {
  await ensureSchema(db);
  const row = await db.prepare("SELECT account FROM cases WHERE owner_id=? AND batch_id=? AND account=?").bind(ownerId, batchId, account).first();
  if (!row) return null;
  const reviewedAt = new Date().toISOString();
  await db.prepare(
    "UPDATE cases SET decision=?, note=?, reviewed_at=? WHERE owner_id=? AND batch_id=? AND account=?"
  ).bind(decision, String(note).slice(0, 500), reviewedAt, ownerId, batchId, account).run();
  return {batch_id: batchId, account, decision, note: String(note).slice(0, 500), reviewed_at: reviewedAt};
}

export async function stats(db, ownerId) {
  await ensureSchema(db);
  const totals = await db.prepare(
    "SELECT COUNT(*) AS batches, SUM(transactions) AS transactions, SUM(flagged) AS flagged FROM batches WHERE owner_id=?"
  ).bind(ownerId).first();
  const decisions = await db.prepare(
    "SELECT decision, COUNT(*) AS count FROM cases WHERE owner_id=? GROUP BY decision"
  ).bind(ownerId).all();
  return {
    batches: Number(totals?.batches || 0),
    transactions: Number(totals?.transactions || 0),
    flagged_accounts: Number(totals?.flagged || 0),
    decisions: Object.fromEntries((decisions?.results || []).map(row => [row.decision, Number(row.count)]))
  };
}
