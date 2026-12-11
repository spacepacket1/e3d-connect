# E3D-Connect v0 specification

Companion docs: `docs/connector.md` (MCP connector, sponsorship), `docs/deploy.md`, `docs/ecosystem/reuse-decisions.md` (what was reused or adapted).

## 1. Architecture
Separate Node app (Option 3, premise corrected: little ecosystem code is directly reusable). One domain layer, `domain.execute(principal, op, input)`; browser UI (`/api/op/:name`) and external agents (MCP `/mcp`, stdio) are thin wrappers over it. SQLite, no bundler, no wallet.

## 2. Identity
Connect owns accounts (`cn_…`). Email-code sign-in. Crypto and Pilot identities are **not** assumed unified: `identity_links` rows require a holder-run proof via a configured verifier; matching email is never accepted. No verifier is configured by default (unverified in v0).

## 3. Domain model
accounts, organizations (`registered` | `researched_external`), org members/invites, profiles (revisioned; public vs private fields), capabilities (declared price/availability, visibility), evidence refs (only `self_reported` can be created), needs, contact prefs, blocks, delegates, search sessions/turns/result sets, intro requests, introductions, audit log, idempotency keys, queued actions, usage events.

## 4. Search-session contract
Structured criteria are stored separately from conversation text (`criteriaVersion`). Each turn records its interpretation and the ranked results *as shown* (rank→ref+revision). Follow-ups ("compare the first two", "why", "narrow to available this month") resolve against what the person saw. On re-use a shown result is `ok`, `changed` (revision differs; stated) or `unavailable` (unpublished/blocked/deleted; one uniform message, no data). Missing declared data is an *unknown*, never a pass. No match returns an honest empty answer. Selection persists across turns.

## 5. Visibility and delegation matrix
| Operation class | Human | Agent |
|---|---|---|
| read own profile/needs/search | yes | needs `profile.read` / `need.read` / `search.run` |
| private fields | yes | `private.read` only |
| edit profile/needs/evidence | yes | `profile.write` / `need.write` |
| **publish** profile/need, prefs, block, org admin, identity link, delegate management | yes | **never** |
| request introduction | yes | `intro.request` (owner-level quota) |
| respond to introduction | yes | `intro.respond` |
Delegates are re-read from the DB on every call (revocation/expiry/scope change immediate); queued actions are re-authorized at run time. Everything is audited with owner, actor (human|agent) and delegate id, including denials. Synthetic and real members are mutually invisible. Blocked users get the same answer as a missing profile.

## 6. Introductions
Request → recipient accept/decline/block → contact released **only** on acceptance and only the fields the requester selected (and the recipient chose to share). Duplicate pending refused; 30-day cooling-off after decline; recipient prefs (accepting, min purpose, max pending); one-click decline link (HMAC). Quotas: 5 requests/day per owner regardless of agents; 20/day per recipient.

## 7. Cost experiment and allowances
`node demo/cost-experiment.js`. Dev model makes no LLM call, so tokens are estimates (chars/4) and dollars use supplied rates: at $3/$15 per Mtok, 60 prompts ≈ $0.148, ~$0.0025/prompt (**notional, unmeasured against a real model**). Proposal: free tier 10 platform-hosted prompts/day/owner; external agents bring their own model so incur no platform model cost; set paid allowances only after a real-model measurement.

## 8. Plan, estimates, uncertainties
Done (v0): everything above with dev adapters. Next: real LLM adapter (2–3 d), real mailer + domain (1–2 d), verifier for evidence tiers (open-ended), Pilot/Crypto identity-link verifiers (needs those teams' contracts), abuse review of intro volume. Uncertain: whether providers will populate profiles; ranking quality on real data; deployment status of ecosystem services.
