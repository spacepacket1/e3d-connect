// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Wraps a mailer so addresses that bounced permanently or complained are never mailed again. A suppressed send looks like a
// success to the caller (no signal about whether an address is on the list), and nothing is sent.
const { normalizeEmail } = require("../lib/email");
function withSuppression(inner, db) {
  const w = Object.create(inner);
  const q = db.prepare("SELECT 1 FROM mail_suppressions WHERE email = ?");
  w.send = async (msg) => {
    const to = normalizeEmail(msg && msg.to);
    if (to && q.get(to)) return { id: "suppressed", suppressed: true };
    return inner.send(msg);
  };
  w.suppress = (email, reason, now) => { const e = normalizeEmail(email); if (e) db.prepare("INSERT OR REPLACE INTO mail_suppressions (email, reason, created_at) VALUES (?,?,?)").run(e, reason, now); return !!e; };
  w.isSuppressed = (email) => !!q.get(normalizeEmail(email));
  return w;
}
module.exports = { withSuppression };
