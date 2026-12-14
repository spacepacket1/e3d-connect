// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { newDomain, realMember } = require("./helpers");
const { visibleTools } = require("../src/mcp/tools");

const code = (fn) => { try { fn(); } catch (e) { return e.code; } return "no_error"; };
const PURPOSE = "I run a contract review practice and have done twenty lease reviews for small landlords.";

function pub(d, who, name) { const pr = d.execute(who, "profile.upsert", { displayName: name, headline: "Contract reviewer" }); d.execute(who, "capability.add", { profileId: pr.profileId, title: "Contract review", description: "Reviews contracts", tags: ["contracts"] }); d.execute(who, "profile.publish", { profileId: pr.profileId }); return pr; }

async function setup() {
  const ctx = newDomain(); const { d } = ctx;
  const poster = await realMember(ctx, "poster@example.com"), helper = await realMember(ctx, "helper@example.com"), other = await realMember(ctx, "other@example.com");
  const mk = (who, over) => { const n = d.execute(who, "need.upsert", { title: "Contract review for leases", description: "We need leases reviewed", tags: ["contracts", "legal"], budgetMaxUsd: 5000, ...over }); d.execute(who, "need.publish", { needId: n.needId }); return n.needId; };
  const hp = pub(d, helper, "Helena Helper");
  return { ...ctx, poster, helper, other, mk, hp };
}

test("board: other members' published needs only, newest first, with filters and paging; no contact data", async () => {
  const { d, poster, helper, mk } = await setup();
  const n1 = mk(poster); const n2 = mk(poster, { title: "Voice agent for support calls", description: "customer support", tags: ["voice"], budgetMaxUsd: 20000 });
  const draft = d.execute(poster, "need.upsert", { title: "Secret draft", tags: ["x"] }).needId;
  const closed = mk(poster, { title: "Closed one" }); d.execute(poster, "need.close", { needId: closed });
  mk(helper, { title: "Helper's own need" });
  const r = d.execute(helper, "need.board", {});
  const ids = r.needs.map((n) => n.id);
  assert.deepEqual(new Set(ids), new Set([n1, n2]), "no drafts, no closed, none of the viewer's own");
  assert.ok(!ids.includes(draft) && !ids.includes(closed));
  assert.equal(r.total, 2); assert.equal(r.hasMore, false);
  const blob = JSON.stringify(r); assert.ok(!blob.includes("poster@example.com") && !blob.includes("owner_account") && !/cn_[0-9a-f]{6}/.test(blob.replace(/need_[a-z0-9]+/g, "")), "no email or account ids");
  assert.equal(r.needs[0].postedBy, "A Connect member", "owner without a published profile is anonymous");
  assert.match(r.needs[0].label, /not verified/);
  assert.deepEqual(d.execute(helper, "need.board", { q: "voice" }).needs.map((n) => n.id), [n2]);
  assert.deepEqual(d.execute(helper, "need.board", { tag: "contracts" }).needs.map((n) => n.id), [n1]);
  assert.deepEqual(d.execute(helper, "need.board", { budgetMax: 6000 }).needs.map((n) => n.id), [n1]);
  assert.ok(r.tags.includes("voice") && r.tags.includes("contracts"));
  const p1 = d.execute(helper, "need.board", { limit: 1 }); assert.equal(p1.needs.length, 1); assert.equal(p1.hasMore, true);
  const p2 = d.execute(helper, "need.board", { limit: 1, offset: 1 }); assert.equal(p2.needs.length, 1); assert.notEqual(p1.needs[0].id, p2.needs[0].id);
  // publishing the poster's profile shows their name and profile link
  pub(d, poster, "Pat Poster");
  assert.equal(d.execute(helper, "need.board", {}).needs[0].postedBy, "Pat Poster");
});

