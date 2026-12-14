#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Calls every E3D-Connect MCP tool once over Streamable HTTP, with real bearer tokens, and reports PASS / FAIL / SKIP.
// Use it for the connector-directory "I have tested every tool" confirmation.
//
//   CONNECT_TOKEN=...    delegate token of member A (the "buyer"), all scopes you want tested
//   CONNECT_TOKEN_B=...  delegate token of member B (the "provider"), needs intro.respond
//   CONNECT_URL=...      default https://connect.e3d.ai/mcp
//   CONNECT_SECOND_OPINION=1   also run the second-opinion tools (SPENDS member A's own Pilot credits, up to the quote)
//
// Prerequisites (human-only steps, done in the web UI first):
//   * B has a PUBLISHED profile.  * A has a published need or profile (required to request an introduction).
//   * For second opinion: A has connected a Pilot key and has >= 2 published providers to shortlist.
// WRITES REAL DATA: it adds a capability and evidence to A's profile, a draft need, and two introduction requests to B
// (one withdrawn, one declined). Everything it creates is labelled "[verify-all-tools]". Use test accounts you control.
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { TOOLS } = require("../src/mcp/tools");

// Settings come from the environment or from a private file (default ~/.e3d-connect-verify.env, KEY=VALUE lines;
// override with CONNECT_VERIFY_ENV). Environment variables win. Keep that file outside the repo, mode 600.
const fs = require("fs"), os = require("os"), path = require("path");
const ENVFILE = process.env.CONNECT_VERIFY_ENV || path.join(os.homedir(), ".e3d-connect-verify.env");
if (fs.existsSync(ENVFILE)) {
  if (fs.statSync(ENVFILE).mode & 0o077) console.error(`warning: ${ENVFILE} is readable by others; run: chmod 600 ${ENVFILE}`);
  for (const line of fs.readFileSync(ENVFILE, "utf8").split("\n")) { const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line); if (m && !m[0].trimStart().startsWith("#") && m[2] && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ""); }
}
const URLSTR = process.env.CONNECT_URL || "https://connect.e3d.ai/mcp";
const TA = process.env.CONNECT_TOKEN, TB = process.env.CONNECT_TOKEN_B, SO = process.env.CONNECT_SECOND_OPINION === "1";
if (!TA || !TB) { console.error(`Set CONNECT_TOKEN (member A) and CONNECT_TOKEN_B (member B) in the environment or in ${ENVFILE}. See the header of this file.`); process.exit(2); }
const TAG = "[verify-all-tools]";
const result = {}; const note = (n, s, m = "") => { result[n] = { s, m }; console.log(`${s.padEnd(4)} ${n}${m ? "  " + m : ""}`); };
const parse = (r) => (r.structuredContent && r.structuredContent.result) ? r.structuredContent.result : JSON.parse(r.content[0].text);
async function client(token) { const c = new Client({ name: "verify-all-tools", version: "1" }); await c.connect(new StreamableHTTPClientTransport(new URL(URLSTR), { requestInit: { headers: { Authorization: `Bearer ${token}` } } })); return c; }
async function call(c, name, args = {}) {
  try { const r = await c.callTool({ name, arguments: args }); if (r.isError) { note(name, "FAIL", r.content[0].text.slice(0, 160)); return null; } const v = parse(r); note(name, "PASS"); return v; }
  catch (e) { note(name, "FAIL", String(e.message).slice(0, 160)); return null; }
}
const skip = (n, why) => note(n, "SKIP", why);

