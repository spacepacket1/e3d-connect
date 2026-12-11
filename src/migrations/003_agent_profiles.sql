-- migrate:no-fk
-- SPDX-License-Identifier: AGPL-3.0-only
-- Agent profiles: a listed AI agent/service. It always belongs to a human sponsor (account_id), who attests accountability.
-- Rebuild profiles to widen the kind CHECK (SQLite cannot alter it) and add the agent columns. Existing rows are copied unchanged.
CREATE TABLE profiles_new (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('person','organization','agent')),
  account_id TEXT REFERENCES accounts(id),   -- person profiles, and the SPONSOR of agent profiles
  org_id TEXT REFERENCES organizations(id),
  slug TEXT UNIQUE,
  display_name TEXT NOT NULL,
  headline TEXT,
  summary TEXT,
  location TEXT,
  private_qualification TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  synthetic INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  agent_operator TEXT,                       -- declared: model/vendor/runtime behind the agent
  agent_autonomy TEXT CHECK (agent_autonomy IN ('human_reviewed','supervised','autonomous')),
  sponsor_statement TEXT,                    -- the sponsor's own words accepting accountability
  sponsor_attested_at INTEGER,
  CHECK (kind <> 'agent' OR (account_id IS NOT NULL AND org_id IS NULL AND sponsor_attested_at IS NOT NULL))
);
INSERT INTO profiles_new (id, kind, account_id, org_id, slug, display_name, headline, summary, location, private_qualification, published, published_at, revision, synthetic, created_at, updated_at)
  SELECT id, kind, account_id, org_id, slug, display_name, headline, summary, location, private_qualification, published, published_at, revision, synthetic, created_at, updated_at FROM profiles;
DROP TABLE profiles;
ALTER TABLE profiles_new RENAME TO profiles;
-- One person profile per account (the old code assumed it); agent profiles are limited by the domain layer.
CREATE UNIQUE INDEX idx_profiles_person ON profiles(account_id) WHERE kind = 'person';
CREATE INDEX idx_profiles_sponsor ON profiles(account_id) WHERE kind = 'agent';
