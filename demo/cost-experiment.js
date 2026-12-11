// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Cost experiment. HONEST SCOPE: the dev model adapter is deterministic and makes no LLM call, so token counts are
// NOTIONAL estimates (chars/4 from adapters/model.js usageEstimate) and dollar figures use rates YOU supply via
// CONNECT_RATE_IN_USD_PER_MTOK / CONNECT_RATE_OUT_USD_PER_MTOK. Nothing here is a measured provider bill.
const { newDomain } = require("../test/helpers");
const { seedSynthetic } = require("../fixtures/synthetic");
process.env.CONNECT_RATE_IN_USD_PER_MTOK = process.env.CONNECT_RATE_IN_USD_PER_MTOK || "3";
process.env.CONNECT_RATE_OUT_USD_PER_MTOK = process.env.CONNECT_RATE_OUT_USD_PER_MTOK || "15";
const { d } = newDomain(); const seed = seedSynthetic(d);
const b = seed.buyers.harbor.principal;
const prompts = ["Find providers who can automate contract review for a small commercial real-estate business under $5,000", "Why did these match?", "Compare the first two", "Which have evidence of similar work?", "Shortlist the first two", "Narrow to providers available this month"];
const N = 20;
for (let i = 0; i < N; i += 1) { const s = d.execute(b, "search.start", {}); for (const p of prompts) { try { d.execute(b, "search.prompt", { sessionId: s.sessionId, prompt: p }); } catch (e) { if (e.code === "rate_limited") { console.log(`search quota reached after ${i} sessions (limit ${d.limiter.limits ? "" : ""}search_account/hour)`); i = N; break; } throw e; } } }
const rows = d.usageSummary();
const tot = rows.reduce((a, r) => ({ n: a.n + r.n, i: a.i + r.in_t, o: a.o + r.out_t, c: a.c }), { n: 0, i: 0, o: 0, c: 0 });
const RI = Number(process.env.CONNECT_RATE_IN_USD_PER_MTOK), RO = Number(process.env.CONNECT_RATE_OUT_USD_PER_MTOK);
tot.c = (tot.i * RI + tot.o * RO); // micro-USD (tokens x USD/Mtok)
console.table(rows.map((r) => ({ op: r.op, actor: r.actor, platform_model: !!r.platform_model, calls: r.n, in_tok: r.in_t, out_tok: r.out_t, notional_usd: ((r.in_t * RI + r.out_t * RO) / 1e6).toFixed(5) })));
console.log(`NOTIONAL total: ${tot.n} model-backed prompts, ${tot.i} in / ${tot.o} out tokens, $${(tot.c / 1e6).toFixed(4)} at $${process.env.CONNECT_RATE_IN_USD_PER_MTOK}/$${process.env.CONNECT_RATE_OUT_USD_PER_MTOK} per Mtok => ~$${tot.n ? (tot.c / 1e6 / tot.n).toFixed(5) : 0} per prompt`);
console.log("Proposal inputs: free tier = 10 prompts/day per owner at ~notional cost above; external agents use THEIR OWN model, so they cost the platform no model spend (only compute). Validate against a real model before pricing.");
