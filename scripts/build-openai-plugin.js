#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Validates the OpenAI plugin package in docs/openai-plugin/package against the limits in OpenAI's submission docs
// and zips it (plugin.json and mcp.json at the ZIP root).
//   node scripts/build-openai-plugin.js            strict: fails while anything required is still missing
//   node scripts/build-openai-plugin.js --draft    allows the items only the owner can supply (demo video URL)
//   node scripts/build-openai-plugin.js --check    validate only, no ZIP
const fs = require("fs"), path = require("path"), cp = require("child_process");
const { TOOLS } = require("../src/mcp/tools");
const PKG = path.join(__dirname, "..", "docs", "openai-plugin", "package");
const MiB = 1024 * 1024;

function contrast(hex, against) {
  const lum = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0); };
  const a = lum(hex), b = lum(against); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Returns { errors: [...], todo: [...] }. "todo" are items only the owner can supply; --draft tolerates them.
function validate(dir = PKG) {
  const errors = [], todo = [];
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch (e) { errors.push(`${f}: ${e.message}`); return null; } };
  const plugin = read("plugin.json"), mcp = read("mcp.json");
  if (!plugin || !mcp) return { errors, todo };
  const https = (v, what) => { if (typeof v !== "string" || !/^https:\/\/[^\s@]+$/.test(v) || v.length > 1024) errors.push(`${what} must be an https URL without credentials, max 1024 chars (got ${JSON.stringify(v)})`); };
  const max = (v, n, what) => { if (typeof v !== "string" || !v.length) errors.push(`${what} is required`); else if ([...v].length > n) errors.push(`${what} is ${[...v].length} chars, max ${n}`); };

  if (plugin.$schema !== "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json") errors.push("plugin.json $schema must be the Agent Plugins 1.0.0 schema");
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(plugin.name || "") || plugin.name.length > 64) errors.push("name: lowercase letters, numbers and single hyphens, max 64");
  if (!/^\d+\.\d+\.\d+$/.test(plugin.version || "")) errors.push("version must be an explicit semantic version");
  if (plugin.description && plugin.description.length > 4000) errors.push("description max 4000");
  if (plugin.author) { max(plugin.author.name, 120, "author.name"); if (plugin.author.url) https(plugin.author.url, "author.url"); }
  if (plugin.homepage) https(plugin.homepage, "homepage");
  if ((plugin.keywords || []).length > 25) errors.push("keywords: max 25");

  const oa = (plugin.extensions && plugin.extensions["com.openai"]) || {};
  const ui = oa.interface || {};
  max(ui.displayName, 30, "interface.displayName"); max(ui.shortDescription, 30, "interface.shortDescription"); max(ui.longDescription, 4000, "interface.longDescription"); max(ui.developerName, 80, "interface.developerName"); max(ui.category, 200, "interface.category");
  for (const k of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]) https(ui[k], `interface.${k}`);
  const dp = ui.defaultPrompt || [];
  if (dp.length > 3) errors.push("defaultPrompt: max 3"); if (new Set(dp).size !== dp.length) errors.push("defaultPrompt entries must be unique");
  for (const p of dp) { if ([...p].length > 128) errors.push(`defaultPrompt too long (${[...p].length} > 128): ${p.slice(0, 40)}...`); if (/@\w/.test(p)) errors.push("defaultPrompt must not contain @mentions"); }
  for (const [k, against, min] of [["brandColor", "#ffffff", 2], ["brandColorDark", "#212121", 2]]) if (ui[k]) { if (!/^#[0-9a-fA-F]{6}$/.test(ui[k])) errors.push(`${k} must be #RRGGBB`); else if (contrast(ui[k], against) < min) errors.push(`${k} contrast against ${against} is below ${min}:1`); }
  for (const k of ["logo", "logoDark", "composerIcon", "composerIconDark"]) if (ui[k]) {
    if (!ui[k].startsWith("./")) errors.push(`${k} must be a relative path starting with ./`);
    const f = path.join(dir, ui[k]);
    if (!fs.existsSync(f)) errors.push(`${k}: ${ui[k]} is not in the package`);
    else { if (fs.statSync(f).size > 5 * MiB) errors.push(`${k}: file over 5 MiB`); if (!/\.(png|jpe?g|webp|svg)$/i.test(f)) errors.push(`${k}: must be PNG, JPEG, WebP or SVG`);
      if (/\.svg$/i.test(f)) { const m = /viewBox="\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)\s*"/.exec(fs.readFileSync(f, "utf8")); if (!m || m[1] !== m[2] || Number(m[1]) < 48) errors.push(`${k}: SVG needs a square viewBox of at least 48x48`); } }
  }
  if (!ui.logo) errors.push("interface.logo (primary icon) is required");

  const rv = oa.review || {}, tc = rv.test_cases || {}, names = new Set(TOOLS.map((t) => t.name));
  const pos = tc.positive || [], neg = tc.negative || [];
  if (pos.length !== 5) errors.push(`exactly 5 positive test cases are required (have ${pos.length})`);
  if (neg.length !== 3) errors.push(`exactly 3 negative test cases are required (have ${neg.length})`);
  pos.forEach((c, i) => { for (const k of ["description", "prompt", "tools_triggered", "expected_behavior"]) if (!c[k]) errors.push(`positive[${i}].${k} is required`);
    if ((c.description || "").length > 4000) errors.push(`positive[${i}].description over 4000`);
    for (const n of String(c.tools_triggered || "").split(",").map((s) => s.trim()).filter(Boolean)) if (!names.has(n)) errors.push(`positive[${i}] names a tool that does not exist: ${n}`); });
  neg.forEach((c, i) => { for (const k of ["description", "prompt"]) if (!c[k]) errors.push(`negative[${i}].${k} is required`); });
  if (typeof rv.commerce !== "boolean") errors.push("review.commerce should be set (false)");
  if (!rv.demo_recording_url) todo.push("review.demo_recording_url: record the walkthrough video and add its URL (required for MCP review)");
  else https(rv.demo_recording_url, "review.demo_recording_url");

  const servers = Object.entries(mcp.mcpServers || {});
  if (servers.length !== 1) errors.push(`mcp.json must declare exactly one remote server (has ${servers.length})`);
  for (const [n, s] of servers) {
    if (s.type !== "streamable-http") errors.push(`${n}: type must be streamable-http`); https(s.url, `${n}.url`);
    if (Object.keys(s.headers || {}).length) errors.push(`${n}: public submissions reject server headers`);
    const a = s.extensions && s.extensions["com.openai"] && s.extensions["com.openai"].auth;
    if (!a || a.type !== "oauth") errors.push(`${n}: auth.type must be oauth for a server that needs sign-in`);
    else { for (const k of ["authorizationUrl", "tokenUrl"]) https(a[k], `${n}.auth.${k}`); if (!a.client || a.client.mode !== "dcr") errors.push(`${n}: client.mode must be dcr`); else https(a.registrationUrl, `${n}.auth.registrationUrl`); }
  }
  // nothing secret or reviewer-only in the ZIP, no hooks, no app references
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(dir)) { const rel = path.relative(dir, f); if (/\.(json|md|txt)$/.test(rel) && /test_credentials|reviewer_instructions|client_secret|private_key|BEGIN [A-Z ]*PRIVATE KEY/i.test(fs.readFileSync(f, "utf8"))) errors.push(`${rel}: contains a secret or reviewer-only field`); if (/(^|\/)(apps\/\.app\.json|hooks)/.test(rel)) errors.push(`${rel}: app references and lifecycle hooks cannot be submitted`); }
  return { errors, todo };
}

if (require.main === module) {
  const args = process.argv.slice(2), draft = args.includes("--draft"), checkOnly = args.includes("--check");
  const { errors, todo } = validate();
  for (const e of errors) console.error("ERROR  " + e);
  for (const t of todo) console.error((draft ? "TODO   " : "ERROR  ") + t);
  if (errors.length || (todo.length && !draft)) { console.error(`\nnot ready: ${errors.length} error(s), ${todo.length} owner item(s)`); process.exit(1); }
  if (checkOnly) { console.log("package valid" + (todo.length ? ` (draft: ${todo.length} owner item(s) open)` : "")); process.exit(0); }
  const { version } = JSON.parse(fs.readFileSync(path.join(PKG, "plugin.json"), "utf8"));
  const out = path.join(__dirname, "..", "dist", `e3d-connect-plugin-${version}.zip`);
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.rmSync(out, { force: true });
  cp.execFileSync("zip", ["-r", "-X", "-q", out, "plugin.json", "mcp.json", "assets"], { cwd: PKG });
  console.log(`wrote ${path.relative(process.cwd(), out)}${todo.length ? " (DRAFT: not submittable until the owner items are done)" : ""}`);
}
module.exports = { validate };
