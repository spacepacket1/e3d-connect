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
