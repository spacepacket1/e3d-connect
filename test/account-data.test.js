// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { newDomain, realMember } = require("./helpers");
const { verifyChain } = require("../src/lib/auditchain");

const code = (fn) => { try { fn(); } catch (e) { return e.code; } return "no_error"; };
const PURPOSE = "We run a small commercial real-estate business and want a paid pilot for contract review.";

async function world() {
  const ctx = newDomain(); const { d } = ctx;
  const mk = async (email) => { const m = await realMember(ctx, email); return { ...d.auth.authenticate(m.sessionToken), sessionToken: m.sessionToken }; };
  const buyer = await mk("buyer@example.com"), prov = await mk("prov@example.com"), third = await mk("third@example.com");
  const bp = d.execute(buyer, "profile.upsert", { displayName: "Harbor", headline: "Small CRE business" });
  d.execute(buyer, "capability.add", { profileId: bp.profileId, title: "Property mgmt", tags: ["real-estate"] });
  d.execute(buyer, "profile.publish", { profileId: bp.profileId });
  const need = d.execute(buyer, "need.upsert", { title: "Contract review", description: "review leases", tags: ["contracts"], budgetMaxUsd: 5000 });
  d.execute(buyer, "need.publish", { needId: need.needId });
  const pf = d.execute(prov, "profile.upsert", { displayName: "LexiReal", headline: "Contract review tools" });
  d.execute(prov, "capability.add", { profileId: pf.profileId, title: "Contract review automation", description: "contract review automation", tags: ["contracts", "automation"], minEngagementUsd: 3000 });
  d.execute(prov, "profile.publish", { profileId: pf.profileId });
  const s = d.execute(buyer, "search.start", {}); d.execute(buyer, "search.prompt", { sessionId: s.sessionId, prompt: "Find providers for contract review automation under $5,000" });
  const r = d.execute(buyer, "intro.request", { toRef: `profile:${pf.profileId}`, purpose: PURPOSE, sharedFields: ["email", "profile"], sessionId: s.sessionId });
  d.execute(prov, "intro.respond", { requestId: r.requestId, decision: "accept", shareEmail: true });
  const dg = d.execute(buyer, "delegate.create", { name: "my agent", scopes: ["profile.read"] });
  d.execute(buyer, "block.add", { accountId: third.accountId }); d.execute(third, "block.add", { accountId: buyer.accountId });
  return { ...ctx, buyer, prov, third, bp, pf, dg };
}

test("export contains the person's own data and no secrets", async () => {
  const { d, buyer } = await world();
  const x = d.execute(buyer, "account.export", {});
  assert.equal(x.account.email, "buyer@example.com"); assert.equal(x.profiles.length, 1); assert.equal(x.profiles[0].capabilities.length, 1);
  assert.equal(x.needs.length, 1); assert.equal(x.searchSessions[0].turns.length, 1); assert.equal(x.introductions.sent.length, 1); assert.equal(x.agentConnections.length, 1);
  const s = JSON.stringify(x); assert.ok(!s.includes("token_hash") && !s.includes("cnt_") && !s.includes("cns_") && !/"public_key"/.test(s));
  assert.equal(code(() => d.execute({ ...d.auth.resolveDelegate(buyer && d.execute(buyer, "delegate.list", {}).delegates[0].delegateId) }, "account.export", {})), "forbidden", "agents cannot export");
});

