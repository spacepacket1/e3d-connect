// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const { appendAudit } = require("../lib/auditchain");
// Introductions: request → recipient decision → (only on acceptance) release of agreed contact details.
// Mutual consent: nothing private is released on request. Declines, blocks and withdrawals are recorded.
// Owner-level quotas: adding delegates never resets them. Error detail is deliberately generic where it could leak
// a recipient's blocks/preferences (E.cannotSend).
const { newId } = require("../lib/ids");
const { buildToken } = require("../lib/hmac-token");
const { E } = require("./errors");
const { parse } = require("./profiles");

const COOLING_OFF_MS = 30 * 24 * 3600_000;
const SHARE_FIELDS = (needIds) => (f) => f === "email" || f === "profile" || (typeof f === "string" && f.startsWith("need:") && needIds.has(f.slice(5)));

function createIntros({ db, clock, profiles, limiter, mailer, secret, baseUrl }) {
  const why = require("./why").createWhy({ db });
  const now = () => clock.now();
  const acct = (id) => profiles.acct(id);
  const displayOf = (accountId) => {
    const pf = db.prepare("SELECT display_name FROM profiles WHERE account_id = ? AND kind = 'person'").get(accountId);
    return pf ? pf.display_name : acct(accountId).display_name || "A Connect member";
  };

  function request(p, { toRef, toNeedId, purpose, sharedFields = [], sessionId, needId }) {
    const me = acct(p.accountId);
    // Two ways to ask: to a published profile (toRef), or "I can help" on a published need (toNeedId, reaches the need's owner).
    let pf, recipients, recipient, targetNeed = null, viewer;
    if (toNeedId) {
      targetNeed = db.prepare("SELECT * FROM needs WHERE id = ?").get(String(toNeedId));
      // Missing, unpublished, closed, other-class (synthetic/real), your own, or from someone who blocked you: one uniform answer.
      if (!targetNeed || targetNeed.status !== "published" || !!targetNeed.synthetic !== !!me.synthetic || targetNeed.owner_account_id === p.accountId || profiles.blocked(targetNeed.owner_account_id, p.accountId)) throw E.notFound("need not found");
      recipient = targetNeed.owner_account_id; recipients = [recipient]; pf = profiles.ensureOwnerPerson(recipient);
    } else {
    const m = /^profile:([A-Za-z0-9_]+)$/.exec(String(toRef || ""));
    if (!m) throw E.invalid("toRef must be profile:<id> (or give toNeedId)");
    viewer = { accountId: p.accountId, synthetic: me.synthetic, canPrivate: false };
    pf = db.prepare("SELECT * FROM profiles WHERE id = ?").get(m[1]);
    const visible = profiles.visibleProfileRow(viewer, pf);
    // Missing, unpublished, hidden, other-class (synthetic/real), or a researched (non-member) organization: one uniform answer.
    const org = pf && pf.org_id ? db.prepare("SELECT kind FROM organizations WHERE id = ?").get(pf.org_id) : null;
    if (!visible || !pf.published || (org && org.kind !== "registered")) throw E.notFound("profile not found");
    recipients = profiles.ownerAccountIds(pf);
    recipient = recipients[0];
    if (!recipient) throw E.notFound("profile not found");
    if (recipient === p.accountId || recipients.includes(p.accountId)) throw E.invalid("you cannot request an introduction to yourself");
    }

    // Requester context: they must have published something for the recipient to evaluate.
    const myPublishedProfile = db.prepare("SELECT 1 FROM profiles WHERE account_id = ? AND published = 1 AND kind = 'person'").get(p.accountId);
    const myPublishedNeeds = db.prepare("SELECT id FROM needs WHERE owner_account_id = ? AND status = 'published'").all(p.accountId);
    if (!myPublishedProfile && !myPublishedNeeds.length) throw E.invalid("publish a profile or a business need first so the recipient can evaluate your request");
    const text = String(purpose || "").trim();
    if (text.length > 1000) throw E.invalid("purpose is limited to 1000 characters");
    const prefs = db.prepare("SELECT * FROM contact_prefs WHERE account_id = ?").get(recipient);
    if (text.length < Math.max(20, prefs ? prefs.require_purpose_min : 20)) throw E.invalid(`state a clear purpose (at least ${Math.max(20, prefs ? prefs.require_purpose_min : 20)} characters)`);
    const needIds = new Set(myPublishedNeeds.map((n) => n.id));
    const fields = [...new Set(sharedFields)];
    if (!fields.every(SHARE_FIELDS(needIds))) throw E.invalid("sharedFields may only contain: email, profile, need:<id of your published need>");

    if (profiles.blocked(recipient, p.accountId) || (prefs && !prefs.accepts_intros)) { audit(p.accountId, p, "intro.request", toRef, "denied", "recipient_unavailable"); throw E.cannotSend(); }
    const dupe = db.prepare("SELECT id FROM intro_requests WHERE requester_account_id = ? AND recipient_account_id = ? AND status = 'pending'").get(p.accountId, recipient);
    if (dupe) throw E.conflict("you already have a pending request to this recipient", "duplicate_pending");
    const recentDecline = db.prepare("SELECT 1 FROM intro_requests WHERE requester_account_id = ? AND recipient_account_id = ? AND status IN ('declined','blocked') AND responded_at > ?").get(p.accountId, recipient, now() - COOLING_OFF_MS);
    if (recentDecline) throw E.cannotSend();
    const pending = db.prepare("SELECT COUNT(*) n FROM intro_requests WHERE recipient_account_id = ? AND status = 'pending'").get(recipient).n;
    if (prefs && pending >= prefs.max_pending) throw E.cannotSend();
    // Quotas are per OWNER (the accountable party) whichever human or agent acts.
    let lim = limiter.take("intro_request_owner", p.accountId);
    if (!lim.ok) throw E.rateLimited(lim.retryAfterMs, "daily introduction-request limit reached for this account");
    lim = limiter.take("intro_request_recipient", recipient);
    if (!lim.ok) throw E.cannotSend();

    const matchSnap = why.snapshot({ requesterId: p.accountId, recipientId: recipient, targetNeed, targetProfile: targetNeed ? null : pf });
    const id = newId("ir");
    db.prepare(`INSERT INTO intro_requests (id, requester_account_id, requested_by_delegate, to_profile_id, recipient_account_id, session_id, need_id, purpose, shared_fields, status, created_at, match_json)
                VALUES (?,?,?,?,?,?,?,?,?,'pending',?,?)`).run(id, p.accountId, p.delegateId || null, pf.id, recipient, sessionId || null, (targetNeed ? targetNeed.id : needId) || null, text, JSON.stringify(fields), now(), JSON.stringify(matchSnap));
    const decline = buildToken(secret, id);
    const rcpt = acct(recipient);
    // Notice contains the purpose and which fields WOULD be shared; never the requester's contact details.
    mailer.send({ to: rcpt.email, kind: "intro_request", subject: "Someone would like an introduction on E3D-Connect",
      text: `${displayOf(p.accountId)}${p.actor === "agent" ? ` (through their connected assistant “${p.delegateName}”, acting for them)` : ""} asks for an introduction${targetNeed ? ` about your published need “${String(targetNeed.title).slice(0, 120)}” (they say they can help)` : ""}${pf.kind === "agent" ? ` to your AI agent listing “${pf.display_name}” (you are its sponsor and answer for it)` : ""}: “${text}”\n${matchSnap.matched ? `Why you were suggested (from declared text, self-reported, unverified): ${matchSnap.points.join(" ")}` : "No declared match was found between your profile or needs and theirs; the reason above is the requester's own."}\nIf you accept they would share: ${fields.join(", ") || "nothing beyond this message"}.\nReview: ${baseUrl}/#/introductions\nNo contact details are released unless you accept. Decline without logging in: ${baseUrl}/api/intro/decline?request=${id}&t=${decline}`, meta: { requestId: id } }).catch(() => {});
    return { requestId: id, status: "pending", requestedBy: p.actor === "agent" ? { agent: p.delegateName, onBehalfOf: p.accountId } : { human: p.accountId } };
  }

  function audit(owner, p, op, target, outcome, detail) {
    appendAudit(db, { ts: now(), owner, actor: p.actor, delegateId: p.delegateId, op, target, outcome, detail });
  }

  const view = (r, side) => {
    const base = { id: r.id, status: r.status, purpose: r.purpose, sharedFields: parse(r.shared_fields), createdAt: r.created_at, respondedAt: r.responded_at, declineReason: side === "requester" ? undefined : r.decline_reason,
      requestedByAgent: r.requested_by_delegate ? true : false,
      ...(() => { const n = r.need_id && db.prepare("SELECT id, title FROM needs WHERE id = ? AND owner_account_id = ?").get(r.need_id, r.recipient_account_id); return n ? { aboutNeed: { id: n.id, title: n.title } } : {}; })(),
      ...(r.requested_by_delegate ? { requestedByAgentName: (db.prepare("SELECT name FROM agent_delegates WHERE id = ?").get(r.requested_by_delegate) || {}).name || "connected assistant" } : {}) };
    const tp = db.prepare("SELECT kind, display_name FROM profiles WHERE id = ?").get(r.to_profile_id);
    const forAgent = tp && tp.kind === "agent" ? { forAgentProfile: tp.display_name } : {}; // the sponsor decides for their agent's listing
    if (side === "recipient") return { ...base, ...forAgent, whyMatched: (() => { const m = parse(r.match_json, null); return m ? { matched: !!m.matched, points: m.points || [], basis: "declared", note: "Built from declared text only; self-reported, not verified." } : null; })(), from: displayOf(r.requester_account_id), direction: "incoming" };
    return { ...base, to: db.prepare("SELECT display_name FROM profiles WHERE id = ?").get(r.to_profile_id).display_name, toRef: `profile:${r.to_profile_id}`, direction: "outgoing", ...(r.status === "declined" ? { declined: true } : {}) };
  };
  function list(p) {
    const out = db.prepare("SELECT * FROM intro_requests WHERE requester_account_id = ? ORDER BY created_at DESC, id").all(p.accountId).map((r) => view(r, "requester"));
    const inc = db.prepare("SELECT * FROM intro_requests WHERE recipient_account_id = ? ORDER BY created_at DESC, id").all(p.accountId).map((r) => view(r, "recipient"));
    const intros = db.prepare("SELECT i.*, r.requester_account_id, r.recipient_account_id FROM introductions i JOIN intro_requests r ON r.id = i.request_id WHERE i.account_a = ? OR i.account_b = ?").all(p.accountId, p.accountId)
      .map((i) => ({ introductionId: i.id, requestId: i.request_id, usefulConversation: (() => { const f = db.prepare("SELECT useful FROM intro_feedback WHERE request_id = ? AND account_id = ?").get(i.request_id, p.accountId); return f ? !!f.useful : null; })(), released: parse(i.released, {})[p.accountId] || {}, createdAt: i.created_at }));
    return { outgoing: out, incoming: inc, introductions: intros };
  }

  function respond(p, { requestId, decision, reason, shareEmail = false }) {
    const r = db.prepare("SELECT * FROM intro_requests WHERE id = ?").get(requestId);
    if (!r || r.recipient_account_id !== p.accountId) throw E.notFound("request not found");
    if (!["accept", "decline", "block"].includes(decision)) throw E.invalid("decision must be accept, decline or block");
    const target = { accept: "accepted", decline: "declined", block: "blocked" }[decision];
    if (r.status === target) return existing(r, p);                         // duplicate retry: same result, no second effect
    if (r.status !== "pending") throw E.conflict(`request is already ${r.status}`, "not_pending");
    if (decision === "accept") {
      const req = acct(r.requester_account_id), rec = acct(p.accountId);
      const fields = parse(r.shared_fields);
      const released = { [r.requester_account_id]: {}, [p.accountId]: {} };
      // To the recipient: only what the requester explicitly selected. To the requester: the recipient's email only if the recipient chose to share it.
      if (fields.includes("email")) released[p.accountId].contactEmail = req.email;
      if (fields.includes("profile")) { const pr = db.prepare("SELECT slug FROM profiles WHERE account_id = ? AND published = 1 AND kind = 'person'").get(r.requester_account_id); if (pr) released[p.accountId].profile = pr.slug; }
      for (const f of fields.filter((x) => x.startsWith("need:"))) released[p.accountId][f] = f.slice(5);
      if (shareEmail) released[r.requester_account_id].contactEmail = rec.email;
      const iid = newId("in");
      db.transaction(() => {
        db.prepare("UPDATE intro_requests SET status = 'accepted', responded_at = ? WHERE id = ?").run(now(), r.id);
        db.prepare("INSERT INTO introductions (id, request_id, account_a, account_b, released, created_at) VALUES (?,?,?,?,?,?)").run(iid, r.id, r.requester_account_id, p.accountId, JSON.stringify(released), now());
        audit(r.requester_account_id, { actor: "system" }, "intro.accepted", r.id, "ok", null);
      })();
      mailer.send({ to: req.email, kind: "intro_accepted", subject: "Your introduction request was accepted", text: `${displayOf(p.accountId)} accepted. ${shareEmail ? "They chose to share their email: see Introductions in Connect." : "They have not shared contact details yet; reply inside Connect."}`, meta: { requestId: r.id } }).catch(() => {});
      return { requestId: r.id, status: "accepted", introductionId: iid };
    }
    db.transaction(() => {
      db.prepare("UPDATE intro_requests SET status = ?, decline_reason = ?, responded_at = ? WHERE id = ?").run(target, reason ? String(reason).slice(0, 300) : null, now(), r.id);
      if (decision === "block") db.prepare("INSERT OR IGNORE INTO blocks VALUES (?,?,?)").run(p.accountId, r.requester_account_id, now());
    })();
    return { requestId: r.id, status: target };
  }
  function existing(r, p) { const i = db.prepare("SELECT id FROM introductions WHERE request_id = ?").get(r.id); return { requestId: r.id, status: r.status, ...(i ? { introductionId: i.id } : {}), duplicate: true }; }

  function feedback(p, { requestId, useful }) {
    const r = db.prepare("SELECT * FROM intro_requests WHERE id = ?").get(requestId);
    if (!r || (r.requester_account_id !== p.accountId && r.recipient_account_id !== p.accountId) || r.status !== "accepted") throw E.notFound("introduction not found");
    if (typeof useful !== "boolean") throw E.invalid("useful must be true or false");
    db.prepare("INSERT INTO intro_feedback (request_id, account_id, useful, created_at) VALUES (?,?,?,?) ON CONFLICT(request_id, account_id) DO UPDATE SET useful = excluded.useful, created_at = excluded.created_at").run(requestId, p.accountId, useful ? 1 : 0, now());
    return { requestId, useful };
  }

  function withdraw(p, { requestId }) {
    const r = db.prepare("SELECT * FROM intro_requests WHERE id = ?").get(requestId);
    if (!r || r.requester_account_id !== p.accountId) throw E.notFound("request not found");
    if (r.status === "withdrawn") return { requestId, status: "withdrawn", duplicate: true };
    if (r.status !== "pending") throw E.conflict(`request is already ${r.status}`, "not_pending");
    db.prepare("UPDATE intro_requests SET status = 'withdrawn', responded_at = ? WHERE id = ?").run(now(), r.id);
    return { requestId, status: "withdrawn" };
  }

  // Stateless one-click decline from the email link (HMAC token, no login).
  function declineByToken(requestId, token, verify) {
    if (!verify(secret, requestId, token)) throw E.notFound("link invalid");
    const r = db.prepare("SELECT * FROM intro_requests WHERE id = ?").get(requestId);
    if (!r) throw E.notFound("link invalid");
    if (r.status === "pending") db.prepare("UPDATE intro_requests SET status = 'declined', responded_at = ? WHERE id = ?").run(now(), r.id);
    return { status: db.prepare("SELECT status FROM intro_requests WHERE id = ?").get(r.id).status };
  }

  return { request, list, respond, withdraw, declineByToken, feedback };
}
module.exports = { createIntros };
