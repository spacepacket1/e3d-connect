// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// SYNTHETIC DEMO DATA ONLY. Every record is flagged synthetic=1, uses *.invalid emails and "(synthetic)" in its name.
// Synthetic and real members are mutually invisible (enforced in src/domain). Nothing here is a real person, company,
// endorsement or outcome, and none of it may be shown outside a demo database.
const { newId } = require("../src/lib/ids");

function makeAccount(domain, email, name) {
  const id = newId("cn", 12);
  domain.db.prepare("INSERT INTO accounts (id, email, display_name, synthetic, created_at) VALUES (?,?,?,1,?)").run(id, email, name, domain.clock.now());
  domain.db.prepare("INSERT INTO contact_prefs (account_id, updated_at) VALUES (?,?)").run(id, domain.clock.now());
  return { accountId: id, actor: "human" };
}
const ex = (slug) => `https://example.com/synthetic/${slug}`;

const PROVIDERS = [
  { key: "lexiflow", name: "LexiFlow Labs (synthetic)", headline: "Contract review automation for small commercial teams", summary: "Synthetic demo provider. Builds clause extraction and review assistants.",
    caps: [{ title: "Contract review automation", description: "Clause extraction, risk flags and redline suggestions for commercial leases and vendor contracts", tags: ["contracts", "legal", "automation", "real-estate", "review"], availableFrom: "2026-12-15", minEngagementUsd: 3500 }],
    evidence: [{ kind: "case_study", title: "Lease clause extraction pilot (synthetic example)", summary: "Self-reported synthetic case study", url: ex("lexiflow-lease") }, { kind: "work_sample", title: "Redline assistant demo (synthetic)", url: ex("lexiflow-redline") }] },
  { key: "estatebrain", name: "EstateBrain Studio (synthetic)", headline: "AI for commercial real-estate documents", summary: "Synthetic demo provider focused on leases and property documents.",
    caps: [{ title: "Commercial lease analysis", description: "Automated contract review and abstraction of commercial real estate leases", tags: ["contracts", "real-estate", "lease", "review", "automation"], availableFrom: "2027-01-10", minEngagementUsd: 4800 }],
    evidence: [{ kind: "work_sample", title: "Lease abstraction sample (synthetic)", url: ex("estatebrain-sample") }] },
  { key: "bigabstract", name: "Meridian Abstracts (synthetic)", headline: "Enterprise lease abstraction", summary: "Synthetic demo provider for large portfolios.",
    caps: [{ title: "Enterprise contract review and lease abstraction", description: "Portfolio-scale contract review automation", tags: ["contracts", "real-estate", "review", "automation"], availableFrom: "2026-12-12", minEngagementUsd: 12000 }],
    evidence: [{ kind: "case_study", title: "Portfolio rollout (synthetic example)", url: ex("meridian-rollout") }] },
  { key: "undeclared", name: "ClauseCraft (synthetic)", headline: "Contract review assistants", summary: "Synthetic demo provider that has not declared pricing or availability.",
    caps: [{ title: "Contract review assistant", description: "Automates first-pass contract review", tags: ["contracts", "review", "automation"] }], evidence: [] },
  { key: "docextract", name: "ParseWorks (synthetic)", headline: "Document extraction and OCR pipelines", summary: "Synthetic demo provider. Extracts structured data from scanned contracts and forms.",
    caps: [{ title: "Document extraction pipelines", description: "OCR and structured extraction from scanned paperwork", tags: ["ocr", "extraction", "documents"], availableFrom: "2026-12-20", minEngagementUsd: 2500 }],
    evidence: [{ kind: "link", title: "Extraction benchmark write-up (synthetic)", url: ex("parseworks-bench") }] },
  { key: "voice", name: "Callwise Agents (synthetic)", headline: "Voice agents for customer support", summary: "Synthetic demo provider.", caps: [{ title: "Voice support agents", description: "Phone and voice assistants for support teams", tags: ["voice", "support", "agents"], availableFrom: "2026-12-18", minEngagementUsd: 6000 }], evidence: [] },
  { key: "salesops", name: "PipelineForge (synthetic)", headline: "Sales operations automation", summary: "Synthetic demo provider.", caps: [{ title: "CRM enrichment and outreach drafting", description: "Lead enrichment and drafting for sales teams", tags: ["sales", "crm", "enrichment"], availableFrom: "2026-12-10", minEngagementUsd: 2000 }], evidence: [{ kind: "link", title: "Enrichment workflow demo (synthetic)", url: ex("pipelineforge") }] },
  { key: "data", name: "TidyData Co (synthetic)", headline: "Data pipelines and analytics", summary: "Synthetic demo provider.", caps: [{ title: "Data pipeline engineering", description: "ETL, warehouse and dashboard builds", tags: ["data", "etl", "analytics"], availableFrom: "2027-02-01", minEngagementUsd: 8000 }], evidence: [] }
];

