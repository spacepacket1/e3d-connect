# Reuse decisions (integrate / reuse / adapt / build)

Provenance of code and design adapted from other services by the same author (private, hence "an internal E3D service"). Each row records what was reused, adapted, deferred or built new, and why. Nothing here is copied from third parties except the OFL-licensed Geist fonts.

| Capability | Candidate | Decision | Reason | Where in Connect |
|---|---|---|---|---|
| Email normalization / canonicalization | an internal E3D service `team-invites.js` | **Adapt** | Same rules wanted; original is coupled to Pilot's team tables | `src/lib/email.js` |
| Invite token (hash-at-rest, single-use, email-bound) | an internal E3D service `team-invites.js` | **Adapt design** | Token shape and wrong-account-does-not-burn behaviour reused; storage differs | `src/domain/profiles.js` org invites |
| Login code challenge (single-use, attempt-limited) | an internal E3D service `login-codes.js` | **Adapt design** | Pilot accounts client is hard-wired to 127.0.0.1 and Pilot scopes; cannot be shared as a service | `src/domain/auth.js` |
| Rate limiting | an internal E3D service `ratelimit.js` | **Adapt** | Algorithm reused, persisted in SQLite so quotas survive restarts and are owner-level | `src/lib/ratelimit.js` |
| Stateless HMAC link token (one-click decline) | an internal E3D service `projectOutreachUnsubscribeToken.js` | **Adapt** | Same constant-time HMAC pattern, different payload | `src/lib/hmac-token.js` |
| MCP conventions (SDK, Streamable HTTP stateless, isError + structured error, annotations, idempotency) | e3d-brain@c4c0ea8, e3d-cast@311b9a7, e3d-mcp@68e105a | **Reuse conventions** | No importable shared package; tool contracts differ | `src/mcp/*` |
| Wallet / billing / free tier | an internal E3D billing ledger (`KINDS=['debate']`) | **Defer** | Ledger is debate-specific; product requirement: no wallet or token | `usage_events` only |
| Provider discovery | an internal E3D service discovery/outreach | **Do not reuse** | Keyed on `chain:tokenAddress`; crypto-specific | built new |
| Profiles, needs, matching, introductions, mutual consent | none | **Build** | Benchmark negative queries confirm nothing exists | `src/domain/*` |
| Identity unification | none (3 unlinked identity spaces in Crypto) | **Build, explicit** | `identity_links` with holder-run proof; email match is never proof | `domain.linkIdentity` |


## UI and delivery additions (2026-12-10)
| Capability | Candidate | Decision | Reason | Where |
|---|---|---|---|---|
| Design tokens (colors, radii, light/dark) | an internal E3D service `site/css/tokens.css` | **Adapt** | Same brand family; values copied into CSS variables, layout is new | `ui/style.css` |
| Geist / Geist Mono fonts | an internal E3D service `site/fonts` (SIL OFL) | **Reuse as-is** | Licence files copied alongside | `ui/fonts/` |
| SES v2 sender (SigV4, no SDK) | an internal E3D service `src/mailer.js` | **Adapt** | Same signing; Connect `send()` contract, recipient validation | `src/adapters/ses-mail.js` |
| LLM interpretation | none suitable | **Build** | Plan-only: output validated by `validatePlan`; results/wording stay record-derived | `src/adapters/claude-model.js` |

## Readiness work (2026-12-11)
| Capability | Candidate | Decision | Reason | Where in Connect |
|---|---|---|---|---|
| SES bounce/complaint suppression, SNS signature check pinned to configured topics | an internal E3D service `delivery/sesEvents.js`, `snsVerify.js` | **Adapt** | ESM to CommonJS; repository replaced by a mailer wrapper over SQLite; topic pinning and certificate-host allow-list kept | `src/adapters/sns.js`, `suppress-mail.js` |
| Bot check on sign-in | an internal E3D service `turnstile.js` | **Adapt** | Fail-closed verifier kept; hostname derived from `CONNECT_BASE_URL`; enabled only when keys are set | `src/adapters/turnstile.js` |
| Tamper-evident log | hash-chained event log idea from an internal E3D service | **Build** | Needed a simple SQLite chain over the existing `audit_log` | `src/lib/auditchain.js` |
| OAuth 2.1 server for MCP | an internal E3D service OAuth implementation (read, not copied) | **Build (smaller)** | Connect needs public clients, PKCE, registration and delegate-backed tokens only; a grant is a delegate so scopes, quotas, attribution and revocation are shared | `src/http/oauth.js` |
| Passkeys (WebAuthn) | `@simplewebauthn/server` (MIT, third-party) | **Reuse as-is** | Hand-rolling CBOR/COSE/attestation parsing is a security risk; the library is widely used and AGPL-compatible. The registration, challenge and policy logic around it is ours | `src/domain/passkeys.js` |
