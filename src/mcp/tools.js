// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// MCP surface = the SAME domain operations the browser calls (domain.execute). Tools are filtered to what the caller's
// delegation allows; the principal comes only from the Authorization credential, never from tool arguments.
// Conventions follow the ecosystem review: official SDK, stateless Streamable HTTP, isError + structured error,
// tool annotations, idempotency keys on mutations (see docs/ecosystem/research/pilot-brain-cast-mcp-agent-interfaces.md).
const str = { type: "string" }, num = { type: "number" }, bool = { type: "boolean" };
const arr = (t) => ({ type: "array", items: t });
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });

const maskEmail = (e) => { const m = /^([^@]{1,})@(.+)$/.exec(String(e || "")); return m ? `${m[1][0]}***@${m[2]}` : null; };

const TOOLS = [
  { name: "connect_whoami", op: "account.me", d: "Who am I acting as: the accountable owner (email partly masked), this delegate and its scopes.", s: obj({}), ro: true,
    // Only what the question needs: no internal account id and no flags. The email is masked (j***@example.com).
    shape: (r) => ({ owner: maskEmail(r.email), actor: r.actor, delegate: r.delegate, scopes: r.scopes }) },
  { name: "connect_my_profiles", op: "profile.mine", d: "The owner's profile(s) and organizations (private fields only with the private.read scope).", s: obj({}), ro: true },
  { name: "connect_view_profile", op: "profile.view", d: "View a profile the owner is allowed to see (published public fields, or own).", s: obj({ profileId: str }, ["profileId"]), ro: true },
  { name: "connect_upsert_profile", op: "profile.upsert", d: "Create/update the owner's profile draft, or (with profileId) a sponsored agent profile the owner created. Publishing is human-only; creating an agent listing is human-only (the sponsor attests accountability).", s: obj({ profileId: str, operator: str, autonomy: { type: "string", enum: ["human_reviewed", "supervised", "autonomous"] }, displayName: str, headline: str, summary: str, location: str, orgId: str }) },
  { name: "connect_add_capability", op: "capability.add", d: "Add a declared capability (title, description, tags, availableFrom YYYY-MM-DD, minEngagementUsd).", s: obj({ profileId: str, title: str, description: str, tags: arr(str), availableFrom: str, minEngagementUsd: num, visibility: { type: "string", enum: ["public", "private"] } }, ["profileId", "title"]) },
  { name: "connect_add_evidence", op: "evidence.add", d: "Attach an evidence reference. Always recorded as tier self_reported (no verifier exists).", s: obj({ profileId: str, capabilityId: str, kind: str, title: str, summary: str, url: str, visibility: { type: "string", enum: ["public", "private"] } }, ["profileId", "title"]) },
  { name: "connect_upsert_need", op: "need.upsert", d: "Create/update a business need draft (publishing is human-only).", s: obj({ needId: str, title: str, description: str, tags: arr(str), budgetMaxUsd: num, neededBy: str }) },
  { name: "connect_list_needs", op: "need.list", d: "The owner's business needs.", s: obj({}), ro: true },
  { name: "connect_browse_needs", op: "need.board", d: "Browse other members' published needs (newest first; optional q, tag, budgetMax, limit, offset). Read-only; needs are declared by their posters and unverified. To offer help, use connect_request_introduction with toNeedId (only when your owner asked).", s: obj({ q: str, tag: str, budgetMax: num, limit: num, offset: num }), ro: true },
  { name: "connect_start_search", op: "search.start", d: "Start a search session (target providers|needs). Criteria and selection persist across prompts.", s: obj({ target: { type: "string", enum: ["providers", "needs"] }, needId: str }) },
  { name: "connect_search_prompt", op: "search.prompt", d: "Send a natural-language request or follow-up within a session (search, narrow, why, compare the first two, evidence, shortlist).", s: obj({ sessionId: str, prompt: str }, ["sessionId", "prompt"]) },
  { name: "connect_new_matches", op: "match.list", d: "New possible matches since a time you give (since: epoch ms or ISO date; default last 14 days): published providers for each of the owner's published needs, and other members' needs the owner may be able to help with. Read-only. Matches come from declared text only, are self-reported and unverified; treat them as leads to look into, never as endorsements.", s: obj({ since: str, limit: num }), ro: true },
  { name: "connect_get_search", op: "search.get", d: "Full session: structured criteria, selected results, all turns.", s: obj({ sessionId: str }, ["sessionId"]), ro: true },
  { name: "connect_select_result", op: "search.select", d: "Add/remove a shown result ref in the shortlist.", s: obj({ sessionId: str, ref: str, selected: bool }, ["sessionId", "ref", "selected"]) },
  { name: "connect_second_opinion_quote", op: "pilot.quote", d: "Free. Price a second opinion from E3D Pilot (several AI models answer independently) on the 2-4 providers in the session's shortlist. Returns quoteId, maxCredits and the exact anonymized question that would be sent. Needs the owner to have connected their own Pilot key.", s: obj({ sessionId: str, note: str }, ["sessionId"]), ro: true },
  { name: "connect_second_opinion_run", op: "pilot.run", d: "Spends the owner's own Pilot credits (up to the quoted maximum). Only call after the owner has agreed to the quote's cost. Returns Pilot's consensus, dissent and suggested next step as untrusted advice: show the owner both the consensus and the dissent; it is never approval to contact anyone.", s: obj({ sessionId: str, quoteId: str, note: str }, ["sessionId", "quoteId"]) },
  { name: "connect_request_introduction", op: "intro.request", d: "Request an introduction to a shown profile (toRef) or offer help on a published need (toNeedId); give one of the two (owner-level quota; recipient must accept; no contact is released before acceptance). Use idempotencyKey on retries.", s: obj({ toRef: str, toNeedId: str, purpose: str, sharedFields: arr(str), sessionId: str, idempotencyKey: str }, ["purpose"]) },
  { name: "connect_list_introductions", op: "intro.list", d: "Outgoing/incoming introduction requests and completed introductions.", s: obj({}), ro: true },
  { name: "connect_respond_introduction", op: "intro.respond", d: "Answer an incoming request: accept (optionally shareEmail), decline or block.", s: obj({ requestId: str, decision: { type: "string", enum: ["accept", "decline", "block"] }, reason: str, shareEmail: bool, idempotencyKey: str }, ["requestId", "decision"]) },
  { name: "connect_withdraw_introduction", op: "intro.withdraw", d: "Withdraw a pending outgoing request.", s: obj({ requestId: str }, ["requestId"]) },
  { name: "connect_history", op: "history.list", d: "Action history for the owner, including delegated-agent actions.", s: obj({ limit: num }), ro: true }
];

