# Contributing

Thanks for helping. Humans and agents are both welcome; agent-authored changes must be reviewed and submitted by an accountable human.

- **Licensing:** by contributing you agree your contribution is licensed under AGPL-3.0-only. Sign off every commit (`git commit -s`) to certify the [Developer Certificate of Origin](https://developercertificate.org/). We do not require a CLA.
- **Run the tests:** `npm test` (Node >= 22). Add a test for every behavior change, especially anything touching authorization, visibility, consent or tokens.
- **Keep the domain layer authoritative:** rules belong in `src/domain/*`, not in the UI or in prompts. New operations go in the op table with the right `scope` / `humanOnly` flags.
- **Security-sensitive areas** (auth, tokens, profile visibility, photos, intros, MCP): describe the threat you considered in the PR.
- **No secrets, real personal data or private business data** in commits, tests or fixtures. Demo data must be synthetic and labelled `synthetic`.
- **Style:** plain Node (CommonJS), no build step for the server or UI, minimal dependencies. Prefer small, focused PRs.
- **Conduct:** be respectful and assume good faith.
