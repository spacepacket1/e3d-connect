// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { createDevModel } = require("../src/adapters/model");
const { createDomain } = require("../src/domain/domain");
const { createApp } = require("../src/http/server");
const { sanitize } = require("../src/domain/photos");

const crc = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; })();
const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, "latin1"); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
function png(w, h, extra = []) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 120);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), ...extra, chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const seg = (m, data) => { const b = Buffer.alloc(4 + data.length); b[0] = 0xff; b[1] = m; b.writeUInt16BE(2 + data.length, 2); data.copy(b, 4); return b; };
function jpeg(w, h) { // structurally valid segment layout (the sanitizer walks segments; it does not decode pixels)
  const sof = Buffer.alloc(15); sof[0] = 8; sof.writeUInt16BE(h, 1); sof.writeUInt16BE(w, 3); sof[5] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from([0x4a,0x46,0x49,0x46,0,1,1,0,0,1,0,1,0,0])), seg(0xe1, Buffer.from("Exif\0\0GPSLatitude=51.5,Longitude=-0.12")), seg(0xfe, Buffer.from("secret comment")), seg(0xc0, sof), Buffer.from([0xff, 0xda, 0, 4, 1, 0]), Buffer.from("scan-data"), Buffer.from([0xff, 0xd9])]);
}

test("photo sanitizer: strips metadata, rejects other formats, oversize and tiny/huge dimensions", () => {
  const p = sanitize(png(128, 128, [chunk("tEXt", Buffer.from("Author\0Jane Doe")), chunk("eXIf", Buffer.from("GPS"))]).toString("base64"));
  assert.equal(p.mime, "image/png"); assert.ok(!p.bytes.includes("Jane Doe") && !p.bytes.includes("eXIf"));
  const j = sanitize(jpeg(256, 256).toString("base64"));
  assert.equal(j.mime, "image/jpeg"); assert.ok(!j.bytes.includes("GPSLatitude") && !j.bytes.includes("secret comment") && j.bytes.includes("JFIF") && j.bytes.includes("scan-data"));
  assert.throws(() => sanitize(Buffer.from("GIF89a....").toString("base64")), /JPEG or PNG/);
  assert.throws(() => sanitize(Buffer.from("<svg onload=alert(1)>").toString("base64")), /JPEG or PNG/);
  assert.throws(() => sanitize(png(32, 32).toString("base64")), /pixels/);
  assert.throws(() => sanitize(Buffer.alloc(210 * 1024, 0xff).toString("base64")), /too large/);
});

async function boot() {
  const domain = createDomain({ secret: "test-secret", model: createDevModel() });
  const server = createApp(domain, { dev: true, demo: false });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body, token) => { const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body || {}) }); return { status: r.status, json: await r.json() }; };
  const login = async (email) => { const c = (await post("/api/auth/code", { email })).json; return (await post("/api/auth/verify", { email, challengeId: c.challengeId, code: c.devCode })).json.sessionToken; };
  return { server, base, post, login };
}

test("photo flow: human sets, agents cannot, public only after publish, owner previews drafts, other users cannot touch it", async () => {
  const t = await boot();
  try {
    const me = await t.login("owner@example.invalid"), other = await t.login("other@example.invalid");
    const pf = (await t.post("/api/op/profile.upsert", { displayName: "Photo Owner", headline: "Contract reviewer" }, me)).json.result;
    const img = png(256, 256, [chunk("tEXt", Buffer.from("Comment\0private note"))]).toString("base64");
    const set = await t.post("/api/op/profile.photo.set", { profileId: pf.profileId, dataBase64: img }, me);
    assert.equal(set.status, 200); assert.equal(set.json.result.mime, "image/png");
    // draft: no public URL, no public bytes, owner preview works
    assert.equal((await fetch(`${t.base}/photo/${pf.slug}`)).status, 404);
    const mine = (await t.post("/api/op/profile.mine", {}, me)).json.result.profiles[0];
    assert.equal(mine.hasPhoto, true); assert.equal(mine.photoUrl, null);
    const prev = (await t.post("/api/op/profile.photo.get", { profileId: pf.profileId }, me)).json.result;
    assert.match(prev.dataUrl, /^data:image\/png;base64,/); assert.ok(!Buffer.from(prev.dataUrl.split(",")[1], "base64").includes("private note"));
    // an agent cannot set or clear it; another user sees not_found
    const dg = (await t.post("/api/op/delegate.create", { name: "bot", scopes: ["profile.read", "profile.write"] }, me)).json.result;
    assert.equal((await t.post("/api/op/profile.photo.set", { profileId: pf.profileId, dataBase64: img }, dg.token)).status, 403);
    assert.equal((await t.post("/api/op/profile.photo.clear", { profileId: pf.profileId }, dg.token)).status, 403);
    assert.equal((await t.post("/api/op/profile.photo.set", { profileId: pf.profileId, dataBase64: img }, other)).status, 404);
    // publish -> public bytes with safe headers
    await t.post("/api/op/capability.add", { profileId: pf.profileId, title: "Contract review", description: "x", tags: ["contract"] }, me);
    assert.equal((await t.post("/api/op/profile.publish", { profileId: pf.profileId }, me)).status, 200);
    assert.equal((await fetch(`${t.base}/photo/${pf.slug}`)).status, 404, "members-only publish is not public web");
    assert.equal((await t.post("/api/op/profile.publish", { profileId: pf.profileId, publicWeb: true }, me)).status, 200);
    const r = await fetch(`${t.base}/photo/${pf.slug}`);
    assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "image/png"); assert.equal(r.headers.get("x-content-type-options"), "nosniff"); assert.match(r.headers.get("content-security-policy"), /sandbox/);
    const pub = (await t.post("/api/op/profile.view", { profileId: pf.profileId }, other)).json.result;
    assert.match(pub.photoUrl, /^\/photo\/photo-owner\?v=/);
    // clear -> gone; unknown slug uniform 404
    assert.equal((await t.post("/api/op/profile.photo.clear", { profileId: pf.profileId }, me)).json.result.cleared, true);
    assert.equal((await fetch(`${t.base}/photo/${pf.slug}`)).status, 404);
    assert.equal((await fetch(`${t.base}/photo/nope`)).status, 404);
    // junk is rejected
    assert.equal((await t.post("/api/op/profile.photo.set", { profileId: pf.profileId, dataBase64: Buffer.from("not an image").toString("base64") }, me)).status, 400);
  } finally { t.server.close(); }
});
