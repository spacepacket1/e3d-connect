// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Profiles, capabilities, evidence references, organizations and needs, with ownership and visibility enforced here
// (not in the UI or in prompts). Every read of another party's data goes through viewProfile()/visibleNeed().
const crypto = require("node:crypto");
const { newId, sha256, newToken } = require("../lib/ids");
const { normalizeEmail } = require("../lib/email");
const { E } = require("./errors");

const clip = (v, n) => (v == null ? null : String(v).trim().slice(0, n));
const json = (v) => JSON.stringify(v);
const parse = (s, d = []) => { try { return JSON.parse(s); } catch { return d; } };
const tagsOf = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map((t) => String(t).toLowerCase().trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
const isoDate = (v) => (v == null || v === "" ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(v)) ? String(v) : (() => { throw E.invalid("dates must be YYYY-MM-DD"); })());
const money = (v) => (v == null || v === "" ? null : Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) < 1e9 ? Math.round(Number(v)) : (() => { throw E.invalid("amount must be a non-negative number"); })());
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "profile";

function createProfiles({ db, clock }) {
  const now = () => clock.now();
  const acct = (id) => db.prepare("SELECT * FROM accounts WHERE id = ?").get(id);

  // ---- organizations -------------------------------------------------------------------------------------------
  function orgRole(accountId, orgId) {
    const r = db.prepare("SELECT role FROM org_members WHERE org_id = ? AND account_id = ?").get(orgId, accountId);
    return r ? r.role : null;
  }
  function createOrg(p, { name }) {
    const a = acct(p.accountId);
    const id = newId("org");
    db.transaction(() => {
      db.prepare("INSERT INTO organizations (id, name, kind, synthetic, created_by, created_at) VALUES (?,?,?,?,?,?)").run(id, clip(name, 120) || (() => { throw E.invalid("name required"); })(), "registered", a.synthetic, p.accountId, now());
      db.prepare("INSERT INTO org_members VALUES (?,?,?,?)").run(id, p.accountId, "owner", now());
    })();
    return { orgId: id };
  }
  // ADAPTED from an internal E3D service src/team-invites.js design: token shown once, only SHA-256 stored, email bound by HMAC, single use,
  // expiry; a wrong account holding the link gets the same generic failure and does not burn the token.
  function inviteToOrg(p, { orgId, email, role = "member" }, secret) {
    const r = orgRole(p.accountId, orgId);
    if (!["owner", "admin"].includes(r)) throw E.forbidden("only org owners/admins can invite");
    if (!["admin", "member"].includes(role)) throw E.invalid("role must be admin or member");
    const norm = normalizeEmail(email); if (!norm) throw E.invalid("valid email required");
    const token = newToken(); const id = newId("oinv");
    db.prepare("INSERT INTO org_invites (id, org_id, email_hmac, token_hash, role, expires_at) VALUES (?,?,?,?,?,?)")
      .run(id, orgId, crypto.createHmac("sha256", secret).update(norm).digest("hex"), sha256(token), role, now() + 3 * 24 * 3600_000);
    return { inviteId: id, token }; // delivered out-of-band to the invitee; never stored in plaintext
  }
  function acceptOrgInvite(p, { token }, secret) {
    const generic = () => E.invalid("invite invalid or expired");
    const inv = db.prepare("SELECT * FROM org_invites WHERE token_hash = ?").get(sha256(String(token || "")));
    if (!inv || inv.state !== "pending" || inv.expires_at <= now()) throw generic();
    const me = acct(p.accountId);
    if (crypto.createHmac("sha256", secret).update(me.email).digest("hex") !== inv.email_hmac) throw generic();
    db.transaction(() => {
      db.prepare("INSERT OR IGNORE INTO org_members VALUES (?,?,?,?)").run(inv.org_id, p.accountId, inv.role, now());
      db.prepare("UPDATE org_invites SET state = 'used', token_hash = 'x' WHERE id = ?").run(inv.id);
    })();
    return { orgId: inv.org_id, role: inv.role };
  }
  function listOrgs(p) {
    return db.prepare("SELECT o.id, o.name, o.kind, m.role FROM organizations o JOIN org_members m ON m.org_id = o.id WHERE m.account_id = ?").all(p.accountId);
  }

  // ---- profiles --------------------------------------------------------------------------------------------------
  function ownedProfile(p, { orgId } = {}) {
    if (orgId) {
      const role = orgRole(p.accountId, orgId);
      if (!["owner", "admin"].includes(role)) throw E.forbidden("only org owners/admins can edit the organization profile");
      return db.prepare("SELECT * FROM profiles WHERE org_id = ?").get(orgId) || null;
    }
    return db.prepare("SELECT * FROM profiles WHERE account_id = ? AND kind = 'person'").get(p.accountId) || null;
  }
  function upsertProfile(p, input) {
    if (input.profileId) return updateAgentProfile(p, input); // editing a specific profile id is only for sponsored agent profiles
    const a = acct(p.accountId);
    const orgId = input.orgId || null;
    const existing = ownedProfile(p, { orgId });
    const f = { display_name: clip(input.displayName, 120), headline: clip(input.headline, 200), summary: clip(input.summary, 4000), location: clip(input.location, 120), private_qualification: clip(input.privateQualification, 4000) };
    if (!existing) {
      if (!f.display_name) throw E.invalid("displayName required");
      const id = newId("pf");
      let slug = slugify(f.display_name), n = 1;
      while (db.prepare("SELECT 1 FROM profiles WHERE slug = ?").get(slug)) slug = `${slugify(f.display_name)}-${++n}`;
      db.prepare(`INSERT INTO profiles (id, kind, account_id, org_id, slug, display_name, headline, summary, location, private_qualification, synthetic, created_at, updated_at)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, orgId ? "organization" : "person", orgId ? null : p.accountId, orgId, slug, f.display_name, f.headline, f.summary, f.location, f.private_qualification, a.synthetic, now(), now());
      return { profileId: id, slug, revision: 1, published: false };
    }
    const sets = Object.entries(f).filter(([, v]) => v !== null || false);
    // Only fields present in the input change; explicit empty string clears.
    const provided = { display_name: input.displayName, headline: input.headline, summary: input.summary, location: input.location, private_qualification: input.privateQualification };
    const upd = Object.entries(provided).filter(([, v]) => v !== undefined);
    if (!upd.length) return { profileId: existing.id, slug: existing.slug, revision: existing.revision, published: !!existing.published };
    const lens = { display_name: 120, headline: 200, summary: 4000, location: 120, private_qualification: 4000 };
    const clipped = upd.map(([k, v]) => [k, clip(v, lens[k]) || (k === "display_name" ? existing.display_name : null)]);
    db.prepare(`UPDATE profiles SET ${clipped.map(([k]) => `${k} = ?`).join(", ")}, revision = revision + 1, updated_at = ? WHERE id = ?`).run(...clipped.map(([, v]) => v), now(), existing.id);
    if (/^member-[0-9a-f]{8}$/.test(existing.slug) && !existing.published && input.displayName) { // placeholder from "I can help": give it a real slug
      const base = slugify(clip(input.displayName, 120)); let slug = base, n = 1;
      while (db.prepare("SELECT 1 FROM profiles WHERE slug = ? AND id != ?").get(slug, existing.id)) slug = `${base}-${++n}`;
      db.prepare("UPDATE profiles SET slug = ? WHERE id = ?").run(slug, existing.id);
    }
    void sets;
    const row = db.prepare("SELECT slug, revision, published FROM profiles WHERE id = ?").get(existing.id);
    return { profileId: existing.id, slug: row.slug, revision: row.revision, published: !!row.published };
  }
  // ---- sponsored agent profiles -------------------------------------------------------------------------------------
  const MAX_AGENT_PROFILES = 3, AUTONOMY = ["human_reviewed", "supervised", "autonomous"];
  const sponsorPerson = (accountId) => db.prepare("SELECT * FROM profiles WHERE account_id = ? AND kind = 'person'").get(accountId) || null;
  // The sponsor (a signed-in human with a verified email) creates the listing and attests accountability. Agents cannot (humanOnly op).
  function createAgentProfile(p, input) {
    const a = acct(p.accountId);
    if (!sponsorPerson(p.accountId)) throw E.invalid("create your own profile first: an agent listing is sponsored by a real person with a profile");
    if (input.acceptSponsorship !== true) throw E.invalid("acceptSponsorship must be true: you are accountable for this agent's listing and every introduction it makes or receives");
    const name = clip(input.displayName, 120); if (!name) throw E.invalid("displayName required");
    const statement = clip(input.sponsorStatement, 600); if (!statement || statement.length < 20) throw E.invalid("sponsorStatement required (at least 20 characters): say in your own words what you are vouching for");
    const operator = clip(input.operator, 200); if (!operator) throw E.invalid("operator required: what runs this agent (model/vendor/runtime)");
    const autonomy = AUTONOMY.includes(input.autonomy) ? input.autonomy : "human_reviewed";
    if (db.prepare("SELECT COUNT(*) n FROM profiles WHERE account_id = ? AND kind = 'agent'").get(p.accountId).n >= MAX_AGENT_PROFILES) throw E.invalid(`at most ${MAX_AGENT_PROFILES} agent profiles per sponsor`);
    const id = newId("pf"); let slug = slugify(name), n = 1;
    while (db.prepare("SELECT 1 FROM profiles WHERE slug = ?").get(slug)) slug = `${slugify(name)}-${++n}`;
    db.prepare(`INSERT INTO profiles (id, kind, account_id, slug, display_name, headline, summary, location, agent_operator, agent_autonomy, sponsor_statement, sponsor_attested_at, synthetic, created_at, updated_at)
                VALUES (?, 'agent', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`).run(id, p.accountId, slug, name, clip(input.headline, 200), clip(input.summary, 4000), operator, autonomy, statement, now(), a.synthetic, now(), now());
    return { profileId: id, slug, kind: "agent", published: false };
  }
  function updateAgentProfile(p, input) {
    const pf = profileForEdit(p, input.profileId);
    if (pf.kind !== "agent") throw E.invalid("profileId must be an agent profile; edit your own profile without profileId");
    const sets = {}; const put = (col, v, n) => { if (v !== undefined) sets[col] = clip(v, n); };
    put("display_name", input.displayName, 120); put("headline", input.headline, 200); put("summary", input.summary, 4000); put("agent_operator", input.operator, 200);
    if (input.autonomy !== undefined) { if (!AUTONOMY.includes(input.autonomy)) throw E.invalid(`autonomy must be one of ${AUTONOMY.join(", ")}`); sets.agent_autonomy = input.autonomy; }
    if (sets.display_name === "" || sets.display_name === null) delete sets.display_name;
    const keys = Object.keys(sets);
    if (keys.length) db.prepare(`UPDATE profiles SET ${keys.map((k) => `${k} = ?`).join(", ")}, revision = revision + 1, updated_at = ? WHERE id = ?`).run(...keys.map((k) => sets[k]), now(), pf.id);
    const row = db.prepare("SELECT slug, revision, published FROM profiles WHERE id = ?").get(pf.id);
    return { profileId: pf.id, slug: row.slug, revision: row.revision, published: !!row.published };
  }
  function bump(profileId) { db.prepare("UPDATE profiles SET revision = revision + 1, updated_at = ? WHERE id = ?").run(now(), profileId); }
  function profileForEdit(p, profileId) {
    const pf = db.prepare("SELECT * FROM profiles WHERE id = ?").get(profileId);
    if (!pf) throw E.notFound("profile not found");
    const ok = pf.account_id === p.accountId || (pf.org_id && ["owner", "admin"].includes(orgRole(p.accountId, pf.org_id)));
    if (!ok) throw E.notFound("profile not found"); // not 403: do not confirm existence to non-owners
    return pf;
  }
  function setPublished(p, { profileId, published, publicWeb }) {
    const pf = profileForEdit(p, profileId);
    // New publications are members-only unless the owner also chooses the public web; republishing keeps the current audience.
    const web = !published ? 0 : publicWeb === undefined ? (pf.published ? pf.public_web : 0) : publicWeb ? 1 : 0;
    if (published) {
      const caps = db.prepare("SELECT COUNT(*) n FROM capabilities WHERE profile_id = ? AND visibility = 'public'").get(pf.id).n;
      if (!pf.headline || !caps) throw E.invalid("publishing requires a headline and at least one public capability");
      if (pf.kind === "agent") {
        if (!pf.agent_operator) throw E.invalid("an agent profile needs its operator declared before publishing");
        const sp = sponsorPerson(pf.account_id);
        if (!sp || !sp.published) throw E.invalid("publish your own profile first: an agent listing shows who sponsors it");
      }
    }
    db.prepare("UPDATE profiles SET published = ?, public_web = ?, published_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(published ? 1 : 0, web, published ? (pf.published ? pf.published_at : now()) : null, now(), pf.id);
    return { profileId: pf.id, published: !!published, publicWeb: !!web, slug: pf.slug, kind: pf.kind };
  }
  function addCapability(p, { profileId, title, description, tags, availableFrom, minEngagementUsd, visibility = "public" }) {
    const pf = profileForEdit(p, profileId);
    if (!clip(title, 160)) throw E.invalid("title required");
    if (!["public", "private"].includes(visibility)) throw E.invalid("visibility must be public or private");
    const id = newId("cap");
    db.prepare("INSERT INTO capabilities (id, profile_id, title, description, tags, available_from, min_engagement_usd, visibility, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, pf.id, clip(title, 160), clip(description, 2000), json(tagsOf(tags)), isoDate(availableFrom), money(minEngagementUsd), visibility, now());
    bump(pf.id);
    return { capabilityId: id };
  }
  function removeCapability(p, { capabilityId }) {
    const c = db.prepare("SELECT * FROM capabilities WHERE id = ?").get(capabilityId);
    if (!c) throw E.notFound("capability not found");
    profileForEdit(p, c.profile_id);
    db.transaction(() => { db.prepare("UPDATE evidence_refs SET capability_id = NULL WHERE capability_id = ?").run(c.id); db.prepare("DELETE FROM capabilities WHERE id = ?").run(c.id); bump(c.profile_id); })();
    return { removed: true };
  }
  // Evidence: only the lowest tier can be created through the API. Higher tiers need a recorded verifier (none exists in v1).
  function addEvidence(p, { profileId, capabilityId, kind = "link", title, summary, url, visibility = "public", tier }) {
    const pf = profileForEdit(p, profileId);
    if (tier && tier !== "self_reported") throw E.forbidden("evidence tiers above self_reported require a verifier; none is configured", "records are labelled self_reported");
    if (capabilityId && !db.prepare("SELECT 1 FROM capabilities WHERE id = ? AND profile_id = ?").get(capabilityId, pf.id)) throw E.invalid("capability does not belong to this profile");
    if (!clip(title, 200)) throw E.invalid("title required");
    if (url && !/^https:\/\/[^\s]+$/.test(url)) throw E.invalid("url must be https");
    if (!["public", "private"].includes(visibility)) throw E.invalid("visibility must be public or private");
    const id = newId("ev");
    db.prepare("INSERT INTO evidence_refs (id, profile_id, capability_id, kind, title, summary, url, tier, visibility, created_at) VALUES (?,?,?,?,?,?,?,'self_reported',?,?)")
      .run(id, pf.id, capabilityId || null, clip(kind, 40), clip(title, 200), clip(summary, 2000), url ? clip(url, 500) : null, visibility, now());
    bump(pf.id);
    return { evidenceId: id, tier: "self_reported" };
  }

  // ---- views (the ONLY paths that expose another party's profile data) -----------------------------------------------
  function isOwnerOf(pf, accountId) {
    return pf.account_id === accountId || (pf.org_id && orgRole(accountId, pf.org_id) != null);
  }
  // viewer: {accountId|null, synthetic:0|1, canPrivate:boolean}
  function visibleProfileRow(viewer, pf) {
    if (!pf) return null;
    if (viewer.accountId && isOwnerOf(pf, viewer.accountId)) return pf;
    if (!pf.published) return null;
    if (pf.kind === "agent") { const sp = sponsorPerson(pf.account_id); if (!sp || !sp.published) return null; } // unpublishing the sponsor takes their agents down
    if (!!pf.synthetic !== !!viewer.synthetic) return null; // synthetic fixtures and real members never see each other
    if (viewer.accountId && ownerAccountIds(pf).some((id) => blocked(id, viewer.accountId))) return null; // blocker is invisible to the blocked
    return pf;
  }
  function ownerAccountIds(pf) {
    if (pf.account_id) return [pf.account_id];
    return db.prepare("SELECT account_id FROM org_members WHERE org_id = ? AND role IN ('owner','admin')").all(pf.org_id).map((r) => r.account_id);
  }
  const blocked = (blockerId, blockedId) => !!db.prepare("SELECT 1 FROM blocks WHERE account_id = ? AND blocked_account_id = ?").get(blockerId, blockedId);

  function viewProfile(viewer, profileIdOrSlug) {
    const pf = db.prepare("SELECT * FROM profiles WHERE id = ? OR slug = ?").get(profileIdOrSlug, profileIdOrSlug);
    const row = visibleProfileRow(viewer, pf);
    if (!row) throw E.notFound("profile not found"); // uniform for missing / unpublished / hidden
    const owner = viewer.accountId && isOwnerOf(row, viewer.accountId);
    const seePrivate = owner && viewer.canPrivate;
    const caps = db.prepare("SELECT * FROM capabilities WHERE profile_id = ? ORDER BY created_at, id").all(row.id).filter((c) => c.visibility === "public" || seePrivate);
    const evs = db.prepare("SELECT * FROM evidence_refs WHERE profile_id = ? ORDER BY created_at, id").all(row.id).filter((e) => e.visibility === "public" || seePrivate);
    const org = row.org_id ? db.prepare("SELECT kind FROM organizations WHERE id = ?").get(row.org_id) : null;
    const ph = db.prepare("SELECT sha256 FROM profile_photos WHERE profile_id = ?").get(row.id);
    return {
      hasPhoto: !!ph, photoUrl: ph && row.published ? `/photo/${row.slug}?v=${ph.sha256.slice(0, 12)}` : null, // draft photos are only previewable by the owner (profile.photo.get)
      id: row.id, kind: row.kind, slug: row.slug, displayName: row.display_name, headline: row.headline, summary: row.summary, location: row.location,
      membership: org && org.kind === "researched_external" ? "researched_external" : "registered_member",
      published: !!row.published, publicWeb: !!row.public_web, revision: row.revision, synthetic: !!row.synthetic,
      capabilities: caps.map((c) => ({ id: c.id, title: c.title, description: c.description, tags: parse(c.tags), availableFrom: c.available_from, minEngagementUsd: c.min_engagement_usd, visibility: seePrivate ? c.visibility : undefined })),
      evidence: evs.map((e) => ({ id: e.id, capabilityId: e.capability_id, kind: e.kind, title: e.title, summary: e.summary, url: e.url, tier: e.tier, verifiedBy: e.verified_by, visibility: seePrivate ? e.visibility : undefined })),
      ...(row.kind === "agent" ? (() => { const sp = sponsorPerson(row.account_id); return { agent: { operator: row.agent_operator, autonomy: row.agent_autonomy, sponsorStatement: row.sponsor_statement, sponsorAttestedAt: row.sponsor_attested_at, sponsor: sp ? { name: sp.display_name, slug: sp.published ? sp.slug : null, photoUrl: sp.published && db.prepare("SELECT 1 FROM profile_photos WHERE profile_id = ?").get(sp.id) ? `/photo/${sp.slug}` : null } : null } }; })() : {}),
      ...(seePrivate ? { privateQualification: row.private_qualification } : {}),
      ...(owner ? { isOwner: true } : {})
    };
  }
  function myProfiles(p, canPrivate) {
    const rows = db.prepare("SELECT id FROM profiles WHERE account_id = ? UNION SELECT pr.id FROM profiles pr JOIN org_members m ON m.org_id = pr.org_id WHERE m.account_id = ?").all(p.accountId, p.accountId);
    const viewer = { accountId: p.accountId, synthetic: acct(p.accountId).synthetic, canPrivate };
    return rows.map((r) => viewProfile(viewer, r.id));
  }

  // ---- needs -------------------------------------------------------------------------------------------------------
  function upsertNeed(p, input) {
    const a = acct(p.accountId);
    if (input.orgId && !["owner", "admin", "member"].includes(orgRole(p.accountId, input.orgId))) throw E.forbidden("not a member of that organization");
    if (input.needId) {
      const n = db.prepare("SELECT * FROM needs WHERE id = ?").get(input.needId);
      if (!n || n.owner_account_id !== p.accountId) throw E.notFound("need not found");
      const m = { title: clip(input.title, 200) || n.title, description: input.description === undefined ? n.description : clip(input.description, 4000), tags: input.tags === undefined ? n.tags : json(tagsOf(input.tags)),
        budget: input.budgetMaxUsd === undefined ? n.budget_max_usd : money(input.budgetMaxUsd), by: input.neededBy === undefined ? n.needed_by : isoDate(input.neededBy) };
      db.prepare("UPDATE needs SET title=?, description=?, tags=?, budget_max_usd=?, needed_by=?, revision=revision+1, updated_at=? WHERE id=?").run(m.title, m.description, m.tags, m.budget, m.by, now(), n.id);
      return { needId: n.id, revision: n.revision + 1, status: n.status };
    }
    if (!clip(input.title, 200)) throw E.invalid("title required");
    const id = newId("need");
    db.prepare("INSERT INTO needs (id, owner_account_id, org_id, title, description, tags, budget_max_usd, needed_by, synthetic, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, p.accountId, input.orgId || null, clip(input.title, 200), clip(input.description, 4000), json(tagsOf(input.tags)), money(input.budgetMaxUsd), isoDate(input.neededBy), a.synthetic, now(), now());
    return { needId: id, revision: 1, status: "draft" };
  }
  function setNeedStatus(p, { needId, status }) {
    const n = db.prepare("SELECT * FROM needs WHERE id = ?").get(needId);
    if (!n || n.owner_account_id !== p.accountId) throw E.notFound("need not found");
    if (!["draft", "published", "closed"].includes(status)) throw E.invalid("bad status");
    db.prepare("UPDATE needs SET status = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(status, now(), n.id);
    return { needId: n.id, status };
  }
  const needView = (n, own) => ({ id: n.id, title: n.title, description: n.description, tags: parse(n.tags), budgetMaxUsd: n.budget_max_usd, neededBy: n.needed_by, status: n.status, revision: n.revision, synthetic: !!n.synthetic, ...(own ? { isOwner: true } : {}) });
  function listNeeds(p) { return db.prepare("SELECT * FROM needs WHERE owner_account_id = ? ORDER BY created_at, id").all(p.accountId).map((n) => needView(n, true)); }
  // A person profile row for an account, created UNPUBLISHED and invisible if missing. "I can help" on a need needs a profile row to
  // hang the request on; the placeholder never appears anywhere and is renamed (and re-slugged) when the member creates their profile.
  function ensureOwnerPerson(accountId) {
    const ex = db.prepare("SELECT * FROM profiles WHERE account_id = ? AND kind = 'person'").get(accountId);
    if (ex) return ex;
    const id = newId("pf"), a = acct(accountId), slug = `member-${crypto.randomBytes(4).toString("hex")}`;
    db.prepare("INSERT INTO profiles (id, kind, account_id, org_id, slug, display_name, synthetic, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, "person", accountId, null, slug, "A Connect member", a.synthetic, now(), now());
    return db.prepare("SELECT * FROM profiles WHERE id = ?").get(id);
  }
  // Read-only board of OTHER members' published needs: same visibility rules as viewNeed, newest first, plain filters, no ranking.
  function listBoard(viewer, { q, tag, budgetMax, limit = 20, offset = 0 } = {}) {
    const lim = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50), off = Math.max(parseInt(offset, 10) || 0, 0);
    const terms = String(q || "").toLowerCase().split(/\s+/).filter((w) => w.length >= 2).slice(0, 6), want = String(tag || "").toLowerCase().trim();
    const cap = budgetMax != null && budgetMax !== "" && Number.isFinite(Number(budgetMax)) ? Number(budgetMax) : null;
    const rows = db.prepare("SELECT * FROM needs WHERE status = 'published' AND synthetic = ? ORDER BY created_at DESC, id").all(viewer.synthetic ? 1 : 0);
    const out = [];
    for (const n of rows) {
      let v; try { v = viewNeed(viewer, n.id); } catch { continue; }
      if (v.isOwner) continue;
      if (want && !v.tags.some((t) => String(t).toLowerCase() === want)) continue;
      if (cap != null && v.budgetMaxUsd != null && v.budgetMaxUsd > cap) continue;
      if (terms.length) { const hay = `${v.title} ${v.description || ""} ${v.tags.join(" ")}`.toLowerCase(); if (!terms.every((w) => hay.includes(w))) continue; }
      const pp = db.prepare("SELECT * FROM profiles WHERE account_id = ? AND kind = 'person'").get(n.owner_account_id);
      const ownerName = pp && pp.published && visibleProfileRow(viewer, pp) ? pp.display_name : "A Connect member";
      out.push({ id: v.id, title: v.title, description: v.description, tags: v.tags, budgetMaxUsd: v.budgetMaxUsd, neededBy: v.neededBy, postedAt: n.created_at, postedBy: ownerName, ownerProfileSlug: pp && pp.published && visibleProfileRow(viewer, pp) ? pp.slug : null, label: "Declared by the poster; not verified" });
    }
    const tags = [...new Set(out.flatMap((x) => x.tags.map((t) => String(t).toLowerCase())))].sort().slice(0, 40);
    return { needs: out.slice(off, off + lim), total: out.length, offset: off, limit: lim, hasMore: off + lim < out.length, tags };
  }
  function viewNeed(viewer, needId) {
    const n = db.prepare("SELECT * FROM needs WHERE id = ?").get(needId);
    if (!n) throw E.notFound("need not found");
    if (viewer.accountId === n.owner_account_id) return needView(n, true);
    if (n.status !== "published" || !!n.synthetic !== !!viewer.synthetic || (viewer.accountId && blocked(n.owner_account_id, viewer.accountId))) throw E.notFound("need not found");
    return needView(n, false);
  }

  // ---- public capability page (shareable) ---------------------------------------------------------------------------
  // member: the caller is a signed-in member (used for photos shown inside the app); otherwise only the public web audience.
  function publicView(slug, { demo = false, member = false } = {}) {
    const pf = db.prepare("SELECT * FROM profiles WHERE slug = ?").get(slug);
    if (!pf || !pf.published || !(pf.public_web || member) || (pf.synthetic && !demo)) return null; // uniform 404 for anything not deliberately public
    return viewProfile({ accountId: null, synthetic: pf.synthetic, canPrivate: false }, pf.id);
  }

  return { createOrg, inviteToOrg, acceptOrgInvite, listOrgs, orgRole, upsertProfile, createAgentProfile, profileForEdit, setPublished, addCapability, removeCapability, addEvidence, viewProfile, myProfiles, visibleProfileRow, ownerAccountIds, isOwnerOf, blocked,
    upsertNeed, setNeedStatus, listNeeds, viewNeed, listBoard, ensureOwnerPerson, publicView, acct, parse };
}
module.exports = { createProfiles, tagsOf, parse };
