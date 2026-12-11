// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Hash-chained audit log. Each new row stores the hash of the previous row and its own hash over (previous hash + its fields), so
// editing, deleting or inserting a row in the middle breaks verification. Rows written before the chain existed (hash IS NULL) are
// "legacy" and not covered. Deleting the newest rows is only detectable against a head hash recorded elsewhere (logged at startup,
// returned by verifyChain()), so keep that value outside the database.
const crypto = require("node:crypto");
const GENESIS = "genesis";
const digest = (prev, r) => crypto.createHash("sha256").update(JSON.stringify([prev, r.ts, r.owner, r.actor, r.delegateId || null, r.op, r.target || null, r.outcome, r.detail || null])).digest("hex");

function appendAudit(db, r) {
  const last = db.prepare("SELECT hash FROM audit_log WHERE hash IS NOT NULL ORDER BY id DESC LIMIT 1").get();
  const prev = last ? last.hash : GENESIS;
  db.prepare("INSERT INTO audit_log (ts, owner_account_id, actor, delegate_id, op, target, outcome, detail, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(r.ts, r.owner, r.actor, r.delegateId || null, r.op, r.target || null, r.outcome, r.detail || null, prev, digest(prev, r));
}

function verifyChain(db) {
  let prev = GENESIS, count = 0, firstId = null;
  for (const row of db.prepare("SELECT * FROM audit_log ORDER BY id").iterate()) {
    if (row.hash === null) { if (firstId !== null) return { ok: false, count, brokenAt: row.id, reason: "unchained row after the chain started" }; continue; }
    if (firstId === null) firstId = row.id;
    const want = digest(prev, { ts: row.ts, owner: row.owner_account_id, actor: row.actor, delegateId: row.delegate_id, op: row.op, target: row.target, outcome: row.outcome, detail: row.detail });
    if (row.prev_hash !== prev || row.hash !== want) return { ok: false, count, brokenAt: row.id, reason: "hash mismatch" };
    prev = row.hash; count++;
  }
  return { ok: true, count, head: prev };
}
module.exports = { appendAudit, verifyChain, GENESIS };
