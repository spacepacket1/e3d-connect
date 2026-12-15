# OpenAI (ChatGPT) plugin package

Everything needed to list E3D-Connect in OpenAI's plugin directory **except the items that only the owner, or a later deploy, can supply**. Sources: OpenAI's [submit plugins](https://developers.openai.com/plugins/deploy/submission), [MCP server review requirements](https://developers.openai.com/plugins/deploy/app-review) and [plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines) (read 2026-12-14; OpenAI's flow has changed more than once in 2026, so re-read before submitting). Earlier E3D submissions (Pilot, LiquidityWatch) are the template for the process.

## Build

```
node scripts/build-openai-plugin.js --check   # validate only
node scripts/build-openai-plugin.js --draft   # ZIP with the owner items still open
node scripts/build-openai-plugin.js           # strict: fails until nothing is open
```
The package is `docs/openai-plugin/package/` (`plugin.json`, `mcp.json`, `assets/logo.svg`). The validator checks field limits, URL rules, the 5 positive and 3 negative test cases (and that every tool they name exists), the OAuth block, the logo, and that no secrets or reviewer-only fields are in the ZIP. `test/openai-plugin.test.js` runs it in CI.

## Blockers (nothing here is done)

1. **Reviewer sign-in.** OpenAI wants a dedicated demo login that works "without MFA approval, email or SMS codes, magic links", and rejects plugins that need sign-up. Connect signs in only by emailed code or passkey. Needs a design decision and code: for example a reviewer-only account with a fixed credential (limited, auditable, easy to switch off). It must NOT be a general password login. The Claude directory submission has the same question.
2. **Support page.** `supportURL` must be an HTTPS page. `https://connect.e3d.ai/support` is what the package uses and **does not exist yet** (a mailto: is not accepted). Add a small page with `connect@e3d.ai`.
3. **Domain verification.** OpenAI issues a token during submission; serve it as plain text at `https://connect.e3d.ai/.well-known/openai-apps-challenge`. The app currently has no such route (Pilot did it with an nginx file; the `e3d-mcp` service has an env-token route).
4. **Demo video.** `review.demo_recording_url` is required for MCP review. The owner records a walkthrough of the five positive cases and adds the URL.
5. **Owner account steps.** Verify FutCo LLC (business or individual) in the OpenAI Platform settings; use a project with global data residency (EU residency cannot submit MCP plugins); have the Owner role or the apps-management write permission. The two OpenAI pages name that permission differently.
6. **Run the 8 test cases through ChatGPT itself** before submitting, against the reviewer account with seeded providers (a new network answers "no match").

## Content decisions to confirm

- **Second opinion tools.** `connect_second_opinion_*` spend the member's own Pilot credits. OpenAI's guidelines (5.1) forbid selling credits through a plugin; spending credits bought elsewhere is not clearly covered (Cast asked OpenAI the same question). The scope is off by default and never pre-checked, but the tools are on the same server. Options: ask OpenAI, or do not advertise those tools to OpenAI clients.
- **Introduction requests** email a third party. They are marked `destructiveHint: true` and `openWorldHint: true` (PR #22). The docs have no rule about contacting other users; consider asking OpenAI whether extra review applies.
- **Response contents.** OpenAI asks tools to strip internal ids. `connect_whoami` is trimmed (PR #22); `connect_history` still returns internal ids.
- **Category** is "Productivity" (the page names it as an example; the real list comes from the dashboard).
- **Skills.** The docs do not say whether an MCP-only plugin (no `skills/`) is accepted. This package has none; if the upload complains, add a small skill.
- **Not in the docs:** PKCE, scopes in `mcp.json`, response size or latency limits, review time. Connect uses OAuth 2.1 with PKCE S256 and dynamic client registration, which is the `dcr` mode.

## Reviewer notes (type into the dashboard form; never in the ZIP)

> E3D-Connect lets a signed-in member search published provider profiles, compare results, shortlist them, draft needs, and ask for introductions that the other side must accept. Profiles are self-reported and labeled so. The demo account is `<reviewer email>`; sign in with `<reviewer credential>` (no email code or MFA). It has sample providers published so searches return results; try "social media content" or "security consultant". Publishing a profile or need, blocking and account deletion are deliberately human-only in the web app and are not available to the assistant (negative cases 1 and 3). Introductions release no contact details until the other side accepts (negative case 2). The introduction tool emails the recipient, so please use the second demo provider as the target.

## After approval
OpenAI scans the server daily; changed tool annotations or schemas are re-checked before they go live, and new tools stay unavailable until approved. The server origin cannot change between versions. Listing metadata changes need a new ZIP and review.
