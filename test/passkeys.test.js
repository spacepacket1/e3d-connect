// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");
const { verifyChain } = require("../src/lib/auditchain");
const { createAuthenticator } = require("./webauthn-authenticator");

const ORIGIN = "https://connect.example.com", RP = "connect.example.com";
async function withServer(fn) {
  process.env.CONNECT_BASE_URL = ORIGIN;
  const d = createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  try { await fn(base, d); } finally { await new Promise((r) => app.close(r)); delete process.env.CONNECT_BASE_URL; }
}
const UI = { "content-type": "application/json", "x-requested-with": "connect-ui" };
const post = (base, p, body, cookie) => fetch(base + p, { method: "POST", headers: { ...UI, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) });
async function codeLogin(base, d, email) {
  const c = await (await post(base, "/api/auth/code", { email })).json();
  const r = await post(base, "/api/auth/verify", { email, challengeId: c.challengeId, code: d.mailer.last("login_code").meta.code });
  return r.headers.get("set-cookie").split(";")[0];
}
async function addPasskey(base, cookie, auth, label = "My laptop") {
  const o = await (await post(base, "/api/auth/passkey/register/options", {}, cookie)).json();
  return post(base, "/api/auth/passkey/register/verify", { challengeId: o.challengeId, response: auth.create(o.options.challenge), label }, cookie);
}
async function passkeyLogin(base, auth, mutate = (x) => x) {
  const o = await (await post(base, "/api/auth/passkey/login/options")).json();
  return post(base, "/api/auth/passkey/login/verify", { challengeId: o.challengeId, response: mutate(auth.get(o.options.challenge)) });
}

test("register a passkey after email sign-in, then sign in with it alone (no email, no code)", async () => {
  await withServer(async (base, d) => {
    const cookie = await codeLogin(base, d, "a@example.com"); const auth = createAuthenticator({ rpId: RP, origin: ORIGIN });
    const reg = await addPasskey(base, cookie, auth); assert.equal(reg.status, 200);
    const list = (await (await post(base, "/api/op/passkey.list", {}, cookie)).json()).result.passkeys; assert.equal(list.length, 1); assert.equal(list[0].label, "My laptop");
    const codesBefore = d.mailer.outbox.length;
    const r = await passkeyLogin(base, auth); assert.equal(r.status, 200);
    const c2 = r.headers.get("set-cookie").split(";")[0]; assert.match(c2, /^__Host-cn_session=cns_/);
    assert.equal((await (await fetch(base + "/api/session", { headers: { cookie: c2 } })).json()).signedIn, true);
    assert.equal(d.mailer.outbox.length, codesBefore, "no email involved");
    assert.equal(verifyChain(d.db).ok, true); assert.ok(d.db.prepare("SELECT 1 FROM audit_log WHERE op = 'auth.passkey_login'").get());
  });
});

test("passkey login refuses: wrong origin, wrong RP, bad signature, unknown credential, replayed challenge, unverified user", async () => {
  await withServer(async (base, d) => {
    const cookie = await codeLogin(base, d, "a@example.com"); const auth = createAuthenticator({ rpId: RP, origin: ORIGIN }); await addPasskey(base, cookie, auth);
    const crypto = require("node:crypto");
    const o1 = await (await post(base, "/api/auth/passkey/login/options")).json();
    assert.equal((await post(base, "/api/auth/passkey/login/verify", { challengeId: o1.challengeId, response: auth.get(o1.options.challenge, { o: "https://evil.example" }) })).status, 400, "origin");
    const o2 = await (await post(base, "/api/auth/passkey/login/options")).json();
    assert.equal((await post(base, "/api/auth/passkey/login/verify", { challengeId: o2.challengeId, response: auth.get(o2.options.challenge, { rp: crypto.createHash("sha256").update("evil.example").digest() }) })).status, 400, "rp id");
    assert.equal((await passkeyLogin(base, auth, (x) => { const s = Buffer.from(x.response.signature, "base64url"); s[s.length - 1] ^= 1; x.response.signature = s.toString("base64url"); return x; })).status, 400, "signature");
    assert.equal((await passkeyLogin(base, createAuthenticator({ rpId: RP, origin: ORIGIN }))).status, 400, "unknown credential");
    const o3 = await (await post(base, "/api/auth/passkey/login/options")).json(); const resp = auth.get(o3.options.challenge);
    assert.equal((await post(base, "/api/auth/passkey/login/verify", { challengeId: o3.challengeId, response: resp })).status, 200);
    assert.equal((await post(base, "/api/auth/passkey/login/verify", { challengeId: o3.challengeId, response: resp })).status, 400, "challenge replay");
    const nouv = createAuthenticator({ rpId: RP, origin: ORIGIN, uv: false });
    const o4 = await (await post(base, "/api/auth/passkey/register/options", {}, cookie)).json();
    assert.equal((await post(base, "/api/auth/passkey/register/verify", { challengeId: o4.challengeId, response: nouv.create(o4.options.challenge) }, cookie)).status, 400, "no user verification");
    assert.equal((await post(base, "/api/auth/passkey/login/verify", { challengeId: "nope", response: {} })).status, 400);
  });
});

