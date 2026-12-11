-- SPDX-License-Identifier: AGPL-3.0-only
-- WebAuthn passkeys. Only public keys are stored. Challenges are single-use and expire in 5 minutes.
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,                       -- credential id (base64url)
  account_id TEXT NOT NULL REFERENCES accounts(id),
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,                           -- JSON array
  device_type TEXT,                          -- singleDevice | multiDevice
  backed_up INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX idx_passkeys_account ON passkeys(account_id);
CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,                       -- hash of the challenge id handed to the browser
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register','login')),
  account_id TEXT,
  expires_at INTEGER NOT NULL
);
