// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDevModel } = require("../src/adapters/model");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");

test("request log: one line per request, no secrets, no bodies, no query strings", async () => {
  const domain = createDomain({ secret: "test-secret", model: createDevModel() });
  const lines = [];
  const server = createApp(domain, { dev: true, demo: true, log: (r) => lines.push(r) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const email = "log.check@example.invalid";
    const c = await (await fetch(base + "/api/auth/code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) })).json();
    const v = await (await fetch(base + "/api/auth/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, challengeId: c.challengeId, code: c.devCode }) })).json();
    await fetch(base + "/api/op/account.me", { method: "POST", headers: { Authorization: `Bearer ${v.sessionToken}`, "Content-Type": "application/json" }, body: "{}" });
    await fetch(base + "/api/op/account.me", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    await fetch(base + "/api/intro/decline?request=abc&t=SECRETTOKEN");
    await new Promise((r) => setTimeout(r, 50));
    const all = JSON.stringify(lines);
    assert.equal(lines.length, 5);
    assert.ok(!all.includes(v.sessionToken) && !all.includes(c.devCode) && !all.includes("SECRETTOKEN") && !all.includes(email));
    const ok = lines.find((l) => l.op === "account.me" && l.status === 200);
    assert.ok(ok && ok.account && ok.actor === "human" && typeof ok.ms === "number");
    assert.ok(lines.find((l) => l.op === "account.me" && l.status === 401 && l.error === "unauthenticated"));
  } finally { server.close(); }
});
