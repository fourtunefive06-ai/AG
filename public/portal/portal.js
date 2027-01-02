/* Absel Global client area. Clients register, verify, upload documents, request MT5 accounts,
   deposit, withdraw and transfer. Every request is handled by the operations team. */
(function () {
  "use strict";
  const $ = (s, el) => (el || document).querySelector(s), $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n, cur) => (Number(n) < 0 ? "-" : "") + (cur && cur !== "USD" ? cur + " " : "$") + Math.abs(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fDate = iso => iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
  const fDT = iso => iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const root = $("#root");
  const S = { me: null };
  let C_install = () => {};

  /* ------------------------------------------------------------- API */
  async function post(path, body) {
    let r;
    try {
      r = window.PORTAL_API ? await window.PORTAL_API.post(path, body || {}) // in-browser demo
        : await fetch("/api/portal/" + path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Requested-With": "absel-portal" }, body: JSON.stringify(body || {}) });
    } catch (e) { const ne = new Error(navigator.onLine === false ? "You're offline. Check your connection and try again." : "We couldn't reach Absel Global. Try again in a moment."); ne.network = true; throw ne; }
    let d = {}; try { d = await r.json(); } catch (e) {}
    if (r.status === 401 && path === "rpc") { S.me = null; go("login"); }
    if (!r.ok || d.ok === false) { const e = new Error(d.error || (d.need_code ? "Enter the 6-digit code from your authenticator app." : "Something went wrong. Please try again.")); e.fields = d.fields; e.data = d; throw e; }
    return d;
  }
  const rpc = async (method, ...args) => (await post("rpc", { method, args })).result;

  // Without an email service (development and the demo) the server returns the link it would have emailed
  function devLink(link, what) {
    if (!link) return;
    const href = link.replace(/^https?:\/\/[^#]+/, "");
    setTimeout(() => modal("Email preview", `<p class="muted" style="font-size:14px">Email sending isn't set up here, so this is the ${esc(what)} email the client would receive.</p><a class="btn pri block" href="${esc(href)}" data-x>Open the link from the email</a>`), 300);
  }

  /* ------------------------------------------------------------- UI helpers */
  const I = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const IC = {
    home: I('<path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>'), acc: I('<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M7 14l3-3 3 2 4-5"/>'),
    dep: I('<path d="M12 4v12M6 10l6 6 6-6"/><path d="M4 20h16"/>'), wd: I('<path d="M12 20V8M6 14l6-6 6 6"/><path d="M4 4h16"/>'), tr: I('<path d="M4 8h14l-4-4M20 16H6l4 4"/>'),
    hist: I('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>'), doc: I('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 14h8M8 18h5"/>'),
    out: I('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>'),
    user: I('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'), ptn: I('<circle cx="8" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M2.5 20a5.5 5.5 0 0 1 11 0M13.5 19a4 4 0 0 1 8 0"/>'), help: I('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01"/>'),
  };
  IC.money = I('<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M16 12.5h2M3 10h18"/>'); IC.trade = I('<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'); IC.plus = I('<path d="M12 5v14M5 12h14"/>');
  IC.chev = I('<path d="M9 6l6 6-6 6"/>'); IC.shield = I('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'); IC.lock = I('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'); IC.x = I('<path d="M6 6l12 12M18 6L6 18"/>'); IC.app = I('<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>');
  // Jan 2027: 4 main areas (Deriv-style). Every older page still exists and belongs to one of them.
  const NAV = [["home", "Home", "home"], ["accounts", "Accounts", "acc"], ["money", "Money", "money"]];
  const AREA = { home: "home", accounts: "accounts", money: "money", deposit: "money", withdraw: "money", transfer: "money", history: "money", cardresult: "money", me: "me", profile: "me", documents: "me", support: "me", partner: "partner" };
  const TABS = [["home", "Home", "home"], ["accounts", "Accounts", "acc"], ["money", "Money", "money"], ["me", "Profile", "user"]];
  function toast(t) { const el = document.createElement("div"); el.className = "toast"; el.setAttribute("role", "status"); el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), 3600); }
  const fld = (label, inner, cls = "") => `<label class="fld ${cls}"><span>${esc(label)}</span>${inner}</label>`;
  const inp = (name, val = "", attrs = "") => `<input class="in" name="${name}" value="${esc(val)}" ${attrs}>`;
  // UPI / Offline / Local bank: the method's own fields (from the server), checked as the client types
  const methodFields = (list, vals = {}) => `<div class="grid2">${(list || []).map(f => fld(f.label + (f.req ? "" : ""), inp("f_" + f.k, f.same ? "" : (vals[f.k] || ""), `data-f="${esc(f.k)}" ${f.ph ? `placeholder="${esc(f.ph)}"` : ""} ${f.inputmode ? `inputmode="${esc(f.inputmode)}"` : ""} ${f.upper ? 'class="in up"' : ""} autocomplete="off"`).replace('class="in" name="f_' + f.k + '" value', f.upper ? 'class="in up" name="f_' + f.k + '" value' : 'class="in" name="f_' + f.k + '" value').replace(' class="in up" autocomplete', ' autocomplete') + `<small class="ferr" data-ferr="${esc(f.k)}" hidden></small>`, f.k === "upi_id" || f.k === "bank_name" ? "full" : "")).join("")}</div>`;
  function wireFields(box, list) {
    (list || []).forEach(f => { const el = box.querySelector(`[data-f="${f.k}"]`), er = box.querySelector(`[data-ferr="${f.k}"]`); if (!el) return;
      const chk = () => { let v = el.value.trim(); if (f.upper) v = v.toUpperCase(); if (f.inputmode === "numeric") v = v.replace(/[\s-]/g, "");
        let bad = ""; if (!v) bad = f.req && el.dataset.touched ? "Required" : ""; else if (f.same) { const o = box.querySelector(`[data-f="${f.same}"]`); bad = o && o.value.replace(/[\s-]/g, "") !== v ? "Doesn't match" : ""; } else if (f.re && !new RegExp(f.re).test(v)) bad = f.ph ? "Check it: " + f.ph : "Check this";
        er.hidden = !bad; er.textContent = bad; el.classList.toggle("bad", !!bad); return !bad; };
      el.addEventListener("blur", () => { el.dataset.touched = "1"; chk(); }); el.addEventListener("input", () => { if (el.dataset.touched) chk(); }); });
  }
  const readFields = (box, list) => Object.fromEntries((list || []).map(f => [f.k, (box.querySelector(`[data-f="${f.k}"]`) || {}).value || ""]));
  const inr = n => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const sel = (name, opts, val, attrs = "") => `<select class="in" name="${name}" ${attrs}>${opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(val) ? "selected" : ""}>${esc(l)}</option>`; }).join("")}</select>`;
  function readForm(f) { const o = {}; $$("[name]", f).forEach(el => { if (el.type === "checkbox") o[el.name] = el.checked; else if (el.type === "radio") { if (el.checked) o[el.name] = el.value; } else if (el.type !== "file") o[el.name] = el.value; }); return o; }
  function showErr(f, e) {
    $$(".fld.err", f).forEach(x => { x.classList.remove("err"); const s = $("small.e", x); if (s) s.remove(); });
    const box = $(".form-err", f); if (box) { box.textContent = e.message; box.hidden = false; }
    Object.entries(e.fields || {}).forEach(([k, v]) => { const el = $(`[name="${k}"]`, f); const w = el && el.closest(".fld"); if (w) { w.classList.add("err"); w.insertAdjacentHTML("beforeend", `<small class="e">${esc(v)}</small>`); } });
  }
  function onSubmit(f, fn) {
    f.addEventListener("submit", async ev => {
      ev.preventDefault(); const b = $('button[type="submit"]', f), box = $(".form-err", f); if (box) box.hidden = true;
      if (b) b.disabled = true;
      try { await fn(readForm(f), f); } catch (e) { showErr(f, e); } finally { if (b && b.isConnected) b.disabled = false; }
    });
  }
  function modal(title, body, actions = "") {
    const el = document.createElement("div"); el.className = "modal"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    el.innerHTML = `<div class="bg"></div><div class="box"><h3>${esc(title)}</h3>${body}<div class="row" style="justify-content:flex-end">${actions}<button class="btn" data-x>Close</button></div></div>`;
    document.body.appendChild(el); const close = () => el.remove();
    $$("[data-x],.bg", el).forEach(b => b.addEventListener("click", close)); document.addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", k); } });
    return { el, close };
  }
  // Photos of documents are shrunk before upload; PDFs go as they are
  // Any phone photo works: JPG/PNG/WebP pass as they are (shrunk if big); HEIC (iPhone), "image/jpg", files without a type
  // and other image formats are redrawn as JPEG. If the browser can't read the format, the client gets a clear way out.
  function readFile(file) {
    return new Promise((res, rej) => {
      if (!file) return res(null);
      const name = file.name || "document", ext = ((name.match(/\.(\w+)$/) || [])[1] || "").toLowerCase(), type = String(file.type || "").toLowerCase();
      const isPdf = type === "application/pdf" || ext === "pdf", isImg = type.startsWith("image/") || /^(jpe?g|jfif|png|webp|heic|heif|gif|bmp|tiff?)$/.test(ext) || (!type && !isPdf); // in-app browsers (WhatsApp, Instagram) often send no type
      if (!isPdf && !isImg) return rej(new Error("Upload a photo or a PDF of your document."));
      const rd = new FileReader(); rd.onerror = () => rej(new Error("Couldn't read that file. Try another photo."));
      rd.onload = () => {
        const data = String(rd.result);
        if (isPdf) { const pdf = data.replace(/^data:[^;,]*;/, "data:application/pdf;"); return pdf.length > 6.4e6 ? rej(new Error("That PDF is over 4 MB. Try a smaller scan or upload a photo.")) : res({ name, data: pdf }); }
        if (/^data:image\/(png|jpeg|webp);base64,/.test(data) && data.length < 1.6e6) return res({ name, data });
        const img = new Image();
        img.onerror = () => rej(new Error("We couldn't read this photo format. Please choose a JPG or PNG photo (on iPhone: Settings › Camera › Formats › Most Compatible), or take a screenshot of the document and upload that."));
        img.onload = () => { const k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); res({ name: name.replace(/\.\w+$/, "") + ".jpg", data: c.toDataURL("image/jpeg", 0.85) }); };
        img.src = data;
      };
      rd.readAsDataURL(file);
    });
  }
  // a failed upload is recorded on the client's timeline so operations can see who is stuck and why
  const uploadProblem = (kind, file, err) => { try { rpc("uploadProblem", { kind, reason: String((err && err.message) || err || ""), type: (file && file.type) || "", size: (file && file.size) || 0, name: (file && file.name) || "" }).catch(() => {}); } catch {} };
  const ST = { paid: ["Received, crediting", "var(--cta)"], pending: ["Waiting", "var(--warn)"], first_approved: ["Being approved", "var(--warn)"], approved: ["Approved, sending", "var(--cta)"], completed: ["Done", "var(--up)"], rejected: ["Declined", "var(--down)"], cancelled: ["Cancelled", "var(--muted)"], requested: ["Being opened", "var(--warn)"], waiting_approval: ["Waiting for approval", "var(--warn)"], creating: ["Being opened…", "var(--cta)"], open: ["Active", "var(--up)"], closed: ["Closed", "var(--muted)"] };
  const pill = s => { const [l, c] = ST[s] || [s, "var(--muted)"]; return `<span class="pill" style="--c:${c}">${esc(l)}</span>`; };
  // MT5 connected (api mode): requests are approved, then opened in MT5 automatically
  const api = () => !!(S.me && S.me.config && S.me.config.mt5_api);
  const accPill = s => api() && s === "requested" ? pill("waiting_approval") : pill(s);
  const KYC = { none: ["Not uploaded", "var(--muted)"], pending: ["Under review", "var(--warn)"], approved: ["Verified", "var(--up)"], rejected: ["Not accepted", "var(--down)"], resubmit: ["New documents needed", "var(--down)"] };
  const kycPill = s => { const [l, c] = KYC[s] || KYC.none; return `<span class="pill" style="--c:${c}">${esc(l)}</span>`; };
  const TYPE = { deposit: "Deposit", withdrawal: "Withdrawal", transfer: "Transfer", ib_payout: "Partner payout" };

  /* ------------------------------------------------------------- attribution */
  // First touch wins for 30 days: campaign links, the website's stored campaign, or a referral code
  const ATTR_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid", "fbclid", "ref", "landing"];
  const ls = { get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const ss = k => { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch (e) { return null; } };
  function captureAttribution() {
    const found = {}, add = q => ATTR_KEYS.forEach(k => { const v = q.get(k); if (v && !found[k]) found[k] = v.slice(0, 300); });
    try { add(new URLSearchParams(location.search)); add(new URLSearchParams((location.hash.split("?")[1]) || "")); } catch (e) {}
    const site = ss("ag_utm"); if (site) ATTR_KEYS.forEach(k => { if (site[k] && !found[k]) found[k] = String(site[k]).slice(0, 300); });
    if (!found.landing && document.referrer && !document.referrer.startsWith(location.origin)) found.landing = document.referrer.slice(0, 300);
    const old = ls.get("ag_attr");
    if (Object.keys(found).some(k => k !== "landing") && !(old && old.t > Date.now() - 30 * 864e5)) ls.set("ag_attr", Object.assign(found, { t: Date.now() }));
  }
  const attribution = () => { const a = ls.get("ag_attr") || {}, o = {}; ATTR_KEYS.forEach(k => { if (a[k]) o[k] = a[k]; }); return o; };
  captureAttribution();
  // Partner (IB) code from a referral link: first touch, kept for 90 days
  (function captureIb() {
    let code = ""; try { code = new URLSearchParams(location.search).get("ib") || new URLSearchParams(location.hash.split("?")[1] || "").get("ib") || (ss("ag_utm") || {}).ib || ""; } catch (e) {}
    code = String(code).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12); const old = ls.get("ag_ib");
    if (code && !(old && old.t > Date.now() - 90 * 864e5)) ls.set("ag_ib", { code, t: Date.now() });
  })();
  const ibCode = () => { const o = ls.get("ag_ib"); return o && o.t > Date.now() - 90 * 864e5 ? o.code : ""; };

  /* ------------------------------------------------------------- routing */
  function parse() { const h = location.hash.replace(/^#\/?/, ""); const [path, qs] = h.split("?"); return { path: path || "", q: Object.fromEntries(new URLSearchParams(qs || "")) }; }
  function go(path) { if (location.hash !== "#" + path) location.hash = path; else render(); }
  window.addEventListener("hashchange", () => render());
  const PUBLIC = ["login", "register", "forgot", "reset", "verify"];

  async function render() {
    const r = parse();
    if (r.path === "verify") return verifyPage(r.q.t);
    if (r.path === "reset") return resetPage(r.q.t);
    // Jan 2027: new sign-ups use the quick sign-up journey (/start); ?classic=1 keeps the old form (used when /start is switched off)
    if (r.path === "register" && !r.q.classic) { const q = new URLSearchParams(location.search); Object.entries(r.q).forEach(([k, v]) => { if (!q.has(k)) q.set(k, v); }); const qs = q.toString(); location.replace("/start" + (qs ? "?" + qs : "")); return; }
    if (!PUBLIC.includes(r.path)) {
      try { S.me = await rpc("me"); } // fresh on every page: the team may have acted since
      catch (e) {
        if (e.network) { root.innerHTML = `<div class="auth-logo" style="display:block"><img src="/assets/absel-global-logo-white.png" alt="Absel Global" width="95" height="40"></div><div class="empty" style="padding:60px 20px"><b>You're offline</b>Your account details load when you're back online.<p style="margin-top:16px"><button class="btn pri" id="retry">Try again</button></p></div>`; $("#retry").addEventListener("click", render); return; }
        S.me = null;
      }
    }
    if (!S.me) { chatUnmount(); if (r.path === "chat") CH.want = true; return PUBLIC.includes(r.path) ? authPage(r.path) : go("login"); }
    if (r.path === "chat") { CH.want = true; return go("home"); } // link from the "our team replied" email
    if (PUBLIC.includes(r.path) || !r.path) return go("home");
    shell(r);
  }

  /* ------------------------------------------------------------- auth pages */
  const COUNTRIES = ((window.ABSEL_COUNTRIES || {}).list || []).slice().sort((a, b) => a[0].localeCompare(b[0])); // every country (restricted ones are reviewed in the back office)
  function authLayout(inner) {
    root.innerHTML = `<div class="auth">
      <aside class="auth-side"><img src="/assets/absel-global-logo-white.png" alt="Absel Global" width="123" height="52">
        <h1>Trade the world's markets with Absel Global</h1>
        <p>Forex, gold, indices and crypto CFDs on MetaTrader 5.</p>
        <ul><li>Open your account in minutes</li><li>0% deposit fees: card, bank, USDT, e-wallets</li><li>A personal account manager</li><li>Client money held in segregated accounts</li></ul>
        <p class="legal">Absel Global is a trading name of Absel Markets, licensed by the Financial Services Commission of Mauritius (licence GB25205423). CFDs are leveraged products and carry a high risk of losing money.</p></aside>
      <main class="auth-main"><div class="auth-card"><div class="auth-logo"><img src="/assets/absel-global-logo-white.png" alt="Absel Global" width="95" height="40"></div>${inner}</div></main></div>`;
  }
  function authPage(p) {
    if (p === "register") {
      authLayout(`<div><h2>Open your account</h2><p class="sub">Already registered? <a href="#login">Sign in</a></p></div>
        <form id="f" class="grid2" novalidate>
          ${fld("First name", inp("first_name", "", 'autocomplete="given-name"'))}${fld("Last name", inp("last_name", "", 'autocomplete="family-name"'))}
          ${fld("Email", inp("email", "", 'type="email" autocomplete="email"'), "full")}
          ${fld("Country of residence", sel("country", [["", "Select"]].concat(COUNTRIES.map(c => c[0])), "", 'id="rC" autocomplete="country-name"'), "full")}
          <label class="fld full"><span>Mobile number</span><div class="phone">${inp("dial_code", "+", 'id="rD" aria-label="Dial code" autocomplete="tel-country-code"')}${inp("phone", "", 'type="tel" autocomplete="tel-national" aria-label="Phone number"')}</div></label>
          ${fld("Password (10+ characters, letters and numbers)", inp("password", "", 'type="password" autocomplete="new-password"'), "full")}
          ${fld("Partner code (optional)", inp("ib", ibCode(), 'autocomplete="off" maxlength="12" style="text-transform:uppercase"'), "full")}
          <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
          <label class="check full"><input type="checkbox" name="terms"><span>I confirm I'm 18 or older and accept the client agreement, privacy policy and risk disclosure. I understand that CFDs are high-risk leveraged products.</span></label>
          <p class="form-err full" hidden></p>
          <button class="btn pri block full" type="submit">Create account</button>
        </form>`);
      const pre = ss("ag_prefill") || {};
      ["first_name", "last_name", "email", "phone"].forEach(k => { if (pre[k] && $(`[name=${k}]`)) $(`[name=${k}]`).value = pre[k]; });
      if (pre.country && COUNTRIES.some(c => c[0] === pre.country)) $("#rC").value = pre.country; if (pre.dial_code) $("#rD").value = pre.dial_code;
      const f = $("#f"); $("#rC").addEventListener("change", e => { const c = COUNTRIES.find(x => x[0] === e.target.value); if (c && (!$("#rD").value || $("#rD").value === "+")) $("#rD").value = c[1]; else if (c) $("#rD").value = c[1]; });
      onSubmit(f, async v => {
        const d = await post("register", Object.assign(v, attribution()));
        S.me = null; toast("Account created. Check your email to confirm it"); go("home"); devLink(d.dev_link, "confirmation");
      });
      return;
    }
    if (p === "forgot") {
      authLayout(`<div><h2>Reset your password</h2><p class="sub">We'll email you a link to choose a new one.</p></div>
        <form id="f" class="grid2" novalidate>${fld("Email", inp("email", "", 'type="email" autocomplete="email"'), "full")}<p class="form-err full" hidden></p><button class="btn pri block full" type="submit">Send reset link</button><p class="full"><a href="#login">Back to sign in</a></p></form>`);
      onSubmit($("#f"), async v => { const d = await post("forgot", v); devLink(d.dev_link, "password reset"); $("#f").innerHTML = `<div class="note good full">If an account exists for ${esc(v.email)}, a reset link is on its way. It works for 1 hour.</div><p class="full"><a href="#login">Back to sign in</a></p>`; });
      return;
    }
    const was = S.signedOut; S.signedOut = false;
    authLayout(`${was ? '<div class="note good" role="status"><b>You\'ve signed out.</b> Your session on this device has ended.</div>' : ""}<div><h2>Sign in</h2><p class="sub">New to Absel Global? <a href="/start">Open an account</a></p></div>
      <form id="f" class="grid2" novalidate>
        ${fld("Email", inp("email", "", 'type="email" autocomplete="username"'), "full")}${fld("Password", inp("password", "", 'type="password" autocomplete="current-password"'), "full")}
        <div class="full" id="codeBox" hidden>${fld("6-digit code from your authenticator app", inp("code", "", 'inputmode="numeric" autocomplete="one-time-code" maxlength="6"'))}</div>
        <p class="form-err full" hidden></p>
        <button class="btn pri block full" type="submit">Sign in</button>
        <p class="full"><a href="#forgot">Forgot your password?</a></p>
      </form>`);
    onSubmit($("#f"), async v => {
      try { await post("login", v); }
      catch (e) { if (e.data && e.data.need_code) { $("#codeBox").hidden = false; $("[name=code]").focus(); if (!v.code) return; } throw e; }
      S.me = null; go("home");
    });
  }
  async function verifyPage(t) {
    authLayout(`<div class="loading">Confirming your email…</div>`);
    try { await post("verify", { token: t || "" }); S.me = null; $(".auth-card").innerHTML = `<h2>Email confirmed</h2><p class="sub">Thank you. Next, upload your documents so we can open your live account.</p><a class="btn pri block" href="#documents">Continue</a>`; }
    catch (e) { $(".auth-card").innerHTML = `<h2>Link expired</h2><p class="sub">${esc(e.message)}</p><a class="btn pri block" href="#home">Go to the client area</a>`; }
  }
  function resetPage(t) {
    authLayout(`<div><h2>Choose a new password</h2><p class="sub">Use 10 or more characters with letters and numbers.</p></div>
      <form id="f" class="grid2" novalidate>${fld("New password", inp("password", "", 'type="password" autocomplete="new-password"'), "full")}<p class="form-err full" hidden></p><button class="btn pri block full" type="submit">Save password</button></form>`);
    onSubmit($("#f"), async v => { await post("reset", { token: t || "", password: v.password }); toast("Password changed. Sign in with your new password"); go("login"); });
  }

  /* ------------------------------------------------------------- app shell */
  function shell(r) {
    const me = S.me, c = me.client, cur = r.path.split("/")[0], area = AREA[cur] || "home", ini = ((c.first_name || "")[0] || "") + ((c.last_name || "")[0] || "");
    const partner = me.ib && me.ib.status !== "none" && me.ib.status !== "rejected";
    const logo = (h, cls) => `<img class="${cls} lg-c" src="/assets/absel-global-logo.png" alt="Absel Global" width="${Math.round(h * 2.37)}" height="${h}"><img class="${cls} lg-w" src="/assets/absel-global-logo-white.png" alt="" aria-hidden="true" width="${Math.round(h * 2.37)}" height="${h}">`;
    root.innerHTML = `<div class="app">
      <nav class="side" aria-label="Client area"><a class="logo" href="#home">${logo(44, "")}</a>
        ${NAV.concat(partner ? [["partner", "Partner", "ptn"]] : []).map(([k, l, ic]) => `<a class="nv ${area === k ? "on" : ""}" href="#${k}">${IC[ic]}<span>${l}</span></a>`).join("")}
        <div class="appc"><b>Trade on your phone</b><span>MetaTrader 5${standalone() ? "" : " and the Absel Global app"}</span><div class="row" style="gap:6px">${platformLinks(true)}${standalone() ? "" : '<button class="btn sm" type="button" id="instSide">Install app</button>'}</div></div>
        <a class="meb ${area === "me" ? "on" : ""}" href="#me"><span class="av" aria-hidden="true">${esc(ini)}</span><span>${esc(c.first_name)} ${esc(c.last_name)}</span></a></nav>
      <div class="main"><header class="top">${logo(34, "tlogo")}<h1 id="ttl"></h1><span class="sp"></span><a class="btn sm hb" href="#support">${IC.help.replace("<svg", '<svg width="16" height="16"')} Help</a><a class="btn sm pri" href="#deposit">${IC.dep.replace("<svg", '<svg width="16" height="16"')} Deposit</a>
        <div class="um"><button type="button" id="umBtn" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu"><span class="av" aria-hidden="true">${esc(ini)}</span><span class="nm">${esc(c.first_name)}</span>${I('<path d="M6 9l6 6 6-6"/>')}</button>
          <div class="shade" id="umShade" hidden></div>
          <div class="menu" id="umMenu" role="menu" hidden><div class="who"><b>${esc(c.first_name)} ${esc(c.last_name)}</b>${esc(c.email)}</div>
            <a role="menuitem" href="#profile">${IC.user}Profile &amp; security</a>
            ${partner ? `<a role="menuitem" href="#partner">${IC.ptn}Partner portal</a>` : ""}
            <a role="menuitem" href="#documents">${IC.doc}Documents</a>
            <a role="menuitem" href="#support">${IC.help}Help &amp; support</a>
            <hr><button role="menuitem" type="button" class="so" data-out>${IC.out}Sign out</button></div></div></header>
        <div class="page" id="pg"><div class="loading">Loading…</div></div>
        <footer class="foot"><p>${esc(me.config.legal_line)}</p><p><b>Risk warning:</b> ${esc(me.config.risk_warning)}</p></footer></div>
      <nav class="tabbar" aria-label="Main">${TABS.map(([k, l, ic]) => `<a class="${area === k ? "on" : ""}" href="#${k}">${IC[ic]}<span>${l}</span></a>`).join("")}</nav></div>`;
    // account menu (top bar; a bottom sheet on phones) and sign out, with a confirmation
    const um = $("#umMenu"), ub = $("#umBtn"), sh = $("#umShade");
    const umSet = open => { um.hidden = !open; sh.hidden = !open; ub.setAttribute("aria-expanded", open ? "true" : "false"); if (open) { const f = $("a,button", um); if (f) f.focus(); } };
    ub.addEventListener("click", e => { e.stopPropagation(); umSet(um.hidden); });
    sh.addEventListener("click", () => umSet(false));
    document.addEventListener("click", function cl(e) { if (!document.body.contains(um)) { document.removeEventListener("click", cl); return; } if (!um.hidden && !um.contains(e.target)) umSet(false); });
    um.addEventListener("keydown", e => { if (e.key === "Escape") { umSet(false); ub.focus(); } });
    $$("a", um).forEach(a => a.addEventListener("click", () => umSet(false)));
    $$("[data-out]").forEach(b => b.addEventListener("click", () => { umSet(false); signOut(); }));
    const v = VIEWS[cur] || VIEWS.home; $("#ttl").textContent = v.title; document.title = v.title + " · Absel Global";
    Promise.resolve(v.render($("#pg"), r)).catch(e => { $("#pg").innerHTML = `<div class="note warn">${esc(e.message)}</div>`; });
    $$(".tabbar a, .side a.nv").forEach(a => { if (a.classList.contains("on")) a.setAttribute("aria-current", "page"); });
    const ib = $("#instSide"); if (ib) ib.addEventListener("click", e => { e.preventDefault(); C_install(true); });
    scheduleInstall(); chatMount();
  }
  const reload = async () => { S.me = await rpc("me"); render(); };
  function signOut() {
    const m = modal("Sign out of Absel Global?", `<p class="muted">You'll need your email and password to sign in again. Requests in progress carry on.</p>`, `<button class="btn pri" type="button" id="soYes">${IC.out}Sign out</button>`);
    $("[data-x]", m.el).textContent = "Stay signed in";
    $("#soYes", m.el).addEventListener("click", async () => { m.close(); await post("logout").catch(() => {}); S.me = null; S.signedOut = true; go("login"); });
  }

  /* ------------------------------------------------------------- mobile number check by WhatsApp code (Dec 24) */
  async function phoneOtp() {
    let to = "";
    try { to = (await rpc("phoneOtpSend")).sent_to; } catch (e) { return toast(e.message); }
    const m = modal("Enter the WhatsApp code", `<p class="muted" style="font-size:14px">We sent a 6-digit code to <b>${esc(to)}</b> on WhatsApp. It works for 10 minutes. Never share it with anyone, including our staff.</p>
      <form id="po" class="grid2" novalidate>${fld("6-digit code", inp("code", "", 'inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*"'), "full")}<p class="form-err full" hidden></p><button class="btn pri full" type="submit">Confirm</button>
      <button class="btn sm full" type="button" id="poAgain" disabled>Send a new code (60 s)</button></form>`);
    const again = $("#poAgain", m.el); let left = 60; const t = setInterval(() => { left--; if (!document.body.contains(again)) return clearInterval(t); again.textContent = left > 0 ? `Send a new code (${left} s)` : "Send a new code"; again.disabled = left > 0; if (left <= 0) clearInterval(t); }, 1000);
    again.addEventListener("click", async () => { try { await rpc("phoneOtpSend"); toast("New code sent on WhatsApp"); left = 60; again.disabled = true; const t2 = setInterval(() => { left--; if (!document.body.contains(again)) return clearInterval(t2); again.textContent = left > 0 ? `Send a new code (${left} s)` : "Send a new code"; again.disabled = left > 0; if (left <= 0) clearInterval(t2); }, 1000); } catch (e) { toast(e.message); } });
    setTimeout(() => { const i = $("[name=code]", m.el); if (i) i.focus(); }, 50);
    onSubmit($("#po", m.el), async v => { await rpc("phoneOtpVerify", v.code); m.close(); toast("Mobile number confirmed"); await reload(); });
  }

  /* ------------------------------------------------------------- chat (Dec 24) */
  // A chat button on every page of the signed-in area. The AI answers first (when the company has switched it on), and
  // "Talk to our team" reaches a person. Polls for replies: every 4 s while open, every 30 s for the badge while closed.
  const CH = { el: null, fab: null, open: false, data: null, sending: false, timer: null, want: false, draft: "" };
  const QUICK = [["Where is my withdrawal?", "Where is my withdrawal?"], ["UPI se deposit kaise karein?", "UPI se deposit kaise karein?"], ["मेरा KYC क्यों रुका है?", "मेरा KYC क्यों रुका है?"]];
  const chatIcon = I('<path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h.01M12 10h.01M16 10h.01"/>');
  function chatUnmount() { clearTimeout(CH.timer); if (CH.el) CH.el.remove(); if (CH.fab) CH.fab.remove(); Object.assign(CH, { el: null, fab: null, open: false, data: null }); }
  async function chatMount() {
    if (!S.me) return chatUnmount();
    if (!CH.fab) {
      CH.fab = document.createElement("button"); CH.fab.type = "button"; CH.fab.className = "cfab"; CH.fab.hidden = true; CH.fab.setAttribute("aria-label", "Chat with us");
      CH.fab.innerHTML = `${chatIcon}<span class="t">Chat with us</span><span class="n" hidden></span>`;
      CH.fab.addEventListener("click", () => chatToggle(true)); document.body.appendChild(CH.fab);
      chatPoll();
    }
    if (CH.want) { CH.want = false; chatToggle(true); }
  }
  async function chatPoll() {
    clearTimeout(CH.timer); if (!S.me || !CH.fab) return;
    try {
      if (CH.open) { if (!CH.sending) { CH.data = await rpc("chat"); chatDraw(); } }
      else { const u = await rpc("chatUnread"); CH.fab.hidden = !u.enabled; const n = $(".n", CH.fab); n.hidden = !u.unread; n.textContent = u.unread > 9 ? "9+" : String(u.unread || ""); CH.fab.setAttribute("aria-label", u.unread ? `Chat with us, ${u.unread} new` : "Chat with us"); }
    } catch (e) { /* offline or signed out: try again later */ }
    if (CH.fab) CH.timer = setTimeout(chatPoll, CH.open ? 4000 : 30000);
  }
  async function chatToggle(open) {
    CH.open = open;
    if (!open) { if (CH.el) CH.el.remove(); CH.el = null; if (CH.fab) { CH.fab.hidden = false; CH.fab.focus(); } chatPoll(); return; }
    if (!CH.el) {
      CH.el = document.createElement("section"); CH.el.className = "chat"; CH.el.setAttribute("role", "dialog"); CH.el.setAttribute("aria-label", "Chat with Absel Global");
      document.body.appendChild(CH.el);
      CH.el.addEventListener("keydown", e => { if (e.key === "Escape") chatToggle(false); });
    }
    if (CH.fab) CH.fab.hidden = true;
    CH.el.innerHTML = `<div class="ch"><div class="r"><span class="ic">${chatIcon}</span><div><b>Absel Support</b><small>Loading…</small></div></div></div><div class="ms"></div>`;
    try { CH.data = await rpc("chat"); } catch (e) { CH.el.querySelector(".ms").innerHTML = `<div class="m sys"><p>${esc(e.message)}</p></div>`; return; }
    if (!CH.data.enabled) { toast("Chat isn't available right now. Use Help & support to reach us."); return chatToggle(false); }
    chatDraw(true); chatPoll();
  }
  function chatDraw(first) {
    if (!CH.el || !CH.data) return;
    const d = CH.data, msgs = d.messages || [], ta = $("textarea", CH.el), keep = ta ? ta.value : CH.draft, focused = ta && document.activeElement === ta;
    const ms0 = $(".ms", CH.el), atBottom = !ms0 || ms0.scrollHeight - ms0.scrollTop - ms0.clientHeight < 60;
    const who = m => m.who === "client" ? "me" : m.who === "system" ? "sys" : "";
    const from = m => m.who === "ai" ? "Absel Assistant" : m.who === "staff" ? m.by_name : "";
    const lastAi = msgs.length && msgs[msgs.length - 1].who === "ai" && d.chat && d.chat.status === "ai" && !d.chat.rated;
    const withPerson = d.chat && d.chat.with_person;
    CH.el.innerHTML = `<div class="ch"><div class="r"><span class="ic">${chatIcon}</span><div><b>Absel Support</b><small>${withPerson && d.chat.staff_name ? "Chatting with " + esc(d.chat.staff_name) : d.ai ? "AI assistant + our team" : "Our support team"}</small></div>
        <button class="x" type="button" aria-label="Close chat">${I('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div>
        <div class="st ${d.team_online ? "on" : ""}"><i></i>${d.team_online ? `Team online · ${esc(d.hours)}` : `Team offline · back ${esc(d.next_open)} IST${d.ai ? ". Our assistant can still help." : ""}`}</div></div>
      <div class="ms" aria-live="polite">
        <div class="m"><span class="w">${d.ai ? "Absel Assistant" : "Absel Support"}</span><p>${esc(d.welcome)}</p></div>
        ${msgs.map(m => `<div class="m ${who(m)}">${from(m) ? `<span class="w">${esc(from(m))}</span>` : ""}<p>${esc(m.text)}</p></div>`).join("")}
        ${CH.sending ? `<div class="m typing"><p>${d.ai && !withPerson ? "Assistant is typing…" : "Sending…"}</p></div>` : ""}
        ${lastAi && !CH.sending ? `<div class="rate">Did this answer help?<div><button class="btn sm" type="button" data-rate="1">Yes</button><button class="btn sm" type="button" data-rate="0">No, talk to a person</button></div></div>` : ""}
      </div>
      <div class="cf">
        <div class="qs">${!msgs.length ? QUICK.map(([l, q]) => `<button type="button" data-q="${esc(q)}">${esc(l)}</button>`).join("") : ""}${!withPerson ? `<button type="button" class="team" data-team>Talk to our team</button>` : ""}</div>
        <form novalidate><textarea rows="1" maxlength="1000" aria-label="Message" placeholder="Type in English, Hindi or Hinglish"></textarea><button type="submit" aria-label="Send" ${CH.sending ? "disabled" : ""}>${I('<path d="M4 12l16-8-6 16-2-7z"/>')}</button></form>
        <p class="fn">${d.ai ? "Answers come from our AI assistant first. It can't give trading advice or move money." : "Our team replies during working hours."} Never share your password or codes.</p>
      </div>`;
    const ms = $(".ms", CH.el), t = $("textarea", CH.el);
    t.value = keep || ""; if (first || atBottom || CH.sending) ms.scrollTop = ms.scrollHeight;
    if (first || focused) t.focus();
    t.addEventListener("input", () => { CH.draft = t.value; t.style.height = "auto"; t.style.height = Math.min(120, t.scrollHeight) + "px"; });
    t.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); chatSend(t.value); } });
    $("form", CH.el).addEventListener("submit", e => { e.preventDefault(); chatSend(t.value); });
    $(".x", CH.el).addEventListener("click", () => chatToggle(false));
    $$("[data-q]", CH.el).forEach(b => b.addEventListener("click", () => chatSend(b.dataset.q)));
    const tb = $("[data-team]", CH.el); if (tb) tb.addEventListener("click", () => chatTeam());
    $$("[data-rate]", CH.el).forEach(b => b.addEventListener("click", async () => { const up = b.dataset.rate === "1"; try { CH.data = await rpc("chatRate", up); if (!up) return chatTeam(); toast("Thanks for the feedback"); chatDraw(); } catch (e) { toast(e.message); } }));
  }
  async function chatSend(text) {
    const t = String(text || "").trim(); if (!t || CH.sending) return;
    CH.sending = true; CH.draft = "";
    CH.data.messages = (CH.data.messages || []).concat([{ who: "client", text: t }]); chatDraw(); $("textarea", CH.el).value = "";
    try { CH.data = await rpc("chatSend", t); }
    catch (e) { toast(e.message); CH.draft = t; CH.data.messages.pop(); }
    CH.sending = false; chatDraw(); chatPoll();
  }
  async function chatTeam() {
    if (CH.sending) return; CH.sending = true; chatDraw();
    try { CH.data = await rpc("chatTeam"); } catch (e) { toast(e.message); }
    CH.sending = false; chatDraw(); chatPoll();
  }
  window.agOpenChat = () => { if (S.me) chatToggle(true); else CH.want = true; };
  const liveAccs = () => S.me.accounts.filter(a => a.kind === "live" && a.status === "open");
  const accLabel = a => `${a.login} · ${a.type_name}${a.balance_at ? " · " + money(a.balance, a.currency) : ""}`;

  /* ------------------------------------------------------------- views */
  const VIEWS = {};
  VIEWS.home = {
    title: "Home",
    render(pg) {
      const me = S.me, c = me.client, live = liveAccs(), k = c.kyc.status, accs = me.accounts.filter(a => a.status !== "rejected");
      const liveOpen = me.accounts.some(a => a.kind === "live" && a.status === "open"), liveReq = me.accounts.some(a => a.kind === "live" && ["requested", "creating"].includes(a.status));
      // the one next thing to do (same order as before: email, documents, live account, first deposit)
      const nx = !c.email_verified_at ? { t: "Confirm your email", d: "Check your inbox for our link. We can open your live account after that.", btn: "Send it again", id: "resend" }
        : k === "rejected" || k === "resubmit" ? { t: "New documents needed", d: c.kyc.reason || "Please upload new photos of your documents.", btn: "Upload", href: "#documents", cls: "red" }
        : k === "none" ? { t: "Verify your ID", d: "A selfie and a photo of your ID. Then we open your live account.", btn: "Verify now", href: "#documents" }
        : k === "pending" ? { t: "We're checking your documents", d: "Usually within a few hours. We'll message you when you're approved.", btn: "See status", href: "#documents" }
        : !liveOpen ? (liveReq ? { t: "Your live account is being opened", d: "We'll email you the MT5 login as soon as it's ready.", btn: "Accounts", href: "#accounts" } : { t: "Open your live account", d: "You're verified. Choose an account: it takes a minute.", btn: "Open account", href: "#accounts/new" })
        : !(me.totals.deposits > 0) ? { t: "Add money to start trading", d: "From your live account's minimum. UPI, bank, card or USDT.", btn: "Deposit", href: "#deposit", cls: "green" } : null;
      const steps = [["Verify ID", k === "approved"], ["Live account", liveOpen], ["Add money", me.totals.deposits > 0]], nowI = steps.findIndex(x => !x[1]);
      const hidden = ls.get("ag_bn_hidden") || [], bns = (me.banners || []).filter(b => !hidden.includes(b.id));
      const bonus = me.bonus && ["credited", "traded"].includes(me.bonus.status) ? me.bonus : null;
      const recent = me.payments.slice(0, 5), web = (me.config.platform_links || {}).web;
      const bnHtml = b => `<${b.link ? `a href="${esc(b.link)}"${/^https:/.test(b.link) ? ' target="_blank" rel="noopener"' : ""}` : "div"} class="bnr ${esc(b.style)}" data-bn="${esc(b.id)}">${b.image ? `<img src="${esc(b.image)}" alt="">` : ""}<div style="flex:1;min-width:0"><b>${esc(b.title)}</b>${b.text ? `<small>${esc(b.text)}</small>` : ""}</div>${b.cta && b.link ? `<span class="go">${esc(b.cta)}</span>` : ""}<button type="button" class="x" data-bnx="${esc(b.id)}" aria-label="Hide this offer">${IC.x}</button></${b.link ? "a" : "div"}>`;
      const main = `
        <section class="bal"><div class="row" style="align-items:flex-start;gap:16px"><div style="flex:1;min-width:210px"><div class="l">Total balance · live accounts</div><div class="v">${money(me.totals.balance)}</div><div class="s">${live.some(a => a.balance_at) ? "Updated " + fDT(live.map(a => a.balance_at).filter(Boolean).sort().pop()) : liveOpen ? "Live figures are in MetaTrader 5" : "Your live account balance shows here"}</div></div>
          ${liveOpen ? `<a class="btn trade" href="${web ? esc(web) : "#accounts"}" ${web ? 'target="_blank" rel="noopener"' : ""}>${IC.trade.replace("<svg", '<svg width="18" height="18"')} Trade in MetaTrader 5</a>` : ""}</div>
          <div class="qa"><a href="#deposit"><span>${IC.dep}</span>Deposit</a><a href="#withdraw"><span>${IC.wd}</span>Withdraw</a><a href="#transfer"><span>${IC.tr}</span>Transfer</a><a href="#accounts/new"><span>${IC.plus}</span>New account</a></div></section>
        ${me.config.phone_otp && !c.phone_verified_at ? `<div class="note" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:200px"><b>Confirm your mobile number.</b> We'll send a 6-digit code to ${esc(c.dial_code + " " + c.phone)} on WhatsApp.</span><button class="btn sm pri" type="button" data-phone-otp>Send code</button></div>` : ""}
        ${nx ? `<${nx.href ? `a href="${nx.href}"` : "div"} class="nstep ${nx.cls || ""}"><span class="ic">${nx.cls === "green" ? IC.dep : nx.cls === "red" ? IC.doc : I('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>')}</span><span style="flex:1;min-width:0"><b>${esc(nx.t)}</b><small>${esc(nx.d)}</small></span>${nx.id ? `<button class="btn sm" type="button" id="${nx.id}">${esc(nx.btn)}</button>` : `<span class="btn sm">${esc(nx.btn)}</span>`}</${nx.href ? "a" : "div"}>` : ""}
        ${nowI >= 0 ? `<div class="trk" aria-label="Your progress">${steps.map((x, i) => `<div class="t ${x[1] ? "done" : i === nowI ? "now" : ""}"><i>${x[1] ? "✓" : i + 1}</i><b>${x[0]}</b></div>`).join("")}</div>` : ""}
        ${bns.length ? `<div id="bnBox">${bnHtml(bns[0])}</div>${bns.length > 1 ? `<div class="dots" role="tablist" aria-label="Offers">${bns.map((b, i) => `<button type="button" role="tab" aria-label="Offer ${i + 1} of ${bns.length}" class="${i ? "" : "on"}" data-bi="${i}"></button>`).join("")}</div>` : ""}` : ""}
        <section class="card"><h3>Recent activity <span class="sp"></span><a class="btn sm" href="#history">All</a></h3>${recent.length ? `<div class="list">${recent.map(txRow).join("")}</div>` : '<div class="empty"><b>No transactions yet</b>Your deposits and withdrawals show here.</div>'}</section>`;
      const rail = `
        <section class="card"><h3>Your accounts <span class="sp"></span><a class="btn sm" href="#accounts">See all</a></h3>${accs.length ? accs.slice(0, 4).map(a => `<a class="racc" href="#accounts"><span class="bd ${a.kind === "demo" ? "demo" : ""}">${a.kind === "demo" ? "DEMO" : "MT5"}</span><span style="flex:1;min-width:0"><b>${esc(a.type_name)}${a.login ? " · " + esc(a.login) : ""}</b><small>${a.kind === "demo" ? "Practice" : "Live"}${a.leverage ? " · 1:" + esc(a.leverage) : ""} · ${a.status === "open" ? "Open" : esc(({ requested: "Requested", creating: "Being opened", closed: "Closed" })[a.status] || a.status)}</small></span>${a.status === "open" && (a.kind === "live" || a.balance != null) ? `<span class="amt">${money(a.balance || 0)}</span>` : ""}</a>`).join("") : '<div class="empty" style="padding:14px 0"><b>No accounts yet</b></div>'}
          <a class="btn sm block" href="#accounts/new" style="margin-top:12px">${accs.length ? "Open another account" : "Open an account"}</a></section>
        ${bonus ? `<section class="card"><h3>$${esc(bonus.amount)} bonus account <span class="sp"></span><small>${esc(Number(bonus.lots || 0).toFixed(2))} of ${esc(bonus.min_lots)} lots</small></h3><div class="bar"><i style="width:${Math.min(100, Math.round(100 * (Number(bonus.lots) || 0) / (Number(bonus.min_lots) || 1)))}%"></i></div><p class="muted" style="font-size:13.5px;margin-top:10px">Profit can be withdrawn after ${esc(bonus.min_lots)} lots, up to $${esc(bonus.max_profit)}.${bonus.expires_at ? " Ends " + fDate(bonus.expires_at) + "." : ""}</p></section>` : ""}
        ${partnerCard(me)}
        ${me.manager ? `<section class="card"><h3>Your account manager</h3><div class="mgr"><div class="av">${esc(me.manager.name.split(" ").map(x => x[0]).join("").slice(0, 2))}</div><div style="flex:1"><b>${esc(me.manager.name)}</b><br><span class="muted" style="font-size:13px">Here to help with accounts and payments</span></div></div></section>` : ""}
        <section class="card"><h3>Download MetaTrader 5</h3><p class="muted" style="font-size:14px">Log in with the login and server on your account.</p><div class="dl" style="margin-top:12px">${platformLinks()}</div></section>`;
      pg.innerHTML = `<div class="hgrid"><div>${main}</div><div>${rail}</div></div>`;
      // banners: one at a time, dots to switch, hide one for good on this device
      let bi = 0; const bnShow = i => { bi = i; const bx = $("#bnBox", pg); if (!bx) return; bx.innerHTML = bnHtml(bns[i]); $$("[data-bi]", pg).forEach(d => d.classList.toggle("on", +d.dataset.bi === i)); wireBn(); };
      function wireBn() { $$("[data-bnx]", pg).forEach(x => x.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); const h = ls.get("ag_bn_hidden") || []; h.push(x.dataset.bnx); ls.set("ag_bn_hidden", h.slice(-50)); bns.splice(bi, 1); if (!bns.length) { const bx = $("#bnBox", pg); if (bx) bx.remove(); const d = $(".dots", pg); if (d) d.remove(); return; } const d = $(".dots", pg); if (d) { if (bns.length < 2) d.remove(); else d.innerHTML = bns.map((b, i) => `<button type="button" role="tab" aria-label="Offer ${i + 1} of ${bns.length}" data-bi="${i}"></button>`).join(""); $$("[data-bi]", pg).forEach(b => b.addEventListener("click", () => bnShow(+b.dataset.bi))); } bnShow(Math.min(bi, bns.length - 1)); })); }
      $$("[data-bi]", pg).forEach(b => b.addEventListener("click", () => bnShow(+b.dataset.bi))); wireBn();
      $$("[data-phone-otp]", pg).forEach(b => b.addEventListener("click", phoneOtp));
      const rs = $("#resend"); if (rs) rs.addEventListener("click", async () => { try { const d = await post("resend"); toast("Sent. Check your inbox and spam folder"); devLink(d.dev_link, "confirmation"); } catch (e) { toast(e.message); } });
    },
  };
  VIEWS.money = {
    title: "Money",
    render(pg) {
      const me = S.me, recent = me.payments.slice(0, 8);
      pg.innerHTML = `<div class="hgrid"><div>
        <section class="bal" style="background:var(--soft);color:var(--fg)"><div><div class="l" style="color:var(--muted)">Total in live accounts</div><div class="v">${money(me.totals.balance)}</div><div class="s" style="color:var(--muted)">Deposited ${money(me.totals.deposits)} · withdrawn ${money(me.totals.withdrawals)}${me.totals.pending ? ` · ${me.totals.pending} in progress` : ""}</div></div>
          <div class="hub3"><a class="dep" href="#deposit" style="background:var(--surface)"><span>${IC.dep}</span>Deposit</a><a href="#withdraw" style="background:var(--surface)"><span>${IC.wd}</span>Withdraw</a><a href="#transfer" style="background:var(--surface)"><span>${IC.tr}</span>Transfer</a></div></section>
        <section class="card"><h3>Recent transactions <span class="sp"></span><a class="btn sm" href="#history">All transactions</a></h3>${recent.length ? `<div class="list">${recent.map(txRow).join("")}</div>` : '<div class="empty"><b>No transactions yet</b></div>'}</section></div>
        <div><section class="card"><h3>Ways to pay</h3><div class="list">${me.config.methods.filter(m => m.deposit !== false).slice(0, 8).map(m => `<div class="li"><div><b>${esc(m.name)}</b>${m.min ? `<small>From $${esc(m.min)}</small>` : ""}</div></div>`).join("") || '<p class="muted">Ask your account manager.</p>'}</div></section>
          <section class="card"><h3>Good to know</h3><p class="muted" style="font-size:14px">Withdrawals go back to the method you deposited with, in your own name. You can follow every request here.</p></section></div></div>`;
    },
  };
  VIEWS.me = {
    title: "Profile",
    render(pg) {
      const me = S.me, c = me.client, k = c.kyc.status, ini = ((c.first_name || "")[0] || "") + ((c.last_name || "")[0] || ""), ib = me.ib || {};
      const row = (href, ic, t, sub, rt, rc) => `<a href="${href}">${ic}<span class="tx"><b>${esc(t)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${rt ? `<span class="rt ${rc || ""}">${esc(rt)}</span>` : ""}${IC.chev}</a>`;
      pg.innerHTML = `<div class="hgrid"><div>
        <div class="phead"><span class="av" aria-hidden="true">${esc(ini)}</span><div style="flex:1;min-width:0"><b>${esc(c.first_name)} ${esc(c.last_name)}</b><small>${esc(c.email)}${c.dial_code ? " · " + esc(c.dial_code + " " + c.phone) : ""}</small></div>${kycPill(k)}</div>
        <div class="mlist">${row("#documents", IC.doc, "Documents", "ID, selfie and proof of address", KYC[k] ? KYC[k][0] : "", k === "approved" ? "ok" : "todo")}${row("#profile", IC.user, "Personal details", "Name, address, date of birth")}${row("#profile", IC.shield, "Email and mobile", (c.email_verified_at ? "Email confirmed" : "Email not confirmed") + (c.phone_verified_at ? " · mobile confirmed" : ""), c.email_verified_at ? "" : "To do", "todo")}</div>
        <div class="mlist">${row("#profile", IC.lock, "Password", "Change your client-area password")}${row("#profile", IC.shield, "Two-step login", "A code from an authenticator app at login", c.totp_enabled ? "On" : "Off · turn on", c.totp_enabled ? "ok" : "todo")}</div>
        <div class="mlist">${row("#partner", IC.ptn, ib.status === "approved" || ib.status === "suspended" ? "Partner portal" : "Invite friends, earn commission", ib.status === "approved" ? "Links, clients, commission and payouts" : ib.status === "applied" ? "Application under review" : "Become a partner: your own link and earnings page")}${row("#support", IC.help, "Help and contact", "Questions, WhatsApp and email")}</div>
        <div class="mlist"><button type="button" data-out style="color:var(--cta);font-weight:700">${IC.out}<span class="tx"><b>Sign out</b></span></button></div></div>
        <div>${me.manager ? `<section class="card"><h3>Your account manager</h3><div class="mgr"><div class="av">${esc(me.manager.name.split(" ").map(x => x[0]).join("").slice(0, 2))}</div><div><b>${esc(me.manager.name)}</b></div></div></section>` : ""}
          <section class="card"><h3>Download MetaTrader 5</h3><div class="dl">${platformLinks()}</div></section></div></div>`;
      $$("[data-out]", pg).forEach(b => b.addEventListener("click", signOut));
    },
  };
  function platformLinks(phone) { const l = S.me.config.platform_links || {}; return [["windows", "Windows"], ["ios", "iPhone"], ["android", "Android"], ["web", "Web trader"]].filter(([k]) => l[k] && (!phone || k === "ios" || k === "android")).map(([k, lb]) => `<a class="btn sm" href="${esc(l[k])}" target="_blank" rel="noopener">${lb}</a>`).join(""); }
  function accCard(a) {
    return `<div class="acc"><div class="hd"><b>${esc(a.type_name)}</b><span class="pill" style="--c:${a.kind === "live" ? "var(--cta)" : "var(--muted)"}">${a.kind === "live" ? "LIVE" : "DEMO"}</span>${accPill(a.status)}<span class="sp"></span>${a.status === "open" && a.kind === "live" ? `<a class="btn sm" href="#deposit?a=${esc(a.id)}">Deposit</a><a class="btn sm" href="#withdraw?a=${esc(a.id)}">Withdraw</a>` : ""}</div>
      ${a.status === "open" ? `<dl><div><dt>MT5 login</dt><dd>${esc(a.login)}</dd></div><div><dt>Server</dt><dd>${esc(a.server || "—")}</dd></div><div><dt>Leverage</dt><dd>1:${esc(a.leverage)}</dd></div><div><dt>Balance</dt><dd>${a.balance_at || a.kind === "demo" ? money(a.balance, a.currency) : "—"}</dd></div></dl>
        ${a.kind === "demo" && a.mt5_created ? `<p class="note" style="font-size:13px">Your demo account is ready; if it shows a zero balance, contact support.</p>` : ""}${a.has_password ? `<div class="row"><button class="btn sm pri" data-pw="${esc(a.id)}">Show my MT5 password</button><small class="muted">Shown once only. Save it somewhere safe.</small></div>` : ""}${api() && a.login ? `<div class="row"><button class="btn sm" data-chpw="${esc(a.id)}" data-login="${esc(a.login)}">Change MT5 password</button><small class="muted">Changes it in MetaTrader 5 straight away.</small></div>` : ""}${a.balance_at ? `<small class="muted">Balance updated ${fDT(a.balance_at)}. Live balance and equity are in MT5.</small>` : ""}`
        : a.status === "creating" ? `<p class="muted" style="font-size:14px">Your account is being opened in MT5. This takes a few seconds; refresh the page in a moment.</p>` : a.status === "requested" && api() ? `<p class="muted" style="font-size:14px">Waiting for approval (${a.kind}, 1:${esc(a.leverage)}, ${esc(a.currency)}). Once approved, it opens at once and you can see your login here.</p>` : a.status === "requested" ? `<p class="muted" style="font-size:14px">We're opening this account (${a.kind}, 1:${esc(a.leverage)}, ${esc(a.currency)}). You'll get an email with your login, usually within one business day.</p>` : a.status === "rejected" ? `<p class="muted" style="font-size:14px">${esc(a.reject_reason)}</p>` : ""}</div>`;
  }
  function wireAccCards(pg) {
    $$("[data-chpw]", pg).forEach(b => b.addEventListener("click", () => {
      const m = modal("Change MT5 password", `<form id="chpw" style="display:grid;gap:12px" novalidate>
        <p class="muted" style="font-size:14px">New password for MT5 login <b class="mono">${esc(b.dataset.login)}</b>. It changes in MetaTrader 5 immediately: use it the next time you log in on any device.</p>
        ${fld("Your client-area password", inp("current", "", 'type="password" autocomplete="current-password" required'))}
        ${fld("New MT5 password", inp("password", "", 'type="password" autocomplete="new-password" minlength="8" maxlength="16" required'))}
        ${fld("Repeat the new MT5 password", inp("confirm", "", 'type="password" autocomplete="new-password" maxlength="16" required'))}
        <p class="note" style="font-size:13px">8 to 16 characters, with upper- and lower-case letters and at least one number. No spaces.</p>
        <p class="form-err" hidden></p><div class="row" style="justify-content:flex-end"><button class="btn pri" type="submit">Change password</button></div></form>`);
      onSubmit($("#chpw", m.el), async v => {
        if (v.password !== v.confirm) throw Object.assign(new Error("The two new passwords don't match."), { fields: { confirm: "Doesn't match" } });
        const r = await rpc("changeMt5Password", b.dataset.chpw, v);
        m.close(); toast(r.verified ? "MT5 password changed and confirmed by MT5" : "MT5 password changed");
        S.me = await rpc("me"); render();
      });
    }));
    $$("[data-pw]", pg).forEach(b => b.addEventListener("click", async () => {
      try { const r = await rpc("revealPassword", b.dataset.pw); modal("Your MT5 password", `<p>Login <b class="mono">${esc(r.login)}</b> · Server <b class="mono">${esc(r.server)}</b></p><div class="pw">${esc(r.password)}</div><p class="note warn">This is the only time we show it. Write it down or save it in a password manager, then change it in MT5 (Tools → Options → Change).</p>`); S.me = await rpc("me"); render(); }
      catch (e) { toast(e.message); }
    }));
  }
  function txRow(p) {
    const sign = p.type === "deposit" ? "+" : p.type === "withdrawal" ? "−" : "";
    return `<div class="li"><div><b>${TYPE[p.type]}</b> ${pill(p.status)}<small>${esc(p.reference)} · ${esc(p.method_name || (p.type === "transfer" ? p.account + " → " + p.to_account : ""))}${p.type !== "transfer" && p.account ? " · " + esc(p.account) : ""} · ${fDT(p.created_at)}${p.status === "rejected" && p.reject_reason ? " · " + esc(p.reject_reason) : ""}</small></div><div class="amt ${p.type === "deposit" ? "pos" : ""}">${sign}${money(p.amount)}</div></div>`;
  }

  VIEWS.accounts = {
    title: "Accounts",
    render(pg, r) {
      if (r.path === "accounts/new") return newAccount(pg, r);
      const accs = S.me.accounts;
      pg.innerHTML = `<div class="row"><a class="btn pri" href="#accounts/new">Open a new account</a><a class="btn" href="#accounts/new?kind=demo">Free demo account</a></div>
        <section class="card"><h3>Trading accounts</h3>${accs.length ? accs.map(accCard).join("") : '<div class="empty"><b>No accounts yet</b></div>'}</section>
        <section class="card"><h3>Download MetaTrader 5</h3><div class="dl">${platformLinks()}</div></section>`;
      wireAccCards(pg);
    },
  };
  // plain words for account types without a description (same as the sign-up page)
  const plainDesc = t => { const n = (t.id + " " + t.name).toLowerCase(); return /stp|standard|std/.test(n) ? "No commission: the only cost is the spread. Best for most traders." : /ecn|raw|pro/.test(n) ? "Tightest spreads plus a small commission per lot. For active traders." : /cent/.test(n) ? "Balance shown in cents, so you can trade very small while you learn." : /swap|islam/.test(n) ? "No overnight swap charges." : ""; };
  function newAccount(pg, r) {
    const me = S.me, kind = r.q.kind === "demo" ? "demo" : "live", c = me.client, types = kind === "demo" && me.config.demo_account_types ? me.config.demo_account_types : me.config.account_types;
    const blocked = kind === "live" && me.config.require_kyc_for_live && c.kyc.status !== "approved";
    if (!types.length) { pg.innerHTML = `<div class="seg"><a class="btn sm" href="#accounts/new">Live account</a></div><div class="note warn">Demo accounts aren't available right now. Please try again later or ask your account manager.</div>`; return; }
    pg.innerHTML = `<div class="seg"><button data-k="live" class="${kind === "live" ? "on" : ""}">Live account</button><button data-k="demo" class="${kind === "demo" ? "on" : ""}">Demo account</button></div>
      ${!c.email_verified_at ? '<div class="note warn">Confirm your email first. We sent you a link when you registered.</div>' : ""}
      ${blocked ? `<div class="note warn">Your documents need to be approved before we open a live account. <a href="#documents">Upload documents</a>. You can open a demo account now.</div>` : ""}
      <form id="f" class="card" style="display:grid;gap:18px" novalidate>
        <div><h3>Account type</h3><div class="choices">${(() => { const bt = kind === "live" ? (me.blocked_types || []) : [], first = (types.find(t => !bt.includes(t.id)) || {}).id; return types.map(t => { const off = bt.includes(t.id); return `<label class="choice" ${off ? 'style="opacity:.55"' : ""}><input type="radio" name="type" value="${esc(t.id)}" ${t.id === first ? "checked" : ""} ${off ? "disabled" : ""}>${t.id === types[0].id && types.length > 1 && !off ? '<span class="pill" style="--c:#B7791F;justify-self:start">Most popular</span>' : ""}<b>${esc(t.name)}</b><small>${off ? "You already have this account. Contact support to open another one." : esc(t.desc || plainDesc(t))}</small>${kind === "live" && !off ? `<span class="mono muted">Min. first deposit $${t.min_deposit}</span>` : ""}</label>`; }).join(""); })()}</div></div>
        <div class="grid2">${fld("Leverage", `<select class="in" name="leverage" id="lev"></select>`)}${fld("Account currency", `<select class="in" name="currency" id="cur"></select>`)}${kind === "demo" && api() && me.config.demo_options ? fld("Practice balance", sel("demo_balance", me.config.demo_options.balances.filter(b => b <= me.config.demo_options.max).map(b => [String(b), "$" + Number(b).toLocaleString("en-US")]), String(me.config.demo_options.balances.filter(b => b <= me.config.demo_options.max).slice(-1)[0]))) : ""}${kind === "demo" && !api() ? fld("Practice balance", sel("demo_balance", [["10000", "$10,000"], ["50000", "$50,000"], ["100000", "$100,000"]], "10000")) : ""}</div>
        <p class="muted" style="font-size:13px">Higher leverage increases both potential profit and potential loss. ${kind === "live" ? "We open your account within one business day and email you the login." : (dopt ? `Practice account: the balance is not real money and can't be withdrawn. If you don't log in or trade for ${esc(me.config.demo_release_days || 7)} days it's released and removed from your client area.` : "Practice with virtual money. Nothing you do on a demo affects real money.")}</p>
        <p class="form-err" hidden></p>
        <div class="row"><button class="btn pri" type="submit" ${blocked || !c.email_verified_at ? "disabled" : ""}>Request ${kind} account</button><a class="btn ghost" href="#accounts">Cancel</a></div>
      </form>`;
    $$("[data-k]").forEach(b => b.addEventListener("click", () => go("accounts/new" + (b.dataset.k === "demo" ? "?kind=demo" : ""))));
    const dopt = kind === "demo" && api() && me.config.demo_options;
    const upd = () => { const t = types.find(x => x.id === ($("input[name=type]:checked") || {}).value) || types[0]; const levs = (dopt ? dopt.leverages : (t.leverages || [500])).map(Number), dl = dopt && levs.includes(Number(dopt.leverage_default)) ? Number(dopt.leverage_default) : levs.includes(500) ? 500 : Math.max(...levs); $("#lev").innerHTML = levs.map(l => `<option value="${l}" ${l === dl ? "selected" : ""}>1:${l}</option>`).join(""); $("#cur").innerHTML = (t.currencies || ["USD"]).map(x => `<option>${esc(x)}</option>`).join(""); };
    $$("input[name=type]").forEach(x => x.addEventListener("change", upd)); upd();
    onSubmit($("#f"), async v => { await rpc("requestAccount", Object.assign(v, { kind })); toast("Request sent. We'll email you when it's ready"); await reload(); go("accounts"); });
  }

  VIEWS.deposit = {
    title: "Deposit",
    render(pg, r) {
      const me = S.me, accs = liveAccs(), methods = me.config.methods.filter(m => m.deposit !== false);
      rpc("track", "deposit_view").catch(() => {}); // counts toward the deposit funnel in the back office
      if (!accs.length) { pg.innerHTML = `<section class="card"><div class="empty"><b>Open a live account first</b>Your deposit goes straight into your MT5 trading account.</div><div class="row" style="justify-content:center"><a class="btn pri" href="#accounts/new">Open live account</a></div></section>`; return; }
      // Step 1 account and amount → step 2 method (what accepts this amount) → step 3 pay. Same form, fields and request as before.
      const a0 = accs.find(a => a.id === r.q.a) || accs[0];
      pg.innerHTML = `<ol class="wiz" id="wiz" aria-label="Deposit steps"></ol>
        <form id="f" class="cols" novalidate><div style="display:grid;gap:20px;min-width:0">
        <section class="card" id="s1" style="display:grid;gap:14px">
          <div><h3 style="margin:0">Which account do you want to fund?</h3><p class="muted" style="font-size:14px">The money goes to this MT5 account once it's confirmed.</p></div>
          <div class="pick" role="radiogroup" aria-label="Account">${accs.map(a => `<label><input type="radio" name="account_id" value="${esc(a.id)}" ${a.id === a0.id ? "checked" : ""}><b>${esc(a.type_name)} · ${esc(a.login)}</b><small>${a.balance_at ? "Balance " + money(a.balance, a.currency) : "MT5 " + esc(a.login)}</small></label>`).join("")}</div>
          <label for="amtIn" style="font-weight:700;font-size:14.5px;margin-top:6px">How much do you want to deposit?</label>
          <div class="amtbox"><span aria-hidden="true">$</span><input id="amtIn" name="amount" type="number" min="1" step="0.01" inputmode="decimal" placeholder="0.00"><small>USD</small></div>
          <div class="chips">${[100, 250, 500, 1000].map(v => `<button type="button" data-amt="${v}">$${v.toLocaleString("en-US")}</button>`).join("")}</div>
          <p class="ferr" id="e1" role="alert" hidden></p>
          <div class="row" style="justify-content:flex-end"><button type="button" class="btn pri" id="go2">Continue to payment method →</button></div>
        </section>
        <section class="card" id="s2" hidden style="display:grid;gap:14px">
          <div><h3 style="margin:0" id="s2h">How would you like to pay?</h3><p class="muted" style="font-size:14px">Methods that don't accept this amount are greyed out, with the reason.</p></div>
          <div class="pick" id="mList" role="radiogroup" aria-label="Payment method"></div>
          <div class="row" style="justify-content:space-between"><button type="button" class="btn" id="back1">← Change account or amount</button><button type="button" class="btn pri" id="go3" disabled>Continue →</button></div>
        </section>
        <section class="card" id="s3" hidden style="display:grid;gap:18px">
          <h3 style="margin:0" id="s3h"></h3>
          <div id="ins"></div>
          <p id="inrNote" class="note" hidden></p><div id="mfBox" hidden></div>
          <div id="proofBox">${fld("Receipt or screenshot (optional)", '<input class="in" type="file" name="proof" accept="image/*,application/pdf">')}</div>
          <div id="noteBox">${fld("Note (optional)", inp("note", "", 'placeholder="e.g. sent from my Equity Bank account"'))}</div>
          <div id="billBox" class="grid2" hidden><p class="full muted" style="font-size:13px">Billing address of the card (as on your bank statement)</p>${fld("Address", inp("address1", me.client.address || "", 'autocomplete="address-line1"'), "full")}${fld("City", inp("city", me.client.city || "", 'autocomplete="address-level2"'))}${fld("Postcode (optional)", inp("postcode", me.client.postcode || "", 'autocomplete="postal-code"'))}<p class="full note" id="fxNote" hidden></p></div>
          <p class="form-err" hidden></p>
          <div class="row" style="justify-content:space-between"><button type="button" class="btn" id="back2">← Change method</button><button class="btn pri" type="submit" id="depBtn">I've paid: notify the team</button></div>
        </section></div>
        <aside class="card sumry" id="sum" hidden><h3>Summary</h3><div id="sumRows"></div><p class="muted" style="font-size:13px;margin-top:12px">Deposits are free. Pay from an account in your own name; third-party payments are returned. We credit your MT5 account as soon as the payment is confirmed.</p></aside></form>`;
      const MF = me.config.method_fields || {}, rate = me.config.fx;
      const curM = () => methods.find(x => x.id === ($("input[name=method]:checked") || {}).value) || methods[0];
      const inrLine = () => { const m = curM(), n = $("#inrNote"), a = Number(($("[name=amount]") || {}).value) || 0; if (m.currency !== "INR") { n.hidden = true; return; } n.hidden = false;
        n.innerHTML = !rate ? "The INR rate isn't available right now. Please try again later." : a ? `You pay <b>${inr(Math.round(a * rate.deposit * 100) / 100)}</b> for ${money(a)} · 1 USD = ${inr(rate.deposit)}` : `1 USD = ${inr(rate.deposit)}. Enter the amount in USD to see what you pay in rupees.`; };
      const ins = () => { const m = curM(), fl = (MF[m.kind] || {}).deposit;
        $("#mfBox").hidden = !fl; if (fl) { $("#mfBox").innerHTML = methodFields(fl, (me.config.last_payout || {})[m.kind] || (m.kind === "offline" ? { name: me.client.first_name + " " + me.client.last_name, city: me.client.city || "" } : {})); wireFields($("#mfBox"), fl); }
        $("#noteBox").hidden = !!fl; inrLine();
        { const pl = $("#proofBox span"); if (pl) pl.textContent = m.kind === "upi" ? "Payment screenshot (required)" : "Receipt or screenshot (optional)"; }
        $("#proofBox").hidden = !!m.gateway; if (m.gateway) $("#noteBox").hidden = true; $("#billBox").hidden = m.gateway !== "cyrafa"; fx();
        if (m.kind === "upi") { const amt = Number(($("[name=amount]") || {}).value) || 0, link = m.upi_id ? `upi://pay?pa=${encodeURIComponent(m.upi_id)}&pn=${encodeURIComponent(me.config.brand || "Absel Global")}&cu=INR${amt && rate ? "&am=" + (Math.round(amt * rate.deposit * 100) / 100).toFixed(2) : ""}` : "";
          $("#ins").innerHTML = `<b>${esc(m.name)}</b>${m.upi_id ? `<div class="instr" style="margin-top:8px">Pay to UPI ID <b class="mono">${esc(m.upi_id)}</b> <button type="button" class="btn sm" id="cpUpi">Copy</button></div>` : ""}${m.qr ? `<div style="margin-top:10px"><p class="muted" style="font-size:13px;margin:0 0 6px">Scan with any UPI app, or download the QR and open it from your UPI app's "Scan from gallery".</p><img src="${esc(m.qr)}" alt="UPI QR code" style="width:200px;max-width:100%;border-radius:8px;border:1px solid var(--line);display:block"><a class="btn sm" style="margin-top:8px;display:inline-block" href="${esc(m.qr)}" download="${esc((me.config.brand || "Absel Global").replace(/[^A-Za-z0-9]+/g, "-"))}-UPI-QR.${/^data:image\/jpe?g/.test(m.qr) ? "jpg" : /^data:image\/webp/.test(m.qr) ? "webp" : "png"}">Download QR</a></div>` : ""}${link ? `<a class="btn pri block" style="margin-top:10px" href="${esc(link)}">Open my UPI app</a>` : ""}${m.instructions ? `<p class="muted" style="font-size:13px;margin-top:8px">${esc(m.instructions)}</p>` : ""}<p class="muted" style="font-size:13px">Pay from a UPI ID in your own name.</p>`;
          const cp = $("#cpUpi"); if (cp) cp.addEventListener("click", () => navigator.clipboard.writeText(m.upi_id).then(() => toast("UPI ID copied"))); return; }
        $("#depBtn").textContent = m.gateway === "cyrafa" ? "Continue to secure card payment" : m.gateway ? "Continue to payment" : "I've paid: notify the team";
        if (m.gateway === "cyrafa") { $("#ins").innerHTML = `<b>${esc(m.name)}</b><div class="note" style="margin-top:8px">You'll pay on our card partner's secure page with 3-D Secure from your bank. We never see your card number. Your account is credited after the payment is confirmed.</div><p class="muted" style="font-size:13px;margin-top:8px">Use a card in your own name. Payments from other people's cards are refunded.</p>`; return; }
        if (m.gateway) { $("#ins").innerHTML = `<b>${esc(m.name)}</b><div class="note" style="margin-top:8px">You'll get a payment address and a secure payment page for this deposit. We confirm it automatically when it arrives on the blockchain, usually within minutes. No receipt needed.</div><p class="muted" style="font-size:13px;margin-top:8px">Send exactly the amount shown, on the network shown. Sending another coin or network can lose the funds.</p>`; return; }
        $("#ins").innerHTML = `<b>${esc(m.name)}</b>${m.instructions ? `<div class="instr" style="margin-top:8px">${esc(m.instructions)}</div>` : ""}${m.link ? `<a class="btn pri block" style="margin-top:10px" href="${esc(m.link)}" target="_blank" rel="noopener">Open secure payment page</a>` : ""}<p class="muted" style="font-size:13px;margin-top:8px">Put your registered email <b>${esc(me.client.email)}</b> in the payment reference so we can match it.</p>`; };
      const card = me.config.card;
      function fx() { const n = $("#fxNote"); if (!n) return; const a = Number(($("[name=amount]") || {}).value) || 0; if (!card || card.currency === "USD" || !a) { n.hidden = true; return; } n.hidden = false; n.textContent = `Your card is charged in ${card.currency}: ${card.currency} ${(Math.round(a * card.rate * 100) / 100).toFixed(2)} for $${a.toFixed(2)} (${card.rate} ${card.currency} per $1). Your bank may add its own currency fee.`; }
      $("[name=amount]").addEventListener("input", () => { fx(); inrLine(); if (curM().kind === "upi") ins(); chipOn(); });
      // the steps
      const amtV = () => Number(($("[name=amount]") || {}).value) || 0, accV = () => accs.find(a => a.id === ($("input[name=account_id]:checked") || {}).value) || a0;
      const short = m => { const t = (m.id + " " + m.name).toLowerCase(); return m.kind === "upi" ? "UPI" : m.kind === "offline" ? "₹" : m.kind === "localbank" ? "BANK" : /usdt|crypto|btc|coin|tether/.test(t) ? "USDT" : /card|visa|master/.test(t) ? "CARD" : /bank|wire|swift/.test(t) ? "BANK" : m.name.replace(/[^A-Za-z]/g, "").slice(0, 4).toUpperCase(); };
      const why = (m, a) => m.min && a < m.min ? "Needs at least $" + m.min : m.max && a > m.max ? "Up to $" + Number(m.max).toLocaleString("en-US") + " per deposit" : "";
      const payInr = (m, a) => m.currency === "INR" && rate && a ? inr(Math.round(a * rate.deposit * 100) / 100) : "";
      let step = 1;
      function chipOn() { const a = amtV(); $$("[data-amt]").forEach(b => b.classList.toggle("on", Number(b.dataset.amt) === a)); }
      function wiz() { $("#wiz").innerHTML = ["Account & amount", "Payment method", "Pay", "Done"].map((l, i) => `<li class="${i + 1 === step ? "now" : i + 1 < step ? "done" : ""}" ${i + 1 === step ? 'aria-current="step"' : ""}><i>${i + 1 < step ? "✓" : i + 1}</i><span>${l}</span></li>`).join(""); }
      function sum() { const a = amtV(), m = step > 1 ? methods.find(x => x.id === ($("input[name=method]:checked") || {}).value) : null, ac = accV(), pi = m ? payInr(m, a) : "";
        $("#sumRows").innerHTML = `<div class="r"><span>To account</span><b>${esc(ac.type_name)} · ${esc(ac.login)}</b></div><div class="r"><span>Amount</span><b>${money(a)}</b></div><div class="r"><span>Method</span><b>${m ? esc(m.name) : "Choose one"}</b></div>${pi ? `<div class="r"><span>You pay</span><b>${pi}</b></div>` : ""}<div class="r"><span>Fee</span><b style="color:var(--up)">No fee</b></div>`; }
      function show(n) { step = n; $("#s1").hidden = n !== 1; $("#s2").hidden = n !== 2; $("#s3").hidden = n !== 3; $("#sum").hidden = n === 1; wiz(); sum(); window.scrollTo(0, 0); }
      function methodsList() { const a = amtV(), was = ($("input[name=method]:checked") || {}).value;
        $("#s2h").textContent = `How would you like to pay ${money(a)}?`;
        $("#mList").innerHTML = methods.map(m => { const off = why(m, a), pi = payInr(m, a);
          return `<label class="${off ? "off" : ""}"><input type="radio" name="method" value="${esc(m.id)}" ${off ? "disabled" : was === m.id ? "checked" : ""}><span class="mb"><span class="bd" aria-hidden="true">${esc(short(m))}</span><span><b>${esc(m.name)}</b><small style="display:block">${esc(m.eta || "")}${m.eta ? " · " : ""}Min $${m.min || 0}${m.max ? " · max $" + Number(m.max).toLocaleString("en-US") : ""}</small>${off ? `<span class="no">${off}</span>` : `<span class="ok">${pi ? "You pay " + pi + " · " : ""}No fee</span>`}</span></span></label>`; }).join("")
          + (methods.some(m => !why(m, a)) ? "" : `<div class="note warn" style="grid-column:1/-1">No payment method accepts ${money(a)}. Go back and change the amount.</div>`);
        const upd = () => { $("#go3").disabled = !$("input[name=method]:checked"); sum(); };
        $$("input[name=method]").forEach(x => x.addEventListener("change", upd)); upd(); }
      $$("[data-amt]").forEach(b => b.addEventListener("click", () => { const i = $("[name=amount]"); i.value = b.dataset.amt; i.dispatchEvent(new Event("input")); }));
      $$("input[name=account_id]").forEach(x => x.addEventListener("change", sum));
      $("#go2").addEventListener("click", () => { const a = amtV(), e = $("#e1"); if (!(a > 0)) { e.textContent = "Enter the amount you want to deposit, in USD."; e.hidden = false; $("[name=amount]").focus(); return; } e.hidden = true; methodsList(); show(2); });
      $("#go3").addEventListener("click", () => { const m = curM(), pi = payInr(m, amtV()); $("#s3h").textContent = `Pay ${pi || money(amtV())} by ${m.name}`; ins(); const b0 = $("#ins").firstElementChild; if (b0 && b0.tagName === "B") b0.remove(); show(3); });
      $("#back1").addEventListener("click", () => show(1)); $("#back2").addEventListener("click", () => { methodsList(); show(2); });
      // Enter before the last step moves on instead of sending the form early
      $("#f").addEventListener("submit", e => { if (step === 3) return; e.preventDefault(); e.stopImmediatePropagation(); if (step === 1) $("#go2").click(); else if (!$("#go3").disabled) $("#go3").click(); });
      show(1);
      onSubmit($("#f"), async (v, f) => {
        const proof = f.proof.files[0] ? await readFile(f.proof.files[0]) : null;
        const fl = (MF[curM().kind] || {}).deposit;
        const p = await rpc("deposit", { account_id: v.account_id, method: v.method, amount: v.amount, note: v.note, proof, fields: fl ? readFields($("#mfBox"), fl) : undefined, billing: { address1: v.address1, city: v.city, postcode: v.postcode } });
        if (p.gateway && p.gateway.provider === "cyrafa") {
          if (window.PORTAL_DEMO && window.PORTAL_API && window.PORTAL_API.simulateCard) return demoCheckout(p);
          if (p.gateway.payment_page) { toast("Opening the secure payment page…"); location.href = p.gateway.payment_page; } return;
        }
        if (p.gateway) { await reload(); go("history"); payModal(p); return; }
        await reload(); go("history"); modal("Deposit request sent", `<p>Reference <b class="mono">${esc(p.reference)}</b> · ${money(p.amount)} by ${esc(p.method_name)}${p.fx ? ` (${inr(p.fx.local_amount)})` : ""}.</p><p class="muted">We'll credit your account as soon as the payment arrives and email you when it's done.</p>`);
      });
    },
  };
  // Crypto payment instructions for one deposit: amount, network, address, QR and the provider's payment page
  // Demo only: stands in for the provider's hosted card page
  function demoCheckout(p) {
    const g = p.gateway || {};
    const m = modal("Secure card payment (demo)", `<p class="muted" style="font-size:13px">On abselglobal.com the client is sent to the card partner's 3-D Secure page here. Nothing is charged in this demo.</p><p><b>${esc(g.currency || "USD")} ${esc(g.target || p.amount)}</b> · ${esc(p.reference)}</p><button class="btn good block" id="cOk" type="button">Approve payment</button><button class="btn block" id="cNo" type="button" style="margin-top:8px">Decline (insufficient funds)</button>`);
    const go = async ok => { await window.PORTAL_API.simulateCard(p.id, ok); m.close(); location.hash = "#cardresult?p=" + encodeURIComponent(p.id) + "&r=" + (ok ? "success" : "cancel"); };
    $("#cOk", m.el).addEventListener("click", () => go(true)); $("#cNo", m.el).addEventListener("click", () => go(false));
  }
  function payModal(p) {
    const g = p.gateway || {};
    if (g.provider === "cyrafa") {
      if (window.PORTAL_DEMO && window.PORTAL_API && window.PORTAL_API.simulateCard && g.status === "waiting") return demoCheckout(p);
      const live = g.payment_page && (!g.expires_at || Date.parse(g.expires_at) > Date.now());
      modal("Card payment", live ? `<p>${esc(p.reference)} · ${money(p.amount)}${g.currency && g.currency !== "USD" ? ` (${esc(g.currency)} ${esc(g.target)})` : ""}</p><a class="btn pri block" href="${esc(g.payment_page)}">Continue to the secure payment page</a>` : `<p class="muted">This payment session has expired. Start a new card deposit.</p><a class="btn pri block" href="#deposit" data-x>New deposit</a>`);
      return;
    }
    if (!g.address && !g.payment_page) { modal("Payment", `<p class="muted">We're preparing the payment details. Refresh in a moment.</p>`); return; }
    const exp = g.expires_at ? Date.parse(g.expires_at) : 0;
    const m = modal(`Pay ${money(Number(g.target) || p.amount)} in ${g.currency || "crypto"}`, `<p class="muted" style="font-size:14px">Reference <b class="mono">${esc(p.reference)}</b> · to account ${esc(p.account)}</p>
      ${g.payment_page ? `<a class="btn pri block" href="${esc(g.payment_page)}" target="_blank" rel="noopener">Open the secure payment page</a><p class="muted" style="font-size:12.5px;text-align:center">or send it yourself:</p>` : ""}
      ${g.address ? `<div style="display:grid;gap:8px;justify-items:center"><div class="qr" id="payQr"></div>
        <div class="fld" style="width:100%"><span>Send exactly</span><div class="pw" style="font-size:18px">${esc(g.target || p.amount)} ${esc(g.currency || "")}</div></div>
        <div class="fld" style="width:100%"><span>To this ${esc(g.network || "")} address</span><div class="pw" style="font-size:13px;word-break:break-all" id="payAddr">${esc(g.address)}</div></div>
        <button class="btn sm" id="copyAddr" type="button">Copy address</button></div>` : ""}
      ${exp ? `<p class="note" id="payLeft"></p>` : ""}
      <p class="muted" style="font-size:13px">We confirm the payment automatically and email you when it's credited. Only send ${esc(g.currency || "the coin shown")} on the network shown.</p>
      ${window.PORTAL_DEMO && window.PORTAL_API && window.PORTAL_API.simulatePaid ? '<button class="btn good block" id="simPay" type="button">Demo: simulate the payment arriving</button>' : ""}`);
    const sp = $("#simPay", m.el); if (sp) sp.addEventListener("click", async () => { await window.PORTAL_API.simulatePaid(p.id); m.close(); toast("Payment received. Operations credits MT5 next"); await reload(); });
    if (g.address) loadQr().then(ok => { const el = $("#payQr", m.el); if (ok && el) new window.QRCode(el, { text: g.address, width: 160, height: 160 }); else if (el) el.hidden = true; });
    const cp = $("#copyAddr", m.el); if (cp) cp.addEventListener("click", () => { try { navigator.clipboard.writeText(g.address).then(() => toast("Address copied")); } catch (e) { toast("Copy the address by hand"); } });
    if (exp) { const tick = () => { const el = $("#payLeft", m.el); if (!el) return; const left = exp - Date.now(); el.textContent = left > 0 ? `This payment address is reserved for ${Math.floor(left / 60000)} min ${Math.floor(left / 1000) % 60} s.` : "Time is up. If you haven't paid, close this and start a new deposit."; if (left > 0) setTimeout(tick, 1000); }; tick(); }
  }
  // Back from the card payment page. The redirect is only a hint; the provider's notification confirms the payment.
  VIEWS.cardresult = {
    title: "Card payment",
    async render(pg, r) {
      const id = r.q.p, ok = r.q.r === "success";
      if (id) { try { await rpc("gatewayReturn", id, ok ? "success" : "cancel"); } catch (e) {} }
      pg.innerHTML = `<section class="card" style="max-width:560px"><div id="cr" class="empty"><b>${ok ? "Checking your payment…" : "Payment not completed"}</b>${ok ? "This usually takes a few seconds." : "Your card wasn't charged. You can try again or choose another method."}</div><div class="row" style="justify-content:center"><a class="btn" href="#history">Transactions</a>${ok ? "" : '<a class="btn pri" href="#deposit">Try again</a>'}</div></section>`;
      if (!ok || !id) return;
      for (let i = 0; i < 20; i++) {
        await new Promise(res => setTimeout(res, 3000));
        if (parse().path !== "cardresult" || !$("#cr")) return;
        let p; try { p = (await rpc("history", { type: "deposit" })).find(x => x.id === id); } catch (e) { continue; }
        if (!p) return;
        if (["paid", "completed"].includes(p.status)) { $("#cr").innerHTML = `<b style="color:var(--up)">Payment received</b>${money(Number(p.gateway && p.gateway.paid) || p.amount)} is being credited to account ${esc(p.account)}. We'll email you when it's done.`; S.me = null; return; }
        if (p.status === "cancelled") { $("#cr").innerHTML = `<b>Payment not completed</b>${esc(p.reject_reason || "")}`; return; }
      }
      $("#cr").innerHTML = "<b>Still confirming</b>Your bank's confirmation hasn't reached us yet. We'll update your transactions as soon as it does; there's no need to pay again.";
    },
  };
  VIEWS.withdraw = {
    title: "Withdraw",
    render(pg, r) {
      const me = S.me, accs = liveAccs(), methods = me.config.methods.filter(m => m.withdraw !== false);
      if (me.client.kyc.status !== "approved") { pg.innerHTML = `<section class="card"><div class="empty"><b>Verify your documents first</b>For your security, withdrawals are available once your ID and address are approved.</div><div class="row" style="justify-content:center"><a class="btn pri" href="#documents">Upload documents</a></div></section>`; return; }
      if (!accs.length) { pg.innerHTML = `<section class="card"><div class="empty"><b>No live account</b></div></section>`; return; }
      const ph = { bank: "Account holder name, bank name, IBAN or account number, SWIFT", crypto: "Your USDT (TRC20) wallet address", ewallet: "The email of your e-wallet account", card: "Last 4 digits of the card you deposited with", other: "Where should we send the money?" };
      pg.innerHTML = `<form id="f" class="cols" novalidate><section class="card" style="display:grid;gap:18px">
          ${fld("From account", sel("account_id", accs.map(a => [a.id, accLabel(a)]), r.q.a || accs[0].id, 'id="wa"'))}
          <div><h3>Send to</h3><div class="choices">${methods.map((m, i) => `<label class="choice"><input type="radio" name="method" value="${esc(m.id)}" data-kind="${esc(m.kind)}" ${i === 0 ? "checked" : ""}><b>${esc(m.name)}</b><small>${esc(m.eta || "")}</small></label>`).join("")}</div></div>
          ${fld("Amount (USD)", inp("amount", "", 'type="number" min="1" step="0.01" inputmode="decimal"'))}
          <p id="inrNote" class="note" hidden></p><div id="mfBox" hidden></div>
          <div id="detBox">${fld("Payment details", '<textarea class="in" name="details" id="wd"></textarea>')}</div>
          <p class="form-err" hidden></p><button class="btn pri" type="submit">Request withdrawal</button>
        </section><aside class="card" style="display:grid;gap:10px"><h3>Before you withdraw</h3><p id="avail" class="note"></p><p class="muted" style="font-size:13.5px">Withdrawals go back to the method you deposited with, in your own name. Make sure the money isn't needed as margin for open trades. We process requests on business days and email you the reference when it's sent.</p></aside></form>`;
      const MF = me.config.method_fields || {}, rate = me.config.fx, curM = () => methods.find(x => x.id === ($("input[name=method]:checked") || {}).value) || methods[0];
      const inrLine = () => { const m = curM(), n = $("#inrNote"), a = Number(($("[name=amount]") || {}).value) || 0; if (m.currency !== "INR") { n.hidden = true; return; } n.hidden = false;
        n.innerHTML = !rate ? "The INR rate isn't available right now. Please try again later." : a ? `You receive about <b>${inr(Math.round(a * rate.withdraw * 100) / 100)}</b> for ${money(a)} · 1 USD = ${inr(rate.withdraw)}` : `1 USD = ${inr(rate.withdraw)}. Enter the amount in USD to see what you receive in rupees.`; };
      let lastKind = null;
      const upd = () => { const kind = ($("input[name=method]:checked") || {}).dataset.kind; $("#wd").placeholder = ph[kind] || ph.other;
        const fl = (MF[kind] || {}).withdraw; $("#mfBox").hidden = !fl; $("#detBox").hidden = !!fl;
        if (fl && lastKind !== kind) { $("#mfBox").innerHTML = methodFields(fl, (me.config.last_payout || {})[kind] || (kind === "offline" ? { name: me.client.first_name + " " + me.client.last_name, city: me.client.city || "" } : kind === "localbank" ? { account_name: me.client.first_name + " " + me.client.last_name } : {})); wireFields($("#mfBox"), fl); }
        lastKind = kind; inrLine(); const a = accs.find(x => x.id === $("#wa").value); $("#avail").innerHTML = a && a.balance_at ? `Balance on ${esc(a.login)}: <b>${money(a.balance)}</b> (updated ${fDT(a.balance_at)}). Requests in progress are held from this.` : "Check your free margin in MT5 before you request."; };
      $$("input[name=method]").forEach(x => x.addEventListener("change", upd)); $("#wa").addEventListener("change", upd); $("[name=amount]").addEventListener("input", inrLine); upd();
      onSubmit($("#f"), async v => { const fl = (MF[curM().kind] || {}).withdraw; const p = await rpc("withdraw", fl ? { account_id: v.account_id, method: v.method, amount: v.amount, note: v.note, fields: readFields($("#mfBox"), fl) } : v); await reload(); go("history"); modal("Withdrawal requested", `<p>Reference <b class="mono">${esc(p.reference)}</b> · ${money(p.amount)}.</p><p class="muted">Our team checks it and sends the payment. You'll get an email with the payment reference.</p>`); });
    },
  };
  VIEWS.transfer = {
    title: "Transfer between accounts",
    render(pg) {
      const accs = liveAccs();
      if (accs.length < 2) { pg.innerHTML = `<section class="card"><div class="empty"><b>You need two live accounts</b>Open another account to move money between them.</div><div class="row" style="justify-content:center"><a class="btn pri" href="#accounts/new">Open account</a></div></section>`; return; }
      pg.innerHTML = `<form id="f" class="card" style="display:grid;gap:16px;max-width:560px" novalidate>${fld("From", sel("account_id", accs.map(a => [a.id, accLabel(a)]), accs[0].id))}${fld("To", sel("to_account_id", accs.map(a => [a.id, accLabel(a)]), accs[1].id))}${fld("Amount (USD)", inp("amount", "", 'type="number" min="1" step="0.01"'))}<p class="form-err" hidden></p><button class="btn pri" type="submit">Request transfer</button></form>`;
      onSubmit($("#f"), async v => { const p = await rpc("transfer", v); await reload(); go("history"); toast("Transfer " + p.reference + " requested"); });
    },
  };
  VIEWS.history = {
    title: "Transactions",
    async render(pg, r) {
      const type = r.q.type || "", rows = await rpc("history", { type });
      pg.innerHTML = `<div class="seg">${[["", "All"], ["deposit", "Deposits"], ["withdrawal", "Withdrawals"], ["transfer", "Transfers"]].map(([k, l]) => `<button data-t="${k}" class="${type === k ? "on" : ""}">${l}</button>`).join("")}</div>
        <section class="card" style="padding:0"><div class="scroll"><table class="t"><thead><tr><th>Date</th><th>Type</th><th>Account</th><th>Method</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>
        ${rows.map(p => `<tr><td>${fDT(p.created_at)}<small class="mono">${esc(p.reference)}</small></td><td>${TYPE[p.type]}</td><td class="mono">${esc(p.account)}${p.to_account ? " → " + esc(p.to_account) : ""}</td><td>${esc(p.method_name || "—")}</td><td class="amt ${p.type === "deposit" ? "pos" : ""}">${money(p.amount)}${p.amount_requested && p.amount_requested !== p.amount ? `<small>requested ${money(p.amount_requested)}</small>` : ""}</td><td>${pill(p.status)}${p.status === "rejected" ? `<small>${esc(p.reject_reason)}</small>` : p.status === "completed" && p.completed_at ? `<small>${fDT(p.completed_at)}</small>` : ""}</td><td style="white-space:nowrap">${p.gateway && p.status === "pending" && ["waiting", "partial"].includes(p.gateway.status) ? `<button class="btn sm pri" data-pay="${esc(p.id)}">Pay</button> ` : ""}${p.status === "pending" && !(p.gateway && Number(p.gateway.paid) > 0) ? `<button class="btn sm" data-cancel="${esc(p.id)}">Cancel</button>` : ""}</td></tr>`).join("")}
        </tbody></table></div>${rows.length ? "" : '<div class="empty"><b>No transactions</b></div>'}</section>`;
      $$("[data-t]").forEach(b => b.addEventListener("click", () => go("history" + (b.dataset.t ? "?type=" + b.dataset.t : ""))));
      $$("[data-cancel]").forEach(b => b.addEventListener("click", async () => { try { await rpc("cancel", b.dataset.cancel); toast("Cancelled"); await reload(); } catch (e) { toast(e.message); } }));
      $$("[data-pay]").forEach(b => b.addEventListener("click", () => payModal(rows.find(x => x.id === b.dataset.pay))));
    },
  };
  /* ------------------------------------------------------------- Partner (IB) section: the same login, clients shown masked */
  function partnerCard(me) {
    const ib = me.ib || {};
    if (ib.status === "approved" || ib.status === "suspended") return `<section class="card"><h3>Partner ${ib.code ? `<span class="pill mono" style="--c:var(--cta)">${esc(ib.code)}</span>` : ""}</h3><p class="muted" style="font-size:14px">Your links, referred clients, commission and payouts.</p><div class="row" style="margin-top:10px"><a class="btn sm pri" href="#partner">Open Partner</a><a class="btn sm" href="#partner/links">My links</a></div></section>`;
    if (ib.status === "applied") return `<section class="card"><h3>Partner application</h3><p class="muted" style="font-size:14px">We're reviewing your application. <a href="#partner">See the status</a></p></section>`;
    if (ib.status === "none" || ib.status === "rejected") return `<section class="card"><h3>Become a partner</h3><p class="muted" style="font-size:14px">Introduce traders to Absel Global and earn commission on every lot they trade.${ib.can_apply === false && ib.status === "none" ? " Your documents need to be verified first." : ""}</p><div class="row" style="margin-top:10px"><a class="btn sm pri" href="#partner">${ib.status === "rejected" ? "Apply again" : "Apply"}</a></div></section>`;
    return "";
  }
  const PSTAGE = { signed_up: ["Signed up", "var(--muted)"], kyc: ["Verified", "var(--warn)"], funded: ["Funded", "var(--cta)"], trading: ["Trading", "var(--up)"] };
  const GRP = { forex: "Forex", metals: "Metals", indices: "Indices", energy: "Energy", crypto: "Crypto", other: "Other", cpa: "CPA (first deposit)", adjustment: "Adjustment" };
  const LST = { pending: ["Pending review", "var(--warn)"], held: ["On hold", "var(--down)"], approved: ["Approved", "var(--cta)"], paid: ["Paid", "var(--up)"] };
  const lpill = s => { const [l, c] = LST[s] || [s, "var(--muted)"]; return `<span class="pill" style="--c:${c}">${esc(l)}</span>`; };
  const ymd = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const PRANGE = { month: ["This month", () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), ymd(d)]; }], last: ["Last month", () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), ymd(new Date(d.getFullYear(), d.getMonth(), 0))]; }], d90: ["90 days", () => { const d = new Date(); return [ymd(new Date(d.getTime() - 89 * 864e5)), ymd(d)]; }] };
  function copyText(t) { (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast("Copied"), () => { const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast("Copied"); } catch (e) { toast(t); } ta.remove(); }); }
  function downloadCsv(name, cols, rows) { const q = v => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }; const blob = new Blob([[cols].concat(rows).map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name + ".csv"; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
  VIEWS.partner = {
    title: "Partner",
    async render(pg, r) {
      const d = await rpc("ibMe"), p = d.partner, tab = r.path.split("/")[1] || "overview";
      if (!p || p.status === "rejected" || p.status === "applied") return partnerApply(pg, d);
      const tabs = [["overview", "Overview"], ["links", "Links"], ["clients", "Clients"]].concat(p.can_recruit || tab === "subs" ? [["subs", "Sub-IBs"]] : []).concat(p.plan && p.plan.by_type ? [["rebates", "My rebates"]] : []).concat([["commissions", "Commissions"], ["payouts", "Payouts"], ["materials", "Materials"], ["agreement", "Agreement"]]);
      pg.innerHTML = `${p.status === "suspended" ? '<div class="note warn">Your partner account is suspended: new clients and new commission aren\'t added. Approved commission can still be paid. Contact your partner manager.</div>' : ""}
        <div class="seg" role="tablist">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div>${calcLine(p)}<div id="ptab" style="display:grid;grid-template-columns:minmax(0,1fr);gap:20px"><div class="loading">Loading…</div></div>`;
      $$("[data-tab]", pg).forEach(b => b.addEventListener("click", () => go("partner/" + b.dataset.tab + (r.q.range ? "?range=" + r.q.range : ""))));
      const box = $("#ptab", pg);
      try { await (PTABS[tab] || PTABS.overview)(box, d, r); } catch (e) { box.innerHTML = `<div class="note warn">${esc(e.message)}</div>`; }
    },
  };
  const rangeSeg = (r, tab) => { const k = PRANGE[r.q.range] ? r.q.range : "month"; return [k, `<div class="seg">${Object.entries(PRANGE).map(([key, [l]]) => `<button data-range="${key}" class="${k === key ? "on" : ""}" data-tabname="${tab}">${l}</button>`).join("")}</div>`]; };
  const wireRange = box => $$("[data-range]", box).forEach(b => b.addEventListener("click", () => go("partner/" + b.dataset.tabname + "?range=" + b.dataset.range)));
  // when commission is worked out (daily at 03:00 India time by default), and when it last was
  const istAt = iso => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  function calcLine(p) { const c = p.plan && p.plan.calc; if (!c) return "";
    const [h, m] = c.time_ist.split(":").map(Number), t = `${(h % 12) || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
    return `<p class="muted" style="font-size:13.5px;margin:-6px 0 0">${c.mode === "live" ? "Commission is added as your clients' trades close." : `Commission is worked out every day at <b>${t} India time</b>, after the market closes.`}${c.last_at ? ` Last updated ${istAt(c.last_at)} IST.` : ""}</p>`; }
  const PTABS = {
    // what the IB earns per lot, per account type (plans built on MT5 groups); group names and limits stay with staff
    rebates(box, d) {
      const pl = d.partner.plan, SG = [["forex", "Forex"], ["metals", "Metals"], ["indices", "Indices"], ["energy", "Energy"], ["crypto", "Crypto"]];
      const tbl = (head, key) => `<section class="card"><div class="scroll"><table class="t"><thead><tr><th>${head}</th>${SG.map(([, l]) => `<th style="text-align:right">${l}</th>`).join("")}</tr></thead><tbody>${pl.by_type.map(t => `<tr><td><b>${esc(t.type_name)}</b></td>${SG.map(([k]) => `<td class="amt" style="text-align:right">${money(t[key][k] || 0)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`;
      box.innerHTML = `<div><h3 style="font-size:20px">My rebates</h3><p class="muted" style="font-size:14px">Plan <b>${esc(pl.name)}</b>${pl.own_rates ? " with rates agreed for you" : ""} · paid per lot your clients trade, in USD. Your clients can open ${esc(pl.by_type.map(t => t.type_name).join(", "))} accounts.</p></div>
        ${tbl("On your clients' trades", "rates")}
        ${d.partner.can_recruit || pl.by_type.some(t => Object.values(t.override).some(Number)) ? tbl("On your sub-IBs' clients (your override)", "override") : ""}
        ${pl.not_in_plan ? `<div class="note warn">${pl.not_in_plan} account${pl.not_in_plan === 1 ? " of your clients isn't" : "s of your clients aren't"} on your plan's account types (opened before they joined you, for example), so ${pl.not_in_plan === 1 ? "it earns" : "they earn"} no rebate.</div>` : ""}`;
    },
    async overview(box, d, r) {
      const [k, seg] = rangeSeg(r, "overview"), [from, to] = PRANGE[k][1](), s = await rpc("ibDashboard", { from, to }), b = s.balance, max = Math.max(1, ...s.daily.map(x => x.commission));
      box.innerHTML = `${seg}
        <div class="kpis"><div class="kpi"><span>Link clicks</span><b>${s.clicks}</b></div><div class="kpi"><span>Sign-ups</span><b>${s.signups}</b><small>${s.kyc_approved} verified</small></div><div class="kpi"><span>First deposits</span><b>${s.ftd}</b><small>net deposits ${money(s.net_deposits)}</small></div><div class="kpi"><span>Lots traded</span><b>${s.lots}</b></div></div>
        <div class="kpis"><div class="kpi"><span>Commission pending</span><b>${money(s.commission.pending)}</b><small>waiting for approval</small></div><div class="kpi"><span>Approved</span><b>${money(s.commission.approved)}</b></div><div class="kpi"><span>Paid</span><b>${money(s.commission.paid)}</b></div><div class="kpi"><span>Available to withdraw</span><b>${money(b.available)}</b><small><a href="#partner/payouts">Request a payout</a></small></div></div>
        <section class="card"><h3>Commission per day</h3><div style="display:flex;align-items:flex-end;gap:2px;height:120px;margin-top:10px" role="img" aria-label="Commission per day">${s.daily.map(x => `<div title="${esc(x.day)}: ${money(x.commission)} · ${x.clicks} clicks · ${x.signups} sign-ups" style="flex:1;min-width:2px;background:var(--cta);opacity:${x.commission ? 1 : .15};height:${Math.max(2, Math.round(x.commission / max * 116))}px;border-radius:2px 2px 0 0"></div>`).join("")}</div><p class="muted" style="font-size:12px;margin-top:6px">${esc(s.range.from)} – ${esc(s.range.to)}</p></section>`;
      wireRange(box);
    },
    links(box, d) {
      const p = d.partner, L = p.links || {};
      box.innerHTML = `<section class="card"><h3>Your partner code <span class="pill mono" style="--c:var(--cta)">${esc(p.code)}</span></h3><p class="muted" style="font-size:14px">The link opens our one-page sign-up: your client confirms a code, picks the account, sends an ID photo and gets the MT5 login in minutes. People who open it (or type the code when they register) are linked to you for good.</p>
          <div class="row" style="margin-top:12px;flex-wrap:wrap"><input class="in mono" readonly value="${esc(L.main)}" style="flex:1;min-width:0"><button class="btn pri" data-copy="${esc(L.main)}">Copy link</button><button class="btn" data-copy="${esc(p.code)}">Copy code</button></div>
          <div class="qr" id="ibQr" style="margin-top:14px"></div></section>
        <section class="card"><h3>Campaign links</h3><p class="muted" style="font-size:14px">Add a campaign name to see which channel brings clients (for example telegram, youtube or march-webinar).</p>
          <div class="row" style="margin-top:12px;flex-wrap:wrap">${inp("camp", "", 'placeholder="campaign name" id="camp" maxlength="40" style="flex:1;min-width:0"')}<button class="btn" id="campGo">Copy campaign link</button></div><p class="mono muted" id="campOut" style="font-size:12.5px;margin-top:8px;overflow-wrap:anywhere"></p></section>
        ${L.recruit ? `<section class="card"><h3>Recruit sub-partners</h3><p class="muted" style="font-size:14px">Partners who apply through this link join your team. You earn an override on their clients' trading.</p><div class="row" style="margin-top:12px;flex-wrap:wrap"><input class="in mono" readonly value="${esc(L.recruit)}" style="flex:1;min-width:0"><button class="btn" data-copy="${esc(L.recruit)}">Copy</button></div></section>` : ""}`;
      $$("[data-copy]", box).forEach(b => b.addEventListener("click", () => copyText(b.dataset.copy)));
      const campLink = () => { const c = $("#camp", box).value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40); return c ? L.base + "/" + c : ""; };
      $("#camp", box).addEventListener("input", () => { $("#campOut", box).textContent = campLink(); });
      $("#campGo", box).addEventListener("click", () => { const l = campLink(); if (!l) return toast("Type a campaign name first"); copyText(l); });
      loadQr().then(ok => { const el = $("#ibQr", box); if (ok && el) new window.QRCode(el, { text: L.main, width: 150, height: 150 }); else if (el) el.hidden = true; });
    },
    async clients(box, d, r) {
      const [k, seg] = rangeSeg(r, "clients"), [from, to] = PRANGE[k][1](), rows = await rpc("ibClients", { from, to });
      box.innerHTML = `${seg}<section class="card" style="padding:0"><div class="scroll"><table class="t"><thead><tr><th>Client</th><th>Country</th><th>Status</th><th>Account</th><th>Deposits</th><th>Lots</th><th>Commission</th></tr></thead><tbody>
        ${rows.map(x => { const [l, c] = PSTAGE[x.status] || [x.status, "var(--muted)"]; return `<tr><td><b>${esc(x.name)}</b><small>since ${esc(fDate(x.signed_up))}</small></td><td>${esc(x.country)}</td><td><span class="pill" style="--c:${c}">${esc(l)}</span></td><td>${esc(x.account_type || "—")}</td><td class="amt">${money(x.deposits)}</td><td>${x.lots}</td><td class="amt pos">${money(x.commission)}</td></tr>`; }).join("")}
        </tbody></table></div>${rows.length ? "" : '<div class="empty"><b>No clients yet</b>Share your link to get started.</div>'}</section><p class="muted" style="font-size:12.5px">For your clients' privacy you see their first name and initial only. Lots and commission are for the period selected.</p>`;
      wireRange(box);
    },
    async subs(box, d, r) {
      const [k, seg] = rangeSeg(r, "subs"), [from, to] = PRANGE[k][1](), rows = await rpc("ibSubs", { from, to });
      box.innerHTML = `${seg}<section class="card" style="padding:0"><div class="scroll"><table class="t"><thead><tr><th>Sub-partner</th><th>Status</th><th>Clients</th><th>Lots</th><th>Your override</th></tr></thead><tbody>${rows.map(x => `<tr><td class="mono"><b>${esc(x.code || "—")}</b></td><td>${esc(x.status)}</td><td>${x.clients}</td><td>${x.lots}</td><td class="amt pos">${money(x.override)}</td></tr>`).join("")}</tbody></table></div>${rows.length ? "" : '<div class="empty"><b>No sub-partners yet</b>Share your recruitment link from Links.</div>'}</section>`;
      wireRange(box);
    },
    async commissions(box, d, r) {
      const st = await rpc("ibCommissions", { period: r.q.period || "" }), t = st.totals;
      box.innerHTML = `<div class="row" style="flex-wrap:wrap">${sel("period", st.periods.map(x => [x, x]), st.period, 'id="per" aria-label="Month" style="width:auto"')}<span class="sp"></span><button class="btn sm" id="csv">Export CSV</button></div>
        <div class="kpis"><div class="kpi"><span>Pending review</span><b>${money(t.pending)}</b></div><div class="kpi"><span>On hold</span><b>${money(t.held)}</b></div><div class="kpi"><span>Approved</span><b>${money(t.approved)}</b></div><div class="kpi"><span>Paid</span><b>${money(t.paid)}</b></div></div>
        <section class="card" style="padding:0"><div class="scroll"><table class="t"><thead><tr><th>Client</th><th>Group</th><th>Level</th><th>Lots</th><th>Amount</th><th>Status</th></tr></thead><tbody>
        ${st.rows.map(x => `<tr><td><b>${esc(x.client)}</b></td><td>${esc(GRP[x.group] || x.group)}</td><td>${x.level === 2 ? "Override" : "Direct"}</td><td>${x.lots || "—"}</td><td class="amt ${x.amount >= 0 ? "pos" : ""}">${money(x.amount)}</td><td>${lpill(x.status)}${x.reason ? `<small>${esc(x.reason)}</small>` : ""}</td></tr>`).join("")}
        </tbody></table></div>${st.rows.length ? "" : '<div class="empty">No commission in this month yet.</div>'}</section>
        <p class="muted" style="font-size:12.5px">Commission is calculated on closed trades. It is worked out every day at 3:00 AM India time and the partnerships team can approve it straight away; approved commission can be paid out.</p>`;
      $("#per", box).addEventListener("change", e => go("partner/commissions?period=" + e.target.value));
      $("#csv", box).addEventListener("click", () => downloadCsv("absel-partner-commission-" + st.period, ["Month", "Client", "Group", "Level", "Lots", "Amount (USD)", "Status", "Reason"], st.rows.map(x => [st.period, x.client, GRP[x.group] || x.group, x.level === 2 ? "Override" : "Direct", x.lots, x.amount, (LST[x.status] || [x.status])[0], x.reason])));
    },
    async payouts(box, d) {
      const rows = await rpc("ibPayouts"), b = d.balance, can = b.available >= d.payout_min, accs = liveAccs();
      box.innerHTML = `<div class="kpis"><div class="kpi"><span>Available to withdraw</span><b>${money(b.available)}</b><small>minimum ${money(d.payout_min)}</small></div><div class="kpi"><span>Pending review</span><b>${money(b.pending)}</b></div><div class="kpi"><span>In a payout request</span><b>${money(b.in_payout)}</b></div><div class="kpi"><span>Paid so far</span><b>${money(b.paid)}</b></div></div>
        <section class="card"><h3>Request a payout</h3>${can ? `<form id="pf" class="grid2" novalidate>${fld("Pay to", sel("method", [["mt5", "My MT5 account"], ["bank", "Bank transfer"], ["usdt", "USDT"]], (d.partner.payout || {}).method || "mt5", 'id="pm"'), "full")}
          <div class="full" id="pmA">${fld("MT5 account", sel("account_id", accs.map(a => [a.id, accLabel(a)]), (d.partner.payout || {}).account_id))}</div>
          <div class="full" id="pmD" hidden>${fld("Bank details or USDT address (with network)", '<textarea class="in" name="details" rows="3"></textarea>')}</div>
          <p class="muted full" style="font-size:13px">You'll receive ${money(b.available)}: all approved commission. It's checked and approved by our team before it's sent.</p><p class="form-err full" hidden></p><button class="btn pri full" type="submit">Request ${money(b.available)}</button></form>` : `<p class="muted" style="font-size:14px">You can request a payout once at least ${money(d.payout_min)} of commission is approved.</p>`}</section>
        <section class="card"><h3>Payout history</h3>${rows.length ? `<div class="list">${rows.map(p => `<div class="li"><div><b>${money(p.amount)}</b> · ${esc(p.method_name)}<small class="muted" style="display:block">${fDT(p.created_at)} · ${esc(p.reference)}${p.reject_reason ? " · " + esc(p.reject_reason) : ""}</small></div>${pill(p.status)}</div>`).join("")}</div>` : '<div class="empty">No payouts yet.</div>'}</section>`;
      const f = $("#pf", box); if (!f) return;
      const sync = () => { const m = $("#pm", box).value; $("#pmA", box).hidden = m !== "mt5"; $("#pmD", box).hidden = m === "mt5"; }; $("#pm", box).addEventListener("change", sync); sync();
      if (!accs.length) $("#pmA", box).insertAdjacentHTML("beforeend", '<small class="muted">You need an open live account to be paid to MT5.</small>');
      onSubmit(f, async v => { const p = await rpc("ibPayout", v); toast("Payout of " + money(p.amount) + " requested"); go("partner/payouts"); render(); });
    },
    async materials(box, d) {
      const rows = await rpc("ibMaterials"), L = d.partner.links || {};
      box.innerHTML = `<section class="card"><h3>Banners and logos</h3>${rows.length ? `<div class="list">${rows.map(z => `<div class="li"><div><b>${esc(z.name)}</b><small class="muted" style="display:block">${esc(z.note || z.type)} · ${Math.round(z.size / 1024)} KB</small></div><div class="row"><button class="btn sm" data-dl="${esc(z.id)}">Download</button><button class="btn sm" data-copy="${esc(L.main)}">Copy link with my code</button></div></div>`).join("")}</div>` : '<div class="empty">No materials yet. Our team adds banners here.</div>'}</section>`;
      $$("[data-copy]", box).forEach(b => b.addEventListener("click", () => copyText(b.dataset.copy)));
      $$("[data-dl]", box).forEach(b => b.addEventListener("click", async () => { try { const f = await rpc("ibMaterialFile", b.dataset.dl), a = document.createElement("a"); a.href = f.data; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); } catch (e) { toast(e.message); } }));
    },
    agreement(box, d) {
      const a = d.partner.agreement || {};
      box.innerHTML = `<section class="card"><h3>Partner agreement</h3><p class="muted" style="font-size:14px">You accepted version ${esc(a.version || "?")} on ${esc(fDT(a.accepted_at))}.${d.agreement.version !== a.version ? ` The current version is ${esc(d.agreement.version)}.` : ""}</p><div class="note" style="white-space:pre-wrap;font-size:13.5px;margin-top:10px;max-height:420px;overflow:auto">${esc(d.agreement.text)}</div></section>`;
    },
  };
  function partnerApply(pg, d) {
    const p = d.partner;
    if (p && p.status === "applied") {
      const needDocs = p.kind === "company" && p.compliance !== "approved";
      pg.innerHTML = `<section class="card"><h3>Application received</h3><p class="muted" style="font-size:14px">Thank you. Our partnerships team reviews applications within 2 business days and emails you the decision.</p></section>
        ${needDocs ? `<section class="card"><h3>Company documents</h3><p class="muted" style="font-size:14px">Upload your company documents so compliance can review them.</p><div class="list" style="margin-top:10px">${d.doc_kinds.map(k => { const have = (p.docs || []).filter(x => x.kind === k.id); return `<div class="li"><div><b>${esc(k.label)}</b><small class="muted" style="display:block">${have.length ? have.map(x => esc(x.name) + " · " + esc(x.status)).join(", ") : "Not uploaded"}</small></div><label class="btn sm">Upload<input type="file" accept="image/*,application/pdf" data-kind="${esc(k.id)}" hidden></label></div>`; }).join("")}</div></section>` : ""}`;
      $$("[data-kind]", pg).forEach(i => i.addEventListener("change", async () => { try { const f = await readFile(i.files[0]); if (!f) return; await rpc("uploadKyc", { kind: i.dataset.kind, name: f.name, data: f.data }); toast("Uploaded"); render(); } catch (e) { toast(e.message); uploadProblem(i.dataset.kind, i.files[0], e); i.value = ""; } }));
      return;
    }
    if (!(S.me.client.kyc.status === "approved")) { pg.innerHTML = `<section class="card"><h3>Become a partner</h3><p class="muted" style="font-size:14px">Before you can apply, your own documents must be verified.</p><a class="btn pri" href="#documents" style="margin-top:12px">Upload documents</a></section>`; return; }
    pg.innerHTML = `${p && p.status === "rejected" ? `<div class="note warn"><b>Your last application wasn't approved:</b> ${esc(p.reject_reason)}. You can apply again.</div>` : ""}
      <section class="card"><h3>Become an Absel Global partner</h3><p class="muted" style="font-size:14px">Introduce traders and earn commission on every lot they trade, with monthly payouts to your MT5 account, bank or USDT.</p>
      <form id="af" class="grid2" novalidate style="margin-top:14px">
        ${fld("I'm applying as", sel("kind", [["individual", "An individual"], ["company", "A company"]], "individual", 'id="ak"'), "full")}
        <div class="full grid2" id="aco" hidden>${fld("Company name", inp("company_name", ""))}${fld("Registration number", inp("reg_no", ""))}${fld("Country of registration", inp("company_country", ""), "full")}</div>
        ${fld("How will you find clients?", '<textarea class="in" name="promotion" rows="3" placeholder="e.g. Telegram group of 4,000 traders, YouTube channel, trading school"></textarea>', "full")}
        ${fld("Clients you expect per month", inp("expected_clients", "", 'type="number" min="0" inputmode="numeric"'))}${fld("Website or social page (optional)", inp("website", ""))}
        <div class="full"><b style="font-size:14px">Partner agreement (version ${esc(d.agreement.version)})</b><div class="note" style="white-space:pre-wrap;font-size:13px;max-height:200px;overflow:auto;margin-top:6px">${esc(d.agreement.text)}</div></div>
        <label class="check full"><input type="checkbox" name="accept"><span>I have read and accept the partner agreement.</span></label>
        <p class="form-err full" hidden></p><button class="btn pri full" type="submit">Send application</button></form></section>`;
    const sync = () => { $("#aco", pg).hidden = $("#ak", pg).value !== "company"; }; $("#ak", pg).addEventListener("change", sync);
    onSubmit($("#af", pg), async v => {
      await rpc("ibApply", { kind: v.kind, company: { name: v.company_name, reg_no: v.reg_no, country: v.company_country }, promotion: v.promotion, expected_clients: v.expected_clients, website: v.website, accept: v.accept, via: ibCode() });
      toast("Application sent"); S.me = await rpc("me"); render();
    });
  }

  /* Documents: a 3-step checklist (ID, proof of address, selfie) with progress, "Saved" per file, clear errors,
     and an explicit "Submit for review" (Jan 2027 redesign). Uploads are held until the client submits. */
  const DOC_CSS = `.kv{display:grid;gap:12px;max-width:640px}.kv-head{background:var(--brand);color:#fff;border-radius:14px;padding:18px 20px;display:grid;gap:10px}
    .kv-head h3{margin:0;font-size:18px;color:#fff}.kv-prog{display:flex;justify-content:space-between;font-size:13px;color:#C9D2E6}.kv-bar{height:8px;border-radius:4px;background:rgba(255,255,255,.18)}.kv-bar i{display:block;height:8px;border-radius:4px;background:#E8B04B;transition:width .3s}
    .kv-step{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:16px;display:grid;gap:12px}.kv-step.cur{border:2px solid var(--fg)}.kv-step.ok{border-color:color-mix(in srgb,var(--up) 45%,var(--line))}.kv-step.bad{border:2px solid var(--down)}
    .kv-top{display:flex;gap:12px;align-items:flex-start}.kv-num{width:32px;height:32px;border-radius:16px;background:var(--navy-soft);color:var(--muted);font-weight:800;font-size:14px;display:flex;align-items:center;justify-content:center;flex:none}
    .kv-step.cur .kv-num{background:var(--fg);color:var(--surface)}.kv-step.ok .kv-num{background:var(--up);color:#fff}.kv-t{font-weight:700;font-size:16px}.kv-d{font-size:13px;color:var(--muted);line-height:1.45;margin-top:2px}
    .kv-btns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.kv-btns .btn{min-height:48px;font-size:15px}.kv-saved{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.kv-saved b{color:var(--up);font-size:13.5px}.kv-saved span{font-size:13px;color:var(--muted);flex:1;min-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .kv-up{border-radius:12px;background:var(--bg);padding:12px;display:grid;gap:8px;font-size:13px}.kv-up .kv-bar{background:var(--line)}.kv-up .kv-bar i{background:#2E6BD8;width:35%;animation:kvmove 1.2s ease-in-out infinite alternate}@keyframes kvmove{from{margin-left:0}to{margin-left:65%}}
    @media (prefers-reduced-motion:reduce){.kv-up .kv-bar i{animation:none;width:100%}}
    .kv-err{border-radius:12px;background:var(--warn-soft);padding:12px;font-size:13.5px;line-height:1.5}.kv-err b{display:block;margin-bottom:3px}
    .kv-info{font-size:12.5px;color:var(--muted);line-height:1.5;padding:2px 4px}.kv-foot{position:sticky;bottom:0;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:12px;display:grid;gap:8px;box-shadow:0 -6px 18px rgba(20,33,61,.06)}
    .kv-foot .btn{min-height:52px;font-size:16px;width:100%}.kv-foot label{display:flex;gap:10px;align-items:flex-start;font-size:13px;color:var(--muted);line-height:1.45}.kv-foot input{width:20px;height:20px;flex:none;margin:0}
    .kv-tl{display:grid;gap:14px}.kv-tl div{display:flex;gap:12px;align-items:flex-start}.kv-dot{width:26px;height:26px;border-radius:13px;flex:none;border:2px solid var(--line);box-sizing:border-box}.kv-dot.done{background:var(--up);border-color:var(--up)}.kv-dot.now{background:#E8B04B;border-color:#E8B04B}
    @media (max-width:900px){.kv-foot{bottom:calc(64px + env(safe-area-inset-bottom,0px))}}`;
  const DOC_STEPS = [
    { id: "kyc_id", t: "ID document", d: "Passport, national ID or driving licence. All 4 corners visible." },
    { id: "kyc_address", t: "Proof of address", d: "Utility bill or bank statement from the last 3 months." },
    { id: "kyc_selfie", t: "Selfie with your ID", d: "Hold your ID next to your face, in good light.", selfie: true },
  ];
  const docUi = { busy: {}, err: {}, back: false, agree: false };
  VIEWS.documents = {
    title: "Documents",
    render(pg) {
      if (!document.getElementById("kvCss")) { const st = document.createElement("style"); st.id = "kvCss"; st.textContent = DOC_CSS; document.head.appendChild(st); }
      const me = S.me, k = me.client.kyc || { status: "none" }, docs = me.docs || [];
      const last = id => docs.filter(d => d.kind === id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
      const okDoc = id => { const d = last(id); return d && d.status !== "rejected" ? d : null; };
      const done = DOC_STEPS.filter(x => okDoc(x.id)).length, back = okDoc("kyc_id_back");
      const pill = k.status === "none" && done ? `<span class="pill" style="--c:#E8B04B">${done === DOC_STEPS.length ? "Ready to submit" : "In progress"}</span>` : kycPill(k.status);
      const head = (sub, pct, right) => `<div class="kv-head"><h3>Verify your identity ${pill}</h3><div class="kv-prog"><span>${sub}</span><span>${right || ""}</span></div><div class="kv-bar"><i style="width:${pct}%;${pct >= 100 ? "background:#3DBE7A" : ""}"></i></div></div>`;
      const sentList = () => DOC_STEPS.concat(back ? [{ id: "kyc_id_back", t: "Back of ID card" }] : []).map(x => { const d = last(x.id); return d ? `<div class="kv-saved"><b>✓</b><span><strong style="color:var(--fg)">${esc(x.t)}</strong> · ${esc(d.name)}</span></div>` : ""; }).join("");
      if (k.status === "approved") {
        pg.innerHTML = `<div class="kv">${head("All documents approved", 100, "")}<section class="card"><div class="note good">Your identity is verified. You can open live accounts, deposit and withdraw.</div><div style="display:grid;gap:8px;margin-top:12px">${sentList()}</div><p class="muted" style="font-size:13px;margin-top:10px">To update a document, contact support.</p></section></div>`;
        return;
      }
      if (k.status === "pending") {
        const at = k.submitted_at ? fDT(k.submitted_at) : "";
        pg.innerHTML = `<div class="kv">${head("Documents received", 100, "Under review")}
          <section class="card" style="text-align:center;display:grid;gap:8px;justify-items:center"><h3 style="margin:4px 0 0">Thanks, we have your documents</h3><p class="muted" style="margin:0;font-size:14.5px;line-height:1.55;max-width:440px">Our team is checking them now. This usually takes a few hours on business days. We'll email you the moment it's done.</p></section>
          <section class="card"><div class="kv-tl"><div><span class="kv-dot done"></span><span><b>Documents sent</b><br><small class="muted">${esc(at)}</small></span></div><div><span class="kv-dot now"></span><span><b>Checking your identity</b><br><small class="muted">In progress</small></span></div><div><span class="kv-dot"></span><span><b style="color:var(--muted)">Open your live account</b><br><small class="muted">Available right after approval</small></span></div></div>
          <div style="display:grid;gap:6px;margin-top:14px">${sentList()}</div></section>
          <div class="row"><a class="btn pri" href="#accounts/new?kind=demo">Try a free demo while you wait</a><a class="btn" href="#support">Chat with us</a></div></div>`;
        return;
      }
      const redo = k.status === "rejected" || k.status === "resubmit";
      const curId = (DOC_STEPS.find(x => !okDoc(x.id)) || {}).id;
      const picker = (kind, selfie) => `<div class="kv-btns"><label class="btn pri">${selfie ? "Take selfie" : "Take photo"}<input type="file" accept="image/*" capture="${selfie ? "user" : "environment"}" data-kvkind="${kind}" hidden></label><label class="btn">Choose file<input type="file" accept="image/*,application/pdf" data-kvkind="${kind}" hidden></label></div>`;
      const stepHtml = (x, i) => {
        const d = last(x.id), ok = okDoc(x.id), rej = d && d.status === "rejected", busy = docUi.busy[x.id], err = docUi.err[x.id];
        const cls = ok ? "ok" : rej ? "bad" : x.id === curId ? "cur" : "";
        let body = "";
        if (busy) body = `<div class="kv-up"><div style="display:flex;justify-content:space-between"><b>${esc(busy)}</b><span class="muted">Uploading…</span></div><div class="kv-bar"><i></i></div><span class="muted">Keep this page open</span></div>`;
        else if (ok) body = `<div class="kv-saved"><b>✓ Saved</b><span>${esc(ok.name)}</span><label class="btn sm">Change<input type="file" accept="image/*,application/pdf" data-kvkind="${x.id}" hidden></label></div>`;
        else body = `${rej ? `<div class="kv-err" style="background:var(--down-soft)"><b>Please upload a new one</b>${esc(k.reason || "This document couldn't be accepted.")}</div>` : ""}${err ? `<div class="kv-err" role="alert"><b>We couldn't use this file</b>${esc(err)}</div>` : ""}${x.id === curId || rej || err ? picker(x.id, x.selfie) : `<div class="kv-btns"><label class="btn">Add<input type="file" accept="image/*,application/pdf" data-kvkind="${x.id}" hidden></label></div>`}`;
        const extra = x.id === "kyc_id" && (ok || back) ? `<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">${back ? `<div class="kv-saved"><b>✓ Back side saved</b><span>${esc(back.name)}</span><label class="btn sm">Change<input type="file" accept="image/*,application/pdf" data-kvkind="kyc_id_back" hidden></label></div>` : docUi.busy.kyc_id_back ? `<div class="kv-up"><b>Back side</b><div class="kv-bar"><i></i></div></div>` : `<label class="kv-info" style="cursor:pointer;color:#2E6BD8;font-weight:600;font-size:13.5px">+ My ID card has a back side: add it<input type="file" accept="image/*,application/pdf" data-kvkind="kyc_id_back" hidden></label>`}</div>` : "";
        return `<div class="kv-step ${cls}"><div class="kv-top"><span class="kv-num">${ok ? "✓" : i + 1}</span><div><div class="kv-t">${esc(x.t)}</div><div class="kv-d">${esc(x.d)}</div></div></div>${body}${extra}</div>`;
      };
      const ready = done === DOC_STEPS.length;
      pg.innerHTML = `<div class="kv">${head(`${done} of ${DOC_STEPS.length} done`, Math.max(4, Math.round(100 * done / DOC_STEPS.length)), ready ? "Ready to submit" : redo ? "New documents needed" : "About 2 minutes")}
        ${redo && k.reason ? `<div class="note" style="background:var(--down-soft)"><b>Message from our team:</b> ${esc(k.reason)}</div>` : ""}
        ${!redo && !done ? `<p class="muted" style="margin:0;font-size:14px;line-height:1.5">We need 3 photos to open your live account. Each one is saved the moment you add it, so you can stop and come back.</p>` : ""}
        ${DOC_STEPS.map(stepHtml).join("")}
        <div class="kv-info">Any phone photo works, iPhone photos too, or a PDF up to 4 MB. Your documents are encrypted and only used to verify you.</div>
        <div class="kv-foot">${ready ? `<label><input type="checkbox" id="kvAgree" ${docUi.agree ? "checked" : ""}> These are my own documents, and the details match my profile.</label>` : ""}
          <button class="btn ${ready ? "pri" : ""}" id="kvSubmit" type="button" ${ready ? "" : "disabled"}>${ready ? (redo ? "Send again for review" : "Submit for review") : `Submit for review · ${done} of ${DOC_STEPS.length}`}</button>
          ${ready ? '<small class="muted" style="text-align:center">Usually checked within a few hours</small>' : ""}</div></div>`;
      $$("[data-kvkind]", pg).forEach(inp => inp.addEventListener("change", async () => {
        const f = inp.files[0], kind = inp.dataset.kvkind; if (!f) return;
        delete docUi.err[kind]; docUi.busy[kind] = f.name || "Photo"; render();
        try { const file = await readFile(f); await rpc("uploadKyc", Object.assign(file, { kind, hold: true })); delete docUi.busy[kind]; toast("Saved ✓"); await reload(); }
        catch (e) { delete docUi.busy[kind]; docUi.err[kind] = e.message; uploadProblem(kind, f, e); render(); }
      }));
      const ag = $("#kvAgree", pg); if (ag) ag.addEventListener("change", () => { docUi.agree = ag.checked; });
      const sb = $("#kvSubmit", pg); if (sb) sb.addEventListener("click", async () => {
        if (!ready) return; if (!docUi.agree) { toast("Please tick the box to confirm these are your own documents"); if (ag) ag.focus(); return; }
        sb.disabled = true; sb.textContent = "Sending…";
        try { await rpc("submitKyc"); docUi.agree = false; toast("Thanks! Your documents are under review"); await reload(); }
        catch (e) { toast(e.message); sb.disabled = false; sb.textContent = "Submit for review"; }
      });
    },
  };
  VIEWS.profile = {
    title: "Profile & security",
    render(pg) {
      const c = S.me.client, locked = c.kyc.status === "approved";
      pg.innerHTML = `<div class="cols"><form id="pf" class="card grid2" novalidate><h3 class="full">Personal details</h3>
          ${fld("First name", inp("first_name", c.first_name, locked ? "disabled" : ""))}${fld("Last name", inp("last_name", c.last_name, locked ? "disabled" : ""))}
          ${fld("Email", inp("email_ro", c.email, "disabled"))}${fld("Mobile", inp("phone_ro", c.dial_code + " " + c.phone, "disabled"))}
          ${fld("Date of birth", inp("dob", c.dob, 'type="date"'))}${fld("Nationality", inp("nationality", c.nationality))}
          ${fld("Address", inp("address", c.address, 'autocomplete="street-address"'), "full")}${fld("City", inp("city", c.city))}${fld("Postcode", inp("postcode", c.postcode))}
          ${fld("Country of residence", inp("country_ro", c.country, "disabled"), "full")}
          <p class="muted full" style="font-size:12.5px">${locked ? "Your name is verified. To change it, email, phone or country, contact support." : "Use your name exactly as it appears on your ID."}</p>
          <p class="form-err full" hidden></p><div class="full"><button class="btn pri" type="submit">Save details</button></div></form>
        <div style="display:grid;gap:20px">
          ${S.me.config.phone_otp || c.phone_verified_at ? `<section class="card"><h3>Mobile number ${c.phone_verified_at ? '<span class="pill" style="--c:var(--up)">Confirmed</span>' : '<span class="pill" style="--c:var(--warn)">Not confirmed</span>'}</h3><p class="muted" style="font-size:14px">${esc(c.dial_code + " " + c.phone)}${c.phone_verified_at ? "" : " · we'll send a 6-digit code to this number on WhatsApp."}</p>${c.phone_verified_at ? "" : '<button class="btn sm pri" type="button" data-phone-otp style="margin-top:10px">Confirm by WhatsApp</button>'}</section>` : ""}
          <section class="card"><h3>Email ${c.email_verified_at ? '<span class="pill" style="--c:var(--up)">Confirmed</span>' : '<span class="pill" style="--c:var(--warn)">Not confirmed</span>'}</h3>${c.email_verified_at ? `<p class="muted" style="font-size:14px">${esc(c.email)}</p>` : `<p class="muted" style="font-size:14px">We sent a link to ${esc(c.email)}.</p><button class="btn sm" id="resend" style="margin-top:10px">Send it again</button>`}</section>
          <form id="pw" class="card" style="display:grid;gap:12px" novalidate><h3>Change password</h3>${fld("Current password", inp("current", "", 'type="password" autocomplete="current-password"'))}${fld("New password", inp("password", "", 'type="password" autocomplete="new-password"'))}<p class="form-err" hidden></p><button class="btn" type="submit">Change password</button></form>
          ${standalone() ? "" : `<section class="card"><h3>Absel Global app</h3><p class="muted" style="font-size:14px">Install the client area on your phone or computer. It opens like an app, straight to your account.</p><button class="btn sm pri" id="appBtn" style="margin-top:10px">Install the app</button></section>`}
          <section class="card" id="tf"><h3>Two-step login ${c.totp_enabled ? '<span class="pill" style="--c:var(--up)">On</span>' : '<span class="pill">Off</span>'}</h3><p class="muted" style="font-size:14px">${c.totp_enabled ? "You'll be asked for a code from your authenticator app when you sign in." : "Protect your money: ask for a code from Google Authenticator or a similar app when you sign in."}</p><button class="btn sm" id="tfBtn" style="margin-top:10px">${c.totp_enabled ? "Turn off" : "Turn on"}</button></section>
        </div></div>`;
      onSubmit($("#pf"), async v => { await rpc("updateProfile", v); toast("Saved"); await reload(); });
      $$("[data-phone-otp]", pg).forEach(b => b.addEventListener("click", phoneOtp));
      const ab = $("#appBtn"); if (ab) ab.addEventListener("click", () => C_install(true));
      onSubmit($("#pw"), async v => { await post("password", v); toast("Password changed"); $("#pw").reset(); });
      const rs = $("#resend"); if (rs) rs.addEventListener("click", async () => { try { const d = await post("resend"); toast("Sent. Check your inbox"); devLink(d.dev_link, "confirmation"); } catch (e) { toast(e.message); } });
      $("#tfBtn").addEventListener("click", async () => {
        if (c.totp_enabled) {
          const m = modal("Turn off two-step login", `<form id="tx" class="grid2" novalidate>${fld("Code from your app", inp("code", "", 'inputmode="numeric" maxlength="6"'), "full")}<p class="form-err full" hidden></p><button class="btn pri full" type="submit">Turn off</button></form>`);
          onSubmit($("#tx", m.el), async v => { await rpc("totpDisable", v.code); m.close(); toast("Two-step login is off"); await reload(); }); return;
        }
        try {
          const t = await rpc("totpBegin");
          const m = modal("Turn on two-step login", `<p class="muted" style="font-size:14px">1. Scan this with Google Authenticator, Microsoft Authenticator or Authy. 2. Enter the 6-digit code it shows.</p><div class="qr" id="qr"></div><p class="mono" style="font-size:12px;word-break:break-all">Or enter this key: ${esc(t.secret)}</p><form id="tx" class="grid2" novalidate>${fld("6-digit code", inp("code", "", 'inputmode="numeric" maxlength="6"'), "full")}<p class="form-err full" hidden></p><button class="btn pri full" type="submit">Turn on</button></form>`);
          loadQr().then(ok => { if (ok && $("#qr", m.el)) new window.QRCode($("#qr", m.el), { text: t.otpauth, width: 168, height: 168 }); else if ($("#qr", m.el)) $("#qr", m.el).hidden = true; });
          onSubmit($("#tx", m.el), async v => { await rpc("totpEnable", v.code); m.close(); toast("Two-step login is on"); await reload(); });
        } catch (e) { toast(e.message); }
      });
    },
  };
  function loadQr() { return window.QRCode ? Promise.resolve(true) : new Promise(res => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"; s.onload = () => res(!!window.QRCode); s.onerror = () => res(false); setTimeout(() => res(!!window.QRCode), 5000); document.head.appendChild(s); }); }
  VIEWS.support = {
    title: "Help",
    render(pg) {
      const me = S.me, wa = String(me.config.whatsapp || "").replace(/\D/g, "");
      pg.innerHTML = `<div class="cols"><section class="card"><h3>Contact us</h3><div class="row">${me.manager ? `<span>Your account manager: <b>${esc(me.manager.name)}</b></span>` : ""}</div><div class="row" style="margin-top:12px"><button class="btn pri" type="button" id="supChat">Chat with us</button>${wa ? `<a class="btn pri" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">WhatsApp us</a>` : ""}${me.config.support_email ? `<a class="btn" href="mailto:${esc(me.config.support_email)}">${esc(me.config.support_email)}</a>` : ""}</div></section>
        <section class="card"><h3>Common questions</h3>
          <details><summary><b>How long does a deposit take?</b></summary><p class="muted">Card and e-wallets are usually credited the same day once confirmed, USDT within an hour, bank wires in 1–3 business days.</p></details>
          <details style="margin-top:10px"><summary><b>How do I log in to MetaTrader 5?</b></summary><p class="muted">Download MT5, choose "Login to an existing account", search for the server shown on your account and enter your login and password.</p></details>
          <details style="margin-top:10px"><summary><b>Where does my withdrawal go?</b></summary><p class="muted">Back to the method you deposited with, in your own name, for your security and to meet anti-money-laundering rules.</p></details>
        </section></div>`;
      const sc = $("#supChat"); if (sc) { sc.hidden = true; rpc("chatUnread").then(u => { sc.hidden = !u.enabled; }).catch(() => {}); sc.addEventListener("click", () => chatToggle(true)); }
    },
  };

  /* ------------------------------------------------------------- app install (PWA) */
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const iosSafari = isIOS && !/crios|fxios|edgios/i.test(navigator.userAgent);
  let deferredPrompt = null, promptTimer = null;
  const canInstall = () => !standalone() && (deferredPrompt || iosSafari || window.PORTAL_DEMO);
  const snoozed = () => { const t = ls.get("ag_install_snooze"); return t && t > Date.now(); };
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; scheduleInstall(); });
  window.addEventListener("appinstalled", () => { deferredPrompt = null; closeInstall(); toast("Absel Global is installed. Open it from your home screen"); });
  function scheduleInstall() {
    // Ask only signed-in clients, once per visit, after they've been here a little while, never on forms
    clearTimeout(promptTimer);
    if (!S.me || !canInstall() || snoozed()) return;
    try { if (sessionStorage.getItem("ag_install_shown")) return; } catch (e) {}
    promptTimer = setTimeout(() => { const pth = parse().path; if (S.me && ["home", "accounts", "history"].includes(pth) && !document.querySelector(".modal")) showInstall(); }, 12000);
  }
  function closeInstall(snoozeDays) { const el = $("#inst"); if (el) el.remove(); if (snoozeDays) ls.set("ag_install_snooze", Date.now() + snoozeDays * 864e5); }
  async function doInstall() {
    if (deferredPrompt) { deferredPrompt.prompt(); const ch = await deferredPrompt.userChoice.catch(() => ({})); deferredPrompt = null; closeInstall(ch.outcome === "accepted" ? 0 : 30); return; }
    if (window.PORTAL_DEMO) { closeInstall(); toast("On abselglobal.com this installs the app on the device"); return; }
    closeInstall();
  }
  function showInstall(fromMenu) {
    if (!canInstall()) { if (fromMenu) toast(standalone() ? "You're already using the app" : "Open this page in Chrome, Edge or Safari to install the app"); return; }
    try { sessionStorage.setItem("ag_install_shown", "1"); } catch (e) {}
    closeInstall();
    const ios = !deferredPrompt && iosSafari;
    const el = document.createElement("div"); el.id = "inst"; el.className = "inst"; el.setAttribute("role", "dialog"); el.setAttribute("aria-labelledby", "instT");
    el.innerHTML = `<img src="/assets/app-192.png" alt="" width="52" height="52"><div class="it"><b id="instT">Get the Absel Global app</b><p>${ios ? 'Tap <span class="ios-share" aria-label="Share">' + I('<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>').replace("<svg", '<svg width="18" height="18"') + '</span> then <b>Add to Home Screen</b>.' : "Check your balance, deposit and withdraw in one tap. No app store needed, it takes 2 seconds."}</p>
      <div class="row">${ios ? "" : '<button class="btn sm pri" id="instGo">Install</button>'}<button class="btn sm ghost" id="instNo">${ios ? "Got it" : "Not now"}</button></div></div><button class="ix" id="instX" aria-label="Close">×</button>`;
    document.body.appendChild(el);
    const go2 = $("#instGo"); if (go2) go2.addEventListener("click", doInstall);
    $("#instNo").addEventListener("click", () => closeInstall(ios ? 30 : 14)); $("#instX").addEventListener("click", () => closeInstall(14));
  }
  C_install = showInstall;
  // Service worker: app shell works offline and loads instantly; money and account data always come live from the server
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !window.PORTAL_API) window.addEventListener("load", () => navigator.serviceWorker.register("/portal/sw.js", { scope: "/portal/" }).catch(() => {}));
  function netBanner() { let b = $("#offline"); if (navigator.onLine !== false) { if (b) b.remove(); return; } if (!b) { b = document.createElement("div"); b.id = "offline"; b.className = "offline"; b.setAttribute("role", "status"); b.textContent = "You're offline. Balances and requests will update when you reconnect."; document.body.appendChild(b); } }
  window.addEventListener("online", () => { netBanner(); if (S.me) render(); }); window.addEventListener("offline", netBanner); netBanner();

  window.addEventListener("message", e => { if (e.data === "portal:refresh" && S.me && ["home", "accounts", "history", "documents", ""].includes(parse().path.split("?")[0]) && !document.querySelector(".modal")) render(); });
  render();
})();
