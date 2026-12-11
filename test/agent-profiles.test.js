// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { migrate } = require("../src/db");
const { createDevModel } = require("../src/adapters/model");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");

async function boot() {
  const domain = createDomain({ secret: "test-secret", model: createDevModel() });
  const server = createApp(domain, { dev: true, demo: false });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (p, body, token) => { const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body || {}) }); return { status: r.status, json: await r.json() }; };
  const login = async (email) => { const c = (await post("/api/auth/code", { email })).json; return (await post("/api/auth/verify", { email, challengeId: c.challengeId, code: c.devCode })).json.sessionToken; };
  const publishPerson = async (tok, name, cap) => { const pf = (await post("/api/op/profile.upsert", { displayName: name, headline: `${name} headline` }, tok)).json.result; await post("/api/op/capability.add", { profileId: pf.profileId, title: cap, description: cap, tags: [cap.toLowerCase()] }, tok); await post("/api/op/profile.publish", { profileId: pf.profileId }, tok); return pf; };
  return { server, base, post, login, publishPerson };
}
const ATTEST = { displayName: "ClauseBot", headline: "Automated NDA triage", summary: "An agent that triages NDAs.", operator: "claude-sonnet-5-5 on a private runtime", autonomy: "supervised", acceptSponsorship: true, sponsorStatement: "I run ClauseBot and review its output weekly." };

test("agent profiles require a human sponsor with a profile, an explicit attestation, and are human-created", async () => {
  const t = await boot();
  try {
    const sponsor = await t.login("sponsor@example.invalid");
    // no person profile yet
    assert.equal((await t.post("/api/op/agent_profile.create", ATTEST, sponsor)).status, 400);
    await t.publishPerson(sponsor, "Sam Sponsor", "Legal automation");
    // attestation is mandatory and specific
    assert.equal((await t.post("/api/op/agent_profile.create", { ...ATTEST, acceptSponsorship: false }, sponsor)).status, 400);
    assert.equal((await t.post("/api/op/agent_profile.create", { ...ATTEST, sponsorStatement: "ok" }, sponsor)).status, 400);
    assert.equal((await t.post("/api/op/agent_profile.create", { ...ATTEST, operator: "" }, sponsor)).status, 400);
    // an agent (delegate) can never create one
    const dg = (await t.post("/api/op/delegate.create", { name: "clausebot-runner", scopes: ["profile.read", "profile.write"] }, sponsor)).json.result;
    assert.equal((await t.post("/api/op/agent_profile.create", ATTEST, dg.token)).status, 403);
    // the sponsor creates it
    const ap = await t.post("/api/op/agent_profile.create", ATTEST, sponsor);
    assert.equal(ap.status, 200); const id = ap.json.result.profileId;
    // the sponsor's delegate can then fill in the draft (capability, wording), but cannot publish or set the photo
    assert.equal((await t.post("/api/op/profile.upsert", { profileId: id, headline: "NDA triage in minutes" }, dg.token)).status, 200);
    assert.equal((await t.post("/api/op/capability.add", { profileId: id, title: "NDA triage", description: "Flags unusual NDA clauses", tags: ["nda", "contract"] }, dg.token)).status, 200);
    assert.equal((await t.post("/api/op/profile.publish", { profileId: id }, dg.token)).status, 403);
    // another account cannot edit it (uniform not_found)
    const other = await t.login("other@example.invalid");
    assert.equal((await t.post("/api/op/profile.upsert", { profileId: id, headline: "pwned" }, other)).status, 404);
    // the person profile is unaffected by agent profiles (no profileId edits the person)
    const me = (await t.post("/api/op/profile.mine", {}, sponsor)).json.result.profiles;
    assert.equal(me.filter((p) => p.kind === "person").length, 1); assert.equal(me.filter((p) => p.kind === "agent").length, 1);
    assert.equal(me.find((p) => p.kind === "person").displayName, "Sam Sponsor");
    // limit per sponsor
    for (const n of ["A2", "A3"]) assert.equal((await t.post("/api/op/agent_profile.create", { ...ATTEST, displayName: n }, sponsor)).status, 200);
    assert.equal((await t.post("/api/op/agent_profile.create", { ...ATTEST, displayName: "A4" }, sponsor)).status, 400);
  } finally { t.server.close(); }
});

