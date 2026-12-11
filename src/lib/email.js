// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// ADAPTED from an internal E3D service src/team-invites.js (EMAIL, EMAIL_FORBIDDEN, canonicalEmail, normalizeEmail, ~lines 14-45).
// Change: standalone (no team plumbing). Rule kept: no whitespace/structure characters, no control/bidi characters, 254 max.
const EMAIL = /^[^\s@<>"(),;:[\]\\]{1,64}@[^\s@<>"(),;:[\]\\]{1,190}\.[^\s@<>"(),;:[\]\\.]{2,63}$/;
const EMAIL_FORBIDDEN = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/;

// Canonical inbox for per-recipient LIMITS only (never for identity): drop +tag; gmail dots.
function canonicalEmail(norm) {
  const at = norm.lastIndexOf("@");
  let local = norm.slice(0, at).split("+")[0];
  let domain = norm.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

function normalizeEmail(v) {
  if (typeof v !== "string" || v.length > 254) return null;
  const e = v.trim().toLowerCase();
  return EMAIL.test(e) && !EMAIL_FORBIDDEN.test(e) ? e : null;
}
module.exports = { normalizeEmail, canonicalEmail };
