#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Aggregate, read-only growth report: node src/cli-metrics.js [days]   (uses CONNECT_DB)
const path = require("node:path");
const Database = require("better-sqlite3");
const { summary } = require("./lib/growth");
const file = process.env.CONNECT_DB || path.resolve(__dirname, "../data/connect.db");
const db = new Database(file, { readonly: true });
const days = Number(process.argv[2] || 0);
console.log(JSON.stringify(summary(db, { sinceMs: days ? Date.now() - days * 86_400_000 : 0 }), null, 2));
