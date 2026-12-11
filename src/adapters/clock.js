// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
function systemClock() { return { now: () => Date.now() }; }
function fixedClock(start = Date.parse("2026-12-09T12:00:00Z")) { let t = start; return { now: () => t, advance: (ms) => { t += ms; } }; }
module.exports = { systemClock, fixedClock };
