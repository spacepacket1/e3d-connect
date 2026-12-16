// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { newDomain, realMember } = require("./helpers");
const { visibleTools } = require("../src/mcp/tools");
const { keywordsOf } = require("../src/domain/matches");

function pub(d, who, name, cap = { title: "Contract review", description: "Reviews contracts", tags: ["contracts"] }) {
  const pr = d.execute(who, "profile.upsert", { displayName: name, headline: "Specialist" });
  d.execute(who, "capability.add", { profileId: pr.profileId, ...cap });
  d.execute(who, "profile.publish", { profileId: pr.profileId }); return pr;
}
const mkNeed = (d, who, over) => { const n = d.execute(who, "need.upsert", { title: "Contract review for leases", description: "We need leases reviewed", tags: ["contracts", "legal"], ...over }); d.execute(who, "need.publish", { needId: n.needId }); return n.needId; };

test("matches: providers for my published need and needs I could help with, no contact data", async () => {
  const ctx = newDomain(); const { d } = ctx;
  const poster = await realMember(ctx, "poster@example.com"), helper = await realMember(ctx, "helper@example.com");
  const need = mkNeed(d, poster);
  pub(d, helper, "Helena Helper");
  const r = d.execute(poster, "match.list", {});
  assert.equal(r.forNeeds.length, 1); assert.equal(r.forNeeds[0].need.id, need);
  assert.equal(r.forNeeds[0].matches[0].name, "Helena Helper");
  assert.ok(r.forNeeds[0].matches[0].reasons.some((x) => /capability/.test(x.text)));
  assert.ok(!JSON.stringify(r).includes("helper@example.com"), "no emails");
  assert.match(r.notice, /unverified/);
  const h = d.execute(helper, "match.list", {});          // the helper sees the poster's need as a lead
  assert.equal(h.forCapabilities.length, 1); assert.equal(h.forCapabilities[0].needs[0].name, "Contract review for leases");
});

test("matches: drafts, own items, blocked pairs and the since cursor are respected", async () => {
  const ctx = newDomain(); const { d } = ctx;
  const poster = await realMember(ctx, "poster2@example.com"), helper = await realMember(ctx, "helper2@example.com");
  d.execute(poster, "need.upsert", { title: "Contract review draft", tags: ["contracts"] });                 // draft: ignored
  assert.equal(d.execute(poster, "match.list", {}).forNeeds.length, 0);
  mkNeed(d, poster); pub(d, helper, "Helena Helper");
  assert.equal(d.execute(poster, "match.list", { since: Date.now() + 3600_000 }).forNeeds.length, 0, "nothing newer than a future cursor");
  assert.equal(d.execute(poster, "match.list", { since: 1 }).forNeeds.length, 1);
  assert.equal(d.execute(poster, "match.list", {}).forCapabilities.length, 0, "poster has no published capabilities");
  d.execute(helper, "block.add", { accountId: poster.accountId });
  assert.equal(d.execute(poster, "match.list", {}).forNeeds.length, 0, "a member who blocked you never appears");
  assert.equal(d.execute(helper, "match.list", {}).forCapabilities.length, 0);
});

test("matches: profile-text-only hits are not matches; keywords drop stopwords", async () => {
  const ctx = newDomain(); const { d } = ctx;
  const poster = await realMember(ctx, "poster3@example.com"), other = await realMember(ctx, "other3@example.com");
  mkNeed(d, poster, { title: "Contract review", tags: ["contracts"] });
  const pr = d.execute(other, "profile.upsert", { displayName: "Texty", headline: "I love contracts", summary: "contracts everywhere" });
  d.execute(other, "capability.add", { profileId: pr.profileId, title: "Gardening", description: "plants", tags: ["garden"] });
  d.execute(other, "profile.publish", { profileId: pr.profileId });
  assert.equal(d.execute(poster, "match.list", {}).forNeeds.length, 0, "needs a declared capability, not just headline text");
  assert.deepEqual(keywordsOf("We need help with the Contract review", ["Legal ops"]), ["legal", "ops", "contract", "review"]);
});

test("matches: MCP tool is read-only and needs search.run; agents without it do not see it", async () => {
  const ctx = newDomain(); const { d } = ctx;
  const m = await realMember(ctx, "m4@example.com");
  assert.ok(visibleTools(d, m).some((t) => t.name === "connect_new_matches"));
  const { TOOLS } = require("../src/mcp/tools");
  assert.equal(TOOLS.find((t) => t.name === "connect_new_matches").ro, true);
  const agent = { actor: "delegate", accountId: m.accountId, scopes: new Set(["profile.read"]) };
  assert.ok(!visibleTools(d, agent).some((t) => t.name === "connect_new_matches"));
});
