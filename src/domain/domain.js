// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// The ONE domain layer. The browser (HTTP) and external agents (MCP) both call execute(principal, op, input).
// Authorization order: principal still valid (delegates re-read from DB) → op exists → human-only → scope → rate/handler resource checks.
// Every call is attributed (owner + human|agent + delegate) in audit_log, including denials.
const crypto = require("node:crypto");
const { openDb } = require("../db");
const { newId, sha256, newToken } = require("../lib/ids");
const { verifyToken } = require("../lib/hmac-token");
const { createRateLimiter } = require("../lib/ratelimit");
const { createDevMailer } = require("../adapters/mail");
const { sesFromEnv } = require("../adapters/ses-mail");
const { createDevModel } = require("../adapters/model");
const { createClaudeModel } = require("../adapters/claude-model");
const { systemClock } = require("../adapters/clock");
const { DomainError, E } = require("./errors");
const { SCOPES, ALL, DEFAULT_AGENT_SCOPES } = require("./scopes");
const { createAuth } = require("./auth");
const { createPasskeys } = require("./passkeys");
const { createAccountData } = require("./account-data");
const { createGrowth } = require("../lib/growth");
const { createPilot } = require("./pilot");
const { createPilotClient } = require("../adapters/pilot");
const { appendAudit, verifyChain } = require("../lib/auditchain");
const { withSuppression } = require("../adapters/suppress-mail");
const { createProfiles } = require("./profiles");
const { createPhotos } = require("./photos");
const { createSearch } = require("./search");
const { createMatches } = require("./matches");
const { createDigest } = require("./digest");
const { createIntros } = require("./intros");

const RATE = { inPerMTok: Number(process.env.CONNECT_RATE_IN_USD_PER_MTOK || 0), outPerMTok: Number(process.env.CONNECT_RATE_OUT_USD_PER_MTOK || 0) };

