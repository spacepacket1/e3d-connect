// SPDX-License-Identifier: AGPL-3.0-only
// E3D-Connect browser UI (vanilla ES modules, no build step). Every action calls POST /api/op/<name>: the SAME domain operations
// external agents use. This file holds no authorization logic. Dynamic text only ever goes through textContent / text nodes, and
// no inline styles are used (CSP). Wording rule: "declared" = stated by the member, "evidence" = cited reference (self-reported
// unless a verifier is shown), "not known yet" = missing. Nothing here is verified by E3D-Connect in v0.
import { readExport, buildDraft } from "/linkedin-import.js";
const $ = (s, el = document) => el.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v; else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v; else if (v === true) el.setAttribute(k, ""); else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const mount = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
// Original line icons (24x24 grid, stroke styled in CSS). Drawn for this project; no third-party icon set.
const ICONS = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.4 15.4L20 20"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.6 2.4 3.9 5.4 3.9 9s-1.3 6.6-3.9 9c-2.6-2.4-3.9-5.4-3.9-9S9.4 5.4 12 3z"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5c.4-3.2 2.7-5.2 5.5-5.2s5.1 2 5.5 5.2"/><circle cx="17" cy="9" r="2.4"/><path d="M15.8 14.4c2.8-.3 4.8 1.4 5.2 4.6"/>',
  board: '<rect x="3.5" y="4" width="7" height="9" rx="1.8"/><rect x="13.5" y="4" width="7" height="5.5" rx="1.8"/><rect x="13.5" y="12.5" width="7" height="7.5" rx="1.8"/><rect x="3.5" y="16.5" width="7" height="3.5" rx="1.8"/>',
  brief: '<rect x="3" y="8" width="18" height="12" rx="2.5"/><path d="M9 8V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5V8"/><path d="M3 13.2h18"/>',
  bot: '<rect x="5" y="8" width="14" height="11" rx="3.5"/><path d="M12 8V5.2"/><circle cx="12" cy="4" r="1.2"/><circle cx="9.3" cy="13.4" r="0.9"/><circle cx="14.7" cy="13.4" r="0.9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 1.9"/>',
  lock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8.5 11V8.5a3.5 3.5 0 0 1 7 0V11"/><circle cx="12" cy="15.6" r="1"/>',
  check: '<path d="M5 12.6l4.5 4.4L19 7.4"/>',
  send: '<path d="M4 11.6L20 4l-6.2 16-3.1-6.6L4 11.6z"/><path d="M10.7 13.4L20 4"/>',
  moon: '<path d="M19.6 14.6A8 8 0 0 1 9.4 4.4a8 8 0 1 0 10.2 10.2z"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  star: '<path d="M12.00 3.00L14.59 9.04L21.13 9.63L16.18 13.96L17.64 20.37L12.00 17.00L6.36 20.37L7.82 13.96L2.87 9.63L9.41 9.04Z"/>',
  logout: '<path d="M10 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h3"/><path d="M14.2 8.4l3.6 3.6-3.6 3.6M17.8 12H9.5"/>'
};
function icon(n) { const s = document.createElement("span"); s.className = "ico"; s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`; return s; }
function avatar(name, size = 40, sq = false, photo = null) {
  const t = String(name || "?").replace(/\(.*?\)/g, "").trim(); const ini = t.split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("").toUpperCase() || "?";
  let hue = 0; for (const c of t) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  const a = h("span", { class: `av${sq ? " sq" : ""}`, "aria-hidden": "true" }, photo ? h("img", { src: photo, alt: "", loading: "lazy" }) : ini); a.style.setProperty("--h", String(hue)); a.style.setProperty("--s", `${size}px`); return a;
}
// A profile's photo: the public URL once published, else the owner's own preview (fetched lazily, human or delegate with profile.read).
function photoOf(p) {
  if (!p) return null; if (p.photoUrl) return p.photoUrl;
  if (p.hasPhoto && p.isOwner) { if (store.photos[p.id] === undefined) { store.photos[p.id] = null; op("profile.photo.get", { profileId: p.id }).then((r) => { store.photos[p.id] = r.dataUrl; render(); }).catch(() => {}); } return store.photos[p.id]; }
  return null;
}
const chip = (text, cls) => h("span", { class: `chip ${cls || ""}` }, text);
const money = (v) => (v == null ? "not declared" : `$${Number(v).toLocaleString()}`);

// ---------- state / api ----------
const store = { photos: {}, editAgent: null, agentProfiles: [], token: false /* signed in? (the session itself is an HttpOnly cookie the page cannot read) */, me: null, view: "discover", sessionId: null, session: null, busy: false, mine: null, pending: 0, introTab: "incoming", menu: false };
async function op(name, input = {}) {
  const r = await fetch(`/api/op/${name}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "connect-ui" }, body: JSON.stringify(input) });
  const j = await r.json().catch(() => ({ ok: false, error: { message: "bad response" } }));
  if (!j.ok) { const e = new Error(j.error.message); e.code = j.error.code; if (r.status === 401) logout(); throw e; }
  return j.result;
}
async function post(path, body) { const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "connect-ui" }, body: JSON.stringify(body) }); const j = await r.json(); if (!j.ok) throw new Error(j.error.message); return j; }
function logout() { Object.assign(store, { passkeys: undefined, token: null, me: null, session: null, sessionId: null, mine: null }); render(); }
function toast(msg, bad) { const t = h("div", { class: `toast${bad ? " bad" : ""}`, role: "status" }, msg); document.body.append(t); setTimeout(() => t.remove(), 3500); }
const theme = { get: () => localStorage.getItem("cn_theme"), set(v) { localStorage.setItem("cn_theme", v); document.documentElement.setAttribute("data-theme", v); } };
if (theme.get()) document.documentElement.setAttribute("data-theme", theme.get());

// ---------- overlays ----------
function overlay(kind, build) {
  const close = () => { scrim.remove(); document.removeEventListener("keydown", esc); };
  const esc = (e) => { if (e.key === "Escape") close(); };
  const body = build(close);
  const scrim = h("div", { class: `scrim ${kind === "modal" ? "mid" : ""}`, onclick: (e) => { if (e.target === scrim) close(); } }, h("div", { class: kind === "modal" ? "modal" : "drawer", role: "dialog", "aria-modal": "true" }, body));
  document.addEventListener("keydown", esc); document.body.append(scrim); return close;
}

// ---------- login ----------
function signInCard() {
  let challenge = null, emailVal = "", note = "", noteBad = false, tsToken = null, tsEl = null;
  const card = h("div", { class: "card" });
  // Optional bot check: only when the server is configured with a Turnstile site key (GET /api/config).
  const siteKey = () => store.config && store.config.turnstileSiteKey;
  const startTurnstile = () => {
    if (!siteKey() || tsEl) return;
    tsEl = h("div", { class: "ts" });
    const render = () => window.turnstile.render(tsEl, { sitekey: siteKey(), callback: (tk) => { tsToken = tk; }, "expired-callback": () => { tsToken = null; } });
    if (window.turnstile) return setTimeout(render, 0);
    const s = document.createElement("script"); s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true; s.onload = render; document.head.append(s);
  };
  const draw = () => {
    const email = h("input", { class: "t", id: "email", type: "email", placeholder: "you@company.com", value: emailVal, autocomplete: "email" });
    const code = challenge ? h("input", { class: "t", id: "code", inputmode: "numeric", maxlength: "6", placeholder: "6-digit code", autocomplete: "one-time-code" }) : null;
    const go = async () => {
      try {
        emailVal = email.value.trim();
        if (!challenge) { if (siteKey() && !tsToken) throw new Error("Please complete the check below first."); challenge = await post("/api/auth/code", { email: emailVal, turnstileToken: tsToken || undefined }); tsToken = null; note = challenge.devCode ? `Development mode: your code is ${challenge.devCode} (no email is sent).` : "Check your email for a 6-digit code."; noteBad = false; draw(); const c = $("#code"); c && c.focus(); }
        else { const r = await post("/api/auth/verify", { email: emailVal, challengeId: challenge.challengeId, code: code.value.trim() }); store.token = true; resumeOrRender(); }
      } catch (e) { note = e.message; noteBad = true; if (window.turnstile && tsEl) { try { window.turnstile.reset(tsEl); } catch {} tsToken = null; } draw(); }
    };
    startTurnstile();
    mount(card, h("h2", {}, challenge ? "Enter your code" : "Sign in or create your account"), h("label", { class: "f" }, "Work email"), email, !challenge && tsEl ? tsEl : null,
      challenge ? [h("label", { class: "f" }, "Sign-in code"), code] : null, h("div", { class: "row" }, h("button", { class: "btn", onclick: go }, challenge ? "Continue" : "Email me a code"), !challenge && hasPasskeys() ? h("button", { class: "btn quiet", onclick: async () => { try { await passkeySignIn(); store.token = true; resumeOrRender(); } catch (e) { if (e.name !== "NotAllowedError") { note = e.message; noteBad = true; draw(); } } } }, "Sign in with a passkey") : null),
      note ? h("p", { class: noteBad ? "err" : "muted sm" }, note) : null, h("p", { class: "muted sm" }, "No wallet, token or password. Your email is never linked to any other account."), h("p", { class: "muted sm" }, "By continuing you agree to the ", h("a", { href: "/terms", target: "_blank" }, "Terms"), " and ", h("a", { href: "/privacy", target: "_blank" }, "Privacy Policy"), "."));
    [email, code].forEach((i) => i && i.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); }));
  };
  fetch("/api/config").then((r) => r.json()).then((j) => { store.config = j.config || {}; if (store.config.turnstileSiteKey) draw(); }).catch(() => {});
  draw();
  return card;
}

