// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { newDomain, realMember, demo } = require("./helpers");
const { createApp } = require("../src/http/server");
const { summary } = require("../src/lib/growth");

const code = (fn) => { try { fn(); } catch (e) { return e.code; } return "no_error"; };
const mk = async (ctx, email) => { const m = await realMember(ctx, email); return ctx.d.auth.authenticate(m.sessionToken); };
const publishable = (d, who, name) => { const pf = d.execute(who, "profile.upsert", { displayName: name, headline: "Does things" }); d.execute(who, "capability.add", { profileId: pf.profileId, title: "A thing", tags: ["thing"] }); return pf; };

test("audience split: members-only by default, public web only by explicit choice, republish keeps it, unpublish removes both", async () => {
  const ctx = newDomain(); const { d } = ctx; const a = await mk(ctx, "a@example.com"), b = await mk(ctx, "b@example.com");
  const pf = publishable(d, a, "Alice Example");
  assert.equal(d.execute(a, "profile.publish", { profileId: pf.profileId }).publicWeb, false);
  assert.equal(d.publicProfile(pf.slug), null, "no public page");
  assert.ok(d.execute(b, "profile.view", { profileId: pf.profileId }).displayName, "members can still see it");
  assert.equal(d.execute(a, "profile.publish", { profileId: pf.profileId, publicWeb: true }).publicWeb, true);
  assert.ok(d.publicProfile(pf.slug));
  assert.equal(d.execute(a, "profile.publish", { profileId: pf.profileId }).publicWeb, true, "republish keeps the audience");
  assert.equal(d.execute(a, "profile.publish", { profileId: pf.profileId, publicWeb: false }).publicWeb, false);
  assert.equal(d.publicProfile(pf.slug), null);
  d.execute(a, "profile.publish", { profileId: pf.profileId, publicWeb: true }); d.execute(a, "profile.publish", { profileId: pf.profileId, published: false });
  assert.equal(d.publicProfile(pf.slug), null); assert.equal(d.db.prepare("SELECT public_web FROM profiles WHERE id = ?").get(pf.profileId).public_web, 0);
  const dg = d.execute(a, "delegate.create", { name: "x", scopes: ["profile.write"] });
  assert.equal(code(() => d.execute(d.auth.authenticate(dg.token), "profile.publish", { profileId: pf.profileId, publicWeb: true })), "forbidden", "agents cannot make anything public");
});

test("reports: only what you can see, validated, rate limited, mailed to the contact address, reporter detached on deletion", async () => {
  process.env.CONNECT_CONTACT_EMAIL = "ops@example.com";
  try {
    const ctx = newDomain(); const { d, mailer } = ctx; const a = await mk(ctx, "a@example.com"), b = await mk(ctx, "b@example.com");
    const pf = publishable(d, a, "Spammy Co"); d.execute(a, "profile.publish", { profileId: pf.profileId });
    assert.equal(code(() => d.execute(b, "report.create", { targetRef: "profile:nope", reason: "spam" })), "not_found");
    assert.equal(code(() => d.execute(b, "report.create", { targetRef: `profile:${pf.profileId}`, reason: "boring" })), "invalid");
    assert.equal(code(() => d.execute(b, "report.create", { targetRef: "garbage", reason: "spam" })), "invalid");
    const r = d.execute(b, "report.create", { targetRef: `profile:${pf.profileId}`, reason: "spam", detail: "mass outreach" }); assert.equal(r.reported, true);
    await new Promise((x) => setImmediate(x));
    const mail = mailer.last("report"); assert.equal(mail.to, "ops@example.com"); assert.ok(!mail.text.includes("b@example.com"), "reporter email is not sent");
    const c = await mk(ctx, "c@example.com"); const draft = d.execute(c, "profile.upsert", { displayName: "Draft Person", headline: "x" });
    assert.equal(code(() => d.execute(b, "report.create", { targetRef: `profile:${draft.profileId}`, reason: "spam" })), "not_found", "cannot report what you cannot see");
    const dg = d.execute(b, "delegate.create", { name: "x", scopes: ["profile.read"] });
    assert.equal(code(() => d.execute(d.auth.authenticate(dg.token), "report.create", { targetRef: `profile:${pf.profileId}`, reason: "spam" })), "forbidden");
    for (let i = 0; i < 9; i++) d.execute(b, "report.create", { targetRef: `profile:${pf.profileId}`, reason: "other" });
    assert.equal(code(() => d.execute(b, "report.create", { targetRef: `profile:${pf.profileId}`, reason: "other" })), "rate_limited");
  } finally { delete process.env.CONNECT_CONTACT_EMAIL; }
});