function seedSynthetic(domain) {
  const out = { providers: {}, buyers: {} };
  for (const p of PROVIDERS) {
    const principal = makeAccount(domain, `${p.key}.synthetic@example.invalid`, p.name);
    const prof = domain.execute(principal, "profile.upsert", { displayName: p.name, headline: p.headline, summary: p.summary, privateQualification: `PRIVATE synthetic notes for ${p.key}: internal rate card (never shown)` });
    const capIds = p.caps.map((c) => domain.execute(principal, "capability.add", { profileId: prof.profileId, ...c }).capabilityId);
    for (const e of p.evidence) domain.execute(principal, "evidence.add", { profileId: prof.profileId, capabilityId: capIds[0], ...e });
    domain.execute(principal, "profile.publish", { profileId: prof.profileId, publicWeb: true });
    out.providers[p.key] = { principal, profileId: prof.profileId };
  }
  // A researched, non-member organization: appears in results labelled as such; cannot receive introductions.
  const sys = makeAccount(domain, "researcher.synthetic@example.invalid", "Synthetic researcher");
  const orgId = newId("org");
  domain.db.prepare("INSERT INTO organizations (id, name, kind, synthetic, created_by, created_at) VALUES (?,?,?,?,?,?)").run(orgId, "Northwind Legal AI (synthetic, researched)", "researched_external", 1, sys.accountId, domain.clock.now());
  const rid = newId("pf");
  domain.db.prepare("INSERT INTO profiles (id, kind, org_id, slug, display_name, headline, summary, published, public_web, published_at, synthetic, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,1,?,1,?,?)")
    .run(rid, "organization", orgId, "northwind-legal-ai-synthetic", "Northwind Legal AI (synthetic, researched)", "Contract review software vendor (researched from public sources)", "Synthetic researched organization. Not a Connect member; has not consented to be listed.", domain.clock.now(), domain.clock.now(), domain.clock.now());
  domain.db.prepare("INSERT INTO capabilities (id, profile_id, title, description, tags, visibility, created_at) VALUES (?,?,?,?,?, 'public', ?)").run(newId("cap"), rid, "Contract review software", "Contract review automation product", JSON.stringify(["contracts", "review", "automation"]), domain.clock.now());
  out.researched = { profileId: rid };

  const buyer = makeAccount(domain, "harbor.synthetic@example.invalid", "Harbor CRE Partners (synthetic)");
  const bp = domain.execute(buyer, "profile.upsert", { displayName: "Harbor CRE Partners (synthetic)", headline: "Small commercial real-estate business", summary: "Synthetic demo business." });
  domain.execute(buyer, "capability.add", { profileId: bp.profileId, title: "Commercial property management", description: "Manages small commercial properties", tags: ["real-estate"] });
  domain.execute(buyer, "profile.publish", { profileId: bp.profileId, publicWeb: true });
  const need = domain.execute(buyer, "need.upsert", { title: "Automate contract review", description: "We review ~40 commercial leases a quarter by hand and want a paid pilot", tags: ["contracts", "automation", "real-estate"], budgetMaxUsd: 5000, neededBy: "2027-01-15" });
  domain.execute(buyer, "need.publish", { needId: need.needId });
  out.buyers.harbor = { principal: buyer, needId: need.needId, profileId: bp.profileId };
  const b2 = makeAccount(domain, "oakline.synthetic@example.invalid", "Oakline Logistics (synthetic)");
  const n2 = domain.execute(b2, "need.upsert", { title: "Voice agent for dispatch calls", description: "Customer support voice automation for dispatch", tags: ["voice", "support"], budgetMaxUsd: 9000 });
  domain.execute(b2, "need.publish", { needId: n2.needId });
  out.buyers.oakline = { principal: b2, needId: n2.needId };
  return out;
}
module.exports = { seedSynthetic, makeAccount, PROVIDERS };