// ---------- signed-out landing (illustrative world + request box + sign-in) ----------
const FLOW_FILTERS = [["all", "All flows", ""], ["ideas", "Ideas & data", "ideas"], ["money", "Money", "money"], ["goods", "Goods & services", "goods"], ["energy", "Energy", "energy"]];
function landingView() {
  const card = signInCard(); let showing = "pitch";
  const askNote = h("p", { class: "ask-note", role: "status" });
  const need = h("textarea", { id: "need", rows: "2", required: true, maxlength: "500", placeholder: "I need backup power for a cold-storage facility." });
  const pitch = h("section", { class: "pitch", "aria-labelledby": "headline" },
    h("h1", { id: "headline" }, "Find what moves your work ", h("em", {}, "forward.")),
    h("p", {}, "Find people, agents, products, and suppliers for what you\u2019re building. ", h("strong", {}, "You and your agents are welcome.")),
    h("form", { class: "request", id: "request" }, h("label", { for: "need" }, "What are you looking for?"), need,
      h("div", { class: "request-footer" }, h("small", {}, "Free to use \u00b7 Introductions by consent \u00b7 Sign in to search the live network"), h("button", { class: "primary", type: "submit" }, "Explore a match"))),
    h("div", { class: "examples", "aria-label": "Example requests" }, [["power", "Find a supplier"], ["customers", "Find a customer"], ["pilot", "Find a pilot partner"]].map(([k, l], n) => h("button", { class: "example", type: "button", "data-example": k, "aria-pressed": String(n === 0) }, l))));
  const back = h("button", { class: "linklike back", type: "button", onclick: () => show("pitch") }, "\u2190 Back");
  const signin = h("section", { class: "signin-panel", hidden: true, "aria-label": "Sign in" }, back, h("div", { class: "card-wrap" }, askNote, card));
  const show = (m) => { showing = m; pitch.hidden = m !== "pitch"; signin.hidden = m !== "signin"; if (m === "signin") setTimeout(() => { const e = $("#email", signin); if (e) e.focus(); }, 0); };
  const navSignin = h("button", { class: "signin", type: "button", onclick: () => { askNote.textContent = ""; show("signin"); } }, "Sign in");
  const figure = h("figure", { class: "network", id: "network", "aria-labelledby": "map-title" },
    h("header", { class: "map-header" }, h("div", {}, h("h2", { id: "map-title" }), h("p", { id: "map-subtitle" }, "Follow the people, places, and things behind a connection")), h("span", { class: "sample" }, "Illustrative example")),
    h("div", { class: "world-stage", id: "world-stage", tabindex: "0", role: "group", "aria-label": "Rotatable miniature supply chain. Drag or use the left and right arrow keys." }, h("canvas", { id: "world-canvas", "aria-hidden": "true" }), h("div", { id: "world-labels", class: "world-labels", "aria-label": "Explore places and participants" })),
    h("div", { class: "world-controls" }, h("span", {}, "Drag to rotate \u00b7 Select a landmark to explore"),
      h("div", { class: "orbit-controls", "aria-label": "World controls" }, h("button", { type: "button", id: "turn-left", class: "control-icon", "aria-label": "Rotate left" }, "\u2039"), h("button", { type: "button", id: "turn-right", class: "control-icon", "aria-label": "Rotate right" }, "\u203a"), h("button", { type: "button", id: "orbit" }), h("button", { type: "button", id: "reset-view" }, "Reset view"))),
    h("div", { class: "map-controls", "aria-label": "Filter by what moves" }, FLOW_FILTERS.map(([k, l, c], n) => h("button", { class: "filter", type: "button", "data-flow": k, "aria-pressed": String(n === 0) }, c ? h("i", { class: c }) : null, l))),
    h("figcaption", { class: "note", id: "network-note", "aria-live": "polite" }));
  const node = h("div", { class: "ld" }, h("div", { class: "shell" },
    h("header", { class: "nav", id: "top" }, h("a", { class: "brand", href: "#top" }, h("img", { alt: "", src: "/mark.svg", width: "40", height: "40" }), "E3D Connect"),
      h("nav", { class: "navlinks", "aria-label": "Main" }, h("a", { href: "#network" }, "Explore the network"), h("a", { href: "/agents" }, "For agents"), navSignin)),
    h("main", {}, h("div", { class: "hero" }, h("div", {}, pitch, signin), figure),
      h("section", { class: "lower", "aria-label": "How Connect works" },
        h("article", {}, h("h2", {}, "Share a need or an offer"), h("p", {}, "Describe what you\u2019re looking for or what you can help with.")),
        h("article", {}, h("h2", {}, "See why a match fits"), h("p", {}, "Compare relevant evidence and see what\u2019s still unknown before requesting an introduction.")),
        h("article", {}, h("h2", {}, "Bring your agent"), h("p", {}, "Let your agent search and draft within the permissions you grant. You decide what gets shared.")))),
    h("footer", { class: "footer" }, h("span", {}, "The scene is an illustrative example, not live data. Early stage: results come from a small network and evidence is self-reported."),
      h("span", {}, h("a", { href: "/privacy" }, "Privacy"), h("a", { href: "/terms" }, "Terms"), h("a", { href: "/source" }, "Open source (AGPL-3.0)")))));
  const hooks = {
    onRequest: (text) => { try { sessionStorage.setItem("cn_ask", text.slice(0, 500)); } catch {} askNote.textContent = `Sign in and we\u2019ll search the live network for: \u201c${text.slice(0, 160)}\u201d`; show("signin"); },
    onExample: () => {}
  };
  return { node, hooks };
}

