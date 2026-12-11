-- SPDX-License-Identifier: AGPL-3.0-only
-- E3D-Connect reference schema (SQLite). Production datastore is a deployment decision; all access is via src/domain.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,                 -- cn_<hex>; opaque, never derived from email or any external identity
  email TEXT NOT NULL UNIQUE,          -- normalized, verified by one-time code
  display_name TEXT,
  synthetic INTEGER NOT NULL DEFAULT 0,-- demo fixture account; isolated from real members
  created_at INTEGER NOT NULL
);
CREATE TABLE auth_codes (
  id TEXT PRIMARY KEY,                 -- sha256 of random challenge id
  email_hmac TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
-- External identities (Pilot account, Crypto wallet, ...) attach only through a proof run by the account holder. Never by email match.
CREATE TABLE identity_links (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  verified_by TEXT NOT NULL,           -- the proof method, e.g. 'oauth_consent', 'wallet_signature'
  verified_at INTEGER NOT NULL,
  PRIMARY KEY (provider, external_id)
);
CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'registered',   -- registered | researched_external (not a consenting member; no contact, no intros)
  synthetic INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES accounts(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE org_members (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  role TEXT NOT NULL CHECK (role IN ('owner','admin','member')),
  added_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, account_id)
);
CREATE TABLE org_invites (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  email_hmac TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending'
);
-- A profile is the public-facing capability page of a person or an organization.
CREATE TABLE profiles (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('person','organization')),
  account_id TEXT REFERENCES accounts(id),   -- person profiles
  org_id TEXT REFERENCES organizations(id),  -- organization profiles
  slug TEXT UNIQUE,
  display_name TEXT NOT NULL,
  headline TEXT,
  summary TEXT,
  location TEXT,
  private_qualification TEXT,                -- never shown to anyone but the owner (and delegates with scope private.read)
  published INTEGER NOT NULL DEFAULT 0,      -- deliberate publication; 0 = draft
  published_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  synthetic INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE capabilities (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id),
  title TEXT NOT NULL,
  description TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  -- Declared by the provider (self-reported), never inferred:
  available_from TEXT,                       -- ISO date
  min_engagement_usd INTEGER,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','private')),
  created_at INTEGER NOT NULL
);
-- Evidence references. Tier separates what is known: only 'self_reported' can be created through the API (no verifier exists in v1).
CREATE TABLE evidence_refs (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id),
  capability_id TEXT REFERENCES capabilities(id),
  kind TEXT NOT NULL,                        -- work_sample | case_study | link | document
  title TEXT NOT NULL,
  summary TEXT,
  url TEXT,
  tier TEXT NOT NULL DEFAULT 'self_reported' CHECK (tier IN ('self_reported','third_party','verified_control','demonstrated_outcome')),
  verified_by TEXT,                          -- verifier identity for tiers above self_reported
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','private')),
  created_at INTEGER NOT NULL
);
CREATE TABLE needs (
  id TEXT PRIMARY KEY,
  owner_account_id TEXT NOT NULL REFERENCES accounts(id),
  org_id TEXT REFERENCES organizations(id),
  title TEXT NOT NULL,
  description TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  budget_max_usd INTEGER,
  needed_by TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','closed')),
  revision INTEGER NOT NULL DEFAULT 1,
  synthetic INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE contact_prefs (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  accepts_intros INTEGER NOT NULL DEFAULT 1,
  max_pending INTEGER NOT NULL DEFAULT 10,
  require_purpose_min INTEGER NOT NULL DEFAULT 20,  -- min chars in a request's stated purpose
  updated_at INTEGER NOT NULL
);
CREATE TABLE blocks (
  account_id TEXT NOT NULL REFERENCES accounts(id),    -- the blocker
  blocked_account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, blocked_account_id)
);
CREATE TABLE agent_delegates (
  id TEXT PRIMARY KEY,                       -- dg_<hex>
  owner_account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  scopes TEXT NOT NULL,                      -- JSON array
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER,
  last_used_at INTEGER
);
CREATE TABLE search_sessions (
  id TEXT PRIMARY KEY,
  owner_account_id TEXT NOT NULL REFERENCES accounts(id),
  created_by_delegate TEXT REFERENCES agent_delegates(id),
  target TEXT NOT NULL DEFAULT 'providers' CHECK (target IN ('providers','needs')),
  criteria TEXT NOT NULL,                    -- structured criteria JSON (kept separately from conversation text)
  criteria_version INTEGER NOT NULL DEFAULT 1,
  selected TEXT NOT NULL DEFAULT '[]',       -- JSON array of stable result refs
  last_result_set_id TEXT,
  need_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE result_sets (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES search_sessions(id),
  seq INTEGER NOT NULL,
  criteria_snapshot TEXT NOT NULL,
  items TEXT NOT NULL,                       -- JSON: [{rank, ref, revision, score, reasons, evidence_ids, unknowns}]
  created_at INTEGER NOT NULL
);
CREATE TABLE search_turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES search_sessions(id),
  seq INTEGER NOT NULL,
  actor TEXT NOT NULL,                       -- human | agent
  delegate_id TEXT,
  prompt TEXT NOT NULL,
  interpretation TEXT NOT NULL,              -- JSON plan the interpreter produced (validated)
  result_set_id TEXT,
  response TEXT NOT NULL,                    -- JSON: {text, blocks}
  created_at INTEGER NOT NULL
);
CREATE TABLE intro_requests (
  id TEXT PRIMARY KEY,
  requester_account_id TEXT NOT NULL REFERENCES accounts(id),
  requested_by_delegate TEXT REFERENCES agent_delegates(id),
  to_profile_id TEXT NOT NULL REFERENCES profiles(id),
  recipient_account_id TEXT NOT NULL REFERENCES accounts(id),
  session_id TEXT,
  need_id TEXT,
  purpose TEXT NOT NULL,
  shared_fields TEXT NOT NULL,               -- JSON array of explicitly selected fields to release on acceptance
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','withdrawn','blocked')),
  decline_reason TEXT,
  created_at INTEGER NOT NULL,
  responded_at INTEGER
);
CREATE INDEX idx_intro_pair ON intro_requests(requester_account_id, recipient_account_id, status);
CREATE TABLE introductions (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE REFERENCES intro_requests(id),
  account_a TEXT NOT NULL,
  account_b TEXT NOT NULL,
  released TEXT NOT NULL,                    -- JSON: contact details released to each side (only after mutual acceptance)
  created_at INTEGER NOT NULL
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  owner_account_id TEXT NOT NULL,            -- the accountable party
  actor TEXT NOT NULL,                       -- human | agent | system
  delegate_id TEXT,
  op TEXT NOT NULL,
  target TEXT,
  outcome TEXT NOT NULL,                     -- ok | denied | error
  detail TEXT
);
CREATE INDEX idx_audit_owner ON audit_log(owner_account_id, id);
CREATE TABLE idempotency_keys (
  owner_account_id TEXT NOT NULL,
  op TEXT NOT NULL,
  key TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_account_id, op, key)
);
CREATE TABLE queued_actions (
  id TEXT PRIMARY KEY,
  owner_account_id TEXT NOT NULL,
  delegate_id TEXT,
  op TEXT NOT NULL,
  input TEXT NOT NULL,
  run_after INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','done','denied','error')),
  result TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE rate_limits (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
);
-- Cost measurement: platform-hosted model work vs requests an external agent makes with its own model.
CREATE TABLE usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  owner_account_id TEXT NOT NULL,
  op TEXT NOT NULL,
  actor TEXT NOT NULL,
  platform_model INTEGER NOT NULL DEFAULT 0, -- 1 if the platform's model adapter ran
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro INTEGER NOT NULL DEFAULT 0,     -- micro-USD from the configured rate table
  source TEXT NOT NULL DEFAULT 'estimate',   -- estimate | provider_reported
  latency_ms INTEGER NOT NULL DEFAULT 0
);
