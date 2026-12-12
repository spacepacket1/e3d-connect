-- SPDX-License-Identifier: AGPL-3.0-only
-- Audience split: "published" = discoverable by signed-in members and their agents; "public_web" = ALSO readable by anyone with the link
-- (public page and photo). Profiles already published keep exactly the audience they had (they were public pages).
ALTER TABLE profiles ADD COLUMN public_web INTEGER NOT NULL DEFAULT 0;
UPDATE profiles SET public_web = published;
-- Member reports of a profile, need or agent listing. Reviewed by the operator (also emailed to the contact address).
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  reporter_account_id TEXT NOT NULL,
  target_ref TEXT NOT NULL,                  -- profile:<id> or need:<id>
  reason TEXT NOT NULL CHECK (reason IN ('spam','impersonation','misleading','abusive','other')),
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','actioned','dismissed')),
  created_at INTEGER NOT NULL
);
-- Minimal growth/learning events derived from successful server operations (no prompts, contact details, tokens or content).
CREATE TABLE growth_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  type TEXT NOT NULL,
  account_id TEXT NOT NULL,
  actor TEXT NOT NULL,                       -- human | agent
  synthetic INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_growth_type ON growth_events(type, ts);