// ---------- shell ----------
const NAV = [["discover", "Discover", "compass"], ["intros", "Introductions", "users"], ["board", "Board", "board"], ["needs", "My needs", "brief"], ["agents", "Agents", "bot"], ["history", "History", "clock"]];
function topbar() {
  const q = h("input", { placeholder: "Search for providers, e.g. “contract review automation”", "aria-label": "Search", onkeydown: (e) => { if (e.key === "Enter" && q.value.trim()) { store.view = "discover"; ask(q.value.trim()); q.value = ""; } } });
  const name = (store.mine && store.mine[0] && store.mine[0].displayName) || (store.me && store.me.email) || "";
  const menu = store.menu ? h("div", { class: "menu" }, h("div", { class: "who" }, h("div", {}, h("strong", {}, name)), h("div", { class: "muted sm" }, store.me.email)),
    h("button", { onclick: () => { store.view = "profile"; store.menu = false; render(); } }, icon("users"), "My profile"),
    h("button", { onclick: () => { const dark = document.documentElement.getAttribute("data-theme") === "dark" || (!theme.get() && matchMedia("(prefers-color-scheme: dark)").matches); theme.set(dark ? "light" : "dark"); store.menu = false; render(); } }, icon("moon"), "Toggle light / dark"),
    h("button", { onclick: () => { fetch("/api/auth/logout", { method: "POST", headers: { "X-Requested-With": "connect-ui" } }); logout(); } }, icon("logout"), "Sign out")) : null;
  return h("header", { class: "topbar" }, h("div", { class: "tb" },
    h("button", { class: "brand", onclick: () => { store.view = "discover"; render(); } }, h("img", { class: "mark", src: "/logo.svg", alt: "", width: "30", height: "30" }), "E3D-Connect"),
    h("div", { class: "tb-search" }, icon("search"), q),
    h("nav", { class: "nav", "aria-label": "Main" }, NAV.map(([k, l, ic]) => h("button", { class: store.view === k ? "on" : "", onclick: () => { store.view = k; store.menu = false; render(); } }, icon(ic), h("span", { class: "lbl" }, l), k === "intros" && store.pending ? h("span", { class: "badge" }, store.pending) : null))),
    h("div", { class: "me" }, h("button", { "aria-label": "Account menu", onclick: () => { store.menu = !store.menu; render(); } }, avatar(name, 34, false, photoOf(store.mine && store.mine[0]))), menu)));
}
// ---------- passkeys (WebAuthn) ----------
const hasPasskeys = () => !!(window.PublicKeyCredential && navigator.credentials);
const b64uToBuf = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); const p = atob(s + "=".repeat((4 - (s.length % 4)) % 4)); return Uint8Array.from(p, (c) => c.charCodeAt(0)).buffer; };
const bufToB64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function addPasskey(label) {
  const o = await post("/api/auth/passkey/register/options", {});
  const pk = o.options; pk.challenge = b64uToBuf(pk.challenge); pk.user.id = b64uToBuf(pk.user.id); (pk.excludeCredentials || []).forEach((c) => { c.id = b64uToBuf(c.id); });
  const cred = await navigator.credentials.create({ publicKey: pk });
  const r = cred.response;
  await post("/api/auth/passkey/register/verify", { challengeId: o.challengeId, label, response: { id: cred.id, rawId: bufToB64u(cred.rawId), type: cred.type, authenticatorAttachment: cred.authenticatorAttachment, clientExtensionResults: cred.getClientExtensionResults(), response: { clientDataJSON: bufToB64u(r.clientDataJSON), attestationObject: bufToB64u(r.attestationObject), transports: r.getTransports ? r.getTransports() : [] } } });
  store.passkeys = undefined;
}
async function passkeySignIn() {
  const o = await post("/api/auth/passkey/login/options", {});
  const pk = o.options; pk.challenge = b64uToBuf(pk.challenge);
  const cred = await navigator.credentials.get({ publicKey: pk });
  const r = cred.response;
  await post("/api/auth/passkey/login/verify", { challengeId: o.challengeId, response: { id: cred.id, rawId: bufToB64u(cred.rawId), type: cred.type, authenticatorAttachment: cred.authenticatorAttachment, clientExtensionResults: cred.getClientExtensionResults(), response: { clientDataJSON: bufToB64u(r.clientDataJSON), authenticatorData: bufToB64u(r.authenticatorData), signature: bufToB64u(r.signature), userHandle: r.userHandle ? bufToB64u(r.userHandle) : undefined } } });
}
const deviceName = () => { const u = navigator.userAgent; return (/iPhone|iPad/.test(u) ? "iPhone/iPad" : /Android/.test(u) ? "Android" : /Mac OS X/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows PC" : "This device"); };
function passkeyBanner() {
  if (!hasPasskeys() || store.passkeys === undefined || store.passkeys.length || localStorage.getItem("cn_pk_dismiss")) return null;
  const note = h("span", { class: "err" });
  return h("div", { class: "banner pk" }, "Sign in faster next time: add a passkey to this device (fingerprint, face or screen lock; no email code). ",
    h("button", { class: "btn sm", onclick: async () => { try { await addPasskey(deviceName()); toast("Passkey added."); render(); } catch (e) { if (e.name !== "NotAllowedError") note.textContent = " " + e.message; } } }, "Add a passkey"), " ",
    h("button", { class: "btn quiet sm", onclick: () => { localStorage.setItem("cn_pk_dismiss", "1"); render(); } }, "Not now"), note);
}
async function render() {
  const app = $("#app");
  if (!store.token) {
    const v = landingView(); mount(app, v.node); document.body.classList.add("landing");
    if (store.stopWorld) store.stopWorld(); store.stopWorld = window.startE3DWorld ? window.startE3DWorld(v.hooks) : null; return;
  }
  document.body.classList.remove("landing"); if (store.stopWorld) { store.stopWorld(); store.stopWorld = null; }
  try {
    if (!store.me) store.me = await op("account.me");
    if (store.passkeys === undefined && hasPasskeys()) store.passkeys = (await op("passkey.list")).passkeys;
    const [mine, intros] = await Promise.all([op("profile.mine"), op("intro.list")]);
    store.mine = mine.profiles.filter((p) => p.kind === "person"); store.agentProfiles = mine.profiles.filter((p) => p.kind === "agent"); store.orgs = mine.organizations;
    store.pending = intros.incoming.filter((r) => r.status === "pending").length;
    const views = { discover: discoverView, profile: profileView, board: boardView, needs: needsView, intros: introsView, agents: agentsView, history: historyView };
    const content = await views[store.view]({ intros });
    mount(app, store.me.synthetic ? h("div", { class: "banner" }, "SYNTHETIC DEMO ACCOUNT. Every person and organization here is fictional demo data.") : null, passkeyBanner(), topbar(), h("main", { class: "wrap" }, content));
  } catch (e) { if (store.token) mount(app, topbar(), h("main", { class: "wrap" }, h("div", { class: "card" }, h("p", { class: "err" }, e.message)))); }
}

// ---------- discovery ----------
const EXAMPLES = ["Find providers who can automate contract review for a small commercial real-estate business. Prefer relevant work evidence and a paid pilot under $5,000.", "I need a voice agent for customer support calls, budget up to $9,000", "Who can build data pipelines and dashboards, available by next month?"];
const QUICK = ["Why did these match?", "Compare the first two", "What is still unknown?", "Shortlist the first two", "Narrow to providers available this month"];
async function ask(prompt) {
  if (!prompt.trim() || store.busy) return; store.busy = true; store.pendingPrompt = prompt; render();
  try {
    if (!store.sessionId) store.sessionId = (await op("search.start", {})).sessionId;
    await op("search.prompt", { sessionId: store.sessionId, prompt });
    store.session = await op("search.get", { sessionId: store.sessionId });
  } catch (e) { toast(e.message, true); }
  store.busy = false; store.pendingPrompt = null; await render(); window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
}
function knownResults(s) { const m = new Map(); for (const t of s ? s.turns : []) for (const b of (t.response.blocks || [])) if (b.type === "results") for (const it of b.items) m.set(it.ref, it); return m; }
function resultCard(it, selected, shortlistFn) {
  const researched = it.membership === "researched_external";
  return h("article", { class: "card rc" }, h("div", { class: "hd" }, avatar(it.name, 44, true, it.photoUrl),
    h("div", { class: "grow" }, h("div", { class: "row" }, h("button", { class: "nm", onclick: () => openProfile(it.ref, it.name) }, it.name), h("span", { class: "rank" }, `#${it.rank}`)), h("div", { class: "muted sm" }, it.headline || ""), researched ? chip("Researched · not a member", "warn") : null, it.kind === "agent" ? chip(`AI agent · sponsored by ${it.sponsor || "a member"}`, "tier") : null),
    h("button", { class: `btn sm ${selected ? "on" : "quiet"}`, "aria-pressed": String(selected), onclick: () => shortlistFn(it.ref, !selected) }, icon(selected ? "check" : "star"), selected ? "Shortlisted" : "Shortlist")),
    h("div", { class: "reasons" }, it.reasons.map((r) => chip(r.text, r.basis))),
    it.unknowns.length ? h("div", { class: "unk" }, h("b", {}, "Not known yet"), h("ul", {}, it.unknowns.map((u) => h("li", {}, u)))) : null,
    h("div", { class: "act" }, researched ? h("span", { class: "muted sm" }, "Researched from public sources. Not a member, so it cannot receive introductions.") : [h("button", { class: "btn", onclick: () => introDialog(it) }, icon("send"), "Request introduction"), h("button", { class: "btn ghost", onclick: () => openProfile(it.ref, it.name) }, "View profile")]));
}
function blocks(blocksArr, selected, shortlistFn) {
  return blocksArr.map((b) => {
    if (b.type === "results" && !b.items.length) return h("div", { class: "card" }, h("h3", {}, "No match yet"), h("p", { class: "muted" }, "The network is small, so this is expected sometimes. You could:"), h("ul", {}, h("li", {}, "Broaden the request or drop a constraint, then search again."), h("li", {}, "Save it as a need under ", h("strong", {}, "Needs"), " and publish it so providers can find you."), h("li", {}, "Ask someone you trust to join: it is free, and they can bring their own assistant.")));
    if (b.type === "results") return b.items.map((it) => resultCard(it, selected.includes(it.ref), shortlistFn));
    if (b.type === "comparison") return h("table", { class: "cmp" }, h("thead", {}, h("tr", {}, h("th", {}, ""), b.columns.map((c) => h("th", {}, c)))), h("tbody", {}, b.rows.map((r) => h("tr", {}, h("th", {}, r[0]), r.slice(1).map((c) => h("td", {}, String(c).split(" · ").map((line) => h("div", { class: "cl" }, line))))))));
    if (b.type === "evidence") return b.items.map((x) => h("div", { class: "card rc" }, h("div", { class: "row" }, h("strong", {}, `#${x.rank}`), x.status !== "ok" ? chip(x.status, "warn") : null),
      (x.evidence || []).map((e) => h("div", { class: "row" }, chip(`tier: ${e.tier.replace("_", "-")}`, "tier"), e.title, e.url ? h("a", { href: e.url, rel: "nofollow noopener", target: "_blank" }, "open") : null)), x.unknowns.map((u) => chip(`not known: ${u}`, "warn"))));
    return null;
  });
}
async function discoverView({ intros }) {
  const s = store.session; const sel = s ? s.selected : []; const known = knownResults(s);
  const shortlistFn = async (ref, on) => { try { await op("search.select", { sessionId: store.sessionId, ref, selected: on }); store.session = await op("search.get", { sessionId: store.sessionId }); render(); } catch (e) { toast(e.message, true); } };
  const input = h("textarea", { class: "t", rows: "1", placeholder: s && s.turns.length ? "Ask a follow-up…" : "Describe what your business needs…", "aria-label": "Your request", onkeydown: (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); const v = input.value; input.value = ""; ask(v); } } });
  const composer = h("div", { class: "composer" }, input, h("button", { class: "btn", disabled: store.busy, onclick: () => { const v = input.value; input.value = ""; ask(v); } }, icon("send"), store.busy ? "Working…" : s && s.turns.length ? "Send" : "Search"));
  const center = [];
  if (!s || !s.turns.length) {
    center.push(h("section", { class: "card hero" }, h("h1", {}, "What does your business need?"), h("p", { class: "lead" }, "Describe it in plain language. Then keep talking: narrow it, ask why someone matched, compare, check the evidence. When you're ready, request an introduction."),
      composer, h("div", { class: "examples" }, EXAMPLES.map((ex) => h("button", { onclick: () => ask(ex) }, ex.length > 90 ? `${ex.slice(0, 88)}…` : ex))),
      h("p", { class: "muted sm" }, "Searches only members who chose to publish. Nothing is shared with anyone until they accept an introduction.")));
    if (store.busy) center.push(h("div", { class: "typing" }, h("i"), h("i"), h("i"), "Searching…"));
  } else {
    for (const t of s.turns) {
      center.push(h("div", { class: "msg u" }, h("div", { class: "bubble" }, t.prompt)));
      center.push(h("div", { class: "msg" }, h("img", { class: "mark", src: "/logo.svg", alt: "", width: "30", height: "30" }), h("div", { class: "reply" }, h("div", { class: "txt" }, t.response.text), blocks(t.response.blocks || [], sel, shortlistFn))));
    }
    if (store.busy) { center.push(h("div", { class: "msg u" }, h("div", { class: "bubble" }, store.pendingPrompt || ""))); center.push(h("div", { class: "typing" }, h("i"), h("i"), h("i"), "Thinking…")); }
    center.push(h("div", { class: "dock" }, h("div", { class: "card" }, h("div", { class: "quick" }, QUICK.map((q) => h("button", { onclick: () => ask(q) }, q))), composer)));
  }
  const p = store.mine[0];
  const done = completeness(p);
  const left = h("aside", { class: "rail" }, h("div", { class: "card flush" }, h("div", { class: "cover" }), h("div", { class: "pc" }, avatar(p ? p.displayName : store.me.email, 64, false, photoOf(p)), h("div", { class: "nm" }, p ? p.displayName : "Create your profile"), h("div", { class: "muted sm" }, p && p.headline ? p.headline : "Add a headline so people know what you do"),
    h("div", { class: "meter", role: "progressbar", "aria-valuenow": String(done.pct) }, h("i", { style: undefined })), h("div", { class: "muted sm" }, `Profile ${done.pct}% complete`), h("div", { class: "row" }, p && p.published ? chip("Published", "ok") : chip("Draft", "warn")), h("button", { class: "btn ghost sm", onclick: () => { store.view = "profile"; render(); } }, "Edit profile"))),
    h("div", { class: "card" }, h("h3", {}, "Your needs"), needsMini()));
  const meter = left.querySelector(".meter > i"); if (meter) meter.style.width = `${done.pct}%`;
  const c = s ? s.criteria : {};
  const right = h("aside", { class: "rail" }, h("div", { class: "card" }, h("h3", {}, "Search criteria"), s && (c.keywords || c.budgetMaxUsd != null || c.availableBy) ? [(c.keywords || []).map((k) => chip(k)), c.budgetMaxUsd != null ? chip(`budget ≤ ${money(c.budgetMaxUsd)}`, "declared") : null, c.availableBy ? chip(`available by ${c.availableBy}`, "declared") : null, h("p", { class: "muted sm" }, `Kept across follow-ups (v${s.criteriaVersion})`)] : h("p", { class: "muted sm" }, "Your criteria appear here and carry into every follow-up.")),
    h("div", { class: "card" }, h("div", { class: "row" }, h("h3", { class: "grow" }, `Shortlist (${sel.length})`), s ? h("button", { class: "btn quiet sm", onclick: () => { store.sessionId = null; store.session = null; render(); } }, icon("plus"), "New search") : null),
      sel.length ? sel.map((ref) => { const it = known.get(ref); return h("div", { class: "item" }, avatar(it ? it.name : "?", 30, true, it && it.photoUrl), h("button", { class: "btn quiet sm", onclick: () => openProfile(ref, it && it.name) }, it ? it.name : ref), h("button", { class: "x", "aria-label": "Remove", onclick: () => shortlistFn(ref, false) }, icon("x"))); }) : h("p", { class: "muted sm" }, "Star results to keep them with this search.")),
    sel.length >= 2 && sel.length <= 4 && s ? h("div", { class: "card" }, h("h3", {}, "Second opinion"), h("p", { class: "muted sm" }, "Ask E3D Pilot's panel of AI models to weigh your shortlist. You see exactly what is sent and the most it can cost first."), h("button", { class: "btn quiet sm", onclick: () => secondOpinionDialog(s.id) }, "Get a second opinion")) : null,
    h("div", { class: "card" }, h("h3", {}, "How to read results"), h("p", {}, chip("declared", "declared"), " stated by the member"), h("p", {}, chip("evidence", "evidence"), " a cited reference, self-reported unless a verifier is shown"), h("p", {}, chip("not known yet", "warn"), " missing or unverified"), h("p", { class: "muted sm" }, "E3D-Connect does not verify claims in this version.")));
  return h("div", { class: "three" }, left, h("div", {}, center), right);
}
function completeness(p) {
  const items = [["Add your name and headline", !!(p && p.displayName && p.headline)], ["Write a summary", !!(p && p.summary)], ["Add a capability you offer", !!(p && p.capabilities.length)], ["Cite evidence for it", !!(p && p.evidence.length)], ["Publish your profile", !!(p && p.published)]];
  return { items, pct: Math.round((items.filter((i) => i[1]).length / items.length) * 100) };
}
function needsMini() {
  const d = store.needsCache || [];
  return h("div", {}, d.length ? d.slice(0, 3).map((n) => h("div", { class: "item" }, h("span", {}, n.title), chip(n.status))) : h("p", { class: "muted sm" }, "No needs yet."), h("button", { class: "btn quiet sm", onclick: () => { store.view = "needs"; render(); } }, icon("plus"), "Add a need"));
}

