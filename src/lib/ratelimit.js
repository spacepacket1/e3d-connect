// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// ADAPTED from an internal E3D service src/ratelimit.js (fixed-window limits keyed by DIGEST, table of named LIMITS).
// Change: SQLite instead of Mongo; keys hashed before storage; injectable clock; take() returns {ok, retryAfterMs}.
const { sha256 } = require("./ids");
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

const LIMITS = Object.freeze({
  login_code_email: { limit: 3, windowMs: HOUR },
  login_code_attempt: { limit: 10, windowMs: HOUR },
  search_account: { limit: 60, windowMs: HOUR },
  intro_request_owner: { limit: 100, windowMs: DAY },   // owner-level: adding agents does not reset it
  intro_request_recipient: { limit: 20, windowMs: DAY },
  pilot_run_account: { limit: 10, windowMs: DAY },
  need_draft_account: { limit: 20, windowMs: DAY },
  report_account: { limit: 10, windowMs: DAY },
  write_account: { limit: 300, windowMs: HOUR }
});

function createRateLimiter(db, now = () => Date.now()) {
  const upsert = db.prepare(`INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1 RETURNING count`);
  const peek = db.prepare("SELECT count FROM rate_limits WHERE key = ? AND window_start = ?");
  function windowOf(name) {
    const spec = LIMITS[name]; if (!spec) throw new Error(`unknown limit ${name}`);
    const t = now(); const start = t - (t % spec.windowMs);
    return { spec, start, retryAfterMs: start + spec.windowMs - t };
  }
  return {
    take(name, subject, override) {
      const { spec, start, retryAfterMs } = windowOf(name);
      const limit = override || spec.limit;
      const key = sha256(`${name}:${subject}`);
      const row = peek.get(key, start);
      if (row && row.count >= limit) return { ok: false, retryAfterMs };
      upsert.get(key, start);
      return { ok: true };
    },
    // Count without consuming (for quota displays/tests).
    used(name, subject) { const { start } = windowOf(name); const r = peek.get(sha256(`${name}:${subject}`), start); return r ? r.count : 0; },
    LIMITS
  };
}
module.exports = { createRateLimiter, LIMITS };
