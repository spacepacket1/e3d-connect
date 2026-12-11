// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// ADAPTED from an internal E3D service server/projectOutreachUnsubscribeToken.js (HMAC of a message id, timing-safe verify).
// Used for stateless, message-bound links in introduction emails (decline / stop-contact). Same formula on both sides.
const crypto = require("node:crypto");
const safe = (v, max = 500) => String(v || "").trim().slice(0, max);

function buildToken(secret, messageId) {
  const key = safe(secret), id = safe(messageId, 200);
  if (!key || !id) return "";
  return crypto.createHmac("sha256", key).update(id).digest("hex").slice(0, 32);
}
function verifyToken(secret, messageId, token) {
  const expected = buildToken(secret, messageId);
  const provided = safe(token, 200);
  if (!expected || !provided) return false;
  const a = Buffer.from(expected), b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
module.exports = { buildToken, verifyToken };
