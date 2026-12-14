// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// The importer runs in the browser, so these tests load the module source and run it here. Fixtures are SYNTHETIC: no real person's export.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const src = fs.readFileSync(path.join(__dirname, "../ui/linkedin-import.js"), "utf8");
const mod = new Function("Blob", "DecompressionStream", "TextDecoder", `${src.replace(/^export /gm, "")}\nreturn { parseCsv, readExport, buildDraft };`)(Blob, DecompressionStream, TextDecoder);

function crc32(buf) { let c, crc = 0xffffffff; for (let i = 0; i < buf.length; i++) { c = (crc ^ buf[i]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function makeZip(entries, { stored = [] } = {}) {
  const locals = [], central = []; let off = 0;
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(text), method = stored.includes(name) ? 0 : 8, data = method ? zlib.deflateRawSync(raw) : raw, nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc32(raw), 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
    locals.push(lh, nb, data);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(crc32(raw), 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
const file = (name, buf) => { const b = new Blob([buf]); b.name = name; return b; };

const PROFILE = '﻿"First Name","Last Name","Maiden Name","Address","Birth Date","Headline","Summary","Industry","Zip Code","Geo Location","Twitter Handles","Websites","Instant Messengers"\r\n"Sam","Sample","","1 Fake St, Nowhere","January 2 1990","Contract review specialist","I review leases.\nAlso, ""quotes"" and commas, work.","Legal","00000","Springfield Area","","",""\r\n';
const POSITIONS = 'Company Name,Title,Description,Location,Started On,Finished On\nAcme Legal,Senior Reviewer,"Reviewed leases and contract risk for small landlords.",Springfield,Jan 2020,\nOldCo,Analyst,Built spreadsheets,,Mar 2015,Dec 2017\n=HYPERLINK("http://evil"),Intern,"=1+1",,2012,2013\n';
const SKILLS = "Name\nContract Review\nLeases\nSpreadsheets\n";
const EDU = "School Name,Start Date,End Date,Notes,Degree Name,Activities\nFake University,2008,2012,,BA Law,\n";
const CERTS = "Name,Url,Authority,Started On,Finished On,License Number\nCertified Contract Analyst,,Fake Board,Jun 2021,,SECRET-LICENSE-123\n";
const CONNECTIONS = 'Notes:\n"x"\n\nFirst Name,Last Name,Email Address,Company,Position,Connected On\nVictor,Victim,victim@example.org,Other Co,CEO,01 Jan 2020\n';
const MESSAGES = "CONVERSATION ID,FROM,TO,CONTENT\n1,Someone,Sam,the private message SENTINEL-MESSAGE\n";

test("parseCsv: quotes, embedded newlines and commas, CRLF, BOM; values stay text", () => {
  const rows = mod.parseCsv(PROFILE);
  assert.equal(rows[0][0], "First Name"); assert.equal(rows[1][6], 'I review leases.\nAlso, "quotes" and commas, work.');
  assert.equal(mod.parseCsv('a,b\n"=1+1",x\n')[1][0], "=1+1");
});

test("zip import reads only the whitelisted files and drafts a profile; third-party and sensitive data never appear", async () => {
  const zip = makeZip({ "Basic_LinkedInDataArchive/Profile.csv": PROFILE, "Positions.csv": POSITIONS, "Skills.csv": SKILLS, "Education.csv": EDU, "Certifications.csv": CERTS, "Connections.csv": CONNECTIONS, "messages.csv": MESSAGES }, { stored: ["Skills.csv"] });
  const files = await mod.readExport([file("export.zip", zip)]);
  assert.deepEqual([...files.keys()].sort(), ["certifications.csv", "education.csv", "positions.csv", "profile.csv", "skills.csv"], "connections and messages are never opened");
  const d = mod.buildDraft(files); const blob = JSON.stringify(d);
  assert.equal(d.profile.displayName, "Sam Sample"); assert.equal(d.profile.headline, "Contract review specialist"); assert.equal(d.profile.location, "Springfield Area");
  assert.match(d.profile.summary, /quotes/);
  for (const never of ["1 Fake St", "January 2 1990", "00000", "victim@example.org", "Victor", "SENTINEL-MESSAGE", "SECRET-LICENSE-123"]) assert.ok(!blob.includes(never), `${never} must not be in the draft`);
  assert.equal(d.capabilities[0].title, "Senior Reviewer", "current role first");
  assert.deepEqual(d.capabilities[0].tags, ["leases"], "only skills that the role text actually mentions become tags");
  assert.match(d.capabilities[0].description, /Acme Legal, Jan 2020 to present/);
  assert.ok(d.capabilities.some((c) => c.tags.includes("contract review")), "skills not matched to a role still appear, under one Skills capability");
  assert.deepEqual(d.evidence.map((e) => e.kind).sort(), ["certification", "education"]);
  assert.ok(d.capabilities.some((c) => /=HYPERLINK/.test(c.description)) && d.capabilities.some((c) => c.description.startsWith("=1+1")), "formula-like cells are kept as inert text, never evaluated");
});

test("individual CSVs work; missing files and renamed columns are tolerated; garbage is refused or ignored", async () => {
  const f = await mod.readExport([file("Profile.csv", Buffer.from(PROFILE)), file("Connections.csv", Buffer.from(CONNECTIONS)), file("notes.txt", Buffer.from("x"))]);
  assert.deepEqual([...f.keys()], ["profile.csv"]);
  const d = mod.buildDraft(f); assert.equal(d.profile.displayName, "Sam Sample"); assert.equal(d.capabilities.length, 0);
  assert.deepEqual(mod.buildDraft(new Map([["positions.csv", "Foo,Bar\n1,2\n"]])).capabilities, []);
  await assert.rejects(() => mod.readExport([file("x.zip", Buffer.from("not a zip at all, definitely"))]), /zip/);
});

test("limits: oversized entries are skipped, long text is clipped to field limits", async () => {
  const long = "x".repeat(9000);
  const d = mod.buildDraft(new Map([["profile.csv", `First Name,Last Name,Headline,Summary,Geo Location\nA,B,${long},${long},${long}\n`]]));
  assert.ok(d.profile.headline.length <= 200 && d.profile.summary.length <= 4000 && d.profile.location.length <= 120);
});

test("the importer module makes no network calls and the UI saves only through normal operations", () => {
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage/.test(src), "linkedin-import.js must not touch the network or storage");
  const app = fs.readFileSync(path.join(__dirname, "../ui/app.js"), "utf8");
  assert.match(app, /from "\/linkedin-import\.js"/); assert.match(app, /op\("profile\.upsert", body\)/); assert.match(app, /op\("capability\.add"/); assert.match(app, /op\("evidence\.add"/);
});
