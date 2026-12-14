// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");

test("brand assets are served with the right types, and the UI carries no third-party icon set", async () => {
  const d = createDomain({ dbFile: ":memory:", secret: "x".repeat(40) });
  const app = createApp(d, { dev: false, demo: false, log: null, turnstile: null, snsVerify: async () => false });
  await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
  try {
    for (const [p, type] of [["/logo.svg", "image/svg+xml"], ["/mark.svg", "image/svg+xml"], ["/favicon.svg", "image/svg+xml"], ["/favicon-32.png", "image/png"], ["/apple-touch-icon.png", "image/png"], ["/world.js", "text/javascript; charset=utf-8"], ["/landing.css", "text/css; charset=utf-8"]]) {
      const r = await fetch(base + p); assert.equal(r.status, 200, p); assert.equal(r.headers.get("content-type"), type, p);
    }
    assert.match(await (await fetch(base + "/")).text(), /rel="icon" href="\/favicon\.svg"/);
  } finally { await new Promise((r) => app.close(r)); }
  const src = fs.readFileSync(path.join(__dirname, "../ui/app.js"), "utf8");
  assert.ok(!/feather/i.test(src) && !/lucide/i.test(src), "no icon-set references");
  assert.ok(!/icon\("link"\)/.test(src), "the old glyph is not used as the logo");
  assert.ok(!/style: "/.test(src), "no inline style attributes (page CSP)");
  const world = fs.readFileSync(path.join(__dirname, "../ui/world.js"), "utf8");
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|eval\(|innerHTML/.test(world), "the landing scene makes no network calls and writes no HTML");
});

test("OAuth consent page: permission checkboxes are rendered (not stringified) and private.read is never pre-checked", () => {
  const src = fs.readFileSync(path.join(__dirname, "../ui/oauth.js"), "utf8");
  assert.match(src, /replaceChildren\(\.\.\.kids\.flat\(Infinity\)\)/, "nested arrays of nodes must be flattened");
  assert.match(src, /filter\(\(s\) => s !== "private\.read" && s !== "second_opinion"\)/);
});

test("landing page carries link-preview tags and the share card is a 1200x630 PNG", () => {
  const fs = require("node:fs"), path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "../ui/index.html"), "utf8");
  for (const m of ['property="og:image" content="https://connect.e3d.ai/share-card.png"', 'name="twitter:card" content="summary_large_image"', 'property="og:title"', 'property="og:description"']) assert.ok(html.includes(m), m);
  const png = fs.readFileSync(path.join(__dirname, "../ui/share-card.png"));
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), 1200); assert.equal(png.readUInt32BE(20), 630);
  assert.ok(png.length < 300 * 1024, "keep the card small enough for crawlers");
});
