// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Weekly "new possible matches" email. Opt-in (off by default), at most one a week, at most 5 items, only when there is something
// new, never the same match twice, no contact details, no tracking. Each email carries a one-click unsubscribe. The matching itself
// is matches.list, so authorization and blocks are exactly those of search.
const { buildToken, verifyToken } = require("../lib/hmac-token");
const { E } = require("./errors");

const DAY = 86_400_000, MIN_GAP = 6.5 * DAY, MAX_ITEMS = 5;

function createDigest({ db, clock, matches, mailer, secret, baseUrl, growth }) {
  const now = () => clock.now();
  const token = (accountId) => buildToken(secret, `digest:${accountId}`);
  const unsubscribeUrl = (accountId) => `${baseUrl}/api/digest/unsubscribe?account=${encodeURIComponent(accountId)}&t=${token(accountId)}`;

  function get(p) {
    const r = db.prepare("SELECT enabled, last_sent_at FROM digest_prefs WHERE account_id = ?").get(p.accountId);
    return { enabled: !!(r && r.enabled), lastSentAt: r ? r.last_sent_at : null };
  }
  function set(p, { enabled }) {
    if (typeof enabled !== "boolean") throw E.invalid("enabled must be true or false");
    db.prepare("INSERT INTO digest_prefs (account_id, enabled, updated_at) VALUES (?,?,?) ON CONFLICT(account_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at").run(p.accountId, enabled ? 1 : 0, now());
    return get(p);
  }
  // Public, stateless: the link in the email is the credential. Always the same answer, whatever the account.
  function unsubscribe(accountId, t) {
    if (!verifyToken(secret, `digest:${String(accountId || "").slice(0, 200)}`, t)) throw E.notFound("link not valid");
    db.prepare("UPDATE digest_prefs SET enabled = 0, updated_at = ? WHERE account_id = ?").run(now(), accountId);
    return { enabled: false };
  }

  const seen = (accountId, kind, ref) => !!db.prepare("SELECT 1 FROM digest_sent WHERE account_id = ? AND kind = ? AND ref = ?").get(accountId, kind, ref);
  // The items this account has not been told about yet, capped, in the order matches.list gives them.
  function pending(accountId) {
    const pref = db.prepare("SELECT cursor FROM digest_prefs WHERE account_id = ?").get(accountId);
    const r = matches.list({ accountId, actor: "human", scopes: new Set() }, { since: pref && pref.cursor ? pref.cursor : now() - 14 * DAY }, { noLimit: true });
    const items = []; let n = 0;
    for (const g of r.forNeeds) for (const m of g.matches) { const ref = `${g.need.id}|${m.ref}`; if (n < MAX_ITEMS && !seen(accountId, "need", ref)) { items.push({ kind: "need", ref, group: g.need.title, m }); n++; } }
    for (const g of r.forCapabilities) for (const m of g.needs) { const ref = `${g.capability.id}|${m.ref}`; if (n < MAX_ITEMS && !seen(accountId, "cap", ref)) { items.push({ kind: "cap", ref, group: g.capability.title, m }); n++; } }
    return { items, cursor: r.cursor };
  }

  function compose(accountId, items) {
    const lines = ["Possible matches since your last update. They come from what members declared about themselves; none are verified. Look into them yourself before relying on any.", ""];
    for (const [kind, head] of [["need", t => `For your need “${t}”:`], ["cap", t => `Needs you may be able to help with (your capability “${t}”):`]]) {
      const groups = [...new Set(items.filter((i) => i.kind === kind).map((i) => i.group))];
      for (const g of groups) {
        lines.push(head(g));
        for (const i of items.filter((x) => x.kind === kind && x.group === g)) lines.push(`- ${i.m.name}${i.m.headline ? `: ${String(i.m.headline).slice(0, 100)}` : ""}. Why: ${i.m.reasons.slice(0, 2).map((r) => r.text).join("; ")}`);
        lines.push("");
      }
    }
    lines.push(`Open E3D-Connect: ${baseUrl}/`, "", `You turned on this weekly email in your settings. Stop it any time: ${unsubscribeUrl(accountId)}`);
    return lines.join("\n");
  }

  // send:false is a dry run: nothing is written or mailed.
  async function run({ send = false } = {}) {
    const rows = db.prepare("SELECT d.account_id id, d.last_sent_at last, a.email FROM digest_prefs d JOIN accounts a ON a.id = d.account_id WHERE d.enabled = 1 AND a.synthetic = 0").all();
    const out = { considered: rows.length, due: 0, withMatches: 0, sent: 0, failed: 0, dryRun: !send };
    for (const r of rows) {
      if (r.last && now() - r.last < MIN_GAP) continue;
      out.due++;
      const { items, cursor } = pending(r.id);
      if (!items.length) continue;
      out.withMatches++;
      if (!send) continue;
      try {
        const res = await mailer.send({ to: r.email, kind: "match_digest", subject: "New possible matches on E3D-Connect", text: compose(r.id, items),
          headers: { "List-Unsubscribe": `<${unsubscribeUrl(r.id)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }, meta: { items: items.length } });
        db.transaction(() => {
          for (const i of items) db.prepare("INSERT OR IGNORE INTO digest_sent (account_id, kind, ref, sent_at) VALUES (?,?,?,?)").run(r.id, i.kind, i.ref, now());
          db.prepare("UPDATE digest_prefs SET last_sent_at = ?, cursor = ?, updated_at = ? WHERE account_id = ?").run(now(), cursor, now(), r.id);
        })();
        if (!(res && res.suppressed) && growth) { try { growth.emit("digest_sent", { accountId: r.id, actor: "system" }); } catch { /* measurement only */ } }
        out.sent++;
      } catch { out.failed++; }
    }
    return out;
  }
  return { get, set, unsubscribe, run, compose, pending, unsubscribeUrl };
}
module.exports = { createDigest };
