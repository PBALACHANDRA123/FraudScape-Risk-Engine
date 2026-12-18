CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  transactions INTEGER NOT NULL,
  accounts INTEGER NOT NULL,
  flagged INTEGER NOT NULL,
  highest_score INTEGER NOT NULL,
  total_cents INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS batches_owner_created ON batches(owner_id, created_at DESC);
CREATE TABLE IF NOT EXISTS scored_transactions (
  batch_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  account TEXT NOT NULL,
  time INTEGER NOT NULL,
  cents INTEGER NOT NULL,
  score INTEGER NOT NULL,
  signals TEXT NOT NULL,
  PRIMARY KEY (batch_id, position)
);
CREATE INDEX IF NOT EXISTS scored_owner_account ON scored_transactions(owner_id, account);
CREATE TABLE IF NOT EXISTS cases (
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
);
CREATE INDEX IF NOT EXISTS cases_owner ON cases(owner_id, decision);