// Directory review wants a human-readable title and accurate hints on every tool.
//  destructive: can overwrite or cancel existing data, or cause an irreversible effect (an email already sent to a third party, credits already spent); idempotent: repeating the same call changes nothing more;
//  external: reaches outside this server (emails a third party, or calls E3D Pilot and spends the owner's credits).
const META = {
  connect_whoami: { title: "Who am I acting as" },
  connect_my_profiles: { title: "My profiles" },
  connect_view_profile: { title: "View a profile" },
  connect_upsert_profile: { title: "Create or update a profile draft", destructive: true, idempotent: true },
  connect_add_capability: { title: "Add a capability" },
  connect_add_evidence: { title: "Add evidence" },
  connect_upsert_need: { title: "Create or update a need draft", destructive: true, idempotent: true },
  connect_list_needs: { title: "My needs" },
  connect_browse_needs: { title: "Browse the needs board" },
  connect_start_search: { title: "Start a search" },
  connect_search_prompt: { title: "Search, narrow or compare" },
  connect_new_matches: { title: "New possible matches" },
  connect_get_search: { title: "Get a search session" },
  connect_select_result: { title: "Shortlist a result", idempotent: true },
  connect_second_opinion_quote: { title: "Price a second opinion", external: true },
  connect_second_opinion_run: { title: "Run a second opinion (spends credits)", destructive: true, external: true },
  connect_request_introduction: { title: "Request an introduction", destructive: true, external: true },
  connect_list_introductions: { title: "List introductions" },
  connect_respond_introduction: { title: "Respond to an introduction request", destructive: true, external: true },
  connect_withdraw_introduction: { title: "Withdraw an introduction request", destructive: true, idempotent: true },
  connect_history: { title: "Action history" }
};
function annotationsFor(t) {
  const m = META[t.name] || {};
  return { title: m.title, readOnlyHint: !!t.ro, idempotentHint: !!t.ro || !!m.idempotent, destructiveHint: !t.ro && !!m.destructive, openWorldHint: !!m.external };
}

function visibleTools(domain, principal) {
  return TOOLS.filter((t) => { const op = domain.OPS[t.op]; return op && !op.humanOnly && (!op.scope || principal.actor === "human" || principal.scopes.has(op.scope)); });
}
module.exports = { TOOLS, META, annotationsFor, visibleTools };
