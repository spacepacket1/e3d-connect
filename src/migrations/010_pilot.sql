-- SPDX-License-Identifier: AGPL-3.0-only
-- A member's OWN Pilot key (spending caps are set on the Pilot side). Stored encrypted; never returned, logged or exported.
CREATE TABLE pilot_links (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
