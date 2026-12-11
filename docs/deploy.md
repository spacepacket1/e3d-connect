# Deploying E3D-Connect

A reference deployment on a single Linux host (Node >= 22, nginx, systemd, SQLite). Adjust for your environment. Never commit the environment file.

## Layout
- Code: `/opt/connect/releases/rN` (from `git archive`), symlink `/opt/connect/current`.
- Node: **>= 22** (the `better-sqlite3` 13 native module requires it). If the host default is older, keep a pinned binary at `/opt/connect/node/node`.
- Service: `deploy/connect.service` (own `connect` user, loopback `127.0.0.1:3016`, systemd hardening, memory/CPU caps). Data: `/var/lib/connect/connect.db` (mode 0700).
- Environment: `/etc/connect/connect.env` (root:connect, 0640). Required in production: `CONNECT_SECRET` (32+ random chars), `CONNECT_BASE_URL`, `HOST=127.0.0.1`, `PORT`, `CONNECT_DB`, SES credentials (`CONNECT_SES_ACCESS_KEY_ID`, `CONNECT_SES_SECRET_ACCESS_KEY`, `CONNECT_SES_REGION`) and a verified sender `CONNECT_MAIL_FROM`. Optional: `ANTHROPIC_API_KEY`, `CONNECT_MODEL`, `CONNECT_LOG=1` (JSON request log without tokens, codes or bodies), `CONNECT_SOURCE_URL` (see below). Never set `CONNECT_DEV=1` in production (the server refuses to start with a real mailer).
- nginx: `deploy/nginx-connect-http.conf` first (ACME challenge), then `deploy/nginx-connect.conf` after issuing a certificate (certbot webroot). The templates contain an `@OWNER_IP@` allowlist: keep it for a private preview, remove the `allow`/`deny` lines to open the site publicly (review rate limits and abuse handling first).

## Update (always through GitHub)
Code reaches the server only by pulling a pushed commit from GitHub, never by copying files from a workstation.
1. Commit and push to GitHub; tag the release (e.g. `v0.4.0`) or note the commit SHA.
2. On the server: `git clone --depth 1 --branch <tag> https://github.com/spacepacket1/e3d-connect.git /opt/connect/releases/rN` (or fetch the exact SHA), then verify `git -C /opt/connect/releases/rN rev-parse HEAD` equals the expected SHA and the tree is clean. `npm ci --omit=dev` with the Node >= 22 binary on `PATH`.
3. Back up the database (stop the service, copy `connect.db` and any `-wal`/`-shm`).
4. Repoint `current`, `systemctl restart connect`, check the journal and `/healthz`. Record the deployed SHA in your ops notes.
Migrations in `src/migrations/` run automatically at start.

## Running a modified version (AGPL-3.0)
If you run a modified version for users over a network, you must offer them the Corresponding Source of **your** version (AGPL section 13). The app serves `/source`, a redirect to `CONNECT_SOURCE_URL` (default: this project's repository). Point it at your fork.

## Bounces and complaints (recommended before opening sign-up)
SES reputation depends on not mailing addresses that bounce or complain. Connect keeps a suppression list (`mail_suppressions`); addresses on it are never mailed again and the caller cannot tell.
1. Create an SNS topic and an SES configuration set (or identity notifications) that publishes **Bounce** and **Complaint** events to it.
2. Set `CONNECT_SNS_TOPIC_ARNS` to the topic ARN. Messages whose `TopicArn` is not listed are refused, whatever their signature.
3. Subscribe `https://YOUR-SERVER/api/ses/events` (HTTPS). The server logs the one-time confirmation URL to stderr; open it once to confirm. Nothing is fetched automatically.
Signatures are verified against an `sns.<region>.amazonaws.com` certificate before anything is acted on. Only permanent bounces and complaints suppress.

## Bot check on sign-in
Create a Cloudflare Turnstile widget for your hostname and set `CONNECT_TURNSTILE_SITEKEY` and `CONNECT_TURNSTILE_SECRET`. Sign-in then requires a passed check before any code is created or mailed; if the verifier is unreachable sign-in fails closed. The static-file CSP adds `challenges.cloudflare.com` only when enabled. Update your privacy notice: Cloudflare sees the visitor's request to the widget.

## Audit log integrity
`audit_log` entries are hash-chained (each row stores the previous row's hash). The server verifies the chain at start-up and logs `[audit] chain ok ... head <hash>`; record the head somewhere outside the database (it is the only way to detect deletion of the newest rows). `domain.verifyAuditChain()` re-verifies on demand.

## Connecting claude.ai and other OAuth clients
Connect is an OAuth 2.1 authorization server for its own MCP endpoint (authorization code + PKCE S256, public clients, dynamic registration at `/oauth/register`, metadata at `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource`). In claude.ai add a custom connector with URL `https://YOUR-SERVER/mcp`. The person signs in, chooses scopes on a consent screen, and the grant becomes a short-lived (1 hour, refreshable) delegate named `OAuth: <app>` that appears under **Agents** and can be revoked at any time. The server must be reachable from the internet for claude.ai to connect.

## Browser sessions
The web UI keeps its session in an `HttpOnly`, `SameSite=Lax` cookie (`__Host-cn_session`, `Secure`, 30 days) that page scripts cannot read; with a non-https `CONNECT_BASE_URL` (development) it is `cn_session` without `Secure`. Cookie-authenticated writes must send `X-Requested-With: connect-ui` and a matching `Origin`. Agents and scripts use bearer tokens, never the cookie, and `/mcp` ignores cookies. People can see and end their sessions from the Introductions screen; ending one revokes it server-side.

## Passkeys
People can add a passkey (WebAuthn, discoverable credential, user verification required, no attestation) after signing in with an emailed code, then sign in with it alone. The relying-party ID is the hostname of `CONNECT_BASE_URL`, so changing the domain invalidates existing passkeys; use https in production (browsers allow plain http only on `localhost`). Adding or removing a passkey requires a sign-in from the last 15 minutes. Only public keys are stored (`passkeys` table); the emailed code remains the recovery path. Library: `@simplewebauthn/server` (MIT).
