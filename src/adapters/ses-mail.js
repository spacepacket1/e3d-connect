// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Production mailer: Amazon SES v2 over HTTPS, signed with SigV4 via node:crypto (no SDK).
// ADAPTED from an internal E3D service src/mailer.js (same signing + one-line header rules); changed to the Connect send() contract.
// Use a send-only IAM user (ses:SendEmail on the verified identity). Never logs a credential, address, code or body.
const crypto = require("node:crypto");

const hmac = (key, data) => crypto.createHmac("sha256", key).update(data, "utf8").digest();
const sha256hex = (data) => crypto.createHash("sha256").update(data, "utf8").digest("hex");
const amzDate = (date) => date.toISOString().replace(/[:-]|\.\d{3}/g, "");

function signV4({ method, host, path = "/", query = "", headers = {}, body = "", region, service, accessKeyId, secretAccessKey, date }) {
  const stamp = amzDate(date), day = stamp.slice(0, 8);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host, "x-amz-date": stamp };
  const names = Object.keys(all).sort();
  const canonical = [method, path, query, names.map((n) => `${n}:${all[n]}\n`).join(""), names.join(";"), sha256hex(body)].join("\n");
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256hex(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), "aws4_request");
  const signature = crypto.createHmac("sha256", key).update(toSign, "utf8").digest("hex");
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}
const oneLine = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
// Only these extra headers may be set, one line each (unsubscribe links for bulk-style mail).
const ALLOWED_HEADERS = new Set(["List-Unsubscribe", "List-Unsubscribe-Post"]);
const simpleHeaders = (h) => { const list = Object.entries(h || {}).filter(([k]) => ALLOWED_HEADERS.has(k)).map(([k, v]) => ({ Name: k, Value: oneLine(v) })); return list.length ? { Headers: list } : {}; };
const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

function createSesMailer({ region, accessKeyId, secretAccessKey, from, configurationSet, fetchFn = globalThis.fetch, now = () => new Date(), timeoutMs = 8000 }) {
  const host = `email.${region}.amazonaws.com`, path = "/v2/email/outbound-emails";
  return {
    name: "ses",
    async send({ to, subject, text, replyTo, headers: extra }) {
      if (!ADDRESS.test(String(to))) throw new Error("invalid recipient");
      const body = JSON.stringify({
        FromEmailAddress: from, Destination: { ToAddresses: [to] },
        ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}), ...(configurationSet ? { ConfigurationSetName: configurationSet } : {}),
        Content: { Simple: { ...simpleHeaders(extra), Subject: { Data: oneLine(subject), Charset: "UTF-8" }, Body: { Text: { Data: String(text), Charset: "UTF-8" } } } }
      });
      const headers = signV4({ method: "POST", host, path, headers: { "content-type": "application/json" }, body, region, service: "ses", accessKeyId, secretAccessKey, date: now() });
      const res = await fetchFn(`https://${host}${path}`, { method: "POST", headers, body, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) { const e = new Error(`SES answered HTTP ${res.status}`); e.status = res.status; throw e; }
      let id = null; try { id = (await res.json()).MessageId || null; } catch { /* not needed */ }
      return { id };
    }
  };
}
// Chosen automatically from the environment; returns null when SES is not configured (dev outbox is used instead).
function sesFromEnv(env = process.env) {
  const accessKeyId = env.CONNECT_SES_ACCESS_KEY_ID, secretAccessKey = env.CONNECT_SES_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) return null;
  if (!env.CONNECT_MAIL_FROM) throw new Error("CONNECT_MAIL_FROM is required when SES credentials are set (a verified sender, e.g. 'Example Connect <connect@example.com>')");
  return createSesMailer({ region: env.CONNECT_SES_REGION || "us-east-2", accessKeyId, secretAccessKey, from: env.CONNECT_MAIL_FROM, configurationSet: env.CONNECT_SES_CONFIG_SET });
}
module.exports = { createSesMailer, sesFromEnv, signV4, oneLine };
