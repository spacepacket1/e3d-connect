-- SPDX-License-Identifier: AGPL-3.0-only
-- Each party to an accepted introduction can say whether it led to a useful conversation (the number the product actually needs).
CREATE TABLE intro_feedback (
  request_id TEXT NOT NULL REFERENCES intro_requests(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  useful INTEGER NOT NULL CHECK (useful IN (0,1)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (request_id, account_id)
);
