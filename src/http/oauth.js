// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// OAuth 2.1 authorization server + protected-resource metadata for the MCP endpoint (so claude.ai custom connectors can connect).
// Public clients only (no client secrets), PKCE S256 required, exact redirect-URI match, single-use 5-minute codes, rotating refresh
// tokens with reuse detection. The signed-in human approves on a consent page and picks the scopes; the grant becomes a delegate.
const crypto = require("node:crypto");
const { newId, newToken, sha256 } = require("../lib/ids");
const { appendAudit } = require("../lib/auditchain");
const { ALL, DEFAULT_AGENT_SCOPES } = require("../domain/scopes");
const { DomainError } = require("../domain/errors");

const CODE_TTL = 5 * 60_000, ACCESS_TTL = 60 * 60_000, REFRESH_TTL = 30 * 24 * 3600_000, MAX_CLIENTS = 2000;
const bad = (code, description, status = 400) => ({ status, body: { error: code, error_description: description } });
const loopback = (h) => h === "127.0.0.1" || h === "localhost" || h === "[::1]";
function redirectOk(u) {
  try { const p = new URL(u); if (p.hash || p.username || p.password) return false; return p.protocol === "https:" || (p.protocol === "http:" && loopback(p.hostname)); } catch { return false; }
}
const b64u = (buf) => buf.toString("base64url");
const challengeOf = (verifier) => b64u(crypto.createHash("sha256").update(verifier).digest());
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function createOAuth({ domain, base }) {
  const { db, clock } = domain;
  const issuer = base;
  const metadata = () => ({
    issuer, authorization_endpoint: `${issuer}/oauth/authorize`, token_endpoint: `${issuer}/oauth/token`, registration_endpoint: `${issuer}/oauth/register`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"], scopes_supported: ALL
  });
  const resourceMetadata = () => ({ resource: `${issuer}/mcp`, authorization_servers: [issuer], scopes_supported: ALL, bearer_methods_supported: ["header"] });

  function register(b) {
    const uris = b && b.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every((u) => typeof u === "string" && u.length < 500 && redirectOk(u))) return bad("invalid_redirect_uri", "redirect_uris must be 1-5 https URLs (http only for loopback) without fragments");
    if (db.prepare("SELECT COUNT(*) n FROM oauth_clients").get().n >= MAX_CLIENTS) return bad("temporarily_unavailable", "client registration is full", 503);
    const name = String((b && b.client_name) || "MCP client").replace(/[\x00-\x1f<>]/g, "").trim().slice(0, 80) || "MCP client";
    const id = `oc_${newToken().slice(0, 24)}`;
    db.prepare("INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?,?,?,?)").run(id, name, JSON.stringify(uris), clock.now());
    return { status: 201, body: { client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } };
  }
  const client = (id) => { const r = typeof id === "string" && db.prepare("SELECT * FROM oauth_clients WHERE client_id = ?").get(id); return r ? { ...r, uris: JSON.parse(r.redirect_uris) } : null; };

  // Validates an authorization request (query params). Returns { client, scopes } or { error } (never redirected: the client is unproven).
  function checkAuthorize(q) {
    const c = client(q.client_id);
    if (!c) return { error: "Unknown client." };
    if (!c.uris.includes(q.redirect_uri)) return { error: "The redirect address does not match what this client registered." };
    if (q.response_type !== "code") return { error: "Only response_type=code is supported." };
    if (q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(String(q.code_challenge || ""))) return { error: "PKCE with the S256 method is required." };
    const want = String(q.scope || "").split(/[\s,]+/).filter(Boolean).filter((s) => ALL.includes(s));
    return { client: c, scopes: want.length ? want : [...DEFAULT_AGENT_SCOPES] };
  }
  function publicClient(id) { const c = client(id); return c ? { clientName: c.client_name, redirectHost: new URL(c.uris[0]).host } : null; }

  // Called with a signed-in HUMAN principal after the consent screen. Returns the URL to send the browser to.
  function approve(principal, b) {
    if (!principal || principal.actor !== "human") throw new DomainError("forbidden", "only the signed-in person can approve a connection", { status: 403 });
    const chk = checkAuthorize({ ...b, response_type: "code", code_challenge_method: "S256" });
    if (chk.error) throw new DomainError("invalid", chk.error);
    const back = new URL(b.redirect_uri); if (b.state) back.searchParams.set("state", String(b.state).slice(0, 500));
    if (b.deny) { back.searchParams.set("error", "access_denied"); return { redirect: back.toString() }; }
    const scopes = (Array.isArray(b.scopes) ? b.scopes : []).filter((s) => ALL.includes(s));
    if (!scopes.length) throw new DomainError("invalid", "choose at least one permission");
    const code = newToken();
    db.prepare("INSERT INTO oauth_codes (code_hash, client_id, account_id, redirect_uri, code_challenge, scopes, expires_at) VALUES (?,?,?,?,?,?,?)")
      .run(sha256(code), chk.client.client_id, principal.accountId, b.redirect_uri, b.code_challenge, JSON.stringify(scopes), clock.now() + CODE_TTL);
    back.searchParams.set("code", code);
    return { redirect: back.toString() };
  }

  function tokenResponse(delegateId, token, refresh, scopes) {
    return { status: 200, body: { access_token: token, token_type: "Bearer", expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: scopes.join(" ") }, headers: { "Cache-Control": "no-store", Pragma: "no-cache" } };
  }
  function token(b) {
    const c = client(b.client_id);
    if (!c) return bad("invalid_client", "unknown client", 401);
    if (b.grant_type === "authorization_code") {
      const row = typeof b.code === "string" && db.prepare("SELECT * FROM oauth_codes WHERE code_hash = ?").get(sha256(b.code));
      if (row) db.prepare("DELETE FROM oauth_codes WHERE code_hash = ?").run(row.code_hash); // single use, even on failure
      if (!row || row.expires_at <= clock.now() || row.client_id !== c.client_id || row.redirect_uri !== b.redirect_uri) return bad("invalid_grant", "invalid or expired code");
      if (typeof b.code_verifier !== "string" || b.code_verifier.length < 43 || b.code_verifier.length > 128 || !safeEq(challengeOf(b.code_verifier), row.code_challenge)) return bad("invalid_grant", "PKCE verification failed");
      const scopes = JSON.parse(row.scopes), access = `cnt_${newToken()}`, refresh = `cnr_${newToken()}`, id = newId("dg"), now = clock.now();
      db.prepare("INSERT INTO agent_delegates (id, owner_account_id, name, scopes, token_hash, created_at, expires_at) VALUES (?,?,?,?,?,?,?)")
        .run(id, row.account_id, `OAuth: ${c.client_name}`.slice(0, 80), JSON.stringify(scopes), sha256(access), now, now + ACCESS_TTL);
      db.prepare("INSERT INTO oauth_grants (delegate_id, client_id, refresh_hash, refresh_expires_at) VALUES (?,?,?,?)").run(id, c.client_id, sha256(refresh), now + REFRESH_TTL);
      appendAudit(db, { ts: now, owner: row.account_id, actor: "human", op: "oauth.grant", target: id, outcome: "ok", detail: `${c.client_name}: ${scopes.join(",")}`.slice(0, 300) });
      return tokenResponse(id, access, refresh, scopes);
    }
    if (b.grant_type === "refresh_token") {
      const h = typeof b.refresh_token === "string" ? sha256(b.refresh_token) : null;
      const g = h && db.prepare("SELECT * FROM oauth_grants WHERE (refresh_hash = ? OR prev_refresh_hash = ?) AND client_id = ?").get(h, h, c.client_id);
      if (!g) return bad("invalid_grant", "unknown refresh token");
      const d = db.prepare("SELECT * FROM agent_delegates WHERE id = ?").get(g.delegate_id);
      if (g.refresh_hash !== h) { // a rotated-out token was replayed: assume theft, end the grant
        db.prepare("UPDATE agent_delegates SET status = 'revoked', revoked_at = COALESCE(revoked_at, ?) WHERE id = ?").run(clock.now(), g.delegate_id);
        appendAudit(db, { ts: clock.now(), owner: d.owner_account_id, actor: "system", op: "oauth.reuse_revoke", target: g.delegate_id, outcome: "denied", detail: "refresh token reuse" });
        return bad("invalid_grant", "refresh token reuse detected; the connection was revoked");
      }
      if (!d || d.status !== "active" || g.refresh_expires_at <= clock.now()) return bad("invalid_grant", "connection revoked or expired");
      const access = `cnt_${newToken()}`, refresh = `cnr_${newToken()}`, now = clock.now();
      db.prepare("UPDATE agent_delegates SET token_hash = ?, expires_at = ? WHERE id = ?").run(sha256(access), now + ACCESS_TTL, d.id);
      db.prepare("UPDATE oauth_grants SET prev_refresh_hash = refresh_hash, refresh_hash = ?, refresh_expires_at = ? WHERE delegate_id = ?").run(sha256(refresh), now + REFRESH_TTL, d.id);
      return tokenResponse(d.id, access, refresh, JSON.parse(d.scopes));
    }
    return bad("unsupported_grant_type", "use authorization_code or refresh_token");
  }
  return { metadata, resourceMetadata, register, checkAuthorize, publicClient, approve, token };
}
module.exports = { createOAuth };
