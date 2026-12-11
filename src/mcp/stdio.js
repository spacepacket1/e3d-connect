#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Local stdio MCP: CONNECT_TOKEN (a delegate token cnt_… or session cns_…) selects the principal; CONNECT_DB selects the database.
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { createDomain } = require("../domain/domain");
const { buildServer } = require("./server");
const domain = createDomain({ dbFile: process.env.CONNECT_DB || "./data/connect.db" });
const principal = domain.auth.authenticate(process.env.CONNECT_TOKEN || "");
buildServer(domain, principal).connect(new StdioServerTransport());