test("hosted-model daily cap falls back to the rules interpreter instead of failing", async () => {
  process.env.CONNECT_MODEL_DAILY_CAP = "1";
  try {
    const ctx = newDomain({ model: { ...require("../src/adapters/model").createDevModel(), name: "fake-claude", interpretAsync: async () => ({ plan: { intent: "search", criteria: { keywords: ["contract"] } }, usage: { inputTokens: 10, outputTokens: 5 } }) } });
    const { d } = ctx; const u = await mk(ctx, "u@example.com");
    d.db.prepare("INSERT INTO usage_events (ts, owner_account_id, op, actor, platform_model) VALUES (?,?,?,?,1)").run(d.clock.now(), u.accountId, "search.prompt", "human");
    const s = d.execute(u, "search.start", {});
    const r = await d.executeAsync(u, "search.prompt", { sessionId: s.sessionId, prompt: "find contract review" });
    assert.ok(r.response, "still answers"); assert.equal(d.db.prepare("SELECT COUNT(*) n FROM usage_events WHERE platform_model = 1").get().n, 1, "no further hosted call was made");
  } finally { delete process.env.CONNECT_MODEL_DAILY_CAP; }
});

test("growth events come from successful operations, exclude synthetic accounts, and the summary uses real accounts only", async () => {
  const ctx = newDomain(); const { d } = ctx; const a = await mk(ctx, "a@example.com");
  const pf = publishable(d, a, "Alice"); d.execute(a, "profile.publish", { profileId: pf.profileId });
  assert.equal(code(() => d.execute(a, "need.publish", { needId: "nope" })), "not_found");
  const n = d.execute(a, "need.upsert", { title: "Need", description: "something specific enough", tags: ["x"] }); d.execute(a, "need.publish", { needId: n.needId });
  const dg = d.execute(a, "delegate.create", { name: "bot", scopes: ["profile.read", "search.run"] }); const ag = d.auth.authenticate(dg.token);
  d.execute(ag, "profile.mine", {}); d.execute(ag, "profile.mine", {});
  const types = d.db.prepare("SELECT type, COUNT(*) n FROM growth_events GROUP BY type").all().reduce((o, r) => ({ ...o, [r.type]: r.n }), {});
  assert.deepEqual(types, { profile_published: 1, need_published: 1, connection_authorized: 1, first_successful_agent_operation: 1 });
  assert.ok(!JSON.stringify(d.db.prepare("SELECT * FROM growth_events").all()).match(/@|cnt_|cns_/), "no emails or tokens in events");
  const s = summary(d.db);
  assert.equal(s.realAccounts, 1); assert.deepEqual(s.activation, { profileWithin7d: 1, demandWithin7d: 1, agentConnectedAndWorking: 1 });
  const dm = demo(); const before = summary(dm.d.db).realAccounts; assert.equal(before, 0, "synthetic demo accounts are not counted");
});

