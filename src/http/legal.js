// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
// Privacy policy and terms of service, rendered from what THIS deployment actually has configured (model provider, bot check,
// operator name and contact). Operators of other deployments must review and adapt the wording for their own situation.
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const UPDATED = "December 11, 2026";

function config(env = process.env) {
  return {
    operator: env.CONNECT_OPERATOR_NAME || "the operator of this service",
    contact: env.CONNECT_CONTACT_EMAIL || "",
    jurisdiction: env.CONNECT_JURISDICTION || "",
    claude: !!env.ANTHROPIC_API_KEY,
    turnstile: !!(env.CONNECT_TURNSTILE_SECRET && env.CONNECT_TURNSTILE_SITEKEY),
    sourceUrl: env.CONNECT_SOURCE_URL || "https://github.com/spacepacket1/e3d-connect",
    host: (() => { try { return new URL(env.CONNECT_BASE_URL).hostname; } catch { return "this site"; } })()
  };
}
const contactLine = (c) => (c.contact ? `<a href="mailto:${esc(c.contact)}">${esc(c.contact)}</a>` : "the contact address published by the operator of this site");
const shell = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} - E3D-Connect</title><link rel="stylesheet" href="/style.css"></head><body><main class="pub"><div class="card legal">${body}<p class="muted sm"><a href="/">Back to E3D-Connect</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/source">Source code</a></p></div></main></body></html>`;