test("board: a member who blocked you is invisible; agents need board.read", async () => {
  const { d, poster, helper, other, mk } = await setup();
  const n = mk(poster); const ho = d.auth.authenticate(helper.sessionToken);
  d.execute(poster, "block.add", { accountId: helper.accountId });
  assert.equal(d.execute(helper, "need.board", {}).needs.length, 0, "blocked viewer sees nothing from the blocker");
  assert.equal(d.execute(other, "need.board", {}).needs.length, 1);
  void n; void ho;
  const plain = d.auth.authenticate(d.execute(other, "delegate.create", { name: "plain", scopes: ["profile.read", "search.run"] }).token);
  const reader = d.auth.authenticate(d.execute(other, "delegate.create", { name: "reader", scopes: ["board.read"] }).token);
  const dflt = d.auth.authenticate(d.execute(other, "delegate.create", { name: "dflt" }).token);
  assert.equal(code(() => d.execute(plain, "need.board", {})), "forbidden");
  assert.equal(d.execute(reader, "need.board", {}).needs.length, 1);
  assert.equal(d.execute(dflt, "need.board", {}).needs.length, 1, "board.read is a default scope");
  assert.ok(visibleTools(d, reader).some((t) => t.name === "connect_browse_needs") && !visibleTools(d, plain).some((t) => t.name === "connect_browse_needs"));
});

test("I can help: a normal pending introduction to the need's owner; uniform refusals; placeholder profile stays invisible", async () => {
  const { d, mailer, poster, helper, other, mk, hp } = await setup();
  const n = mk(poster);
  const before = d.db.prepare("SELECT COUNT(*) c FROM profiles WHERE account_id = ?").get(poster.accountId).c; assert.equal(before, 0);
  const r = d.execute(helper, "intro.request", { toNeedId: n, purpose: PURPOSE, sharedFields: ["profile"] });
  assert.equal(r.status, "pending");
  const ph = d.db.prepare("SELECT * FROM profiles WHERE account_id = ?").get(poster.accountId);
  assert.ok(ph && ph.published === 0 && /^member-[0-9a-f]{8}$/.test(ph.slug), "unpublished placeholder only");
  assert.equal(code(() => d.execute(other, "profile.view", { profileId: ph.id })), "not_found");
  const mail = mailer.last("intro_request"); assert.match(mail.text, /Contract review for leases/); assert.ok(!mail.text.includes("helper@example.com"), "requester's email never in the notice");
  const inc = d.execute(poster, "intro.list", {}).incoming[0]; assert.equal(inc.aboutNeed.title, "Contract review for leases");
  assert.equal(code(() => d.execute(helper, "intro.request", { toNeedId: n, purpose: PURPOSE })), "duplicate_pending");
  // creating a real profile renames and re-slugs the placeholder
  const mine = d.execute(poster, "profile.upsert", { displayName: "Pat Poster" }); assert.equal(mine.profileId, ph.id); assert.equal(mine.slug, "pat-poster");
  // refusals
  assert.equal(code(() => d.execute(poster, "intro.request", { toNeedId: mk(helper), purpose: PURPOSE })), "no_error", "poster can offer help on the helper's need");
  assert.equal(code(() => d.execute(helper, "intro.request", { toNeedId: mk(helper, { title: "mine" }), purpose: PURPOSE })), "not_found", "own need");
  const c = mk(poster, { title: "to close" }); d.execute(poster, "need.close", { needId: c });
  assert.equal(code(() => d.execute(other, "intro.request", { toNeedId: c, purpose: PURPOSE })), "not_found");
  d.execute(poster, "block.add", { accountId: other.accountId });
  assert.equal(code(() => d.execute(other, "intro.request", { toNeedId: n, purpose: PURPOSE })), "not_found", "blocked");
  void hp;
});

test("I can help: requester needs a published profile or need; short purpose refused", async () => {
  const { d, poster, other, mk } = await setup();
  const n = mk(poster);
  assert.equal(code(() => d.execute(other, "intro.request", { toNeedId: n, purpose: PURPOSE })), "invalid", "publish something first");
  pub(d, other, "Olive Other");
  assert.equal(code(() => d.execute(other, "intro.request", { toNeedId: n, purpose: "too short" })), "invalid");
  assert.equal(code(() => d.execute(other, "intro.request", { toNeedId: n, purpose: PURPOSE })), "no_error");
});
