// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Amazon SNS message verification and SES bounce/complaint handling. Adapted from an internal E3D service.
// A message is trusted only if (1) its TopicArn is one we configured (otherwise any AWS account's topic would verify and a stranger
// could suppress arbitrary addresses), (2) the signing certificate URL is a real sns.<region>.amazonaws.com cert, and (3) the signature
// verifies. Nothing is fetched except that certificate; the SubscribeURL is never fetched automatically.
const crypto = require("node:crypto");
const CERT_HOST_RE = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;
const CERT_PATH_RE = /^\/SimpleNotificationService-[0-9a-f]+\.pem$/;
const ALGS = { 1: "RSA-SHA1", 2: "RSA-SHA256" };
const FIELDS = {
  Notification: ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"],
  SubscriptionConfirmation: ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"],
  UnsubscribeConfirmation: ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"]
};
const certUrlOk = (u) => { try { const p = new URL(u); return p.protocol === "https:" && !p.port && !p.username && !p.password && CERT_HOST_RE.test(p.hostname) && CERT_PATH_RE.test(p.pathname) && !p.search; } catch { return false; } };
function stringToSign(msg) {
  const keys = FIELDS[msg.Type]; if (!keys) return null;
  const parts = [];
  for (const k of keys) { if (k === "Subject" && msg.Subject === undefined) continue; if (typeof msg[k] !== "string") return null; parts.push(k, msg[k]); }
  return `${parts.join("\n")}\n`;
}
function createSnsVerifier({ fetchImpl = globalThis.fetch, topicArns = [], now = () => new Date() } = {}) {
  const allowed = new Set(topicArns); const certs = new Map();
  async function certFor(url) {
    if (certs.has(url)) return certs.get(url);
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000), redirect: "error" });
    if (!res.ok) throw new Error("certificate fetch failed");
    const pem = await res.text();
    if (pem.length > 20_000 || !pem.startsWith("-----BEGIN CERTIFICATE-----")) throw new Error("not a certificate");
    const cert = new crypto.X509Certificate(pem);
    if (certs.size >= 8) certs.clear(); certs.set(url, cert); return cert;
  }
  return async (msg) => {
    try {
      if (!allowed.size || !msg || typeof msg !== "object" || !allowed.has(msg.TopicArn)) return false;
      const alg = ALGS[msg.SignatureVersion];
      if (!alg || typeof msg.Signature !== "string" || !certUrlOk(msg.SigningCertURL)) return false;
      const toSign = stringToSign(msg);
      if (toSign === null || Number.isNaN(Date.parse(msg.Timestamp))) return false;
      const cert = await certFor(msg.SigningCertURL); const t = now().getTime();
      if (t < Date.parse(cert.validFrom) || t > Date.parse(cert.validTo)) return false;
      return crypto.createVerify(alg).update(toSign, "utf8").verify(cert.publicKey, Buffer.from(msg.Signature, "base64"));
    } catch { return false; }
  };
}
// Returns { status, action }. Permanent bounces and complaints are suppressed; everything else is ignored.
async function handleSesNotification({ mailer, body, verify, now = new Date() }) {
  let msg;
  try { msg = typeof body === "string" ? JSON.parse(body) : body; } catch { return { status: 400, action: "bad-json" }; }
  if (!msg || typeof msg !== "object") return { status: 400, action: "bad-shape" };
  if (!(await verify(msg))) return { status: 403, action: "bad-signature" };
  if (msg.Type === "SubscriptionConfirmation") return { status: 200, action: "needs-subscribe", subscribeUrl: msg.SubscribeURL || null }; // the operator confirms
  if (msg.Type !== "Notification") return { status: 200, action: "ignored" };
  let note; try { note = JSON.parse(msg.Message); } catch { return { status: 400, action: "bad-message" }; }
  const kind = note && (note.notificationType || note.eventType);
  const emails = (l) => (Array.isArray(l) ? l : []).map((r) => r && r.emailAddress).filter((e) => typeof e === "string");
  const ts = now.getTime();
  if (kind === "Bounce" && note.bounce && note.bounce.bounceType === "Permanent") { const a = emails(note.bounce.bouncedRecipients); a.forEach((x) => mailer.suppress(x, "bounce", ts)); return { status: 200, action: "suppressed-bounce", count: a.length }; }
  if (kind === "Complaint") { const a = emails(note.complaint && note.complaint.complainedRecipients); a.forEach((x) => mailer.suppress(x, "complaint", ts)); return { status: 200, action: "suppressed-complaint", count: a.length }; }
  return { status: 200, action: "ignored" };
}
module.exports = { createSnsVerifier, handleSesNotification, certUrlOk, stringToSign };