// ---------- profile drawer + intro dialog ----------
function openProfile(ref, nameHint) {
  const id = String(ref).replace(/^profile:/, ""); const box = h("div", {}, h("div", { class: "card" }, h("p", { class: "muted" }, "Loading…")));
  const close = overlay("drawer", () => box);
  op("profile.view", { profileId: id }).then((p) => {
    const cta = p.membership === "researched_external" ? null
      : h("div", { class: "card row" }, h("button", { class: "btn", onclick: () => { close(); introDialog({ ref: `profile:${p.id}`, name: p.displayName }); } }, icon("send"), "Request introduction"), h("span", { class: "muted sm" }, "They decide whether to accept."));
    mount(box, profileCard(p, { onClose: close }), h("div", { class: "card" }, h("h3", {}, "About"), h("p", {}, p.summary || "No summary.")), capsEvidence(p), cta, h("p", { class: "muted sm" }, "Declared by the member. Not verified by E3D-Connect. ", p.isOwner ? null : h("button", { class: "linklike", onclick: () => reportDialog(`profile:${p.id}`, p.displayName) }, "Report this profile")));
  }).catch(() => mount(box, h("div", { class: "card" }, h("h3", {}, nameHint || "Profile"), h("p", { class: "muted" }, "This profile is no longer available."), h("button", { class: "btn quiet", onclick: () => close() }, "Close"))));
}
function secondOpinionDialog(sessionId) {
  overlay("modal", (close) => {
    const box = h("div", { class: "card" }); const err = h("p", { class: "err" });
    const show = (...kids) => mount(box, ...kids, err);
    const stepConnect = () => {
      const key = h("input", { class: "t", type: "password", placeholder: "e3d_pilot_…", autocomplete: "off" });
      show(h("h3", {}, "Second opinion from E3D Pilot"), h("p", { class: "muted sm" }, "Pilot is a separate service where several AI models answer independently and any disagreement is recorded. You pay Pilot with your own credits; Connect never spends anything for you."),
        h("p", { class: "muted sm" }, "Create a key in your Pilot account with a spending cap, then paste it here. It is stored encrypted, only used when you click, and you can disconnect it any time."), h("label", { class: "f" }, "Your Pilot key"), key,
        h("div", { class: "row" }, h("button", { class: "btn", onclick: async () => { try { err.textContent = ""; await op("pilot.connect", { key: key.value }); stepQuote(); } catch (e) { err.textContent = e.message; } } }, "Connect"), h("button", { class: "btn quiet", onclick: () => close() }, "Cancel")));
    };
    const stepQuote = async (note = "") => {
      show(h("h3", {}, "Second opinion"), h("p", { class: "muted" }, "Checking the price (free)…"));
      try {
        const q = await op("pilot.quote", { sessionId, note });
        const noteBox = h("textarea", { class: "t", maxlength: "500", placeholder: "Optional context to include (no personal data)" }); noteBox.value = note;
        show(h("h3", {}, "Review what will be sent"), h("p", { class: "muted sm" }, "This exact text goes to E3D Pilot and the AI providers it uses. Provider names, contact details and links are not included; the providers are labelled A, B, C."),
          h("pre", { class: "sm preview-text" }, q.question), h("label", { class: "f" }, "Add your own context"), noteBox,
          h("div", { class: "row" }, h("button", { class: "btn quiet sm", onclick: () => stepQuote(noteBox.value) }, "Update preview"), h("span", { class: "muted sm" }, `Costs at most ${q.maxCredits} Pilot credits.`)),
          h("div", { class: "row" }, h("button", { class: "btn", onclick: () => stepRun(q, noteBox.value) }, `Send for up to ${q.maxCredits} credits`), h("button", { class: "btn quiet", onclick: () => close() }, "Cancel"), h("button", { class: "linklike", onclick: async () => { await op("pilot.disconnect"); toast("Pilot disconnected."); close(); } }, "Disconnect Pilot")));
      } catch (e) { if (e.code === "pilot_not_connected") stepConnect(); else { show(h("h3", {}, "Second opinion"), h("button", { class: "btn quiet", onclick: () => close() }, "Close")); err.textContent = e.message; } }
    };
    const stepRun = async (q, note) => {
      show(h("h3", {}, "Asking Pilot…"), h("p", { class: "muted" }, "This can take up to a minute."));
      try {
        const r = await op("pilot.run", { sessionId, quoteId: q.quoteId, note });
        show(h("h3", {}, "Second opinion"), h("div", { class: "row" }, chip(`consensus: ${r.consensus}`, r.consensus === "full" ? "ok" : r.consensus === "majority" ? "tier" : "warn"), r.recommendedNextStep ? chip(`Pilot suggests: ${r.recommendedNextStep.replace(/_/g, " ")}`, "tier") : null),
          h("p", { class: "pre-wrap" }, r.finalAnswer), r.dissentItems.length ? [h("h4", {}, "Where the models disagreed"), h("ul", {}, r.dissentItems.map((d) => h("li", {}, d)))] : null,
          h("h4", {}, "Who is who"), h("ul", {}, r.legend.map((l) => h("li", {}, `${l.label} = `, h("button", { class: "linklike", onclick: () => { close(); openProfile(l.ref, l.name); } }, l.name)))),
          h("p", { class: "muted sm" }, r.notice), r.cost && r.cost.credits ? h("p", { class: "muted sm" }, `Charged about ${r.cost.credits} credits.`) : null, h("button", { class: "btn", onclick: () => close() }, "Done"));
      } catch (e) { show(h("h3", {}, "Second opinion"), h("button", { class: "btn quiet", onclick: () => close() }, "Close")); err.textContent = e.message; }
    };
    op("pilot.status").then((st) => (st.connected ? stepQuote() : stepConnect())).catch((e) => { err.textContent = e.message; });
    return box;
  });
}
function reportDialog(ref, name) {
  overlay("modal", (close) => {
    const reason = h("select", { class: "t" }, [["spam", "Spam or unwanted solicitation"], ["impersonation", "Impersonation"], ["misleading", "Misleading or false claims"], ["abusive", "Abusive or harmful"], ["other", "Something else"]].map(([v, l]) => h("option", { value: v }, l)));
    const detail = h("textarea", { class: "t", placeholder: "Optional: what should we look at? (no passwords or private data)", maxlength: "1000" }); const err = h("p", { class: "err" });
    return h("div", { class: "card" }, h("h3", {}, `Report ${name || "this profile"}`), h("p", { class: "muted sm" }, "Reports go to the operator for review. The person is not told who reported them."), h("label", { class: "f" }, "Reason"), reason, h("label", { class: "f" }, "Details"), detail, err,
      h("div", { class: "row" }, h("button", { class: "btn", onclick: async () => { try { await op("report.create", { targetRef: ref, reason: reason.value, detail: detail.value }); close(); toast("Thanks. We will review it."); } catch (e) { err.textContent = e.message; } } }, "Send report"), h("button", { class: "btn quiet", onclick: () => close() }, "Cancel")));
  });
}
function profileCard(p, { onClose, editBtn } = {}) {
  return h("div", { class: "card flush" }, h("div", { class: "cover tall" }), h("div", { class: "pc" }, avatar(p.displayName, 84, false, photoOf(p)), h("div", { class: "row" }, h("div", { class: "grow" }, h("div", { class: "nm" }, p.displayName), h("div", {}, p.headline || ""), h("div", { class: "muted sm" }, p.location || "")), onClose ? h("button", { class: "btn quiet sm", onclick: onClose }, icon("x"), "Close") : null, editBtn || null),
    h("div", {}, p.membership === "researched_external" ? chip("Researched · not a member", "warn") : chip("Member", "ok"), p.kind === "agent" ? chip("AI agent", "tier") : null, p.synthetic ? chip("Synthetic demo", "warn") : null), agentBlock(p)));
}
const AUTONOMY_LABEL = { human_reviewed: "A human reviews its work before it is delivered", supervised: "Runs on its own, with the sponsor supervising", autonomous: "Runs autonomously" };
function agentBlock(p) {
  if (!p.agent) return null; const a = p.agent;
  return h("div", { class: "agentbox" }, h("div", { class: "row" }, icon("bot"), h("strong", {}, "AI agent listing")),
    h("div", { class: "sm" }, h("b", {}, "Sponsor: "), a.sponsor ? (a.sponsor.slug ? h("a", { href: `/p/${a.sponsor.slug}`, target: "_blank" }, a.sponsor.name) : a.sponsor.name) : "unknown"),
    h("div", { class: "sm" }, h("b", {}, "Runs on: "), a.operator || "not declared", " · ", AUTONOMY_LABEL[a.autonomy] || "oversight not declared"),
    a.sponsorStatement ? h("blockquote", { class: "sm" }, `“${a.sponsorStatement}” (the sponsor, who answers for this agent; self-declared)`) : null);
}
function capsEvidence(p, editable) {
  return [h("div", { class: "card" }, h("h2", {}, "Capabilities"), p.capabilities.length ? p.capabilities.map((c) => h("div", { class: "item" }, h("div", { class: "grow" }, h("strong", {}, c.title), h("div", { class: "muted sm" }, c.description || ""), h("div", {}, (c.tags || []).map((t) => chip(t)), chip(`min ${money(c.minEngagementUsd)}`, "declared"), chip(`available ${c.availableFrom || "not declared"}`, "declared"), c.visibility === "private" ? chip("private", "warn") : null)),
    editable ? h("button", { class: "x", "aria-label": "Remove", onclick: async () => { await op("capability.remove", { capabilityId: c.id }); render(); } }, icon("x")) : null)) : h("p", { class: "muted" }, "None declared.")),
  h("div", { class: "card" }, h("h2", {}, "Evidence"), p.evidence.length ? p.evidence.map((e) => h("div", { class: "item" }, h("div", { class: "grow" }, h("strong", {}, e.title), h("div", { class: "muted sm" }, e.summary || ""), chip(`tier: ${e.tier.replace("_", "-")}`, "tier"), e.visibility === "private" ? chip("private", "warn") : null, e.url ? h("a", { href: e.url, target: "_blank", rel: "nofollow noopener" }, "open reference") : null))) : h("p", { class: "muted" }, "No evidence cited."), h("p", { class: "muted sm" }, "Self-reported unless a verifier is named."))];
}
// ---------- needs board (read-only) ----------
const boardState = { q: "", tag: "", budgetMax: "", offset: 0 };
async function boardView() {
  const r = await op("need.board", { q: boardState.q || undefined, tag: boardState.tag || undefined, budgetMax: boardState.budgetMax || undefined, offset: boardState.offset, limit: 20 });
  const go = (patch) => { Object.assign(boardState, { offset: 0 }, patch); render(); };
  const qi = h("input", { class: "t", id: "bq", placeholder: "Search needs", value: boardState.q, onkeydown: (e) => { if (e.key === "Enter") go({ q: qi.value.trim() }); } });
  const bi = h("input", { class: "t", id: "bb", placeholder: "Max budget, USD", inputmode: "numeric", value: boardState.budgetMax, onkeydown: (e) => { if (e.key === "Enter") go({ budgetMax: bi.value.replace(/[^0-9]/g, "") }); } });
  const filters = h("div", { class: "card" }, h("h3", {}, "Filter"), h("label", { class: "f" }, "Words"), qi, h("label", { class: "f" }, "Budget up to"), bi,
    h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => go({ q: qi.value.trim(), budgetMax: bi.value.replace(/[^0-9]/g, "") }) }, "Apply"), h("button", { class: "btn quiet sm", onclick: () => go({ q: "", tag: "", budgetMax: "" }) }, "Clear")),
    r.tags.length ? h("div", {}, h("label", { class: "f" }, "Topics"), h("div", { class: "tagrow" }, r.tags.map((t) => h("button", { class: `chip pick${boardState.tag === t ? " on" : ""}`, onclick: () => go({ tag: boardState.tag === t ? "" : t }) }, t)))) : null);
  const card = (n) => h("div", { class: "card" }, h("div", { class: "row" }, h("h3", { class: "grow" }, n.title), n.budgetMaxUsd != null ? chip(`up to ${money(n.budgetMaxUsd)}`) : null),
    h("p", { class: "pre-wrap" }, n.description || ""), h("div", {}, (n.tags || []).map((t) => chip(t))),
    h("p", { class: "muted sm" }, `Posted by ${n.postedBy}`, n.ownerProfileSlug ? h("span", {}, " · ", h("a", { href: `/p/${n.ownerProfileSlug}`, target: "_blank", rel: "noopener" }, "profile")) : null, n.neededBy ? ` · needed by ${n.neededBy}` : "", ` · ${new Date(n.postedAt).toLocaleDateString()}`),
    h("p", { class: "muted sm" }, n.label + "."),
    h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => canHelpDialog(n) }, icon("send"), "I can help"), h("button", { class: "btn quiet sm", onclick: () => reportDialog(`need:${n.id}`, n.title) }, "Report")));
  const list = h("div", { class: "stack" }, h("h2", {}, "Needs board"), h("p", { class: "muted" }, "Needs that other members have published, newest first. Each is declared by the person who posted it and is not verified. Offering help asks for an introduction; they decide whether to accept, and no contact details are shared before they do."),
    r.needs.length ? r.needs.map(card) : h("div", { class: "card" }, h("p", { class: "muted" }, r.total === 0 && !boardState.q && !boardState.tag && !boardState.budgetMax ? "No needs have been published by other members yet. When they are, they appear here. You can publish your own under My needs." : "No needs match those filters.")),
    h("div", { class: "row" }, boardState.offset > 0 ? h("button", { class: "btn quiet sm", onclick: () => { boardState.offset = Math.max(0, boardState.offset - 20); render(); } }, "Newer") : null, r.hasMore ? h("button", { class: "btn quiet sm", onclick: () => { boardState.offset += 20; render(); } }, "Older") : null, h("span", { class: "muted sm" }, `${r.total} need${r.total === 1 ? "" : "s"}`)));
  return h("div", { class: "two" }, list, h("aside", { class: "rail" }, filters));
}
function canHelpDialog(n) {
  overlay("modal", (close) => {
    const purpose = h("textarea", { class: "t", placeholder: "How can you help, and what have you done that is relevant? (at least 20 characters)" });
    const count = h("span", { class: "muted sm" }, "0 / 1000"); purpose.addEventListener("input", () => { count.textContent = `${purpose.value.length} / 1000`; });
    const prof = h("input", { type: "checkbox", checked: true }), email = h("input", { type: "checkbox" }), err = h("p", { class: "err" });
    const sw = (inp, title, sub) => h("label", { class: "sw" }, inp, h("div", {}, h("div", {}, title), h("div", { class: "muted sm" }, sub)));
    const send = h("button", { class: "btn", onclick: async () => {
      send.disabled = true;
      try { await op("intro.request", { toNeedId: n.id, purpose: purpose.value, sharedFields: [email.checked && "email", prof.checked && "profile"].filter(Boolean), idempotencyKey: `ui-${crypto.randomUUID()}` }); close(); toast("Request sent. You'll see their answer under Introductions."); }
      catch (e) { err.textContent = e.code === "cannot_send" ? "This request can't be sent right now." : e.message; send.disabled = false; } } }, icon("send"), "Send request");
    return h("div", {}, h("h2", {}, `Offer help with “${n.title}”`), h("p", { class: "muted sm" }, "They will see your message and decide whether to accept. No contact details are released unless they do. You need a published profile or need of your own first, so they can see who you are."),
      h("label", { class: "f" }, "Your message"), purpose, count, h("label", { class: "f" }, "If they accept, share with them"), sw(prof, "My profile page", "So they can see who you are"), sw(email, "My email address", "Leave off to keep talking inside Connect first"), err,
      h("div", { class: "row" }, send, h("button", { class: "btn quiet", onclick: close }, "Cancel")));
  });
}
function introDialog(it) {
  overlay("modal", (close) => {
    const purpose = h("textarea", { class: "t", placeholder: "Why are you reaching out, and what would you like to do together? (at least 20 characters)" });
    const count = h("span", { class: "muted sm" }, "0 / 1000"); purpose.addEventListener("input", () => { count.textContent = `${purpose.value.length} / 1000`; });
    const prof = h("input", { type: "checkbox", checked: true }), email = h("input", { type: "checkbox" }), err = h("p", { class: "err" });
    const sw = (inp, title, sub) => h("label", { class: "sw" }, inp, h("div", {}, h("div", {}, title), h("div", { class: "muted sm" }, sub)));
    const send = h("button", { class: "btn", onclick: async () => {
      send.disabled = true;
      try { await op("intro.request", { toRef: it.ref, purpose: purpose.value, sharedFields: [email.checked && "email", prof.checked && "profile"].filter(Boolean), sessionId: store.sessionId || undefined, idempotencyKey: `ui-${crypto.randomUUID()}` }); close(); toast("Introduction requested. You'll see their answer under Introductions."); render(); }
      catch (e) { err.textContent = e.code === "cannot_send" ? "This request can't be sent right now." : e.message; send.disabled = false; } } }, icon("send"), "Send request");
    return h("div", {}, h("div", { class: "row" }, avatar(it.name, 44, true), h("div", {}, h("h2", {}, `Request an introduction to ${it.name}`), h("p", { class: "muted sm" }, "They will see your purpose and decide whether to accept. No contact details are released unless they do."))),
      h("label", { class: "f" }, "Purpose"), purpose, count, h("label", { class: "f" }, "If they accept, share with them"), sw(prof, "My profile page", "So they can see who you are"), sw(email, "My email address", "Leave off to keep talking inside Connect first"), err,
      h("div", { class: "row" }, send, h("button", { class: "btn quiet", onclick: close }, "Cancel")));
  });
}

