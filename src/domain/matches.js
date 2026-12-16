// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// New possible matches for one member, built on the SAME retrieval as search (search.retrieveProviders / retrieveNeeds), so
// visibility, blocks and the synthetic/real separation are enforced exactly as in a search. No ranking beyond search's, no scores
// exposed, no contact details. Matches come from declared text only; they are leads, not endorsements.
const { parse } = require("./profiles");

const DAY = 86_400_000;
const STOP = new Set("the and for with that this from your you our are was were will can need needs needed want looking help who has have not but all any one new get use using into over more than their them they its out how what when where which would should could about also each other such only just".split(" "));
const MAX_KEYWORDS = 10, MAX_PER_ITEM = 5, MAX_ITEMS = 10;

const lc = (s) => String(s || "").toLowerCase();
function keywordsOf(title, tags) {
  const out = [];
  const add = (w) => { w = lc(w).replace(/[^a-z0-9+#]+/g, ""); if (w.length > 2 && !STOP.has(w) && !out.includes(w)) out.push(w); };
  for (const t of tags || []) lc(t).split(/[\s/,-]+/).forEach(add);
  String(title || "").split(/\s+/).forEach(add);
  return out.slice(0, MAX_KEYWORDS);
}
function toMs(v, fallback) {
  if (v == null || v === "") return fallback;
  const n = Number(v); if (Number.isFinite(n) && n > 0) return n;
  const d = Date.parse(String(v)); return Number.isNaN(d) ? fallback : d;
}

function createMatches({ db, clock, profiles, search, limiter }) {
  // When did this result become visible? Profiles: when published. Needs: last edit (an edited need can resurface).
  function stamp(it) {
    const { kind, id } = search.parseRef(it.ref);
    const row = kind === "profile" ? db.prepare("SELECT published_at t, updated_at u FROM profiles WHERE id = ?").get(id) : db.prepare("SELECT updated_at u FROM needs WHERE id = ?").get(id);
    return row ? (row.t || row.u || 0) : 0;
  }
  // Never suggest someone the member has blocked (search hides a blocker from the blocked; this covers the other direction).
  function iBlocked(p, it) {
    const { kind, id } = search.parseRef(it.ref);
    const owners = kind === "profile" ? profiles.ownerAccountIds(db.prepare("SELECT * FROM profiles WHERE id = ?").get(id)) : [db.prepare("SELECT owner_account_id o FROM needs WHERE id = ?").get(id).o];
    return owners.some((o) => profiles.blocked(p.accountId, o));
  }
  const slim = (it, at) => ({ ref: it.ref, kind: it.kind, name: it.name, headline: it.headline || null, reasons: it.reasons.map((r) => ({ text: r.text, basis: r.basis })), unknowns: it.unknowns, visibleSince: at });

  function list(p, input = {}, opts = {}) {
    if (limiter && !opts.noLimit) { const lim = limiter.take("search_account", p.accountId); if (!lim.ok) { const { E } = require("./errors"); throw E.rateLimited(lim.retryAfterMs, "search rate limit reached"); } }
    const now = clock.now();
    const since = toMs(input.since, now - 14 * DAY);
    const limit = Math.max(1, Math.min(MAX_ITEMS, Number(input.limit) || MAX_ITEMS));

    const forNeeds = [];
    for (const n of db.prepare("SELECT * FROM needs WHERE owner_account_id = ? AND status = 'published' ORDER BY updated_at DESC").all(p.accountId)) {
      const kws = keywordsOf(n.title, parse(n.tags, []));
      if (!kws.length) continue;
      const found = search.retrieveProviders(p, { keywords: kws, budgetMaxUsd: n.budget_max_usd == null ? undefined : n.budget_max_usd })
        .filter((it) => it.reasons.some((r) => r.ref && r.ref.startsWith("capability:")))   // a declared capability must match, not just profile text
        .filter((it) => !iBlocked(p, it)).map((it) => ({ it, at: stamp(it) })).filter((x) => x.at >= since)
        .slice(0, MAX_PER_ITEM).map((x) => slim(x.it, x.at));
      if (found.length) forNeeds.push({ need: { id: n.id, title: n.title }, matches: found });
    }

    const forCapabilities = [];
    const mine = db.prepare("SELECT c.id, c.title, c.tags, c.profile_id FROM capabilities c JOIN profiles pr ON pr.id = c.profile_id WHERE pr.account_id = ? AND pr.published = 1 AND c.visibility = 'public' ORDER BY c.created_at").all(p.accountId);
    for (const c of mine) {
      const kws = keywordsOf(c.title, parse(c.tags, []));
      if (!kws.length) continue;
      const found = search.retrieveNeeds(p, { keywords: kws })
        .filter((it) => !iBlocked(p, it)).map((it) => ({ it, at: stamp(it) })).filter((x) => x.at >= since)
        .slice(0, MAX_PER_ITEM).map((x) => slim(x.it, x.at));
      if (found.length) forCapabilities.push({ capability: { id: c.id, title: c.title, profileId: c.profile_id }, needs: found });
    }

    return {
      forNeeds: forNeeds.slice(0, limit), forCapabilities: forCapabilities.slice(0, limit), since, cursor: now,
      notice: "Possible matches from declared text only. Everything is self-reported and unverified; treat each as a lead to look into. No contact details are shown; use an introduction request."
    };
  }
  return { list };
}
module.exports = { createMatches, keywordsOf };