test("HTTP: a members-only profile has no public page or public photo, but signed-in members still see the photo; public pages carry share metadata", async () => {
  process.env.CONNECT_BASE_URL = "https://connect.example.com";
  const { createDomain } = require("../src/domain/domain");
  const d = createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  const UI = { "content-type": "application/json", "x-requested-with": "connect-ui" };
  const login = async (email) => { const c = await (await fetch(base + "/api/auth/code", { method: "POST", headers: UI, body: JSON.stringify({ email }) })).json(); const v = await fetch(base + "/api/auth/verify", { method: "POST", headers: UI, body: JSON.stringify({ email, challengeId: c.challengeId, code: d.mailer.last("login_code").meta.code }) }); return v.headers.get("set-cookie").split(";")[0]; };
  const op = (cookie, n, b) => fetch(base + "/api/op/" + n, { method: "POST", headers: { ...UI, cookie }, body: JSON.stringify(b) }).then((r) => r.json());
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PMQEAAAgDoK1/aM3g4QcFaGU8aycQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQuAPLTAEBxyDQXQAAAABJRU5ErkJggg==", "base64");
  try {
    const me = await login("m@example.com"), other = await login("o@example.com");
    const pf = (await op(me, "profile.upsert", { displayName: "Mia Member", headline: "Does contract review" })).result;
    await op(me, "capability.add", { profileId: pf.profileId, title: "Review", tags: ["contracts"] });
    await op(me, "profile.photo.set", { profileId: pf.profileId, dataBase64: PNG.toString("base64") });
    await op(me, "profile.publish", { profileId: pf.profileId });
    assert.equal((await fetch(`${base}/p/${pf.slug}`)).status, 404, "no public page for members-only");
    assert.equal((await fetch(`${base}/photo/${pf.slug}`)).status, 404, "anonymous cannot fetch the photo");
    const asMember = await fetch(`${base}/photo/${pf.slug}`, { headers: { cookie: other } });
    if (asMember.status !== 200) { const j = await asMember.text(); assert.fail("member photo " + asMember.status + " " + j.slice(0, 80)); }
    assert.equal(asMember.headers.get("vary"), "Cookie");
    await op(me, "profile.publish", { profileId: pf.profileId, publicWeb: true });
    const page = await fetch(`${base}/p/${pf.slug}`); assert.equal(page.status, 200); const html = await page.text();
    assert.match(html, /og:title/); assert.match(html, /name="robots" content="noindex"/);
    assert.equal((await fetch(`${base}/photo/${pf.slug}`)).status, 200);
    await op(me, "profile.publish", { profileId: pf.profileId, published: false });
    assert.equal((await fetch(`${base}/p/${pf.slug}`)).status, 404); assert.equal((await fetch(`${base}/photo/${pf.slug}`)).status, 404);
  } finally { await new Promise((r) => app.close(r)); delete process.env.CONNECT_BASE_URL; }
});

test("introductions: agent attribution shown to the recipient, and only participants of an accepted introduction can say it was useful", async () => {
  const ctx = newDomain(); const { d, mailer } = ctx; const a = await mk(ctx, "a@example.com"), b = await mk(ctx, "b@example.com"), c = await mk(ctx, "c@example.com");
  const pf = publishable(d, b, "Bob Provider"); d.execute(b, "profile.publish", { profileId: pf.profileId });
  const an = d.execute(a, "need.upsert", { title: "Contract help", description: "need a contract review project", tags: ["contracts"] }); d.execute(a, "need.publish", { needId: an.needId });
  const dg = d.execute(a, "delegate.create", { name: "Alice Assistant", scopes: ["profile.read", "search.run", "intro.request"] }); const ag = d.auth.authenticate(dg.token);
  const r = d.execute(ag, "intro.request", { toRef: `profile:${pf.profileId}`, purpose: "I would like to discuss a contract review project" });
  await new Promise((x) => setImmediate(x));
  assert.match(mailer.last("intro_request").text, /through their connected assistant “Alice Assistant”/);
  assert.equal(d.execute(b, "intro.list", {}).incoming[0].requestedByAgentName, "Alice Assistant");
  assert.equal(code(() => d.execute(a, "intro.feedback", { requestId: r.requestId, useful: true })), "not_found", "not accepted yet");
  d.execute(b, "intro.respond", { requestId: r.requestId, decision: "accept" });
  assert.equal(code(() => d.execute(c, "intro.feedback", { requestId: r.requestId, useful: true })), "not_found", "outsiders cannot");
  assert.equal(code(() => d.execute(ag, "intro.feedback", { requestId: r.requestId, useful: true })), "forbidden", "agents cannot");
  d.execute(a, "intro.feedback", { requestId: r.requestId, useful: true }); d.execute(a, "intro.feedback", { requestId: r.requestId, useful: false }); d.execute(b, "intro.feedback", { requestId: r.requestId, useful: true });
  assert.equal(d.execute(a, "intro.list", {}).introductions[0].usefulConversation, false);
  assert.equal(summary(d.db).usefulConversations, 1);
});
