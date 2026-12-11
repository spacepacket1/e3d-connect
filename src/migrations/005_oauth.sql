-- SPDX-License-Identifier: AGPL-3.0-only
-- OAuth 2.1 (authorization code + PKCE S256, public clients, dynamic registration) for MCP connectors such as claude.ai.
-- A grant IS a delegate: the access token is a short-lived delegate token, so scopes, quotas, attribution and instant revocation
-- are the same as for hand-made delegates. Only hashes of codes and refresh tokens are stored.
CREATE TABLE oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,               -- JSON array, exact-match
  created_at INTEGER NOT NULL
);
CREATE TABLE oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scopes TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE oauth_grants (
  delegate_id TEXT PRIMARY KEY REFERENCES agent_delegates(id),
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id),
  refresh_hash TEXT NOT NULL,
  prev_refresh_hash TEXT,                    -- reuse of a rotated token revokes the whole grant
  refresh_expires_at INTEGER NOT NULL
);
CREATE INDEX idx_oauth_grants_refresh ON oauth_grants(refresh_hash);
