// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createSesMailer, sesFromEnv, signV4 } = require("../src/adapters/ses-mail");

test("SES mailer: signed request shape, one-line subject, never sends the code in a header, rejects bad recipients", async () => {
  let req;
  const m = createSesMailer({ region: "us-east-2", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret", from: "Example Connect <connect@example.com>", now: () => new Date("2026-12-10T00:00:00Z"),
    fetchFn: async (url, init) => { req = { url, init }; return { ok: true, status: 200, json: async () => ({ MessageId: "m1" }) }; } });
  const r = await m.send({ to: "a@example.com", subject: "Hi\r\nBcc: x@evil.com", text: "Code 123456", meta: { code: "123456" } });
  assert.equal(r.id, "m1");
  assert.equal(req.url, "https://email.us-east-2.amazonaws.com/v2/email/outbound-emails");
  assert.match(req.init.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261210\/us-east-2\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/);
  const body = JSON.parse(req.init.body);
  assert.equal(body.FromEmailAddress, "Example Connect <connect@example.com>");
  assert.ok(!/[\r\n]/.test(body.Content.Simple.Subject.Data));
  assert.deepEqual(body.Destination.ToAddresses, ["a@example.com"]);
  await assert.rejects(() => m.send({ to: "a@b.com, c@d.com", subject: "x", text: "y" }), /invalid recipient/);
  await assert.rejects(() => createSesMailer({ region: "r", accessKeyId: "a", secretAccessKey: "b", from: "f@e3d.ai", fetchFn: async () => ({ ok: false, status: 403 }) }).send({ to: "a@example.com", subject: "s", text: "t" }), (e) => e.status === 403 && !/secret/.test(e.message));
});
test("SES signature is deterministic and env selection needs both keys", () => {
  const a = signV4({ method: "POST", host: "h", path: "/", body: "{}", region: "r", service: "ses", accessKeyId: "A", secretAccessKey: "S", date: new Date("2026-01-01T00:00:00Z") });
  const b = signV4({ method: "POST", host: "h", path: "/", body: "{}", region: "r", service: "ses", accessKeyId: "A", secretAccessKey: "S", date: new Date("2026-01-01T00:00:00Z") });
  assert.equal(a.authorization, b.authorization);
  assert.equal(sesFromEnv({}), null); assert.equal(sesFromEnv({ CONNECT_SES_ACCESS_KEY_ID: "x" }), null);
  assert.throws(() => sesFromEnv({ CONNECT_SES_ACCESS_KEY_ID: "x", CONNECT_SES_SECRET_ACCESS_KEY: "y" }), /CONNECT_MAIL_FROM is required/); // no silent default sender
  assert.equal(sesFromEnv({ CONNECT_SES_ACCESS_KEY_ID: "x", CONNECT_SES_SECRET_ACCESS_KEY: "y", CONNECT_MAIL_FROM: "Example <a@example.com>" }).name, "ses");
});

test("SES: only the unsubscribe headers pass through, one line each", async () => {
  let sent;
  const m = createSesMailer({ region: "r", accessKeyId: "a", secretAccessKey: "b", from: "f@e3d.ai", fetchFn: async (_u, o) => { sent = JSON.parse(o.body); return { ok: true, json: async () => ({ MessageId: "x" }) }; } });
  await m.send({ to: "a@example.com", subject: "s", text: "t", headers: { "List-Unsubscribe": "<https://x.example/u?a=1>\r\nBcc: evil@example.com", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "X-Other": "no", Bcc: "evil@example.com" } });
  const h = sent.Content.Simple.Headers;
  assert.deepEqual(h.map((x) => x.Name), ["List-Unsubscribe", "List-Unsubscribe-Post"]);
  assert.ok(!h[0].Value.includes("\n") && !h[0].Value.includes("\r"));
  assert.ok(!JSON.stringify(sent).includes("X-Other"));
  await m.send({ to: "a@example.com", subject: "s", text: "t" });
  assert.equal(sent.Content.Simple.Headers, undefined);
});
