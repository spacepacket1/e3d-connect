// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Passwordless sign-in and sessions.
// ADAPTED from an internal E3D service src/login-codes.js: challenge id stored only as SHA-256, email bound by HMAC,
// expiry, single use, limited attempts. Changes: SQLite, emailed 6-digit code verified here (the platform split does not exist),
// HMAC key from config secret. Email NEVER links to any other identity space (Pilot/Crypto accounts): links need an explicit proof.
const crypto = require("node:crypto");
const { newId, sha256, newToken } = require("../lib/ids");
const { normalizeEmail, canonicalEmail } = require("../lib/email");
const { E } = require("./errors");

const CODE_TTL_MS = 10 * 60_000;
const SESSION_TTL_MS = 30 * 24 * 3600_000;
const MAX_ATTEMPTS = 5;

function createAuth({ db, clock, mailer, limiter, secret }) {
  const emailHmac = (e) => crypto.createHmac("sha256", secret).update(e).digest("hex");
  const codeHash = (challengeId, code) => crypto.createHmac("sha256", secret).update(`${challengeId}:${code}`).digest("hex");

  async function requestCode(emailRaw) {
    const email = normalizeEmail(emailRaw);
    if (!email) throw E.invalid("a valid email address is required");
    const lim = limiter.take("login_code_email", canonicalEmail(email));
    if (!lim.ok) throw E.rateLimited(lim.retryAfterMs, "too many codes requested for this address");
    const challengeId = newToken();
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    db.prepare("INSERT INTO auth_codes (id, email_hmac, code_hash, expires_at, created_at) VALUES (?,?,?,?,?)")
      .run(sha256(challengeId), emailHmac(email), codeHash(challengeId, code), clock.now() + CODE_TTL_MS, clock.now());
    await mailer.send({ to: email, kind: "login_code", subject: "Your E3D-Connect sign-in code", text: `Your sign-in code is ${code}. It expires in 10 minutes.`, meta: { code } });
    // The challenge id binds completion to the client that asked (like the login cookie of the service this was adapted from).
    return { challengeId, expiresInSeconds: CODE_TTL_MS / 1000 };
  }

  function createSession(accountId, label = null) {
    const token = `cns_${newToken()}`;
    db.prepare("INSERT INTO sessions (token_hash, account_id, created_at, expires_at, label) VALUES (?,?,?,?,?)").run(sha256(token), accountId, clock.now(), clock.now() + SESSION_TTL_MS, label ? String(label).slice(0, 60) : null);
    return token;
  }
  // Session ids shown to people are a prefix of the token HASH, never of the token.
  const sessionIdOf = (tokenHash) => tokenHash.slice(0, 16);
  function listSessions(accountId, currentId) {
    return db.prepare("SELECT token_hash, label, created_at, expires_at FROM sessions WHERE account_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC").all(accountId, clock.now())
      .map((s) => ({ sessionId: sessionIdOf(s.token_hash), label: s.label || "Browser", createdAt: s.created_at, expiresAt: s.expires_at, current: sessionIdOf(s.token_hash) === currentId }));
  }
  // exceptId: keep that session (sign out everywhere else); omit to end them all.
  function revokeSessions(accountId, exceptId = null) {
    const rows = db.prepare("SELECT token_hash FROM sessions WHERE account_id = ? AND revoked_at IS NULL").all(accountId).filter((s) => sessionIdOf(s.token_hash) !== exceptId);
    const up = db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?");
    for (const s of rows) up.run(clock.now(), s.token_hash);
    return rows.length;
  }

  function verifyCode(emailRaw, challengeId, code, { synthetic = 0, label = null } = {}) {
    const email = normalizeEmail(emailRaw);
    if (!email || typeof challengeId !== "string" || !/^\d{6}$/.test(String(code))) throw E.invalid("invalid code");
    const lim = limiter.take("login_code_attempt", canonicalEmail(email));
    if (!lim.ok) throw E.rateLimited(lim.retryAfterMs);
    const row = db.prepare("SELECT * FROM auth_codes WHERE id = ?").get(sha256(challengeId));
    const fail = () => E.invalid("invalid or expired code"); // one generic failure for every branch
    if (!row || row.expires_at <= clock.now() || row.email_hmac !== emailHmac(email) || row.attempts >= MAX_ATTEMPTS) throw fail();
    const good = crypto.timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(codeHash(challengeId, String(code))));
    if (!good) { db.prepare("UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ?").run(row.id); throw fail(); }
    db.prepare("DELETE FROM auth_codes WHERE id = ?").run(row.id); // single use
    let acct = db.prepare("SELECT * FROM accounts WHERE email = ?").get(email);
    if (!acct) {
      const id = newId("cn", 12);
      db.prepare("INSERT INTO accounts (id, email, synthetic, created_at) VALUES (?,?,?,?)").run(id, email, synthetic ? 1 : 0, clock.now());
      db.prepare("INSERT INTO contact_prefs (account_id, updated_at) VALUES (?,?)").run(id, clock.now());
      acct = { id, email };
    }
    return { accountId: acct.id, sessionToken: createSession(acct.id, label), isNew: !acct.created_at };
  }

  function logout(token) { db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").run(clock.now(), sha256(token)); }

  // Resolve a bearer token to a principal. Delegates are re-read from the DB on every call so revocation is immediate.
  function authenticate(token) {
    if (typeof token !== "string" || token.length < 12) throw E.unauthenticated();
    if (token.startsWith("cns_")) {
      const s = db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(sha256(token));
      if (!s || s.revoked_at || s.expires_at <= clock.now()) throw E.unauthenticated("session expired or revoked");
      return { accountId: s.account_id, actor: "human", sessionId: sessionIdOf(s.token_hash) };
    }
    if (token.startsWith("cnt_")) {
      const d = db.prepare("SELECT * FROM agent_delegates WHERE token_hash = ?").get(sha256(token));
      if (!d) throw E.unauthenticated("unknown delegate token");
      return resolveDelegate(d.id);
    }
    throw E.unauthenticated();
  }

  function resolveDelegate(delegateId) {
    const d = db.prepare("SELECT * FROM agent_delegates WHERE id = ?").get(delegateId);
    if (!d || d.status !== "active" || (d.expires_at && d.expires_at <= clock.now())) throw E.unauthenticated("delegation revoked or expired");
    db.prepare("UPDATE agent_delegates SET last_used_at = ? WHERE id = ?").run(clock.now(), d.id);
    return { accountId: d.owner_account_id, actor: "agent", delegateId: d.id, delegateName: d.name, scopes: new Set(JSON.parse(d.scopes)) };
  }

  return { requestCode, verifyCode, createSession, logout, authenticate, resolveDelegate, listSessions, revokeSessions };
}
module.exports = { createAuth };
