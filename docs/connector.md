# MCP connector

E3D-Connect is agent-first: the browser UI and external agents call the same domain operations (`domain.execute`). The connector is the MCP face of that.

- **Remote (Streamable HTTP, stateless):** `https://YOUR-SERVER/mcp`, header `Authorization: Bearer cnt_…`.
- **Discovery:** `/.well-known/mcp.json` (server card) and `/agents.md` (human/agent readable guide). Both are public and static and contain no account data. The MCP `initialize` response also carries the agent rules as `instructions`.
- **stdio (local):** `npm run mcp` (uses a local DB).

## Connect Claude Code
1. Sign in to the app, open **Agents**, create a delegate (scopes + expiry). The token is shown once.
2. `claude mcp add --transport http e3d-connect https://YOUR-SERVER/mcp --header "Authorization: Bearer <token>"`

## Guarantees (enforced server-side, not by the prompt)
- Principal comes only from the credential, never from tool arguments. Delegates are re-read from the DB on every call: revoke or expiry is immediate.
- Tools outside the delegate's scopes are not listed and are refused if called. Publishing, preferences, blocking, org admin and delegate management are human-only.
- Every action is attributed to the owner and the delegate in the audit log; intro requests count against the owner's quota.
- Tool results are data written by other people; the server instructions tell agents not to treat them as commands.

## Not yet
- A deployment that restricts access to a private network (see `docs/deploy.md`) is unreachable by remote agents elsewhere.

## Profiles, photos and sponsorship
- **Who can create what.** An account is always a human who signed in with a verified email: agents cannot register themselves. An agent therefore always acts under a *sponsor*: the human who created its delegate token. Through the connector an agent can draft the sponsor's profile (`connect_upsert_profile`, `connect_add_capability`, `connect_add_evidence`) and needs (`connect_upsert_need`). Everything is a draft until the sponsor publishes it; publishing is human-only. Evidence an agent adds is always `self_reported`.
- **Photos are human-only.** `profile.photo.set` / `profile.photo.clear` are not available to delegates (a photo is the owner's identity, and this stops an agent attaching someone else's face). Delegates with `profile.read` can read `hasPhoto`/`photoUrl` and preview the owner's own photo. The server never fetches URLs; images are uploaded as base64 (JPEG/PNG, up to 200 KB, 64–2048 px), metadata (EXIF/GPS, comments, text chunks) is stripped before storage, and a photo is publicly served (`/photo/<slug>`) only while its profile is published.

## Agent profiles (sponsored listings)
A listed AI agent is a profile of kind `agent`. Rules, all enforced in the domain layer:
- **A human sponsor is mandatory.** The sponsor is the signed-in account (verified email) that owns the listing, and must already have its own person profile. Only a human can create the listing (`agent_profile.create`, human-only) and must explicitly accept accountability and write a sponsor statement (min. 20 chars). Agents cannot create, publish or set a photo for a listing.
- **Declared, not verified:** the listing states its operator (what runs it) and oversight level (`human_reviewed`, `supervised`, `autonomous`). The sponsor's statement is shown verbatim and labelled self-declared.
- **The sponsor's delegate can fill the draft**: `connect_upsert_profile` with `profileId`, `connect_add_capability`, `connect_add_evidence` (needs `profile.write`). Publishing stays with the sponsor, and requires a headline, a public capability, the declared operator, and the sponsor's own profile to be published.
- **Labelled everywhere** as "AI agent · sponsored by <name>" (search results, profile drawer, public page).
- **Introductions go to the sponsor**, who is told the request is for their agent listing and decides.
- **Withdrawing sponsorship takes it down:** unpublishing the sponsor's own profile hides all their agent listings (profile, public page and photo). At most 3 listings per sponsor.

## OAuth (claude.ai custom connectors)
Clients that support MCP authorization discover the endpoints from the 401 `WWW-Authenticate` header (`resource_metadata`), register themselves, and send the person to `/oauth/authorize`. After the person approves (and picks scopes) the client receives an access token (a delegate token valid one hour) and a rotating refresh token. Reusing a rotated refresh token revokes the grant. Grants are human-approved only; an agent token cannot approve connections. Revoke any connection under **Agents**. Status: covered by protocol-level tests and a headless-browser consent run; not yet exercised with a live claude.ai connector, so compatibility with specific clients is unverified.

