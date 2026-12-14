# Plan: needs board and LinkedIn import

Status: needs board v1 (members-only, "I can help", MCP browse tool) is live (PR #14). The LinkedIn import is built (browser-side parsing, review screen) in PR for branch feat/linkedin-import. The first-need draft is built as a one-sentence assistant (PR for branch feat/need-draft). Public need pages are not built. Written 2026-12-13.

## Why these two

A Pilot council debate on 2026-12-13 (four model families, thorough, full consensus; advisory only) advised against an early social feed. Its recommendation: a single-player hook, a hand-seeded niche cohort, user-owned LinkedIn exports only, and a **read-only needs board** as the credibility surface. It revisits a feed at about 150-200 active needs, or earlier if the cohort posts organically (50+ unprompted posts a week). Its evidence was thin (mostly "inferred"), so treat the sequencing as a judgment call, not a finding.

- **Needs board** gives the site something to look at and share without an empty-feed problem.
- **LinkedIn import** removes the biggest signup cost: typing a profile from scratch. It uses only the member's own export.

## Part 1. Needs board

### What it is
A browsable, filterable, read-only list of **published needs**. Not a feed: no posts, likes, comments, ranking by engagement or follower graph. Sorted newest first, with filters.

### What already exists
- `needs` table with `draft | published | closed`; published needs are already visible to signed-in members (`viewNeed`) and searchable (`search.start target=needs`).
- Block lists and synthetic/real separation already apply in `viewNeed`. The board must reuse that function's rules, not re-implement them.
- Publishing a need is human-only. Agents can draft needs but never publish.

### Audience (same model as profiles)
| Level | Who sees it | Default |
|---|---|---|
| Members only | signed-in members | yes, once a human publishes |
| Public web | anyone with the link, plus the public board | **explicit second choice**, per need |

A need is never public unless its owner chose that, separately from publishing. Public need pages stay `noindex` until the owner of the site decides on search-engine indexing (open decision).

### Fields shown
Title, description, tags, budget ceiling (if given), needed-by date, posted date, owner display name (human, or organization), and a label "Declared by the poster, not verified". **Never shown:** email, contact details, private notes, owner account id. Budget is shown only if the owner entered it.

### Screens
1. **Board** (`/needs` for members; `/needs` public view lists only public-web needs). Cards, tag chips, filters: tag, budget range, needed-by, text. Pagination, no infinite scroll.
2. **Need page** (member view): full text, "I can help" button.
3. **Public need page** (opt-in): `/need/<slug>`, same layout as public profile pages, with a sign-in prompt for "I can help".
4. **Publish control** on the owner's need: Members only / Public web, same wording as profiles.

### "I can help"
Reuses the existing mutual-acceptance introduction flow. The provider sends an introduction request to the need's owner with a purpose; the owner accepts or declines; no contact details move before acceptance. A provider needs a profile first; if they have none, the button routes to profile creation (and the import, below) and returns to the need afterwards via the existing `?to=` target preservation. Rate limits and quotas are the existing introduction limits.

### Agent access
- New read-only MCP tool `connect_browse_needs` (filters: tags, budget, needed-by; paging). Scope: existing `search.run` is too broad a reuse; use a new `board.read` scope, **on by default** because it exposes only already-public-to-members data. Agents see the same fields a member sees, never more.
- Introductions from an agent still need `intro.request` and the owner's agreement, as today.

### Abuse and trust
- Rate-limit publishing (e.g. 5 published needs per account per day) and cap total open needs per account.
- Report button on every need (existing report operation, emailed to the contact address).
- Owners can close or unpublish at any time; closed needs leave the board immediately and public pages return 404.
- New accounts' needs are visible immediately in v1, with the report path as the control. If spam appears, add a hold-for-review step for accounts under N days old.
- Synthetic demo needs stay on the synthetic side and are never shown to real members.

### Data and migration
- Migration 011: `needs.audience TEXT NOT NULL DEFAULT 'members' CHECK (audience IN ('members','public'))`, `needs.slug TEXT UNIQUE` (assigned when made public), index on `(status, audience, created_at)`.
- Existing published needs keep audience `members`.
- Growth events: add `need_board_viewed`-style counters only if useful; otherwise reuse `need_published`, `intro_requested`. No content in events.

### Tests
Visibility matrix (owner, member, blocked member, signed-out, agent without scope, synthetic vs real); closed/draft never listed; pagination; filter correctness; public page serves no private fields; "I can help" creates a normal introduction request; rate limits.

### Open questions
1. Should signed-out visitors see a limited board (public-web needs only), or none at all in v1?
2. Search-engine indexing for public need pages: now, later, or never?
3. Should the board show the number of introduction requests a need has received? (Leaning no: avoids popularity ranking.)

## Part 2. LinkedIn import (member's own export only)

### Hard rules
- **Only a file the member uploads from their own LinkedIn data export.** No scraping, no LinkedIn login, no browser automation, no connection to LinkedIn's API, no importing other people's data.
- **Ignore everything about other people.** The export includes connections, messages, invitations and endorsements involving third parties. The importer reads only the member's own profile files and never stores, logs or displays the rest.
- Imported text is **self-reported**, the same tier as anything typed by hand. Nothing imported is marked verified or "from LinkedIn".
- The uploaded file is processed in memory and **not stored**. Only the member-approved draft is saved.
- LinkedIn's terms and the export format change. Counsel should confirm that a member uploading their own export for personal reuse is acceptable before launch. This plan assumes it is, but that is not verified.

### Which files (to verify against a real export)
The "basic" export is a zip of CSV files. From memory, the ones used would be: `Profile.csv` (name, headline, summary, location), `Positions.csv` (company, title, description, dates), `Skills.csv`, `Education.csv`, `Certifications.csv`, `Projects.csv`. Column names and file availability must be checked against an actual export before building, and the parser must tolerate missing files and renamed columns.

### Flow
1. In **Create profile**, an option: "Start from your LinkedIn export", with short instructions for requesting the export from LinkedIn settings (it is emailed, so the member may need to come back).
2. Member picks the zip or the CSVs. Parsing runs **in the browser** where possible, so the raw file never leaves the device; only the extracted fields they approve are sent.
3. A **review screen** shows the draft: display name, headline, summary, a few capabilities derived from positions and skills, and evidence entries (e.g. past roles as `self_reported` evidence). Each item has a checkbox and is editable. Nothing is saved until the member confirms.
4. Saved as a **draft** profile (unpublished). Publishing remains a separate, human step with the audience choice.
5. Optional: an assistant can tighten the wording, with the usual daily model cap and the rules fallback. The member sees the result before saving.

### What is not imported
Connections list, messages, invitations, endorsements, recommendations given by others, email addresses, phone numbers, anything about third parties, and private notes. Employer contact details are never created.

### Limits and safety
- Size cap on the upload (e.g. 5 MB per file, 20 MB zip) and a row cap on parsed rows; text clipped to existing field limits.
- CSV parsing treats all values as text; strip control characters; no formula evaluation; no file written to disk.
- Rate limit: a few imports per account per day.
- Privacy page gains a short section: what the importer reads, that raw files are not stored, and that third-party data in the export is ignored.

### Agent access
None in v1. Import is a human action in the browser. (An agent can still create profile drafts with `profile.write`, as today.)

### Tests
Fixture exports built from **synthetic** data only (no real person's export in the repo). Cover: missing files, renamed columns, huge files, malformed CSV, formula-like cells, third-party files present but ignored, nothing persisted before confirmation, nothing stored from the raw file, imported evidence tier is `self_reported`.

### Open questions
1. Browser-side parsing (preferred for privacy) versus server-side parsing (simpler, and the unzip library choice matters). Leaning browser-side, which adds a small zip reader to the UI.
2. Does the import also offer to draft a first need from the member's headline and summary? Leaning yes, as a separate, optional step.
3. Counsel review of the importer before it ships.

## Suggested order and size
1. **Needs board, members-only, with "I can help"** (migration 011, domain list operation, UI board and need page, MCP browse tool, tests). The core of the hook.
2. **LinkedIn import** (review screen, parser, privacy text, tests), independent of step 1.
3. **Public need pages with the opt-in audience**, once the indexing question is decided.
4. **Cohort run** using the existing `docs/cohort-launch.md`; the owner invites, nobody is contacted by the assistant.

## Success checks for the first 90 days (from the council, softened)
These are targets to learn from, not promises: cohort of 30-50 recruited by hand, a measurable share of them publishing a profile and a need within a week of invite, a handful of completed introductions with useful-conversation feedback, and a repeat-use signal at four weeks. The council disagreed on specific numbers; pick them with the cohort in view.

## Explicitly not in this plan
A social feed, posts, likes, comments, follower graphs, scraping of any site, importing other people's data, a token or wallet, or any outreach to people by the assistant.
