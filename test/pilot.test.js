// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { newDomain, realMember } = require("./helpers");
const { DomainError } = require("../src/domain/errors");

const KEY = "e3d_pilot_abcdefghijklmnopqrstuvwxyz012345";
const code = async (fn) => { try { await fn(); } catch (e) { return e.code; } return "no_error"; };
function fakePilot(over = {}) {
  const calls = [];
  return { calls,
    quote: async (key, args) => { calls.push({ t: "quote", key, args }); return over.quote ? over.quote(key, args) : { quote_id: "q_123", max_credits: 7 }; },
    debate: async (key, args) => { calls.push({ t: "debate", key, args }); return over.debate ? over.debate(key, args) : { final_answer: "Provider B looks strongest.", consensus: "majority", dissent_items: ["Provider A has more cited evidence"], recommended_next_step: "escalate_to_human", cost: { credits: 5 } }; } };
}
async function setup(over) {
  const pilot = fakePilot(over); const ctx = newDomain({ pilotClient: pilot }); const { d } = ctx;
  const m = await realMember(ctx, "buyer@example.com"); const buyer = d.auth.authenticate(m.sessionToken);
  const mkProv = async (email, name, secretish) => { const u = d.auth.authenticate((await realMember(ctx, email)).sessionToken); const pf = d.execute(u, "profile.upsert", { displayName: name, headline: `${name} does contract review` });
    d.execute(u, "capability.add", { profileId: pf.profileId, title: "Contract review", description: secretish || "Reviews contracts quickly", tags: ["contracts"] }); d.execute(u, "profile.publish", { profileId: pf.profileId }); return pf; };
  const p1 = await mkProv("p1@example.com", "Zelda Zenith"), p2 = await mkProv("p2@example.com", "Yuri Yonder");
  const s = d.execute(buyer, "search.start", {}); await d.executeAsync(buyer, "search.prompt", { sessionId: s.sessionId, prompt: "I need contract review" });
  return { ...ctx, pilot, buyer, s, p1, p2 };
}

test("connect: validates the key, stores it encrypted, never returns it; humans only; disconnect removes it", async () => {
  const { d, buyer, pilot } = await setup();
  assert.equal(await code(() => d.execute(buyer, "pilot.connect", { key: "nope" })), "invalid");
  assert.deepEqual(d.execute(buyer, "pilot.connect", { key: KEY }), { connected: true, keyHint: "…2345" });
  assert.deepEqual(d.execute(buyer, "pilot.status", {}), { connected: true, keyHint: "…2345" });
  const row = d.db.prepare("SELECT * FROM pilot_links").get(); assert.ok(!JSON.stringify(row).includes("abcdefghijkl"), "no plaintext key at rest");
  const dg = d.execute(buyer, "delegate.create", { name: "bot", scopes: ["profile.read", "search.run"] }); const ag = d.auth.authenticate(dg.token);
  for (const op of ["pilot.connect", "pilot.status", "pilot.disconnect"]) assert.equal(await code(() => d.executeAsync(ag, op, { key: KEY })), "forbidden", op);
  for (const op of ["pilot.quote", "pilot.run"]) assert.equal(await code(() => d.executeAsync(ag, op, { sessionId: "x" })), "forbidden", op);
  assert.ok(!JSON.stringify(d.db.prepare("SELECT * FROM audit_log").all()).includes("abcdefghijkl"), "key never in the audit log");
  d.execute(buyer, "pilot.disconnect", {}); assert.equal(d.execute(buyer, "pilot.status", {}).connected, false); assert.equal(pilot.calls.length, 0);
});

