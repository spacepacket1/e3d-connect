// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// A tiny software WebAuthn authenticator (ES256, "none" attestation) so passkey flows can be tested without a browser.
const crypto = require("node:crypto");
const cborHead = (major, n) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
function cbor(v) {
  if (Buffer.isBuffer(v)) return Buffer.concat([cborHead(2, v.length), v]);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([cborHead(3, b.length), b]); }
  if (typeof v === "number") return v >= 0 ? cborHead(0, v) : cborHead(1, -1 - v);
  if (v instanceof Map) return Buffer.concat([cborHead(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("cbor type");
}
const b64u = (b) => Buffer.from(b).toString("base64url");
function createAuthenticator({ rpId, origin, uv = true }) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credId = crypto.randomBytes(32); let counter = 0;
  const rpIdHash = crypto.createHash("sha256").update(rpId).digest();
  const flags = (extra) => (0x01 | (uv ? 0x04 : 0) | extra);
  const clientData = (type, challenge, o = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: o, crossOrigin: false }));
  return {
    id: b64u(credId),
    create(challenge, { o = origin } = {}) {
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const cnt = Buffer.alloc(4); cnt.writeUInt32BE(counter);
      const authData = Buffer.concat([rpIdHash, Buffer.from([flags(0x40)]), cnt, Buffer.alloc(16), len, credId, cose]);
      const att = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
      return { id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
        response: { clientDataJSON: b64u(clientData("webauthn.create", challenge, o)), attestationObject: b64u(att), transports: ["internal"] } };
    },
    get(challenge, { o = origin, rp = rpIdHash } = {}) {
      counter++; const cnt = Buffer.alloc(4); cnt.writeUInt32BE(counter);
      const authData = Buffer.concat([rp, Buffer.from([flags(0)]), cnt]);
      const cd = clientData("webauthn.get", challenge, o);
      const sig = crypto.sign("sha256", Buffer.concat([authData, crypto.createHash("sha256").update(cd).digest()]), privateKey);
      return { id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
        response: { clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(sig), userHandle: b64u(crypto.randomBytes(32)) } };
    },
    setCounter(n) { counter = n; }
  };
}
module.exports = { createAuthenticator };
