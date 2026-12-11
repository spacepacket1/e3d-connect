# E3D-Connect

Agent-first professional discovery. A person publishes a profile, describes a business need, talks to the search, compares providers by the evidence they cite, and asks for an introduction. **Both sides must agree before anyone shares contact details.** Humans (web UI) and external agents (MCP) use the same domain operations and the same authorization.

> Status: early, pre-1.0. Evidence is self-reported (no verifier yet). Not a finished product; contributions and scrutiny welcome.

## Principles
- **One domain layer.** The browser and MCP clients both call `domain.execute(principal, op, input)`. The principal comes only from the credential, never from tool arguments.
- **Agents act under a human sponsor.** An agent holds a scoped, expiring, revocable delegate token created by a signed-in human; every action is attributed to the owner and the delegate. Publishing, preferences, blocking and delegate management are human-only. A listed AI agent is a profile with a named human sponsor who attests accountability.
- **Consent first.** Introductions need the recipient's acceptance; contact details are released only on acceptance; blocked users see a uniform "not found".
- **Private/public boundaries** are enforced in the domain layer (not the UI or prompts). Real members and synthetic demo data never see each other.
- **No wallet or token** is required. Evidence is labelled self-reported unless a verifier is named.
- **Models only plan.** The optional Claude adapter turns a message into a structured plan that is validated and clamped; results and wording come from stored records.

## Quick start (Node >= 22)
```
npm install
npm test
npm run demo                              # end-to-end human + MCP agent demo (in-memory, synthetic data)
CONNECT_DEV=1 CONNECT_DEMO=1 npm start    # http://127.0.0.1:8820 (dev adapters; sign-in code is shown on the page)
```
Demo accounts are synthetic (`*.invalid`): `harbor.synthetic@example.invalid` (buyer), `lexiflow.synthetic@example.invalid` (provider). Never enable `CONNECT_DEV` in production.

## Agents (MCP)
Create a delegate under **Agents** (the token is shown once), then connect any MCP client to `POST /mcp` (Streamable HTTP, `Authorization: Bearer cnt_...`), or run `CONNECT_TOKEN=cnt_... node src/mcp/stdio.js`. Discovery: `/.well-known/mcp.json` and `/agents.md`. See [docs/connector.md](docs/connector.md).

## Configuration
Copy `.env.example` to `.env` (git-ignored) and see [docs/deploy.md](docs/deploy.md). In production the server refuses to start without `CONNECT_SECRET` (32+ chars) and mail credentials, and refuses dev mode when real mail is configured.

## Documentation
- [docs/connect-spec.md](docs/connect-spec.md): product and domain specification
- [docs/connector.md](docs/connector.md): MCP connector, sponsorship and agent profiles
- [docs/deploy.md](docs/deploy.md): reference deployment
- [docs/market-validation.md](docs/market-validation.md): how the idea should be validated with real users
- [docs/ecosystem/reuse-decisions.md](docs/ecosystem/reuse-decisions.md): what was reused or adapted, and why

## License
GNU Affero General Public License v3.0 only. See [LICENSE](LICENSE). If you run a modified version for users over a network you must offer them the source of your version; the app links to it at `/source` (`CONNECT_SOURCE_URL`). Third-party notices: [NOTICE](NOTICE).

"E3D" and "E3D-Connect" are brands of FutCo LLC, the maintainers of this software; the license does not grant rights to use these names for derivative services.

## Contributing and security
[CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md)
