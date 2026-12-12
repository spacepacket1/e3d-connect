// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Data rights: export everything held about the signed-in person, and delete the account. Both are human-only.
// Deletion removes the account and everything that hangs off it in one transaction (it rolls back if any link is missed).
// Kept on purpose: audit entries (opaque ids and operation names only; they are hash-chained and cannot be edited without breaking
// the chain), and the address-level mail suppression list (so a bounced or complaining address is not mailed again).
const { E } = require("./errors");
const { appendAudit } = require("../lib/auditchain");

const FRESH_MS = 15 * 60_000;
const marks = (a) => a.map(() => "?").join(",") || "NULL";

function createAccountData({ db, clock }) {
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const parse = (s) => { try { return JSON.parse(s); } catch { return s; } };

  function exportAccount(p) {
    const id = p.accountId;
    const acct = db.prepare("SELECT id, email, created_at FROM accounts WHERE id = ?").get(id);
    const profiles = all("SELECT * FROM profiles WHERE account_id = ? OR org_id IN (SELECT org_id FROM org_members WHERE account_id = ?)", id, id);
    const pids = profiles.map((x) => x.id);
    const photos = all(`SELECT profile_id, mime, width, height, bytes FROM profile_photos WHERE profile_id IN (${marks(pids)})`, ...pids)
      .map((r) => ({ profileId: r.profile_id, mime: r.mime, width: r.width, height: r.height, dataBase64: Buffer.from(r.bytes).toString("base64") }));
    const sessions = all("SELECT id FROM search_sessions WHERE owner_account_id = ?", id).map((s) => s.id);
    return {
      exportedAt: clock.now(), format: "e3d-connect-export-v1",
      account: { accountId: acct.id, email: acct.email, createdAt: acct.created_at },
      contactPreferences: db.prepare("SELECT accepts_intros, max_pending, require_purpose_min FROM contact_prefs WHERE account_id = ?").get(id) || null,
      profiles: profiles.map((x) => ({ ...x, capabilities: all("SELECT * FROM capabilities WHERE profile_id = ?", x.id), evidence: all("SELECT * FROM evidence_refs WHERE profile_id = ?", x.id) })),
      photos,
      organizations: all("SELECT o.id, o.name, m.role FROM org_members m JOIN organizations o ON o.id = m.org_id WHERE m.account_id = ?", id),
      needs: all("SELECT * FROM needs WHERE owner_account_id = ?", id),
      searchSessions: sessions.map((sid) => ({ ...db.prepare("SELECT * FROM search_sessions WHERE id = ?").get(sid), turns: all("SELECT seq, actor, prompt, response, created_at FROM search_turns WHERE session_id = ? ORDER BY seq", sid).map((t) => ({ ...t, response: parse(t.response) })) })),
      introductions: {
        sent: all("SELECT id, to_profile_id, purpose, shared_fields, status, decline_reason, created_at, responded_at FROM intro_requests WHERE requester_account_id = ?", id),
        received: all("SELECT id, to_profile_id, purpose, shared_fields, status, decline_reason, created_at, responded_at FROM intro_requests WHERE recipient_account_id = ?", id),
        made: all("SELECT id, request_id, released, created_at FROM introductions WHERE account_a = ? OR account_b = ?", id, id).map((r) => ({ ...r, released: parse(r.released) }))
      },
      blockedAccounts: all("SELECT blocked_account_id, created_at FROM blocks WHERE account_id = ?", id),
      agentConnections: all("SELECT id, name, scopes, status, created_at, expires_at, revoked_at, last_used_at FROM agent_delegates WHERE owner_account_id = ?", id).map((d) => ({ ...d, scopes: parse(d.scopes) })),
      pilotConnection: all("SELECT key_hint, created_at, last_used_at FROM pilot_links WHERE account_id = ?", id),
      browserSessions: all("SELECT label, created_at, expires_at, revoked_at FROM sessions WHERE account_id = ?", id),
      passkeys: all("SELECT label, device_type, backed_up, created_at, last_used_at FROM passkeys WHERE account_id = ?", id),
      activityLog: all("SELECT ts, actor, delegate_id, op, target, outcome, detail FROM audit_log WHERE owner_account_id = ? ORDER BY id", id),
      note: "Passkey private keys never leave your devices and session tokens are stored only as hashes, so neither is included."
    };
  }

  function requireFresh(p) {
    const s = p.sessionId && db.prepare("SELECT created_at FROM sessions WHERE substr(token_hash,1,16) = ? AND account_id = ? AND revoked_at IS NULL").get(p.sessionId, p.accountId);
    if (!s || clock.now() - s.created_at > FRESH_MS) throw E.forbidden("For your security, sign out and sign in again, then delete your account.");
  }

  function deleteAccount(p, { confirmEmail }) {
    const id = p.accountId;
    const acct = db.prepare("SELECT email FROM accounts WHERE id = ?").get(id);
    if (!acct) throw E.notFound("account not found");
    if (String(confirmEmail || "").trim().toLowerCase() !== acct.email.toLowerCase()) throw E.invalid("type your account email address exactly to confirm");
    requireFresh(p);
    const counts = {};
    db.transaction(() => {
      const run = (key, sql, ...a) => { counts[key] = (counts[key] || 0) + db.prepare(sql).run(...a).changes; };
      // organizations where this person is the only member go with them; others just lose the member
      const soleOrgs = all("SELECT m.org_id FROM org_members m WHERE m.account_id = ? AND (SELECT COUNT(*) FROM org_members x WHERE x.org_id = m.org_id) = 1", id).map((r) => r.org_id);
      const pids = all(`SELECT id FROM profiles WHERE account_id = ? OR org_id IN (${marks(soleOrgs)})`, id, ...soleOrgs).map((r) => r.id);
      const rids = all(`SELECT id FROM intro_requests WHERE requester_account_id = ? OR recipient_account_id = ? OR to_profile_id IN (${marks(pids)})`, id, id, ...pids).map((r) => r.id);
      run("introductions", `DELETE FROM introductions WHERE request_id IN (${marks(rids)})`, ...rids);
      run("introRequests", `DELETE FROM intro_requests WHERE id IN (${marks(rids)})`, ...rids);
      const sids = all("SELECT id FROM search_sessions WHERE owner_account_id = ?", id).map((r) => r.id);
      run("searchTurns", `DELETE FROM search_turns WHERE session_id IN (${marks(sids)})`, ...sids);
      run("resultSets", `DELETE FROM result_sets WHERE session_id IN (${marks(sids)})`, ...sids);
      run("searchSessions", "DELETE FROM search_sessions WHERE owner_account_id = ?", id);
      run("needs", `DELETE FROM needs WHERE owner_account_id = ? OR org_id IN (${marks(soleOrgs)})`, id, ...soleOrgs);
      run("photos", `DELETE FROM profile_photos WHERE profile_id IN (${marks(pids)})`, ...pids);
      run("evidence", `DELETE FROM evidence_refs WHERE profile_id IN (${marks(pids)})`, ...pids);
      run("capabilities", `DELETE FROM capabilities WHERE profile_id IN (${marks(pids)})`, ...pids);
      run("profiles", `DELETE FROM profiles WHERE id IN (${marks(pids)})`, ...pids);
      run("orgInvites", `DELETE FROM org_invites WHERE org_id IN (${marks(soleOrgs)})`, ...soleOrgs);
      run("orgMembers", "DELETE FROM org_members WHERE account_id = ?", id);
      run("orgs", `DELETE FROM organizations WHERE id IN (${marks(soleOrgs)})`, ...soleOrgs);
      run("orgsDetached", "UPDATE organizations SET created_by = NULL WHERE created_by = ?", id);
      const dids = all("SELECT id FROM agent_delegates WHERE owner_account_id = ?", id).map((r) => r.id);
      run("oauthGrants", `DELETE FROM oauth_grants WHERE delegate_id IN (${marks(dids)})`, ...dids);
      run("queued", "DELETE FROM queued_actions WHERE owner_account_id = ?", id);
      run("delegates", "DELETE FROM agent_delegates WHERE owner_account_id = ?", id);
      run("blocks", "DELETE FROM blocks WHERE account_id = ? OR blocked_account_id = ?", id, id);
      run("prefs", "DELETE FROM contact_prefs WHERE account_id = ?", id);
      run("identityLinks", "DELETE FROM identity_links WHERE account_id = ?", id);
      run("passkeys", "DELETE FROM passkeys WHERE account_id = ?", id);
      run("oauthCodes", "DELETE FROM oauth_codes WHERE account_id = ?", id);
      run("challenges", "DELETE FROM webauthn_challenges WHERE account_id = ?", id);
      run("sessions", "DELETE FROM sessions WHERE account_id = ?", id);
      run("idempotency", "DELETE FROM idempotency_keys WHERE owner_account_id = ?", id);
      run("usage", "DELETE FROM usage_events WHERE owner_account_id = ?", id);
      run("pilotLink", "DELETE FROM pilot_links WHERE account_id = ?", id);
      run("introFeedback", "DELETE FROM intro_feedback WHERE account_id = ?", id);
      run("growthEvents", "DELETE FROM growth_events WHERE account_id = ?", id);
      run("reportsFiled", "UPDATE reports SET reporter_account_id = 'deleted' WHERE reporter_account_id = ?", id);
      run("account", "DELETE FROM accounts WHERE id = ?", id);
      appendAudit(db, { ts: clock.now(), owner: id, actor: "human", op: "account.delete", target: null, outcome: "ok", detail: null });
    })();
    return { deleted: true, removed: counts };
  }
  return { exportAccount, deleteAccount };
}
module.exports = { createAccountData };
