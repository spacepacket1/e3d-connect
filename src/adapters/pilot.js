// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Client for E3D Pilot's hosted MCP server (https://pilot.e3d.ai/mcp): a multi-model debate service. Connect never holds a Pilot
// key of its own; each call uses the member's own key, which has spending caps set on the Pilot side. Tools used: e3d_quote (free),
// e3d_debate (spends the member's credits, at most the quoted max). Everything Pilot returns is untrusted data.
const { DomainError } = require("../domain/errors");

const STOP = new Set(["insufficient_credits", "key_cap_total", "key_cap_per_run", "key_revoked", "key_unknown", "terms_required", "account_suspended", "account_closing", "pricing_paused", "budget_exhausted"]);

function createPilotClient({ baseUrl = process.env.CONNECT_PILOT_URL || "https://pilot.e3d.ai/mcp", timeoutMs = 120000 } = {}) {
  async function call(key, tool, args) {
    const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
    const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
    const transport = new StreamableHTTPClientTransport(new URL(baseUrl), { requestInit: { headers: { Authorization: `Bearer ${key}` } } });
    const client = new Client({ name: "e3d-connect", version: "0.1.0" }, { capabilities: {} });
    try {
      await client.connect(transport);
      const res = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: timeoutMs });
      let data = res.structuredContent;
      if (!data) { const t = (res.content || []).find((c) => c.type === "text"); try { data = JSON.parse(t ? t.text : "{}"); } catch { data = { message: t ? t.text : "" }; } }
      if (res.isError || data.error) {
        const e = data.error || data;
        const code = String(e.code || "pilot_error").slice(0, 60);
        throw new DomainError(STOP.has(code) ? "pilot_account" : "pilot_unavailable", `Pilot says ${code}: ${String(e.message || e.remediation || "request failed").slice(0, 200)}`, { status: STOP.has(code) ? 402 : 502, retryable: !!e.retryable });
      }
      return data;
    } catch (e) {
      if (e instanceof DomainError) throw e;
      throw new DomainError("pilot_unavailable", "Could not reach Pilot. Nothing was charged. Try again later.", { status: 502, retryable: true });
    } finally { try { await client.close(); } catch { /* ignore */ } }
  }
  return {
    quote: (key, args) => call(key, "e3d_quote", args),
    debate: (key, args) => call(key, "e3d_debate", args)
  };
}
module.exports = { createPilotClient };
