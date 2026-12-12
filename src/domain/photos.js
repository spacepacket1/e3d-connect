// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Profile photos. A photo is the owner's identity, so only the signed-in human can set or clear it (agents cannot; this also
// prevents an agent from attaching someone else's face). The server never fetches URLs (no SSRF surface): bytes arrive as base64.
// Accepted: JPEG or PNG, <= 200 KB, 64..2048 px, detected by magic bytes (the client-sent mime is ignored). Metadata (EXIF/GPS,
// ICC, comments, text chunks) is stripped before storage; the stored bytes are what is served.
const crypto = require("node:crypto");
const { E } = require("./errors");

const MAX_BYTES = 200 * 1024, MIN_PX = 64, MAX_PX = 2048;

function stripJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw E.invalid("not a JPEG");
  const out = [b.subarray(0, 2)]; let i = 2, w = 0, h = 0;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) throw E.invalid("corrupt JPEG");
    let m = b[i + 1]; if (m === 0xff) { i += 1; continue; }
    if (m === 0xd9) { out.push(b.subarray(i, i + 2)); i = b.length; break; }
    if (m >= 0xd0 && m <= 0xd7 || m === 0x01) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
    const len = b.readUInt16BE(i + 2); if (len < 2 || i + 2 + len > b.length) throw E.invalid("corrupt JPEG");
    if (m >= 0xc0 && m <= 0xc3) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); }
    if (m === 0xda) { out.push(b.subarray(i)); i = b.length; break; } // entropy-coded data to the end, verbatim
    const drop = (m >= 0xe1 && m <= 0xed) || m === 0xef || m === 0xfe; // keep APP0 (JFIF) and APP14 (Adobe colour transform)
    if (!drop) out.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  if (!w || !h) throw E.invalid("JPEG has no frame header");
  return { bytes: Buffer.concat(out), mime: "image/jpeg", width: w, height: h };
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function stripPng(b) {
  if (b.length < 33 || !b.subarray(0, 8).equals(PNG_SIG)) throw E.invalid("not a PNG");
  const keep = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS"]);
  const out = [PNG_SIG]; let i = 8, w = 0, h = 0, sawEnd = false;
  while (i + 12 <= b.length) {
    const len = b.readUInt32BE(i), type = b.toString("latin1", i + 4, i + 8), end = i + 12 + len;
    if (end > b.length) throw E.invalid("corrupt PNG");
    if (type === "IHDR") { w = b.readUInt32BE(i + 8); h = b.readUInt32BE(i + 12); }
    if (keep.has(type)) out.push(b.subarray(i, end));
    i = end; if (type === "IEND") { sawEnd = true; break; }
  }
  if (!w || !h || !sawEnd) throw E.invalid("corrupt PNG");
  return { bytes: Buffer.concat(out), mime: "image/png", width: w, height: h };
}

function sanitize(base64) {
  if (typeof base64 !== "string" || !base64) throw E.invalid("dataBase64 required");
  const clean = base64.replace(/^data:[^,]*,/, "");
  if (clean.length > Math.ceil(MAX_BYTES * 4 / 3) + 8) throw E.invalid(`photo too large (max ${MAX_BYTES / 1024} KB; the app resizes automatically)`);
  const raw = Buffer.from(clean, "base64");
  if (!raw.length || raw.length > MAX_BYTES) throw E.invalid(`photo too large (max ${MAX_BYTES / 1024} KB)`);
  const r = raw[0] === 0xff ? stripJpeg(raw) : raw[0] === 0x89 ? stripPng(raw) : (() => { throw E.invalid("only JPEG or PNG photos are accepted"); })();
  if (r.width < MIN_PX || r.height < MIN_PX || r.width > MAX_PX || r.height > MAX_PX) throw E.invalid(`photo must be between ${MIN_PX} and ${MAX_PX} pixels on each side`);
  return r;
}

function createPhotos({ db, clock, profiles }) {
  const owned = (p, profileId) => {
    const pf = profileId ? db.prepare("SELECT * FROM profiles WHERE id = ?").get(profileId) : db.prepare("SELECT * FROM profiles WHERE account_id = ? AND kind = 'person'").get(p.accountId);
    if (!pf) throw E.notFound("profile not found");
    profiles.profileForEdit(p, pf.id); // throws not_found for non-owners
    return pf;
  };
  function setPhoto(p, { profileId, dataBase64 }) {
    const pf = owned(p, profileId);
    const r = sanitize(dataBase64), sha = crypto.createHash("sha256").update(r.bytes).digest("hex");
    db.transaction(() => {
      db.prepare("INSERT INTO profile_photos (profile_id, mime, bytes, sha256, width, height, set_by_account, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(profile_id) DO UPDATE SET mime=excluded.mime, bytes=excluded.bytes, sha256=excluded.sha256, width=excluded.width, height=excluded.height, set_by_account=excluded.set_by_account, created_at=excluded.created_at")
        .run(pf.id, r.mime, r.bytes, sha, r.width, r.height, p.accountId, clock.now());
      db.prepare("UPDATE profiles SET revision = revision + 1, updated_at = ? WHERE id = ?").run(clock.now(), pf.id);
    })();
    return { profileId: pf.id, mime: r.mime, width: r.width, height: r.height, bytes: r.bytes.length, sha256: sha };
  }
  function clearPhoto(p, { profileId }) {
    const pf = owned(p, profileId);
    const n = db.prepare("DELETE FROM profile_photos WHERE profile_id = ?").run(pf.id).changes;
    if (n) db.prepare("UPDATE profiles SET revision = revision + 1, updated_at = ? WHERE id = ?").run(clock.now(), pf.id);
    return { profileId: pf.id, cleared: !!n };
  }
  // Owner (or the owner's delegate with profile.read) previewing an unpublished photo.
  function getOwnPhoto(p, { profileId }) {
    const pf = owned(p, profileId);
    const row = db.prepare("SELECT mime, bytes, sha256 FROM profile_photos WHERE profile_id = ?").get(pf.id);
    return row ? { profileId: pf.id, dataUrl: `data:${row.mime};base64,${row.bytes.toString("base64")}`, sha256: row.sha256 } : { profileId: pf.id, dataUrl: null };
  }
  // Public bytes, only for a deliberately published profile (same rule as the public page).
  function publicPhoto(slug, { demo = false, member = false } = {}) {
    const pf = db.prepare("SELECT id, published, public_web, synthetic FROM profiles WHERE slug = ?").get(slug);
    if (!pf || !pf.published || !(pf.public_web || member) || (pf.synthetic && !demo)) return null;
    try { if (!profiles.publicView(slug, { demo, member })) return null; } catch { return null; } // same visibility as the public page (e.g. an agent listing whose sponsor is unpublished)
    return db.prepare("SELECT mime, bytes, sha256 FROM profile_photos WHERE profile_id = ?").get(pf.id) || null;
  }
  const info = (profileId) => db.prepare("SELECT sha256 FROM profile_photos WHERE profile_id = ?").get(profileId) || null;
  return { setPhoto, clearPhoto, getOwnPhoto, publicPhoto, info };
}
module.exports = { createPhotos, sanitize };
