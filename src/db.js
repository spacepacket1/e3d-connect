// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

function migrate(db, dir = path.resolve(__dirname, "migrations")) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)");
  const done = new Set(db.prepare("SELECT version FROM schema_migrations").all().map((r) => r.version));
  for (const f of fs.readdirSync(dir).filter((n) => /^\d+_.+\.sql$/.test(n)).sort()) {
    const v = parseInt(f, 10);
    if (done.has(v)) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    // `-- migrate:no-fk` on the first line = table rebuild (SQLite cannot alter a CHECK): foreign keys are off during the change, then verified.
    const noFk = /^-- migrate:no-fk\b/.test(sql);
    if (noFk) db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        db.exec(sql); db.prepare("INSERT INTO schema_migrations VALUES (?,?,?)").run(v, f, Date.now());
        if (noFk) { const bad = db.pragma("foreign_key_check"); if (bad.length) throw new Error(`migration ${f} left ${bad.length} foreign key violation(s)`); }
      })();
    } finally { if (noFk) db.pragma("foreign_keys = ON"); }
  }
}

function openDb(file = ":memory:") {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}
module.exports = { openDb, migrate };
