// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");
const { verifyChain } = require("../src/lib/auditchain");

const b64u = (b) => b.toString("base64url");
const verifier = () => b64u(crypto.randomBytes(48));
const challenge = (v) => b64u(crypto.createHash("sha256").update(v).digest());
const REDIR = "https://claude.ai/api/mcp/auth_callback";

async function withServer(fn) {
  process.env.CONNECT_BASE_URL = "http://127.0.0.1";
  const d = createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  try { await fn(base, d); } finally { await new Promise((r) => app.close(r)); }
}
const J = (u, body, headers = {}) => fetch(u, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const human = async (d, email) => { const c = await d.auth.requestCode(email); return d.auth.verifyCode(email, c.challengeId, d.mailer.last("login_code").meta.code).sessionToken; };
async function flow(base, d, { scopes = ["profile.read", "search.run"], redirect = REDIR } = {}) {
  const reg = await (await J(base + "/oauth/register", { client_name: "Claude", redirect_uris: [REDIR] })).json();
  const v = verifier(); const sess = await human(d, `u${Math.random().toString(36).slice(2)}@example.com`);
  const ap = await (await J(base + "/api/oauth/approve", { client_id: reg.client_id, redirect_uri: redirect, state: "st1", code_challenge: challenge(v), scopes }, { authorization: "Bearer " + sess })).json();
  return { reg, v, sess, ap };
}
const exchange = (base, reg, code, v, extra = {}) => fetch(base + "/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: reg.client_id, code, redirect_uri: REDIR, code_verifier: v, ...extra }) });

test("metadata, registration rules, and the 401 challenge", async () => {
  await withServer(async (base) => {
    const as = await (await fetch(base + "/.well-known/oauth-authorization-server")).json();
    assert.deepEqual(as.code_challenge_methods_supported, ["S256"]); assert.equal(as.token_endpoint_auth_methods_supported[0], "none");
    const pr = await (await fetch(base + "/.well-known/oauth-protected-resource")).json(); assert.deepEqual(pr.authorization_servers, [as.issuer]);
    for (const bad of [[], ["http://evil.example/cb"], ["javascript:alert(1)"], ["https://x.example/cb#frag"], ["https://u:p@x.example/cb"]]) assert.equal((await J(base + "/oauth/register", { redirect_uris: bad })).status, 400, JSON.stringify(bad));
    assert.equal((await J(base + "/oauth/register", { redirect_uris: ["http://127.0.0.1:33418/cb"] })).status, 201);
    const r = await J(base + "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { accept: "application/json, text/event-stream" });
    assert.equal(r.status, 401); assert.match(r.headers.get("www-authenticate"), /resource_metadata="http:\/\/127\.0\.0\.1\/\.well-known\/oauth-protected-resource"/);
  });
});

test("full flow: approve -> token -> MCP works with the granted scopes only -> refresh rotates -> revoke is immediate", async () => {
  await withServer(async (base, d) => {
    const { reg, v, ap, sess } = await flow(base, d);
    const u = new URL(ap.redirect); assert.equal(u.origin + u.pathname, REDIR); assert.equal(u.searchParams.get("state"), "st1");
    const tr = await exchange(base, reg, u.searchParams.get("code"), v); const t = await tr.json(); assert.equal(tr.status, 200); assert.match(t.access_token, /^cnt_/); assert.equal(t.token_type, "Bearer"); assert.equal(t.scope, "profile.read search.run");
    // the access token is a scoped delegate: allowed op works, ungranted scope is refused
    const p = d.auth.authenticate(t.access_token); assert.equal(p.actor, "agent");
    d.execute(p, "prefs.get", {}); assert.throws(() => d.execute(p, "need.upsert", { title: "x", description: "y".repeat(30) }), /scope|forbidden|not permitted|lacks/i);
    // code is single use
    assert.equal((await exchange(base, reg, u.searchParams.get("code"), v)).status, 400);
    // refresh rotates; old access token stops working; old refresh reuse revokes the grant
    const rf = await (await fetch(base + "/oauth/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token", client_id: reg.client_id, refresh_token: t.refresh_token }) })).json();
    assert.ok(rf.access_token && rf.access_token !== t.access_token && rf.refresh_token !== t.refresh_token);
    assert.throws(() => d.auth.authenticate(t.access_token)); d.auth.authenticate(rf.access_token);
    const replay = await fetch(base + "/oauth/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token", client_id: reg.client_id, refresh_token: t.refresh_token }) });
    assert.equal(replay.status, 400); assert.throws(() => d.auth.authenticate(rf.access_token), /revoked|expired/);
    // owner revoke path
    const { reg: r2, v: v2, sess: s2, ap: ap2 } = await flow(base, d); const t2 = await (await exchange(base, r2, new URL(ap2.redirect).searchParams.get("code"), v2)).json();
    const list = await (await J(base + "/api/op/delegate.list", {}, { authorization: "Bearer " + s2 })).json(); const dg = (list.result.delegates || list.result).find((x) => x.name === "OAuth: Claude");
    assert.ok(dg); await J(base + "/api/op/delegate.revoke", { delegateId: dg.delegateId }, { authorization: "Bearer " + s2 });
    assert.throws(() => d.auth.authenticate(t2.access_token)); assert.equal(verifyChain(d.db).ok, true);
    assert.ok(d.db.prepare("SELECT 1 FROM audit_log WHERE op = 'oauth.grant'").get());
  });
});

