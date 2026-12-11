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

test("connector: server card, agent guide and MCP instructions are public, static and consistent", async () => {
  const domain = createDomain({ secret: "test-secret", model: createDevModel() });
  seedSynthetic(domain);
  const server = createApp(domain, { dev: true, demo: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const card = await (await fetch(base + "/.well-known/mcp.json")).json();
    assert.equal(card.transport.url, `${base}/mcp`);
    assert.ok(card.tools.length >= 10 && card.instructions.includes("accountable human owner"));
    assert.ok(!/cnt_[A-Za-z0-9_-]{16,}/.test(JSON.stringify(card)));
    const md = await (await fetch(base + "/agents.md")).text();
    assert.ok(md.includes("claude mcp add") && md.includes(`${base}/mcp`));
    // initialize delivers instructions to a real client with a real delegate
    const c0 = await (await fetch(base + "/api/auth/code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "harbor.synthetic@example.invalid" }) })).json();
    const v = await (await fetch(base + "/api/auth/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "harbor.synthetic@example.invalid", challengeId: c0.challengeId, code: c0.devCode }) })).json();
    const dg = (await (await fetch(base + "/api/op/delegate.create", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${v.sessionToken}` }, body: JSON.stringify({ name: "t", scopes: ["search.run"] }) })).json()).result;
    const client = new Client({ name: "t", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { Authorization: `Bearer ${dg.token}` } } }));
    assert.match(client.getInstructions() || "", /Never contact anyone outside this tool/);
    await client.close();
  } finally { server.close(); }
});
