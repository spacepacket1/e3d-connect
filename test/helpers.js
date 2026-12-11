// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const { createDomain } = require("../src/domain/domain");
const { fixedClock } = require("../src/adapters/clock");
const { createDevModel } = require("../src/adapters/model");
const { createDevMailer } = require("../src/adapters/mail");
const { seedSynthetic, makeAccount } = require("../fixtures/synthetic");
function newDomain(opts = {}) { const clock = fixedClock(); const mailer = createDevMailer(); const d = createDomain({ clock, mailer, model: createDevModel(), secret: "test-secret", ...opts }); return { d, clock, mailer }; }
function demo() { const ctx = newDomain(); const seed = seedSynthetic(ctx.d); return { ...ctx, seed }; }
// A REAL (non-synthetic) member created through the actual sign-in flow.
async function realMember(ctx, email) {
  const { challengeId } = await ctx.d.auth.requestCode(email);
  const code = ctx.mailer.last("login_code").meta.code;
  const r = ctx.d.auth.verifyCode(email, challengeId, code);
  return { accountId: r.accountId, actor: "human", sessionToken: r.sessionToken };
}
module.exports = { newDomain, demo, realMember, makeAccount };
