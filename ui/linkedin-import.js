// SPDX-License-Identifier: AGPL-3.0-only
// Start a profile from the member's OWN LinkedIn data export. Runs entirely in the browser: the file is read locally, only a short
// whitelist of files is ever opened, and nothing is sent anywhere by this module (it makes no network calls). The member reviews a draft
// and only what they approve is saved through the normal profile operations, as self-reported text.
//
// Deliberately NOT read: connections, messages, invitations, endorsements, recommendations, contact details, birth date, address,
// phone, email, license numbers, or anything about other people. Those files are never decompressed.
//
// File and column names come from LinkedIn's export format as best known; the parser tolerates missing files and renamed columns.

const WANTED = new Set(["profile.csv", "positions.csv", "skills.csv", "education.csv", "certifications.csv"]);
const MAX_ZIP_BYTES = 2 * 1024 ** 3;        // we only slice what we need, so a big archive is fine
const MAX_ENTRY_BYTES = 5 * 1024 * 1024;    // per whitelisted file, uncompressed
const MAX_ROWS = 2000;

const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const clipBlock = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\r\n?/g, "\n").trim().slice(0, n);

// ---- CSV (RFC 4180-ish; all values stay plain text, nothing is evaluated) ----------------------------------------------------------
export function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  const s = String(text || "").replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === "") q = true; // a quote only opens a quoted cell at the start of the cell
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); cell = ""; rows.push(row); row = []; if (rows.length > MAX_ROWS + 50) break; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
// Some exports put a "Notes" preamble before the header row; find the row that contains the columns we need.
function table(text, needAny) {
  const rows = parseCsv(text); const want = needAny.map((x) => x.toLowerCase());
  const hi = rows.findIndex((r) => r.some((c) => want.includes(String(c).trim().toLowerCase())));
  if (hi < 0) return [];
  const head = rows[hi].map((c) => String(c).trim().toLowerCase());
  return rows.slice(hi + 1, hi + 1 + MAX_ROWS).filter((r) => r.some((c) => String(c).trim())).map((r) => Object.fromEntries(head.map((k, i) => [k, r[i] == null ? "" : r[i]])));
}

// ---- ZIP (reads the central directory; opens only whitelisted entries; stored or deflate) --------------------------------------------
const u16 = (v, o) => v.getUint16(o, true), u32 = (v, o) => v.getUint32(o, true);
async function inflate(bytes, cap) {
  const ds = new DecompressionStream("deflate-raw");
  const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader(); const parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > cap) { await reader.cancel(); throw new Error("a file inside the archive is larger than expected"); } parts.push(value); }
  return new Blob(parts).text();
}
async function readZipEntries(file) {
  if (file.size > MAX_ZIP_BYTES) throw new Error("that archive is too large");
  const tailLen = Math.min(file.size, 65557 + 22);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1; for (let i = tail.byteLength - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("that does not look like a zip file");
  const count = u16(tail, eocd + 10), cdSize = u32(tail, eocd + 12), cdOff = u32(tail, eocd + 16);
  if (cdOff === 0xffffffff || count === 0xffff) throw new Error("this archive uses an unsupported zip variant; upload the individual CSV files instead");
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer()); const out = new Map(); let p = 0;
  for (let k = 0; k < count && p + 46 <= cd.byteLength; k++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const method = u16(cd, p + 10), csize = u32(cd, p + 20), usize = u32(cd, p + 24), nlen = u16(cd, p + 28), elen = u16(cd, p + 30), clen = u16(cd, p + 32), loff = u32(cd, p + 42);
    const name = new TextDecoder().decode(new Uint8Array(cd.buffer, p + 46, nlen)); p += 46 + nlen + elen + clen;
    const base = name.split("/").pop().toLowerCase();
    if (!WANTED.has(base) || out.has(base) || name.endsWith("/")) continue; // everything else is never opened
    if (usize > MAX_ENTRY_BYTES) continue;
    const lh = new DataView(await file.slice(loff, loff + 30).arrayBuffer()); if (u32(lh, 0) !== 0x04034b50) continue;
    const start = loff + 30 + u16(lh, 26) + u16(lh, 28);
    const data = new Uint8Array(await file.slice(start, start + csize).arrayBuffer());
    if (method === 0) out.set(base, new TextDecoder().decode(data)); else if (method === 8) out.set(base, await inflate(data, MAX_ENTRY_BYTES)); // other methods: skipped
  }
  return out;
}
// Accepts the zip, individual CSVs, or a mix. Returns Map(lowercase file name -> text) for whitelisted files only.
export async function readExport(files) {
  const out = new Map();
  for (const f of files) {
    const name = String(f.name || "").toLowerCase();
    if (name.endsWith(".zip")) for (const [k, v] of await readZipEntries(f)) out.set(k, v);
    else if (WANTED.has(name) && f.size <= MAX_ENTRY_BYTES) out.set(name, await f.text());
  }
  return out;
}

