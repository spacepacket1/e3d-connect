# Spec: proactive matching, guided first run, introduction reasons, bring-your-own-agent

Status: step 1 (shared matching + `connect_new_matches`) is live. Step 2 (introduction reasons, migration 012) built in PR feat/intro-why; steps 3 to 6 not built. Migration numbers: intro reasons took 012, so the digest tables move to 013. Written 2026-12-16 after reviewing a promoted post about Boardy (boardy.ai), an AI networking assistant. Public facts about Boardy come from press coverage (TechCrunch, Creandum, The Logic); its outcome claims are its own and unverified. This spec copies the lessons, not the product.

## What we take from that example (inferences, not measurements)

| Observation | What it means for Connect |
| --- | --- |
| One conversation is the hook, then the service works for you afterwards | Our first run is blank forms. Replace it with "tell us in your own words". |
| Follow-up arrives without the member asking | We only act when someone opens the app. Add proactive, quiet matching. |
| The story sold is one real introduction | Every introduction must carry a clear, evidence-based reason, and we must capture outcomes. |
| It is a closed assistant you reach only through the vendor | Our differentiator: your own AI (Claude, Codex, ChatGPT) is your assistant, with scoped, revocable, audited access. Say so plainly. |

Non-goals: voice calling, a social feed, scraping anyone, paid promotion, or any claim about outcomes we have not had.

## Part 1. Match digest (proactive matching)

### Behaviour
A weekly email, and the same data through MCP, telling a member about **new possible matches since the last digest**:
- providers for each of the member's **published needs** (published profiles with a matching declared capability);
- needs from other members that match the member's **published profile capabilities** ("I can help" candidates).

Sent only if there is at least one match; at most 5 items; at most one email per week.

### Rules
- **Same authorization as search.** Matches come from the existing visibility checks (`viewProfile`, `viewNeed`, blocks, synthetic/real separation). The digest never reveals more than the app would show the member today. A blocked or blocking pair never appears.
- **Honest language.** Matching is keyword evidence over declared text (`search.js`). Call them "possible matches", show the matching terms, label evidence "self-reported" where applicable. No scores, no "best match".
- **No contact details, no other person's email.** The email lists titles and reasons and links into the signed-in app.
- **Opt-in, off by default.** Offered at the end of first run and in Settings. Every email carries a one-click unsubscribe (HMAC token, reuse `src/lib/hmac-token.js`) plus `List-Unsubscribe` and `List-Unsubscribe-Post` headers. Transactional mail (login codes, introduction notices) is unaffected.
- **Dedupe.** A given (member, match) is never mailed twice.
- **Suppression.** Sent through the existing mailer, which already honours bounces and complaints (`suppress-mail.js`).

### Design
- `src/domain/matches.js`: `matchesFor(viewer, { sinceCursor, limit })` returns `{ forNeeds: [...], forCapabilities: [...], cursor }`, built on the matching helpers in `search.js` (extract `matchTerms`/reason building into a shared function; do not fork the logic).
- Op `match.list` (scope `search.run`) and MCP tool `connect_new_matches` (read-only): lets the member's own agent do the same job on demand. Returns the same items and a cursor.
- Migration `012_match_digest.sql`: `digest_prefs(account_id PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, last_sent_at TEXT, cursor TEXT)` and `digest_sent(account_id, kind, ref, sent_at, PRIMARY KEY(account_id, kind, ref))`.
- Ops `digest.get` / `digest.set` (human-only; preferences are never delegable).
- `src/cli-digest.js`: `node src/cli-digest.js` is a **dry run** (prints counts, no mail); `--send` sends. Runs from a systemd timer (weekly). Installing the timer is a server configuration change and needs the owner's explicit approval.
- Growth event `digest_sent` (count only). No open or click tracking; no pixels.
- Privacy page paragraph: what the digest contains, that it is opt-in, how to stop it.

### Risk to resolve before enabling sends
SNS bounce and complaint delivery is **not yet wired** (the AWS key lacks SNS permissions). Digests raise complaint exposure. Keep volume tiny until SNS suppression is live, or send only to addresses the owner has confirmed by hand.

## Part 2. Guided first run ("tell us in your own words")

