// SPDX-License-Identifier: AGPL-3.0-only
// Consent screen for connecting an app/agent (OAuth). The signed-in person chooses the permissions; nothing is granted otherwise.
const q = Object.fromEntries(new URLSearchParams(location.search));
const box = document.getElementById("box");
const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(props)) k === "class" ? (n.className = v) : k.startsWith("on") ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v); for (const c of kids.flat()) if (c != null) n.append(c.nodeType ? c : document.createTextNode(String(c))); return n; };
const show = (...kids) => { box.replaceChildren(...kids.flat(Infinity)); };
(async () => {
  const s = await fetch("/api/session").then((x) => x.json()).catch(() => ({}));
  if (!s.signedIn) { sessionStorage.setItem("cn_return", location.pathname + location.search); location.replace("/"); return; }
  const r = await fetch("/api/oauth/client?client_id=" + encodeURIComponent(q.client_id || "")).then((x) => x.json());
  if (!r.ok) return show(el("h2", {}, "Cannot connect"), el("p", {}, "Unknown app."));
  const want = new Set(String(q.scope || "").split(/[\s,]+/).filter(Boolean));
  const defaults = want.size ? new Set([...want].filter((s) => s !== "private.read" && s !== "second_opinion")) : new Set(["profile.read", "need.read", "search.run", "board.read"]); // private details are never pre-checked
  const boxes = Object.entries(r.scopes).map(([name, desc]) => { const cb = el("input", { type: "checkbox", id: "s_" + name }); cb.checked = defaults.has(name); return { name, cb, row: el("label", { class: "item", for: "s_" + name }, cb, " ", el("strong", {}, name), " ", el("span", { class: "muted sm" }, desc)) }; });
  const msg = el("p", { class: "err" });
  const finish = async (deny) => {
    msg.textContent = "";
    try {
      const body = { client_id: q.client_id, redirect_uri: q.redirect_uri, state: q.state, code_challenge: q.code_challenge, scope: q.scope, scopes: boxes.filter((b) => b.cb.checked).map((b) => b.name), deny: !!deny };
      const res = await fetch("/api/oauth/approve", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "connect-ui" }, body: JSON.stringify(body) }).then((x) => x.json());
      if (!res.ok) { if (res.error && res.error.code === "unauthenticated") { sessionStorage.setItem("cn_return", location.pathname + location.search); location.replace("/"); return; } throw new Error(res.error.message); }
      location.href = res.redirect;
    } catch (e) { msg.textContent = e.message; }
  };
  show(el("h2", {}, `Connect "${r.client.clientName}"?`),
    el("p", {}, `This app (${r.client.redirectHost}) is asking to act on your E3D-Connect account as an agent. It will appear under Agents, labelled as an agent, and you can revoke it at any time.`),
    el("p", { class: "muted sm" }, "Choose what it may do. It can never publish profiles, change your preferences, block people or manage other agents, and introductions still need the other person to accept."),
    boxes.map((b) => b.row), msg,
    el("div", { class: "row" }, el("button", { class: "btn", onclick: () => finish(false) }, "Allow"), el("button", { class: "btn quiet", onclick: () => finish(true) }, "Cancel")),
    el("p", { class: "muted sm" }, "Access lasts one hour and renews while the app stays connected."));
})();