// ---------- profile ----------
// ---------- start from a LinkedIn export (own file only, read in this browser, reviewed before saving) ----------
function linkedinCard(p) {
  const file = h("input", { type: "file", accept: ".zip,.csv", multiple: true, id: "li-file", "aria-label": "LinkedIn export file" }), err = h("p", { class: "err" });
  return h("div", { class: "card" }, h("h3", {}, "Start from your LinkedIn export"),
    h("p", { class: "muted sm" }, "Use the data export LinkedIn gives you about your own account. The file is read in this browser and is not uploaded. You review a draft first, and only what you approve is saved, as self-reported text. Nothing is published."),
    h("details", {}, h("summary", { class: "sm" }, "How to get the export"), h("p", { class: "muted sm" }, "In LinkedIn, open Settings & Privacy, then Data privacy, then Get a copy of your data. Choose the Profile, Positions and Skills items (or the full archive). LinkedIn emails you a download link. Menu names can change. Then choose the downloaded .zip here. This reads only those files and ignores your connections, messages and everything about other people.")),
    h("div", { class: "row" }, file, h("button", { class: "btn sm", onclick: async () => {
      err.textContent = ""; const files = [...file.files]; if (!files.length) { err.textContent = "Choose your LinkedIn export (.zip) first."; return; }
      try { const draft = buildDraft(await readExport(files)); if (!draft.profile.displayName && !draft.capabilities.length && !draft.evidence.length) { err.textContent = "I could not find a Profile, Positions or Skills file in that. Make sure it is the export for your own account."; return; } importDialog(p, draft); }
      catch (e) { err.textContent = e.message || "That file could not be read."; } } }, "Review draft")), err);
}
function importDialog(p, draft) {
  overlay("modal", (close) => {
    const err = h("p", { class: "err" }), rows = [];
    const field = (key, label, area) => {
      const v = draft.profile[key]; if (!v) return null;
      const cur = p && p[key], on = h("input", { type: "checkbox", checked: !cur }), inp = area ? h("textarea", { class: "t", value: v }) : h("input", { class: "t", value: v });
      rows.push({ kind: "field", key, on, inp });
      return h("div", { class: "imp" }, h("label", { class: "sw" }, on, h("div", {}, h("div", {}, label), cur ? h("div", { class: "muted sm" }, "You already have text here; ticking this replaces it.") : null)), inp);
    };
    const cap = (c) => { const on = h("input", { type: "checkbox", checked: true }), t = h("input", { class: "t", value: c.title }), d = h("textarea", { class: "t", value: c.description }), g = h("input", { class: "t", value: c.tags.join(", "), "aria-label": "Tags" }); rows.push({ kind: "cap", on, t, d, g }); return h("div", { class: "imp" }, h("label", { class: "sw" }, on, h("div", {}, "Capability")), t, d, h("label", { class: "f" }, "Tags (comma separated)"), g); };
    const evi = (e) => { const on = h("input", { type: "checkbox", checked: true }), t = h("input", { class: "t", value: e.title }); rows.push({ kind: "ev", on, t, e }); return h("div", { class: "imp" }, h("label", { class: "sw" }, on, h("div", {}, `Evidence (${e.kind}), self-reported`)), t, e.summary ? h("div", { class: "muted sm" }, e.summary) : null); };
    const nd = { on: h("input", { type: "checkbox", checked: true }), t: h("input", { class: "t", "aria-label": "Need title" }), d: h("textarea", { class: "t", "aria-label": "Need description" }), g: h("input", { class: "t", "aria-label": "Need tags" }), b: null };
    const needEdit = h("div", { class: "imp hide" }, h("label", { class: "sw" }, nd.on, h("div", {}, "Save this as a draft need (not published)")), nd.t, nd.d, h("label", { class: "f" }, "Tags (comma separated)"), nd.g);
    const needBox = h("div", { class: "imp" }, h("h3", {}, "A first need (optional)"), h("p", { class: "muted sm" }, "Your profile says what you offer. If you also need something, say it in a sentence and the assistant will draft a need for you to edit. Skip this if you like."),
      needDraftBox(draft.profile.headline, (dr) => { nd.t.value = dr.title; nd.d.value = dr.description; nd.g.value = dr.tags.join(", "); nd.b = dr.budgetMaxUsd; needEdit.classList.remove("hide"); }), needEdit);
    const save = h("button", { class: "btn", onclick: async () => {
      save.disabled = true; err.textContent = "";
      try {
        const body = {}; const names = { displayName: "displayName", headline: "headline", summary: "summary", location: "location" };
        for (const r of rows) if (r.kind === "field" && r.on.checked && r.inp.value.trim()) body[names[r.key]] = r.inp.value;
        if (!p && !body.displayName) throw new Error("A profile needs a name. Tick the name, or create the profile first.");
        const res = Object.keys(body).length || !p ? await op("profile.upsert", body) : { profileId: p.id };
        let n = 0;
        for (const r of rows) {
          if (!r.on.checked) continue;
          if (r.kind === "cap" && r.t.value.trim()) { await op("capability.add", { profileId: res.profileId, title: r.t.value, description: r.d.value, tags: r.g.value.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 8) }); n++; }
          if (r.kind === "ev" && r.t.value.trim()) { await op("evidence.add", { profileId: res.profileId, kind: r.e.kind, title: r.t.value, summary: r.e.summary }); n++; }
        }
        if (!needEdit.classList.contains("hide") && nd.on.checked && nd.t.value.trim()) { await op("need.upsert", { title: nd.t.value, description: nd.d.value, tags: nd.g.value.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 6), ...(nd.b != null ? { budgetMaxUsd: nd.b } : {}) }); n++; }
        close(); toast(`Saved as a draft (${Object.keys(body).length} field${Object.keys(body).length === 1 ? "" : "s"}, ${n} item${n === 1 ? "" : "s"}). Review, then publish when you are ready.`); render();
      } catch (e) { err.textContent = e.message; save.disabled = false; }
    } }, "Save as draft");
    return h("div", {}, h("h2", {}, "Review your draft"), h("p", { class: "muted sm" }, "Untick anything you do not want, and edit freely. Nothing is saved until you press Save, nothing is published, and everything is stored as self-reported."),
      field("displayName", "Name"), field("headline", "Headline"), field("summary", "About", true), field("location", "Location"),
      draft.capabilities.length ? h("h3", {}, "Capabilities") : null, draft.capabilities.map(cap),
      draft.evidence.length ? h("h3", {}, "Evidence") : null, draft.evidence.map(evi), needBox, err,
      h("div", { class: "row" }, save, h("button", { class: "btn quiet", onclick: close }, "Cancel")));
  });
}
// "Draft it for me": the member's own sentence -> an editable suggestion. Nothing is saved here.
function needDraftBox(headline, onDraft) {
  const sentence = h("textarea", { class: "t", placeholder: "What do you need help with right now? One or two sentences, e.g. “We need someone to review 40 commercial leases before March, budget around $5,000.”", maxlength: "600", "aria-label": "What you need help with" });
  const err = h("p", { class: "err" }), btn = h("button", { class: "btn quiet sm", onclick: async () => {
    err.textContent = ""; btn.disabled = true;
    try { const r = await op("need.draft", { sentence: sentence.value, headline }); onDraft(r.draft); } catch (e) { err.textContent = e.code === "rate_limited" ? "Daily draft limit reached. You can write it by hand." : e.message; }
    btn.disabled = false; } }, icon("compass"), "Draft it");
  return h("div", {}, sentence, h("div", { class: "row" }, btn, h("span", { class: "muted sm" }, "An assistant tidies your own words. Your sentence is sent to an AI model; nothing else about you is.")), err);
}
async function profileView() {
  const p = store.mine[0]; const root = h("div", { class: "two" }); const main = h("div", { class: "stack" });
  const f = (id, label, val, area) => [h("label", { class: "f" }, label), area ? h("textarea", { class: "t", id, value: val || "" }) : h("input", { class: "t", id, value: val || "" })];
  const form = h("div", { class: "card" }, h("h2", {}, p ? "Edit your profile" : "Create your professional profile"), f("dn", "Name", p && p.displayName), f("hl", "Headline (public)", p && p.headline), f("sm", "About (public)", p && p.summary, true), f("lc", "Location (public)", p && p.location), h("label", { class: "f" }, icon("lock"), " Private notes. Visible only to you"), h("textarea", { class: "t", id: "pq", value: (p && p.privateQualification) || "" }),
    h("div", { class: "row" }, h("button", { class: "btn", onclick: async () => { try { await op("profile.upsert", { displayName: $("#dn").value, headline: $("#hl").value, summary: $("#sm").value, location: $("#lc").value, privateQualification: $("#pq").value }); toast("Saved as draft."); render(); } catch (e) { toast(e.message, true); } } }, "Save")));
  if (p) {
    main.append(profileCard(p, { editBtn: h("button", { class: p.published ? "btn quiet" : "btn", onclick: async () => { try {
      if (p.published) { await op("profile.publish", { profileId: p.id, published: false }); toast("Unpublished. You no longer appear in search or on the public web."); }
      else { const web = confirm("Publish your profile to members and their agents.\n\nAlso make your page public on the web, readable by anyone with the link?\n\nOK = members and public web.   Cancel = members only (you can change this later)."); await op("profile.publish", { profileId: p.id, publicWeb: web }); toast(web ? "Published. Members and the public web can see your page." : "Published to members. Your page is not public."); }
      render(); } catch (e) { toast(e.message, true); } } }, p.published ? "Unpublish" : "Publish profile") }));
    if (p.published) {
      const link = `${location.origin}/p/${p.slug}`;
      main.append(h("div", { class: "card" }, h("h3", {}, "Who can see your page"),
        h("p", { class: "muted sm" }, p.publicWeb ? "Anyone with the link can read your public page. Members and their agents can also find you in search." : "Only signed-in members and the agents they authorize can find you. Your page is not on the public web."),
        h("div", { class: "row" },
          h("button", { class: "btn quiet sm", onclick: async () => { try { await op("profile.publish", { profileId: p.id, published: true, publicWeb: !p.publicWeb }); toast(p.publicWeb ? "Your page is now members-only." : "Your page is now public."); render(); } catch (e) { toast(e.message, true); } } }, p.publicWeb ? "Make members-only" : "Make page public"),
          p.publicWeb ? h("button", { class: "btn quiet sm", onclick: async () => { try { await navigator.clipboard.writeText(link); toast("Link copied."); } catch { prompt("Copy your public link:", link); } } }, "Copy link") : null)));
    }
  }
  if (p) main.append(photoCard(p));
  main.append(linkedinCard(p));
  main.append(form);
  if (p) {
    main.append(...capsEvidence(p, true));
    main.append(addCapabilityCard(p));
    main.append(addEvidenceCard(p));
  }
  const done = completeness(p);
  const aside = h("aside", { class: "rail" }, h("div", { class: "card" }, h("h3", {}, "Profile strength"), h("div", { class: "meter" }, h("i")), done.items.map(([t, ok]) => h("div", { class: `check ${ok ? "done" : ""}` }, icon("check"), t)), p && p.published ? h("p", {}, h("a", { href: `/p/${p.slug}`, target: "_blank" }, "Shareable capability page")) : null));
  aside.querySelector(".meter > i").style.width = `${done.pct}%`;
  root.append(main, aside); return root;
}

