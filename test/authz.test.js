// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { demo, newDomain, realMember } = require("./helpers");

const code = (fn) => { try { fn(); } catch (e) { return e.code; } return "no_error"; };

async function twoReal() {
  const ctx = newDomain();
  const buyer = await realMember(ctx, "buyer@example.com");
  const provider = await realMember(ctx, "prov@example.com");
  const { d } = ctx;
  const pf = d.execute(provider, "profile.upsert", { displayName: "Real Provider", headline: "Builds contract tools", privateQualification: "PRIVATE-rate-card" });
  const cap = d.execute(provider, "capability.add", { profileId: pf.profileId, title: "Contract tooling", description: "contract review", tags: ["contracts"], minEngagementUsd: 3000, availableFrom: "2026-12-20" });
  d.execute(provider, "capability.add", { profileId: pf.profileId, title: "Secret sauce", description: "private capability", visibility: "private" });
  d.execute(provider, "evidence.add", { profileId: pf.profileId, capabilityId: cap.capabilityId, title: "Public sample", url: "https://example.com/s", kind: "work_sample" });
  d.execute(provider, "evidence.add", { profileId: pf.profileId, title: "Private reference", visibility: "private", kind: "document" });
  return { ...ctx, buyer, provider, pf, cap };
}

test("profiles: unpublished is invisible; publication is deliberate and human-only; private fields never leak", async () => {
  const { d, buyer, provider, pf } = await twoReal();
  assert.equal(code(() => d.execute(buyer, "profile.view", { profileId: pf.profileId })), "not_found", "draft invisible");
  const delegate = d.execute(provider, "delegate.create", { name: "agent", scopes: ["profile.read", "profile.write"] });
  const agent = d.auth.authenticate(delegate.token);
  assert.equal(code(() => d.execute(agent, "profile.publish", { profileId: pf.profileId })), "forbidden", "agents cannot publish");
  assert.equal(code(() => d.execute(provider, "profile.publish", { profileId: "pf_missing" })), "not_found");
  d.execute(provider, "profile.publish", { profileId: pf.profileId });
  const v = d.execute(buyer, "profile.view", { profileId: pf.profileId });
  const dump = JSON.stringify(v);
  assert.ok(!dump.includes("PRIVATE-rate-card") && !dump.includes("Secret sauce") && !dump.includes("Private reference"), "private fields absent for other viewers");
  assert.equal(d.execute(provider, "profile.view", { profileId: pf.profileId }).privateQualification, "PRIVATE-rate-card", "owner sees own private fields");
  // owner's agent without private.read must not see private fields; with it, can
  const own = d.execute(agent, "profile.view", { profileId: pf.profileId });
  assert.equal(own.privateQualification, undefined);
  assert.ok(!JSON.stringify(own).includes("Secret sauce"));
  const d2 = d.execute(provider, "delegate.create", { name: "agent2", scopes: ["profile.read", "private.read"] });
  assert.equal(d.execute(d.auth.authenticate(d2.token), "profile.view", { profileId: pf.profileId }).privateQualification, "PRIVATE-rate-card");
  // other members cannot edit
  assert.equal(code(() => d.execute(buyer, "capability.add", { profileId: pf.profileId, title: "x" })), "not_found");
  assert.equal(d.db.prepare("SELECT COUNT(*) n FROM capabilities WHERE title='x'").get().n, 0);
  // evidence tiers above self_reported cannot be created
  assert.equal(code(() => d.execute(provider, "evidence.add", { profileId: pf.profileId, title: "t", tier: "verified_control" })), "forbidden");
  // uniform 404 on public page for unpublished vs missing
  d.execute(provider, "profile.publish", { profileId: pf.profileId, published: false });
  assert.equal(d.publicProfile(pf.profileId), null);
  assert.equal(d.publicProfile("nope"), null);
});

