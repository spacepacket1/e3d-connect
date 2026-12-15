// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const { validate } = require("../scripts/build-openai-plugin");

const SRC = path.join(__dirname, "..", "docs", "openai-plugin", "package");
function copy() { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oai-")); fs.cpSync(SRC, d, { recursive: true }); return d; }
const edit = (d, f, fn) => { const p = path.join(d, f); const j = JSON.parse(fs.readFileSync(p, "utf8")); fn(j); fs.writeFileSync(p, JSON.stringify(j)); };

test("the OpenAI plugin package is valid; only the owner's demo video URL is still open", () => {
  const { errors, todo } = validate(SRC);
  assert.deepEqual(errors, []);
  assert.equal(todo.length, 1); assert.match(todo[0], /demo_recording_url/);
});

test("the validator catches the things OpenAI rejects", () => {
  const d = copy();
  edit(d, "plugin.json", (j) => { const o = j.extensions["com.openai"]; o.interface.shortDescription = "x".repeat(31); o.interface.supportURL = "mailto:a@b.co"; o.review.test_cases.positive.pop(); o.review.test_cases.positive[0].tools_triggered = "connect_nope"; });
  edit(d, "mcp.json", (j) => { const s = j.mcpServers["e3d-connect"]; s.extensions["com.openai"].auth.type = "none"; s.headers = { Authorization: "Bearer x" }; });
  const e = validate(d).errors.join("\n");
  for (const m of [/shortDescription is 31/, /supportURL must be an https URL/, /exactly 5 positive/, /tool that does not exist: connect_nope/, /auth.type must be oauth/, /reject server headers/]) assert.match(e, m);
});

test("the ZIP must not carry reviewer credentials or secrets", () => {
  const d = copy(); fs.writeFileSync(path.join(d, "notes.txt"), "test_credentials: user/pass");
  assert.match(validate(d).errors.join("\n"), /secret or reviewer-only/);
});