test("quote and run: anonymized question, exact preview, member's own key, idempotent key, result is advice", async () => {
  const { d, buyer, s, p1, p2, pilot } = await setup(); const db = d.db;
  assert.equal(await code(() => d.executeAsync(buyer, "pilot.quote", { sessionId: s.sessionId })), "invalid", "needs a shortlist first (sync validation precedes any network)");
  const rs = d.execute(buyer, "search.get", { sessionId: s.sessionId }); assert.ok(rs);
  for (const pf of [p1, p2]) d.execute(buyer, "search.select", { sessionId: s.sessionId, ref: `profile:${pf.profileId}`, selected: true });
  assert.equal(await code(() => d.executeAsync(buyer, "pilot.quote", { sessionId: s.sessionId })), "pilot_not_connected");
  d.execute(buyer, "pilot.connect", { key: KEY });
  const q = await d.executeAsync(buyer, "pilot.quote", { sessionId: s.sessionId, note: "We are a 12 person startup" });
  assert.equal(q.maxCredits, 7); assert.equal(pilot.calls[0].key, KEY);
  for (const leak of ["Zelda", "Yuri", "zenith", "p1@", "buyer@", p1.slug, p2.slug, p1.profileId]) assert.ok(!q.question.toLowerCase().includes(String(leak).toLowerCase()), `question must not contain ${leak}`);
  assert.match(q.question, /Provider A/); assert.match(q.question, /Provider B/); assert.match(q.question, /12 person startup/); assert.match(q.question, /contract/);
  assert.deepEqual(q.legend.map((l) => l.name).sort(), ["Yuri Yonder", "Zelda Zenith"]);
  const r = await d.executeAsync(buyer, "pilot.run", { sessionId: s.sessionId, quoteId: q.quoteId, note: "We are a 12 person startup" });
  assert.equal(r.consensus, "majority"); assert.deepEqual(r.dissentItems, ["Provider A has more cited evidence"]); assert.match(r.notice, /not verification and not approval/);
  const dc = pilot.calls[1]; assert.equal(dc.args.quote_id, "q_123"); assert.equal(dc.args.question, q.question, "run sends exactly the previewed text"); assert.match(dc.args.idempotency_key, /^cn-[0-9a-f]{40}$/);
  await d.executeAsync(buyer, "pilot.run", { sessionId: s.sessionId, quoteId: q.quoteId, note: "We are a 12 person startup" });
  assert.equal(pilot.calls[2].args.idempotency_key, dc.args.idempotency_key, "retries reuse the key so Pilot replays instead of charging twice");
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE op = 'pilot.run'").get(), "run is audited"); assert.ok(db.prepare("SELECT 1 FROM growth_events WHERE type = 'second_opinion_run'").get());
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM audit_log").all()).includes("12 person"), "the note is not logged");
});

test("Pilot errors are surfaced without leaking the key; the daily run limit applies; deleting the account removes the key", async () => {
  const { d, buyer, s, p1, p2, pilot } = await setup({ debate: async () => { throw new DomainError("pilot_account", "Pilot says insufficient_credits: top up", { status: 402 }); } });
  const db = d.db;
  for (const pf of [p1, p2]) d.execute(buyer, "search.select", { sessionId: s.sessionId, ref: `profile:${pf.profileId}`, selected: true });
  d.execute(buyer, "pilot.connect", { key: KEY });
  assert.equal(await code(() => d.executeAsync(buyer, "pilot.run", { sessionId: s.sessionId, quoteId: "q_1" })), "pilot_account");
  assert.equal(await code(() => d.executeAsync(buyer, "pilot.run", { sessionId: s.sessionId })), "invalid", "quoteId required");
  for (let i = 0; i < 8; i++) await code(() => d.executeAsync(buyer, "pilot.run", { sessionId: s.sessionId, quoteId: "q_1" }));
  assert.equal(await code(() => d.executeAsync(buyer, "pilot.run", { sessionId: s.sessionId, quoteId: "q_1" })), "rate_limited");
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM audit_log").all()).includes("abcdefghijkl"));
  const em = d.execute(buyer, "account.me", {}).email;
  d.execute(buyer, "account.delete", { confirmEmail: em });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM pilot_links").get().n, 0, "the stored Pilot key is deleted with the account");
});

