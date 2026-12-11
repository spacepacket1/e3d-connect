// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// End-to-end demo (in-memory DB, synthetic fixtures, dev adapters). A human and an external MCP agent use the same backend.
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");
const { seedSynthetic } = require("../fixtures/synthetic");

(async () => {
  const domain = createDomain({ secret: "demo-secret" });
  seedSynthetic(domain);
  const server = createApp(domain, { dev: true, demo: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (tok, p, b) => (await (await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(b || {}) })).json());
  const login = async (email) => { const c = await post(null, "/api/auth/code", { email }); return (await post(null, "/api/auth/verify", { email, challengeId: c.challengeId, code: c.devCode })).sessionToken; };
  const step = (s) => console.log(`\n== ${s}`);
  const ok = [];
  const check = (name, cond) => { ok.push([name, !!cond]); console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}`); };

  step("1. Synthetic buyer (human) signs in and states the need in one prompt");
  const human = await login("harbor.synthetic@example.invalid");
  const sid = (await post(human, "/api/op/search.start", {})).result.sessionId;
  const t1 = (await post(human, "/api/op/search.prompt", { sessionId: sid, prompt: "Find providers who can automate contract review for a small commercial real-estate business. Prefer relevant work evidence and a paid pilot under $5,000." })).result;
  for (const i of t1.response.blocks[0].items) console.log(`  #${i.rank} ${i.name}  [${i.reasons.map((r) => r.basis).join(",")}]  unknown: ${i.unknowns.join("; ") || "-"}`);
  check("results ranked with evidence; over-budget provider excluded", t1.response.blocks[0].items.length >= 3 && !t1.response.blocks[0].items.some((i) => i.name.includes("Meridian")));

  step("2. Human follow-ups keep criteria/selection");
  const t2 = (await post(human, "/api/op/search.prompt", { sessionId: sid, prompt: "Compare the first two against our requirements." })).result;
  console.log("  " + t2.response.text.split("\n").join("\n  "));
  const t3 = (await post(human, "/api/op/search.prompt", { sessionId: sid, prompt: "Shortlist the first two, then narrow to providers available this month" })).result;
  check("criteria retained (budget) and selection persisted", t3.session.criteria.budgetMaxUsd === 5000);

  step("3. Owner delegates a scoped agent; agent works over MCP");
  const dg = (await post(human, "/api/op/delegate.create", { name: "demo-agent", scopes: ["profile.read", "search.run", "intro.request", "history.read"] })).result;
  const agent = new Client({ name: "demo-agent", version: "1" });
  await agent.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { Authorization: `Bearer ${dg.token}` } } }));
  console.log("  tools visible to this delegation:", (await agent.listTools()).tools.map((t) => t.name).join(", "));
  const call = async (name, args) => { const r = await agent.callTool({ name, arguments: args }); return r.isError ? { error: r.structuredContent.error } : r.structuredContent.result; };
  const asid = (await call("connect_start_search", {})).sessionId;
  const a1 = await call("connect_search_prompt", { sessionId: asid, prompt: "Find providers who can automate contract review for a small commercial real-estate business under $5,000" });
  check("agent and human receive the same top result", a1.response.blocks[0].items[0].ref === t1.response.blocks[0].items[0].ref);
  const req = await call("connect_request_introduction", { toRef: a1.response.blocks[0].items[0].ref, purpose: "We manage ~40 commercial leases a quarter and would like to scope a paid contract-review pilot.", sharedFields: ["profile"], idempotencyKey: "demo-1" });
  const dup = await call("connect_request_introduction", { toRef: a1.response.blocks[0].items[0].ref, purpose: "We manage ~40 commercial leases a quarter and would like to scope a paid contract-review pilot.", sharedFields: ["profile"], idempotencyKey: "demo-1" });
  console.log("  request:", JSON.stringify(req), " retry replay:", dup.idempotentReplay);
  check("agent request attributed to agent, retry did not duplicate", req.requestedBy.agent === "demo-agent" && dup.requestId === req.requestId);
  const forbidden = await call("connect_respond_introduction", { requestId: req.requestId, decision: "accept" });
  check("agent cannot act as the recipient / out-of-scope refused", forbidden.error && forbidden.error.code === "forbidden");

  step("4. Recipient (human, synthetic provider) sees the request and accepts; contact released only now");
  const prov = await login("lexiflow.synthetic@example.invalid").catch(() => null);
  const pt = prov || await login("estatebrain.synthetic@example.invalid");
  const incoming = (await post(pt, "/api/op/intro.list")).result.incoming;
  console.log("  incoming:", incoming.map((i) => `${i.from}: “${i.purpose.slice(0, 50)}…” (sent by agent: ${i.requestedByAgent})`).join(" | "));
  check("no contact details in pending request", !JSON.stringify(incoming).includes("harbor.synthetic"));
  const acc = (await post(pt, "/api/op/intro.respond", { requestId: req.requestId, decision: "accept" })).result;
  check("introduction created on acceptance", acc.status === "accepted");

  step("5. Owner reviews attribution, then revokes the agent");
  const hist = (await post(human, "/api/op/history.list", { limit: 20 })).result.history;
  check("history shows agent-attributed actions", hist.some((h) => h.actor === "agent" && h.op === "intro.request"));
  await post(human, "/api/op/delegate.revoke", { delegateId: dg.delegateId });
  const after = await post(dg.token, "/api/op/search.list");
  check("revoked agent is refused immediately", after.ok === false && after.error.code === "unauthenticated");

  const failed = ok.filter(([, v]) => !v);
  console.log(`\nDEMO ${failed.length ? "FAILED" : "OK"}: ${ok.length - failed.length}/${ok.length} checks passed (synthetic data, dev adapters: deterministic interpreter, outbox mailer)`);
  await agent.close().catch(() => {}); server.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
