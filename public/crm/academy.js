/* Absel CRM — Risk Academy widget: a round button on every back-office page for operations, compliance and managers.
   It opens a panel with every training video (Gujarati), plays it here, remembers how far each person watched,
   shows the quiz after the video, and gives managers a team view (who watched how many, quiz scores). */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, toast } = C;
  let data = null, open = false, view = "list", cur = null, saveT = 0;
  const who = () => (C.isKyc && C.isKyc()) || (C.isMgr && C.isMgr());
  const canTeam = () => (C.isOps && C.isOps()) || (C.isMgr && C.isMgr());
  const css = `#acBtn{position:fixed;left:86px;bottom:18px;z-index:60;display:flex;align-items:center;gap:8px;border:0;border-radius:999px;padding:10px 16px 10px 12px;background:#162040;color:#fff;font:700 13.5px/1 var(--font,Inter),sans-serif;box-shadow:0 8px 24px rgba(22,32,64,.3);cursor:pointer}
    #acBtn .ic{font-size:18px}#acBtn small{background:#E2A23B;color:#162040;border-radius:999px;padding:3px 7px;font-weight:800}
    #acPanel{position:fixed;left:86px;bottom:72px;z-index:61;width:min(460px,calc(100vw - 104px));max-height:min(720px,calc(100vh - 100px));display:flex;flex-direction:column;background:var(--card,#fff);border:1px solid var(--line);border-radius:16px;box-shadow:0 16px 48px rgba(22,32,64,.28);overflow:hidden}
    #acPanel header{padding:14px 16px;background:#162040;color:#fff;display:grid;gap:8px}#acPanel header b{font-size:15px}#acPanel .bar{height:6px;border-radius:3px;background:rgba(255,255,255,.2)}#acPanel .bar i{display:block;height:100%;border-radius:3px;background:#E2A23B}
    #acPanel .tabs{display:flex;gap:6px}#acPanel .tabs button{border:0;border-radius:8px;padding:6px 10px;background:rgba(255,255,255,.12);color:#fff;font:600 12.5px sans-serif;cursor:pointer}#acPanel .tabs button.on{background:#fff;color:#162040}
    #acBody{overflow:auto;padding:12px;display:grid;gap:10px}.ac-ep{display:grid;grid-template-columns:120px 1fr;gap:10px;border:1px solid var(--line);border-radius:12px;padding:8px;cursor:pointer;background:none;text-align:left;font:inherit;color:inherit}
    .ac-ep:hover{border-color:#8EA3CC}.ac-ep.off{opacity:.55;cursor:default}.ac-ep img,.ac-ep .ph{width:120px;height:68px;border-radius:8px;object-fit:cover;background:#1D3558}.ac-ep b{font-size:13.5px}.ac-ep small{display:block;color:var(--muted);font-size:12px;margin-top:2px}
    .ac-st{display:inline-block;margin-top:5px;font:800 11px/1 sans-serif;border-radius:6px;padding:4px 7px}.ac-st.done{background:#E3F6EC;color:#127A4B}.ac-st.part{background:#FFF1D6;color:#8A5200}.ac-st.new{background:#E6EBF4;color:#1D3558}
    #acBody video{width:100%;border-radius:10px;background:#000}.ac-q{border:1px solid var(--line);border-radius:10px;padding:10px;display:grid;gap:6px;font-size:13.5px}.ac-q label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
    .ac-q.ok{border-color:#7BC8A0;background:#F2FBF6}.ac-q.bad{border-color:#F2C4CA;background:#FFF7F8}.ac-t{width:100%;border-collapse:collapse;font-size:13px}.ac-t td,.ac-t th{padding:6px 4px;border-bottom:1px solid var(--line);text-align:left}.ac-t th{color:var(--muted);font-size:11.5px;text-transform:uppercase}
    @media(max-width:760px){#acBtn{left:12px;bottom:calc(70px + env(safe-area-inset-bottom,0px))}#acPanel{left:12px;bottom:calc(124px + env(safe-area-inset-bottom,0px));width:calc(100vw - 24px)}}
    @media print{#acBtn,#acPanel{display:none}}`;
  const pct = e => { const m = (data.me || {})[e.no]; return m ? (m.done ? 100 : m.dur ? Math.round(100 * m.pos / m.dur) : 0) : 0; };
  const doneN = () => data.episodes.filter(e => e.has_video && (data.me[e.no] || {}).done).length;
  const src = f => "/api/crm/academy/" + f;
  function button() {
    let b = document.getElementById("acBtn");
    if (!b) { b = document.createElement("button"); b.id = "acBtn"; b.type = "button"; b.setAttribute("aria-label", "Risk Academy training videos"); document.body.appendChild(b); b.addEventListener("click", () => { open = !open; open ? panel() : close(); }); }
    b.innerHTML = `<span class="ic">🎓</span><span>Academy</span><small>${data ? doneN() + "/" + data.ready : "…"}</small>`;
  }
  function close() { const p = document.getElementById("acPanel"); if (p) p.remove(); open = false; view = "list"; cur = null; }
  function shell(title, body, tabs) {
    let p = document.getElementById("acPanel"); if (!p) { p = document.createElement("div"); p.id = "acPanel"; p.setAttribute("role", "dialog"); p.setAttribute("aria-label", "Risk Academy"); document.body.appendChild(p); }
    const d = doneN(), r = data.ready || 0;
    p.innerHTML = `<header><div style="display:flex;align-items:center;gap:8px"><b style="flex:1">🎓 ${esc(title)}</b><button type="button" class="c-btn sm" data-ac="close" style="background:rgba(255,255,255,.15);color:#fff;border:0">✕</button></div>
      <div style="font-size:12.5px;opacity:.9">You watched ${d} of ${r} videos${data.planned > r ? ` · ${data.planned - r} more coming` : ""}</div><div class="bar"><i style="width:${r ? Math.round(100 * d / r) : 0}%"></i></div>
      ${tabs ? `<div class="tabs"><button type="button" data-ac="list" class="${view === "list" ? "on" : ""}">Videos</button>${canTeam() ? `<button type="button" data-ac="team" class="${view === "team" ? "on" : ""}">Team progress</button>` : ""}</div>` : ""}</header><div id="acBody">${body}</div>`;
    p.querySelectorAll("[data-ac]").forEach(x => x.addEventListener("click", () => { const a = x.dataset.ac; if (a === "close") close(); else if (a === "list") { view = "list"; panel(); } else if (a === "team") { view = "team"; team(); } }));
    return p;
  }
  function panel() {
    if (!data) return; view = "list";
    const rows = data.episodes.map(e => { const p = pct(e), st = !e.has_video ? '<span class="ac-st new">Coming soon</span>' : p >= 100 ? '<span class="ac-st done">✓ Watched</span>' : p > 0 ? `<span class="ac-st part">${p}% watched</span>` : '<span class="ac-st new">New</span>';
      const q = (data.me[e.no] || {}).quiz;
      return `<button type="button" class="ac-ep ${e.has_video ? "" : "off"}" data-ep="${esc(e.no)}" ${e.has_video ? "" : "disabled"}>${e.poster ? `<img src="${src(e.poster)}" alt="" loading="lazy">` : '<span class="ph"></span>'}
        <span><b>ભાગ ${esc(e.no)}${e.code ? " · " + esc(e.code) : ""} · ${esc(e.title_gu)}</b><small>${esc(e.title_en)}${e.minutes ? " · " + esc(e.minutes) + " min" : ""}</small>${st}${q ? ` <span class="ac-st done" style="background:#EEF3FF;color:#1D3558">Quiz ${q.best}/${q.total}</span>` : ""}</span></button>`; }).join("");
    const p = shell("Risk Academy", rows || '<p class="muted">No videos yet.</p>', true);
    p.querySelectorAll("[data-ep]").forEach(x => x.addEventListener("click", () => play(x.dataset.ep)));
  }
  function save(d) { if (!cur) return Promise.resolve(); return API.call("academySave", cur.no, d).then(m => { data.me[cur.no] = m; button(); }).catch(() => {}); }
  function play(no) {
    const e = data.episodes.find(x => x.no === no); if (!e || !e.has_video) return; cur = e; view = "play";
    const m = data.me[no] || {};
    const p = shell(`ભાગ ${e.no}${e.code ? " · " + e.code : ""}`, `<button type="button" class="c-btn sm" id="acBack">← All videos</button>
      <div><b>${esc(e.title_gu)}</b><div class="muted" style="font-size:12.5px">${esc(e.title_en)}</div></div>
      <video id="acVid" controls playsinline preload="metadata" ${e.poster ? `poster="${src(e.poster)}"` : ""} src="${src(e.video)}"></video>
      <div id="acAfter">${e.quiz.length ? `<button type="button" class="c-btn" id="acQuizBtn">${m.done ? "Take the quiz" : "Quiz (after the video)"}</button>` : ""}</div>`, false);
    p.querySelector("#acBack").addEventListener("click", () => { cur = null; panel(); });
    const v = p.querySelector("#acVid"); let started = false;
    v.addEventListener("loadedmetadata", () => { if (m.pos && !m.done && m.pos < v.duration - 5) v.currentTime = m.pos; });
    v.addEventListener("play", () => { if (!started) { started = true; save({ start: true, pos: v.currentTime, dur: v.duration }); } });
    v.addEventListener("timeupdate", () => { if (Date.now() - saveT > 15000) { saveT = Date.now(); save({ pos: v.currentTime, dur: v.duration }); } });
    v.addEventListener("pause", () => save({ pos: v.currentTime, dur: v.duration }));
    v.addEventListener("ended", () => { save({ pos: v.duration, dur: v.duration, ended: true }).then(() => { toast("Video watched ✓"); if (e.quiz.length) quiz(e); }); });
    const qb = p.querySelector("#acQuizBtn"); if (qb) qb.addEventListener("click", () => quiz(e));
  }
  function quiz(e) {
    const box = document.getElementById("acAfter"); if (!box) return;
    box.innerHTML = `<div style="display:grid;gap:8px"><b>Quiz · ${e.quiz.length} questions</b>${e.quiz.map((q, i) => `<div class="ac-q" data-q="${i}"><b>${i + 1}. ${esc(q.q)}</b>${q.options.map((o, j) => `<label><input type="radio" name="acq${i}" value="${j}"><span>${esc(o)}</span></label>`).join("")}<div class="ac-why" hidden></div></div>`).join("")}
      <button type="button" class="c-btn pri" id="acCheck">Check my answers</button></div>`;
    box.querySelector("#acCheck").addEventListener("click", () => {
      let score = 0, all = true;
      e.quiz.forEach((q, i) => { const el = box.querySelector(`[data-q="${i}"]`), pick = box.querySelector(`input[name=acq${i}]:checked`); if (!pick) { all = false; return; }
        const good = Number(pick.value) === q.answer; if (good) score++; el.className = "ac-q " + (good ? "ok" : "bad"); const w = el.querySelector(".ac-why"); w.hidden = false; w.innerHTML = `${good ? "✓" : "✗ " + esc(q.options[q.answer]) + " · "} ${esc(q.why || "")}`; });
      if (!all) { toast("Answer every question first"); return; }
      save({ quiz: { score, total: e.quiz.length } }); toast(`Quiz: ${score} of ${e.quiz.length} right`);
      box.querySelector("#acCheck").outerHTML = `<div class="c-banner">${score === e.quiz.length ? "Excellent: all correct." : `You got ${score} of ${e.quiz.length}. Read the answers above, then you can try again.`}</div><button type="button" class="c-btn sm" id="acRetry">Try again</button>`;
      box.querySelector("#acRetry").addEventListener("click", () => quiz(e));
    });
  }
  async function team() {
    const p = shell("Risk Academy", '<p class="muted">Loading…</p>', true);
    let rows; try { rows = await API.call("academyTeam"); } catch (e) { p.querySelector("#acBody").innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    if (view !== "team") return;
    p.querySelector("#acBody").innerHTML = `<table class="ac-t"><thead><tr><th>Person</th><th>Watched</th><th>Quiz</th><th>Last</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${esc(r.name)}</b><br><small class="muted">${esc(C.roleLabel ? C.roleLabel(r.role) : r.role)}</small></td><td>${r.watched}/${r.total}${r.started > r.watched ? ` <small class="muted">(+${r.started - r.watched} started)</small>` : ""}</td><td>${r.quiz == null ? "—" : r.quiz + "%"}</td><td><small>${r.last_at ? esc(C.ago(r.last_at)) : "never"}</small></td></tr>`).join("")}</tbody></table>`;
  }
  C.academyMount = async () => {
    if (!who()) { const b = document.getElementById("acBtn"); if (b) b.remove(); close(); return; }
    if (!document.getElementById("acStyle")) { const s = document.createElement("style"); s.id = "acStyle"; s.textContent = css; document.head.appendChild(s); }
    button();
    try { data = await API.call("academy"); button(); if (open && view === "list") panel(); } catch (e) { /* older server: no academy yet */ const b = document.getElementById("acBtn"); if (b) b.remove(); }
  };
})();