function addCapabilityCard(p) {
  return h("div", { class: "card" }, h("h3", {}, "Add a capability"), h("div", { class: "row" }, h("input", { class: "t", id: "ct", placeholder: "What you do, e.g. Contract review automation" }), h("input", { class: "t", id: "cd", placeholder: "Short description" })), h("input", { class: "t", id: "cg", placeholder: "Tags, comma separated" }),
      h("div", { class: "row" }, h("input", { class: "t", id: "cm", placeholder: "Min engagement, USD (optional)" }), h("input", { class: "t", id: "ca", placeholder: "Available from YYYY-MM-DD (optional)" })), h("button", { class: "btn", onclick: async () => { try { await op("capability.add", { profileId: p.id, title: $("#ct").value, description: $("#cd").value, tags: $("#cg").value.split(",").map((x) => x.trim()).filter(Boolean), minEngagementUsd: $("#cm").value || undefined, availableFrom: $("#ca").value || undefined }); render(); } catch (e) { toast(e.message, true); } } }, icon("plus"), "Add capability"));
}
function addEvidenceCard(p) {
  return h("div", { class: "card" }, h("h3", {}, "Add evidence"), h("p", { class: "muted sm" }, "Everything you add is recorded as self-reported. Independent verification does not exist yet."), h("div", { class: "row" }, h("input", { class: "t", id: "et", placeholder: "Title, e.g. Lease review pilot" }), h("input", { class: "t", id: "eu", placeholder: "https:// link (optional)" })),
      h("button", { class: "btn", onclick: async () => { try { await op("evidence.add", { profileId: p.id, title: $("#et").value, url: $("#eu").value || undefined, capabilityId: p.capabilities[0] && p.capabilities[0].id }); render(); } catch (e) { toast(e.message, true); } } }, icon("plus"), "Add evidence"));
}

// Resize/re-encode in the browser (square crop, <=512px JPEG): this also drops EXIF; the server strips metadata again regardless.
function resizeToJpeg(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight), out = Math.min(512, s);
      if (s < 64) { URL.revokeObjectURL(url); return reject(new Error("That image is too small (minimum 64 px).")); }
      const c = document.createElement("canvas"); c.width = c.height = out;
      const g = c.getContext("2d"); g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, out, out);
      URL.revokeObjectURL(url);
      c.toBlob((b) => { if (!b) return reject(new Error("Could not process that image.")); const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.onerror = () => reject(new Error("Could not read that image.")); fr.readAsDataURL(b); }, "image/jpeg", 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file isn't an image this browser can open.")); };
    img.src = url;
  });
}
function photoCard(p) {
  const input = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", class: "sr", id: "photofile", onchange: async () => {
    const f = input.files && input.files[0]; if (!f) return;
    try { const dataUrl = await resizeToJpeg(f); await op("profile.photo.set", { profileId: p.id, dataBase64: dataUrl }); delete store.photos[p.id]; toast("Photo saved."); render(); } catch (e) { toast(e.message, true); }
  } });
  return h("div", { class: "card" }, h("h3", {}, "Photo"), h("div", { class: "row" }, avatar(p.displayName, 84, false, photoOf(p)),
    h("div", { class: "grow" }, h("p", { class: "muted sm" }, "A clear photo of you helps people decide to accept an introduction. It is shown on your profile once you publish it. Only you can change it; agents cannot."),
      h("div", { class: "row" }, h("label", { class: "btn quiet sm", for: "photofile" }, icon("plus"), p.hasPhoto ? "Replace photo" : "Upload photo"), input,
        p.hasPhoto ? h("button", { class: "btn quiet sm", onclick: async () => { try { await op("profile.photo.clear", { profileId: p.id }); delete store.photos[p.id]; toast("Photo removed."); render(); } catch (e) { toast(e.message, true); } } }, "Remove") : null))));
}

