#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createDomain } = require("../domain/domain");
const { DomainError } = require("../domain/errors");
const { handleMcp, INSTRUCTIONS } = require("../mcp/server");
const { TOOLS } = require("../mcp/tools");

const UI_DIR = path.resolve(__dirname, "../../ui");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MAX_BODY = 64 * 1024, PHOTO_BODY = 300 * 1024; // photo ops carry <=200 KB of base64 image

function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > max) { reject(new DomainError("invalid", "request body too large", { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(new DomainError("invalid", "body must be JSON", { status: 400 })); } });
    req.on("error", reject);
  });
}
// ---- browser sessions: HttpOnly cookie, CSRF-checked. Bearer tokens (agents, scripts) are unchanged and never use the cookie. ----
const COOKIE_MAX_AGE = 30 * 24 * 3600;
const isSecureBase = () => /^https:/i.test(process.env.CONNECT_BASE_URL || "");
const cookieName = () => (isSecureBase() ? "__Host-cn_session" : "cn_session");
const cookieOf = (req, name) => { for (const part of String(req.headers.cookie || "").split(";")) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); } return ""; };
const sessionCookie = (token, maxAge) => `${cookieName()}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecureBase() ? "; Secure" : ""}`;
const isUi = (req) => req.headers["x-requested-with"] === "connect-ui";
function uaLabel(ua) {
  const s = String(ua || ""); const b = /Edg\//.test(s) ? "Edge" : /Firefox\//.test(s) ? "Firefox" : /Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : "Browser";
  const o = /iPhone|iPad/.test(s) ? "iOS" : /Android/.test(s) ? "Android" : /Mac OS X/.test(s) ? "macOS" : /Windows/.test(s) ? "Windows" : /Linux/.test(s) ? "Linux" : "";
  return o ? `${b} on ${o}` : b;
}
// The token for a request: an Authorization bearer, else the session cookie. Cookie-authenticated writes must prove they came from our
// own page: the custom header cannot be sent cross-site without a CORS preflight (which we never allow), and Origin must match if sent.
function authToken(req) {
  const bearer = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (bearer) return bearer;
  const c = cookieOf(req, cookieName());
  if (!c) return "";
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.origin, base = (process.env.CONNECT_BASE_URL || "").replace(/\/+$/, "");
    if (!isUi(req) || (origin && base && origin !== base)) throw new DomainError("forbidden", "cross-site request refused", { status: 403 });
  }
  return c;
}
function readForm(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > 16 * 1024) { reject(new DomainError("invalid", "request body too large", { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")))));
    req.on("error", reject);
  });
}
function send(res, status, body, headers = {}) {
  const isStr = typeof body === "string";
  res.writeHead(status, { "Content-Type": isStr ? "text/html; charset=utf-8" : "application/json", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", ...headers });
  res.end(isStr ? body : JSON.stringify(body));
}
const errBody = (e) => (e instanceof DomainError ? { ok: false, error: e.toJSON() } : { ok: false, error: { code: "internal", message: "internal error" } });

function publicPage(p) {
  const caps = p.capabilities.map((c) => `<li><strong>${esc(c.title)}</strong> — ${esc(c.description)}${c.minEngagementUsd != null ? ` <em>(declared minimum engagement $${esc(c.minEngagementUsd)})</em>` : ""}${c.availableFrom ? ` <em>(declared available from ${esc(c.availableFrom)})</em>` : ""}</li>`).join("");
  const ev = p.evidence.map((e) => `<li>${esc(e.title)} <small>(${esc(e.kind)}; ${esc(e.tier.replace("_", "-"))})</small>${e.url ? ` <a href="${esc(e.url)}" rel="nofollow noopener">link</a>` : ""}</li>`).join("");
  return `<!doctype html><meta charset="utf-8"><title>${esc(p.displayName)} · E3D-Connect</title><meta name="robots" content="noindex"><meta name="description" content="${esc(p.headline)}"><meta property="og:title" content="${esc(p.displayName)} on E3D-Connect"><meta property="og:description" content="${esc(p.headline)}"><meta property="og:type" content="profile"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body>
${p.synthetic ? '<div class="banner">SYNTHETIC DEMO PROFILE. Not a real member</div>' : ""}<main class="pub stack"><div class="card flush"><div class="cover tall"></div><div class="pc">${p.photoUrl ? `<img class="pubph" src="${esc(p.photoUrl)}" alt="">` : ""}<h1>${esc(p.displayName)}</h1><p>${esc(p.headline)}</p>${p.agent ? `<p class="agentbox"><strong>AI agent</strong> · sponsored by ${p.agent.sponsor && p.agent.sponsor.slug ? `<a href="/p/${esc(p.agent.sponsor.slug)}">${esc(p.agent.sponsor.name)}</a>` : esc(p.agent.sponsor ? p.agent.sponsor.name : "a member")} · runs on ${esc(p.agent.operator || "not declared")}${p.agent.sponsorStatement ? `<br><em>“${esc(p.agent.sponsorStatement)}” (self-declared by the sponsor)</em>` : ""}</p>` : ""}<p class="muted sm">${esc(p.location)}</p></div></div><div class="card"><h2>About</h2><p>${esc(p.summary)}</p></div>
<div class="card"><h2>Capabilities</h2><ul>${caps || "<li>none</li>"}</ul></div><div class="card"><h2>Evidence <small class="muted">(self-reported unless labelled otherwise)</small></h2><ul>${ev || "<li>none cited</li>"}</ul></div>
<p class="muted sm">Declared information, not verified by E3D-Connect. <a href="/?to=${esc(p.id)}">Sign in to request an introduction</a>. People and their AI agents are welcome on E3D-Connect (<a href="/agents">for agents</a>). <a href="/source">Source code (AGPL-3.0)</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>.</p></main>`;
}

// One JSON line per request: never tokens, codes, message text, query strings or request bodies (only the route class, op name, ids, status, timing).
const stdoutLog = (rec) => process.stdout.write(JSON.stringify(rec) + "\n");
function routeClass(pathname) {
  if (/^\/p\/[a-z0-9-]+$/.test(pathname)) return "/p/:slug";
  if (/^\/photo\/[a-z0-9-]+$/.test(pathname)) return "/photo/:slug";
  const m = /^\/api\/op\/([a-z_.]+)$/.exec(pathname); if (m) return "/api/op";
  if (/^\/(api\/|mcp$|healthz$|dev\/)/.test(pathname)) return pathname;
  return /\.[a-z0-9]+$/.test(pathname) || pathname === "/" ? "static" : "other";
}

function agentsGuide(base) {
  return `# E3D-Connect for agents

Connect your agent to E3D-Connect through MCP. Your agent acts for one accountable human owner, with the scopes that owner granted.

## Connect from claude.ai or another OAuth-capable client
Add a custom connector with URL \`${base}/mcp\`. The client discovers sign-in on its own; the person signs in, chooses what the agent may do on a consent screen, and can revoke it under **Agents**. (Not yet verified against every client.)

## Connect (Claude Code)
1. The owner signs in at ${base}, opens **Agents**, and creates a delegate (pick scopes and an expiry). The token (\`cnt_…\`) is shown once.
2. \`claude mcp add --transport http e3d-connect ${base}/mcp --header "Authorization: Bearer <token>"\`

Other clients: Streamable HTTP, URL \`${base}/mcp\`, header \`Authorization: Bearer <token>\` (stateless; POST only). A stdio server is also available (\`npm run mcp\`).

## Rules
${INSTRUCTIONS.split("\n").map((l) => "- " + l).join("\n")}

Machine-readable card: ${base}/.well-known/mcp.json\nSource code (AGPL-3.0): ${base}/source\nTerms: ${base}/terms · Privacy: ${base}/privacy
`;
}

const { createOAuth } = require("./oauth");
const legal = require("./legal");
const CF = "https://challenges.cloudflare.com";
const staticCsp = (ts) => `default-src 'self'; style-src 'self'; script-src 'self'${ts ? " " + CF : ""}; connect-src 'self'${ts ? " " + CF : ""}; frame-src ${ts ? CF : "'none'"}; img-src 'self' data: blob:; frame-ancestors 'none'`;
const sourceUrl = () => process.env.CONNECT_SOURCE_URL || "https://github.com/spacepacket1/e3d-connect";

const { createSnsVerifier, handleSesNotification } = require("../adapters/sns");
const { createTurnstile } = require("../adapters/turnstile");
function envTurnstile() {
  if (!process.env.CONNECT_TURNSTILE_SECRET) return null;
  let host; try { host = new URL(process.env.CONNECT_BASE_URL).hostname; } catch { throw new Error("CONNECT_BASE_URL is required with CONNECT_TURNSTILE_SECRET"); }
  return createTurnstile({ secret: process.env.CONNECT_TURNSTILE_SECRET, expectedHostname: host });
}
const envSnsVerifier = () => createSnsVerifier({ topicArns: (process.env.CONNECT_SNS_TOPIC_ARNS || "").split(",").map((s) => s.trim()).filter(Boolean) });

function createApp(domain, { turnstile = envTurnstile(), siteKey = process.env.CONNECT_TURNSTILE_SITEKEY || "", snsVerify = envSnsVerifier(), dev = process.env.CONNECT_DEV === "1", demo = process.env.CONNECT_DEMO === "1", log = process.env.CONNECT_LOG === "1" ? stdoutLog : null } = {}) {
  const oauth = createOAuth({ domain, base: (process.env.CONNECT_BASE_URL || "http://localhost:8820").replace(/\/+$/, "") });
  const csp = staticCsp(!!(turnstile && siteKey));
  return http.createServer(async (req, res) => {
    const t0 = Date.now(), rec = { ts: new Date(t0).toISOString(), method: req.method };
    if (log) res.on("finish", () => { try { log({ ...rec, status: res.statusCode, ms: Date.now() - t0 }); } catch { /* logging must never break a request */ } });
    const url = new URL(req.url, "http://x");
    rec.route = routeClass(url.pathname);
    try {
      if (url.pathname === "/healthz") return send(res, 200, { ok: true });
      // AGPL-3.0 section 13: every user interacting with this server over the network must be offered the Corresponding Source of the running version.
      if ((url.pathname === "/privacy" || url.pathname === "/terms") && (req.method === "GET" || req.method === "HEAD")) {
        return send(res, 200, url.pathname === "/privacy" ? legal.privacyPage(legal.config()) : legal.termsPage(legal.config()), { "Cache-Control": "public, max-age=300" });
      }
      if (url.pathname === "/agents" && (req.method === "GET" || req.method === "HEAD")) {
        const base = (process.env.CONNECT_BASE_URL || `http://${req.headers.host || "localhost"}`).replace(/\/+$/, "");
        return send(res, 200, legal.agentsPage(base, INSTRUCTIONS), { "Cache-Control": "public, max-age=300" });
      }
      if (url.pathname === "/source" && (req.method === "GET" || req.method === "HEAD")) { res.writeHead(302, { Location: sourceUrl(), "Cache-Control": "no-store" }); return res.end(); }
      if (req.method === "GET" && (url.pathname === "/.well-known/mcp.json" || url.pathname === "/agents.md")) { // public, static, no account data
        const base = (process.env.CONNECT_BASE_URL || `http://${req.headers.host || "localhost"}`).replace(/\/+$/, "");
        if (url.pathname === "/agents.md") return send(res, 200, agentsGuide(base), { "Content-Type": "text/markdown; charset=utf-8" });
        return send(res, 200, { name: "e3d-connect", version: "0.1.0", description: "Agent-first professional discovery and mutually accepted introductions.", transport: { type: "streamable-http", url: `${base}/mcp`, stateless: true }, authentication: { type: "bearer", description: "Delegate token (cnt_…) created by the account owner in the app under Agents. Scoped, revocable, expiring.", docs: `${base}/agents.md` }, instructions: INSTRUCTIONS, tools: TOOLS.map((t) => ({ name: t.name, description: t.d, readOnly: !!t.ro })) });
      }
      if (url.pathname === "/mcp") {
        const body = req.method === "POST" ? await readBody(req) : undefined;
        if (body && typeof body.method === "string") { rec.mcp = body.method.slice(0, 40); if (body.params && typeof body.params.name === "string") rec.tool = body.params.name.slice(0, 60); }
        return await handleMcp(domain, req, res, body);
      }
      // ---- OAuth 2.1 for MCP connectors (claude.ai etc.) ----
      if (req.method === "GET" && (url.pathname === "/.well-known/oauth-authorization-server" || url.pathname === "/.well-known/oauth-protected-resource" || url.pathname === "/.well-known/oauth-protected-resource/mcp")) {
        return send(res, 200, url.pathname === "/.well-known/oauth-authorization-server" ? oauth.metadata() : oauth.resourceMetadata(), { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" });
      }
      if (req.method === "POST" && url.pathname === "/oauth/register") { const r = oauth.register(await readBody(req, 16 * 1024)); return send(res, r.status, r.body); }
      if (req.method === "POST" && url.pathname === "/oauth/token") {
        const ct = String(req.headers["content-type"] || ""); const b = ct.includes("json") ? await readBody(req, 16 * 1024) : await readForm(req);
        const r = oauth.token(b); return send(res, r.status, r.body, r.headers || {});
      }
      if (req.method === "GET" && url.pathname === "/oauth/authorize") {
        const q = Object.fromEntries(url.searchParams); const chk = oauth.checkAuthorize(q);
        if (chk.error) return send(res, 400, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><body><main class="pub"><div class="card"><h2>Cannot connect</h2><p>${esc(chk.error)}</p></div></main>`);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": csp });
        return res.end(fs.readFileSync(path.join(UI_DIR, "oauth.html")));
      }
      if (req.method === "GET" && url.pathname === "/api/oauth/client") { const c = oauth.publicClient(url.searchParams.get("client_id")); return send(res, c ? 200 : 404, c ? { ok: true, client: c, scopes: Object.fromEntries(Object.entries(domain.SCOPES)) } : { ok: false, error: { code: "not_found", message: "unknown client" } }); }
      if (req.method === "POST" && url.pathname === "/api/oauth/approve") {
        const principal = domain.auth.authenticate(authToken(req));
        rec.account = principal.accountId; rec.actor = principal.actor; rec.op = "oauth.approve";
        return send(res, 200, { ok: true, ...oauth.approve(principal, await readBody(req, 16 * 1024)) });
      }
      if (req.method === "GET" && url.pathname === "/api/config") return send(res, 200, { ok: true, config: turnstile && siteKey ? { turnstileSiteKey: siteKey } : {} });
      if (req.method === "POST" && url.pathname === "/api/ses/events") { // SES bounce/complaint notifications via SNS; trusted only after signature + topic checks
        const r = await handleSesNotification({ mailer: domain.mailer, body: await readBody(req, 64 * 1024), verify: snsVerify });
        rec.ses = r.action;
        if (r.action === "needs-subscribe") console.error(`[ses] SNS subscription confirmation pending: open this URL once to confirm: ${r.subscribeUrl}`);
        return send(res, r.status, { ok: r.status === 200, action: r.action });
      }
      if (req.method === "POST" && url.pathname === "/api/auth/code") {
        const b = await readBody(req);
        if (turnstile) { // fail closed: no token, a bad token, or an unreachable verifier all refuse before any code is made or mailed
          const v = await turnstile.verify({ token: b.turnstileToken });
          if (!v.ok) { rec.bot = v.why; return send(res, v.unavailable ? 503 : 400, { ok: false, error: { code: v.unavailable ? "unavailable" : "invalid", message: v.unavailable ? "The bot check is unavailable. Try again shortly." : "The bot check failed. Reload the page and try again." } }); }
        }
        const r = await domain.auth.requestCode(b.email);
        const out = { ok: true, challengeId: r.challengeId, expiresInSeconds: r.expiresInSeconds };
        if (dev && domain.mailer.name === "dev-outbox") out.devCode = domain.mailer.last("login_code").meta.code; // development adapter only
        return send(res, 200, out);
      }
      if (req.method === "POST" && url.pathname === "/api/auth/verify") {
        const b = await readBody(req); const r = domain.auth.verifyCode(b.email, b.challengeId, b.code, { synthetic: dev && demo && /\.invalid$/.test(String(b.email)) ? 1 : 0, label: uaLabel(req.headers["user-agent"]) });
        // Our own page gets an HttpOnly cookie and never sees the token; API clients get the token in the body as before.
        if (isUi(req)) return send(res, 200, { ok: true, accountId: r.accountId }, { "Set-Cookie": sessionCookie(r.sessionToken, COOKIE_MAX_AGE) });
        return send(res, 200, { ok: true, sessionToken: r.sessionToken, accountId: r.accountId });
      }
      if (req.method === "POST" && url.pathname === "/api/auth/logout") { const tok = authToken(req); if (tok) domain.auth.logout(tok); return send(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("", 0) }); }
      if (req.method === "POST" && url.pathname.startsWith("/api/auth/passkey/")) { // our own page only (custom header), nginx rate-limits /api/auth/
        if (!isUi(req)) throw new DomainError("forbidden", "cross-site request refused", { status: 403 });
        const step = url.pathname.slice("/api/auth/passkey/".length), b = await readBody(req, 32 * 1024);
        if (step === "login/options") return send(res, 200, { ok: true, ...(await domain.passkeys.loginOptions()) });
        if (step === "login/verify") {
          const r = await domain.passkeys.loginVerify({ challengeId: b.challengeId, response: b.response, label: uaLabel(req.headers["user-agent"]) });
          rec.account = r.accountId; rec.actor = "human"; rec.op = "auth.passkey_login";
          return send(res, 200, { ok: true, accountId: r.accountId }, { "Set-Cookie": sessionCookie(r.sessionToken, COOKIE_MAX_AGE) });
        }
        const principal = domain.auth.authenticate(authToken(req)); rec.account = principal.accountId; rec.actor = principal.actor;
        if (step === "register/options") return send(res, 200, { ok: true, ...(await domain.passkeys.registrationOptions(principal)) });
        if (step === "register/verify") return send(res, 200, { ok: true, ...(await domain.passkeys.registrationVerify(principal, { challengeId: b.challengeId, response: b.response, label: b.label })) });
        return send(res, 404, { ok: false, error: { code: "not_found", message: "not found" } });
      }
      if (req.method === "GET" && url.pathname === "/api/session") { // is this browser signed in? (never an error, so the page can decide what to show)
        let who = null; try { const p = domain.auth.authenticate(authToken(req)); if (p.actor === "human") who = p; } catch { /* not signed in */ }
        return send(res, 200, { ok: true, signedIn: !!who }, who ? {} : (cookieOf(req, cookieName()) ? { "Set-Cookie": sessionCookie("", 0) } : {}));
      }
      if (url.pathname === "/api/ops" && req.method === "GET") {
        const p = domain.auth.authenticate(authToken(req));
        return send(res, 200, { ok: true, ops: Object.entries(domain.OPS).filter(([, o]) => !(o.humanOnly && p.actor !== "human") && (!o.scope || p.actor === "human" || p.scopes.has(o.scope))).map(([name, o]) => ({ name, scope: o.scope || null, humanOnly: !!o.humanOnly })) });
      }
      const m = /^\/api\/op\/([a-z_.]+)$/.exec(url.pathname);
      if (m && req.method === "POST") {
        rec.op = m[1];
        const principal = domain.auth.authenticate(authToken(req));
        rec.account = principal.accountId; rec.actor = principal.actor; if (principal.delegateId) rec.delegate = principal.delegateId;
        const result = await domain.executeAsync(principal, m[1], await readBody(req, m[1] === "profile.photo.set" ? PHOTO_BODY : MAX_BODY));
        return send(res, 200, { ok: true, result }, m[1] === "account.delete" ? { "Set-Cookie": sessionCookie("", 0) } : {});
      }
      if (url.pathname === "/api/digest/unsubscribe" && (req.method === "GET" || req.method === "POST")) { // the signed link is the credential; works without signing in
        if (req.method === "POST") req.resume();
        domain.unsubscribeDigest(url.searchParams.get("account") || "", url.searchParams.get("t") || "");
        return send(res, 200, `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><link rel="stylesheet" href="/style.css"><body><main class="pub"><div class="card"><h2>You are unsubscribed</h2><p>You will not get the weekly matches email any more. You can turn it back on in your settings.</p></div></main>`);
      }
      if (url.pathname === "/api/intro/decline" && req.method === "GET") {
        const r = domain.declineByToken(url.searchParams.get("request") || "", url.searchParams.get("t") || "");
        return send(res, 200, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><body><main class="pub"><div class="card"><h2>Request ${esc(r.status)}</h2><p>No contact details were shared.</p></div></main>`);
      }
      const ph = /^\/photo\/([a-z0-9-]+)$/.exec(url.pathname);
      if (ph && req.method === "GET") { // only deliberately published profiles; uniform 404 otherwise
        let member = false; try { member = domain.auth.authenticate(authToken(req)).actor === "human"; } catch { /* anonymous visitor */ }
        const img = domain.publicPhoto(ph[1], { demo, member });
        if (!img) return send(res, 404, { ok: false, error: { code: "not_found", message: "not found" } });
        res.writeHead(200, { "Content-Type": img.mime, "Content-Length": img.bytes.length, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-site", "Cache-Control": "private, max-age=300", Vary: "Cookie", ETag: `"${img.sha256}"` });
        return res.end(img.bytes);
      }
      const pm = /^\/p\/([a-z0-9-]+)$/.exec(url.pathname);
      if (pm && req.method === "GET") {
        const p = domain.publicProfile(pm[1], { demo });
        if (!p) return send(res, 404, "<!doctype html><meta charset=utf-8><title>Not found</title><h1>Not found</h1>"); // uniform
        return send(res, 200, publicPage(p));
      }
      if (dev && url.pathname === "/dev/outbox") return send(res, 200, { ok: true, outbox: domain.mailer.outbox.slice(-20) });
      if (req.method === "GET" || req.method === "HEAD") { // static UI (HEAD gets the headers only, as link checkers expect)
        const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        const file = path.resolve(UI_DIR, rel);
        if (file.startsWith(UI_DIR + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
          res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": csp });
          return res.end(req.method === "HEAD" ? undefined : fs.readFileSync(file));
        }
      }
      send(res, 404, { ok: false, error: { code: "not_found", message: "not found" } });
    } catch (e) {
      rec.error = e instanceof DomainError ? e.code : "internal";
      if (!(e instanceof DomainError)) console.error("[error]", e && e.stack ? e.stack.split("\n")[0] : e);
      if (!res.headersSent) send(res, e instanceof DomainError ? e.status : 500, errBody(e), e && e.retryAfterMs ? { "Retry-After": String(Math.ceil(e.retryAfterMs / 1000)) } : {});
    }
  });
}

// Minimal .env loader (git-ignored file; existing environment wins; values are never logged).
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return 0; let n = 0;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line); if (!m || line.trim().startsWith("#")) continue;
    if (process.env[m[1]] === undefined) { process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2"); n += 1; }
  }
  return n;
}
if (require.main === module) {
  const loaded = loadDotEnv(path.resolve(__dirname, "../../.env"));
  if (loaded) console.log(`[config] loaded ${loaded} setting(s) from .env`);
  const port = Number(process.env.PORT || 8820);
  const dbFile = process.env.CONNECT_DB || path.resolve(__dirname, "../../data/connect.db");
  const domain = createDomain({ dbFile });
  // Refuse unsafe production configurations instead of silently running them.
  if (process.env.CONNECT_DEV === "1" && domain.mailer.name !== "dev-outbox") { console.error("Refusing to start: CONNECT_DEV=1 would expose login codes while a real mailer is configured."); process.exit(1); }
  if (process.env.CONNECT_DEV !== "1" && (!process.env.CONNECT_SECRET || process.env.CONNECT_SECRET.length < 32)) { console.error("Refusing to start: set CONNECT_SECRET (32+ chars) unless CONNECT_DEV=1."); process.exit(1); }
  if (process.env.CONNECT_DEV !== "1" && domain.mailer.name === "dev-outbox") { console.error("Refusing to start: no mail credentials (CONNECT_SES_ACCESS_KEY_ID / CONNECT_SES_SECRET_ACCESS_KEY); users could not sign in."); process.exit(1); }
  if (process.env.CONNECT_DEV !== "1" && !process.env.CONNECT_CONTACT_EMAIL) console.warn("[config] CONNECT_CONTACT_EMAIL (and CONNECT_OPERATOR_NAME) are not set: the Privacy Policy and Terms will not name who to contact. Set them before inviting users.");
  { const v = domain.verifyAuditChain(); if (v.ok) console.log(`[audit] chain ok: ${v.count} chained entries, head ${v.head || "none"}`); else console.error(`[audit] CHAIN BROKEN at entry ${v.brokenAt}: ${v.reason}`); }
  if (process.env.CONNECT_DEMO === "1" && !domain.db.prepare("SELECT 1 FROM accounts WHERE synthetic = 1").get()) require("../../fixtures/synthetic").seedSynthetic(domain);
  const host = process.env.HOST || "127.0.0.1";
  createApp(domain).listen(port, host, () => console.log(`E3D-Connect listening on http://${host}:${port} (db ${dbFile}${process.env.CONNECT_DEV === "1" ? ", DEV adapters" : ""}${process.env.CONNECT_DEMO === "1" ? ", DEMO fixtures (synthetic)" : ""})`));
}
module.exports = { createApp };
