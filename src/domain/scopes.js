// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Connect-specific scopes. Existing Pilot debate/skills scopes imply nothing here.
const SCOPES = Object.freeze({
  "profile.read": "read the owner's own profile, capabilities, evidence (public fields) and organizations",
  "profile.write": "edit the owner's profile, capabilities and evidence",
  "private.read": "read the owner's PRIVATE fields (private qualification, private capabilities/evidence). Off by default",
  "need.read": "read the owner's business needs",
  "need.write": "create and edit the owner's business needs (publishing a need is human-only)",
  "board.read": "browse other members' published needs on the needs board (read-only; the same fields members see)",
  "search.run": "run and follow up searches in the owner's search sessions, compare, select",
  "intro.request": "request an introduction on the owner's behalf (owner-level quotas apply) and withdraw it",
  "intro.respond": "answer introduction requests addressed to the owner (accept/decline)",
  "second_opinion": "ask E3D Pilot's models for a second opinion on the owner's shortlist, spending the owner's OWN capped Pilot credits (max 10 runs/day). Off by default",
  "history.read": "read the owner's action history"
});
// Never delegable: account/profile publication, delegate management, contact preferences, blocking, org admin, identity links.
const DEFAULT_AGENT_SCOPES = Object.freeze(["profile.read", "need.read", "search.run", "board.read"]);
const ALL = Object.keys(SCOPES);
module.exports = { SCOPES, ALL, DEFAULT_AGENT_SCOPES };
