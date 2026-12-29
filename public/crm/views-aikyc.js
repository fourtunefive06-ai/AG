/* Absel CRM — AI onboarding check (Hostinger build).
   Settings › AI onboarding: is everything connected (AI, face match, lists), how the AI may act, today's numbers,
   every AI review with its checks, and the spot checks / re-checks a person still has to do. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, toast, confirmBox } = C;
  const MODES = [["off", "Off", "The AI doesn't look at anything."], ["suggest", "Suggest only", "The AI checks every application; ops see its verdict and tap Approve. Safest start."], ["off_hours", "Decide outside team hours", "Clean cases are approved by the AI from 7 PM to 10 AM IST, weekends and holidays. The team decides during working hours."], ["always", "Decide 24×7", "Clean cases are approved by the AI at any time."]];
  const DEC = { approve: ["Approve", "var(--up)"], review: ["Needs a person", "var(--warn)"], redo: ["New photo asked", "var(--down)"] };
  const ACT = { approved: "Approved by AI", suggested: "Suggested to ops", asked_redo: "Client asked for new photos" };
  const dt = v => v ? new Date(v).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "–";
  const pctOf = v => Math.round((Number(v) || 0) * 100);
  const dot = ok => `<i style="display:inline-block;width:9px;height:9px;border-radius:5px;background:${ok ? "var(--up)" : "var(--down)"};margin-right:6px"></i>`;
  const ICON = { pass: ["✓", "var(--up)"], fail: ["✕", "var(--down)"], warn: ["!", "var(--warn)"], info: ["·", "var(--muted)"] };
  const GROUP = { doc: "The document", match: "Matches the profile", person: "The person", fraud: "Fraud rules", bonus: "Joining bonus" };

  C.views.aikyc = {
    title: "AI onboarding",
    async render(page, r, alive) {
      const filter = (r && r.params && r.params.f) || "all";
      const [v, st] = await Promise.all([API.call("aiKycView", { filter }), API.call("aiKycStatus").catch(() => null)]); if (!alive()) return;
      const c = v.cfg, s = v.stats, admin = !!(C.state.user && C.state.user.role === "admin");
      const tile = (label, val, sub) => `<div class="c-card" style="padding:12px"><div class="muted" style="font-size:12.5px">${esc(label)}</div><div style="font-size:26px;font-weight:800">${esc(val)}</div><div class="muted" style="font-size:12.5px">${esc(sub || "")}</div></div>`;
      page.innerHTML = `<div style="display:grid;gap:16px;max-width:1180px">
        <div class="c-card"><h3 style="margin:0 0 6px">AI onboarding check</h3>
          <p class="muted" style="font-size:13.5px;margin:0">The AI reads the ID and selfie (any country), compares the face, and our rules check name, date of birth, age, expiry, passport lines, duplicates, sanctions and the joining bonus. It never rejects anyone: unclear cases go to ops with the reasons written. Every client it approves is re-checked by a person before the first withdrawal.</p>
          ${st ? `<div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:10px;font-size:13.5px">
            <span>${dot(st.on)}Worker ${st.on ? "on" : "off (AIKYC=1 not set)"}</span>
            <span>${dot(st.ai.ready)}AI: ${esc(st.ai.provider)} · ${esc(st.ai.model)}${st.ai.ready ? "" : " (no key: add it in Settings › Client chat)"}</span>
            <span>${dot(st.face)}Face match ${st.face ? "running" : "not running"}</span>
            <span>${dot(!!st.lists.sanctions)}Sanctions list ${st.lists.sanctions ? "from " + dt(st.lists.sanctions) : "not downloaded"}</span>
            <span>${dot(!!st.lists.ip_country)}Country of connection ${st.lists.ip_country ? "ready" : "not downloaded"}</span>
            ${st.standby ? '<span style="color:var(--warn);font-weight:700">Test copy (standby): the AI only suggests</span>' : ""}</div>` : ""}
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px">
          ${tile("Checked today", s.today.total, `${s.today.approve} approve · ${s.today.review} person · ${s.today.redo} new photo`)}
          ${tile("Last 7 days", s.week.total, s.week.total ? Math.round(s.week.approve * 100 / s.week.total) + "% clean enough to approve" : "")}
          ${tile("Spot checks to do", v.spot_open, `${c.spot_pct}% of AI approvals are re-checked next morning`)}
        </div>
        ${admin ? `<form class="c-card" id="akSet"><h3 style="margin:0 0 8px">How the AI may act</h3>
          <div style="display:grid;gap:8px">${MODES.map(([k, l, d]) => `<label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="radio" name="mode" value="${k}" ${c.mode === k ? "checked" : ""} style="margin-top:4px"><span><b>${esc(l)}</b><br><span class="muted" style="font-size:13px">${esc(d)}</span></span></label>`).join("")}</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:12px">
            ${C.field("AI must be at least this sure (%)", `<input class="c-in" name="min_confidence" type="number" min="50" max="99" value="${pctOf(c.min_confidence)}">`)}
            ${C.field("Face similarity needed (%)", `<input class="c-in" name="face_min" type="number" min="30" max="90" value="${pctOf(c.face_min)}">`)}
            ${C.field("Most AI approvals per day", `<input class="c-in" name="cap_per_day" type="number" min="1" value="${c.cap_per_day}">`)}
            ${C.field("Spot check (% of AI approvals)", `<input class="c-in" name="spot_pct" type="number" min="0" max="100" value="${c.spot_pct}">`)}
          </div>
          <label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" name="bonus_auto" ${c.bonus_auto ? "checked" : ""}> Give the joining bonus automatically when a campaign is running (only if every bonus rule passes)</label>
          <label style="display:flex;gap:8px;align-items:center;margin-top:6px"><input type="checkbox" name="redo_auto" ${c.redo_auto ? "checked" : ""}> Ask the client for new photos by itself when a photo is blurry or has no face</label>
          <div style="margin-top:12px"><button class="c-btn pri" type="submit">Save</button></div></form>` : ""}
        <div class="c-seg">${[["all", "All"], ["review", "Needs a person"], ["approved", "Approved by AI"], ["spot", "Spot checks · " + v.spot_open]].map(([k, l]) => `<button data-f="${k}" class="${filter === k ? "on" : ""}">${esc(l)}</button>`).join("")}</div>
        <div class="c-card" style="padding:0"><div class="c-scroll"><table class="c-table"><thead><tr><th>Client</th><th>AI verdict</th><th>What it read</th><th>Why</th><th>When</th><th></th></tr></thead><tbody>
          ${v.rows.length ? v.rows.map(x => { const d = DEC[x.decision] || ["–", "var(--muted)"]; return `<tr>
            <td><a href="${C.href("client/" + x.client_id)}"><b>${esc(x.client || x.client_id)}</b></a><small>${esc(x.email)} · KYC ${esc(x.kyc)}</small></td>
            <td><b style="color:${d[1]}">${esc(d[0])}</b><small>${esc(ACT[x.acted] || "")}${x.confidence != null ? " · " + pctOf(x.confidence) + "% sure" : ""}${x.face && x.face.score != null ? " · face " + pctOf(x.face.score) + "%" : ""}</small></td>
            <td>${x.read ? `${esc(x.read.name || "–")}<small>${esc([x.read.doc_name || x.read.doc_kind, x.read.country, x.read.dob && "born " + x.read.dob, x.read.mrz].filter(Boolean).join(" · "))}</small>` : `<small>${esc(x.error || "–")}</small>`}</td>
            <td style="max-width:320px"><small>${esc((x.reasons || []).slice(0, 3).join(" · ") || "All checks passed")}</small></td>
            <td><small>${esc(dt(x.finished_at || x.created_at))}${x.ms ? " · " + (x.ms / 1000).toFixed(1) + " s" : ""}</small></td>
            <td style="white-space:nowrap"><button class="c-btn sm" data-open="${esc(x.id)}" type="button">Checks</button>${x.acted === "approved" && !x.spot_done_at ? ` <button class="c-btn sm" data-recheck="${esc(x.client_id)}" type="button">KYC re-checked</button>` : ""}</td></tr>
            <tr data-for="${esc(x.id)}" hidden><td colspan="6">${Object.keys(GROUP).map(g => { const list = (x.checks || []).filter(k => k.group === g); return list.length ? `<div style="margin:6px 0"><b style="font-size:13px">${GROUP[g]}</b>${list.map(k => { const ic = ICON[k.status] || ICON.info; return `<div style="display:flex;gap:8px;font-size:13px;padding:2px 0"><b style="color:${ic[1]};width:14px">${ic[0]}</b><span>${esc(k.label)}${k.detail ? ` <span class="muted">· ${esc(k.detail)}</span>` : ""}</span></div>`; }).join("")}</div>` : ""; }).join("") || '<span class="muted">No checks (the AI could not read the documents).</span>'}</td></tr>`; }).join("") : '<tr><td colspan="6" class="muted">Nothing here yet.</td></tr>'}
        </tbody></table></div></div></div>`;
      $$("[data-f]", page).forEach(b => b.addEventListener("click", () => C.go("aikyc", { f: b.dataset.f })));
      $$("[data-open]", page).forEach(b => b.addEventListener("click", () => { const row = $(`[data-for="${b.dataset.open}"]`, page); row.hidden = !row.hidden; }));
      $$("[data-recheck]", page).forEach(b => b.addEventListener("click", async () => {
        if (!(await confirmBox("KYC re-checked?", "Only confirm if you looked at the ID and selfie yourself and agree with the AI. This lets the client's first withdrawal go ahead."))) return;
        try { await API.call("aiKycRecheck", b.dataset.recheck, "Re-checked from Settings › AI onboarding"); toast("KYC re-checked. The first withdrawal can go ahead."); C.go("aikyc", { f: filter }); } catch (e) { toast(e.message); }
      }));
      const f = $("#akSet", page);
      if (f) f.addEventListener("submit", async ev => {
        ev.preventDefault(); const fd = new FormData(f);
        try {
          await API.call("saveAiKycSettings", { mode: fd.get("mode"), min_confidence: Number(fd.get("min_confidence")) / 100, face_min: Number(fd.get("face_min")) / 100, cap_per_day: Number(fd.get("cap_per_day")), spot_pct: Number(fd.get("spot_pct")), bonus_auto: !!fd.get("bonus_auto"), redo_auto: !!fd.get("redo_auto") });
          toast("Saved"); C.go("aikyc", { f: filter });
        } catch (e) { toast(e.message); }
      });
    },
  };
})();
