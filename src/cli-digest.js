#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Weekly matches email. DRY RUN by default: prints counts and sends nothing. Add --send to mail (uses the same mail settings as the
// server: run it with the server's environment). Needs CONNECT_DB and, to match the unsubscribe links, the server's CONNECT_SECRET
// and CONNECT_BASE_URL.
const path = require("node:path");
const { createDomain } = require("./domain/domain");
const send = process.argv.includes("--send");
const dbFile = process.env.CONNECT_DB || path.resolve(__dirname, "../data/connect.db");
(async () => {
  const domain = createDomain({ dbFile });
  try { console.log(JSON.stringify(await domain.runDigest({ send }), null, 2)); } finally { domain.close(); }
})().catch((e) => { console.error("digest failed:", e && e.message); process.exit(1); });
