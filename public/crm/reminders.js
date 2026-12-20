/* Absel back office — follow-up reminders for sales agents.
   A card pops up bottom-right 5 minutes before a follow-up and again when it is due, with the lead's details and
   one-click actions: Call now, Open lead, Remind me later (10 / 30 / 60 min), Done. Checks every 30 seconds; when the
   back office is in another tab it also shows a desktop alert (if allowed), plays a short tone and flags the tab title. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, toast } = C;
  let box = null, timer = null, rows = [], seen = new Set(), baseTitle = document.title, flash = null, busy = false;

  const css = `
.c-rem{position:fixed;right:18px;bottom:18px;z-index:900;display:flex;flex-direction:column;gap:10px;width:min(380px,calc(100vw - 24px))}
.c-rem-card{background:var(--surface);color:var(--fg);border:1px solid var(--line);border-left:5px solid var(--cta);border-radius:12px;box-shadow:0 14px 40px rgba(15,23,52,.22);padding:12px 14px 12px;animation:cRemIn .25s ease-out}
.c-rem-card.now{border-left-color:#d97706}.c-rem-card.late{border-left-color:var(--down)}
.c-rem-hd{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;color:var(--cta)}
.c-rem-card.now .c-rem-hd{color:#b45309}.c-rem-card.late .c-rem-hd{color:var(--down)}
.c-rem-hd .x{margin-left:auto;background:none;border:0;color:var(--muted);font-size:18px;line-height:1;cursor:pointer;padding:2px 4px}
.c-rem-name{font-size:16px;font-weight:700;margin:6px 0 2px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.c-rem-name a{color:inherit;text-decoration:none}.c-rem-name a:hover{text-decoration:underline}
.c-rem-sub{font-size:13px;color:var(--muted)}.c-rem-what{font-size:13.5px;margin:8px 0 2px}.c-rem-what b{font-weight:650}
.c-rem-note{font-size:13px;background:var(--bg);border-radius:8px;padding:6px 8px;margin-top:6px;white-space:pre-wrap}
.c-rem-act{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.c-rem-act .c-btn{padding:7px 10px;font-size:13px}
.c-rem-snz{position:relative}.c-rem-snz .menu{position:absolute;bottom:110%;left:0;background:var(--surface);border:1px solid var(--line);border-radius:8px;box-shadow:0 8px 24px rgba(15,23,52,.18);display:none;flex-direction:column;min-width:130px;overflow:hidden}
.c-rem-snz.open .menu{display:flex}.c-rem-snz .menu button{background:none;border:0;text-align:left;padding:8px 12px;font-size:13px;color:var(--fg);cursor:pointer}.c-rem-snz .menu button:hover{background:var(--bg)}
.c-rem-more{font-size:12.5px;color:var(--muted);text-align:right}.c-rem-alert{font-size:12px;color:var(--muted);margin-top:8px}.c-rem-alert a{color:var(--cta);cursor:pointer}
@keyframes cRemIn{from{transform:translateY(12px);opacity:0}to{transform:none;opacity:1}}
@media (prefers-reduced-motion:reduce){.c-rem-card{animation:none}}`;

  const mins = ms => Math.max(1, Math.round(Math.abs(ms) / 60000));
  const when = r => { const d = Date.parse(r.due_at) - Date.now();
    if (d > 30000) return ["soon", `Follow-up in ${mins(d)} min`];
    if (d > -120000) return ["now", "Follow-up due now"];
    const m = mins(d); return ["late", m >= 60 ? `Overdue ${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + " min" : ""}` : `Overdue ${m} min`]; };
  const TYPE = { call: "Call", whatsapp: "WhatsApp", email: "Email", meeting: "Meeting" };
  const ago = iso => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
  const time = iso => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  function tone() {
    try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain();
      o.type = "sine"; o.frequency.value = 880; g.gain.setValueAtTime(0.0001, a.currentTime); g.gain.exponentialRampToValueAtTime(0.18, a.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.5);
      o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + 0.55); setTimeout(() => a.close(), 800); } catch (e) { /* sound not allowed until the page was clicked */ }
  }
  function titleFlash(n) {
    if (flash) { clearInterval(flash); flash = null; document.title = baseTitle; }
    if (!n || !document.hidden) return;
    let on = false; flash = setInterval(() => { on = !on; document.title = on ? `(${n}) Follow-up due` : baseTitle; if (!document.hidden) titleFlash(0); }, 1200);
  }
  function desktop(r) {
    if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
    const n = new Notification(when(r)[1] + ": " + r.lead.name, { body: `${TYPE[r.type] || "Follow-up"}: ${r.title}${r.lead.phone ? "\n" + (r.lead.dial_code || "") + " " + r.lead.phone : ""}`, tag: "rem-" + r.id + "-" + when(r)[0] });
    n.onclick = () => { window.focus(); C.go("lead/" + r.lead.id); n.close(); };
  }

  async function act(r, action, minutes) {
    rows = rows.filter(x => x.id !== r.id); draw();
    try { await API.call("reminderAction", r.id, action, minutes); } catch (e) { toast(e.message); }
  }
  function draw() {
    if (!box) { box = document.createElement("div"); box.className = "c-rem"; box.setAttribute("role", "region"); box.setAttribute("aria-label", "Follow-up reminders"); document.body.appendChild(box); }
    const show = rows.slice(0, 3), alertsOff = "Notification" in window && Notification.permission === "default";
    box.innerHTML = show.map((r, i) => { const [cls, head] = when(r), L = r.lead;
      return `<div class="c-rem-card ${cls}" role="alert" data-i="${i}">
        <div class="c-rem-hd">⏰ ${esc(head)} · ${esc(time(r.due_at))}<button class="x" data-x title="Got it" aria-label="Close">×</button></div>
        <div class="c-rem-name"><a href="#" data-open>${esc(L.name)}</a>${L.stage ? C.stagePill(L.stage) : ""}</div>
        <div class="c-rem-sub">${esc([(L.dial_code || "") + " " + (L.phone || ""), L.country].filter(x => x && x.trim()).join(" · "))}</div>
        <div class="c-rem-what"><b>${esc(TYPE[r.type] || "Follow-up")}:</b> ${esc(r.title)}</div>
        ${r.note ? `<div class="c-rem-note">${esc(r.note)}</div>` : ""}
        ${r.last ? `<div class="c-rem-sub" style="margin-top:6px">Last call: ${esc(r.last.outcome || "—")} · ${esc(ago(r.last.at))}${r.last.attempts ? " · " + r.last.attempts + " attempt" + (r.last.attempts > 1 ? "s" : "") : ""}</div>` : ""}
        <div class="c-rem-act">${r.type === "call" || r.type === "meeting" || !r.type ? `<button class="c-btn pri" data-call>📞 Call now</button>` : `<button class="c-btn pri" data-open>Open lead</button>`}
          ${r.type === "call" ? `<button class="c-btn" data-open>Open lead</button>` : ""}
          <span class="c-rem-snz"><button class="c-btn" data-snz aria-haspopup="true">Later ▾</button><span class="menu"><button data-m="10">In 10 minutes</button><button data-m="30">In 30 minutes</button><button data-m="60">In 1 hour</button></span></span>
          <button class="c-btn good" data-done title="Mark this follow-up done">✓ Done</button></div>
        ${alertsOff && i === 0 ? `<div class="c-rem-alert">Get these even in another tab: <a data-perm>turn on desktop alerts</a></div>` : ""}
      </div>`; }).join("") + (rows.length > 3 ? `<div class="c-rem-more">+${rows.length - 3} more due — see Follow-ups</div>` : "");
    box.querySelectorAll(".c-rem-card").forEach(el => {
      const r = show[Number(el.dataset.i)], q = s => el.querySelector(s);
      q("[data-x]").addEventListener("click", () => act(r, "ack"));
      el.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); act(r, "ack"); C.go("lead/" + r.lead.id); }));
      const call = q("[data-call]"); if (call) call.addEventListener("click", () => { act(r, "dismiss"); C.go("lead/" + r.lead.id); C.dial(Object.assign({}, r.lead, { first_name: r.lead.first_name || r.lead.name }), null); });
      const snz = q(".c-rem-snz"); q("[data-snz]").addEventListener("click", e => { e.stopPropagation(); snz.classList.toggle("open"); });
      el.querySelectorAll("[data-m]").forEach(b => b.addEventListener("click", () => { act(r, "snooze", Number(b.dataset.m)); toast(`I'll remind you again in ${b.dataset.m === "60" ? "1 hour" : b.dataset.m + " minutes"}`); }));
      q("[data-done]").addEventListener("click", async () => { rows = rows.filter(x => x.id !== r.id); draw();
        try { await API.call("completeTask", r.id, "done"); toast("Follow-up done"); if (C.current && C.current.view && C.current.view.refresh) C.render(); } catch (e) { toast(e.message); } });
      const perm = q("[data-perm]"); if (perm) perm.addEventListener("click", () => Notification.requestPermission().then(p => { toast(p === "granted" ? "Desktop alerts on" : "Alerts are blocked in this browser"); draw(); }));
    });
    titleFlash(rows.length);
  }
  async function check() {
    if (busy || !C.state.user || !C.isSales()) return;
    busy = true;
    try {
      const d = await API.call("dueReminders");
      const fresh = d.rows.filter(r => !seen.has(r.id + when(r)[0]));
      d.rows.forEach(r => seen.add(r.id + when(r)[0]));
      rows = d.rows; draw();
      if (fresh.length) { tone(); fresh.forEach(desktop); }
    } catch (e) { /* signed out or offline: try again next time */ }
    busy = false;
  }
  C.startReminders = () => {
    if (!document.getElementById("cRemCss")) { const st = document.createElement("style"); st.id = "cRemCss"; st.textContent = css; document.head.appendChild(st); }
    if (timer) clearInterval(timer);
    timer = setInterval(check, 30000); setTimeout(check, 1500);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { titleFlash(0); check(); } });
    document.addEventListener("click", e => { if (box && !e.target.closest(".c-rem-snz")) box.querySelectorAll(".c-rem-snz.open").forEach(x => x.classList.remove("open")); });
  };
  C.checkReminders = check;
})();