test("synthetic fixtures and real members are mutually invisible", async () => {
  const ctx = demo();
  const real = await realMember(ctx, "real@example.com");
  const { d, seed } = ctx;
  const { sessionId } = d.execute(real, "search.start", {});
  const t = d.execute(real, "search.prompt", { sessionId, prompt: "Find contract review automation providers" });
  assert.equal(t.response.blocks[0].items.length, 0, "real member sees no synthetic provider");
  assert.equal(code(() => d.execute(real, "profile.view", { profileId: seed.providers.lexiflow.profileId })), "not_found");
  assert.equal(code(() => d.execute(real, "need.view", { needId: seed.buyers.harbor.needId })), "not_found");
  assert.equal(d.publicProfile("lexiflow-labs-synthetic"), null, "public page hides synthetic unless demo mode");
  assert.ok(d.publicProfile("lexiflow-labs-synthetic", { demo: true }));
});

test("organizations: membership gates edits; invites are email-bound, single use", async () => {
  const ctx = newDomain();
  const owner = await realMember(ctx, "owner@example.com"), mate = await realMember(ctx, "mate@example.com"), outsider = await realMember(ctx, "out@example.com");
  const { d } = ctx;
  const { orgId } = d.execute(owner, "org.create", { name: "Acme AI" });
  assert.equal(code(() => d.execute(outsider, "profile.upsert", { orgId, displayName: "Hijack" })), "forbidden");
  const inv = d.execute(owner, "org.invite", { orgId, email: "mate@example.com", role: "member" });
  assert.equal(code(() => d.execute(outsider, "org.accept_invite", { token: inv.token })), "invalid", "wrong account: generic failure");
  assert.equal(d.db.prepare("SELECT state FROM org_invites WHERE id = ?").get(inv.inviteId).state, "pending", "wrong account does not burn the token");
  d.execute(mate, "org.accept_invite", { token: inv.token });
  assert.equal(code(() => d.execute(mate, "org.accept_invite", { token: inv.token })), "invalid", "single use");
  assert.equal(code(() => d.execute(mate, "profile.upsert", { orgId, displayName: "Acme AI" })), "forbidden", "plain members cannot edit the org profile");
  d.execute(owner, "profile.upsert", { orgId, displayName: "Acme AI", headline: "Org" });
});