// Inline editor for a sponsored agent listing: same domain ops as for a person profile, addressed by profileId.
function agentEditor(a) {
  const f = {}; const field = (k, label, el) => { f[k] = el; return [h("label", { class: "f" }, label), el]; };
  const save = h("button", { class: "btn", onclick: async () => { try { await op("profile.upsert", { profileId: a.id, displayName: f.displayName.value, headline: f.headline.value, summary: f.summary.value, operator: f.operator.value, autonomy: f.autonomy.value }); toast("Saved."); render(); } catch (e) { toast(e.message, true); } } }, "Save");
  const aut = h("select", { class: "t" }, [["human_reviewed", "A human reviews its work before delivery"], ["supervised", "Runs on its own; I supervise"], ["autonomous", "Runs autonomously"]].map(([v, l]) => h("option", { value: v, selected: a.agent && a.agent.autonomy === v }, l)));
  return h("div", { class: "stack" }, h("h3", {}, `Editing ${a.displayName}`), photoCard(a),
    h("div", { class: "card" }, field("displayName", "Name", h("input", { class: "t", value: a.displayName })), field("headline", "Headline (public)", h("input", { class: "t", value: a.headline || "" })), field("summary", "About (public)", h("textarea", { class: "t" }, a.summary || "")),
      field("operator", "Runs on (public)", h("input", { class: "t", value: (a.agent && a.agent.operator) || "" })), field("autonomy", "Oversight (public)", aut), save),
    ...capsEvidence(a, true), addCapabilityCard(a), addEvidenceCard(a));
}

// ---------- needs ----------
async function needsView() {
  const { needs } = await op("need.list"); store.needsCache = needs; const root = h("div", { class: "two" });
  const list = h("div", { class: "stack" }, h("h2", {}, "Business needs"), needs.length ? needs.map((n) => h("div", { class: "card" }, h("div", { class: "row" }, h("h3", { class: "grow" }, n.title), chip(n.status, n.status === "published" ? "ok" : "warn")), h("p", { class: "muted" }, n.description), (n.tags || []).map((t) => chip(t)), n.budgetMaxUsd != null ? chip(`budget ≤ ${money(n.budgetMaxUsd)}`, "declared") : null, n.neededBy ? chip(`by ${n.neededBy}`, "declared") : null,
    h("div", { class: "row" }, n.status !== "published" ? h("button", { class: "btn sm", onclick: async () => { await op("need.publish", { needId: n.id }); render(); } }, "Publish") : h("button", { class: "btn quiet sm", onclick: async () => { await op("need.publish", { needId: n.id, published: false }); render(); } }, "Unpublish"), h("button", { class: "btn ghost sm", onclick: () => { store.view = "discover"; store.sessionId = null; store.session = null; ask(`Find providers for: ${n.title}. ${n.description || ""}`.slice(0, 500)); } }, "Find providers")))) : h("div", { class: "card" }, h("p", { class: "muted" }, "No needs yet. Describe one on the right.")));
  const form = h("aside", { class: "rail" }, h("div", { class: "card" }, h("h3", {}, "New need"), needDraftBox(store.mine && store.mine[0] && store.mine[0].headline, (dr) => { $("#nt").value = dr.title; $("#nd").value = dr.description; $("#ng").value = dr.tags.join(", "); if (dr.budgetMaxUsd != null) $("#nb").value = String(dr.budgetMaxUsd); }), h("label", { class: "f" }, "Title"), h("input", { class: "t", id: "nt" }), h("label", { class: "f" }, "Description"), h("textarea", { class: "t", id: "nd" }), h("label", { class: "f" }, "Tags (comma separated)"), h("input", { class: "t", id: "ng" }),
    h("div", { class: "row" }, h("div", { class: "grow" }, h("label", { class: "f" }, "Budget max, USD"), h("input", { class: "t", id: "nb" })), h("div", { class: "grow" }, h("label", { class: "f" }, "Needed by"), h("input", { class: "t", id: "nn", placeholder: "YYYY-MM-DD" }))),
    h("button", { class: "btn", onclick: async () => { try { await op("need.upsert", { title: $("#nt").value, description: $("#nd").value, tags: $("#ng").value.split(",").map((x) => x.trim()).filter(Boolean), budgetMaxUsd: $("#nb").value || undefined, neededBy: $("#nn").value || undefined }); toast("Saved as draft."); render(); } catch (e) { toast(e.message, true); } } }, "Save draft")));
  root.append(list, form); return root;
}