test("delete: needs the exact email and a recent sign-in; then nothing is left that points at the account", async () => {
  const { d, buyer, prov, bp, pf } = await world();
  assert.equal(code(() => d.execute(buyer, "account.delete", { confirmEmail: "nope@example.com" })), "invalid");
  assert.equal(code(() => d.execute(buyer, "account.delete", {})), "invalid");
  d.db.prepare("UPDATE sessions SET created_at = created_at - ?").run(20 * 60_000);
  assert.equal(code(() => d.execute(buyer, "account.delete", { confirmEmail: "buyer@example.com" })), "forbidden", "stale session");
  d.db.prepare("UPDATE sessions SET created_at = created_at + ?").run(20 * 60_000);
  const r = d.execute(buyer, "account.delete", { confirmEmail: "Buyer@Example.com" }); assert.equal(r.deleted, true);
  const id = buyer.accountId;
  // generic sweep: no table (other than the audit log and the address-level mail suppression list) still refers to the account
  const refs = [];
  for (const { name } of d.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    if (["audit_log", "mail_suppressions", "rate_limits"].includes(name)) continue;
    for (const c of d.db.prepare(`PRAGMA table_info(${name})`).all()) {
      if (/(^|_)(account_id|owner_account_id|requester_account_id|recipient_account_id|blocked_account_id|created_by|set_by_account|account_a|account_b)$/.test(c.name) || c.name === "id" && name === "accounts") {
        const n = d.db.prepare(`SELECT COUNT(*) n FROM ${name} WHERE ${c.name} = ?`).get(id).n; if (n) refs.push(`${name}.${c.name}=${n}`);
      }
    }
  }
  assert.deepEqual(refs, []);
  assert.equal(d.db.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.equal(code(() => d.auth.authenticate(buyer.sessionToken)), "unauthenticated");
  assert.equal(verifyChain(d.db).ok, true); assert.ok(d.db.prepare("SELECT 1 FROM audit_log WHERE op = 'account.delete' AND owner_account_id = ?").get(id));
  // the other party is intact, loses only the thread with the deleted person, and the buyer's profile is gone
  assert.equal(d.execute(prov, "intro.list", {}).incoming.length + d.execute(prov, "intro.list", {}).introductions.length, 0);
  assert.equal(d.db.prepare("SELECT COUNT(*) n FROM profiles WHERE id = ?").get(pf.profileId).n, 1, "the other person's profile is untouched");
  assert.equal(d.db.prepare("SELECT COUNT(*) n FROM profiles WHERE id = ?").get(bp.profileId).n, 0);
});

test("a person can sign up again with the same email after deleting, as a brand-new account", async () => {
  const ctx = await world(); const { d, mailer, buyer } = ctx;
  d.execute(buyer, "account.delete", { confirmEmail: "buyer@example.com" });
  const again = await realMember(ctx, "buyer@example.com"); assert.notEqual(again.accountId, buyer.accountId);
  assert.equal(d.execute(d.auth.authenticate(again.sessionToken), "profile.mine", {}).profiles.length, 0);
});

test("deleting an account removes an organization it solely belongs to, and only detaches shared ones", async () => {
  const ctx = newDomain(); const { d } = ctx; const mk = async (e) => d.auth.authenticate((await realMember(ctx, e)).sessionToken);
  const a = await mk("a@example.com"), b = await mk("b@example.com"); const now = Date.now();
  const org = (id, by) => d.db.prepare("INSERT INTO organizations (id, name, created_by, created_at) VALUES (?,?,?,?)").run(id, id, by, now);
  const member = (o, acct) => d.db.prepare("INSERT INTO org_members (org_id, account_id, role, added_at) VALUES (?,?,?,?)").run(o, acct, "owner", now);
  org("org_solo", a.accountId); member("org_solo", a.accountId);
  org("org_shared", a.accountId); member("org_shared", a.accountId); member("org_shared", b.accountId);
  d.db.prepare("INSERT INTO org_invites (id, org_id, email_hmac, token_hash, role, expires_at) VALUES ('inv1','org_solo','h','t','member',?)").run(now + 1000);
  d.execute(a, "account.delete", { confirmEmail: "a@example.com" });
  assert.equal(d.db.prepare("SELECT COUNT(*) n FROM organizations WHERE id = 'org_solo'").get().n, 0);
  assert.equal(d.db.prepare("SELECT COUNT(*) n FROM org_invites").get().n, 0);
  const shared = d.db.prepare("SELECT created_by FROM organizations WHERE id = 'org_shared'").get(); assert.equal(shared.created_by, null);
  assert.equal(d.db.prepare("SELECT COUNT(*) n FROM org_members WHERE org_id = 'org_shared'").get().n, 1);
  assert.equal(d.db.prepare("PRAGMA foreign_key_check").all().length, 0);
});
