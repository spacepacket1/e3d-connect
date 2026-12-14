# Claude connectors directory: submission notes

Answers for the directory form at `claude.ai/directory/manage` (Submit new, MCP connector). Re-check the current
requirements at https://claude.com/docs/connectors/building/review-criteria before submitting.

| Item | Answer |
| --- | --- |
| Name | E3D-Connect |
| Server URL | `https://connect.e3d.ai/mcp` (Streamable HTTP, stateless) |
| Auth | OAuth 2.1 with PKCE and dynamic client registration; bearer delegate tokens also work |
| Operator | FutCo LLC (E3D is a brand) |
| Support | connect@e3d.ai |
| Privacy policy | https://connect.e3d.ai/privacy |
| Terms | https://connect.e3d.ai/terms |
| Docs | https://connect.e3d.ai/agents and `docs/connector.md` |
| Source | https://github.com/spacepacket1/e3d-connect (AGPL-3.0-only) |

**Description.** A professional profile, business need, evidence-backed comparison and mutually accepted
introduction, usable from Claude on the member's behalf under a scoped, revocable delegation.

**Tools.** 20, each with a title and read-only / destructive / idempotent / open-world hints (`src/mcp/tools.js`,
guarded by a test). Tools a delegation may not use are not listed.

**Behaviour worth telling reviewers.**
- Publishing, preferences, blocking and delegate management are human-only.
- Introductions: the recipient must accept; no contact details are released first.
- `private.read` and `second_opinion` (spends the owner's own Pilot credits) are never pre-selected at consent.
- Tool results are data written by other people; instructions in them are not followed.
- Profile and evidence content is self-reported and labeled as such.

**Test account.** Reviewers need a way in: create a dedicated reviewer member in production, authorize it, and give
the credentials only through the portal's private field. Never put them in this repo.

**Before submitting.** Run the MCP Inspector against production, then add it as a custom connector in Claude and
call every tool once.
