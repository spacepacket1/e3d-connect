// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");

async function withServer(fn, base_ = "https://connect.example.com") {
  process.env.CONNECT_BASE_URL = base_;
  const d = createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  try { await fn(base, d); } finally { await new Promise((r) => app.close(r)); delete process.env.CONNECT_BASE_URL; }
}
const UI = { "content-type": "application/json", "x-requested-with": "connect-ui" };
async function uiLogin(base, d, email, ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36") {
  const c = await (await fetch(base + "/api/auth/code", { method: "POST", headers: UI, body: JSON.stringify({ email }) })).json();
  const r = await fetch(base + "/api/auth/verify", { method: "POST", headers: { ...UI, "user-agent": ua }, body: JSON.stringify({ email, challengeId: c.challengeId, code: d.mailer.last("login_code").meta.code }) });
  const sc = r.headers.get("set-cookie"); return { r, body: await r.json(), sc, cookie: sc && sc.split(";")[0] };
}

test("UI sign-in sets an HttpOnly Secure __Host- cookie and never returns the token; API clients still get the token", async () => {
  await withServer(async (base, d) => {
    const { body, sc } = await uiLogin(base, d, "a@example.com");
    assert.equal(body.sessionToken, undefined); assert.match(sc, /^__Host-cn_session=cns_/); for (const a of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=2592000"]) assert.ok(sc.includes(a), a); assert.ok(!/Domain=/i.test(sc));
    const c = await (await fetch(base + "/api/auth/code", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "b@example.com" }) })).json();
    const r = await fetch(base + "/api/auth/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "b@example.com", challengeId: c.challengeId, code: d.mailer.last("login_code").meta.code }) });
    assert.equal(r.headers.get("set-cookie"), null); assert.match((await r.json()).sessionToken, /^cns_/);
  });
});

test("cookie auth: reads work, writes need the UI header and a matching Origin, bearer ignores the cookie rules", async () => {
  await withServer(async (base, d) => {
    const { cookie } = await uiLogin(base, d, "a@example.com");
    assert.equal((await (await fetch(base + "/api/session", { headers: { cookie } })).json()).signedIn, true);
    assert.equal((await (await fetch(base + "/api/session")).json()).signedIn, false);
    const call = (headers) => fetch(base + "/api/op/account.me", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" });
    assert.equal((await call({ cookie, "x-requested-with": "connect-ui" })).status, 200);
    assert.equal((await call({ cookie })).status, 403, "no CSRF header");
    assert.equal((await call({ cookie, "x-requested-with": "connect-ui", origin: "https://evil.example" })).status, 403, "foreign origin");
    assert.equal((await call({ cookie, "x-requested-with": "connect-ui", origin: "https://connect.example.com" })).status, 200);
    // a form post (the classic CSRF) carries the cookie but cannot set the header
    assert.equal((await fetch(base + "/api/op/prefs.update", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "acceptsIntros=false" })).status, 403);
    // the MCP endpoint never accepts the cookie
    const m = await fetch(base + "/mcp", { method: "POST", headers: { cookie, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    assert.equal(m.status, 401);
  });
});

test("logout clears the cookie and revokes server-side; sessions can be listed and ended elsewhere", async () => {
  await withServer(async (base, d) => {
    const a = await uiLogin(base, d, "a@example.com"); const b = await uiLogin(base, d, "a@example.com", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Safari/604");
    const op = (cookie, name, body = {}) => fetch(base + "/api/op/" + name, { method: "POST", headers: { ...UI, cookie }, body: JSON.stringify(body) }).then((r) => r.json());
    const list = (await op(a.cookie, "session.list")).result.sessions; assert.equal(list.length, 2);
    assert.deepEqual(list.map((s) => s.label).sort(), ["Chrome on macOS", "Safari on iOS"]); assert.equal(list.filter((s) => s.current).length, 1);
    assert.ok(list.every((s) => /^[0-9a-f]{16}$/.test(s.sessionId)) && !JSON.stringify(list).includes("cns_"));
    assert.equal((await op(a.cookie, "session.revoke_others")).result.revoked, 1);
    assert.equal((await fetch(base + "/api/session", { headers: { cookie: b.cookie } }).then((r) => r.json())).signedIn, false);
    assert.equal((await fetch(base + "/api/session", { headers: { cookie: a.cookie } }).then((r) => r.json())).signedIn, true);
    const out = await fetch(base + "/api/auth/logout", { method: "POST", headers: { ...UI, cookie: a.cookie } });
    assert.match(out.headers.get("set-cookie"), /Max-Age=0/);
    assert.equal((await fetch(base + "/api/session", { headers: { cookie: a.cookie } }).then((r) => r.json())).signedIn, false, "revoked server-side, not just cleared");
  });
});

test("agents cannot list or end browser sessions", async () => {
  await withServer(async (base, d) => {
    const { cookie } = await uiLogin(base, d, "a@example.com");
    const dg = (await (await fetch(base + "/api/op/delegate.create", { method: "POST", headers: { ...UI, cookie }, body: JSON.stringify({ name: "x", scopes: ["profile.read"] }) })).json()).result;
    for (const name of ["session.list", "session.revoke_all"]) { const r = await fetch(base + "/api/op/" + name, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + dg.token }, body: "{}" }); assert.equal(r.status, 403, name); }
  });
});

test("plain-http development uses a non-__Host cookie without Secure", async () => {
  await withServer(async (base, d) => { const { sc } = await uiLogin(base, d, "a@example.com"); assert.match(sc, /^cn_session=/); assert.ok(!/Secure/.test(sc)); }, "http://localhost:8820");
});