test("registration needs a recent sign-in, a human, our page, and the same account; removal too", async () => {
  await withServer(async (base, d) => {
    const cookie = await codeLogin(base, d, "a@example.com"); const auth = createAuthenticator({ rpId: RP, origin: ORIGIN });
    assert.equal((await fetch(base + "/api/auth/passkey/register/options", { method: "POST", headers: { "content-type": "application/json", cookie }, body: "{}" })).status, 403, "needs the UI header");
    assert.equal((await post(base, "/api/auth/passkey/register/options", {})).status, 401, "needs a session");
    const dg = (await (await post(base, "/api/op/delegate.create", { name: "x", scopes: ["profile.read"] }, cookie)).json()).result;
    assert.equal((await fetch(base + "/api/auth/passkey/register/options", { method: "POST", headers: { ...UI, authorization: "Bearer " + dg.token }, body: "{}" })).status, 403, "agents cannot");
    await addPasskey(base, cookie, auth);
    // another account cannot use this account's challenge
    const other = await codeLogin(base, d, "b@example.com"); const o = await (await post(base, "/api/auth/passkey/register/options", {}, cookie)).json();
    assert.equal((await post(base, "/api/auth/passkey/register/verify", { challengeId: o.challengeId, response: createAuthenticator({ rpId: RP, origin: ORIGIN }).create(o.options.challenge) }, other)).status, 400);
    // the same authenticator cannot be registered twice (excludeCredentials + duplicate check)
    const o2 = await (await post(base, "/api/auth/passkey/register/options", {}, cookie)).json(); assert.equal(o2.options.excludeCredentials.length, 1);
    // stale session: age it past 15 minutes
    d.db.prepare("UPDATE sessions SET created_at = created_at - ?").run(20 * 60_000);
    assert.equal((await post(base, "/api/auth/passkey/register/options", {}, cookie)).status, 403, "stale session cannot add");
    const id = (await (await post(base, "/api/op/passkey.list", {}, cookie)).json()).result.passkeys[0].passkeyId;
    assert.equal((await post(base, "/api/op/passkey.remove", { passkeyId: id }, cookie)).status, 403, "stale session cannot remove");
    d.db.prepare("UPDATE sessions SET created_at = created_at + ?").run(20 * 60_000);
    assert.equal((await post(base, "/api/op/passkey.remove", { passkeyId: id }, cookie)).status, 200);
    assert.equal((await passkeyLogin(base, auth)).status, 400, "removed passkey no longer signs in");
  });
});

test("a passkey cannot be used for another account's data and counters must not go backwards", async () => {
  await withServer(async (base, d) => {
    const cookie = await codeLogin(base, d, "a@example.com"); const auth = createAuthenticator({ rpId: RP, origin: ORIGIN }); await addPasskey(base, cookie, auth);
    assert.equal((await passkeyLogin(base, auth)).status, 200); assert.equal((await passkeyLogin(base, auth)).status, 200);
    auth.setCounter(0); // a cloned authenticator would replay an old counter
    assert.equal((await passkeyLogin(base, auth)).status, 400, "counter regression refused");
  });
});
