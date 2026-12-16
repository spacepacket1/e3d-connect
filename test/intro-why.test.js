// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { newDomain, realMember } = require("./helpers");
const PURPOSE = "I run a contract review practice and have done twenty lease reviews for small landlords.";

function pub(d, who, name, cap) {
  const pr = d.execute(who, "profile.upsert", { displayName: name, headline: "Specialist" });
  d.execute(who, "capability.add", { profileId: pr.profileId, ...cap });
  d.execute(who, "profile.publish", { profileId: pr.profileId }); return pr;
}
const mkNeed = (d, who, over) => { const n = d.execute(who, "need.upsert", { title: "Contract review for leases", description: "We need leases reviewed", tags: ["contracts", "legal"], ...over }); d.execute(who, "need.publish", { needId: n.needId }); return n.needId; };
const CONTRACTS = { title: "Contract review", description: "Reviews contracts", tags: ["contracts"] };

test("I can help on a need: recipient sees which declared capability matches, self-reported, in the view and the email", async () => {
  const ctx = newDomain(); const { d, mailer } = ctx;
  const poster = await realMember(ctx, "wp@example.com"), helper = await realMember(ctx, "wh@example.com");
  const needId = mkNeed(d, poster); pub(d, helper, "Helena Helper", CONTRACTS);
  d.execute(helper, "intro.request", { toNeedId: needId, purpose: PURPOSE });
  const inc = d.execute(poster, "intro.list", {}).incoming[0];
  assert.equal(inc.whyMatched.matched, true);
  assert.match(inc.whyMatched.points[0], /Their declared capability “Contract review”.*matches your need “Contract review for leases” on: contract/);
  assert.match(inc.whyMatched.note, /self-reported/);
  assert.match(mailer.last("intro_request").text, /Why you were suggested \(from declared text, self-reported, unverified\): Their declared capability/);
  assert.ok(!JSON.stringify(inc).includes("wh@example.com"), "no requester email");
  assert.equal(d.execute(helper, "intro.list", {}).outgoing[0].whyMatched, undefined, "the requester's own view does not carry the recipient-side reason");
});

test("request to a provider: the requester's published need is matched to the provider's capability; no match is stated plainly", async () => {
  const ctx = newDomain(); const { d, mailer } = ctx;
  const seeker = await realMember(ctx, "ws@example.com"), prov = await realMember(ctx, "wpv@example.com"), prov2 = await realMember(ctx, "wpv2@example.com");
  mkNeed(d, seeker);
  const p1 = pub(d, prov, "Pat Provider", CONTRACTS), p2 = pub(d, prov2, "Gail Gardener", { title: "Gardening", description: "Plants", tags: ["garden"] });
  d.execute(seeker, "intro.request", { toRef: `profile:${p1.profileId}`, purpose: PURPOSE });
  d.execute(seeker, "intro.request", { toRef: `profile:${p2.profileId}`, purpose: PURPOSE });
  const a = d.execute(prov, "intro.list", {}).incoming[0], b = d.execute(prov2, "intro.list", {}).incoming[0];
  assert.match(a.whyMatched.points[0], /Their published need “Contract review for leases” matches your declared capability “Contract review”/);
  assert.equal(b.whyMatched.matched, false); assert.deepEqual(b.whyMatched.points, []);
  assert.match(mailer.last("intro_request").text, /No declared match was found/);
});

test("the reason is a snapshot: later edits do not rewrite it", async () => {
  const ctx = newDomain(); const { d } = ctx;
  const poster = await realMember(ctx, "wp3@example.com"), helper = await realMember(ctx, "wh3@example.com");
  const needId = mkNeed(d, poster); pub(d, helper, "Helena Helper", CONTRACTS);
  d.execute(helper, "intro.request", { toNeedId: needId, purpose: PURPOSE });
  d.execute(poster, "need.upsert", { needId, title: "Totally different thing", tags: ["pottery"] });
  assert.match(d.execute(poster, "intro.list", {}).incoming[0].whyMatched.points[0], /Contract review for leases/);
});