### Behaviour
On a member's first sign-in (and from an empty profile), the app opens a short guided screen instead of blank forms:
1. "What do you do?" One sentence or paragraph, or pre-filled from a LinkedIn export import (already built).
2. "What does your business need?" One sentence. Uses the existing `need.draft` op.
3. Review: an editable draft profile and an editable draft need, side by side. Nothing is saved until the member presses save. Publishing remains a separate human step.
4. Optional: turn on the weekly digest (Part 1), and a link to connect their own AI agent (Part 4).

### Design
- New human-only async op `profile.draft` mirroring `need.draft`: input is the sentence (8 to 600 characters); output `{ draft: { headline, summary, capabilities: [{ title, description, tags }] }, assistant, notice }`; saves nothing. Forced tool call on the Claude adapter, rules fallback on failure, no model, or daily cap; limiter `profile_draft_account` 20 per day; usage recorded. Never invents employers, clients, credentials, prices or numbers: only restates what the member wrote.
- UI: `firstRunView` in `ui/app.js`, shown while the member has no profile and no needs; dismissible, and always reachable from the nav.
- Privacy page: extend the Anthropic bullet to include profile-draft sentences.
- Voice is out of scope. Revisit only if browser speech recognition can run without sending audio to us.

## Part 3. "Why you two" on every introduction

### Behaviour
An introduction request carries an evidence-based reason, shown to the recipient in the notice email and the incoming-request view: the matching terms, which of the requester's declared capabilities (or the requester's need) relate to the recipient's need or profile, and the evidence tier. Requesters still write their own purpose; this is in addition, and it is deterministic, not generated prose.

### Rules
- Built only from data the recipient could already see: the requester's published profile fields, and `need:<id>` / `profile` fields the requester chose in `sharedFields`.
- No model call, so no invented facts. If there is no keyword evidence, say "no declared match; the requester gave this reason" rather than inventing one.
- Stored as a snapshot at request time, so later edits do not rewrite history.

### Design
- Migration `013_intro_match.sql`: `ALTER TABLE intro_requests ADD COLUMN match_json TEXT`.
- `intros.request` computes the snapshot with the shared matching helper; `respond` and views expose `whyMatched` to the recipient only.
- Notice email gains a "Why you were suggested" block.
- Existing `intro_feedback` and the `useful_conversation_reported` event remain the way we learn whether the reason helped.

## Part 4. Bring your own agent

### Behaviour
One clear page and landing section: "Use your own AI as your assistant. It acts for you under permissions you grant, you can see everything it did, and you can revoke it in one click."

### Content (only what we have verified)
- Claude: add `https://connect.e3d.ai/mcp` as a custom connector and approve the consent screen. State it is untested through claude.ai until the owner confirms.
- Codex: `codex mcp add` then `codex mcp login` (verified working, delegate `Test1`).
- ChatGPT and other clients: marked "not yet tested" until someone tests them. No unverified claims.
- What an agent can and cannot do (human-only actions), the audit trail, and revoking access.
- No comparisons that name or disparage other products. State our properties, not theirs.

### Design
Add a "Connect your AI" section to `agentsPage` in `src/http/legal.js` and a short landing link; update `docs/connector.md`. A test asserts the page mentions the MCP URL and that unverified clients are labeled as untested.

## Build order (one PR each; deploys need the owner's yes)
1. Shared matching helper extracted from `search.js`, plus `match.list` and `connect_new_matches` with tests. No email yet.
2. Why-you-two snapshot on introductions (migration 013).
3. Digest preferences, unsubscribe link, email, and `cli-digest.js` (dry run by default). No timer.
4. `profile.draft` and the guided first run.
5. Bring-your-own-agent page.
6. Install the weekly timer on the server, only after SNS suppression is live and the owner approves.

## What we will measure (we have no baseline; the app has no real users yet)
Time from sign-in to first saved need; share of new members who finish first run; digest opt-in rate; actions within 7 days of a digest (an introduction request or a published need); introduction acceptance rate; "useful conversation" reports. Set targets only after the first cohort gives real baselines.

## Open decisions for the owner
1. Digest default: opt-in (recommended) or opt-out.
2. Include a pending-introduction reminder in the same weekly email.
3. Whether the digest may also list needs a member could help with when their profile is unpublished.
4. Whether to pursue voice later.
