/* Absel CRM — Risk Centre: alerts (list + detail with one decision), people by risk score, trial results,
   Settings › Risk rules (on/off, every number, values per MT5 group, exclusions, emails, trial mode),
   and the risk check shown before a withdrawal is approved. The CRM detects and reports; a person decides. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, toast, fDT, ago } = C;
  const SEV = { High: ["#B3132A", "#FDE7EA"], Medium: ["#8A5200", "#FFF1D6"], Watch: ["#1D3558", "#E6EBF4"] };
  const STATUS = { new: "New", review: "In review", confirmed: "Confirmed", dismissed: "Dismissed" };
  const sevTag = s => `<span class="rk-sev" style="color:${SEV[s][0]};background:${SEV[s][1]}">${esc(s)}</span>`;
  const style = () => { if ($("#rkStyle")) return; const st = document.createElement("style"); st.id = "rkStyle"; st.textContent = `
    .rk-sev{display:inline-block;font:800 11px/1 var(--font,Inter),sans-serif;border-radius:6px;padding:4px 8px;letter-spacing:.02em}
    .rk-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
    .rk-kpi{background:var(--card,#fff);border:1px solid var(--line);border-radius:12px;padding:12px 14px;cursor:pointer;text-align:left;font:inherit;color:inherit}
    .rk-kpi b{display:block;font-size:26px;line-height:1.2}.rk-kpi small{color:var(--muted);font-weight:600}
    .rk-wrap{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}.rk-list{flex:999 1 560px;min-width:0}.rk-detail{flex:1 1 420px;max-width:520px;position:sticky;top:12px}
    .rk-ev{background:#FFF8E6;border:1px solid #F3DFA6;border-radius:10px;padding:10px 12px;font-size:13.5px;line-height:1.55}
    .rk-ev div+div{margin-top:4px}.rk-next{background:#EEF3FF;border:1px solid #C9D6F5;border-radius:10px;padding:10px 12px;font-size:13.5px;line-height:1.5}
    .rk-who{display:grid;grid-template-columns:120px 1fr;gap:6px 10px;font-size:13px}.rk-who span:nth-child(odd){color:var(--muted)}
    .rk-row.sel td{background:#EEF3FF}.rk-check{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line);border-radius:10px;padding:9px 11px;margin-top:8px;font-size:13px}
    .rk-check.alert{border-color:#F2C4CA;background:#FFF7F8}.rk-check b{font-size:13.5px}.rk-st{flex:none;min-width:96px;text-align:center;font:800 11px/1 sans-serif;border-radius:6px;padding:5px 6px}
    .rk-rule{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:grid;gap:8px}.rk-rule.off{opacity:.6}
    .rk-params{display:flex;flex-wrap:wrap;gap:8px 16px}.rk-params label{display:flex;align-items:center;gap:6px;font-size:12.5px;white-space:nowrap}.rk-params input{width:86px}
    .c-lab{font-size:11.5px;font-weight:700;color:var(--muted);letter-spacing:.04em;text-transform:uppercase;margin-bottom:6px}
    .rk-trial{background:#FFF8E6;border:1px solid #F3DFA6;border-radius:12px;padding:10px 14px;font-size:13.5px}
    .rk-guide>summary{cursor:pointer;font-weight:700;font-size:14px;color:#1D3558;padding:4px 0}.rk-guide[open]>summary{margin-bottom:8px}` + (C.riskGuideStyle || ""); document.head.appendChild(st); };
  const STAT_OF = { pass: ["Passed", "#127A4B", "#E3F6EC"], alert: ["Alert", "#B3132A", "#FDE7EA"], not_checked: ["Not checked", "#5B6782", "#EEF1F6"] };
  // the withdrawal check, as rows (used in the approval step and on the alert page)
  C.riskChecks = results => (results || []).map(r => { const s = r.status === "alert" ? [r.severity + " alert", SEV[r.severity][0], SEV[r.severity][1]] : STAT_OF[r.status];
    return `<div class="rk-check ${r.status === "alert" ? "alert" : ""}"><span class="rk-st" style="color:${s[1]};background:${s[2]}">${esc(s[0])}</span><div><b>${esc(r.rule)} ${esc(r.name)}</b><div class="muted" style="margin-top:2px;line-height:1.45">${esc(r.text)}</div></div></div>`; }).join("");

  /* ---------- Risk Centre ---------- */
  C.views.risk = {
    title: "Risk Centre",
    async render(page, r, alive) {
      style();
      const tab = r.params.tab || "alerts", f = { status: r.params.status || "open", severity: r.params.sev || "all", q: r.params.q || "", rule: r.params.rule || "" };
      const d = await API.call("listRisk", f); if (!alive()) return;
      const go = p => C.go("risk", Object.assign({ tab, status: f.status, sev: f.severity, q: f.q, rule: f.rule }, p));
      const seg = (cur, list, key) => `<div class="c-seg">${list.map(([v, l]) => `<button type="button" class="${cur === v ? "on" : ""}" data-${key}="${esc(v)}">${esc(l)}</button>`).join("")}</div>`;
      page.innerHTML = `<div style="display:grid;gap:14px">
        ${d.trial ? `<div class="rk-trial"><b>Trial mode.</b> Alerts show here only: no emails, and withdrawals are never held. Check the alerts for two weeks, tune the limits, then turn trial mode off in <a href="${C.href("risksettings")}">Risk rules</a>.</div>` : ""}
        <div class="rk-kpis">
          <button class="rk-kpi" data-k="High"><small>High · open</small><b style="color:${SEV.High[0]}">${d.counts.High}</b><small>Act today</small></button>
          <button class="rk-kpi" data-k="Medium"><small>Medium · open</small><b style="color:${SEV.Medium[0]}">${d.counts.Medium}</b><small>Review this week</small></button>
          <button class="rk-kpi" data-k="Watch"><small>Watch · open</small><b style="color:${SEV.Watch[0]}">${d.counts.Watch}</b><small>Just keep an eye</small></button>
          <a class="rk-kpi" href="${C.href("money", { type: "withdrawal", status: "open" })}" style="text-decoration:none"><small>Withdrawals with alerts</small><b>${d.waiting_withdrawals}</b><small>Waiting for approval</small></a>
        </div>
        <div class="c-row" style="flex-wrap:wrap;gap:8px">${seg(tab, [["alerts", "Alerts"], ["people", "People by risk"], ["guide", "Guide (how to check)"], ["trial", "Trial results"]], "tab")}<span class="sp"></span>
          <span class="muted" style="font-size:12.5px">Rules checked ${d.last_run_at ? ago(d.last_run_at) : "not yet"} · every 2 minutes · withdrawals at once</span>
          <button class="c-btn sm" id="rkRun" type="button">Check now</button>${d.can_edit ? `<a class="c-btn sm" href="${C.href("risksettings")}">Risk rules</a>` : ""}</div>
        <div id="rkBody"></div></div>`;
      $$("[data-tab]", page).forEach(b => b.addEventListener("click", () => go({ tab: b.dataset.tab })));
      $$("[data-k]", page).forEach(b => b.addEventListener("click", () => go({ tab: "alerts", sev: b.dataset.k, status: "open" })));
      $("#rkRun", page).addEventListener("click", async e => { e.target.disabled = true; try { await API.call("riskRunNow"); toast("Rules checked"); C.render(); } catch (x) { toast(x.message); e.target.disabled = false; } });
      const body = $("#rkBody", page);
      if (tab === "people") {
        body.innerHTML = `<div class="c-tbox"><table class="c-table"><thead><tr><th>Client</th><th>Risk score</th><th>Worst</th><th>Open alerts</th><th>Rules</th></tr></thead><tbody>
          ${d.people.map(p => `<tr><td><a href="${C.href("client/" + p.client_id)}"><b>${esc(p.client)}</b></a></td><td><div style="display:flex;align-items:center;gap:8px"><div style="width:90px;height:8px;border-radius:4px;background:#EEF1F6"><div style="width:${p.score}%;height:8px;border-radius:4px;background:${SEV[p.worst][0]}"></div></div><b>${p.score}</b></div></td><td>${sevTag(p.worst)}</td><td>${p.alerts}</td><td class="mono">${esc(p.rules.join(", "))}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No open alerts.</td></tr>`}</tbody></table></div>
          <p class="muted" style="font-size:12.5px">Score: High 30, Medium 20, Watch 10 points per open alert (max 100). Start with the top of this list.</p>`;
        return;
      }
      if (tab === "guide") {
        const G = C.riskGuide || {}, groups = {};
        Object.keys(G).forEach(k => { const g = (d.rules[k] || {}).group || "Other"; (groups[g] = groups[g] || []).push(k); });
        body.innerHTML = `<div class="c-card" style="display:grid;gap:12px"><div><h3 style="margin:0 0 4px">Risk Academy: how to check each alert</h3><p class="muted" style="font-size:13px;margin:0">Step by step for every rule: what it means, what to check, what to ask the client, false alarms and when to confirm or dismiss. The same guide opens on every alert. Videos in Gujarati: <a href="${C.riskAcademyUrl}" target="_blank" rel="noopener">Risk Academy</a>.</p></div>
          ${Object.entries(groups).map(([g, ks]) => `<div><div class="c-lab">${esc(g)}</div>${ks.map(k => `<details class="rk-guide" style="border:1px solid var(--line);border-radius:12px;padding:8px 12px;margin-top:8px"><summary>${esc(k)} ${esc((d.rules[k] || {}).name || "")} <span class="muted" style="font-weight:400;font-size:12.5px">· ${esc((d.rules[k] || {}).explain || "")}</span></summary>${C.riskGuideHtml(k)}</details>`).join("")}</div>`).join("")}</div>`;
        return;
      }
      if (tab === "trial") {
        body.innerHTML = `<p class="muted">Running every rule on the last 30 days…</p>`;
        const t = await API.call("riskTrial"); if (!alive()) return;
        body.innerHTML = `<div class="c-card"><h3>What each rule finds on the last 30 days</h3><p class="muted" style="font-size:13px">Nothing is saved. Use it to set the limits before trial mode ends: a rule that flags many good clients needs a higher limit. ${t.withdrawals_checked} withdrawals checked.</p>
          <table class="c-table"><thead><tr><th>Rule</th><th class="r">Alerts</th><th class="r">Clients</th></tr></thead><tbody>${Object.entries(t.rules).map(([k, v]) => `<tr><td><b>${esc(k)}</b> ${esc((d.rules[k] || {}).name || "")}<small>${esc((d.rules[k] || {}).group || "")}</small></td><td class="num">${v.alerts}</td><td class="num">${v.clients}</td></tr>`).join("")}
          ${d.not_checked_rules.map(x => `<tr><td><b>${esc(x.rule)}</b> <span class="muted">${esc(x.why)}</span></td><td class="num muted" colspan="2">next phase</td></tr>`).join("")}</tbody></table></div>`;
        return;
      }
      const sel = r.params.id || (d.rows[0] && d.rows[0].id);
      body.innerHTML = `<div class="c-row" style="flex-wrap:wrap;gap:8px;margin-bottom:10px">${seg(f.severity, [["all", "All"], ["High", "High"], ["Medium", "Medium"], ["Watch", "Watch"]], "sev")}${seg(f.status, [["open", "Open"], ["confirmed", "Confirmed"], ["dismissed", "Dismissed"], ["all", "All"]], "st")}
          <select class="c-in" id="rkRule" style="width:auto"><option value="">Every rule</option>${Object.entries(d.rules).map(([k, v]) => `<option value="${k}" ${f.rule === k ? "selected" : ""}>${k} ${esc(v.name)}</option>`).join("")}</select>
          <input class="c-in" id="rkQ" placeholder="Client, email, MT5 login, rule" value="${esc(f.q)}" style="width:240px"></div>
        <div class="rk-wrap"><div class="rk-list c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:640px"><thead><tr><th>Severity</th><th>Rule</th><th>Client</th><th>What was found</th><th>Status</th><th>Last seen</th></tr></thead><tbody>
          ${d.rows.map(a => `<tr class="rk-row ${a.id === sel ? "sel" : ""}"><td>${sevTag(a.severity)}</td><td><button class="c-linkbtn" data-open="${esc(a.id)}" style="text-align:left"><b>${esc(a.rule)}</b> ${esc(a.name)}</button></td><td><a href="${C.href("client/" + a.client_id)}">${esc(a.client)}</a><small class="mono">${esc(a.logins.join(", "))}</small></td><td style="max-width:320px">${esc(a.title)}</td><td>${esc(STATUS[a.status])}${a.assigned ? `<small>${esc(a.assigned)}</small>` : ""}</td><td class="mono" style="white-space:nowrap">${ago(a.last_at)}${a.seen > 1 ? `<small>seen ${a.seen}×</small>` : ""}</td></tr>`).join("") || `<tr><td colspan="6" class="muted" style="padding:20px">Nothing here. ${f.status === "open" ? "No open alerts: well done." : ""}</td></tr>`}
          </tbody></table></div></div><section class="rk-detail c-card" id="rkDetail">${sel ? '<p class="muted">Loading…</p>' : '<p class="muted">Pick an alert to see the evidence and decide.</p>'}</section></div>`;
      $$("[data-sev]", body).forEach(b => b.addEventListener("click", () => go({ sev: b.dataset.sev })));
      $$("[data-st]", body).forEach(b => b.addEventListener("click", () => go({ status: b.dataset.st })));
      $("#rkRule", body).addEventListener("change", e => go({ rule: e.target.value }));
      $("#rkQ", body).addEventListener("keydown", e => { if (e.key === "Enter") go({ q: e.target.value.trim() }); });
      $$("[data-open]", body).forEach(b => b.addEventListener("click", () => { $$(".rk-row", body).forEach(t => t.classList.remove("sel")); b.closest("tr").classList.add("sel"); detail(b.dataset.open); history.replaceState(null, "", C.href("risk", Object.assign({}, r.params, { id: b.dataset.open }))); }));
      async function detail(id) {
        const box = $("#rkDetail", body); let a; try { a = await API.call("getRiskAlert", id); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; } if (!alive()) return;
        const open = a.status === "new" || a.status === "review";
        box.innerHTML = `<div style="display:grid;gap:12px">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${sevTag(a.severity)}<b style="font-size:16px">${esc(a.rule)} ${esc(a.name)}</b>${a.trial ? '<span class="c-tag info">TRIAL</span>' : ""}</div>
          <div style="font-size:13.5px;line-height:1.5">${esc(a.explain)}</div>
          <div><div class="c-lab">Evidence</div><div class="rk-ev">${a.evidence.map(x => `<div>${esc(x)}</div>`).join("")}</div></div>
          <div><div class="c-lab">Suggested next step</div><div class="rk-next">${esc(a.next)}</div></div>
          ${C.riskGuideHtml && C.riskGuide[a.rule] ? `<details class="rk-guide" ${open ? "open" : ""}><summary>Step-by-step guide (Risk Academy)</summary>${C.riskGuideHtml(a.rule, { check: open })}${open ? '<button type="button" class="c-btn sm" id="rgNote" style="margin-top:8px">Add ticked steps to my note</button>' : ""}</details>` : ""}
          <div><div class="c-lab">Who</div><div class="rk-who"><span>Client</span><span><a href="${C.href("client/" + a.who.client_id)}"><b>${esc(a.who.name)}</b></a> · ${esc(a.who.email)}</span><span>Phone · country</span><span>${esc(a.who.phone)} · ${C.ctry ? C.ctry(a.who.country) : esc(a.who.country)}</span><span>KYC · client area</span><span>${esc(a.who.kyc)} · ${esc(a.who.status)}</span><span>MT5</span><span class="mono">${esc([...new Set([].concat(a.logins || [], a.who.logins || []))].join(", ") || "—")}${a.who.groups.length ? " · " + esc(a.who.groups.join(", ")) : ""}</span><span>Sales · partner</span><span>${esc(a.who.owner)}${a.who.partner ? " · IB " + esc(a.who.partner) : ""}</span>
            ${a.related.length ? `<span>Related</span><span>${a.related.map(x => x.kind === "client" ? `<a href="${C.href("client/" + x.id)}">${esc(x.label)}</a>` : esc(x.label)).join("<br>")}</span>` : ""}
            ${a.open_withdrawals.length ? `<span>Open withdrawals</span><span>${a.open_withdrawals.map(w => `<a href="${C.href("money", { type: "withdrawal", status: "open" })}" class="mono">${esc(w.reference)}</a> $${esc(w.amount)}`).join(" · ")}</span>` : ""}</div></div>
          <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;font-size:12px" class="muted"><div>First detected<br><b style="color:var(--ink)">${fDT(a.first_at)}</b></div><div>Last seen<br><b style="color:var(--ink)">${ago(a.last_at)}${a.seen > 1 ? " · " + a.seen + "×" : ""}</b></div><div>Reviewed<br><b style="color:var(--ink)">${a.reviewed_by ? esc(a.reviewed_by) + " · " + ago(a.reviewed_at) : "—"}</b></div></div>
          ${open ? `<form id="rkF" style="display:grid;gap:8px;border-top:1px solid var(--line);padding-top:12px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span style="font-size:13px">Status: <b>${esc(STATUS[a.status])}</b>${a.assigned ? " · " + esc(a.assigned) : ""}</span><span><button type="button" class="c-btn sm" data-a="assign">Assign to me</button> <button type="button" class="c-btn sm" data-a="review">In review</button></span></div>
            <label class="c-lab" style="display:grid;gap:4px">Your note (needed to confirm or dismiss)<textarea class="c-in" name="note" rows="2" placeholder="What did you check and decide?"></textarea></label>
            <label class="c-lab" style="display:grid;gap:4px">When confirming, also<select class="c-in" name="then"><option value="">Nothing else</option>${a.can_reject ? `<option value="reject_withdrawal">Reject the open withdrawal${a.open_withdrawals.length > 1 ? "s" : ""}</option>` : ""}${a.can_block ? '<option value="block_client">Block the client area</option>' : ""}<option value="tell_owner">Tell the account manager</option></select></label>
            <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="c-btn danger" type="button" data-a="confirm">Confirm risk</button><button class="c-btn" type="button" data-a="dismiss">Dismiss: not a risk</button></div>
            <label style="font-size:12.5px;display:flex;gap:6px;align-items:center"><input type="checkbox" name="same"> When dismissing, also dismiss other open ${esc(a.rule)} alerts of this client</label>
            <p class="muted" style="font-size:12px;margin:0">Confirming doesn't change the account by itself; only the follow-up you pick above is done, and it's logged.</p></form>`
            : `<div class="c-banner">${esc(STATUS[a.status])} by ${esc(a.reviewed_by)}: ${esc(a.note)}</div>`}
          ${a.other_alerts.length ? `<div><div class="c-lab">Other open alerts for this client</div>${a.other_alerts.map(o => `<div style="font-size:13px;padding:3px 0">${sevTag(o.severity)} <button class="c-linkbtn" data-open2="${esc(o.id)}">${esc(o.rule)} ${esc(o.name)}</button></div>`).join("")}</div>` : ""}
          <div><div class="c-lab">History</div>${a.log.map(g => `<div style="font-size:12.5px;padding:3px 0;border-bottom:1px dashed var(--line)"><span class="muted">${fDT(g.at)} · ${esc(g.by)}</span> ${esc(g.text)}</div>`).join("")}</div></div>`;
        $$("[data-open2]", box).forEach(b => b.addEventListener("click", () => detail(b.dataset.open2)));
        const form = $("#rkF", box); if (!form) return;
        // guide ticks are remembered per alert in this browser; "Add to note" writes what was checked
        const rgKey = "rg:" + id, rgGet = () => { try { return JSON.parse(localStorage.getItem(rgKey) || "[]"); } catch { return []; } };
        $$("[data-rgstep]", box).forEach(c => { c.checked = rgGet().includes(Number(c.dataset.rgstep)); c.addEventListener("change", () => { try { localStorage.setItem(rgKey, JSON.stringify($$("[data-rgstep]", box).filter(x => x.checked).map(x => Number(x.dataset.rgstep)))); } catch {} }); });
        const rgBtn = $("#rgNote", box); if (rgBtn) rgBtn.addEventListener("click", () => { const g = C.riskGuide[a.rule], done = $$("[data-rgstep]", box).filter(x => x.checked).map(x => g.steps[Number(x.dataset.rgstep)]);
          if (!done.length) { toast("Tick the steps you checked first"); return; }
          const t = form.elements.note; t.value = (t.value ? t.value.trim() + "\n" : "") + "Checked: " + done.map(x => x.replace(/\.$/, "")).join("; ") + "."; t.focus(); });
        $$("[data-a]", form).forEach(b => b.addEventListener("click", async () => {
          const act = b.dataset.a, note = form.elements.note.value.trim(), then = form.elements.then.value;
          if ((act === "confirm" || act === "dismiss") && note.length < 3) { toast("Write a short note first"); form.elements.note.focus(); return; }
          if (act === "confirm" && then === "reject_withdrawal" && !(await C.confirmBox("Reject withdrawal", "Reject the open withdrawal and tell the client it couldn't be approved after a review?"))) return;
          if (act === "confirm" && then === "block_client" && !(await C.confirmBox("Block client area", "Block this client's client-area login now?"))) return;
          b.disabled = true;
          try { await API.call("reviewRisk", id, { action: act, note, then: act === "confirm" ? then : "", also_same: act === "dismiss" && form.elements.same.checked }); toast({ assign: "Assigned to you", review: "In review", confirm: "Confirmed", dismiss: "Dismissed" }[act]); act === "confirm" || act === "dismiss" ? C.render() : detail(id); }
          catch (e) { toast(e.message); b.disabled = false; }
        }));
      }
      if (sel) detail(sel);
    },
  };

  /* ---------- Settings › Risk rules ---------- */
  C.views.risksettings = {
    title: "Risk rules",
    async render(page, r, alive) {
      style();
      const d = await API.call("riskSettings"); if (!alive()) return;
      const cfg = d.cfg, edit = d.can_edit, dis = edit ? "" : "disabled", grp = r.params.group || "";
      const groups = [...new Set(Object.values(d.rules).map(x => x.group))], gv = grp ? (cfg.groups[grp] || {}) : {};
      page.innerHTML = `<div style="display:grid;gap:16px;max-width:1180px">
        <div class="c-row" style="flex-wrap:wrap;gap:10px"><a href="${C.href("risk")}">← Risk Centre</a><span class="sp"></span><span class="muted" style="font-size:12.5px">Every change is logged. ${edit ? "" : "Only admins and managers can change these."}</span></div>
        <section class="c-card" style="display:grid;gap:10px"><h3>How it runs</h3>
          <label class="c-switch"><input type="checkbox" id="rkTrial" ${cfg.trial ? "checked" : ""} ${dis}><span>Trial mode: alerts on screen only, no emails, withdrawals never held</span></label>
          <div class="c-grid">${C.field("Email for High alerts (at once) and the daily Medium summary", `<input class="c-in" id="rkMail" value="${esc(cfg.alert_emails.join(", "))}" placeholder="risk@abselglobal.com" ${dis}>`)}${C.field("Daily summary at (IST hour)", `<input class="c-in" id="rkHour" type="number" min="0" max="23" value="${esc(cfg.digest_hour)}" style="width:90px" ${dis}>`)}</div>
          <p class="muted" style="font-size:12.5px;margin:0">High: on screen and email at once. Medium: on screen and the daily summary. Watch: on screen only. Missing data shows “Not checked”, never a pass. Amounts in USD (cent accounts ÷ 100), symbol suffixes merged, times in UTC.</p>
          ${edit ? '<div><button class="c-btn pri" id="rkSaveTop" type="button">Save</button></div>' : ""}</section>
        <section class="c-card" style="display:grid;gap:12px"><div class="c-row" style="flex-wrap:wrap;gap:10px"><h3 style="margin:0">Rules and limits</h3><span class="sp"></span>
          <label style="font-size:13px;font-weight:600">Values for <select class="c-in" id="rkGrp" style="width:auto"><option value="">All groups (default)</option>${d.groups.map(g => `<option ${g === grp ? "selected" : ""}>${esc(g)}</option>`).join("")}</select></label></div>
          ${grp ? `<div class="c-banner">Editing values for <b>${esc(grp)}</b>. Empty fields use the default; filled ones override it for accounts in this group only.</div>` : ""}
          ${groups.map(g => `<div><div class="c-lab" style="margin:6px 0">${esc(g)}</div><div style="display:grid;gap:10px">${Object.entries(d.rules).filter(([, x]) => x.group === g).map(([k, x]) => { const on = cfg.on[k] !== false;
            return `<div class="rk-rule ${on ? "" : "off"}" data-rule="${k}"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><label class="c-switch" title="On / off"><input type="checkbox" data-on="${k}" ${on ? "checked" : ""} ${dis || (grp ? "disabled" : "")}><span><b>${k}</b> ${esc(x.name)}</span></label>${sevTag(x.sev)}<span class="muted" style="font-size:12px">${esc(x.when)}</span></div>
              <div class="muted" style="font-size:13px">${esc(x.explain)}</div>
              ${Object.keys(x.params).length ? `<div class="rk-params">${Object.entries(x.params).map(([n, pp]) => `<label>${esc(pp.label)} <input class="c-in" data-p="${k}.${n}" value="${esc(grp ? (gv[k] && gv[k][n] != null ? gv[k][n] : "") : cfg.params[k][n])}" placeholder="${esc(grp ? cfg.params[k][n] : pp.def)}" ${dis}> <span class="muted">${esc(pp.unit)}</span></label>`).join("")}</div>` : '<div class="muted" style="font-size:12px">No numbers to set.</div>'}</div>`; }).join("")}</div></div>`).join("")}
          <div><div class="c-lab" style="margin:6px 0">Next phase (need new data)</div>${Object.entries(d.later).map(([k, v]) => `<div style="font-size:13px;padding:3px 0"><b>${esc(k)}</b> <span class="muted">${esc(v)} · shows as “Not checked”</span></div>`).join("")}</div>
          ${edit ? `<div><button class="c-btn pri" id="rkSave" type="button">${grp ? "Save values for " + esc(grp) : "Save rules and limits"}</button></div>` : ""}</section>
        <section class="c-card" style="display:grid;gap:10px"><h3>Exclusions</h3><p class="muted" style="font-size:13px;margin:0">No alerts for these (house test accounts, family members on one Wi-Fi, office IPs). Each needs a reason; add an end date where you can.</p>
          ${cfg.exclusions.map(e => `<div style="display:flex;gap:10px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:13px"><div style="flex:1"><b>${esc(e.scope === "client" ? "Client" : e.scope === "login" ? "MT5 login" : "IP")}: ${esc(e.label)}</b> · ${esc(e.rules === "all" ? "all rules" : e.rules.join(", "))}<div class="muted">${esc(e.reason)} · ${e.until ? "until " + esc(e.until.slice(0, 10)) : "no end date"} · ${esc(e.by_name)}</div></div>${edit ? `<button class="c-btn sm" data-rmx="${esc(e.id)}">Remove</button>` : ""}</div>`).join("") || '<p class="muted" style="margin:0">None.</p>'}
          ${edit ? `<form id="rkX" class="c-grid" style="align-items:end">${C.field("Exclude", `<select class="c-in" name="scope"><option value="client">Client (email)</option><option value="login">MT5 login</option><option value="ip">IP address (L3)</option></select>`)}${C.field("Value", `<input class="c-in" name="value" placeholder="client@email.com / 44011 / 49.36.1.2">`)}
            ${C.field("Rules (empty = all)", `<input class="c-in mono" name="rules" placeholder="L3, L1">`)}${C.field("Until (optional)", `<input class="c-in" type="date" name="until">`)}${C.field("Reason", `<input class="c-in" name="reason" placeholder="Brothers, same home Wi-Fi">`)}<div><button class="c-btn" type="submit">Add exclusion</button></div></form>` : ""}</section></div>`;
      $("#rkGrp", page).addEventListener("change", e => C.go("risksettings", e.target.value ? { group: e.target.value } : {}));
      $$("[data-on]", page).forEach(b => b.addEventListener("change", () => b.closest(".rk-rule").classList.toggle("off", !b.checked)));
      const save = async body => { try { await API.call("saveRiskSettings", body); toast("Saved"); C.render(); } catch (e) { toast(e.message); } };
      const top = $("#rkSaveTop", page); if (top) top.addEventListener("click", () => save({ trial: $("#rkTrial", page).checked, alert_emails: $("#rkMail", page).value, digest_hour: $("#rkHour", page).value }));
      const sv = $("#rkSave", page); if (sv) sv.addEventListener("click", () => { const params = {}; $$("[data-p]", page).forEach(i => { const [k, n] = i.dataset.p.split("."); params[k] = params[k] || {}; params[k][n] = i.value.trim(); });
        if (grp) return save({ group: { name: grp, params } }); const on = {}; $$("[data-on]", page).forEach(i => { on[i.dataset.on] = i.checked; }); save({ params, on }); });
      const fx = $("#rkX", page); if (fx) fx.addEventListener("submit", e => { e.preventDefault(); const q = n => fx.elements[n].value.trim(); save({ add_exclusion: { scope: q("scope"), value: q("value"), rules: q("rules") ? q("rules").toUpperCase().split(/[,\s]+/).filter(Boolean) : "all", until: q("until"), reason: q("reason") } }); });
      $$("[data-rmx]", page).forEach(b => b.addEventListener("click", () => save({ remove_exclusion: b.dataset.rmx })));
    },
  };

  /* ---------- before approving a withdrawal: the risk check ---------- */
  // resolves to { ok: true, risk_reason } or { ok: false } (cancelled)
  C.riskBeforeApprove = async p => {
    if (p.type !== "withdrawal") return { ok: true };
    let v; try { v = await API.call("riskWithdrawal", p.id); } catch (e) { return { ok: true }; } // not allowed to see risk: approval goes on as before
    const alerts = v.results.filter(x => x.status === "alert"), nc = v.results.filter(x => x.status === "not_checked");
    if (!alerts.length && !nc.length) return { ok: true };
    style();
    return new Promise(res => C.modal({ title: "Risk check before approving", submit: alerts.length ? "Approve anyway" : "Continue",
      body: `<p style="margin-top:0">${esc(p.client ? p.client.name : "")} · ${esc(p.reference)} · <b>$${esc(p.amount)}</b>. ${alerts.length ? `<b style="color:${SEV.High[0]}">${alerts.length} alert${alerts.length > 1 ? "s" : ""}</b>` : "No alerts"}${nc.length ? ` · ${nc.length} not checked` : ""}.</p>${C.riskChecks(v.results)}
        ${v.high ? `<label class="c-lab" style="display:grid;gap:4px;margin-top:12px">${v.trial ? "Why you approve anyway (optional in trial mode)" : "Why you approve anyway (required for High alerts)"}<textarea class="c-in" name="risk_reason" rows="2" placeholder="e.g. Called the client: it's his father's account; manager agreed"></textarea></label>` : ""}
        <p class="muted" style="font-size:12px">The CRM never rejects by itself. Your decision${v.high ? " and reason are" : " is"} logged on the alerts. To stop it, close this and click Reject.</p>`,
      onOpen: el => { const no = () => res({ ok: false }); el.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", no)); document.addEventListener("keydown", function esc0(e) { if (e.key === "Escape") { no(); document.removeEventListener("keydown", esc0); } }); },
      onSubmit: async f => { if (v.high && !v.trial && String(f.risk_reason || "").trim().length < 5) throw new Error("Write why you still approve it."); res({ ok: true, risk_reason: String(f.risk_reason || "").trim() }); } }));
  };
})();