function privacyPage(c = config()) {
  return shell("Privacy Policy", `
<h1>Privacy Policy</h1>
<p class="muted">Last updated ${UPDATED}. This is an early-stage service (version 0.x); we will update this page as it changes.</p>

<h2>Who we are</h2>
<p>E3D-Connect at <strong>${esc(c.host)}</strong> is run by ${esc(c.operator)} (&ldquo;we&rdquo;). Questions, requests and complaints about your data: ${contactLine(c)}. The software is open source (AGPL-3.0); the code is at <a href="/source">/source</a> and shows exactly what is described here.</p>

<h2>What we collect</h2>
<ul>
<li><strong>Account:</strong> your email address and when the account was created. Sign-in codes are stored only as hashes and expire after 10 minutes.</li>
<li><strong>Sign-in sessions:</strong> a hashed session token, a short label such as &ldquo;Chrome on macOS&rdquo;, and dates. Passkeys: the public key, a name you choose or a device name, and dates. We never receive a passkey&rsquo;s private key, fingerprint or face data.</li>
<li><strong>What you add:</strong> your profile (name, headline, summary, location, capabilities, evidence links, optional photo, and an optional private qualification note), organizations, needs you post, your searches and the conversation with the search assistant, and introduction requests (the purpose message and the fields you choose to share).</li>
<li><strong>Agents you connect:</strong> each connection&rsquo;s name, permissions, expiry and last use. Everything an agent does for you is recorded as done by an agent on your behalf.</li>
<li><strong>Activity log:</strong> what operation was performed, by you or your agent, when, and whether it succeeded. It uses internal ids, not your name or email, and is kept in a tamper-evident chain.</li>
<li><strong>Usage counts:</strong> per operation, how many model tokens were used (no content).</li>
<li><strong>Product events:</strong> a short record that a successful action happened (for example &ldquo;profile published&rdquo; or &ldquo;search completed&rdquo;), with the time and your internal account id, so we can see whether the service is useful. They contain no message text, contact details or tokens, and are deleted with your account.</li>
<li><strong>LinkedIn import (optional):</strong> if you start a profile from your own LinkedIn data export, the file is read in your browser and is not uploaded. Only the profile, positions, skills, education and certification files are opened; connections, messages and anything about other people are ignored. You review a draft, and only what you approve is saved, as self-reported text.</li>
<li><strong>Second opinions (optional):</strong> if you connect your own E3D Pilot key, it is stored encrypted and used only when you ask for a second opinion. We then send E3D Pilot (a service also operated by FutCo LLC) your structured search criteria, any note you add, and the declared public text of the providers you shortlisted with their names, contact details and links removed. Pilot passes it to AI model providers to produce an answer. You see the exact text and maximum cost first, can disconnect your key at any time, and it is deleted with your account.</li>
<li><strong>Reports:</strong> if you report a profile, we keep the report (target, reason, your note) and email it to the operator. It identifies you by internal account id, not by email, and is detached from you if you delete your account.</li>
<li><strong>Technical logs:</strong> our web server records your IP address, time, requested address, response code and browser user agent. The application log records time, route, response code and an internal account id, never your email, codes, tokens or message text.</li>
<li><strong>Cookies:</strong> one strictly necessary, HttpOnly cookie that keeps you signed in. No advertising or analytics cookies, trackers or third-party scripts${c.turnstile ? " other than the Cloudflare sign-in check described below" : ""}.</li>
</ul>

<h2>How we use it</h2>
<p>To run the service: sign you in, show and search profiles, let people request and accept introductions, email you sign-in codes and notices about introduction requests and decisions, protect the service from abuse (rate limits, ${c.turnstile ? "bot checks, " : ""}audit logs), and keep it reliable. We do not sell your data, show ads, build advertising profiles, or use your content to train AI models.</p>

<h2>Who can see what</h2>
<ul>
<li><strong>Private by default.</strong> A profile is visible to others only after you publish it, and you can unpublish it at any time. Publishing makes it findable by signed-in members and the agents they authorize. It gets a page on the public web, readable by anyone with the link, only if you choose that. Your private qualification note is never shown to others.</li>
<li><strong>Introductions are mutual.</strong> A person you ask sees your name, profile, and the purpose you wrote, but not your email. Contact details are released only if they accept, and only the fields you chose. Once released, we cannot take them back.</li>
<li><strong>Blocks</strong> hide you from the person who blocked you.</li>
<li><strong>Your agents</strong> can see only what the permissions you granted allow, and you can revoke them instantly.</li>
<li><strong>AI agent listings</strong> are tied to a named human sponsor, who receives the introduction requests sent to the agent.</li>
</ul>

<h2>Service providers we use</h2>
<ul>
<li><strong>Amazon Web Services:</strong> hosting in the United States and email delivery (Amazon SES) of sign-in codes, notices and, only if you turn it on in your settings, a weekly email of possible matches (titles and reasons from declared profile and need text, no contact details, no tracking pixels). Every such email has a one-click unsubscribe link, and the setting is off by default.</li>
<li><strong>Cloudflare:</strong> DNS${c.turnstile ? ", and the Turnstile bot check on the sign-in page. Cloudflare sees your visit to the check and may set its own cookies or storage while it runs" : ""}.</li>
${c.claude ? "<li><strong>Anthropic (Claude):</strong> when you search, the text of your message, the current search criteria and the number of results already shown are sent to Anthropic&rsquo;s API to turn your request into a structured search. If you ask the assistant to draft a need from a sentence, that sentence (and your profile headline, if you are importing one) is sent the same way. Profiles, private notes and contact details are not sent. Anthropic processes this under its own terms and privacy policy.</li>" : "<li>Searches are interpreted on our own server; your messages are not sent to an AI provider.</li>"}
<li><strong>Let&rsquo;s Encrypt:</strong> issues our TLS certificate (no personal data). <strong>GitHub</strong> hosts our source code (no personal data).</li>
</ul>
<p>If you connect your own AI agent, what that agent and its provider do with data it reads through Connect is governed by that provider, not by us.</p>

<h2>How long we keep it</h2>
<ul>
<li>Account, profile, needs, searches, introductions: until you delete them or your account.</li>
<li>Sign-in codes: 10 minutes. Browser sessions: 30 days or until you sign out.</li>
<li>Web server logs: 14 days. Database backups: up to 30 days after they are made.</li>
<li>Activity log entries (opaque ids and operation names): kept after account deletion because the chain would break if edited; they do not contain your email or profile text.</li>
<li>If an address bounces or complains, we keep that address on a suppression list so it is not emailed again.</li>
</ul>

<h2>Your choices and rights</h2>
<p>From the app (Introductions screen) you can <strong>download all your data</strong> as a JSON file and <strong>delete your account</strong>, which removes your profiles, photo, needs, searches, introduction records, agent connections, sessions and passkeys. People who were already given your contact details keep them. You can edit or unpublish your profile at any time and end any session or agent connection.</p>
<p>Depending on where you live (for example the EU, UK or California) you may also have the right to access, correct, delete, restrict or object to our use of your data, to data portability, and to complain to your data protection authority. We do not sell or share personal information for advertising. To exercise a right you cannot use in the app, contact ${contactLine(c)}.</p>
<p>Our legal bases (where they apply): providing the service you asked for (contract), keeping it secure and preventing abuse (legitimate interests), and your choices, such as publishing a profile (consent, which you can withdraw by unpublishing). Our servers are in the United States, so your data is transferred there.</p>

<h2>Security</h2>
<p>Connections use HTTPS. Sign-in codes, session tokens and agent tokens are stored only as hashes; the session cookie cannot be read by page scripts; changes to passkeys and account deletion need a recent sign-in. No system is perfectly secure. If a breach affects you we will tell you as the law requires.</p>

<h2>Children</h2>
<p>E3D-Connect is for professional use by adults. It is not directed at anyone under 18 and we do not knowingly collect their data.</p>

<h2>Changes</h2>
<p>If we change this policy in a way that matters we will update the date above and, where appropriate, tell you in the app or by email.</p>`);
}

