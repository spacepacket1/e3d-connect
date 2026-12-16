// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// "Why you two": a short, deterministic explanation built only from declared text both sides can already see (published profile
// capabilities and published needs). No model call, so nothing can be invented. If nothing matches, it says so plainly.
const { matchTerms } = require("../lib/terms");
const { keywordsOf } = require("./matches");
const { parse } = require("./profiles");

const clip = (s, n = 120) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

function createWhy({ db }) {
  const publicCaps = (accountId) => db.prepare("SELECT c.* FROM capabilities c JOIN profiles pr ON pr.id = c.profile_id WHERE pr.account_id = ? AND pr.published = 1 AND pr.kind = 'person' AND c.visibility = 'public' ORDER BY c.created_at, c.id").all(accountId);
  const capsOfProfile = (profileId) => db.prepare("SELECT * FROM capabilities WHERE profile_id = ? AND visibility = 'public' ORDER BY created_at, id").all(profileId);
  const publishedNeeds = (accountId) => db.prepare("SELECT * FROM needs WHERE owner_account_id = ? AND status = 'published' ORDER BY updated_at DESC, id").all(accountId);
  const evidenceCount = (capId) => db.prepare("SELECT COUNT(*) n FROM evidence_refs WHERE capability_id = ? AND visibility = 'public'").get(capId).n;
  const capText = (c) => `${c.title} ${c.description || ""} ${parse(c.tags, []).join(" ")}`;

  // best (capability, need) pair by number of shared terms
  function best(caps, needs) {
    let top = null;
    for (const n of needs) {
      const kws = keywordsOf(n.title, parse(n.tags, []));
      for (const c of caps) { const hit = matchTerms(kws, capText(c)); if (hit.length && (!top || hit.length > top.hit.length)) top = { c, n, hit }; }
    }
    return top;
  }
  const evidenceNote = (c) => { const k = evidenceCount(c.id); return k ? `, citing ${k} evidence item${k === 1 ? "" : "s"} (self-reported)` : ", with no evidence cited"; };

  // requesterId asks recipientId. Exactly one of targetNeed / targetProfile is the thing they asked about.
  function snapshot({ requesterId, recipientId, targetNeed, targetProfile }) {
    const points = [];
    if (targetNeed) {
      const t = best(publicCaps(requesterId), [targetNeed]);
      if (t) points.push(`Their declared capability “${clip(t.c.title)}”${evidenceNote(t.c)} matches your need “${clip(t.n.title)}” on: ${t.hit.join(", ")}.`);
    } else if (targetProfile) {
      const a = best(capsOfProfile(targetProfile.id), publishedNeeds(requesterId));
      if (a) points.push(`Their published need “${clip(a.n.title)}” matches your declared capability “${clip(a.c.title)}” on: ${a.hit.join(", ")}.`);
    }
    return { v: 1, basis: "declared", matched: points.length > 0, points };
  }
  return { snapshot };
}
module.exports = { createWhy };
