// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Seeds SYNTHETIC fixtures into a demo database. Usage: node demo/seed.js [db-file]
const path = require("node:path");
const { createDomain } = require("../src/domain/domain");
const { seedSynthetic } = require("../fixtures/synthetic");
const file = process.argv[2] || path.resolve(__dirname, "../data/demo.db");
require("node:fs").mkdirSync(path.dirname(file), { recursive: true });
const d = createDomain({ dbFile: file });
if (d.db.prepare("SELECT 1 FROM accounts WHERE synthetic = 1").get()) console.log("already seeded:", file);
else { seedSynthetic(d); console.log("seeded SYNTHETIC fixtures into", file); }
d.close();