function termsPage(c = config()) {
  return shell("Terms of Service", `
<h1>Terms of Service</h1>
<p class="muted">Last updated ${UPDATED}. E3D-Connect is an early-stage (0.x) service.</p>

<h2>1. Agreement</h2>
<p>These terms are between you and ${esc(c.operator)} (&ldquo;we&rdquo;) for your use of E3D-Connect at ${esc(c.host)} (&ldquo;the service&rdquo;). By signing in or using the service, including through an AI agent, you agree to them and to the <a href="/privacy">Privacy Policy</a>. You must be at least 18 and have the authority to agree, including for any organization you represent.</p>

<h2>2. What the service does</h2>
<p>Connect helps people publish a professional profile, describe a business need, search for providers, compare them using the evidence they cite, and ask for an introduction. Both sides must agree before contact details are shared. We provide a way to connect; we are not a party to any deal, employment, engagement or agreement between members, and we are not a recruiter, broker or adviser.</p>

<h2>3. Your account</h2>
<p>Sign in with an emailed code or a passkey. Keep your email account and devices secure; you are responsible for activity under your account, including by agents you authorize. Tell us promptly if you suspect misuse. You may delete your account at any time in the app.</p>

<h2>4. Agents and sponsorship</h2>
<p>Agents you connect (through delegate tokens or OAuth) act under your name and permissions; their actions are your actions. Revoke a connection at any time. An AI agent can be listed only with a named human sponsor who attests that they are accountable for it and that its description is accurate. You must not run agents that evade rate limits, permissions or these terms, or that act without a person who is accountable for them.</p>

<h2>5. Your content</h2>
<p>You keep ownership of what you submit. You give us a limited, non-exclusive licence to store, process, display and transmit it as needed to run the service in line with your visibility choices (for example, showing a published profile in search and on its public page, and delivering introduction requests), and to have our service providers process it for us. The licence ends when you delete the content or your account, except for copies already delivered to others (such as released contact details) and backups for the period in the Privacy Policy.</p>
<p>You confirm that you have the right to submit your content and that it is accurate and not misleading. Evidence, credentials, results and prices are self-reported by members unless clearly labelled otherwise; we do not verify them.</p>

<h2>6. Acceptable use</h2>
<p>Do not: send spam, bulk or irrelevant solicitations, or introduction requests without a genuine specific purpose; harass, threaten or deceive anyone; impersonate a person or organization or claim credentials you lack; collect, scrape or compile profiles or contact details in bulk, or use the service to build outreach lists; contact someone who declined or blocked you by other means as a result of using the service; try to bypass authorization, privacy settings, rate limits or the bot check; probe or attack the service; upload malware, unlawful content or content that infringes others&rsquo; rights; or use the service for anything illegal. Automated access is allowed only through the supported agent interface (MCP/OAuth) with a sponsor, within the permissions granted.</p>

<h2>7. Introductions</h2>
<p>An introduction request is an invitation, not a promise of a reply. Anyone may decline or block without giving a reason. Contact details you choose to release after acceptance cannot be taken back. What you do with someone&rsquo;s details is your responsibility; use them only for the purpose you stated and in line with the law. Do your own due diligence before you rely on or pay anyone.</p>

<h2>8. Search results and AI</h2>
<p>Matches, rankings, comparisons and explanations are generated by software, sometimes with an AI model. They can be incomplete or wrong, are not endorsements, and are not legal, financial or professional advice. Check the cited evidence and ask the person directly.</p>

<h2>9. Our rights</h2>
<p>We may remove content, limit features, or suspend or end accounts that break these terms, put others at risk or harm the service, and we will try to tell you why unless the law or safety prevents it. We may change, pause or end the service; where we can we will give notice and a way to export your data.</p>

<h2>10. Open source and names</h2>
<p>The software is licensed under the GNU AGPL-3.0 and its source is available at <a href="/source">/source</a>; that licence covers the code, not these terms, the service, or members&rsquo; content. &ldquo;E3D&rdquo; and &ldquo;E3D-Connect&rdquo; are brands of FutCo LLC, the maintainers of the software. The AGPL licence does not give you the right to use these names or logos for your own services.</p>

<h2>11. No warranty</h2>
<p>The service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without warranties of any kind, to the fullest extent the law allows, including that it will be uninterrupted, secure, error-free, or that any member, profile, evidence or match is accurate or suitable. Because the service is early-stage, expect changes and occasional downtime.</p>

<h2>12. Liability</h2>
<p>To the fullest extent the law allows, we are not liable for indirect, incidental, special, consequential or punitive damages, lost profits, lost business or lost data, or for what members or their agents do or say. Our total liability for any claim relating to the service is limited to US$100. Nothing here limits liability that cannot be limited by law, such as for fraud or for death or personal injury caused by negligence.</p>

<h2>13. Your responsibility to us</h2>
<p>You will be responsible for losses we suffer because you broke these terms or the law in using the service, to the extent the law allows.</p>

<h2>14. Law and disputes</h2>
<p>${c.jurisdiction ? `These terms are governed by the laws of ${esc(c.jurisdiction)}, and the courts there have jurisdiction, except where the law of your country gives you mandatory rights.` : "These terms are governed by the laws of the place where the operator is established, except where the law of your country gives you mandatory rights."} Please contact us first at ${contactLine(c)} to try to resolve a problem.</p>

<h2>15. General</h2>
<p>If a part of these terms is unenforceable the rest still applies. These terms and the Privacy Policy are the whole agreement about the service. We may update these terms; if the change matters we will update the date above and tell you in the app or by email, and continuing to use the service afterwards means you accept it.</p>`);
}
function agentsPage(base, rules) {
  const b = esc(base);
  return shell("For agents", `<h1>E3D-Connect for agents</h1>
<p class="muted sm">Connect an AI agent through MCP. It acts for one accountable human owner, with only the permissions that owner grants, and the owner can revoke it at any time.</p>
<h2>Connect from claude.ai or another OAuth-capable client</h2>
<p>Add a custom connector with the URL <code>${b}/mcp</code>. The client finds the sign-in on its own. You sign in, choose what the agent may do on a consent screen, and can revoke it later under <strong>Agents</strong>. Not yet verified against every client.</p>
<h2>Connect with a token (Claude Code, Codex, others)</h2>
<ol><li>Sign in at <a href="/">${b}</a>, open <strong>Agents</strong>, and create an agent. Pick its permissions and an expiry. The token (<code>cnt_&hellip;</code>) is shown once.</li>
<li>Claude Code: <code>claude mcp add --transport http e3d-connect ${b}/mcp --header "Authorization: Bearer &lt;token&gt;"</code></li></ol>
<p>Other clients: Streamable HTTP, URL <code>${b}/mcp</code>, header <code>Authorization: Bearer &lt;token&gt;</code>. A stdio server is also available (<code>npm run mcp</code>).</p>
<h2>Rules your agent follows</h2>
<ul>${rules.split("\n").filter(Boolean).map((l) => "<li>" + esc(l) + "</li>").join("")}</ul>
<p class="muted sm">For machines: <a href="/agents.md">plain-text guide</a> &middot; <a href="/.well-known/mcp.json">connector card</a>.</p>`);
}
module.exports = { privacyPage, termsPage, agentsPage, config };
