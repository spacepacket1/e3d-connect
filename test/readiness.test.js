// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");
const { verifyChain } = require("../src/lib/auditchain");
const { createSnsVerifier, handleSesNotification, certUrlOk } = require("../src/adapters/sns");
const { createTurnstile } = require("../src/adapters/turnstile");

const fresh = () => createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
const signIn = async (d, email) => { const c = await d.auth.requestCode(email); const code = d.mailer.last("login_code").meta.code; return d.auth.verifyCode(email, c.challengeId, code).sessionToken; };

test("audit chain verifies, and detects edits, deletes and inserts", async () => {
  const d = fresh(); const tok = await signIn(d, "a@example.com"); const p = d.auth.authenticate(tok);
  for (let i = 0; i < 3; i++) d.execute(p, "prefs.update", { maxPending: 5 + i });
  const v = verifyChain(d.db); assert.equal(v.ok, true); assert.ok(v.count >= 3); assert.match(v.head, /^[0-9a-f]{64}$/);
  const rows = d.db.prepare("SELECT id FROM audit_log ORDER BY id").all();
  d.db.prepare("UPDATE audit_log SET outcome = 'denied' WHERE id = ?").run(rows[1].id);
  assert.deepEqual([verifyChain(d.db).ok, verifyChain(d.db).brokenAt], [false, rows[1].id]);
  d.db.prepare("UPDATE audit_log SET outcome = 'ok' WHERE id = ?").run(rows[1].id); assert.equal(verifyChain(d.db).ok, true);
  d.db.prepare("DELETE FROM audit_log WHERE id = ?").run(rows[1].id); assert.equal(verifyChain(d.db).ok, false);
});

test("audit chain: rows from before the chain are legacy and an injected unchained row is caught", async () => {
  const d = fresh();
  d.db.prepare("INSERT INTO audit_log (ts, owner_account_id, actor, op, outcome) VALUES (1,'o','human','legacy.op','ok')").run();
  const tok = await signIn(d, "b@example.com"); d.execute(d.auth.authenticate(tok), "prefs.update", { maxPending: 7 });
  assert.equal(verifyChain(d.db).ok, true);
  d.db.prepare("INSERT INTO audit_log (ts, owner_account_id, actor, op, outcome) VALUES (2,'o','human','forged','ok')").run();
  assert.equal(verifyChain(d.db).ok, false);
});

test("suppressed addresses are never mailed; the caller cannot tell", async () => {
  const d = fresh(); d.mailer.suppress("Gone@Example.com", "bounce", 1);
  const before = d.mailer.outbox.length;
  const r = await d.auth.requestCode("gone@example.com");
  assert.ok(r.challengeId); assert.equal(d.mailer.outbox.length, before);
  await d.auth.requestCode("fine@example.com"); assert.equal(d.mailer.outbox.length, before + 1);
});

// A local CA-less signing setup: self-signed cert and our own key stand in for SNS.
function snsFixture() {
  const { generateKeyPairSync, X509Certificate } = crypto;
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { privateKey };
}
test("SNS: certificate URL allow-list and topic pinning", async () => {
  assert.equal(certUrlOk("https://sns.us-east-2.amazonaws.com/SimpleNotificationService-abc123.pem"), true);
  for (const u of ["http://sns.us-east-2.amazonaws.com/SimpleNotificationService-abc.pem", "https://evil.com/SimpleNotificationService-abc.pem", "https://sns.us-east-2.amazonaws.com.evil.com/SimpleNotificationService-a.pem", "https://sns.us-east-2.amazonaws.com:8443/SimpleNotificationService-a.pem", "https://sns.us-east-2.amazonaws.com/other.pem"]) assert.equal(certUrlOk(u), false, u);
  const none = createSnsVerifier({ fetchImpl: async () => { throw new Error("must not fetch"); }, topicArns: [] });
  assert.equal(await none({ TopicArn: "arn:aws:sns:us-east-2:1:t", Type: "Notification" }), false);
  const pinned = createSnsVerifier({ fetchImpl: async () => { throw new Error("must not fetch"); }, topicArns: ["arn:aws:sns:us-east-2:1:ours"] });
  assert.equal(await pinned({ TopicArn: "arn:aws:sns:us-east-2:2:theirs", Type: "Notification", SignatureVersion: "2", Signature: "x", SigningCertURL: "https://sns.us-east-2.amazonaws.com/SimpleNotificationService-a.pem" }), false);
});

