// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { createDevModel } = require("../src/adapters/model");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");
const { seedSynthetic } = require("../fixtures/synthetic");

const PURPOSE = "We run a small commercial real-estate business and want a paid pilot for contract review.";

async function boot() {
  const domain = createDomain({ secret: "test-secret", model: createDevModel() });
  const seed = seedSynthetic(domain);
  const server = createApp(domain, { dev: true, demo: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (token, path, body, method = "POST") => { const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: method === "GET" ? undefined : JSON.stringify(body || {}) }); return { status: r.status, json: await r.json().catch(() => null), text: null }; };
  const login = async (email) => { const c = await call(null, "/api/auth/code", { email }); const v = await call(null, "/api/auth/verify", { email, challengeId: c.json.challengeId, code: c.json.devCode }); return v.json.sessionToken; };
  const mcp = async (token) => { const c = new Client({ name: "t", version: "1" }); await c.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { Authorization: `Bearer ${token}` } } })); return c; };
  return { domain, seed, server, base, call, login, mcp, close: () => server.close() };
}
const parse = (r) => r.structuredContent && r.structuredContent.result ? r.structuredContent.result : JSON.parse(r.content[0].text);

test("human UI API and external agent (MCP) complete the same discovery→introduction workflow through one domain layer", async () => {
  const t = await boot();
  try {
    // --- human, over HTTP, as the synthetic buyer (demo login)
    const human = await t.login("harbor.synthetic@example.invalid");
    const me = (await t.call(human, "/api/op/account.me")).json.result;
    assert.equal(me.synthetic, true);
    const s = (await t.call(human, "/api/op/search.start", { needId: t.seed.buyers.harbor.needId })).json.result.sessionId;
    const h1 = (await t.call(human, "/api/op/search.prompt", { sessionId: s, prompt: "Find providers who can automate contract review under $5,000" })).json.result;
    const hItems = h1.response.blocks[0].items;
    assert.ok(hItems.length >= 3);

    // --- owner creates a scoped delegate (human-only), agent uses MCP
    const dg = (await t.call(human, "/api/op/delegate.create", { name: "claude-agent", scopes: ["profile.read", "need.read", "search.run", "intro.request", "history.read"] })).json.result;
    const agent = await t.mcp(dg.token);
    const tools = (await agent.listTools()).tools.map((x) => x.name);
    assert.ok(tools.includes("connect_search_prompt") && tools.includes("connect_request_introduction"));
    assert.ok(!tools.some((n) => /delegate|publish|prefs|block|respond/.test(n)), "human-only and out-of-scope tools are not listed");
    const ro = (await agent.listTools()).tools.find((x) => x.name === "connect_history");
    assert.equal(ro.annotations.readOnlyHint, true);

    const s2 = parse(await agent.callTool({ name: "connect_start_search", arguments: { needId: t.seed.buyers.harbor.needId } })).sessionId;
    const a1 = parse(await agent.callTool({ name: "connect_search_prompt", arguments: { sessionId: s2, prompt: "Find providers who can automate contract review under $5,000" } }));
    assert.deepEqual(a1.response.blocks[0].items.map((i) => i.ref), hItems.map((i) => i.ref), "agent and human get identical ranked results from the same operation");
    const a2 = parse(await agent.callTool({ name: "connect_search_prompt", arguments: { sessionId: s2, prompt: "Compare the first two" } }));
    assert.equal(a2.response.blocks[0].type, "comparison");

    // agent requests an introduction with an idempotency key; retry is a replay
    const target = a1.response.blocks[0].items[0].ref;
    const r1 = parse(await agent.callTool({ name: "connect_request_introduction", arguments: { toRef: target, purpose: PURPOSE, sharedFields: ["profile"], idempotencyKey: "abc" } }));
    const r2 = parse(await agent.callTool({ name: "connect_request_introduction", arguments: { toRef: target, purpose: PURPOSE, sharedFields: ["profile"], idempotencyKey: "abc" } }));
    assert.equal(r2.requestId, r1.requestId); assert.equal(r2.idempotentReplay, true);
    assert.equal(r1.requestedBy.agent, "claude-agent");

    // out-of-scope / human-only through MCP → structured error, nothing happens
    const bad = await agent.callTool({ name: "connect_respond_introduction", arguments: { requestId: r1.requestId, decision: "accept" } });
    assert.equal(bad.isError, true); assert.equal(bad.structuredContent.error.code, "forbidden");

    // --- recipient (human, provider) accepts via HTTP
    const provToken = await t.login("lexiflow.synthetic@example.invalid");
    const inc = (await t.call(provToken, "/api/op/intro.list")).json.result.incoming;
    assert.equal(inc.length, 1); assert.equal(inc[0].requestedByAgent, true);
    const acc = (await t.call(provToken, "/api/op/intro.respond", { requestId: r1.requestId, decision: "accept" })).json.result;
    assert.equal(acc.status, "accepted");

    // --- the human sees the agent's actions attributed in the history
    const hist = (await t.call(human, "/api/op/history.list", { limit: 50 })).json.result.history;
    assert.ok(hist.some((h) => h.actor === "agent" && h.op === "intro.request" && h.delegateId === dg.delegateId));

    // --- revocation: next MCP call and next HTTP call both fail
    await t.call(human, "/api/op/delegate.revoke", { delegateId: dg.delegateId });
    const after = await t.call(dg.token, "/api/op/search.list");
    assert.equal(after.status, 401);
    await assert.rejects(() => agent.callTool({ name: "connect_whoami", arguments: {} }));
    await agent.close().catch(() => {});
    const raw = await fetch(t.base + "/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${dg.token}` }, body: "{}" });
    assert.equal(raw.status, 401);
    assert.equal((await fetch(t.base + "/mcp", { method: "GET" })).status, 405);
  } finally { t.close(); }
});

test("HTTP: auth required, human-only ops refuse agent tokens, public page uniform 404, XSS-safe pages, body limit", async () => {
  const t = await boot();
  try {
    assert.equal((await t.call(null, "/api/op/account.me")).status, 401);
    const human = await t.login("harbor.synthetic@example.invalid");
    const dg = (await t.call(human, "/api/op/delegate.create", { name: "x", scopes: ["search.run"] })).json.result;
    const denied = await t.call(dg.token, "/api/op/delegate.create", { name: "y" });
    assert.equal(denied.status, 403); assert.equal(denied.json.error.code, "forbidden");
    assert.equal((await t.call(dg.token, "/api/op/intro.request", {})).status, 403);
    const page = await fetch(t.base + "/p/lexiflow-labs-synthetic"); assert.equal(page.status, 200);
    const html = await page.text(); assert.match(html, /SYNTHETIC DEMO PROFILE/);
    assert.ok(!html.includes("PRIVATE synthetic notes"), "private qualification never on public page");
    assert.equal((await fetch(t.base + "/p/does-not-exist")).status, 404);
    // path traversal in static serving
    assert.equal((await fetch(t.base + "/..%2F..%2Fpackage.json")).status, 404);
    const big = await fetch(t.base + "/api/op/account.me", { method: "POST", headers: { Authorization: `Bearer ${human}`, "Content-Type": "application/json" }, body: JSON.stringify({ x: "a".repeat(70000) }) }).catch(() => ({ status: 413 }));
    assert.ok([413, 400].includes(big.status));
  } finally { t.close(); }
});

test("every MCP tool has a title and accurate annotations (directory review)", () => {
  const { TOOLS, META, annotationsFor } = require("../src/mcp/tools");
  for (const t of TOOLS) {
    const m = META[t.name];
    assert.ok(m && m.title && m.title.length >= 5, `${t.name} needs a title`);
    const a = annotationsFor(t);
    assert.equal(a.title, m.title);
    if (t.ro) assert.equal(a.destructiveHint, false, `${t.name} is read-only so cannot be destructive`);
  }
  assert.deepEqual(Object.keys(META).sort(), TOOLS.map((t) => t.name).sort(), "META and TOOLS must list the same tools");
  assert.equal(annotationsFor(TOOLS.find((t) => t.name === "connect_second_opinion_run")).openWorldHint, true);
  assert.equal(annotationsFor(TOOLS.find((t) => t.name === "connect_withdraw_introduction")).destructiveHint, true);
  // irreversible effects on third parties or on money count as destructive even though nothing is overwritten
  for (const n of ["connect_request_introduction", "connect_respond_introduction", "connect_second_opinion_run"]) {
    const a = annotationsFor(TOOLS.find((t) => t.name === n));
    assert.equal(a.destructiveHint, true, `${n} sends an email or spends credits`); assert.equal(a.openWorldHint, true, n); assert.equal(a.readOnlyHint, false, n);
  }
});

test("connect_whoami returns only what the question needs: no internal account id, masked email", async () => {
  const t = await boot();
  try {
    const human = await t.login("harbor.synthetic@example.invalid");
    const dg = (await t.call(human, "/api/op/delegate.create", { name: "claude-agent", scopes: ["profile.read"] })).json.result;
    const agent = await t.mcp(dg.token);
    const me = parse(await agent.callTool({ name: "connect_whoami", arguments: {} }));
    assert.deepEqual(Object.keys(me).sort(), ["actor", "delegate", "owner", "scopes"]);
    assert.equal(me.owner, "h***@example.invalid"); assert.equal(me.actor, "agent"); assert.equal(me.delegate, "claude-agent"); assert.deepEqual(me.scopes, ["profile.read"]);
    assert.ok(!JSON.stringify(me).includes("harbor.synthetic") && !/\bcn_[0-9a-f]+/.test(JSON.stringify(me)), "no full email or account id");
    // the browser API is unchanged (the UI needs the full record)
    const ui = (await t.call(human, "/api/op/account.me")).json.result; assert.ok(ui.accountId && ui.email);
  } finally { t.close(); }
});