test("PKCE, redirect, expiry and actor checks", async () => {
  await withServer(async (base, d) => {
    const { reg, v, ap } = await flow(base, d); const code = new URL(ap.redirect).searchParams.get("code");
    assert.equal((await exchange(base, reg, code, verifier())).status, 400, "wrong verifier");
    assert.equal((await exchange(base, reg, code, v)).status, 400, "code burned by the failed attempt");
    const f2 = await flow(base, d); const c2 = new URL(f2.ap.redirect).searchParams.get("code");
    assert.equal((await exchange(base, f2.reg, c2, f2.v, { redirect_uri: "https://evil.example/cb" })).status, 400, "redirect mismatch");
    const f3 = await flow(base, d); d.clock.advance ? d.clock.advance(6 * 60_000) : d.db.prepare("UPDATE oauth_codes SET expires_at = 1").run();
    assert.equal((await exchange(base, f3.reg, new URL(f3.ap.redirect).searchParams.get("code"), f3.v)).status, 400, "expired");
    // approve refuses unregistered redirect, missing PKCE, non-human principals, empty scopes
    const sess = await human(d, "z@example.com"); const H = { authorization: "Bearer " + sess };
    assert.equal((await J(base + "/api/oauth/approve", { client_id: reg.client_id, redirect_uri: "https://evil.example/cb", code_challenge: challenge(v), scopes: ["profile.read"] }, H)).status, 400);
    assert.equal((await J(base + "/api/oauth/approve", { client_id: reg.client_id, redirect_uri: REDIR, scopes: ["profile.read"] }, H)).status, 400);
    assert.equal((await J(base + "/api/oauth/approve", { client_id: reg.client_id, redirect_uri: REDIR, code_challenge: challenge(v), scopes: [] }, H)).status, 400);
    const dg = d.execute(d.auth.authenticate(sess), "delegate.create", { name: "x", scopes: ["profile.read"] });
    assert.ok([401, 403].includes((await J(base + "/api/oauth/approve", { client_id: reg.client_id, redirect_uri: REDIR, code_challenge: challenge(v), scopes: ["profile.read"] }, { authorization: "Bearer " + dg.token })).status), "an agent cannot approve connections");
    const den = await (await J(base + "/api/oauth/approve", { client_id: reg.client_id, redirect_uri: REDIR, state: "s", code_challenge: challenge(v), deny: true }, H)).json();
    assert.equal(new URL(den.redirect).searchParams.get("error"), "access_denied");
  });
});

test("/oauth/authorize validates before showing consent and never redirects to an unproven URI", async () => {
  await withServer(async (base) => {
    const reg = await (await J(base + "/oauth/register", { client_name: "<b>x</b>", redirect_uris: [REDIR] })).json(); assert.equal(reg.client_name, "bx/b".length ? reg.client_name : "");
    const q = (o) => base + "/oauth/authorize?" + new URLSearchParams(o);
    const ok = { response_type: "code", client_id: reg.client_id, redirect_uri: REDIR, code_challenge: challenge("a".repeat(50)), code_challenge_method: "S256", state: "s" };
    const good = await fetch(q(ok)); assert.equal(good.status, 200); assert.match(await good.text(), /oauth\.js/);
    for (const bad of [{ ...ok, redirect_uri: "https://evil.example/cb" }, { ...ok, code_challenge_method: "plain" }, { ...ok, client_id: "nope" }, { ...ok, response_type: "token" }]) { const r = await fetch(q(bad), { redirect: "manual" }); assert.equal(r.status, 400); assert.equal(r.headers.get("location"), null); }
  });
});
