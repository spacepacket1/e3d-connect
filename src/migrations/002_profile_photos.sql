-- SPDX-License-Identifier: AGPL-3.0-only
-- One photo per profile. Bytes are sanitized (metadata stripped) before storage; only a human owner can set or clear it.
CREATE TABLE profile_photos (
  profile_id TEXT PRIMARY KEY REFERENCES profiles(id),
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png')),
  bytes BLOB NOT NULL,
  sha256 TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  set_by_account TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL
);