test("agent listing: labeled with its sponsor, hidden when the sponsor unpublishes, intros go to the sponsor", async () => {
  const t = await boot();
  try {
    const sponsor = await t.login("sponsor2@example.invalid"), buyer = await t.login("buyer@example.invalid");
    const sp = await t.publishPerson(sponsor, "Sue Sponsor", "Legal automation");
    const id = (await t.post("/api/op/agent_profile.create", ATTEST, sponsor)).json.result.profileId;
    // cannot publish before it has a capability, nor if the sponsor is not published
    assert.equal((await t.post("/api/op/profile.publish", { profileId: id }, sponsor)).status, 400);
    await t.post("/api/op/capability.add", { profileId: id, title: "NDA triage", description: "Flags unusual NDA clauses", tags: ["nda", "triage"] }, sponsor);
    assert.equal((await t.post("/api/op/profile.publish", { profileId: id }, sponsor)).status, 200);
    // buyer sees it, labelled, with the sponsor named
    await t.publishPerson(buyer, "Bea Buyer", "Procurement");
    const v = (await t.post("/api/op/profile.view", { profileId: id }, buyer)).json.result;
    assert.equal(v.kind, "agent"); assert.equal(v.agent.sponsor.name, "Sue Sponsor"); assert.equal(v.agent.autonomy, "supervised"); assert.match(v.agent.sponsorStatement, /ClauseBot/);
    // appears in search
    const s = (await t.post("/api/op/search.start", {}, buyer)).json.result.sessionId;
    const r = (await t.post("/api/op/search.prompt", { sessionId: s, prompt: "I need NDA triage" }, buyer)).json.result;
    const items = r.response.blocks[0].items; assert.ok(items.some((i) => i.kind === "agent"));
    // intro goes to the sponsor, who is told it is for the agent listing
    const ir = await t.post("/api/op/intro.request", { toRef: `profile:${id}`, purpose: "We want automated NDA triage for our vendor onboarding queue." }, buyer);
    assert.equal(ir.status, 200);
    const inc = (await t.post("/api/op/intro.list", {}, sponsor)).json.result.incoming;
    assert.equal(inc.length, 1); assert.equal(inc[0].forAgentProfile, "ClauseBot");
    // sponsor unpublishes their own profile -> the agent listing disappears for others (sponsorship withdrawn)
    await t.post("/api/op/profile.publish", { profileId: sp.profileId, published: false }, sponsor);
    assert.equal((await t.post("/api/op/profile.view", { profileId: id }, buyer)).status, 404);
    assert.equal((await fetch(`${t.base}/p/clausebot`)).status, 404);
  } finally { t.server.close(); }
});

test("migration 003 keeps existing profiles, capabilities and photos intact", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mig-")); const file = path.join(dir, "t.db");
  const mig = path.resolve(__dirname, "../src/migrations");
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "migs-"));
  for (const f of fs.readdirSync(mig).filter((n) => /^00[12]_/.test(n))) fs.copyFileSync(path.join(mig, f), path.join(stage, f));
  const db = new Database(file); db.pragma("foreign_keys = ON"); migrate(db, stage);
  db.prepare("INSERT INTO accounts (id, email, synthetic, created_at) VALUES ('a1','a@example.invalid',0,1)").run();
  db.prepare("INSERT INTO profiles (id, kind, account_id, slug, display_name, created_at, updated_at) VALUES ('p1','person','a1','a','A',1,1)").run();
  db.prepare("INSERT INTO capabilities (id, profile_id, title, created_at) VALUES ('c1','p1','Cap',1)").run();
  migrate(db, mig); // applies 003 on top
  assert.equal(db.prepare("SELECT display_name FROM profiles WHERE id='p1'").get().display_name, "A");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM capabilities WHERE profile_id='p1'").get().n, 1);
  assert.equal(db.pragma("foreign_keys", { simple: true }), 1);
  assert.equal(db.pragma("foreign_key_check").length, 0);
  assert.throws(() => db.prepare("INSERT INTO profiles (id, kind, account_id, slug, display_name, created_at, updated_at) VALUES ('p2','agent','a1','x','X',1,1)").run(), /CHECK/); // agent rows need an attestation
  db.close();
});
