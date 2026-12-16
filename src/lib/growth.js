// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// A tiny, documented event vocabulary derived from SUCCESSFUL server operations (never from client clicks). Events carry no prompts,
// contact details, tokens or assistant context: just a type, a time, the internal account id and who acted. Kept apart from the
// security audit log. Synthetic accounts are flagged so reports can exclude them.
//   profile_published, agent_listing_published, need_published, connection_authorized, first_successful_agent_operation,
//   search_completed, intro_requested, intro_accepted, useful_conversation_reported, second_opinion_run, digest_sent
function createGrowth({ db, clock }) {
  const acct = db.prepare("SELECT synthetic FROM accounts WHERE id = ?");
  const insert = db.prepare("INSERT INTO growth_events (ts, type, account_id, actor, synthetic) VALUES (?,?,?,?,?)");
  const hasAgentEvent = db.prepare("SELECT 1 FROM growth_events WHERE account_id = ? AND type = 'first_successful_agent_operation'");
  function emit(type, p) { const a = acct.get(p.accountId); if (a) insert.run(clock.now(), type, p.accountId, p.actor, a.synthetic ? 1 : 0); }
  function record(p, op, input, res) {
    if (op === "profile.publish" && res && res.published) emit(res.kind === "agent" || (input && input.kind === "agent") ? "agent_listing_published" : "profile_published", p);
    else if (op === "need.publish") emit("need_published", p);
    else if (op === "delegate.create") emit("connection_authorized", p);
    else if (op === "search.prompt") emit("search_completed", p);
    else if (op === "intro.request") emit("intro_requested", p);
    else if (op === "intro.feedback" && res && res.useful) emit("useful_conversation_reported", p);
    else if (op === "intro.respond" && res && res.status === "accepted") emit("intro_accepted", p);
    if (p.actor === "agent" && !hasAgentEvent.get(p.accountId)) emit("first_successful_agent_operation", p);
  }
  return { record, emit };
}

// Aggregate report over REAL (non-synthetic) accounts. Definitions follow the growth brief; small samples are directional.
function summary(db, { sinceMs = 0 } = {}) {
  const WEEK = 7 * 86_400_000;
  const real = db.prepare("SELECT id, created_at FROM accounts WHERE synthetic = 0 AND created_at >= ?").all(sinceMs);
  const ev = db.prepare("SELECT type, COUNT(*) events, COUNT(DISTINCT account_id) accounts FROM growth_events WHERE synthetic = 0 AND ts >= ? GROUP BY type ORDER BY type").all(sinceMs);
  const firstOf = db.prepare("SELECT MIN(ts) t FROM growth_events WHERE account_id = ? AND type = ?");
  let profileAct = 0, needAct = 0, agentAct = 0;
  for (const a of real) {
    const pp = firstOf.get(a.id, "profile_published").t, np = firstOf.get(a.id, "need_published").t, ag = firstOf.get(a.id, "first_successful_agent_operation").t;
    if (pp && pp - a.created_at <= WEEK && db.prepare("SELECT 1 FROM capabilities c JOIN profiles p ON p.id = c.profile_id WHERE p.account_id = ?").get(a.id)) profileAct++;
    if (np && np - a.created_at <= WEEK) needAct++;
    if (ag) agentAct++;
  }
  const weeks = db.prepare("SELECT account_id, COUNT(DISTINCT CAST(ts / ? AS INTEGER)) w FROM growth_events WHERE synthetic = 0 AND type IN ('search_completed','intro_requested','intro_accepted') GROUP BY account_id").all(WEEK);
  return {
    realAccounts: real.length, events: ev,
    activation: { profileWithin7d: profileAct, demandWithin7d: needAct, agentConnectedAndWorking: agentAct },
    repeatUse: { accountsWithMeaningfulOpsInTwoOrMoreWeeks: weeks.filter((r) => r.w >= 2).length },
    usefulConversations: db.prepare("SELECT COUNT(*) n FROM intro_feedback f JOIN accounts a ON a.id = f.account_id WHERE a.synthetic = 0 AND f.useful = 1").get().n,
    openReports: db.prepare("SELECT COUNT(*) n FROM reports WHERE status = 'open'").get().n,
    note: "Accepted introductions are not proof of a useful conversation; copied links are not shares; listings are not unique humans or active agents."
  };
}
module.exports = { createGrowth, summary };
