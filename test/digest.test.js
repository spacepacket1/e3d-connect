// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { newDomain, realMember } = require("./helpers");
const { createApp } = require("../src/http/server");

function pub(d, who, name, cap) {
  const pr = d.execute(who, "profile.upsert", { displayName: name, headline: "Specialist" });
  d.execute(who, "capability.add", { profileId: pr.profileId, ...cap }); d.execute(who, "profile.publish", { profileId: pr.profileId }); return pr;
}
const mkNeed = (d, who, over) => { const n = d.execute(who, "need.upsert", { title: "Contract review for leases", description: "x", tags: ["contracts"], ...over }); d.execute(who, "need.publish", { needId: n.needId }); return n.needId; };
const CONTRACTS = { title: "Contract review", description: "Reviews contracts", tags: ["contracts"] };
async function world() {
  const ctx = newDomain(); const { d } = ctx;
  const poster = await realMember(ctx, "dp@example.com"), helper = await realMember(ctx, "dh@example.com");
  mkNeed(d, poster); pub(d, helper, "Helena Helper", CONTRACTS);
  return { ...ctx, poster, helper };
}

test("digest is off by default, human-only, and a dry run sends nothing", async () => {
  const { d, mailer, poster } = await world();
  assert.deepEqual(d.execute(poster, "digest.get", {}).enabled, false);
  assert.equal((await d.runDigest({ send: true })).considered, 0, "nobody opted in");
  d.execute(poster, "digest.set", { enabled: true });
  const before = mailer.outbox ? mailer.outbox.length : 0;
  const dry = await d.runDigest({ send: false });
  assert.deepEqual([dry.considered, dry.due, dry.withMatches, dry.sent, dry.dryRun], [1, 1, 1, 0, true]);
  assert.equal(mailer.outbox ? mailer.outbox.length : 0, before, "dry run mails nothing");
  const agent = d.auth.authenticate(d.execute(poster, "delegate.create", { name: "a", scopes: ["profile.read", "search.run"] }).token);
  assert.throws(() => d.execute(agent, "digest.set", { enabled: false }), /reserved for the account owner/);
});

test("sending: one email with matches, unsubscribe headers, no contact data; never the same match twice; once a week", async () => {
  const { d, mailer, poster, clock } = await world();
  d.execute(poster, "digest.set", { enabled: true });
  const r = await d.runDigest({ send: true });
  assert.equal(r.sent, 1);
  const mail = mailer.last("match_digest");
  assert.match(mail.text, /For your need “Contract review for leases”/); assert.match(mail.text, /Helena Helper/);
  assert.match(mail.text, /none are verified/); assert.ok(!mail.text.includes("dh@example.com") && !mail.text.includes("dp@example.com"));
  assert.match(mail.headers["List-Unsubscribe"], /\/api\/digest\/unsubscribe\?account=/); assert.equal(mail.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal((await d.runDigest({ send: true })).sent, 0, "not again within a week");
  clock.advance ? clock.advance(8 * 86_400_000) : (clock.t += 8 * 86_400_000);
  assert.equal((await d.runDigest({ send: true })).withMatches, 0, "the same match is never mailed twice");
});

test("unsubscribe link: GET and POST work without signing in, a wrong token does nothing", async () => {
  const { d, mailer, poster } = await world();
  d.execute(poster, "digest.set", { enabled: true }); await d.runDigest({ send: true });
  const link = /(https?:\/\/\S+\/api\/digest\/unsubscribe\?\S+)/.exec(mailer.last("match_digest").text)[1];
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  try {
    const path = link.replace(/^https?:\/\/[^/]+/, "");
    assert.equal((await fetch(base + path.replace(/t=\w+/, "t=bad"))).status, 404);
    assert.equal(d.execute(poster, "digest.get", {}).enabled, true);
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
    assert.equal(r.status, 200); assert.match(await r.text(), /unsubscribed/);
    assert.equal(d.execute(poster, "digest.get", {}).enabled, false);
  } finally { await new Promise((r) => app.close(r)); }
});
