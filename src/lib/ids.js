// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const crypto = require("node:crypto");
const newId = (prefix, bytes = 8) => `${prefix}_${crypto.randomBytes(bytes).toString("hex")}`;
const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const newToken = () => crypto.randomBytes(32).toString("base64url");
module.exports = { newId, sha256, newToken };