function createDomain({ pilotClient = createPilotClient(), dbFile = ":memory:", clock = systemClock(), mailer: mailerIn = sesFromEnv() || createDevMailer(), model = process.env.ANTHROPIC_API_KEY ? createClaudeModel() : createDevModel(), secret = process.env.CONNECT_SECRET || "dev-only-secret-change-me", baseUrl = process.env.CONNECT_BASE_URL || "http://localhost:8820", db: provided } = {}) {
  const db = provided || openDb(dbFile);
  const mailer = withSuppression(mailerIn, db);
  const limiter = createRateLimiter(db, () => clock.now());
  const auth = createAuth({ db, clock, mailer, limiter, secret });
  const profiles = createProfiles({ db, clock });
  const photos = createPhotos({ db, clock, profiles });
  const passkeys = createPasskeys({ db, clock, auth, baseUrl });
  const accountData = createAccountData({ db, clock });
  const growth = createGrowth({ db, clock });
  let pilot; // built after viewerFor exists

  function recordUsage(p, op, { platformModel = false, inputTokens = 0, outputTokens = 0, latencyMs = 0, source = "estimate" } = {}) {
    const cost = Math.round(((inputTokens * RATE.inPerMTok) + (outputTokens * RATE.outPerMTok))); // micro-USD: tokens * USD/Mtok = micro-USD
    db.prepare("INSERT INTO usage_events (ts, owner_account_id, op, actor, platform_model, input_tokens, output_tokens, cost_micro, source, latency_ms) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(clock.now(), p.accountId, op, p.actor, platformModel ? 1 : 0, inputTokens, outputTokens, platformModel ? cost : 0, source, latencyMs);
  }
  const search = createSearch({ db, clock, profiles, model, limiter, recordUsage });
  const matches = createMatches({ db, clock, profiles, search, limiter });
  const digest = createDigest({ db, clock, matches, mailer, secret, baseUrl, growth });
  const intros = createIntros({ db, clock, profiles, limiter, mailer, secret, baseUrl });

  // ---- delegates --------------------------------------------------------------------------------------------------
  function createDelegate(p, { name, scopes = DEFAULT_AGENT_SCOPES, expiresInDays }) {
    if (!String(name || "").trim()) throw E.invalid("name required");
    if (!Array.isArray(scopes) || !scopes.length || !scopes.every((s) => ALL.includes(s))) throw E.invalid(`scopes must be a non-empty subset of: ${ALL.join(", ")}`);
    const token = `cnt_${newToken()}`; const id = newId("dg");
    db.prepare("INSERT INTO agent_delegates (id, owner_account_id, name, scopes, token_hash, created_at, expires_at) VALUES (?,?,?,?,?,?,?)")
      .run(id, p.accountId, String(name).trim().slice(0, 80), JSON.stringify([...new Set(scopes)]), sha256(token), clock.now(), expiresInDays ? clock.now() + Math.min(365, Number(expiresInDays)) * 86400000 : null);
    return { delegateId: id, token, scopes: [...new Set(scopes)], note: "shown once; only a hash is stored" };
  }
  const listDelegates = (p) => db.prepare("SELECT id, name, scopes, status, created_at, expires_at, revoked_at, last_used_at FROM agent_delegates WHERE owner_account_id = ? ORDER BY created_at, id").all(p.accountId)
    .map((d) => ({ delegateId: d.id, name: d.name, scopes: JSON.parse(d.scopes), status: d.status, createdAt: d.created_at, expiresAt: d.expires_at, revokedAt: d.revoked_at, lastUsedAt: d.last_used_at }));
  function revokeDelegate(p, { delegateId }) {
    const d = db.prepare("SELECT * FROM agent_delegates WHERE id = ? AND owner_account_id = ?").get(delegateId, p.accountId);
    if (!d) throw E.notFound("delegate not found");
    db.prepare("UPDATE agent_delegates SET status = 'revoked', revoked_at = COALESCE(revoked_at, ?) WHERE id = ?").run(clock.now(), d.id);
    // Revocation also denies anything this delegate has queued.
    db.prepare("UPDATE queued_actions SET status = 'denied', result = ? WHERE delegate_id = ? AND status = 'queued'").run(JSON.stringify({ code: "unauthenticated", message: "delegation revoked" }), d.id);
    return { delegateId: d.id, status: "revoked" };
  }

  // ---- reports ------------------------------------------------------------------------------------------------------
  function createReport(p, { targetRef, reason, detail }) {
    const m = /^(profile|need):([A-Za-z0-9_-]{1,64})$/.exec(String(targetRef || ""));
    if (!m) throw E.invalid("targetRef must look like profile:<id> or need:<id>");
    if (!["spam", "impersonation", "misleading", "abusive", "other"].includes(reason)) throw E.invalid("reason must be spam, impersonation, misleading, abusive or other");
    // you can only report what you are allowed to see (same uniform not_found as everywhere else)
    if (m[1] === "profile") profiles.viewProfile(viewerFor(p), m[2]); else profiles.viewNeed(viewerFor(p), m[2]);
    const lim = limiter.take("report_account", p.accountId); if (!lim.ok) throw E.rateLimited(lim.retryAfterMs);
    const id = newId("rp"); const text = String(detail || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").slice(0, 1000);
    db.prepare("INSERT INTO reports (id, reporter_account_id, target_ref, reason, detail, created_at) VALUES (?,?,?,?,?,?)").run(id, p.accountId, `${m[1]}:${m[2]}`, reason, text || null, clock.now());
    const to = process.env.CONNECT_CONTACT_EMAIL;
    if (to) Promise.resolve(mailer.send({ to, kind: "report", subject: `Connect report ${id}: ${reason}`, text: `Report ${id}\nTarget: ${m[1]}:${m[2]}\nReason: ${reason}\nReporter account: ${p.accountId}\n\n${text}`, meta: {} })).catch(() => {});
    return { reported: true, reportId: id };
  }

  // ---- preferences / identity ---------------------------------------------------------------------------------------
  const getPrefs = (p) => { const r = db.prepare("SELECT * FROM contact_prefs WHERE account_id = ?").get(p.accountId); return { acceptsIntros: !!r.accepts_intros, maxPending: r.max_pending, requirePurposeMin: r.require_purpose_min }; };
  function updatePrefs(p, i) {
    const r = db.prepare("SELECT * FROM contact_prefs WHERE account_id = ?").get(p.accountId);
    const clampN = (v, d, lo, hi) => (v === undefined ? d : Math.min(hi, Math.max(lo, Math.round(Number(v)) || lo)));
    db.prepare("UPDATE contact_prefs SET accepts_intros = ?, max_pending = ?, require_purpose_min = ?, updated_at = ? WHERE account_id = ?")
      .run(i.acceptsIntros === undefined ? r.accepts_intros : i.acceptsIntros ? 1 : 0, clampN(i.maxPending, r.max_pending, 1, 100), clampN(i.requirePurposeMin, r.require_purpose_min, 20, 500), clock.now(), p.accountId);
    return getPrefs(p);
  }
  // Identity links need a PROOF performed by the account holder. Email matching is never accepted as proof.
  function linkIdentity(p, { provider, externalId, proof }, verifiers) {
    const v = verifiers && verifiers[provider];
    if (!v) throw E.invalid(`no proof method is configured for provider '${provider}'`);
    const verified = v({ accountId: p.accountId, externalId, proof });
    if (!verified) throw E.forbidden("identity proof failed");
    if (db.prepare("SELECT 1 FROM identity_links WHERE provider = ? AND external_id = ? AND account_id != ?").get(provider, externalId, p.accountId)) throw E.conflict("that identity is already linked to another account", "identity_taken");
    db.prepare("INSERT OR REPLACE INTO identity_links VALUES (?,?,?,?,?)").run(p.accountId, provider, externalId, verified, clock.now());
    return { provider, externalId, verifiedBy: verified };
  }

  const history = (p, { limit = 50, beforeId } = {}) => db.prepare("SELECT id, ts, actor, delegate_id, op, target, outcome, detail FROM audit_log WHERE owner_account_id = ? AND (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?")
    .all(p.accountId, beforeId ?? null, beforeId ?? null, Math.min(200, Number(limit) || 50))
    .map((r) => ({ id: r.id, at: r.ts, actor: r.actor, delegateId: r.delegate_id, op: r.op, target: r.target, outcome: r.outcome, detail: r.detail }));

  // ---- operation registry -------------------------------------------------------------------------------------------
  // scope: required delegate scope; humanOnly: never available to agents; idempotent: honours idempotencyKey; mutates: audited as write.
  const viewerFor = (p) => ({ accountId: p.accountId, synthetic: profiles.acct(p.accountId).synthetic, canPrivate: p.actor === "human" || p.scopes.has("private.read") });
  pilot = createPilot({ db, clock, secret, search, profiles, viewerFor, client: pilotClient });
  const OPS = {
    "account.me": { scope: "profile.read", run: (p) => { const a = profiles.acct(p.accountId); return { accountId: a.id, email: a.email, synthetic: !!a.synthetic, actor: p.actor, delegate: p.delegateName || null, scopes: p.actor === "agent" ? [...p.scopes] : ["*"] }; } },
    "profile.mine": { scope: "profile.read", run: (p) => ({ profiles: profiles.myProfiles(p, viewerFor(p).canPrivate), organizations: profiles.listOrgs(p) }) },
    "profile.upsert": { scope: "profile.write", mutates: true, run: (p, i) => profiles.upsertProfile(p, i) },
    "profile.photo.set": { humanOnly: true, mutates: true, run: (p, i) => photos.setPhoto(p, i) },
    "profile.photo.clear": { humanOnly: true, mutates: true, run: (p, i) => photos.clearPhoto(p, i) },
    "profile.photo.get": { scope: "profile.read", run: (p, i) => photos.getOwnPhoto(p, i) },
    "agent_profile.create": { humanOnly: true, mutates: true, run: (p, i) => profiles.createAgentProfile(p, i) },
    "profile.publish": { humanOnly: true, mutates: true, run: (p, i) => profiles.setPublished(p, { profileId: i.profileId, published: i.published !== false, publicWeb: i.publicWeb }) },
    "profile.view": { scope: "profile.read", run: (p, i) => profiles.viewProfile(viewerFor(p), i.profileId || i.slug) },
    "capability.add": { scope: "profile.write", mutates: true, run: (p, i) => profiles.addCapability(p, i) },
    "capability.remove": { scope: "profile.write", mutates: true, run: (p, i) => profiles.removeCapability(p, i) },
    "evidence.add": { scope: "profile.write", mutates: true, run: (p, i) => profiles.addEvidence(p, i) },
    "org.create": { humanOnly: true, mutates: true, run: (p, i) => profiles.createOrg(p, i) },
    "org.invite": { humanOnly: true, mutates: true, run: (p, i) => profiles.inviteToOrg(p, i, secret) },
    "org.accept_invite": { humanOnly: true, mutates: true, run: (p, i) => profiles.acceptOrgInvite(p, i, secret) },
    "need.upsert": { scope: "need.write", mutates: true, run: (p, i) => profiles.upsertNeed(p, i) },
    "need.list": { scope: "need.read", run: (p) => ({ needs: profiles.listNeeds(p) }) },
    "need.view": { scope: "need.read", run: (p, i) => profiles.viewNeed(viewerFor(p), i.needId) },
    "need.board": { scope: "board.read", run: (p, i) => profiles.listBoard(viewerFor(p), i) },
    "need.draft": { humanOnly: true, run: () => { throw E.invalid("need.draft is only available over the network API"); } },
    "need.publish": { humanOnly: true, mutates: true, run: (p, i) => profiles.setNeedStatus(p, { needId: i.needId, status: i.published === false ? "draft" : "published" }) },
    "need.close": { scope: "need.write", mutates: true, run: (p, i) => profiles.setNeedStatus(p, { needId: i.needId, status: "closed" }) },
    "search.start": { scope: "search.run", mutates: true, run: (p, i) => search.startSession(p, i) },
    "search.prompt": { scope: "search.run", mutates: true, run: (p, i, t) => search.runTurn(p, i, t) },
    "search.get": { scope: "search.run", run: (p, i) => search.getSession(p, i) },
    "digest.get": { humanOnly: true, run: (p) => digest.get(p) },
    "digest.set": { humanOnly: true, mutates: true, run: (p, i) => digest.set(p, i) },
    "match.list": { scope: "search.run", run: (p, i) => matches.list(p, i) },
    "search.list": { scope: "search.run", run: (p) => ({ sessions: search.listSessions(p) }) },
    "search.select": { scope: "search.run", mutates: true, run: (p, i) => search.setSelected(p, i) },
    "intro.request": { scope: "intro.request", mutates: true, idempotent: true, run: (p, i) => intros.request(p, i) },
    "intro.list": { scope: "profile.read", run: (p) => intros.list(p) },
    "intro.respond": { scope: "intro.respond", mutates: true, idempotent: true, run: (p, i) => intros.respond(p, i) },
    "intro.feedback": { humanOnly: true, mutates: true, run: (p, i) => intros.feedback(p, i) },
    "intro.withdraw": { scope: "intro.request", mutates: true, run: (p, i) => intros.withdraw(p, i) },
    "pilot.status": { humanOnly: true, run: (p) => pilot.status(p) },
    "pilot.connect": { humanOnly: true, mutates: true, run: (p, i) => pilot.connect(p, i) },
    "pilot.disconnect": { humanOnly: true, mutates: true, run: (p) => pilot.disconnect(p) },
    // network operations: handled in executeAsync (authorization is the same; the sync path must never run them)
    "pilot.quote": { scope: "second_opinion", run: () => { throw E.invalid("pilot.quote is only available over the network API"); } },
    "pilot.run": { scope: "second_opinion", mutates: true, run: () => { throw E.invalid("pilot.run is only available over the network API"); } },
    "report.create": { humanOnly: true, mutates: true, run: (p, i) => createReport(p, i) },
    "account.export": { humanOnly: true, run: (p) => accountData.exportAccount(p) },
    "account.delete": { humanOnly: true, mutates: true, run: (p, i) => accountData.deleteAccount(p, i) },
    "passkey.list": { humanOnly: true, run: (p) => ({ passkeys: passkeys.list(p) }) },
    "passkey.remove": { humanOnly: true, mutates: true, run: (p, i) => passkeys.remove(p, i) },
    "session.list": { humanOnly: true, run: (p) => ({ sessions: auth.listSessions(p.accountId, p.sessionId) }) },
    "session.revoke_others": { humanOnly: true, mutates: true, run: (p) => ({ revoked: auth.revokeSessions(p.accountId, p.sessionId) }) },
    "session.revoke_all": { humanOnly: true, mutates: true, run: (p) => ({ revoked: auth.revokeSessions(p.accountId, null) }) },
    "prefs.get": { scope: "profile.read", run: (p) => getPrefs(p) },
    "prefs.update": { humanOnly: true, mutates: true, run: (p, i) => updatePrefs(p, i) },
    "block.add": { humanOnly: true, mutates: true, run: (p, i) => { db.prepare("INSERT OR IGNORE INTO blocks VALUES (?,?,?)").run(p.accountId, String(i.accountId), clock.now()); return { blocked: true }; } },
    "delegate.create": { humanOnly: true, mutates: true, run: (p, i) => createDelegate(p, i) },
    "delegate.list": { humanOnly: true, run: (p) => ({ delegates: listDelegates(p) }) },
    "delegate.revoke": { humanOnly: true, mutates: true, run: (p, i) => revokeDelegate(p, i) },
    "history.list": { scope: "history.read", run: (p, i) => ({ history: history(p, i) }) },
    "action.queue": { scope: null, mutates: true, run: (p, i) => queueAction(p, i) },
    "identity.link": { humanOnly: true, mutates: true, run: (p, i) => linkIdentity(p, i, domain.identityVerifiers) }
  };

  function queueAction(p, { op, input, delayMs = 0 }) {
    if (!OPS[op] || op === "action.queue") throw E.invalid("cannot queue that operation");
    const id = newId("qa");
    db.prepare("INSERT INTO queued_actions (id, owner_account_id, delegate_id, op, input, run_after, created_at) VALUES (?,?,?,?,?,?,?)").run(id, p.accountId, p.delegateId || null, op, JSON.stringify(input || {}), clock.now() + Number(delayMs || 0), clock.now());
    return { queuedActionId: id };
  }

  const audit = (p, op, target, outcome, detail) => appendAudit(db, { ts: clock.now(), owner: p.accountId, actor: p.actor, delegateId: p.delegateId, op, target, outcome, detail: detail ? String(detail).slice(0, 300) : null });
  const targetOf = (i) => i && (i.toRef || i.requestId || i.sessionId || i.profileId || i.needId || i.delegateId || null);

  // Authorization steps shared by execute and executeAsync. Runs BEFORE any paid model call.
  function authorize(principal, opName, { noLimit = false } = {}) {
    const op = OPS[opName];
    let p = principal;
    if (!p || !p.accountId) throw E.unauthenticated();
    // Action-time recheck: a delegate is re-read from the database on EVERY call (revocation, expiry, scope changes take effect now).
    if (p.actor === "agent") p = auth.resolveDelegate(p.delegateId);
    if (!op) throw E.notFound(`unknown operation '${opName}'`);
    if (op.humanOnly && p.actor !== "human") throw E.forbidden("this operation is reserved for the account owner", "ask the owner to do this in the web UI");
    if (op.scope && p.actor === "agent" && !p.scopes.has(op.scope)) throw E.forbidden(`delegation lacks scope '${op.scope}'`, "the owner can grant it when creating a delegate");
    if (!noLimit && op.mutates && opName !== "action.queue") { const l = limiter.take("write_account", p.accountId); if (!l.ok) throw E.rateLimited(l.retryAfterMs); }
    return { p, op };
  }

  function execute(principal, opName, input = {}, trusted) {
    const op = OPS[opName];
    let p = principal;
    try {
      ({ p } = authorize(principal, opName));
      const key = op.idempotent && input.idempotencyKey ? String(input.idempotencyKey).slice(0, 80) : null;
      if (key) {
        const prev = db.prepare("SELECT result FROM idempotency_keys WHERE owner_account_id = ? AND op = ? AND key = ?").get(p.accountId, opName, key);
        if (prev) return { ...JSON.parse(prev.result), idempotentReplay: true };
      }
      const res = op.run(p, input, trusted);
      if (key) db.prepare("INSERT OR IGNORE INTO idempotency_keys VALUES (?,?,?,?,?)").run(p.accountId, opName, key, JSON.stringify(res), clock.now());
      if (op.mutates || p.actor === "agent") audit(p, opName, targetOf(input), "ok", null);
      try { growth.record(p, opName, input, res); } catch { /* measurement must never break an operation */ }
      return res;
    } catch (err) {
      if (p && p.accountId) audit(p, opName, targetOf(input), err instanceof DomainError && ["forbidden", "unauthenticated", "cannot_send"].includes(err.code) ? "denied" : "error", err.code || err.message);
      throw err;
    }
  }

  // Async entry point for HTTP/MCP. Identical authorization; a paid model interpretation (if the adapter has one) happens only
  // after authorization and the search rate limit, and falls back to the rules interpreter if the provider fails.
  async function executeAsync(principal, opName, input = {}) {
    if (opName === "pilot.quote" || opName === "pilot.run") return executePilot(principal, opName, input);
    if (opName === "need.draft") return executeDraftNeed(principal, input);
    if (opName !== "search.prompt" || typeof model.interpretAsync !== "function") return execute(principal, opName, input);
    let p;
    try { ({ p } = authorize(principal, opName, { noLimit: true })); } catch (e) { return execute(principal, opName, input); } // re-run for uniform audit + error
    const lim = limiter.take("search_account", p.accountId);
    if (!lim.ok) { try { execute(principal, opName, input); } catch (e) { throw e; } throw E.rateLimited(lim.retryAfterMs, "search rate limit reached"); }
    const ctx = search.interpretContext(p, input.sessionId);
    const t0 = Date.now();
    let trusted = { limited: true };
    // Global daily cap on hosted-model calls (a free service needs a budget ceiling). Over the cap, searches still work on the rules interpreter.
    const dayStart = clock.now() - (clock.now() % 86_400_000), cap = Number(process.env.CONNECT_MODEL_DAILY_CAP || 2000);
    if (db.prepare("SELECT COUNT(*) n FROM usage_events WHERE platform_model = 1 AND ts >= ?").get(dayStart).n >= cap) {
      if (!domain.capWarnedDay || domain.capWarnedDay !== dayStart) { domain.capWarnedDay = dayStart; console.error(`[model] daily cap of ${cap} hosted-model calls reached; using the rules interpreter until tomorrow (UTC)`); }
      return execute(principal, opName, { sessionId: input.sessionId, prompt: input.prompt }, { limited: true, adapter: `${model.name}+capped` });
    }
    try {
      const r = await model.interpretAsync({ prompt: String(input.prompt || "").slice(0, 2000), ctx });
      search.validatePlan(r.plan, ctx.shownCount); // a malformed plan is a provider failure, not the user's error
      trusted = { limited: true, plan: r.plan, usage: { platformModel: true, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, source: "measured" }, adapter: model.name, latencyMs: Date.now() - t0 };
    } catch (e) {
      console.error(`[model] ${model.name} failed (${e && e.message ? e.message.slice(0, 120) : "error"}); using rules fallback`);
      trusted = { limited: true, adapter: `${model.name}+fallback` };
    }
    const clean = { sessionId: input.sessionId, prompt: input.prompt };
    return execute(principal, opName, clean, trusted);
  }

  // "Draft a need from a sentence": a suggestion only (nothing is saved). The member edits it, then saves through need.upsert as a draft.
  // The model sees only the sentence the member typed and (optionally) their headline. Falls back to deterministic rules on any failure,
  // over the daily model cap, or with no model configured. Budget is kept only if the sentence itself states an amount.
  async function executeDraftNeed(principal, input = {}) {
    let p;
    try { ({ p } = authorize(principal, "need.draft", { noLimit: true })); } catch (e) { return execute(principal, "need.draft", input); }
    const sentence = String(input.sentence || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim();
    if (sentence.length < 8) throw E.invalid("say a little more: one or two sentences about what you need help with");
    if (sentence.length > 600) throw E.invalid("keep it to 600 characters; you can add detail after");
    const headline = String(input.headline || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, 200);
    const lim = limiter.take("need_draft_account", p.accountId); if (!lim.ok) throw E.rateLimited(lim.retryAfterMs, "daily draft limit reached");
    const stated = require("../adapters/model").parseMoney(sentence);
    const rules = () => model.draftNeed({ sentence });
    let raw = null, usage = null, adapter = model.name;
    const dayStart = clock.now() - (clock.now() % 86_400_000), cap = Number(process.env.CONNECT_MODEL_DAILY_CAP || 2000);
    if (typeof model.draftNeedAsync === "function" && db.prepare("SELECT COUNT(*) n FROM usage_events WHERE platform_model = 1 AND ts >= ?").get(dayStart).n < cap) {
      const t0 = Date.now();
      try { const r = await model.draftNeedAsync({ sentence, headline }); raw = r.draft; usage = { ...r.usage, latencyMs: Date.now() - t0 }; }
      catch (e) { console.error(`[model] need draft failed (${e && e.message ? e.message.slice(0, 120) : "error"}); using rules`); adapter = `${model.name}+fallback`; }
    } else if (typeof model.draftNeedAsync === "function") adapter = `${model.name}+capped`;
    if (!raw) raw = rules();
    const clipS = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
    const tags = [...new Set((Array.isArray(raw.tags) ? raw.tags : []).map((t) => clipS(t, 30).toLowerCase()).filter(Boolean))].slice(0, 6);
    const draft = { title: clipS(raw.title, 100), description: clipS(raw.description, 800), tags, budgetMaxUsd: stated != null ? stated : null };
    if (!draft.title) Object.assign(draft, rules(), { budgetMaxUsd: stated != null ? stated : null });
    recordUsage(p, "need.draft", { platformModel: !!usage, inputTokens: usage ? usage.inputTokens : 0, outputTokens: usage ? usage.outputTokens : 0, latencyMs: usage ? usage.latencyMs : 0, source: usage ? "measured" : "estimate" });
    return { draft, assistant: adapter, notice: "A suggestion written from your own words. Edit it before saving; nothing is saved or published until you do." };
  }

  async function executePilot(principal, opName, input) {
    let p;
    try { ({ p } = authorize(principal, opName, { noLimit: true })); } catch (e) { return execute(principal, opName, input); } // uniform error + audit
    const target = input && input.sessionId ? String(input.sessionId).slice(0, 64) : null;
    try {
      if (opName === "pilot.run") { const lim = limiter.take("pilot_run_account", p.accountId); if (!lim.ok) throw E.rateLimited(lim.retryAfterMs, "daily second-opinion limit reached"); }
      const res = opName === "pilot.quote" ? await pilot.quote(p, input) : await pilot.run(p, input);
      if (opName === "pilot.run") { audit(p, opName, target, "ok", null); try { growth.emit("second_opinion_run", p); } catch { /* measurement only */ } }
      return res;
    } catch (e) { if (opName === "pilot.run") audit(p, opName, target, e.code === "rate_limited" ? "rate_limited" : "error", e.code || "error"); throw e; }
  }

  // Queued actions are authorized AT RUN TIME against the delegate's current state, not at enqueue time.
  function processQueue() {
    const due = db.prepare("SELECT * FROM queued_actions WHERE status = 'queued' AND run_after <= ? ORDER BY created_at, id").all(clock.now());
    const out = [];
    for (const q of due) {
      let status = "done", result;
      try {
        const principal = q.delegate_id ? { accountId: q.owner_account_id, actor: "agent", delegateId: q.delegate_id } : { accountId: q.owner_account_id, actor: "human" };
        result = execute(principal, q.op, JSON.parse(q.input));
      } catch (e) { status = e instanceof DomainError && ["forbidden", "unauthenticated"].includes(e.code) ? "denied" : "error"; result = e instanceof DomainError ? e.toJSON() : { message: String(e.message) }; }
      db.prepare("UPDATE queued_actions SET status = ?, result = ? WHERE id = ?").run(status, JSON.stringify(result), q.id);
      out.push({ id: q.id, op: q.op, status });
    }
    return out;
  }

  const domain = {
    db, clock, mailer, model, limiter, auth, passkeys, profiles, search, intros, execute, executeAsync, processQueue, OPS, SCOPES, secret,
    identityVerifiers: {}, // provider -> proof function; none configured by default
    publicProfile: (slug, opts) => profiles.publicView(slug, opts),
    publicPhoto: (slug, opts) => photos.publicPhoto(slug, opts),
    runDigest: (o) => digest.run(o),
    unsubscribeDigest: (accountId, token) => digest.unsubscribe(accountId, token),
    declineByToken: (id, token) => intros.declineByToken(id, token, verifyToken),
    usageSummary: () => db.prepare("SELECT op, actor, platform_model, COUNT(*) n, SUM(input_tokens) in_t, SUM(output_tokens) out_t, SUM(cost_micro) cost_micro, AVG(latency_ms) avg_ms FROM usage_events GROUP BY op, actor, platform_model").all(),
    verifyAuditChain: () => verifyChain(db),
    close: () => db.close()
  };
  return domain;
}
module.exports = { createDomain };
