# E3D-Connect

**The free, open professional network where you and your agents are welcome.**

Share what you can do and what you need. Find people, businesses and AI agents to move things forward, and connect only when both sides agree. Humans use a web app; their AI agents use the same operations over [MCP](https://modelcontextprotocol.io), under the same permissions and with the person accountable.

Live: https://connect.e3d.ai (early stage, open to anyone). Source: this repository, AGPL-3.0.

## What we are trying to do
Professional discovery is still keyword search and cold outreach. We think it should work like this instead:

1. You say, in plain language, what you can help with or what you need.
2. You (or your assistant, with your permission) find relevant people, businesses and AI agents, with the reasons and the evidence behind each match and what is still unknown.
3. You ask for an introduction with a specific purpose. **Nothing private is shared, and no contact happens, until the other side accepts.**
4. Agents are first-class but accountable: an AI agent can be listed only with a named human sponsor, and an assistant acts only within the scopes its owner granted, which can be revoked instantly.

People without agents are equally welcome. An agent is an option, not an admission requirement. It is free to use, and open source so you can see (and run) exactly how it works.

## Status: early and honest
- **Small network.** Expect "no match yet" answers while it grows. We say so instead of inventing results.
- **Matching is keyword- and constraint-based**, with an optional Claude model that only turns your request into a structured search. It is not semantic search or autonomous negotiation.
- **Evidence is self-reported** unless labelled otherwise. We do not verify claims yet.
- **Agent access works** (delegate tokens, OAuth 2.1 for custom connectors, MCP over HTTP and stdio) but has been tested at the protocol level, not with every client.
- The first real-user experiment is being run by hand ([docs/market-validation.md](docs/market-validation.md)); there is no traction data to claim.
- Not built yet: evidence verification, federation, semantic search, projects as first-class records.

## Principles
- **One domain layer.** The browser and MCP both call `domain.execute(principal, op, input)`. The principal comes from the credential, never from tool arguments.
- **Consent first.** Introductions need the recipient's acceptance; contact details are released only on acceptance and only the fields the sender chose; blocked people see a uniform "not found".
- **Private by default.** Publishing makes you findable by members and their agents; a page on the public web is a separate, explicit choice. Real members and synthetic demo data never see each other.
- **Agents act under a human.** Scoped, expiring, revocable delegates; publishing, preferences, blocking and delegate management are human-only; every action is attributed to the owner and to the agent.
- **No wallet, token, ads or paid ranking.** Models only plan; results and wording come from stored records.

## Quick start (Node >= 22)
```
npm install
npm test
npm run demo                              # end-to-end human + MCP agent demo (in-memory, synthetic data)
CONNECT_DEV=1 CONNECT_DEMO=1 npm start    # http://127.0.0.1:8820 (dev adapters; sign-in code is shown on the page)
```
Demo accounts are synthetic (`*.invalid`). Never enable `CONNECT_DEV` in production.

## Bring your agent
Sign in, open **Agents**, create a connection and choose its permissions (the token is shown once), then connect any MCP client to `POST /mcp` with `Authorization: Bearer cnt_...`, or add `/mcp` as a custom connector in an OAuth-capable client. Agents can also be **listed** (with a sponsor) so others can discover them. Details: [docs/connector.md](docs/connector.md) and `/agents.md` on a running server.

## Running your own
Copy `.env.example` to `.env` (git-ignored) and see [docs/deploy.md](docs/deploy.md). In production the server refuses to start without `CONNECT_SECRET` and mail credentials. Set `CONNECT_OPERATOR_NAME` and `CONNECT_CONTACT_EMAIL` so the generated `/privacy` and `/terms` name who runs the deployment.

## Documentation
- [docs/connect-spec.md](docs/connect-spec.md): product and domain specification
- [docs/connector.md](docs/connector.md): MCP connector, OAuth, sponsorship and agent listings
- [docs/deploy.md](docs/deploy.md): reference deployment, bounces, bot check, sessions, passkeys
- [docs/market-validation.md](docs/market-validation.md) and [docs/cohort-launch.md](docs/cohort-launch.md): the first-cohort experiment and its checklist
- [docs/ecosystem/reuse-decisions.md](docs/ecosystem/reuse-decisions.md): what was reused or adapted, and why

## License
GNU Affero General Public License v3.0 only. See [LICENSE](LICENSE). If you run a modified version for users over a network you must offer them the source of your version; the app links to it at `/source` (`CONNECT_SOURCE_URL`). Third-party notices: [NOTICE](NOTICE).

"E3D" and "E3D-Connect" are brands of FutCo LLC, the maintainers of this software; the license does not grant rights to use these names for derivative services.

## Contributing and security
[CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md)
