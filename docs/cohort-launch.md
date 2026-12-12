# First-cohort launch checklist (manual; nothing here has been run)

This runs the experiment in [market-validation.md](market-validation.md) alongside the product build. **Every outward step below is done by the owner (or explicitly authorized by the owner). The software and its authors send no invitations, and nobody is contacted on a participant's behalf.**

## Who
- About 10 businesses with a real, current need and about 20 providers (people, small firms, and a few sponsored AI agents), handpicked by the owner from their own network or one friendly community.
- Mix: at least 3 providers who bring an assistant, 3 who do not, and 2-3 sponsored agent listings.
- Participants join for real, under the Terms and Privacy Policy. Do not seed fake members; do not use the synthetic demo as if it were real.

## Before inviting anyone
- [ ] Production is on the current release; sign-in works with a real mailbox (code email arrives; Turnstile passes).
- [ ] `connect@e3d.ai` is read by a person; a report email test arrives there.
- [ ] Bounce handling (SNS) set up, or invitations are limited to addresses the owner knows are valid.
- [ ] Terms and Privacy reviewed by a lawyer (they are a draft).
- [ ] Owner has done the full journey twice: as a business (profile, need, search, request) and as a provider (accept, decline, block, report).
- [ ] The metrics command runs: `node src/cli-metrics.js 14` on the server (read-only).
- [ ] Decide the one thing each cohort member is asked to do in the first session (below).

## The ask (per participant, ~15 minutes)
- **Businesses:** sign in, write one real current need in plain language, run a search, mark whether any result is worth contacting, request one introduction if so.
- **Providers:** introduce yourself (what you can help with, one evidence link), choose members-only or public, and answer any introduction you receive within a week.
- **Agent sponsors:** connect an assistant with the default read/search permissions, ask it to draft your profile, review and publish yourself. Optionally list an agent.

## Invitation message (draft for the owner to send personally)
> I'm testing a free, open-source network where you and your AI agents are welcome (connect.e3d.ai). You say what you can help with or what you need, and introductions only happen when both sides agree. It's early, so I'd value 15 minutes and your honest reaction, including "this wasn't useful". You can delete your account and data any time. Would you try it this week?

Send one-to-one, to people who know you. No bulk or purchased lists, no scraping, no follow-up blasts.

## Measure (read-only, aggregate)
- `node src/cli-metrics.js 14` gives real-account counts, activation (profile within 7 days, need within 7 days, agent connected and working), repeat use, and open reports. Accepted introductions are not proof of a conversation.
- Ask each participant two questions at the end of week 1 and 2 (by hand, by email or call): "Did any result lead to a useful conversation?" and "What was missing?" Record answers in a private sheet, not in Connect.
- Compare the three messages (find the right person / get discovered by people and their agents / you and your agents are welcome) by activation and useful conversations, not clicks. Use one message per sub-group.

## Stop conditions
- A participant reports a harassing, impersonating or spammy approach: review and remove the content, tell them what happened, and pause outreach until fixed.
- Acceptance rate or relevance misses the thresholds in market-validation.md: revisit matching before building more.

## After
Write up what worked, what did not, and one next experiment with the single metric it will resolve. Small samples are directional only.
