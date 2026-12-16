// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Keyword matching shared by search, new-match lists and introduction reasons, so they can never disagree about what "matches".
const lc = (s) => String(s || "").toLowerCase();
const words = (s) => lc(s).replace(/[^a-z0-9+#]+/g, " ").split(" ").filter((w) => w.length > 2);
const stem = (w) => w.replace(/(ing|ed|es|s)$/, "");
function matchTerms(kws, hay) { const set = new Set(words(hay).map(stem)); return kws.filter((k) => set.has(stem(k))); }
module.exports = { lc, words, stem, matchTerms };