test("the real adapter speaks MCP over HTTP to a Pilot-shaped server: bearer key sent, results parsed, stop-codes mapped", async () => {
  const http = require("node:http");
  const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
  const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
  const { ListToolsRequestSchema, CallToolRequestSchema } = require("@modelcontextprotocol/sdk/types.js");
  const { createPilotClient } = require("../src/adapters/pilot");
  const seen = [];
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; }); req.on("end", async () => {
      seen.push(req.headers.authorization);
      const s = new Server({ name: "fake-pilot", version: "0" }, { capabilities: { tools: {} } });
      s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
      s.setRequestHandler(CallToolRequestSchema, async (r) => {
        const a = r.params.arguments || {};
        if (r.params.name === "e3d_quote") return { content: [{ type: "text", text: "{}" }], structuredContent: { quote_id: "q_9", max_credits: 4 } };
        if (a.idempotency_key === "broke") return { isError: true, content: [{ type: "text", text: "x" }], structuredContent: { error: { code: "insufficient_credits", message: "top up", retryable: false } } };
        return { content: [{ type: "text", text: JSON.stringify({ final_answer: "ok", consensus: "full", dissent_items: [] }) }] };
      });
      const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { t.close(); s.close(); }); await s.connect(t); await t.handleRequest(req, res, b ? JSON.parse(b) : undefined);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const c = createPilotClient({ baseUrl: `http://127.0.0.1:${srv.address().port}/mcp`, timeoutMs: 5000 });
    assert.deepEqual(await c.quote(KEY, { question: "q" }), { quote_id: "q_9", max_credits: 4 });
    assert.equal((await c.debate(KEY, { question: "q", idempotency_key: "k1k1k1k1" })).consensus, "full");
    assert.ok(seen.every((h) => h === `Bearer ${KEY}`), "the member's key is sent as a bearer token");
    const e = await c.debate(KEY, { question: "q", idempotency_key: "broke" }).catch((x) => x);
    assert.equal(e.code, "pilot_account"); assert.match(e.message, /insufficient_credits/); assert.ok(!e.message.includes(KEY));
    const down = createPilotClient({ baseUrl: "http://127.0.0.1:9/mcp", timeoutMs: 1000 });
    assert.equal((await down.quote(KEY, {}).catch((x) => x)).code, "pilot_unavailable");
  } finally { await new Promise((r) => srv.close(r)); }
});

test("agents: second-opinion tools need the second_opinion scope, use the owner's key, and are attributed to the agent", async () => {
  const { visibleTools } = require("../src/mcp/tools");
  const { d, buyer, s, p1, p2, pilot } = await setup();
  d.execute(buyer, "pilot.connect", { key: KEY });
  for (const pf of [p1, p2]) d.execute(buyer, "search.select", { sessionId: s.sessionId, ref: `profile:${pf.profileId}`, selected: true });
  const plain = d.auth.authenticate(d.execute(buyer, "delegate.create", { name: "plain", scopes: ["profile.read", "search.run"] }).token);
  const spender = d.auth.authenticate(d.execute(buyer, "delegate.create", { name: "spender", scopes: ["search.run", "second_opinion"] }).token);
  const names = (pr) => visibleTools(d, pr).map((t) => t.name);
  assert.ok(!names(plain).some((n) => n.startsWith("connect_second_opinion")), "hidden without the scope");
  assert.deepEqual(names(spender).filter((n) => n.startsWith("connect_second_opinion")).sort(), ["connect_second_opinion_quote", "connect_second_opinion_run"]);
  assert.equal(await code(() => d.executeAsync(plain, "pilot.quote", { sessionId: s.sessionId })), "forbidden");
  assert.equal(pilot.calls.length, 0, "a refused agent never reaches Pilot");
  for (const op of ["pilot.connect", "pilot.status", "pilot.disconnect"]) assert.equal(await code(() => d.executeAsync(spender, op, { key: KEY })), "forbidden", "key management stays human-only");
  const q = await d.executeAsync(spender, "pilot.quote", { sessionId: s.sessionId }); assert.equal(pilot.calls[0].key, KEY);
  const r = await d.executeAsync(spender, "pilot.run", { sessionId: s.sessionId, quoteId: q.quoteId }); assert.equal(r.consensus, "majority");
  assert.ok(!JSON.stringify(r).includes("abcdefghijkl"), "key never returned");
  const aud = d.db.prepare("SELECT * FROM audit_log WHERE op = 'pilot.run'").all(); assert.ok(aud.length >= 1);
  assert.match(JSON.stringify(aud), /agent/);
});
