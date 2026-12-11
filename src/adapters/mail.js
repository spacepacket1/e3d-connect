// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Development mail adapter: messages go to an in-memory/DB-free outbox, never to the network.
// A production adapter (SES etc.) implements the same send({to, subject, text, kind}) contract.
function createDevMailer() {
  const outbox = [];
  return {
    name: "dev-outbox",
    async send(msg) { outbox.push({ ...msg, at: Date.now() }); return { id: `dev_${outbox.length}` }; },
    outbox,
    last(kind) { return [...outbox].reverse().find((m) => !kind || m.kind === kind); }
  };
}
module.exports = { createDevMailer };