test("SES notifications: permanent bounce and complaint suppress; others ignored; unverified refused", async () => {
  const d = fresh(); const yes = async () => true, no = async () => false;
  const note = (m) => ({ Type: "Notification", Message: JSON.stringify(m) });
  assert.equal((await handleSesNotification({ mailer: d.mailer, body: note({ notificationType: "Bounce", bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: "Dead@Example.com" }] } }), verify: no })).status, 403);
  assert.equal(d.mailer.isSuppressed("dead@example.com"), false);
  const r = await handleSesNotification({ mailer: d.mailer, body: JSON.stringify(note({ notificationType: "Bounce", bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: "Dead@Example.com" }] } })), verify: yes });
  assert.deepEqual([r.status, r.action, r.count], [200, "suppressed-bounce", 1]); assert.equal(d.mailer.isSuppressed("dead@example.com"), true);
  await handleSesNotification({ mailer: d.mailer, body: note({ notificationType: "Bounce", bounce: { bounceType: "Transient", bouncedRecipients: [{ emailAddress: "soft@example.com" }] } }), verify: yes });
  assert.equal(d.mailer.isSuppressed("soft@example.com"), false);
  await handleSesNotification({ mailer: d.mailer, body: note({ eventType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "mad@example.com" }] } }), verify: yes });
  assert.equal(d.mailer.isSuppressed("mad@example.com"), true);
  const sub = await handleSesNotification({ mailer: d.mailer, body: { Type: "SubscriptionConfirmation", SubscribeURL: "https://sns.example/confirm" }, verify: yes });
  assert.equal(sub.action, "needs-subscribe");
  assert.equal((await handleSesNotification({ mailer: d.mailer, body: "{not json", verify: yes })).status, 400);
});

test("Turnstile verifier fails closed", async () => {
  const mk = (resp, opts = {}) => createTurnstile({ secret: "s", expectedHostname: "connect.example.com", fetchImpl: async () => resp, ...opts });
  const ok = (j, status = 200) => ({ status, text: async () => JSON.stringify(j) });
  assert.deepEqual(await mk(ok({ success: true, hostname: "connect.example.com" })).verify({ token: "tok" }), { ok: true });
  assert.equal((await mk(ok({ success: true, hostname: "evil.com" })).verify({ token: "tok" })).why, "hostname");
  assert.equal((await mk(ok({ success: false, "error-codes": ["invalid-input-response"] })).verify({ token: "tok" })).why, "rejected");
  assert.equal((await mk(ok({ success: false, "error-codes": ["timeout-or-duplicate"] })).verify({ token: "tok" })).why, "duplicate");
  assert.equal((await mk(ok({}, 500)).verify({ token: "tok" })).unavailable, true);
  assert.equal((await mk(ok({ success: false, "error-codes": ["invalid-input-secret"] })).verify({ token: "tok" })).unavailable, true);
  assert.equal((await createTurnstile({ secret: "s", expectedHostname: "h", fetchImpl: async () => { throw new Error("down"); } }).verify({ token: "tok" })).unavailable, true);
  assert.equal((await mk(ok({})).verify({})).why, "missing");
  assert.equal((await mk(ok({})).verify({ token: "bad token\n" })).why, "malformed");
});

async function withServer(opts, fn) {
  const d = fresh(); const app = createApp(d, { dev: false, demo: false, log: null, ...opts });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  try { await fn(base, d); } finally { await new Promise((r) => app.close(r)); }
}
const post = (u, b) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });

test("HTTP: sign-in requires a Turnstile token when configured; CSP and config follow", async () => {
  let n = 0;
  const turnstile = { verify: async ({ token }) => { n++; return token === "good" ? { ok: true } : token === "down" ? { ok: false, unavailable: true, why: "network" } : { ok: false, why: "rejected" }; } };
  await withServer({ turnstile, siteKey: "0xSITE", snsVerify: async () => false }, async (base, d) => {
    assert.deepEqual((await (await fetch(base + "/api/config")).json()).config, { turnstileSiteKey: "0xSITE" });
    const csp = (await fetch(base + "/")).headers.get("content-security-policy"); assert.match(csp, /script-src 'self' https:\/\/challenges\.cloudflare\.com/); assert.match(csp, /frame-src https:\/\/challenges/);
    const before = d.mailer.outbox.length;
    assert.equal((await post(base + "/api/auth/code", { email: "t@example.com" })).status, 400);
    assert.equal((await post(base + "/api/auth/code", { email: "t@example.com", turnstileToken: "bad" })).status, 400);
    assert.equal((await post(base + "/api/auth/code", { email: "t@example.com", turnstileToken: "down" })).status, 503);
    assert.equal(d.mailer.outbox.length, before, "nothing mailed without a passed check");
    assert.equal((await post(base + "/api/auth/code", { email: "t@example.com", turnstileToken: "good" })).status, 200);
    assert.equal(d.mailer.outbox.length, before + 1);
  });
  await withServer({ turnstile: null, snsVerify: async () => false }, async (base) => {
    assert.deepEqual((await (await fetch(base + "/api/config")).json()).config, {});
    assert.doesNotMatch((await fetch(base + "/")).headers.get("content-security-policy"), /cloudflare/);
  });
});

test("HTTP: /api/ses/events refuses unverified messages and suppresses verified ones", async () => {
  await withServer({ turnstile: null, snsVerify: async () => false }, async (base, d) => {
    const r = await post(base + "/api/ses/events", { Type: "Notification", Message: JSON.stringify({ notificationType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "x@example.com" }] } }) });
    assert.equal(r.status, 403); assert.equal(d.mailer.isSuppressed("x@example.com"), false);
  });
  await withServer({ turnstile: null, snsVerify: async () => true }, async (base, d) => {
    const r = await post(base + "/api/ses/events", { Type: "Notification", Message: JSON.stringify({ notificationType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "x@example.com" }] } }) });
    assert.equal(r.status, 200); assert.equal(d.mailer.isSuppressed("x@example.com"), true);
  });
});
