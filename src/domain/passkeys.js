// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Passkeys (WebAuthn) as a second way to sign in. The emailed code still proves control of an address, creates the account, and is the
// recovery path; a passkey makes later sign-ins one tap. Discoverable credentials with required user verification; no attestation
// (we do not care which authenticator it is). Adding or removing a passkey needs a RECENT sign-in so a stolen cookie cannot plant a
// persistent backdoor or lock the owner out.
const crypto = require("node:crypto");
const { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } = require("@simplewebauthn/server");
const { newToken, sha256 } = require("../lib/ids");
const { appendAudit } = require("../lib/auditchain");
const { E } = require("./errors");

const CHALLENGE_TTL = 5 * 60_000, FRESH_MS = 15 * 60_000, MAX_PER_ACCOUNT = 10;

function createPasskeys({ db, clock, auth, rpName = "E3D-Connect", baseUrl }) {
  const origin = new URL(baseUrl).origin, rpID = new URL(baseUrl).hostname;
  const userHandle = (accountId) => crypto.createHash("sha256").update("connect-user:" + accountId).digest(); // stable, reveals nothing
  const saveChallenge = (challenge, purpose, accountId) => {
    const id = newToken();
    db.prepare("DELETE FROM webauthn_challenges WHERE expires_at <= ?").run(clock.now());
    db.prepare("INSERT INTO webauthn_challenges (id, challenge, purpose, account_id, expires_at) VALUES (?,?,?,?,?)").run(sha256(id), challenge, purpose, accountId || null, clock.now() + CHALLENGE_TTL);
    return id;
  };
  const takeChallenge = (id, purpose) => { // single use, even when the attempt then fails
    const row = typeof id === "string" && db.prepare("SELECT * FROM webauthn_challenges WHERE id = ?").get(sha256(id));
    if (row) db.prepare("DELETE FROM webauthn_challenges WHERE id = ?").run(row.id);
    if (!row || row.purpose !== purpose || row.expires_at <= clock.now()) throw E.invalid("that passkey request expired; try again");
    return row;
  };
  function requireFresh(p) {
    const s = p.sessionId && db.prepare("SELECT created_at FROM sessions WHERE substr(token_hash,1,16) = ? AND account_id = ? AND revoked_at IS NULL").get(p.sessionId, p.accountId);
    if (!s || clock.now() - s.created_at > FRESH_MS) throw E.forbidden("For your security, sign out and sign in again before changing passkeys.");
  }
  const rows = (accountId) => db.prepare("SELECT * FROM passkeys WHERE account_id = ? ORDER BY created_at").all(accountId);

  async function registrationOptions(p) {
    if (p.actor !== "human") throw E.forbidden("only the signed-in person can add a passkey");
    requireFresh(p);
    const have = rows(p.accountId); if (have.length >= MAX_PER_ACCOUNT) throw E.invalid("passkey limit reached; remove one first");
    const acct = db.prepare("SELECT email FROM accounts WHERE id = ?").get(p.accountId);
    const options = await generateRegistrationOptions({
      rpName, rpID, userName: acct.email, userID: userHandle(p.accountId), attestationType: "none",
      excludeCredentials: have.map((r) => ({ id: r.id, transports: r.transports ? JSON.parse(r.transports) : undefined })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" }
    });
    return { options, challengeId: saveChallenge(options.challenge, "register", p.accountId) };
  }
  async function registrationVerify(p, { challengeId, response, label }) {
    if (p.actor !== "human") throw E.forbidden("only the signed-in person can add a passkey");
    requireFresh(p);
    const ch = takeChallenge(challengeId, "register");
    if (ch.account_id !== p.accountId) throw E.invalid("that passkey request expired; try again");
    let v;
    try { v = await verifyRegistrationResponse({ response, expectedChallenge: ch.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true }); }
    catch { throw E.invalid("the passkey could not be verified"); }
    if (!v.verified) throw E.invalid("the passkey could not be verified");
    const c = v.registrationInfo.credential;
    if (db.prepare("SELECT 1 FROM passkeys WHERE id = ?").get(c.id)) throw E.invalid("that passkey is already registered");
    const name = String(label || "Passkey").replace(/[\x00-\x1f<>]/g, "").trim().slice(0, 60) || "Passkey";
    db.prepare("INSERT INTO passkeys (id, account_id, public_key, counter, transports, device_type, backed_up, label, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(c.id, p.accountId, Buffer.from(c.publicKey), c.counter, JSON.stringify(c.transports || []), v.registrationInfo.credentialDeviceType, v.registrationInfo.credentialBackedUp ? 1 : 0, name, clock.now());
    appendAudit(db, { ts: clock.now(), owner: p.accountId, actor: "human", op: "passkey.add", target: sha256(c.id).slice(0, 12), outcome: "ok", detail: name });
    return { added: true, label: name };
  }

  async function loginOptions() {
    const options = await generateAuthenticationOptions({ rpID, userVerification: "required" }); // discoverable: no email is asked
    return { options, challengeId: saveChallenge(options.challenge, "login", null) };
  }
  async function loginVerify({ challengeId, response, label }) {
    const ch = takeChallenge(challengeId, "login");
    const fail = () => E.invalid("passkey sign-in failed"); // one generic failure for every branch
    const cred = response && typeof response.id === "string" && db.prepare("SELECT * FROM passkeys WHERE id = ?").get(response.id);
    if (!cred) throw fail();
    let v;
    try { v = await verifyAuthenticationResponse({ response, expectedChallenge: ch.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: cred.id, publicKey: new Uint8Array(cred.public_key), counter: cred.counter, transports: cred.transports ? JSON.parse(cred.transports) : undefined } }); }
    catch { throw fail(); }
    if (!v.verified) throw fail();
    db.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").run(v.authenticationInfo.newCounter, clock.now(), cred.id);
    appendAudit(db, { ts: clock.now(), owner: cred.account_id, actor: "human", op: "auth.passkey_login", target: sha256(cred.id).slice(0, 12), outcome: "ok", detail: cred.label });
    return { accountId: cred.account_id, sessionToken: auth.createSession(cred.account_id, label) };
  }

  const list = (p) => rows(p.accountId).map((r) => ({ passkeyId: sha256(r.id).slice(0, 16), label: r.label, createdAt: r.created_at, lastUsedAt: r.last_used_at, synced: !!r.backed_up }));
  function remove(p, { passkeyId }) {
    requireFresh(p);
    const row = rows(p.accountId).find((r) => sha256(r.id).slice(0, 16) === passkeyId);
    if (!row) throw E.notFound("passkey not found");
    db.prepare("DELETE FROM passkeys WHERE id = ?").run(row.id);
    return { removed: true };
  }
  return { registrationOptions, registrationVerify, loginOptions, loginVerify, list, remove };
}
module.exports = { createPasskeys };