(async () => {
  const A = await client(TA), B = await client(TB);
  const listed = new Set((await A.listTools()).tools.map((t) => t.name));
  console.log(`${URLSTR}: member A sees ${listed.size} of ${TOOLS.length} tools\n`);

  await call(A, "connect_whoami");
  const mineB = await call(B, "connect_my_profiles");
  const pB = mineB && (mineB.profiles || []).find((p) => p.published);
  if (!pB) { console.error("\nMember B has no published profile; publish one in the web UI and rerun."); process.exit(2); }
  const idB = pB.id || pB.profileId;
  const mine = await call(A, "connect_my_profiles");
  const pA = mine && (mine.profiles || [])[0];
  let idA = pA && (pA.id || pA.profileId);
  // own profile: no profileId (that is for sponsored agent profiles); re-save the current values so nothing changes
  if (pA) { const u = await call(A, "connect_upsert_profile", { displayName: pA.displayName, headline: pA.headline, summary: pA.summary, location: pA.location }); idA = (u && u.profileId) || idA; }
  else { const u = await call(A, "connect_upsert_profile", { displayName: `${TAG} test member`, headline: "test" }); idA = u && u.profileId; }
  await call(A, "connect_add_capability", { profileId: idA, title: `${TAG} capability`, description: "added by the tool verification script", tags: ["verify"] });
  await call(A, "connect_add_evidence", { profileId: idA, title: `${TAG} evidence`, kind: "link", url: "https://connect.e3d.ai", summary: "added by the tool verification script" });
  await call(A, "connect_view_profile", { profileId: idB });
  await call(A, "connect_upsert_need", { title: `${TAG} draft need`, description: "Draft need created by the tool verification script; safe to delete.", tags: ["verify"] });
  await call(A, "connect_list_needs");
  await call(A, "connect_browse_needs", { limit: 5 });

  const st = await call(A, "connect_start_search", { target: "providers" });
  const sid = st && st.sessionId;
  if (sid) {
    const sp = await call(A, "connect_search_prompt", { sessionId: sid, prompt: `Find providers like: ${pB.headline || pB.displayName}` });
    await call(A, "connect_get_search", { sessionId: sid });
    await call(A, "connect_select_result", { sessionId: sid, ref: `profile:${idB}`, selected: true });
    // shortlist up to 2 more shown providers (never A itself) so the second-opinion quote has 2-4 to price
    const shown = ((sp && sp.response && sp.response.blocks || []).find((b) => b.type === "results") || { items: [] }).items;
    for (const it of shown.filter((i) => i.ref !== `profile:${idB}` && i.ref !== `profile:${idA}`).slice(0, 2)) { try { await A.callTool({ name: "connect_select_result", arguments: { sessionId: sid, ref: it.ref, selected: true } }); } catch (e) {} }
  } else for (const n of ["connect_search_prompt", "connect_get_search", "connect_select_result"]) skip(n, "no search session");

  if (!SO) { skip("connect_second_opinion_quote", "set CONNECT_SECOND_OPINION=1 to test (spends A's Pilot credits)"); skip("connect_second_opinion_run", "set CONNECT_SECOND_OPINION=1"); }
  else if (!listed.has("connect_second_opinion_quote")) { skip("connect_second_opinion_quote", "A lacks the second_opinion scope"); skip("connect_second_opinion_run", "A lacks the second_opinion scope"); }
  else {
    const q = await call(A, "connect_second_opinion_quote", { sessionId: sid, note: TAG });
    if (q && q.quoteId) { console.log(`     quote: up to ${q.maxCredits} credits`); await call(A, "connect_second_opinion_run", { sessionId: sid, quoteId: q.quoteId, note: TAG }); }
    else skip("connect_second_opinion_run", "no quote (need >= 2 shortlisted providers and a connected Pilot key)");
  }

  const purpose = `${TAG} Test introduction request from the tool verification script. Please ignore or decline.`;
  const r1 = await call(A, "connect_request_introduction", { toRef: `profile:${idB}`, purpose, sharedFields: ["profile"], sessionId: sid, idempotencyKey: `vat-1-${Date.now()}` });
  await call(A, "connect_list_introductions");
  if (r1 && r1.requestId) await call(A, "connect_withdraw_introduction", { requestId: r1.requestId }); else skip("connect_withdraw_introduction", "no request to withdraw");
  const r2 = await call(A, "connect_request_introduction", { toRef: `profile:${idB}`, purpose: purpose + " (second)", sharedFields: ["profile"], sessionId: sid, idempotencyKey: `vat-2-${Date.now()}` });
  if (r2 && r2.requestId) await call(B, "connect_respond_introduction", { requestId: r2.requestId, decision: "decline", reason: "tool verification script" }); else skip("connect_respond_introduction", "no request to answer");
  await call(A, "connect_history", { limit: 10 });

  const missing = TOOLS.map((t) => t.name).filter((n) => !result[n]);
  const fails = Object.entries(result).filter(([, v]) => v.s === "FAIL").map(([k]) => k);
  const skips = Object.entries(result).filter(([, v]) => v.s === "SKIP").map(([k]) => k);
  console.log(`\n${Object.values(result).filter((v) => v.s === "PASS").length} passed, ${fails.length} failed, ${skips.length} skipped, ${missing.length} not reached`);
  if (missing.length) console.log("not reached:", missing.join(", "));
  if (!fails.length && !skips.length && !missing.length) console.log("ALL 20 TOOLS PASSED: you can tick the self-tested box.");
  else console.log("Not complete: fix failures / run the skipped tools before ticking the box.");
  process.exit(fails.length || missing.length ? 1 : 0);
})().catch((e) => { console.error("FATAL", e.message); process.exit(1); });
