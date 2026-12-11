// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Cloudflare Turnstile server-side verification, fail closed. Adapted from an internal E3D service. One attempt, 3 s timeout, no
// redirects, capped response, hostname (and optionally action) must match. The secret and token are never logged or returned.
const crypto = require("node:crypto");
const URL_ = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TOKEN = /^[\x21-\x7e]{1,2048}$/, CODE = /^[a-z-]{1,64}$/;
const UNAVAILABLE = new Set(["missing-input-secret", "invalid-input-secret", "bad-request", "internal-error"]);
function createTurnstile({ secret, expectedHostname, fetchImpl = globalThis.fetch, timeoutMs = 3000 }) {
  if (!secret) throw new TypeError("turnstile needs a secret");
  if (!expectedHostname) throw new TypeError("turnstile needs the expected hostname");
  // -> { ok:true } | { ok:false, why } (visitor failed) | { ok:false, unavailable:true, why }. Never throws.
  async function verify({ token, remoteip } = {}) {
    if (token === undefined || token === null || token === "") return { ok: false, why: "missing" };
    if (typeof token !== "string" || !TOKEN.test(token)) return { ok: false, why: "malformed" };
    const body = { secret, response: token, idempotency_key: crypto.randomUUID() };
    if (typeof remoteip === "string" && remoteip.length <= 64 && /^[0-9A-Fa-f:.]+$/.test(remoteip)) body.remoteip = remoteip;
    let res;
    try { res = await fetchImpl(URL_, { method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }); }
    catch (e) { return { ok: false, unavailable: true, why: e && (e.name === "TimeoutError" || e.name === "AbortError") ? "timeout" : "network" }; }
    if (!res || res.status !== 200) return { ok: false, unavailable: true, why: "http_status" };
    let json; try { const t = await res.text(); if (t.length > 16384) throw new Error("big"); json = JSON.parse(t); } catch { return { ok: false, unavailable: true, why: "bad_response" }; }
    if (!json || typeof json.success !== "boolean") return { ok: false, unavailable: true, why: "bad_response" };
    const codes = Array.isArray(json["error-codes"]) ? json["error-codes"].filter((c) => typeof c === "string" && CODE.test(c)) : [];
    if (!json.success) { if (codes.some((c) => UNAVAILABLE.has(c))) return { ok: false, unavailable: true, why: "cloudflare" }; return { ok: false, why: codes.includes("timeout-or-duplicate") ? "duplicate" : "rejected" }; }
    if (json.hostname !== expectedHostname) return { ok: false, why: "hostname" };
    return { ok: true };
  }
  return { verify };
}
module.exports = { createTurnstile };
