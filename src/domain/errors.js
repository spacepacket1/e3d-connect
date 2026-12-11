// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Error catalog shared by HTTP and MCP. Shape follows the MCP convention found in e3d-pilot lib/mcp/agent.js
// (code/message/retryable/retry_after_seconds + a next-step hint for the agent).
class DomainError extends Error {
  constructor(code, message, { status = 400, retryable = false, retryAfterMs, next } = {}) {
    super(message);
    this.code = code; this.status = status; this.retryable = retryable; this.retryAfterMs = retryAfterMs; this.next = next;
  }
  toJSON() {
    return { code: this.code, message: this.message, retryable: this.retryable, retry_after_seconds: this.retryAfterMs ? Math.ceil(this.retryAfterMs / 1000) : undefined, next: this.next };
  }
}
const E = {
  unauthenticated: (m = "authentication required") => new DomainError("unauthenticated", m, { status: 401 }),
  forbidden: (m = "not permitted", next) => new DomainError("forbidden", m, { status: 403, next }),
  notFound: (m = "not found") => new DomainError("not_found", m, { status: 404 }),
  invalid: (m) => new DomainError("invalid", m, { status: 400 }),
  conflict: (m, code = "conflict") => new DomainError(code, m, { status: 409 }),
  rateLimited: (retryAfterMs, m = "rate limited") => new DomainError("rate_limited", m, { status: 429, retryable: true, retryAfterMs }),
  // Deliberately uninformative: used where detail would leak a recipient's blocks/preferences.
  cannotSend: () => new DomainError("cannot_send", "this introduction cannot be requested right now", { status: 422 })
};
module.exports = { DomainError, E };
