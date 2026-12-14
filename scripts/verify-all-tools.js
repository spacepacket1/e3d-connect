#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Calls every E3D-Connect MCP tool once over Streamable HTTP, with real bearer tokens, and reports PASS / FAIL / SKIP.
// Use it for the connector-directory "I have tested every tool" confirmation.
//
//   CONNECT_TOKEN=...    delegate token of member A (the "buyer"), all scopes you want tested
//   CONNECT_TOKEN_B=...  delegate token of member B (the "provider"), needs intro.respond
//   CONNECT_URL=...      default https://connect.e3d.ai/mcp
//   CONNECT_EXTRA_QUERIES="q1;q2"  extra searches (same session) to shortlist more providers, e.g. "debate"
//   CONNECT_MAX_CREDITS=100   refuse to run a second opinion whose quote is higher (default 100)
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
  const sid = st && st.sessionId; let shortlisted = 0;
  if (sid) {
    // search by what B actually declares (matching reads declared capabilities, not headlines)
    const cap = (pB.capabilities || [])[0];
    const want = cap ? `I need someone who can: ${cap.title}${cap.tags && cap.tags.length ? " " + cap.tags.join(" ") : ""}` : `Find providers like: ${pB.headline || pB.displayName}`;
    const sp = await call(A, "connect_search_prompt", { sessionId: sid, prompt: want });
    await call(A, "connect_get_search", { sessionId: sid });
    // select only what was actually shown (the server rejects anything else); prefer B, up to 3 results
    const shown = ((sp && sp.response && sp.response.blocks || []).find((b) => b.type === "results") || { items: [] }).items.map((i) => i.ref).filter((r) => r !== `profile:${idA}`);
    shown.sort((x, y) => (y === `profile:${idB}`) - (x === `profile:${idB}`));
    if (!shown.length) note("connect_select_result", "FAIL", "the search showed no results, so there is nothing to shortlist (is B's capability searchable?)");
    else { await call(A, "connect_select_result", { sessionId: sid, ref: shown[0], selected: true }); for (const r of shown.slice(1, 3)) { try { await A.callTool({ name: "connect_select_result", arguments: { sessionId: sid, ref: r, selected: true } }); } catch (e) {} } }
    shortlisted = Math.min(shown.length, 3);
    // Matching is keyword based and a query often surfaces one provider. To reach the 2 shortlisted providers a second
    // opinion needs, run extra searches in the same session (CONNECT_EXTRA_QUERIES, ";"-separated) and shortlist what each shows.
    for (const q of (process.env.CONNECT_EXTRA_QUERIES || "").split(";").map((x) => x.trim()).filter(Boolean)) {
      if (shortlisted >= 4) break;
      try {
        const r = parse(await A.callTool({ name: "connect_search_prompt", arguments: { sessionId: sid, prompt: q } }));
        const more = ((r.response.blocks || []).find((b) => b.type === "results") || { items: [] }).items.map((i) => i.ref).filter((x) => x !== `profile:${idA}` && !shown.includes(x));
        for (const ref of more.slice(0, 4 - shortlisted)) { const sel = await A.callTool({ name: "connect_select_result", arguments: { sessionId: sid, ref, selected: true } }); if (!sel.isError) { shortlisted++; shown.push(ref); console.log(`     shortlisted ${ref} via extra query`); } }
      } catch (e) { console.log("     extra query failed:", String(e.message).slice(0, 100)); }
    }
  } else for (const n of ["connect_search_prompt", "connect_get_search", "connect_select_result"]) skip(n, "no search session");

  if (!SO) { skip("connect_second_opinion_quote", "set CONNECT_SECOND_OPINION=1 to test (spends A's Pilot credits)"); skip("connect_second_opinion_run", "set CONNECT_SECOND_OPINION=1"); }
  else if (shortlisted < 2) { skip("connect_second_opinion_quote", `needs >= 2 shortlisted providers; the search showed ${shortlisted}. Publish one more provider with a matching capability`); skip("connect_second_opinion_run", "same reason"); }
  else if (!listed.has("connect_second_opinion_quote")) { skip("connect_second_opinion_quote", "A lacks the second_opinion scope"); skip("connect_second_opinion_run", "A lacks the second_opinion scope"); }
  else {
    const q = await call(A, "connect_second_opinion_quote", { sessionId: sid, note: TAG });
    const cap = Number(process.env.CONNECT_MAX_CREDITS || 100);   // refuse to run a second opinion quoted above this
    if (q && q.quoteId && q.maxCredits > cap) { console.log(`     quote: up to ${q.maxCredits} credits, above CONNECT_MAX_CREDITS=${cap}`); skip("connect_second_opinion_run", `quote ${q.maxCredits} > CONNECT_MAX_CREDITS (${cap}); raise it to run`); }
    else if (q && q.quoteId) { console.log(`     quote: up to ${q.maxCredits} credits`); await call(A, "connect_second_opinion_run", { sessionId: sid, quoteId: q.quoteId, note: TAG }); }
    else skip("connect_second_opinion_run", "no quote (need >= 2 shortlisted providers and a connected Pilot key)");
  }

  // Introductions. A declined request starts a 30-day cooling-off for that requester->recipient pair, so the script
  // ANSWERS WITH "accept" (no contact details shared) to stay re-runnable, and if A->B is already cooling off from an
  // earlier run it uses B->A instead (both members need a published profile or need).
  const purpose = `${TAG} Test introduction request from the tool verification script. Please ignore.`;
  const probe = async (c, args) => { try { const r = await c.callTool({ name: "connect_request_introduction", arguments: args }); return r.isError ? { err: r.content[0].text } : { v: parse(r) }; } catch (e) { return { err: e.message }; } };
  let dir = { from: A, to: B, toId: idB, who: "A->B" };
  const key = () => `vat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let r1 = await probe(dir.from, { toRef: `profile:${dir.toId}`, purpose, sharedFields: ["profile"], idempotencyKey: key() });
  if (r1.err && /cannot_send/.test(r1.err) && idA) { dir = { from: B, to: A, toId: idA, who: "B->A" }; r1 = await probe(dir.from, { toRef: `profile:${dir.toId}`, purpose, sharedFields: ["profile"], idempotencyKey: key() }); }
  if (r1.v) { note("connect_request_introduction", "PASS", dir.who); } else note("connect_request_introduction", "FAIL", String(r1.err).slice(0, 160));
  await call(A, "connect_list_introductions");
  if (r1.v && r1.v.requestId) await call(dir.from, "connect_withdraw_introduction", { requestId: r1.v.requestId }); else skip("connect_withdraw_introduction", "no request to withdraw");
  const r2 = r1.v ? await probe(dir.from, { toRef: `profile:${dir.toId}`, purpose: purpose + " (second)", sharedFields: ["profile"], idempotencyKey: key() }) : { err: "no first request" };
  if (r2.v && r2.v.requestId) await call(dir.to, "connect_respond_introduction", { requestId: r2.v.requestId, decision: "accept", shareEmail: false }); else skip("connect_respond_introduction", "no request to answer: " + String(r2.err).slice(0, 100));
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
