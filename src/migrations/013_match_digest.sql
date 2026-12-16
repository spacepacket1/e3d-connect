-- Weekly "new possible matches" email: opt-in preference per account, and a record of what was already mailed (never twice).
CREATE TABLE digest_prefs (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  enabled INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER,
  cursor INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE TABLE digest_sent (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, kind, ref)
);