test("delegation: scopes, human-only ops, revocation, queued actions rechecked at run time", async () => {
  const { d, clock, buyer, provider, pf } = await twoReal();
  d.execute(provider, "profile.publish", { profileId: pf.profileId });
  const dg = d.execute(buyer, "delegate.create", { name: "buyer-bot", scopes: ["search.run", "profile.read"] });
  const agent = d.auth.authenticate(dg.token);
  assert.equal(agent.actor, "agent");
  // out-of-scope and human-only operations
  assert.equal(code(() => d.execute(agent, "intro.request", { toRef: `profile:${pf.profileId}`, purpose: "x".repeat(30) })), "forbidden");
  for (const op of ["delegate.create", "delegate.revoke", "prefs.update", "block.add", "profile.publish", "need.publish", "org.create"]) assert.equal(code(() => d.execute(agent, op, {})), "forbidden", op);
  assert.equal(code(() => d.execute(agent, "delegate.create", { name: "escalate", scopes: ["intro.request"] })), "forbidden", "agent cannot mint stronger delegates");
  // agent can search; attribution recorded
  const s = d.execute(agent, "search.start", {});
  d.execute(agent, "search.prompt", { sessionId: s.sessionId, prompt: "Find contract tooling providers" });
  const hist = d.execute(buyer, "delegate.list", {});
  assert.equal(hist.delegates[0].status, "active");
  const log = d.db.prepare("SELECT actor, delegate_id, op FROM audit_log WHERE owner_account_id = ? AND op = 'search.prompt'").get(buyer.accountId);
  assert.equal(log.actor, "agent"); assert.equal(log.delegate_id, dg.delegateId);
  // queue something, revoke, process → denied
  const q = d.execute(agent, "action.queue", { op: "search.prompt", input: { sessionId: s.sessionId, prompt: "Find contract tooling providers" }, delayMs: 1000 });
  d.execute(buyer, "delegate.revoke", { delegateId: dg.delegateId });
  assert.equal(code(() => d.execute(agent, "search.list", {})), "unauthenticated", "revocation is immediate");
  assert.equal(code(() => d.auth.authenticate(dg.token)), "unauthenticated");
  clock.advance(5000);
  d.processQueue();
  assert.equal(d.db.prepare("SELECT status FROM queued_actions WHERE id = ?").get(q.queuedActionId).status, "denied");
  // a queued action from a still-valid delegate whose scope is fine runs; one for a scope the delegate lacks is denied at run time
  const dg2 = d.execute(buyer, "delegate.create", { name: "b2", scopes: ["search.run"] });
  const a2 = d.auth.authenticate(dg2.token);
  const q2 = d.execute(a2, "action.queue", { op: "intro.request", input: { toRef: `profile:${pf.profileId}`, purpose: "x".repeat(30) } });
  d.processQueue();
  assert.equal(d.db.prepare("SELECT status FROM queued_actions WHERE id = ?").get(q2.queuedActionId).status, "denied", "lacking scope at run time");
  // expiry
  const dg3 = d.execute(buyer, "delegate.create", { name: "short", scopes: ["search.run"], expiresInDays: 1 });
  const a3 = d.auth.authenticate(dg3.token);
  clock.advance(2 * 86400000);
  assert.equal(code(() => d.execute(a3, "search.list", {})), "unauthenticated", "expired delegation");
  // agent cannot read another account's session
  const other = d.execute(provider, "search.start", {});
  assert.equal(code(() => d.execute(agent2(d, buyer), "search.get", { sessionId: other.sessionId })), "not_found");
});
function agent2(d, owner) { const t = d.execute(owner, "delegate.create", { name: "z", scopes: ["search.run"] }); return d.auth.authenticate(t.token); }

test("sessions: login code is single use, bound to email, attempt-limited; email never links identities", async () => {
  const ctx = newDomain(); const { d, mailer } = ctx;
  const { challengeId } = await d.auth.requestCode("Alice@Example.com");
  const c = mailer.last("login_code").meta.code;
  assert.equal(code(() => d.auth.verifyCode("bob@example.com", challengeId, c)), "invalid", "other email");
  assert.equal(code(() => d.auth.verifyCode("alice@example.com", challengeId, c === "000000" ? "111111" : "000000")), "invalid", "wrong code");
  const ok = d.auth.verifyCode("alice@example.com", challengeId, c);
  assert.ok(ok.sessionToken.startsWith("cns_"));
  assert.equal(code(() => d.auth.verifyCode("alice@example.com", challengeId, c)), "invalid", "single use");
  assert.equal(d.auth.authenticate(ok.sessionToken).accountId, ok.accountId);
  d.auth.logout(ok.sessionToken);
  assert.equal(code(() => d.auth.authenticate(ok.sessionToken)), "unauthenticated");
  // identity link requires a proof, never email
  const p = { accountId: ok.accountId, actor: "human" };
  assert.equal(code(() => d.execute(p, "identity.link", { provider: "pilot", externalId: "u1", proof: { email: "alice@example.com" } })), "invalid", "no verifier → refused");
  d.identityVerifiers.pilot = ({ proof }) => (proof && proof.token === "valid" ? "dev_proof" : null);
  assert.equal(code(() => d.execute(p, "identity.link", { provider: "pilot", externalId: "u1", proof: { email: "alice@example.com" } })), "forbidden");
  assert.equal(d.execute(p, "identity.link", { provider: "pilot", externalId: "u1", proof: { token: "valid" } }).verifiedBy, "dev_proof");
});
