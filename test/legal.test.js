// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { privacyPage, termsPage, config } = require("../src/http/legal");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");

test("pages reflect the deployment: providers, contact, jurisdiction; text is escaped", () => {
  const full = config({ ANTHROPIC_API_KEY: "x", CONNECT_TURNSTILE_SECRET: "s", CONNECT_TURNSTILE_SITEKEY: "k", CONNECT_OPERATOR_NAME: "Acme <b>Labs</b>", CONNECT_CONTACT_EMAIL: "privacy@acme.example", CONNECT_JURISDICTION: "Delaware, USA", CONNECT_BASE_URL: "https://connect.acme.example" });
  const p = privacyPage(full), t = termsPage(full);
  assert.match(p, /Anthropic/); assert.match(p, /Turnstile/); assert.match(p, /mailto:privacy@acme\.example/); assert.ok(!p.includes("<b>Labs"), "operator name escaped"); assert.match(p, /connect\.acme\.example/);
  assert.match(t, /laws of Delaware, USA/);
  const bare = config({ CONNECT_BASE_URL: "https://x.example" });
  const pb = privacyPage(bare); assert.ok(!/Anthropic|Turnstile/.test(pb) || /not sent to an AI provider/.test(pb)); assert.ok(!pb.includes("Cloudflare sees your visit")); assert.match(pb, /not sent to an AI provider/);
  assert.match(termsPage(bare), /place where the operator is established/);
});

test("HTTP: /privacy and /terms are public; sign-in page and profile pages link to them", async () => {
  process.env.CONNECT_BASE_URL = "https://connect.example.com";
  const d = createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  try {
    for (const p of ["/privacy", "/terms"]) { const r = await fetch(base + p); assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /text\/html/); assert.match(await r.text(), /Last updated/); }
    assert.match(await (await fetch(base + "/")).text(), /href="\/privacy"/);
    assert.match(await (await fetch(base + "/agents.md")).text(), /\/terms/);
    const ag = await fetch(base + "/agents"); assert.equal(ag.status, 200); assert.match(ag.headers.get("content-type"), /text\/html/);
    const agt = await ag.text(); assert.match(agt, /E3D-Connect for agents/); assert.match(agt, /connect\.example\.com\/mcp/); assert.match(agt, /href="\/style\.css"/);
  } finally { await new Promise((r) => app.close(r)); delete process.env.CONNECT_BASE_URL; }
});

test("account.delete clears the browser cookie", async () => {
  process.env.CONNECT_BASE_URL = "https://connect.example.com";
  const d = createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  const UI = { "content-type": "application/json", "x-requested-with": "connect-ui" };
  try {
    const c = await (await fetch(base + "/api/auth/code", { method: "POST", headers: UI, body: JSON.stringify({ email: "d@example.com" }) })).json();
    const v = await fetch(base + "/api/auth/verify", { method: "POST", headers: UI, body: JSON.stringify({ email: "d@example.com", challengeId: c.challengeId, code: d.mailer.last("login_code").meta.code }) });
    const cookie = v.headers.get("set-cookie").split(";")[0];
    const del = await fetch(base + "/api/op/account.delete", { method: "POST", headers: { ...UI, cookie }, body: JSON.stringify({ confirmEmail: "d@example.com" }) });
    assert.equal(del.status, 200); assert.match(del.headers.get("set-cookie"), /Max-Age=0/);
    assert.equal((await (await fetch(base + "/api/session", { headers: { cookie } })).json()).signedIn, false);
  } finally { await new Promise((r) => app.close(r)); delete process.env.CONNECT_BASE_URL; }
});

test("HTTP: static files answer HEAD like GET, without a body; unknown paths still 404", async () => {
  const d = createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  try {
    const g = await fetch(base + "/share-card.png"), h = await fetch(base + "/share-card.png", { method: "HEAD" });
    assert.equal(g.status, 200); assert.equal(h.status, 200);
    assert.equal(h.headers.get("content-type"), "image/png");
    assert.equal((await h.arrayBuffer()).byteLength, 0);
    assert.equal((await fetch(base + "/nope.png", { method: "HEAD" })).status, 404);
  } finally { await new Promise((r) => app.close(r)); d.close && d.close(); }
});
