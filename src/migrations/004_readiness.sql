-- SPDX-License-Identifier: AGPL-3.0-only
-- Tamper-evident audit chain (rows written before this migration stay unchained) and the mail suppression list.
ALTER TABLE audit_log ADD COLUMN prev_hash TEXT;
ALTER TABLE audit_log ADD COLUMN hash TEXT;
CREATE TABLE mail_suppressions (
  email TEXT PRIMARY KEY,                    -- normalized address, as SES reports it
  reason TEXT NOT NULL CHECK (reason IN ('bounce','complaint')),
  created_at INTEGER NOT NULL
);
