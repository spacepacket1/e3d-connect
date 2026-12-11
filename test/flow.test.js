// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { demo } = require("./helpers");

test("search → follow-ups keep criteria, selection and shown-result context", () => {
  const { d, seed } = demo();
  const buyer = seed.buyers.harbor.principal;
  const { sessionId } = d.execute(buyer, "search.start", { needId: seed.buyers.harbor.needId });
  let t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Find providers who can automate contract review for a small commercial real-estate business. Prefer relevant work evidence and a paid pilot under $5,000." });
  assert.equal(t.intent, "search");
  const items = t.response.blocks[0].items;
  assert.ok(items.length >= 3);
  const names = items.map((i) => i.name);
  assert.ok(names[0].includes("LexiFlow") || names[0].includes("EstateBrain"));
  assert.ok(!names.some((n) => n.includes("Meridian")), "declared minimum $12,000 exceeds the $5,000 budget → excluded");
  assert.ok(!names.some((n) => n.includes("Callwise")), "unrelated provider not returned");
  assert.equal(t.session.criteria.budgetMaxUsd, 5000);
  const clause = items.find((i) => i.name.includes("ClauseCraft"));
  assert.ok(clause.unknowns.some((u) => u.includes("not declared")), "undeclared price is an unknown, not a pass");
  t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Why did these providers match?" });
  assert.equal(t.intent, "explain");
  assert.ok(t.response.text.includes("[declared]"));
  t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Compare the first two against our requirements." });
  assert.equal(t.intent, "compare");
  const cmp = t.response.blocks[0];
  assert.deepEqual(cmp.refs.map((r) => r.ref), items.slice(0, 2).map((i) => i.ref));
  t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Which have evidence of similar work, and what is still unknown?" });
  assert.equal(t.intent, "evidence");
  assert.ok(t.response.text.includes("self_reported"));
  t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Shortlist the first two" });
  assert.equal(t.session.selected.length, 2);
  t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Narrow this to providers available this month" });
  assert.equal(t.intent, "refine");
  assert.equal(t.session.criteria.budgetMaxUsd, 5000, "budget retained");
  assert.equal(t.session.criteria.availableBy, "2026-12-31");
  assert.ok(t.session.criteria.keywords.length >= 3, "keywords retained");
  assert.equal(t.session.selected.length, 2, "selection retained");
  const after = t.response.blocks[0].items.map((i) => i.name);
  assert.ok(after.some((n) => n.includes("LexiFlow")) && !after.some((n) => n.includes("EstateBrain")), "EstateBrain available 2027-01-10 filtered out");
  const full = d.execute(buyer, "search.get", { sessionId });
  assert.equal(full.turns.length, 6);
  assert.ok(full.turns[0].interpretation.criteriaPatch, "structured interpretation stored separately from text");
});

test("no match is honest and invents nothing; clarifying question when input has no content", () => {
  const { d, seed } = demo();
  const buyer = seed.buyers.harbor.principal;
  const { sessionId } = d.execute(buyer, "search.start", {});
  let t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Find providers who can do quantum chromodynamics lattice simulations" });
  assert.equal(t.response.blocks[0].items.length, 0);
  assert.match(t.response.text, /No registered providers match/);
  t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Compare the first two" });
  assert.ok(!t.response.blocks.some((b) => b.type === "comparison"), "no shown results: must not fabricate a comparison");
  t = d.execute(buyer, "search.prompt", { sessionId, prompt: "find" });
  assert.equal(t.intent, "clarify");
});

test("researched external organizations are labelled and cannot receive introductions", () => {
  const { d, seed } = demo();
  const buyer = seed.buyers.harbor.principal;
  const { sessionId } = d.execute(buyer, "search.start", {});
  const t = d.execute(buyer, "search.prompt", { sessionId, prompt: "Find contract review software vendors" });
  const r = t.response.blocks[0].items.find((i) => i.name.includes("Northwind"));
  assert.ok(r); assert.equal(r.membership, "researched_external");
  assert.throws(() => d.execute(buyer, "intro.request", { toRef: r.ref, purpose: "We would like to discuss a paid contract review pilot." }), (e) => e.code === "not_found");
});