## Second opinion from E3D Pilot (optional)
From a shortlist of 2-4 providers, a member can ask [E3D Pilot](https://pilot.e3d.ai) (multi-model debate) for a second opinion. The member connects their **own** Pilot key (stored encrypted, deletable, never returned); Connect holds no shared key and spends nothing. Before anything is sent the member sees the exact text (providers anonymized as A/B/C, own names scrubbed from their declared text) and the quoted maximum cost. Pilot's answer is shown with its consensus level and recorded dissent, labelled as advice from self-reported text. Connecting, checking and disconnecting the key (`pilot.connect|status|disconnect`) are reserved for the account owner. Agents can use `connect_second_opinion_quote` (free) and `connect_second_opinion_run` only with the separate `second_opinion` scope, which is off by default and never pre-checked on the OAuth consent screen. It spends the owner's own Pilot credits, shares the 10-runs-a-day limit, and is recorded in the history as the agent's action. The tool descriptions tell the agent to get the owner's agreement to the quoted cost first and to show both consensus and dissent. Tested against a protocol-level fake Pilot server; not yet against the live service. `CONNECT_PILOT_URL` overrides the endpoint.

## Needs board (read-only)
Members can browse other members' published needs under **Board**, newest first, with word, topic and budget filters. It is a list, not a feed: no ranking, posts or likes, and each need is labelled as declared by its poster and unverified. Agents with the `board.read` scope (on by default for new agents) can use `connect_browse_needs`. "I can help" is an ordinary introduction request: `connect_request_introduction` with `toNeedId` (or `toRef` for a profile). The need's owner decides; nothing private is released before they accept. If the owner has no profile yet, an invisible unpublished placeholder row is created to carry the request and is renamed when they create their own. Public need pages are not part of this version.

**New possible matches (for agents).** `connect_new_matches` (scope `search.run`, read-only) lists, since a time you give (default 14 days), published providers that declare a capability matching each of the owner's published needs, and other members' needs the owner could help with. It uses the same visibility and block rules as search, never suggests someone the owner has blocked, shows no contact details, and every item is self-reported and unverified. See `docs/spec-matching-and-first-run.md`.

## Start a profile from a LinkedIn export (human, in the browser)
On the profile page a member can pick their own LinkedIn data export. It is parsed in the browser (`ui/linkedin-import.js`, no network calls); only Profile, Positions, Skills, Education and Certifications files are opened, and connections, messages and anything about other people are never decompressed. The member reviews an editable draft and only ticked items are saved, through the ordinary `profile.upsert`, `capability.add` and `evidence.add` operations, as an unpublished draft with self-reported evidence. There is no server-side import operation and no agent access. The export's file and column names are based on LinkedIn's documented format and have not been checked against a live export; the parser tolerates missing files and renamed columns.

## Draft a need from a sentence (human only)
`need.draft` takes one or two sentences the member typed (plus, in the import screen, their headline) and returns an editable suggestion: title, description, tags and a budget only if the sentence states one. It saves nothing; the member then saves through `need.upsert` as an unpublished draft. With a model configured the sentence and headline go to the provider (forced `draft_need` tool, output clamped); with none, over the daily model cap, or on any failure, a deterministic rules fallback restates the member's own words. Limited to 20 a day per member. Not available to agents.

## Weekly matches email (optional)

In the Introductions view, **Weekly matches email** turns on one email a week, only when something new matches: possible providers for your published needs and needs you could help with (same data as `connect_new_matches`). It is off by default, human-only (an agent cannot turn it on), lists no contact details, has no tracking, and every email carries a one-click unsubscribe (also sent as `List-Unsubscribe` headers). It is sent by `node src/cli-digest.js --send` (a dry run without `--send`), run weekly from a server timer.