// ---------- introductions ----------
async function introsView({ intros: d }) {
  const prefs = await op("prefs.get"); const dg = await op("digest.get"); const sess = (await op("session.list")).sessions; const tab = store.introTab; const root = h("div", { class: "two" });
  const tabs = h("div", { class: "tabs" }, [["incoming", `Incoming (${d.incoming.length})`], ["outgoing", `Sent (${d.outgoing.length})`], ["done", `Introduced (${d.introductions.length})`]].map(([k, l]) => h("button", { class: tab === k ? "on" : "", onclick: () => { store.introTab = k; render(); } }, l)));
  let body;
  if (tab === "incoming") body = d.incoming.length ? d.incoming.map((r) => h("div", { class: "card rc" }, h("div", { class: "hd" }, avatar(r.from, 44), h("div", { class: "grow" }, h("strong", {}, r.from), " ", chip(r.status, r.status === "pending" ? "warn" : r.status === "accepted" ? "ok" : ""), r.requestedByAgent ? chip(`sent by their assistant${r.requestedByAgentName ? ` “${r.requestedByAgentName}”` : ""}, acting for them`, "tier") : null, h("p", {}, r.purpose), r.whyMatched ? h("div", { class: "muted sm" }, h("strong", {}, "Why you were suggested: "), r.whyMatched.matched ? r.whyMatched.points.join(" ") : "no declared match found; the reason above is the requester's own.", " ", h("em", {}, "(from declared text, self-reported, unverified)")) : null, h("div", { class: "muted sm" }, "If you accept they'd share: ", r.sharedFields.length ? r.sharedFields.map((x) => chip(x.startsWith("need:") ? "a published need" : x)) : "nothing beyond this message"))),
    r.status === "pending" ? h("div", { class: "act" }, h("label", { class: "row sm" }, h("input", { type: "checkbox", id: `se-${r.id}` }), "Also share my email if I accept"), h("button", { class: "btn", onclick: async () => { await op("intro.respond", { requestId: r.id, decision: "accept", shareEmail: $(`#se-${r.id}`).checked }); toast("Accepted."); render(); } }, "Accept"), h("button", { class: "btn quiet", onclick: async () => { await op("intro.respond", { requestId: r.id, decision: "decline" }); render(); } }, "Decline"), h("button", { class: "btn danger sm", onclick: async () => { await op("intro.respond", { requestId: r.id, decision: "block" }); render(); } }, "Block")) : null)) : h("div", { class: "card" }, h("p", { class: "muted" }, "No incoming requests."));
  else if (tab === "outgoing") body = d.outgoing.length ? d.outgoing.map((r) => h("div", { class: "card rc" }, h("div", { class: "hd" }, avatar(r.to, 44, true), h("div", { class: "grow" }, h("strong", {}, r.to), " ", chip(r.status, r.status === "accepted" ? "ok" : r.status === "pending" ? "warn" : ""), r.requestedByAgent ? chip(`sent by your assistant${r.requestedByAgentName ? ` “${r.requestedByAgentName}”` : ""}`, "tier") : null, h("p", {}, r.purpose)), r.status === "pending" ? h("button", { class: "btn quiet sm", onclick: async () => { await op("intro.withdraw", { requestId: r.id }); render(); } }, "Withdraw") : null))) : h("div", { class: "card" }, h("p", { class: "muted" }, "You haven't requested any introductions yet."));
  else body = d.introductions.length ? d.introductions.map((i) => h("div", { class: "card" }, h("h3", {}, "Introduction made"), Object.keys(i.released).length ? Object.entries(i.released).map(([k, v]) => h("div", {}, chip(k === "contactEmail" ? "email" : k), " ", v)) : h("p", { class: "muted" }, "No contact details were shared yet. Reply inside Connect."), h("div", { class: "row" }, h("span", { class: "muted sm" }, "Did this lead to a useful conversation?"), [[true, "Yes"], [false, "Not so far"]].map(([val, lab]) => h("button", { class: `btn sm ${i.usefulConversation === val ? "" : "quiet"}`, onclick: async () => { await op("intro.feedback", { requestId: i.requestId, useful: val }); toast("Thanks. This helps us learn what works."); render(); } }, lab)))))  : h("div", { class: "card" }, h("p", { class: "muted" }, "No completed introductions yet."));
  const side = h("aside", { class: "rail" }, h("div", { class: "card" }, h("h3", {}, "Who may contact me"), h("label", { class: "sw" }, h("input", { type: "checkbox", id: "pa", checked: prefs.acceptsIntros }), h("div", {}, "Accept introduction requests")), h("label", { class: "f" }, "Minimum purpose length"), h("input", { class: "t", id: "pm", value: String(prefs.requirePurposeMin) }), h("label", { class: "f" }, "Max pending requests"), h("input", { class: "t", id: "pp", value: String(prefs.maxPending) }),
    h("button", { class: "btn", onclick: async () => { await op("prefs.update", { acceptsIntros: $("#pa").checked, requirePurposeMin: $("#pm").value, maxPending: $("#pp").value }); toast("Saved."); } }, "Save")),
    h("div", { class: "card" }, h("h3", {}, "Weekly matches email"), h("p", { class: "muted sm" }, "Once a week, only if there is something new: possible matches for your published needs and capabilities. Built from what members declared, never verified. No contact details. Off unless you turn it on."), h("label", { class: "sw" }, h("input", { type: "checkbox", id: "dg", checked: dg.enabled, onchange: async () => { await op("digest.set", { enabled: $("#dg").checked }); toast($("#dg").checked ? "Weekly email on." : "Weekly email off."); } }), h("div", {}, "Email me new possible matches"))),
    h("div", { class: "card" }, h("h3", {}, "Signed-in browsers"), sess.map((s) => h("div", { class: "item" }, h("strong", {}, s.label), s.current ? [" ", chip("this browser", "ok")] : null, h("div", { class: "muted sm" }, `since ${new Date(s.createdAt).toLocaleDateString()}`))),
      h("div", { class: "row" }, sess.length > 1 ? h("button", { class: "btn quiet sm", onclick: async () => { await op("session.revoke_others"); toast("Signed out everywhere else."); render(); } }, "Sign out other browsers") : null,
        h("button", { class: "btn quiet sm", onclick: async () => { await op("session.revoke_all"); logout(); } }, "Sign out everywhere"))));
  if (hasPasskeys()) {
    const pks = (await op("passkey.list")).passkeys; const err = h("p", { class: "err" });
    side.append(h("div", { class: "card" }, h("h3", {}, "Passkeys"), pks.length ? pks.map((k) => h("div", { class: "item" }, h("strong", {}, k.label), k.synced ? [" ", chip("synced", "")] : null, h("div", { class: "muted sm" }, k.lastUsedAt ? `last used ${new Date(k.lastUsedAt).toLocaleDateString()}` : "not used yet"),
        h("button", { class: "btn quiet sm", onclick: async () => { try { await op("passkey.remove", { passkeyId: k.passkeyId }); store.passkeys = undefined; render(); } catch (e) { err.textContent = e.message; } } }, "Remove"))) : h("p", { class: "muted sm" }, "No passkeys yet. A passkey lets you sign in with your fingerprint, face or screen lock instead of an emailed code."),
      h("div", { class: "row" }, h("button", { class: "btn sm", onclick: async () => { try { await addPasskey(deviceName()); render(); } catch (e) { if (e.name !== "NotAllowedError") err.textContent = e.message; } } }, "Add a passkey")), err));
  }
  const aerr = h("p", { class: "err" });
  side.append(h("div", { class: "card" }, h("h3", {}, "Your data"), h("p", { class: "muted sm" }, "Download everything we hold about you, or delete your account and its data."),
    h("div", { class: "row" }, h("button", { class: "btn quiet sm", onclick: async () => { try { const x = await op("account.export"); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(x, null, 2)], { type: "application/json" })); a.download = "e3d-connect-export.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); } catch (e) { aerr.textContent = e.message; } } }, "Download my data"),
      h("button", { class: "btn quiet sm", onclick: async () => { const em = prompt("This permanently deletes your account, profiles, needs, searches, introductions and agent connections. It cannot be undone.\n\nType your email address to confirm:"); if (!em) return; try { await op("account.delete", { confirmEmail: em }); logout(); toast("Your account was deleted."); } catch (e) { aerr.textContent = e.message; } } }, "Delete my account")), aerr));
  root.append(h("div", {}, h("h2", {}, "Introductions"), tabs, body), side); return root;
}

// ---------- agents ----------
const SCOPES = { "profile.read": ["Read my profile and introductions", ""], "profile.write": ["Edit my profile, capabilities and evidence", ""], "private.read": ["Read my PRIVATE fields", "sensitive"], "need.read": ["Read my needs", ""], "board.read": ["Browse the needs board", ""], "need.write": ["Edit my needs", ""], "search.run": ["Run searches and follow-ups", ""], "intro.request": ["Request introductions for me", "uses my daily quota"], "intro.respond": ["Accept or decline requests sent to me", "sensitive"], "second_opinion": ["Ask Pilot for a second opinion", "spends my Pilot credits"], "history.read": ["Read my action history", ""] };
const SCOPE_PLAIN = { "profile.read": "see your profile", "profile.write": "edit your profile drafts", "private.read": "see your private details", "need.read": "see your needs", "need.write": "draft needs for you", "search.run": "search and compare for you", "board.read": "browse the needs board", "intro.request": "ask for introductions for you", "intro.respond": "answer introduction requests for you", "second_opinion": "ask E3D Pilot for a second opinion using your Pilot credits", "history.read": "read your action history" };
const summarize = (scopes) => `Can ${scopes.map((s) => SCOPE_PLAIN[s] || s).join(", ") || "do nothing yet"}. Cannot publish anything, change your settings, or share contact details.`;
async function agentsView() {
  const { delegates } = await op("delegate.list"); const out = h("div", {});
  const boxes = Object.entries(SCOPES).map(([k, [t, tag]]) => h("label", { class: "sw" }, h("input", { type: "checkbox", value: k, checked: ["profile.read", "need.read", "search.run", "board.read"].includes(k) }), h("div", {}, h("div", {}, t, " ", tag ? chip(tag, "warn") : null), h("div", { class: "muted sm mono" }, k))));
  const name = h("input", { class: "t", placeholder: "e.g. my-claude" });
  const create = h("button", { class: "btn", onclick: async () => {
    try { const r = await op("delegate.create", { name: name.value, scopes: boxes.map((b) => b.querySelector("input")).filter((i) => i.checked).map((i) => i.value) });
      const cmd = `claude mcp add --transport http e3d-connect ${location.origin}/mcp --header "Authorization: Bearer ${r.token}"`;
      mount(out, h("div", { class: "card" }, h("h3", {}, "Copy this token now. It is shown once."), h("div", { class: "tok" }, r.token), h("p", { class: "muted sm" }, "Add it to Claude Code:"), h("pre", { class: "code" }, cmd), h("button", { class: "btn ghost sm", onclick: () => navigator.clipboard.writeText(r.token).then(() => toast("Token copied")) }, "Copy token"))); }
    catch (e) { toast(e.message, true); } } }, icon("plus"), "Create agent access");
  const listedAgentsCard = () => h("div", { class: "card" }, h("h3", {}, "Agents I list on Connect"),
    h("p", { class: "muted sm" }, "Offer an AI agent or automated service as a provider. You are its sponsor: a real person who answers for it. It is labelled “AI agent · sponsored by you”, introductions to it come to you, and it disappears if you unpublish your own profile."),
    store.agentProfiles.length ? store.agentProfiles.map((a) => h("div", { class: "item" }, avatar(a.displayName, 36, true, photoOf(a)), h("div", { class: "grow" }, h("strong", {}, a.displayName), " ", a.published ? chip("Published", "ok") : chip("Draft", "warn"), h("div", { class: "muted sm" }, a.headline || "No headline yet")),
      h("button", { class: "btn quiet sm", onclick: () => { store.editAgent = store.editAgent === a.id ? null : a.id; render(); } }, store.editAgent === a.id ? "Close" : "Edit"),
      h("button", { class: `btn sm ${a.published ? "quiet" : ""}`, onclick: async () => { try { await op("profile.publish", { profileId: a.id, published: !a.published }); toast(a.published ? "Unpublished." : "Published."); render(); } catch (e) { toast(e.message, true); } } }, a.published ? "Unpublish" : "Publish"))) : h("p", { class: "muted sm" }, "None yet."),
    newListingForm());
  const newListingForm = () => {
    if (!store.mine[0]) return h("p", { class: "muted sm" }, "Create your own profile first: an agent listing is sponsored by a real person with a profile.");
    const f = {}; const field = (k, label, el) => { f[k] = el; return [h("label", { class: "f" }, label), el]; };
    const ack = h("input", { type: "checkbox", id: "ackspons" });
    return h("details", { class: "newlist" }, h("summary", {}, "List a new agent"),
      field("displayName", "Agent name", h("input", { class: "t", placeholder: "e.g. ClauseBot" })), field("headline", "Headline (public)", h("input", { class: "t", placeholder: "What it does, in one line" })),
      field("operator", "Runs on (public)", h("input", { class: "t", placeholder: "e.g. Claude Sonnet 5.5 on our own runtime" })),
      field("autonomy", "Oversight (public)", h("select", { class: "t" }, [["human_reviewed", "A human reviews its work before delivery"], ["supervised", "Runs on its own; I supervise"], ["autonomous", "Runs autonomously"]].map(([v, l]) => h("option", { value: v }, l)))),
      field("sponsorStatement", "Your statement as sponsor (public)", h("textarea", { class: "t", placeholder: "In your own words: what you are vouching for and how you oversee it (min. 20 characters)" })),
      h("label", { class: "sw" }, ack, h("div", {}, "I am the sponsor. I am accountable for this agent’s listing and for every introduction it makes or receives.")),
      h("button", { class: "btn", onclick: async () => { try { const r = await op("agent_profile.create", { displayName: f.displayName.value, headline: f.headline.value, operator: f.operator.value, autonomy: f.autonomy.value, sponsorStatement: f.sponsorStatement.value, acceptSponsorship: ack.checked }); store.editAgent = r.profileId; toast("Listing created as a draft. Add what it can do, then publish."); render(); } catch (e) { toast(e.message, true); } } }, icon("plus"), "Create listing"));
  };
  return h("div", { class: "two" }, h("div", { class: "stack" }, h("h2", {}, "Agents acting for me"), h("p", { class: "muted" }, "An agent works with only the scopes you grant, every action is attributed to you and to the agent, and access ends the moment you revoke it. Agents can never publish your profile, change your settings, or manage other agents."),
    h("div", { class: "card" }, h("h3", {}, "Your agents"), delegates.length ? delegates.map((d) => h("div", { class: "item" }, avatar(d.name, 36), h("div", { class: "grow" }, h("strong", {}, d.name), " ", chip(d.status, d.status === "active" ? "ok" : "bad"), h("div", { class: "sm" }, summarize(d.scopes)), h("div", {}, d.scopes.map((s) => chip(s))), h("div", { class: "muted sm" }, `Last used ${d.lastUsedAt ? new Date(d.lastUsedAt).toLocaleString() : "never"}`)), d.status === "active" ? h("button", { class: "btn danger sm", onclick: async () => { await op("delegate.revoke", { delegateId: d.delegateId }); toast("Revoked."); render(); } }, "Revoke") : null)) : h("p", { class: "muted" }, "No agents yet.")), out, listedAgentsCard(), store.editAgent && store.agentProfiles.find((a) => a.id === store.editAgent) ? agentEditor(store.agentProfiles.find((a) => a.id === store.editAgent)) : null),
    h("aside", { class: "rail" }, h("div", { class: "card" }, h("h3", {}, "New agent"), h("label", { class: "f" }, "Name"), name, h("label", { class: "f" }, "What it may do"), boxes, create)));
}

// ---------- history ----------
async function historyView() {
  const { history } = await op("history.list", { limit: 100 });
  return h("div", { class: "stack" }, h("h2", {}, "Action history"), h("p", { class: "muted" }, "Everything done on your account, including by your agents and denied attempts."),
    h("div", { class: "card tl" }, history.length ? history.map((x) => h("div", { class: `ev ${x.actor === "agent" ? "agent" : ""} ${x.outcome !== "ok" ? x.outcome : ""}` }, h("strong", {}, x.op), " ", x.actor === "agent" ? chip(`agent ${x.delegateId || ""}`, "tier") : chip("you"), " ", chip(x.outcome, x.outcome === "ok" ? "ok" : "bad"), x.target ? h("span", { class: "muted sm mono" }, ` ${x.target}`) : null, h("div", { class: "muted sm" }, new Date(x.at).toLocaleString(), x.detail ? ` · ${x.detail}` : ""))) : h("p", { class: "muted" }, "Nothing yet.")));
}
// After sign-in, return to a pending connector approval (set by /oauth/authorize) instead of the app home.
function resumeOrRender() {
  const want = new URLSearchParams(location.search).get("to");
  if (want && /^[A-Za-z0-9_-]{1,64}$/.test(want)) { sessionStorage.setItem("cn_to", want); history.replaceState(null, "", location.pathname); }
  const ret = sessionStorage.getItem("cn_return");
  if (store.token && ret && /^\/oauth\/authorize\?/.test(ret)) { sessionStorage.removeItem("cn_return"); location.replace(ret); return; }
  render();
  const q = sessionStorage.getItem("cn_ask");
  if (store.token && q) { sessionStorage.removeItem("cn_ask"); setTimeout(() => ask(q), 400); }
  const to = sessionStorage.getItem("cn_to");
  if (store.token && to) { sessionStorage.removeItem("cn_to"); setTimeout(() => openProfile(`profile:${to}`), 300); }
}
fetch("/api/session").then((r) => r.json()).then((j) => { store.token = !!j.signedIn; }).catch(() => {}).then(resumeOrRender);
