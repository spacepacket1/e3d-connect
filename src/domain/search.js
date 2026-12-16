// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Search sessions: structured criteria and stable result references are stored SEPARATELY from conversation text.
//  - criteria (JSON, versioned): keywords, budgetMaxUsd, availableBy
//  - result_sets: what the user actually saw (rank → stable ref + revision at that time)
//  - turns: prompt, validated interpretation, response blocks
// "the first two" always resolves against the last result set the person was shown.
// Authorization runs inside retrieval (visibility filtering in SQL/row checks) BEFORE any ranking or text generation.
const { newId } = require("../lib/ids");
const { E } = require("./errors");
const { parse } = require("./profiles");

const INTENTS = new Set(["search", "refine", "explain", "compare", "evidence", "select", "deselect", "clarify"]);
const MAX_SHOWN = 8;
const lc = (s) => String(s || "").toLowerCase();
const words = (s) => lc(s).replace(/[^a-z0-9+#]+/g, " ").split(" ").filter((w) => w.length > 2);
const stem = (w) => w.replace(/(ing|ed|es|s)$/, "");

function createSearch({ db, clock, profiles, model, limiter, recordUsage }) {
  const now = () => clock.now();
  const ref = (kind, id) => `${kind}:${id}`;
  const parseRef = (r) => { const m = /^(profile|need):([A-Za-z0-9_]+)$/.exec(String(r || "")); if (!m) throw E.invalid("bad result reference"); return { kind: m[1], id: m[2] }; };

  function loadSession(p, sessionId) {
    const s = db.prepare("SELECT * FROM search_sessions WHERE id = ?").get(sessionId);
    if (!s || s.owner_account_id !== p.accountId) throw E.notFound("search session not found");
    return s;
  }
  const sessionView = (s) => ({ id: s.id, target: s.target, criteria: parse(s.criteria, {}), criteriaVersion: s.criteria_version, selected: parse(s.selected), lastResultSetId: s.last_result_set_id, needId: s.need_id });

  function startSession(p, { target = "providers", needId } = {}) {
    if (!["providers", "needs"].includes(target)) throw E.invalid("target must be providers or needs");
    if (needId) { const n = db.prepare("SELECT owner_account_id FROM needs WHERE id = ?").get(needId); if (!n || n.owner_account_id !== p.accountId) throw E.notFound("need not found"); }
    const id = newId("ss");
    db.prepare("INSERT INTO search_sessions (id, owner_account_id, created_by_delegate, target, criteria, need_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, p.accountId, p.delegateId || null, target, "{}", needId || null, now(), now());
    return { sessionId: id };
  }

  // ---- retrieval: visibility is enforced here, before scoring --------------------------------------------------------
  function viewerOf(p, canPrivate = false) { const a = profiles.acct(p.accountId); return { accountId: p.accountId, synthetic: a.synthetic, canPrivate }; }

  function matchTerms(kws, hay) {
    const set = new Set(words(hay).map(stem));
    return kws.filter((k) => set.has(stem(k)));
  }

  function retrieveProviders(p, criteria) {
    const viewer = viewerOf(p);
    const kws = (criteria.keywords || []).map(lc);
    const rows = db.prepare("SELECT * FROM profiles WHERE published = 1 AND synthetic = ?").all(viewer.synthetic);
    const items = [];
    for (const pf of rows) {
      if (profiles.isOwnerOf(pf, p.accountId)) continue;             // never recommend yourself
      if (!profiles.visibleProfileRow(viewer, pf)) continue;          // blocks etc.
      const view = profiles.viewProfile(viewer, pf.id);               // public fields only
      const reasons = [], unknowns = [], evidenceIds = new Set();
      let score = 0, bestCap = null;
      const head = matchTerms(kws, `${view.headline} ${view.summary}`);
      if (head.length) { score += head.length * 0.5; reasons.push({ text: `profile text mentions: ${head.join(", ")}`, basis: "declared" }); }
      for (const cap of view.capabilities) {
        const hit = matchTerms(kws, `${cap.title} ${cap.description} ${(cap.tags || []).join(" ")}`);
        if (!hit.length) continue;
        let s = hit.length * 2;
        const ev = view.evidence.filter((e) => e.capabilityId === cap.id);
        s += Math.min(ev.length, 3) * 0.75;
        if (!bestCap || s > bestCap.s) bestCap = { s, cap, hit, ev };
      }
      if (!bestCap && !head.length) continue;                         // honest no-match: no keyword evidence, not returned
      if (bestCap) {
        const { cap, hit, ev } = bestCap; score += bestCap.s;
        reasons.push({ text: `declares capability “${cap.title}” matching: ${hit.join(", ")}`, basis: "declared", ref: `capability:${cap.id}` });
        for (const e of ev) { evidenceIds.add(e.id); reasons.push({ text: `cites ${e.kind.replace("_", " ")} “${e.title}” (${e.tier.replace("_", "-")})`, basis: "evidence", ref: `evidence:${e.id}` }); }
        if (!ev.length) unknowns.push("no evidence cited for this capability (self-declared only)");
        // Constraints: declared values only; undeclared => unknown (never a silent pass or a silent fail).
        if (criteria.budgetMaxUsd != null) {
          if (cap.minEngagementUsd == null) unknowns.push("minimum engagement not declared (budget fit unknown)");
          else if (cap.minEngagementUsd > criteria.budgetMaxUsd) continue;
          else reasons.push({ text: `declared minimum engagement $${cap.minEngagementUsd} ≤ budget $${criteria.budgetMaxUsd}`, basis: "declared" });
        }
        if (criteria.availableBy) {
          if (!cap.availableFrom) unknowns.push("availability not declared");
          else if (cap.availableFrom > criteria.availableBy) continue;
          else reasons.push({ text: `declared available from ${cap.availableFrom} (needed by ${criteria.availableBy})`, basis: "declared" });
        }
      } else {
        // Profile-level match only: constraints cannot be checked at all.
        if (criteria.budgetMaxUsd != null) unknowns.push("minimum engagement not declared (budget fit unknown)");
        if (criteria.availableBy) unknowns.push("availability not declared");
        unknowns.push("no matching capability declared; matched on profile text only");
      }
      unknowns.push("no verified outcomes on record (v1 has no verifier)");
      items.push({ ref: ref("profile", pf.id), revision: pf.revision, name: view.displayName, headline: view.headline, photoUrl: view.photoUrl || null, kind: view.kind, sponsor: view.agent && view.agent.sponsor ? view.agent.sponsor.name : undefined, membership: view.membership, score: Math.round(score * 100) / 100, reasons, unknowns, evidenceIds: [...evidenceIds] });
    }
    items.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return items.slice(0, MAX_SHOWN).map((it, i) => ({ rank: i + 1, ...it }));
  }

  function retrieveNeeds(p, criteria) {
    const viewer = viewerOf(p);
    const kws = (criteria.keywords || []).map(lc);
    const mine = db.prepare("SELECT c.min_engagement_usd m FROM capabilities c JOIN profiles pr ON pr.id = c.profile_id WHERE pr.account_id = ? AND c.min_engagement_usd IS NOT NULL").all(p.accountId).map((r) => r.m);
    const myMin = mine.length ? Math.min(...mine) : null;
    const items = [];
    for (const n of db.prepare("SELECT * FROM needs WHERE status = 'published' AND synthetic = ?").all(viewer.synthetic)) {
      if (n.owner_account_id === p.accountId) continue;
      let v; try { v = profiles.viewNeed(viewer, n.id); } catch { continue; }
      const hit = matchTerms(kws, `${v.title} ${v.description} ${v.tags.join(" ")}`);
      if (!hit.length) continue;
      const reasons = [{ text: `need text matches: ${hit.join(", ")}`, basis: "declared" }], unknowns = ["need is self-described; no verification of the business"];
      if (v.budgetMaxUsd != null && myMin != null) { if (v.budgetMaxUsd < myMin) continue; reasons.push({ text: `stated budget $${v.budgetMaxUsd} ≥ your declared minimum $${myMin}`, basis: "declared" }); }
      else if (v.budgetMaxUsd == null) unknowns.push("budget not stated");
      items.push({ ref: ref("need", n.id), revision: n.revision, name: v.title, headline: v.description && v.description.slice(0, 120), kind: "need", score: hit.length * 2, reasons, unknowns, evidenceIds: [] });
    }
    items.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return items.slice(0, MAX_SHOWN).map((it, i) => ({ rank: i + 1, ...it }));
  }

  // ---- resolving references the person actually saw; stale / changed / vanished handling -------------------------------
  // status: ok | changed (revision differs: current version is used and the change is stated) | unavailable (deleted,
  // unpublished, blocked, or hidden — all indistinguishable, nothing about the record is returned)
  function resolveShown(p, resultSetId, ranks) {
    const rs = resultSetId && db.prepare("SELECT * FROM result_sets WHERE id = ?").get(resultSetId);
    if (!rs) return [];
    const items = parse(rs.items);
    const viewer = viewerOf(p);
    return ranks.map((r) => items.find((i) => i.rank === r)).filter(Boolean).map((it) => {
      const { kind, id } = parseRef(it.ref);
      try {
        const cur = kind === "profile" ? profiles.viewProfile(viewer, id) : profiles.viewNeed(viewer, id);
        const rev = cur.revision;
        return { rank: it.rank, ref: it.ref, shownRevision: it.revision, currentRevision: rev, status: rev === it.revision ? "ok" : "changed", current: cur, shown: it };
      } catch {
        return { rank: it.rank, ref: it.ref, shownRevision: it.revision, status: "unavailable", shown: { rank: it.rank, ref: it.ref, name: "(no longer available)" } };
      }
    });
  }
  const note = (r) => (r.status === "changed" ? ` [updated since shown: revision ${r.shownRevision} → ${r.currentRevision}; using the current version]` : "");

  function plainCaps(cur) { return (cur.capabilities || []).map((c) => c.title).join("; ") || "none declared"; }
  function compareBlock(rows) {
    const cols = rows.map((r) => r.current ? r.current.displayName || r.current.title : r.shown.name);
    const ok = rows.filter((r) => r.status !== "unavailable");
    const table = [
      ["Declared capabilities", ...rows.map((r) => (r.current ? plainCaps(r.current) : "unavailable"))],
      ["Min. engagement (declared)", ...rows.map((r) => (r.current ? (r.current.capabilities || []).map((c) => c.minEngagementUsd).filter((x) => x != null).sort((a, b) => a - b)[0] != null ? `$${(r.current.capabilities || []).map((c) => c.minEngagementUsd).filter((x) => x != null).sort((a, b) => a - b)[0]}` : "not declared" : "unavailable"))],
      ["Available from (declared)", ...rows.map((r) => (r.current ? (r.current.capabilities || []).map((c) => c.availableFrom).filter(Boolean).sort()[0] || "not declared" : "unavailable"))],
      ["Evidence cited (all self-reported)", ...rows.map((r) => (r.current ? `${(r.current.evidence || []).length} item(s)` : "unavailable"))],
      ["Why it matched", ...rows.map((r) => (r.shown.reasons ? r.shown.reasons.map((x) => x.text).join(" · ") : "—"))],
      ["Still unknown", ...rows.map((r) => (r.shown.unknowns ? r.shown.unknowns.join(" · ") : "—"))]
    ];
    return { cols, table, usable: ok.length };
  }

  // ---- the turn -----------------------------------------------------------------------------------------------------
  function validatePlan(plan, shownCount) {
    if (!plan || !INTENTS.has(plan.intent)) throw E.invalid("interpreter returned an unsupported intent");
    const cp = plan.criteriaPatch || {}; const out = {};
    if (cp.keywords) out.keywords = cp.keywords.map((k) => String(k).slice(0, 40)).slice(0, 12);
    if (cp.keywordsAdd) out.keywordsAdd = cp.keywordsAdd.map((k) => String(k).slice(0, 40)).slice(0, 12);
    if (cp.budgetMaxUsd != null) { if (!(Number(cp.budgetMaxUsd) >= 0 && Number(cp.budgetMaxUsd) < 1e9)) throw E.invalid("bad budget"); out.budgetMaxUsd = Math.round(Number(cp.budgetMaxUsd)); }
    if (cp.availableBy != null) { if (!/^\d{4}-\d{2}-\d{2}$/.test(cp.availableBy)) throw E.invalid("bad date"); out.availableBy = cp.availableBy; }
    const refs = (plan.refs || []).filter((r) => Number.isInteger(r) && r >= 1 && r <= shownCount);
    return { intent: plan.intent, criteriaPatch: out, refs, replace: !!plan.replace, clarify: plan.clarify ? String(plan.clarify).slice(0, 300) : undefined };
  }

  // What an interpreter is allowed to see: this session's criteria and the names of results the person was shown.
  function interpretContext(p, sessionId) {
    const s = loadSession(p, sessionId);
    const lastRs = s.last_result_set_id ? db.prepare("SELECT * FROM result_sets WHERE id = ?").get(s.last_result_set_id) : null;
    const shown = lastRs ? parse(lastRs.items) : [];
    return { shownCount: shown.length, shownNames: shown.map((i) => i.name), criteria: parse(s.criteria, {}), nowMs: now(), target: s.target };
  }
  // trusted: { plan, usage, adapter, limited } is supplied only by domain.executeAsync (never from client input).
  function runTurn(p, { sessionId, prompt }, trusted) {
    if (!(trusted && trusted.limited)) { const lim = limiter.take("search_account", p.accountId); if (!lim.ok) throw E.rateLimited(lim.retryAfterMs, "search rate limit reached"); }
    const t0 = Date.now();
    const s = loadSession(p, sessionId);
    const criteria = parse(s.criteria, {});
    const lastRs = s.last_result_set_id ? db.prepare("SELECT * FROM result_sets WHERE id = ?").get(s.last_result_set_id) : null;
    const shown = lastRs ? parse(lastRs.items) : [];
    const rawPlan = trusted && trusted.plan ? trusted.plan : model.interpret({ prompt: String(prompt || "").slice(0, 2000), ctx: { shownCount: shown.length, shownNames: shown.map((i) => i.name), criteria, nowMs: now(), target: s.target } });
    const plan = validatePlan(rawPlan, shown.length);
    let data = {}, blocks = [], resultSetId = lastRs ? lastRs.id : null, selected = parse(s.selected);
    const needsShown = ["explain", "compare", "evidence", "select", "deselect"].includes(plan.intent);
    let resolved = [];
    if (needsShown) {
      if (!shown.length) { plan.intent = "clarify"; plan.clarify = "There are no results in this search yet. Describe what you need first."; }
      else {
        const ranks = plan.refs.length ? plan.refs : (["select", "deselect"].includes(plan.intent) ? [] : shown.slice(0, 2).map((i) => i.rank));
        if (!ranks.length) { plan.intent = "clarify"; plan.clarify = "Which results do you mean? e.g. “the first two”."; }
        else resolved = resolveShown(p, s.last_result_set_id, ranks);
      }
    }

    if (plan.intent === "search" || plan.intent === "refine") {
      const patch = plan.criteriaPatch; let next = { ...criteria };
      if (plan.intent === "search" && plan.replace) next = { keywords: patch.keywords || [] , ...(patch.budgetMaxUsd != null ? { budgetMaxUsd: patch.budgetMaxUsd } : {}), ...(patch.availableBy ? { availableBy: patch.availableBy } : {}) };
      else {
        if (patch.keywordsAdd) next.keywords = [...new Set([...(next.keywords || []), ...patch.keywordsAdd])];
        if (patch.budgetMaxUsd != null) next.budgetMaxUsd = patch.budgetMaxUsd;
        if (patch.availableBy) next.availableBy = patch.availableBy;
      }
      if (!(next.keywords || []).length) { plan.intent = "clarify"; plan.clarify = "What should the provider be able to do? Describe the work in a sentence."; }
      else {
        const items = s.target === "needs" ? retrieveNeeds(p, next) : retrieveProviders(p, next);
        const seq = (db.prepare("SELECT COALESCE(MAX(seq),0) m FROM result_sets WHERE session_id = ?").get(s.id).m) + 1;
        resultSetId = newId("rs");
        db.prepare("INSERT INTO result_sets (id, session_id, seq, criteria_snapshot, items, created_at) VALUES (?,?,?,?,?,?)").run(resultSetId, s.id, seq, JSON.stringify(next), JSON.stringify(items), now());
        db.prepare("UPDATE search_sessions SET criteria = ?, criteria_version = criteria_version + 1, last_result_set_id = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(next), resultSetId, now(), s.id);
        data = { items, criteria: next, reasonNone: items.length ? undefined : "no published profile declares a matching capability within your constraints" };
        blocks.push({ type: "results", resultSetId, items });
      }
    } else if (plan.intent === "explain") {
      data.lines = resolved.map((r) => r.status === "unavailable" ? `#${r.rank}: no longer available.` : `#${r.rank} ${r.current.displayName || r.current.title}${note(r)}: ${r.shown.reasons.map((x) => `${x.text} [${x.basis}]`).join("; ")}. Unknown: ${r.shown.unknowns.join("; ")}.`);
      blocks.push({ type: "explanation", items: resolved.map((r) => ({ rank: r.rank, ref: r.ref, status: r.status, reasons: r.shown.reasons, unknowns: r.shown.unknowns })) });
    } else if (plan.intent === "compare") {
      const cmp = compareBlock(resolved);
      data.lines = [cmp.usable < 2 ? `Only ${cmp.usable} of the requested results is still available to compare.` : `Comparing ${cmp.cols.join(" vs ")} against your criteria${criteria.budgetMaxUsd != null ? ` (budget ≤ $${criteria.budgetMaxUsd})` : ""}.`, ...resolved.filter((r) => r.status === "changed").map((r) => `#${r.rank}${note(r)}`)];
      blocks.push({ type: "comparison", columns: cmp.cols, rows: cmp.table, refs: resolved.map((r) => ({ rank: r.rank, ref: r.ref, status: r.status })) });
    } else if (plan.intent === "evidence") {
      data.lines = resolved.flatMap((r) => r.status === "unavailable" ? [`#${r.rank}: no longer available.`] : [`#${r.rank} ${r.current.displayName || r.current.title}${note(r)}:`, ...((r.current.evidence || []).length ? r.current.evidence.map((e) => `  - ${e.title} (${e.kind}, tier: ${e.tier})${e.url ? ` ${e.url}` : ""}`) : ["  - no evidence cited"]), ...r.shown.unknowns.map((u) => `  ? ${u}`)]);
      blocks.push({ type: "evidence", items: resolved.map((r) => ({ rank: r.rank, ref: r.ref, status: r.status, evidence: r.current ? (r.current.evidence || []) : [], unknowns: r.shown.unknowns })) });
    } else if (plan.intent === "select" || plan.intent === "deselect") {
      const refsNow = resolved.filter((r) => r.status !== "unavailable").map((r) => r.ref);
      selected = plan.intent === "select" ? [...new Set([...selected, ...refsNow])] : selected.filter((x) => !refsNow.includes(x));
      db.prepare("UPDATE search_sessions SET selected = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(selected), now(), s.id);
      data.count = refsNow.length;
      blocks.push({ type: "selection", selected });
    }
    const out = model.render({ plan, data });
    const response = { text: out.text, blocks };
    const seq = (db.prepare("SELECT COALESCE(MAX(seq),0) m FROM search_turns WHERE session_id = ?").get(s.id).m) + 1;
    const turnId = newId("tn");
    db.prepare("INSERT INTO search_turns (id, session_id, seq, actor, delegate_id, prompt, interpretation, result_set_id, response, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(turnId, s.id, seq, p.actor, p.delegateId || null, String(prompt).slice(0, 2000), JSON.stringify(plan), resultSetId, JSON.stringify(response), now());
    const usage = trusted && trusted.usage ? trusted.usage : { platformModel: model.isModel, ...model.usageEstimate(prompt, out.text), source: "estimate" };
    recordUsage(p, "search.prompt", { ...usage, latencyMs: (trusted && trusted.latencyMs) || Date.now() - t0 });
    return { turnId, seq, intent: plan.intent, response, session: sessionView(db.prepare("SELECT * FROM search_sessions WHERE id = ?").get(s.id)), adapter: (trusted && trusted.adapter) || model.name };
  }

  function getSession(p, { sessionId }) {
    const s = loadSession(p, sessionId);
    const turns = db.prepare("SELECT seq, actor, delegate_id, prompt, interpretation, result_set_id, response, created_at FROM search_turns WHERE session_id = ? ORDER BY seq").all(s.id)
      .map((t) => ({ seq: t.seq, actor: t.actor, delegateId: t.delegate_id, prompt: t.prompt, interpretation: parse(t.interpretation, {}), resultSetId: t.result_set_id, response: parse(t.response, {}), at: t.created_at }));
    return { ...sessionView(s), turns };
  }
  function listSessions(p) { return db.prepare("SELECT * FROM search_sessions WHERE owner_account_id = ? ORDER BY created_at DESC, id").all(p.accountId).map(sessionView); }

  // Explicit selection by ref (UI checkbox), validated against what was shown.
  function setSelected(p, { sessionId, ref: r, selected }) {
    const s = loadSession(p, sessionId); parseRef(r);
    const rs = s.last_result_set_id && db.prepare("SELECT items FROM result_sets WHERE id = ?").get(s.last_result_set_id);
    if (!rs || !parse(rs.items).some((i) => i.ref === r)) throw E.invalid("that result was not shown in this search");
    let sel = parse(s.selected);
    sel = selected ? [...new Set([...sel, r])] : sel.filter((x) => x !== r);
    db.prepare("UPDATE search_sessions SET selected = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(sel), now(), s.id);
    return { selected: sel };
  }

  return { validatePlan, interpretContext, startSession, runTurn, getSession, listSessions, setSelected, resolveShown, parseRef, retrieveProviders, retrieveNeeds };
}
module.exports = { createSearch };
