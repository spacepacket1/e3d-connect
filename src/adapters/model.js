// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Model adapter contract:   interpret({prompt, ctx}) -> plan      (plan is VALIDATED by the domain; it can never widen access)
//                           render({plan, data})    -> {text}      (wording only; facts come from the structured data)
// This file is the DEVELOPMENT adapter ("dev-rules-v1"): deterministic rules, no LLM, no network.
// A real adapter (one model for ordinary retrieval/explanation) implements the same two functions.
const STOP = new Set("a an the and or of to for in on at by with from into that this those these it its is are be can could would should will want need needs looking look find show me us we our my your their them they who which what why how please providers provider people companies company someone anyone experts expert builders builder who can help us me do does did any some also just only more than less under below over about around near have has had having prefer relevant work evidence paid pilot first second third two three top results result these narrow compare available this month next week".split(" "));
const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, "1st": 1, "2nd": 2, "3rd": 3 };

function parseMoney(text) {
  const m = text.match(/(?:under|below|less than|up to|max(?:imum)?|within|<)\s*\$?\s*([\d][\d,]*(?:\.\d+)?)\s*(k|thousand)?/i) || text.match(/\$\s*([\d][\d,]*(?:\.\d+)?)\s*(k)?/i);
  if (!m) return null;
  let v = Number(m[1].replace(/,/g, ""));
  if (m[2]) v *= 1000;
  return Number.isFinite(v) ? Math.round(v) : null;
}
function endOfMonth(nowMs, plus = 0) {
  const d = new Date(nowMs); const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1 + plus, 0));
  return e.toISOString().slice(0, 10);
}
function parseAvailability(text, nowMs) {
  if (/available\s+(?:by|before)\s+(\d{4}-\d{2}-\d{2})/i.test(text)) return text.match(/(\d{4}-\d{2}-\d{2})/)[1];
  if (/available\s+(?:this month|now|immediately|right away)|start(?:ing)? this month/i.test(text)) return endOfMonth(nowMs);
  if (/next month/i.test(text)) return endOfMonth(nowMs, 1);
  if (/available\s+(?:this week|within a week)/i.test(text)) return new Date(nowMs + 7 * 86400000).toISOString().slice(0, 10);
  return null;
}
function ordinals(text, n) {
  const refs = new Set();
  const top = text.match(/\btop\s+(\d)\b/i); if (top) for (let i = 1; i <= Math.min(+top[1], n); i += 1) refs.add(i);
  const firstN = text.match(/\bfirst\s+(two|three|four|five|\d)\b/i);
  if (firstN) { const w = { two: 2, three: 3, four: 4, five: 5 }[firstN[1].toLowerCase()] || +firstN[1]; for (let i = 1; i <= Math.min(w, n); i += 1) refs.add(i); }
  for (const m of text.matchAll(/\b(first|second|third|fourth|fifth|1st|2nd|3rd)\b(?!\s+(?:two|three|four|five|\d))/gi)) refs.add(ORD[m[1].toLowerCase()]);
  for (const m of text.matchAll(/#(\d)\b/g)) refs.add(+m[1]);
  if (/\b(all of them|all|these|them|both|each)\b/i.test(text) && !refs.size && n) for (let i = 1; i <= n; i += 1) refs.add(i);
  return [...refs].filter((i) => i >= 1 && i <= n).sort((a, b) => a - b);
}
function keywordsOf(text) {
  return [...new Set(text.toLowerCase().replace(/\$[\d,.]+k?/g, " ").replace(/\d{4}-\d{2}-\d{2}/g, " ").replace(/[^a-z0-9+#\- ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)))].slice(0, 12);
}

// Deterministic fallback for "draft a need from a sentence": restates the person's own words, invents nothing.
function draftNeedRules({ sentence }) {
  const text = String(sentence || "").replace(/\s+/g, " ").trim();
  const first = (text.split(/(?<=[.!?])\s+/)[0] || text).replace(/^(we|i)\s+(need|want|are looking for|am looking for|\'re looking for)\s+/i, "").replace(/[.!?]+$/, "");
  const title = (first.charAt(0).toUpperCase() + first.slice(1)).slice(0, 100);
  return { title, description: text.slice(0, 800), tags: keywordsOf(text).slice(0, 5), budgetMaxUsd: parseMoney(text) };
}

function createDevModel() {
  return {
    name: "dev-rules-v1",
    isModel: false, // no LLM involved
    draftNeed: draftNeedRules,
    interpret({ prompt, ctx }) {
      const text = String(prompt || "").trim();
      if (!text) return { intent: "clarify", clarify: "Describe what your business needs, e.g. “Find providers who can automate contract review…”." };
      const n = ctx.shownCount || 0;
      const money = parseMoney(text);
      const avail = parseAvailability(text, ctx.nowMs);
      const refs = ordinals(text, n);
      const names = (ctx.shownNames || []).map((nm, i) => [i + 1, nm.toLowerCase()]).filter(([, nm]) => text.toLowerCase().includes(nm));
      for (const [i] of names) if (!refs.includes(i)) refs.push(i);
      const base = { criteriaPatch: {}, refs: refs.sort((a, b) => a - b) };
      if (money != null) base.criteriaPatch.budgetMaxUsd = money;
      if (avail) base.criteriaPatch.availableBy = avail;
      const lower = text.toLowerCase();
      if (/\bcompare\b/.test(lower)) return { ...base, intent: "compare" };
      if (/\bwhy\b|\bhow (?:did|do) (?:they|these|those)\b|explain (?:the )?match/.test(lower)) return { ...base, intent: "explain" };
      if (/\b(evidence|similar work|still unknown|unknowns?|what is unknown|what's unknown)\b/.test(lower) && n) return { ...base, intent: "evidence" };
      if (/\b(shortlist|select|save|keep|add)\b.*\b(first|second|third|them|these|#\d|top)\b|\bremove\b.*\bfrom (?:the )?shortlist\b/.test(lower) && n) return { ...base, intent: /\bremove\b/.test(lower) ? "deselect" : "select" };
      if (/\bnew search\b|\bstart over\b|\bsearch for\b|\bfind\b|\blooking for\b|\bneed\b/.test(lower) && !(n && /\b(narrow|only|filter|available|under|below|prefer)\b/.test(lower))) {
        const kw = keywordsOf(text);
        if (!kw.length) return { ...base, intent: "clarify", clarify: "What should the provider be able to do? Describe the work in a sentence." };
        return { ...base, intent: "search", criteriaPatch: { ...base.criteriaPatch, keywords: kw }, replace: true };
      }
      if (n && (money != null || avail || /\b(narrow|only|filter|prefer)\b/.test(lower))) {
        const kw = keywordsOf(text);
        return { ...base, intent: "refine", criteriaPatch: { ...base.criteriaPatch, ...(kw.length ? { keywordsAdd: kw } : {}) } };
      }
      const kw = keywordsOf(text);
      if (!n && kw.length) return { ...base, intent: "search", criteriaPatch: { keywords: kw }, replace: true };
      return { ...base, intent: "clarify", clarify: n ? "I can explain a match, compare results, show evidence, narrow by budget/availability, or shortlist. Which would you like?" : "Describe what your business needs to start." };
    },
    // Wording only. Every fact comes from `data` (records the viewer is allowed to see).
    render({ plan, data }) {
      const t = (s) => ({ text: s });
      switch (plan.intent) {
        case "search": case "refine": {
          if (!data.items.length) return t(`No registered providers match${data.reasonNone ? ` (${data.reasonNone})` : ""}. Nothing was invented: try broader wording or relax the budget/availability constraints.`);
          const c = data.criteria;
          return t(`${data.items.length} provider${data.items.length === 1 ? "" : "s"} match${c.budgetMaxUsd != null ? ` with a declared minimum engagement at or under $${c.budgetMaxUsd}` : ""}${c.availableBy ? ` and declared availability by ${c.availableBy}` : ""}. Ranking uses only declared fields and cited evidence; unknowns are listed per result.`);
        }
        case "explain": return t(data.lines.join("\n"));
        case "compare": return t(data.lines.join("\n"));
        case "evidence": return t(data.lines.join("\n"));
        case "select": return t(`Shortlisted ${data.count} provider${data.count === 1 ? "" : "s"}. The shortlist is kept with this search.`);
        case "deselect": return t("Removed from the shortlist.");
        default: return t(plan.clarify || "Tell me more about what you need.");
      }
    },
    usageEstimate(prompt, out) { return { inputTokens: Math.ceil(String(prompt).length / 4) + 200, outputTokens: Math.ceil(String(out).length / 4) }; }
  };
}
module.exports = { createDevModel, parseMoney, parseAvailability, ordinals, keywordsOf };