// ---- Draft -----------------------------------------------------------------------------------------------------------------------
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function when(s) { const m = /(?:([A-Za-z]{3})[a-z]*\s+)?(\d{4})/.exec(String(s || "")); return m ? Number(m[2]) * 12 + (m[1] ? (MONTHS[m[1].toLowerCase()] || 1) : 1) : 0; }
const span = (a, b) => { const x = clip(a, 20), y = clip(b, 20); return x || y ? `${x || "?"} to ${y || "present"}` : ""; };

export function buildDraft(files) {
  const draft = { profile: {}, capabilities: [], evidence: [], found: [...files.keys()].sort() };
  const prof = files.has("profile.csv") ? table(files.get("profile.csv"), ["first name", "headline", "summary"])[0] : null;
  if (prof) {
    const name = clip(`${prof["first name"] || ""} ${prof["last name"] || ""}`, 120);
    draft.profile = { displayName: name, headline: clip(prof.headline, 200), summary: clipBlock(prof.summary, 4000), location: clip(prof["geo location"], 120) };
  }
  const skills = files.has("skills.csv") ? [...new Set(table(files.get("skills.csv"), ["name"]).map((r) => clip(r.name, 40).toLowerCase()).filter(Boolean))] : [];
  const positions = files.has("positions.csv") ? table(files.get("positions.csv"), ["company name", "title"]) : [];
  positions.sort((a, b) => (when(b["finished on"]) || 9e9) - (when(a["finished on"]) || 9e9) || when(b["started on"]) - when(a["started on"]));
  const used = new Set();
  for (const r of positions.slice(0, 4)) {
    const title = clip(r.title, 160); if (!title) continue;
    const text = `${r.title} ${r.description}`.toLowerCase();
    const tags = skills.filter((s) => text.includes(s)).slice(0, 5); tags.forEach((t) => used.add(t));
    const where = [clip(r["company name"], 80), span(r["started on"], r["finished on"])].filter(Boolean).join(", ");
    draft.capabilities.push({ title, description: clipBlock([r.description, where ? `Role held at ${where}.` : ""].filter(Boolean).join("\n\n"), 2000), tags });
  }
  const rest = skills.filter((s) => !used.has(s)).slice(0, 8);
  if (rest.length) draft.capabilities.push({ title: "Skills", description: "Skills listed on my LinkedIn profile.", tags: rest });
  if (files.has("certifications.csv")) for (const r of table(files.get("certifications.csv"), ["name", "authority"]).slice(0, 4)) {
    const t = clip(r.name, 200); if (t) draft.evidence.push({ kind: "certification", title: t, summary: clip([r.authority && `Issued by ${clip(r.authority, 80)}`, span(r["started on"], r["finished on"])].filter(Boolean).join(". "), 500) });
  }
  if (files.has("education.csv")) for (const r of table(files.get("education.csv"), ["school name", "degree name"]).slice(0, 3)) {
    const t = clip([r["degree name"], r["school name"]].filter(Boolean).join(", "), 200); if (t) draft.evidence.push({ kind: "education", title: t, summary: clip(span(r["start date"], r["end date"]), 100) });
  }
  return draft;
}
