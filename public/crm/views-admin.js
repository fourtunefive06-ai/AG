/* Absel CRM — Automations, Templates, Messages, Territories, Team, Import, Settings */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, num, fDT, ago, isAdmin, isMgr, isMktMgr, roleLabel, salesUsers, toast, modal, confirmBox, field, inp, sel, chips, listInput, splitList, readForm } = C;
  const meta = () => C.state.meta;
  const stageOpts = () => meta().stages.map(s => [s.id, s.label]);
  const TRIG = { joining_bonus_credited: "A joining bonus is credited in MT5", ftd_bonus_credited: "A first deposit bonus is credited in MT5", deposit_bonus_credited: "A deposit bonus is credited in MT5", lead_created: "A new lead arrives", lead_assigned: "A lead is assigned to an agent", stage_changed: "A lead moves to a stage", call_logged: "A call is logged with an outcome", no_contact: "Nobody has spoken to the lead after X hours", inactive: "An open lead has had no activity for X days", stage_stuck: "A lead stays in a stage for X days (no deposit yet)", whatsapp_reply: "The client replies on WhatsApp", deposit_submitted: "An agent submits a first deposit for verification", demo_given: "A demo account is given", demo_idle: "A demo hasn't been traded for X days", bonus_credited: "A company-funded account is credited", bonus_expiring: "A company-funded account expires within X days", bonus_ended: "A company-funded account ends without a deposit", client_registered: "Someone signs up in the client area", kyc_approved: "Documents are approved", kyc_rejected: "Documents are rejected or new ones asked for", deposit_received: "A client-area deposit is confirmed", registration_incomplete: "A sign-up hasn't finished email or documents after X hours", funded_not_trading: "A funded client hasn't traded after X days", client_dormant: "A funded client has gone dormant" };
  Object.assign(TRIG, { documents_uploaded: "A client finishes uploading documents", account_requested: "A client asks for a live account", account_opened: "A live account is opened", request_declined: "A client's request is declined", withdrawal_requested: "A client asks for a withdrawal", withdrawal_paid: "A withdrawal is paid", card_payment_failed: "A card payment fails or runs out of time", password_changed: "A client changes their password", "2fa_changed": "A client turns two-step login on or off" });
  const ACT = { send_email: "Send email", send_whatsapp: "Send WhatsApp", create_task: "Create follow-up for owner", notify_owner: "Notify the owner", notify_managers: "Notify managers", change_stage: "Move to stage", reassign: "Re-route by territory" };
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");

  /* ======================================================= AUTOMATIONS */
  function describe(a, tpls) {
    const t = a.trigger || {}, c = a.conditions || {};
    let when = TRIG[t.type] || t.type;
    if (t.type === "stage_changed" && t.stages && t.stages.length) when = "A lead moves to " + t.stages.map(s => C.stage(s).label).join(" or ");
    if (t.type === "call_logged" && t.outcomes && t.outcomes.length) when = "A call ends as " + t.outcomes.map(C.outcomeLabel).join(", ");
    if (t.type === "no_contact") when = `Nobody has spoken to the lead after ${plural(t.hours || 24, "hour")}`;
    if (t.type === "inactive") when = `No activity for ${plural(t.days || 7, "day")}`;
    if (t.type === "stage_stuck") when = `A lead stays ${t.stages && t.stages.length ? t.stages.map(s => C.stage(s).label).join(" or ") : "in any open stage"} for ${plural(t.days || 2, "day")}`;
    if (t.type === "registration_incomplete") when = `A client-area sign-up is incomplete after ${plural(t.hours || 24, "hour")}`;
    if (t.type === "funded_not_trading") when = `A funded client hasn't traded after ${plural(t.days || 3, "day")}`;
    if (t.type === "demo_idle") when = `A demo hasn't been traded for ${plural(t.days || 2, "day")}`;
    if (t.type === "bonus_expiring") when = `A company-funded account expires within ${plural(t.days || 5, "day")}`;
    const ifs = [];
    if (c.stages && c.stages.length) ifs.push("stage is " + c.stages.map(s => C.stage(s).label).join("/"));
    if (c.countries && c.countries.length) ifs.push("country is " + c.countries.join("/"));
    if (c.interests && c.interests.length) ifs.push("interest is " + c.interests.join("/"));
    if (c.sources && c.sources.length) ifs.push("source is " + c.sources.join("/"));
    if (c.temperatures && c.temperatures.length) ifs.push("lead is " + c.temperatures.join("/"));
    const then = (a.actions || []).map(x => { const tp = tpls.find(y => y.id === x.template_id); return x.type === "send_email" || x.type === "send_whatsapp" ? `${ACT[x.type]} “${tp ? tp.name : "missing template"}”` : x.type === "create_task" ? `create ${x.task_type} follow-up${x.due_in_hours ? " due in " + plural(x.due_in_hours, "hour") : ""}` : x.type === "change_stage" ? "move to " + C.stage(x.stage).label : (ACT[x.type] || x.type).toLowerCase(); });
    return `<b>When</b> ${esc(when)}${ifs.length ? ` <b>and</b> ${esc(ifs.join(", "))}` : ""}${a.delay_minutes ? ` <b>wait</b> ${esc(a.delay_minutes >= 60 ? (a.delay_minutes / 60).toFixed(a.delay_minutes % 60 ? 1 : 0) + " h" : a.delay_minutes + " min")}` : ""} <b>then</b> ${esc(then.join(", then "))}${a.once_per_lead !== false ? " · once per lead" : ""}`;
  }
  C.views.automations = {
    title: "Automations", mgr: true,
    async render(page, r, alive) {
      const [list, tpls, rep, st] = await Promise.all([API.call("listAutomations"), API.call("listTemplates"), API.call("report", "automation", {}), API.call("getSettings").catch(() => null)]); if (!alive()) return;
      const stats = Object.fromEntries(rep.rules.map(x => [x.id, x]));
      const ch = st && st.channels;
      page.innerHTML = `<div class="c-row"><p class="muted" style="max-width:720px">Automations send WhatsApp and email, book follow-ups and alert people when something happens to a lead. Marketing messages and WhatsApp never go to leads marked Do not contact; transactional emails about their account still do. Most messages wait until quiet hours end (${st ? esc(st.quiet.start) + "–" + esc(st.quiet.end) : "settings"}).</p><span class="sp"></span><button class="c-btn pri" id="aNew">New automation</button></div>
        ${ch ? `<div class="c-banner ${ch.email.configured && ch.whatsapp.configured ? "" : "warn"}">Email: <b>${ch.email.configured ? "connected (" + esc(ch.email.provider) + ")" : ch.email.simulated ? "simulated in this prototype" : "not connected yet"}</b> · WhatsApp: <b>${ch.whatsapp.configured ? "connected" : ch.whatsapp.simulated ? "simulated in this prototype" : "not connected yet"}</b>${!ch.email.configured && !ch.email.simulated ? ". Until a provider is connected, messages are logged as skipped. See Settings." : ""}</div>` : ""}
        <div class="c-tbox">${list.map(a => { const s = stats[a.id] || {}; return `<div class="c-rule"><label class="c-switch" title="${a.active ? "On" : "Off"}"><input type="checkbox" data-toggle="${esc(a.id)}" ${a.active ? "checked" : ""} aria-label="Turn ${esc(a.name)} on or off"></label><div style="min-width:0"><h4>${esc(a.name)}</h4><div class="sum">${describe(a, tpls)}</div><div class="sum mono" style="font-size:11.5px">Last 30 days: ran ${num(s.done || 0)} · skipped ${num(s.skipped || 0)} · waiting ${num(s.pending || 0)} · sent ${num(s.sent || 0)}${s.failed ? " · failed " + num(s.failed) : ""}</div></div><div class="c-row"><button class="c-btn sm" data-edit="${esc(a.id)}">Edit</button></div></div>`; }).join("") || '<div class="c-empty"><b>No automations yet</b></div>'}</div>`;
      $("#aNew").addEventListener("click", () => editor(null, tpls));
      $$("[data-edit]").forEach(b => b.addEventListener("click", () => editor(list.find(x => x.id === b.dataset.edit), tpls)));
      $$("[data-toggle]").forEach(b => b.addEventListener("change", async () => { const a = list.find(x => x.id === b.dataset.toggle); try { await API.call("saveAutomation", Object.assign({}, a, { active: b.checked })); toast(b.checked ? "Automation on" : "Automation off"); } catch (e) { toast(e.message); b.checked = !b.checked; } }));
    },
  };
  function actionRow(i, a, tpls) {
    a = a || { type: "send_email" };
    const tplSel = ch => sel(`actions.${i}.template_id`, [["", "Choose template"]].concat(tpls.filter(t => t.channel === ch).map(t => [t.id, t.name])), a.template_id);
    const params = {
      send_email: tplSel("email"), send_whatsapp: tplSel("whatsapp"),
      create_task: `<div class="c-row" style="flex-wrap:nowrap">${sel(`actions.${i}.task_type`, [["call", "Call"], ["whatsapp", "WhatsApp"], ["email", "Email"]], a.task_type)}${inp(`actions.${i}.title`, a.title || "Follow-up call", 'placeholder="Title"')}${inp(`actions.${i}.due_in_hours`, a.due_in_hours || 0, 'type="number" min="0" style="width:80px" title="Due in hours"')}</div>`,
      notify_owner: inp(`actions.${i}.text`, a.text || "", 'placeholder="Message, e.g. {{full_name}} is waiting"'), notify_managers: inp(`actions.${i}.text`, a.text || "", 'placeholder="Message"'),
      change_stage: `<div class="c-row" style="flex-wrap:nowrap">${sel(`actions.${i}.stage`, stageOpts(), a.stage || "lost")}${inp(`actions.${i}.lost_reason`, a.lost_reason || "", 'placeholder="Lost reason (if Lost)"')}</div>`, reassign: '<span class="muted">Uses the territory rules</span>',
    }[a.type] || "";
    return `<div class="c-actrow" data-row="${i}">${sel(`actions.${i}.type`, Object.entries(ACT), a.type, 'data-atype')}<div>${params}</div><button type="button" class="c-btn sm ghost" data-rm="${i}" aria-label="Remove action">${C.ICONS.x}</button></div>`;
  }
  function editor(a, tpls) {
    const isNew = !a; a = a || { name: "", active: true, trigger: { type: "lead_created" }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email" }] };
    const t = a.trigger, c = a.conditions || {};
    let rows = (a.actions || []).slice();
    const m = modal({
      title: isNew ? "New automation" : "Edit automation", wide: true, submit: "Save automation",
      extra: isNew ? "" : '<button type="button" class="c-btn danger" id="aDel">Delete</button>',
      body: `<div class="c-grid">${field("Name", inp("name", a.name, 'placeholder="e.g. WhatsApp after missed call"'), "full")}
        ${field("When", sel("trigger.type", Object.entries(TRIG), t.type, 'id="aTrig"'), "full")}
        <div class="full" data-tp="stage_changed stage_stuck">${field("Stages", chips("trigger.stages", stageOpts(), t.stages || []))}</div>
        <div class="full" data-tp="call_logged">${field("Outcomes", chips("trigger.outcomes", meta().outcomes.map(o => [o.id, o.label]), t.outcomes || []))}</div>
        <div data-tp="no_contact registration_incomplete">${field("Hours without speaking to the client", inp("trigger.hours", t.hours || 24, 'type="number" min="1"'))}</div>
        <div data-tp="inactive stage_stuck demo_idle bonus_expiring funded_not_trading">${field("Days", inp("trigger.days", t.days || ({ stage_stuck: 2, demo_idle: 2, bonus_expiring: 5, funded_not_trading: 3 }[t.type] || 7), 'type="number" min="1"'))}</div></div>
        <details ${Object.values(c).some(v => v && v.length) ? "open" : ""} style="border:1px solid var(--line);border-radius:10px;padding:10px 12px"><summary style="cursor:pointer;font-weight:700">Only for some leads (optional)</summary><div class="c-grid" style="margin-top:12px">
          ${field("Current stage is", chips("conditions.stages", stageOpts(), c.stages || []), "full")}
          ${field("Lead temperature", chips("conditions.temperatures", [["hot", "Hot"], ["warm", "Warm"], ["cold", "Cold"]], c.temperatures || []), "full")}
          ${field("Countries", listInput("conditions.countries", c.countries, "e.g. Nigeria, Kenya"))}${field("Sources", listInput("conditions.sources", c.sources, "e.g. google, facebook"))}
          ${field("Interests", listInput("conditions.interests", c.interests, "e.g. ECN account"), "full")}</div></details>
        <div class="c-grid">${field("Wait before acting (minutes)", inp("delay_minutes", a.delay_minutes || 0, 'type="number" min="0"'))}<div class="c-field"><span>Options</span><label class="c-switch"><input type="checkbox" name="once_per_lead" ${a.once_per_lead !== false ? "checked" : ""}><span>Run once per lead</span></label><label class="c-switch"><input type="checkbox" name="active" ${a.active !== false ? "checked" : ""}><span>Automation is on</span></label></div></div>
        <div><span style="font-size:12px;font-weight:700;color:var(--muted)">THEN DO</span><div class="c-actlist" id="aActs" style="margin-top:6px"></div><button type="button" class="c-btn sm" id="aAdd" style="margin-top:8px">Add action</button></div>
        <p class="muted" style="font-size:12.5px">Before running, conditions are checked again. If the lead has moved on, the automation skips it.</p>`,
      onOpen: el => {
        const trig = $("#aTrig", el), upd = () => $$("[data-tp]", el).forEach(x => (x.hidden = !x.dataset.tp.split(" ").includes(trig.value)));
        trig.addEventListener("change", upd); upd();
        const box = $("#aActs", el);
        const draw = () => { box.innerHTML = rows.map((x, i) => actionRow(i, x, tpls)).join(""); };
        const sync = () => { const v = readForm($("form", el)); rows = Object.values(v.actions || {}); };
        draw();
        box.addEventListener("change", e => { if (e.target.matches("[data-atype]")) { sync(); const i = Number(e.target.closest("[data-row]").dataset.row); rows[i] = { type: e.target.value }; draw(); } });
        box.addEventListener("click", e => { const b = e.target.closest("[data-rm]"); if (b) { sync(); rows.splice(Number(b.dataset.rm), 1); draw(); } });
        $("#aAdd", el).addEventListener("click", () => { sync(); rows.push({ type: "send_whatsapp" }); draw(); });
        const del = $("#aDel", el); if (del) del.addEventListener("click", async () => { if (!(await confirmBox("Delete automation", `Delete “${a.name}”? Waiting runs are cancelled.`, "Delete"))) return; await API.call("deleteAutomation", a.id); m.close(); toast("Deleted"); C.render(); });
      },
      onSubmit: async v => {
        const payload = { id: a.id, name: v.name, active: v.active, once_per_lead: v.once_per_lead, delay_minutes: v.delay_minutes, trigger: v.trigger, conditions: Object.assign({}, v.conditions, { countries: splitList(v.conditions.countries), sources: splitList(v.conditions.sources), interests: splitList(v.conditions.interests) }), actions: Object.values(v.actions || {}) };
        await API.call("saveAutomation", payload); toast("Automation saved"); C.render();
      },
    });
  }

  /* ========================================================= TEMPLATES */
  const SAMPLE = { first_name: "Kwame", last_name: "Mensah", full_name: "Kwame Mensah", reference: "AG-7K2QX9", interest: "ECN account", country: "Ghana", city: "Accra", agent_name: "Daniel Kariuki", agent_phone: "+971 50 555 0111", agent_email: "daniel@abselglobal.com", company: "Absel Global", register_url: "https://client.abselmarkets.com/register", login_url: "https://client.abselmarkets.com", whatsapp_number: "+447576077989", demo_login: "5001234", demo_server: "AbselGlobal-Demo", download_url: "https://download.mql5.com/mt5setup.exe", login: "44001", server: "AbselGlobal-Live", account_type: "STP", account: "44001", amount: "$500", method: "Bank wire", reason: "The photo of your ID is too blurry", retry_url: "https://abselglobal.com/portal/#deposit", verify_url: "https://abselglobal.com/portal/#verify?t=SAMPLE", reset_url: "https://abselglobal.com/portal/#reset?t=SAMPLE", bonus_expiry_date: "2026-12-31", two_factor_status: "on" };
  const fill = s => String(s || "").replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k) => SAMPLE[k] != null ? SAMPLE[k] : "{{" + k + "}}");
  C.views.templates = {
    title: "Templates", mgr: true,
    async render(page, r, alive) {
      const [list, autos] = await Promise.all([API.call("listTemplates"), API.call("listAutomations").catch(() => [])]); if (!alive()) return;
      const usedBy = t => autos.filter(a => (a.actions || []).some(x => x.template_id === t.id || x.fallback_email_id === t.id)).map(a => a.name);
      const catOf = t => t.system ? "system" : t.category || "marketing", CAT = { transactional: "Transactional", marketing: "Marketing", system: "System" };
      const needsApproval = t => t.channel === "whatsapp" && !t.wa_template_name;
      const q = new URLSearchParams(String((r && r.query) || location.hash.split("?")[1] || "")), f = { ch: q.get("ch") || "", cat: q.get("cat") || "", wa: q.get("wa") || "" };
      page.innerHTML = `<div class="c-row"><p class="muted" style="max-width:720px">Messages agents and automations send. Use variables like <span class="c-kbd">{{first_name}}</span>. WhatsApp templates must also be approved in Meta Business Manager under the same name.</p><span class="sp"></span><button class="c-btn pri" id="tNew">New template</button></div>
        <div class="c-row" style="margin:10px 0">${sel("fCh", [["", "All channels"], ["email", "Email"], ["whatsapp", "WhatsApp"]], f.ch, 'id="fCh" aria-label="Channel" style="width:auto"')}${sel("fCat", [["", "All categories"], ["transactional", "Transactional"], ["marketing", "Marketing"], ["system", "System"]], f.cat, 'id="fCat" aria-label="Category" style="width:auto"')}<label class="c-switch"><input type="checkbox" id="fWa" ${f.wa ? "checked" : ""}><span>Missing WhatsApp approval</span></label></div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:900px"><thead><tr><th>Name</th><th>Channel</th><th>Category</th><th>Used by</th><th>Last edited</th><th>WhatsApp approval</th><th></th></tr></thead><tbody id="tRows"></tbody></table></div></div>`;
      const draw = () => { const rows = list.filter(t => (!f.ch || t.channel === f.ch) && (!f.cat || catOf(t) === f.cat) && (!f.wa || needsApproval(t)));
        $("#tRows").innerHTML = rows.map(t => { const u = usedBy(t); return `<tr><td><b>${esc(t.name)}</b><small>${esc(t.channel === "email" ? t.subject : fill(t.body).slice(0, 80))}</small></td><td>${t.channel === "email" ? "Email" : "WhatsApp"}</td><td>${CAT[catOf(t)]}</td><td style="max-width:240px;font-size:12.5px">${u.length ? esc(u.join(", ")) : /^tpl_(portal_(account|deposit|withdrawal|transfer|kyc_ok|kyc_fix|declined)|ib_|sys_)/.test(t.id) ? '<span class="muted">Sent by the system when the event happens</span>' : '<span class="muted">Not in an automation</span>'}</td><td class="muted" style="white-space:nowrap">${t.updated_at ? esc(String(t.updated_at).slice(0, 10)) : "Never"}</td><td>${t.channel !== "whatsapp" ? '<span class="muted">n/a</span>' : t.wa_template_name ? `<small class="mono">${esc(t.wa_template_name)}</small>` : '<b style="color:var(--warn)">Not approved yet</b>'}</td><td class="r"><button class="c-btn sm" data-edit="${esc(t.id)}">Edit</button></td></tr>`; }).join("") || '<tr><td colspan="7"><div class="c-empty"><b>No templates match</b></div></td></tr>';
        $$("[data-edit]").forEach(b => b.addEventListener("click", () => tplEditor(list.find(x => x.id === b.dataset.edit)))); };
      draw();
      $("#fCh").addEventListener("change", e => { f.ch = e.target.value; draw(); }); $("#fCat").addEventListener("change", e => { f.cat = e.target.value; draw(); }); $("#fWa").addEventListener("change", e => { f.wa = e.target.checked ? "1" : ""; draw(); });
      $("#tNew").addEventListener("click", () => tplEditor(null));
    },
  };
  function tplEditor(t) {
    const isNew = !t; t = t || { channel: "whatsapp", name: "", subject: "", body: "", category: "marketing", preheader: "", wa_template_name: "", wa_language: "en", wa_params: [], wa_header_type: "none", wa_buttons: [] };
    const REQUIRED = { tpl_sys_verify: "verify_url", tpl_sys_reset: "reset_url" }[t.id], btns = [0, 1].map(i => (t.wa_buttons || [])[i] || { type: "quick_reply", text: "", url: "" });
    const m = modal({
      title: isNew ? "New template" : "Edit template", wide: true, submit: "Save template",
      extra: isNew || t.system ? "" : '<button type="button" class="c-btn danger" id="tDel">Delete</button>',
      body: `${t.system ? '<p class="c-banner">This is a system email. You can edit it, but it can\'t be deleted or switched off.</p>' : ""}<div class="c-grid">${field("Name", inp("name", t.name))}${field("Channel", sel("channel", [["whatsapp", "WhatsApp"], ["email", "Email"]], t.channel, 'id="tCh"' + (t.system ? " disabled" : "")))}
        ${t.system ? "" : field("Category", sel("category", [["transactional", "Transactional: account, payment, KYC, security. Sent even to marketing opt-outs"], ["marketing", "Marketing: has an unsubscribe link, respects opt-outs and Do not contact"]], t.category || "marketing"), "full")}
        <label class="c-field full" data-ch="email"><span>Subject</span>${inp("subject", t.subject)}</label>
        <label class="c-field full" data-ch="email"><span>Preheader (optional: the grey preview line in the inbox)</span>${inp("preheader", t.preheader || "", 'maxlength="150"')}</label>
        <p class="full muted" data-ch="email" style="font-size:12.5px;margin:0">The logo, help line, legal line, risk warning and unsubscribe link are added automatically. A line starting with • becomes a list. <span class="c-kbd">{{button:Label|{{login_url}}}}</span> on its own line becomes a button. A line <span class="c-kbd">Terms and conditions:</span> (or <span class="c-kbd">T&amp;C</span>) starts the terms box; write each point as <span class="c-kbd">1.</span> <span class="c-kbd">2.</span> … It ends at the sign-off ("The {{company}} team"), a button or <span class="c-kbd">{{/terms}}</span>.</p>
        <label class="c-field full"><span>Message</span><textarea class="c-ta" name="body" id="tBody" rows="8">${esc(t.body)}</textarea></label>
        <div class="full"><span style="font-size:12px;font-weight:700;color:var(--muted)">INSERT VARIABLE</span><div class="c-varchips" style="margin-top:6px">${meta().template_vars.map(v => `<button type="button" data-var="${v}">{{${v}}}</button>`).join("")}</div></div>
        <label class="c-field" data-ch="whatsapp"><span>Approved Meta template name</span>${inp("wa_template_name", t.wa_template_name, 'placeholder="e.g. absel_intro"')}</label>
        <label class="c-field" data-ch="whatsapp"><span>Template language</span>${inp("wa_language", t.wa_language, 'placeholder="en"')}</label>
        <label class="c-field full" data-ch="whatsapp"><span>Values for {{1}}, {{2}}… in order</span>${listInput("wa_params", t.wa_params, "e.g. first_name, agent_name")}</label>
        <label class="c-field" data-ch="whatsapp"><span>Header</span>${sel("wa_header_type", [["none", "None"], ["text", "Text"], ["image", "Image"]], t.wa_header_type || "none")}</label>
        <label class="c-field" data-ch="whatsapp" data-hd="text"><span>Header text (max 60)</span>${inp("wa_header_text", t.wa_header_text || "", 'maxlength="60"')}</label>
        <label class="c-field" data-ch="whatsapp" data-hd="image"><span>Header image (hosted https JPG or PNG)</span>${inp("wa_header_image_url", t.wa_header_image_url || "", 'placeholder="https://"')}</label>
        <label class="c-field full" data-ch="whatsapp"><span>Footer (max 60)</span>${inp("wa_footer_text", t.wa_footer_text || "", 'maxlength="60" placeholder="Absel Global · FSC licensed"')}</label>
        ${btns.map((b, i) => `<div class="c-grid g3 full" data-ch="whatsapp" style="gap:8px">${field("Button " + (i + 1), sel(`wa_buttons.${i}.type`, [["quick_reply", "Quick reply"], ["url", "URL"]], b.type))}${field("Text (max 25)", inp(`wa_buttons.${i}.text`, b.text, 'maxlength="25"'))}${field("URL", inp(`wa_buttons.${i}.url`, b.url || "", 'placeholder="https://"'))}</div>`).join("")}
        <p class="full c-banner warn" data-ch="whatsapp">These must match the template approved in Meta Business Manager exactly.</p></div>
        <p class="c-banner warn" id="tReq" hidden>This email needs <span class="c-kbd">{{${REQUIRED || ""}}}</span>. If it's missing, the link is added at the end so the client still gets it.</p>
        <div><div class="c-row"><span style="font-size:12px;font-weight:700;color:var(--muted)">PREVIEW WITH SAMPLE DATA</span><span class="sp"></span><span data-ch="email"><button type="button" class="c-btn sm" id="pvDesk">Desktop</button> <button type="button" class="c-btn sm" id="pvPhone">Phone</button></span></div>
          <div data-ch="email" style="margin-top:6px;background:#EEF0F5;border-radius:10px;padding:8px;overflow:auto"><iframe id="tFrame" title="Email preview" sandbox="" style="display:block;margin:0 auto;width:640px;max-width:100%;height:520px;border:0;background:#fff"></iframe></div>
          <div class="c-preview wa" id="tPrev" data-ch="whatsapp" style="margin-top:6px"></div></div>`,
      onOpen: el => {
        const ch = $("#tCh", el), body = $("#tBody", el);
        const val = n => { const i = $(`[name="${n}"]`, el); return i ? i.value : ""; };
        const frame = $("#tFrame", el), showEmail = C.debounce(async () => { if (!frame.isConnected || ch.value !== "email") return; try { const p = await API.call("previewEmail", { id: t.id, subject: val("subject"), preheader: val("preheader"), body: body.value, category: val("category") || t.category, audience: t.audience }); if (frame.isConnected) frame.src = "data:text/html;charset=utf-8," + encodeURIComponent(p.html); } catch (e) { /* the preview catches up on the next keystroke */ } }, 350);
        const showWa = () => { const pv = $("#tPrev", el), kind = val("wa_header_type"); pv.innerHTML = (kind === "image" && val("wa_header_image_url") ? '<div class="muted" style="font-size:12px;border:1px dashed var(--line);padding:18px;text-align:center;margin-bottom:8px">Header image</div>' : kind === "text" && val("wa_header_text") ? `<b style="display:block;margin-bottom:6px">${esc(fill(val("wa_header_text")))}</b>` : "") + `<div style="white-space:pre-wrap">${esc(fill(body.value))}</div>` + (val("wa_footer_text") ? `<small class="muted" style="display:block;margin-top:6px">${esc(val("wa_footer_text"))}</small>` : "") + [0, 1].map(i => val(`wa_buttons.${i}.text`)).filter(Boolean).map(b => `<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--line);text-align:center;font-weight:700">${esc(b)}</div>`).join(""); };
        const upd = () => { $$("[data-ch]", el).forEach(x => (x.hidden = x.dataset.ch !== ch.value)); $$("[data-hd]", el).forEach(x => (x.hidden = ch.value !== "whatsapp" || x.dataset.hd !== val("wa_header_type"))); const req = $("#tReq", el); req.hidden = !REQUIRED || new RegExp("\\{\\{\\s*" + REQUIRED + "\\s*\\}\\}").test(body.value); if (ch.value === "email") showEmail(); else showWa(); };
        $("#pvDesk", el).addEventListener("click", () => { frame.style.width = "640px"; }); $("#pvPhone", el).addEventListener("click", () => { frame.style.width = "360px"; });
        el.addEventListener("input", upd); el.addEventListener("change", upd); ch.addEventListener("change", upd); upd();
        $$("[data-var]", el).forEach(b => b.addEventListener("click", () => { const s = body.selectionStart || body.value.length, tok = "{{" + b.dataset.var + "}}"; body.value = body.value.slice(0, s) + tok + body.value.slice(body.selectionEnd || s); body.focus(); body.selectionStart = body.selectionEnd = s + tok.length; upd(); }));
        const del = $("#tDel", el); if (del) del.addEventListener("click", async () => { if (!(await confirmBox("Delete template", `Delete “${t.name}”? Automations using it will skip that step.`, "Delete"))) return; await API.call("deleteTemplate", t.id); m.close(); toast("Deleted"); C.render(); });
      },
      onSubmit: async v => { await API.call("saveTemplate", Object.assign({ id: t.id, active: true }, v, { channel: t.system ? t.channel : v.channel, wa_params: splitList(v.wa_params), wa_buttons: Object.values(v.wa_buttons || {}) })); toast("Template saved"); C.render(); },
    });
  }

  /* ========================================================== MESSAGES */
  C.views.messages = {
    title: "Messages", mgr: true,
    async render(page, r, alive) {
      const p = r.params, [list, meta] = await Promise.all([API.call("listMessages", p), API.call("meta").catch(() => null)]); if (!alive()) return;
      const q = (meta && meta.send_queue) || null, pe = q && q.paused && q.paused.email;
      const qBar = pe ? `<div class="c-banner" style="border-color:var(--warn)"><b>Email sending is paused until ${esc(fDT(new Date(pe.until).toISOString()))}.</b> ${plural(q.urgent + q.normal, "message")} waiting; they are sent automatically when it resumes (account, payment and KYC emails first).<br><span class="muted">${esc(pe.reason)}</span></div>`
        : q && q.urgent + q.normal > 20 ? `<div class="c-banner">${plural(q.urgent + q.normal, "message")} waiting to be sent (account, payment and KYC messages go first).</div>` : "";
      page.innerHTML = qBar + `<div class="c-filters">${sel("channel", [["", "All channels"], ["whatsapp", "WhatsApp"], ["email", "Email"]], p.channel || "", 'id="mCh"')}${sel("direction", [["", "In and out"], ["out", "Sent"], ["in", "Replies from clients"]], p.direction || "", 'id="mDir"')}${sel("status", [["", "Any status"], ["queued", "Queued"], ["sent", "Sent"], ["delivered", "Delivered"], ["read", "Read"], ["received", "Received"], ["simulated", "Simulated"], ["skipped", "Skipped"], ["blocked", "Blocked"], ["failed", "Failed"]], p.status || "", 'id="mSt"')}</div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:980px"><thead><tr><th>When</th><th>Lead</th><th>Channel</th><th>Message</th><th>Status</th><th>Sent by</th></tr></thead><tbody>${list.map(x => `<tr class="click" data-lead="${esc(x.lead_id)}"><td class="mono">${fDT(x.created_at)}<small>${ago(x.created_at)}</small></td><td>${esc(x.lead ? x.lead.name : "")}<small>${esc(x.to || (x.lead ? x.lead.country : ""))}</small></td><td>${x.channel === "email" ? "Email" : "WhatsApp"}<small>${x.direction === "in" ? "Reply" : "Outgoing"}</small></td><td style="max-width:420px">${x.subject ? `<b>${esc(x.subject)}</b><br>` : ""}<span class="muted">${esc((x.body || "").slice(0, 140))}</span></td><td><span class="c-pill plain" style="--c:${C.msgColor(x.status)}">${esc(x.status)}</span>${x.error ? `<small>${esc(x.error)}</small>` : ""}</td><td>${x.rule_name ? "Automation<small>" + esc(x.rule_name) + "</small>" : x.direction === "in" ? "Client" : esc(C.userName(x.user_id))}</td></tr>`).join("")}</tbody></table></div>${list.length ? "" : '<div class="c-empty"><b>No messages</b></div>'}</div>`;
      [["mCh", "channel"], ["mDir", "direction"], ["mSt", "status"]].forEach(([id, k]) => $("#" + id).addEventListener("change", e => C.go("messages", Object.assign({}, p, { [k]: e.target.value }))));
      $$("tr[data-lead]").forEach(tr => tr.addEventListener("click", () => C.go("lead/" + tr.dataset.lead)));
    },
    refresh(page, r, alive) { return this.render(page, r, alive); },
  };

  /* ======================================================= TERRITORIES */
  const INTERESTS = ["ECN account", "STP account", "Islamic (swap-free) account", "Cent account", "Introducing Broker (IB)", "PAMM / MAM"];
  C.views.territories = {
    title: "Territories", mgr: true,
    async render(page, r, alive) {
      const [rules, users, st] = await Promise.all([API.call("listRules"), API.call("listUsers"), API.call("getSettings").catch(() => ({}))]); if (!alive()) return;
      const agents = users.filter(u => u.role === "agent" || u.role === "manager");
      const name = id => (users.find(u => u.id === id) || {}).name || "Removed user";
      const sum = rl => { const m = rl.match || {}, parts = []; [["countries", "Country"], ["cities", "City"], ["areas", "Area"], ["sources", "Source"], ["interests", "Interest"], ["languages", "Language"]].forEach(([k, lb]) => { if (m[k] && m[k].length) parts.push(`<b>${lb}:</b> ${esc(m[k].join(", "))}`); }); return parts.join(" · ") || "<b>Any lead</b>"; };
      page.innerHTML = `<div class="c-row"><p class="muted" style="max-width:760px">A new lead goes to the first territory it matches, top to bottom. Put specific rules (a city) above general ones (a country). Agents only see leads assigned to them. Leads that match nothing ${st.fallback === "round_robin_all" ? "are shared round-robin across all agents" : "wait in the Unassigned pool"} (change this in Settings).</p><span class="sp"></span><button class="c-btn" id="tPool">Assign unassigned leads now</button><button class="c-btn pri" id="tNew">New territory</button></div>
        <div class="c-tbox">${rules.map((rl, i) => `<div class="c-rule"><div style="display:grid;gap:4px"><button class="c-btn sm ghost" data-up="${i}" ${i ? "" : "disabled"} aria-label="Move up">▲</button><button class="c-btn sm ghost" data-down="${i}" ${i < rules.length - 1 ? "" : "disabled"} aria-label="Move down">▼</button></div><div style="min-width:0"><h4>${i + 1}. ${esc(rl.name)} ${rl.active ? "" : '<span class="c-tag">OFF</span>'}</h4><div class="sum">${sum(rl)}</div><div class="sum"><b>Agents:</b> ${rl.agents.length ? rl.agents.map(id => esc(name(id))).join(", ") : '<span style="color:var(--down)">none, so leads skip this territory</span>'} · ${rl.method === "least_loaded" ? "fewest open leads first" : "round robin"}</div></div><button class="c-btn sm" data-edit="${esc(rl.id)}">Edit</button></div>`).join("") || '<div class="c-empty"><b>No territories yet</b>Create one per country, city or desk.</div>'}</div>
        <div class="c-card"><h3>Test routing</h3><div class="c-filters"><input class="c-in" id="trC" placeholder="Country, e.g. Nigeria"><input class="c-in" id="trCity" placeholder="City, e.g. Lagos"><input class="c-in" id="trS" placeholder="Source, e.g. google"><button class="c-btn" id="trGo">Check</button></div><p id="trOut" class="muted" style="margin-top:10px"></p></div>`;
      $("#tNew").addEventListener("click", () => ruleEditor(null, agents, rules.length));
      $$("[data-edit]").forEach(b => b.addEventListener("click", () => ruleEditor(rules.find(x => x.id === b.dataset.edit), agents)));
      const move = async (i, j) => { const a = rules[i], b = rules[j]; await API.call("saveRule", Object.assign({}, a, { priority: j })); await API.call("saveRule", Object.assign({}, b, { priority: i })); for (let k = 0; k < rules.length; k++) if (k !== i && k !== j && rules[k].priority !== k) await API.call("saveRule", Object.assign({}, rules[k], { priority: k })); C.render(); };
      $$("[data-up]").forEach(b => b.addEventListener("click", () => move(Number(b.dataset.up), Number(b.dataset.up) - 1)));
      $$("[data-down]").forEach(b => b.addEventListener("click", () => move(Number(b.dataset.down), Number(b.dataset.down) + 1)));
      $("#tPool").addEventListener("click", async () => { try { const x = await API.call("reassignPool"); toast(x.assigned ? `${x.assigned} leads assigned` : "No unassigned leads matched a territory"); } catch (e) { toast(e.message); } });
      $("#trGo").addEventListener("click", () => {
        const lead = { country: $("#trC").value.trim().toLowerCase(), city: $("#trCity").value.trim().toLowerCase(), source: $("#trS").value.trim().toLowerCase() || "direct" };
        const ok = (list, v) => !list || !list.length || list.map(x => x.toLowerCase()).includes(v);
        const hit = rules.find(rl => rl.active && ok(rl.match.countries, lead.country) && ok(rl.match.cities, lead.city) && ok(rl.match.sources, lead.source) && !(rl.match.areas || []).length && !(rl.match.interests || []).length && !(rl.match.languages || []).length && rl.agents.some(id => { const u = users.find(x => x.id === id); return u && u.active && u.accepts_leads; }));
        $("#trOut").innerHTML = hit ? `Goes to <b>${esc(hit.name)}</b>: ${hit.agents.map(id => esc(name(id))).join(", ")} (${hit.method === "least_loaded" ? "fewest open leads" : "round robin"}).` : `No territory matches, so the lead ${st.fallback === "round_robin_all" ? "is shared round-robin across all agents" : "waits in the Unassigned pool"}.`;
      });
    },
  };
  function ruleEditor(rl, agents, count) {
    const isNew = !rl; rl = rl || { name: "", active: true, method: "round_robin", match: {}, agents: [], priority: count || 0 };
    const mt = rl.match || {};
    const m = modal({
      title: isNew ? "New territory" : "Edit territory", wide: true, submit: "Save territory",
      extra: isNew ? "" : '<button type="button" class="c-btn danger" id="rDel">Delete</button>',
      body: `<div class="c-grid">${field("Name", inp("name", rl.name, 'placeholder="e.g. Nigeria · Lagos"'))}${field("Share leads", sel("method", [["round_robin", "Round robin (take turns)"], ["least_loaded", "Fewest open leads first"]], rl.method))}
        ${field("Countries", listInput("countries", mt.countries, "e.g. Nigeria"), "full")}
        ${field("Cities (optional)", listInput("cities", mt.cities, "e.g. Lagos, Abuja"))}${field("Areas (optional)", listInput("areas", mt.areas, "e.g. Lekki, Ikeja"))}
        ${field("Sources (optional)", listInput("sources", mt.sources, "e.g. google, ib-partner"))}${field("Languages (optional)", listInput("languages", mt.languages, "e.g. Arabic"))}
        ${field("Interests (optional)", chips("interests", INTERESTS, mt.interests || []), "full")}
        ${field("Agents in this territory", agents.length ? chips("agents", agents.map(u => [u.id, u.name + (u.active ? "" : " (inactive)")]), rl.agents) : '<p class="muted">Add agents in Team first.</p>', "full")}
        <label class="c-switch full"><input type="checkbox" name="active" ${rl.active ? "checked" : ""}><span>Territory is active</span></label></div>
        <p class="muted" style="font-size:12.5px">Empty fields match any lead. Every filled field must match.</p>`,
      onOpen: el => { const del = $("#rDel", el); if (del) del.addEventListener("click", async () => { if (!(await confirmBox("Delete territory", `Delete “${rl.name}”? Existing leads keep their owner.`, "Delete"))) return; await API.call("deleteRule", rl.id); m.close(); toast("Deleted"); C.render(); }); },
      onSubmit: async v => { await API.call("saveRule", { id: rl.id, name: v.name, method: v.method, active: v.active, priority: rl.priority, agents: v.agents || [], match: { countries: splitList(v.countries), cities: splitList(v.cities), areas: splitList(v.areas), sources: splitList(v.sources), languages: splitList(v.languages), interests: v.interests || [] } }); toast("Territory saved"); C.render(); },
    });
  }

  /* ============================================================== TEAM */
  const EVENT = { login_ok: ["Signed in", "var(--up)"], login_bad_password: ["Wrong password", "var(--warn)"], login_bad_code: ["Wrong 2-step code", "var(--warn)"], login_unknown: ["Unknown username", "var(--warn)"], login_unknown_user: ["Unknown username", "var(--warn)"], login_locked: ["Tried while locked", "var(--down)"], login_inactive: ["Inactive account tried", "var(--warn)"], account_locked: ["Account locked", "var(--down)"], password_changed: ["Changed password", "var(--cta)"], password_change_failed: ["Wrong current password", "var(--warn)"], "2fa_enabled": ["Turned on 2-step", "var(--up)"], "2fa_disabled": ["Turned off 2-step", "var(--warn)"], admin_unlock: ["Unlocked by admin", "var(--cta)"], admin_signout: ["Signed out everywhere", "var(--cta)"], admin_reset_2fa: ["2-step reset by admin", "var(--warn)"], user_created: ["Account created", "var(--cta)"], user_updated: ["Account changed by admin", "var(--cta)"], profile_updated: ["Own account updated", "var(--cta)"], backup_downloaded: ["Downloaded full backup", "var(--warn)"] };
  const badges = u => [u.locked ? '<span class="c-tag">LOCKED</span>' : "", u.totp_enabled ? '<span class="c-tag info">2-STEP</span>' : "", u.must_change_password ? '<span class="c-tag">TEMP PASSWORD</span>' : "", !u.has_password ? '<span class="c-tag">NO PASSWORD</span>' : "", u.sample ? '<span class="c-tag info">SAMPLE</span>' : ""].join("");
  C.views.team = {
    title: "Team", mgr: true,
    async render(page, r, alive) {
      const tab = r.params.tab === "security" && isAdmin() ? "security" : "people";
      const users = await API.call("listUsers"); const logins = tab === "security" ? await API.call("listLogins", {}) : []; if (!alive()) return;
      page.innerHTML = `<nav class="c-tabs"><a href="${C.href("team")}" class="${tab === "people" ? "on" : ""}">People</a>${isAdmin() ? `<a href="${C.href("team?tab=security")}" class="${tab === "security" ? "on" : ""}">Sign-in activity</a>` : ""}</nav>` + (tab === "people" ? `
        <div class="c-row"><p class="muted" style="max-width:860px"><b>Sales agents</b> call and convert only their own leads. <b>Sales managers</b> see every lead, verify deposits, review calls and run territories. <b>Marketing executives</b> run campaigns and draft broadcasts; <b>marketing managers</b> also approve broadcasts and import or export leads. Marketing can view leads but can't call or move them. <b>Admins</b> manage the team, security and settings.</p><span class="sp"></span>${isAdmin() ? '<button class="c-btn pri" id="uNew">Add team member</button>' : ""}</div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:980px"><thead><tr><th>Name</th><th>Role</th><th>Territories</th><th class="r">Open leads</th><th>New leads</th><th>FTD target</th><th>Last sign-in</th><th></th></tr></thead><tbody>${users.map(u => `<tr><td style="white-space:nowrap"><b>${esc(u.name)}</b>${badges(u)}<small>${esc(u.username)}${u.email ? " · " + esc(u.email) : ""}</small></td><td>${esc(roleLabel(u.role))}${u.active ? "" : '<small style="color:var(--down)">Inactive</small>'}<small>${esc(u.team || "")}${u.extension ? " · ext " + esc(u.extension) : ""}</small></td><td>${esc(u.territories.join(", ") || "—")}</td><td class="num">${num(u.open_leads)}</td><td>${!["agent", "manager"].includes(u.role) ? "—" : u.accepts_leads ? "Receiving" : '<span style="color:var(--warn)">Paused</span>'}</td><td class="mono">${u.target_ftd || "—"}</td><td>${u.last_login_at ? ago(u.last_login_at) : "Never"}</td><td class="r">${isAdmin() ? `<button class="c-btn sm" data-edit="${esc(u.id)}">Manage</button>` : ""}</td></tr>`).join("")}</tbody></table></div></div>` : `
        <p class="muted">Every sign-in, failed attempt, lockout and security change, newest first. Repeated failures from one IP can mean someone is guessing passwords.</p>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:900px"><thead><tr><th>When</th><th>Event</th><th>Account</th><th>IP address</th><th>Device</th><th>By</th></tr></thead><tbody>${logins.map(l => { const ev = EVENT[l.event] || [l.event, "var(--muted)"]; return `<tr><td class="mono">${fDT(l.created_at)}<small>${ago(l.created_at)}</small></td><td><span class="c-pill plain" style="--c:${ev[1]}">${esc(ev[0])}</span></td><td>${esc(l.name || "")}<small class="mono">${esc(l.username || "")}</small></td><td class="mono">${esc(l.ip || "—")}</td><td style="max-width:280px"><small>${esc((l.ua || "").slice(0, 90))}</small></td><td>${esc(l.by_name || "")}</td></tr>`; }).join("")}</tbody></table></div>${logins.length ? "" : '<div class="c-empty"><b>No sign-in activity yet</b></div>'}</div>`);
      const nb = $("#uNew"); if (nb) nb.addEventListener("click", () => userEditor(null));
      $$("[data-edit]").forEach(b => b.addEventListener("click", () => userEditor(users.find(x => x.id === b.dataset.edit))));
    },
  };
  function userEditor(u) {
    const isNew = !u, self = u && u.id === C.state.user.id; u = u || { role: "agent", active: true, accepts_leads: true, languages: [] };
    const acts = isNew ? "" : `<div class="c-card" style="background:var(--bg);display:grid;gap:10px"><b>Security</b><div class="c-row" style="font-size:13px">${u.locked ? `<span style="color:var(--down)">Locked until ${esc(fDT(u.locked_until))}</span>` : `<span class="muted">Not locked</span>`} · <span class="muted">${u.totp_enabled ? "Two-step verification on" : "Two-step verification off"}</span> · <span class="muted">Password ${u.password_changed_at ? "changed " + esc(ago(u.password_changed_at)) : u.has_password ? "set" : "not set"}</span></div>
      <div class="c-row">${u.locked ? '<button type="button" class="c-btn sm" data-ua="unlock">Unlock now</button>' : ""}${!self ? '<button type="button" class="c-btn sm" data-ua="signout">Sign out everywhere</button>' : ""}${u.totp_enabled && !self ? '<button type="button" class="c-btn sm danger" data-ua="reset_2fa">Reset two-step</button>' : ""}</div></div>`;
    const m = modal({
      title: isNew ? "Add team member" : u.name, wide: true, submit: isNew ? "Add" : "Save",
      body: `<div class="c-grid">${field("Full name", inp("name", u.name || ""))}${field("Username (for sign-in)", inp("username", u.username || "", 'autocomplete="off" autocapitalize="none"'))}
        ${field("Email", inp("email", u.email || "", 'type="email"'))}${field("Phone (shown to clients in messages)", inp("phone", u.phone || ""))}
        ${field("Role", sel("role", [["agent", "Sales agent"], ["manager", "Sales manager"], ["marketing", "Marketing executive"], ["marketing_manager", "Marketing manager"], ["operations", "Operations"], ["compliance", "Compliance"], ["admin", "Admin"]], u.role, self ? "disabled" : ""))}${field("Team / desk", inp("team", u.team || "", 'placeholder="e.g. West Africa desk"'))}
        ${field("Languages", listInput("languages", u.languages, "e.g. Arabic, English"))}${field("Phone extension (click-to-call)", inp("extension", u.extension || "", 'placeholder="e.g. 201"'))}
        ${field("Monthly FTD target", inp("target_ftd", u.target_ftd || "", 'type="number" min="0"'))}${field("Monthly FTD amount target (USD)", inp("target_amount", u.target_amount || "", 'type="number" min="0" step="500"'))}
        ${self ? "" : `${field(isNew ? "Starting password" : "Set a new password (leave empty to keep the current one)", '<input class="c-in" type="password" name="password" autocomplete="new-password">', "full")}
        <p class="muted full" style="font-size:12.5px">At least 10 characters, with letters and numbers. Share it with the person privately, e.g. in person or by phone, not by email.</p>
        <label class="c-switch full"><input type="checkbox" name="must_change_password" checked><span>Ask them to choose their own password at first sign-in</span></label>`}
        <label class="c-switch"><input type="checkbox" name="active" ${u.active ? "checked" : ""} ${self ? "disabled" : ""}><span>Active (can sign in)</span></label><label class="c-switch"><input type="checkbox" name="accepts_leads" ${u.accepts_leads ? "checked" : ""}><span>Receives new leads</span></label></div>
        ${self ? '<p class="muted" style="font-size:12.5px">Change your own password and two-step verification from the account menu at the top right.</p>' : ""}${acts}`,
      onOpen: el => $$("[data-ua]", el).forEach(b => b.addEventListener("click", async () => {
        const a = b.dataset.ua, msg = { unlock: ["Unlock account", `Let ${u.name} try signing in again now?`, "Unlock"], signout: ["Sign out everywhere", `End all of ${u.name}'s sessions on every device? They'll need to sign in again.`, "Sign out"], reset_2fa: ["Reset two-step verification", `Remove ${u.name}'s authenticator? Use this if they lost their phone. If their role requires two-step, they'll set it up again at next sign-in.`, "Reset"] }[a];
        if (!(await confirmBox(msg[0], msg[1], msg[2], a === "reset_2fa"))) return;
        try { await API.call("adminUserAction", u.id, a); toast("Done"); m.close(); C.render(); } catch (e) { toast(e.message); }
      })),
      onSubmit: async v => { const payload = Object.assign({ id: u.id }, v, { languages: splitList(v.languages) }); if (!payload.password) { delete payload.password; delete payload.must_change_password; } await API.call("saveUser", payload); toast(isNew ? "Account created" : "Saved"); await C.updateBadges(); C.render(); },
    });
  }

  /* ============================================================ IMPORT */
  function parseCsv(text) {
    const rows = []; let row = [], cur = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true; else if (ch === "," || ch === ";" || ch === "\t") { row.push(cur); cur = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim()));
  }
  const MAP = { first_name: ["first name", "firstname", "first_name", "name"], last_name: ["last name", "lastname", "last_name", "surname"], email: ["email", "e-mail", "mail"], dial_code: ["dial code", "dial_code", "country code", "code"], phone: ["phone", "mobile", "phone number", "whatsapp", "tel"], country: ["country"], city: ["city", "town"], area: ["area", "region", "district"], interest: ["interest", "product", "account type"], utm_source: ["source", "utm_source", "lead source"], utm_campaign: ["campaign", "utm_campaign"], language: ["language"] };
  C.views.import = {
    title: "Import leads", mgr: true,
    async render(page) {
      page.innerHTML = `<div class="c-card" style="display:grid;gap:12px;max-width:900px"><h3>Import from a spreadsheet</h3><p class="muted">Upload a CSV (save your Excel or Google Sheet as CSV). Columns are matched by header: first name, last name, email, dial code, phone, country, city, area, interest, source, campaign.</p>
        <input type="file" accept=".csv,text/csv" id="iFile" class="c-in"><textarea class="c-ta" id="iText" rows="6" placeholder="…or paste CSV here, header row first"></textarea>
        <div class="c-grid g3">
          ${field("Give the leads to", sel("owner", [["", "Route by territory"]].concat(salesUsers().map(u => [u.id, u.name])), "", 'id="iOwner"'))}
          ${field("If a lead already exists (same phone or email)", sel("existing", [["update", "Update it and assign it (no duplicate)"], ["skip", "Skip it"], ["repeat", "Create a repeat lead (old behaviour)"]], "update", 'id="iExisting"'))}
          ${field("Upload name (to find this batch later)", inp("batch", "", 'id="iBatch" placeholder="e.g. Dubai list – 3 Dec" maxlength="80"'))}
        </div>
        <label class="c-switch"><input type="checkbox" id="iTakeBack"><span>Before assigning, take this agent's untouched leads back to the unassigned pool</span></label>
        <p class="muted" style="font-size:12.5px;margin-top:-4px">Only <b>untouched</b> leads ever move between agents: never called, no follow-up booked, no agent notes or messages, not registered, no deposit. A lead someone is working stays with them and is listed in the preview. Imported leads get <b>no automatic welcome email or WhatsApp</b>.</p>
        <div class="c-row"><span class="sp"></span><button class="c-btn" id="iPrev">Preview</button></div>
        <div id="iOut"></div></div>`;
      let parsed = [];
      const owner = () => $("#iOwner").value || undefined;
      const syncTake = () => { $("#iTakeBack").disabled = !owner(); if (!owner()) $("#iTakeBack").checked = false; };
      $("#iOwner").addEventListener("change", () => { syncTake(); if (parsed.length) preview(); }); syncTake();
      ["iExisting", "iTakeBack"].forEach(id => $("#" + id).addEventListener("change", () => { if (parsed.length) preview(); }));
      const opts = dry => ({ owner_id: owner(), existing: $("#iExisting").value, batch: $("#iBatch").value.trim() || undefined, take_back: $("#iTakeBack").checked, dry_run: dry });
      const keptTable = res => res.kept.length ? `<details style="margin-top:8px"><summary>${plural(res.kept.length, "lead")} stay with the agent working them</summary><div class="c-scroll"><table class="c-table" style="margin-top:6px"><thead><tr><th>Lead</th><th>Agent</th><th>Why it stays</th></tr></thead><tbody>${res.kept.slice(0, 200).map(k => `<tr><td>${esc(k.name)}<small class="mono">${esc(k.reference)}</small></td><td>${esc(k.owner)}</td><td>${esc(k.reason)}</td></tr>`).join("")}</tbody></table></div></details>` : "";
      const summary = (res, done) => `<ul style="margin:6px 0 0 18px;line-height:1.7">
          <li><b>${num(res.created)}</b> new lead${res.created === 1 ? "" : "s"} ${done ? "created" : "will be created"}</li>
          ${res.existing ? `<li><b>${num(res.existing)}</b> already in the CRM${res.skipped ? ` · ${num(res.skipped)} skipped` : ` · ${done ? "updated" : "will be updated"}, no duplicates`}</li>` : ""}
          ${res.assigned ? `<li><b>${num(res.assigned)}</b> existing lead${res.assigned === 1 ? "" : "s"} ${done ? "assigned" : "will be assigned"}${res.moved_from_others ? ` (${num(res.moved_from_others)} untouched from other agents)` : ""}</li>` : ""}
          ${res.same_owner ? `<li>${num(res.same_owner)} already with this agent</li>` : ""}
          ${res.kept.length ? `<li><b>${num(res.kept.length)}</b> stay with the agent working them</li>` : ""}
          ${res.took_back ? `<li><b>${num(res.took_back)}</b> untouched lead${res.took_back === 1 ? "" : "s"} ${done ? "taken back" : "will be taken back"} from this agent first</li>` : ""}
          ${res.in_file_repeats ? `<li>${num(res.in_file_repeats)} repeated row${res.in_file_repeats === 1 ? "" : "s"} in the file ignored</li>` : ""}
          ${res.failed.length ? `<li style="color:var(--warn)">${num(res.failed.length)} row${res.failed.length === 1 ? "" : "s"} with problems</li>` : ""}</ul>
        ${keptTable(res)}${res.failed.length ? `<details style="margin-top:8px"><summary>Rows with problems</summary><table class="c-table" style="margin-top:6px"><thead><tr><th>Row</th><th>Problem</th></tr></thead><tbody>${res.failed.slice(0, 100).map(f => `<tr><td class="mono">${f.row}</td><td>${esc(f.error)}</td></tr>`).join("")}</tbody></table></details>` : ""}`;
      $("#iFile").addEventListener("change", e => { const f = e.target.files[0]; if (!f) return; if (!$("#iBatch").value) $("#iBatch").value = f.name.replace(/\.csv$/i, "").slice(0, 80); const rd = new FileReader(); rd.onload = () => { $("#iText").value = String(rd.result); preview(); }; rd.readAsText(f); });
      const preview = async () => {
        const rows = parseCsv($("#iText").value.trim()); if (rows.length < 2) { $("#iOut").innerHTML = '<p class="muted">Add a header row and at least one lead.</p>'; return; }
        const head = rows[0].map(h => h.trim().toLowerCase()), idx = {};
        Object.entries(MAP).forEach(([k, names]) => { const i = head.findIndex(h => names.includes(h)); if (i >= 0) idx[k] = i; });
        parsed = rows.slice(1).map(r => { const o = {}; Object.entries(idx).forEach(([k, i]) => (o[k] = (r[i] || "").trim())); if (o.first_name && !o.last_name && o.first_name.includes(" ")) { const p = o.first_name.split(" "); o.first_name = p.shift(); o.last_name = p.join(" "); } if (o.phone && !o.dial_code && o.phone.startsWith("+")) { o.dial_code = "+"; } return o; });
        const cols = Object.keys(idx);
        $("#iOut").innerHTML = `<p><b>${parsed.length} rows</b> · matched columns: ${cols.map(esc).join(", ") || "none"}${!idx.phone || !idx.country ? ' <span style="color:var(--warn)">Phone and country are required.</span>' : ""}</p><div class="c-scroll"><table class="c-table"><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${parsed.slice(0, 5).map(r => `<tr>${cols.map(c => `<td>${esc(r[c])}</td>`).join("")}</tr>`).join("")}</tbody></table></div><div id="iPlan" class="c-banner" style="margin-top:10px">Checking against the CRM…</div>`;
        let plan;
        try { plan = await API.call("importLeads", parsed, opts(true)); } catch (e) { $("#iPlan").textContent = e.message; return; }
        $("#iPlan").innerHTML = `<b>What will happen</b> (upload “${esc(plan.batch)}”)${summary(plan, false)}<p style="margin-top:10px"><button class="c-btn pri" id="iGo">Import now</button></p>`;
        $("#iGo").addEventListener("click", async () => { $("#iGo").disabled = true; try { const res = await API.call("importLeads", parsed, opts(false)); $("#iOut").innerHTML = `<div class="c-banner"><b>Upload “${esc(res.batch)}” done.</b>${summary(res, true)}</div><p style="margin-top:10px"><a class="c-btn" href="${C.href("leads?" + new URLSearchParams({ batch: res.batch }))}">View this upload's leads</a></p>`; C.updateBadges(); } catch (e) { toast(e.message); $("#iGo").disabled = false; } });
      };
      $("#iPrev").addEventListener("click", preview);
    },
  };

  /* ========================================================== WEBSITE SETTINGS */
  C.views.websitesettings = {
    title: "Website settings", mgr: true,
    async render(page, r, alive) {
      // The page itself holds the original text, so read it from there: the form always shows what's really on the website
      const FX = window.ABSEL_FIELDS, [s, html] = await Promise.all([API.call("getSettings"), fetch("/", { cache: "no-store" }).then(x => { if (!x.ok) throw new Error("Couldn't read the website"); return x.text(); })]); if (!alive()) return;
      const pageDoc = new DOMParser().parseFromString(html, "text/html"), w = s.website || {}, saved = w.content || {};
      const defaults = Object.fromEntries(FX.FIELDS.map(x => [x.k, FX.read(pageDoc, x)])), faqDefault = FX.readFaq(pageDoc);
      const fieldFor = x => { const v = saved[x.k] || defaults[x.k]; return field(x.l, x.long || x.lines ? `<textarea class="c-ta" name="c_${esc(x.k)}" data-ck="${esc(x.k)}" rows="${x.long ? 3 : 3}">${esc(v)}</textarea>` : inp("c_" + x.k, v, `data-ck="${esc(x.k)}"`), x.long || x.lines || x.href ? "full" : ""); };
      const sections = [...new Set(FX.FIELDS.map(x => x.section))];
      const fold = (title, body, open) => `<details class="c-card" style="padding:14px 18px"${open ? " open" : ""}><summary style="cursor:pointer;font-weight:700;font-size:14px">${esc(title)}</summary><div style="display:grid;gap:14px;margin-top:14px">${body}</div></details>`;
      const grid = list => `<div class="c-grid">${list.map(fieldFor).join("")}</div>`;
      const inSection = t => FX.FIELDS.filter(x => x.section === t);
      const faqRow = i => `<div class="c-card" data-faq style="display:grid;gap:8px;padding:12px">${field("Question", `<input class="c-in" data-q value="${esc(i.q)}">`)}${field("Answer", `<textarea class="c-ta" data-a rows="3">${esc(i.a)}</textarea>`)}<div><button type="button" class="c-btn sm" data-faq-del>Remove this question</button></div></div>`;
      const mk = (w.markets && w.markets.length ? w.markets : FX.MARKETS);
      const mkRow = (m, i) => `<div class="c-card" data-mk="${i}" style="display:grid;gap:8px;padding:12px"><b>${esc(m.k)}</b>${field("Title", `<input class="c-in" data-t value="${esc(m.t)}">`)}${field("Text", `<textarea class="c-ta" data-d rows="2">${esc(m.d)}</textarea>`)}${field("Points (one per line)", `<textarea class="c-ta" data-p rows="3">${esc(m.pts.join("\n"))}</textarea>`)}${field("Instruments (one per line: name | description)", `<textarea class="c-ta" data-r rows="5">${esc(m.rows.map(r => r[0] + " | " + r[1]).join("\n"))}</textarea>`)}</div>`;
      const num = (k, d) => (w[k] !== undefined ? w[k] : d), B = FX.BEHAVIOUR;
      page.innerHTML = `<form id="wsForm" style="display:grid;gap:12px;max-width:900px" novalidate>
        <div class="c-card"><h3>abselglobal.com</h3><p class="muted" style="font-size:12.5px">Everything here changes on the website as soon as you save. Click a section to open it. Leave a field empty to go back to the original text.</p></div>
        ${fold("Contact details and links", `<p class="muted" style="font-size:12.5px">Emails, WhatsApp messages and the client area use the WhatsApp number, support email and links too, so they change as well.</p><div class="c-grid">${field("Company WhatsApp number (with country code)", inp("whatsapp_number", s.whatsapp_number))}${field("Support email", inp("support_email", s.support_email))}${inSection("Contact details").map(fieldFor).join("")}${field("Registration link (Open account buttons)", inp("register_url", s.register_url), "full")}${field("Client area link (Log in buttons)", inp("login_url", s.login_url), "full")}${field("Public website address", inp("site_url", s.site_url), "full")}</div><p class="muted" style="font-size:12.5px">The public website address doesn't change what the website shows. It builds the unsubscribe links, partner links and the logo in emails, so change it only if the website itself moves.</p>`, true)}
        ${fold("Popup and live prices", `<div class="c-grid g3">${field("Open the popup after (seconds, 0 = never)", inp("popup_delay", num("popup_delay", B.popup_delay), 'type="number" min="0" max="600"'))}<label class="c-switch"><input type="checkbox" name="exit_intent" ${num("exit_intent", B.exit_intent) ? "checked" : ""}><span>Open the popup when a desktop visitor is about to leave</span></label><label class="c-switch"><input type="checkbox" name="live_ticker" ${num("live_ticker", B.live_ticker) ? "checked" : ""}><span>Show the live price tape</span></label></div>`)}
        ${sections.filter(t => t !== "Contact details").map(t => fold(t, grid(inSection(t)) + (t === "Markets section" ? `<h4 style="margin:6px 0 0">Market tabs</h4>${mk.map(mkRow).join("")}` : "") + (t === "FAQ section" ? `<h4 style="margin:6px 0 0">Questions</h4><div id="wsFaq" style="display:grid;gap:10px">${(w.faq && w.faq.length ? w.faq : faqDefault).map(faqRow).join("")}</div><div><button type="button" class="c-btn sm" id="wsFaqAdd">Add a question</button></div>` : ""))).join("")}
        <p class="err-msg" style="color:var(--warn)" hidden></p><div class="c-row"><a class="c-btn" href="/" target="_blank" rel="noopener">Open the website</a><span class="sp"></span>${isAdmin() ? '<button class="c-btn pri" type="submit">Save website settings</button>' : '<span class="muted">Only admins can change settings.</span>'}</div></form>`;
      const f = $("#wsForm");
      $("#wsFaqAdd", f).addEventListener("click", () => { $("#wsFaq", f).insertAdjacentHTML("beforeend", faqRow({ q: "", a: "" })); });
      f.addEventListener("click", e => { const b = e.target.closest("[data-faq-del]"); if (b) b.closest("[data-faq]").remove(); });
      const collect = () => {
        const content = {}; $$("[data-ck]", f).forEach(i => { const k = i.dataset.ck, v = i.value.trim(); if (v && v !== defaults[k]) content[k] = v; });
        const faq = $$("[data-faq]", f).map(r => ({ q: $("[data-q]", r).value.trim(), a: $("[data-a]", r).value.trim() })).filter(i => i.q && i.a);
        const markets = $$("[data-mk]", f).map(r => { const d = FX.MARKETS[Number(r.dataset.mk)]; return { k: d.k, t: $("[data-t]", r).value.trim(), d: $("[data-d]", r).value.trim(), pts: $("[data-p]", r).value.split("\n").map(x => x.trim()).filter(Boolean), rows: $("[data-r]", r).value.split("\n").map(x => x.split("|").map(y => y.trim())).filter(x => x[0]).map(x => [x[0], x.slice(1).join(" | ")]) }; });
        return { whatsapp_number: f.elements.whatsapp_number.value, support_email: f.elements.support_email.value, register_url: f.elements.register_url.value, login_url: f.elements.login_url.value, site_url: f.elements.site_url.value,
          website: { content, faq: JSON.stringify(faq) === JSON.stringify(faqDefault) ? [] : faq, markets: JSON.stringify(markets) === JSON.stringify(FX.MARKETS) ? [] : markets, popup_delay: f.elements.popup_delay.value, exit_intent: f.elements.exit_intent.checked, live_ticker: f.elements.live_ticker.checked } };
      };
      f.addEventListener("submit", async e => { e.preventDefault(); const er = $(".err-msg", f); er.hidden = true; try { await API.call("saveSettings", collect()); toast("Website settings saved"); await C.updateBadges(); } catch (err) { er.textContent = err.message; er.hidden = false; } });
      if (!isAdmin()) $$("input,select,textarea,button", f).forEach(x => (x.disabled = true));
    },
  };

  /* ========================================================== SETTINGS */
  C.views.settings = {
    title: "Settings", mgr: true,
    async render(page, r, alive) {
      const s = await API.call("getSettings"); if (!alive()) return;
      const ch = s.channels || {};
      const tzs = [[-300, "UTC−05:00"], [0, "UTC±00:00 (London winter)"], [60, "UTC+01:00"], [120, "UTC+02:00"], [180, "UTC+03:00 (Riyadh)"], [240, "UTC+04:00 (Dubai, Mauritius)"], [300, "UTC+05:00 (Maldives, Uzbekistan)"], [330, "UTC+05:30 (India)"], [420, "UTC+07:00 (Bangkok)"], [480, "UTC+08:00 (Kuala Lumpur)"]];
      page.innerHTML = `<form class="c-card" id="sForm" style="display:grid;gap:16px;max-width:900px" novalidate>
        <h3>Company</h3><div class="c-grid">${field("Company name", inp("company", s.company))}${field("Reporting time zone", sel("tz_offset_min", tzs, s.tz_offset_min))}</div>
        <h3>Calling rules</h3><div class="c-grid">${field("Call new leads within (minutes)", inp("sla_minutes", s.sla_minutes, 'type="number" min="1"'))}${field("Give up after this many unanswered attempts", inp("max_attempts", s.max_attempts, 'type="number" min="1"'))}${field("Retry unanswered calls after (hours, in order)", inp("retry_hours", (s.retry_hours || []).join(", ")), "full")}</div>
        <h3>Lead routing</h3>${field("Leads that match no territory", sel("fallback", [["pool", "Wait in the Unassigned pool for a manager"], ["round_robin_all", "Share round-robin across all agents"]], s.fallback))}
        <h3>Automation quiet hours</h3><div class="c-grid g3"><label class="c-switch"><input type="checkbox" name="quiet.enabled" ${s.quiet && s.quiet.enabled ? "checked" : ""}><span>Don't message clients at night</span></label>${field("From", `<input class="c-in" type="time" name="quiet.start" value="${esc(s.quiet ? s.quiet.start : "21:00")}">`)}${field("Until", `<input class="c-in" type="time" name="quiet.end" value="${esc(s.quiet ? s.quiet.end : "09:00")}">`)}</div>
        <h3>First deposits</h3><label class="c-switch"><input type="checkbox" name="deposit_approval" ${s.deposit_approval ? "checked" : ""}><span>A sales manager must verify each first deposit before the lead counts as funded</span></label>
        <div class="c-grid g3">${field("Stuck after (days) · Qualified", inp("stuck_days.qualified", s.stuck_days.qualified, 'type="number" min="1"'))}${field("Registered", inp("stuck_days.registered", s.stuck_days.registered, 'type="number" min="1"'))}${field("KYC verified", inp("stuck_days.kyc", s.stuck_days.kyc, 'type="number" min="1"'))}</div>
        <h3>Company-funded account (optional)</h3><p class="muted" style="font-size:12.5px">A small live balance the company credits for a verified client who wants proof before depositing. It never counts as an FTD; only the client's own deposit does.</p>
        <div class="c-grid g3"><label class="c-switch"><input type="checkbox" name="bonus.enabled" ${s.bonus.enabled ? "checked" : ""}><span>Agents can offer it</span></label>${field("Amount (USD)", inp("bonus.amount", s.bonus.amount, 'type="number" min="1"'))}${field("Expires after (days)", inp("bonus.expiry_days", s.bonus.expiry_days, 'type="number" min="1"'))}
          ${field("Lots before profit can be withdrawn", inp("bonus.min_lots", s.bonus.min_lots, 'type="number" min="0" step="0.1"'))}${field("Most profit withdrawable (USD)", inp("bonus.max_profit", s.bonus.max_profit, 'type="number" min="0"'))}${field("Most per month (0 = no limit)", inp("bonus.monthly_cap", s.bonus.monthly_cap, 'type="number" min="0"'))}
          <label class="c-switch"><input type="checkbox" name="bonus.require_kyc" ${s.bonus.require_kyc ? "checked" : ""}><span>Only after KYC is verified</span></label><label class="c-switch"><input type="checkbox" name="bonus.withdraw_needs_deposit" ${s.bonus.withdraw_needs_deposit ? "checked" : ""}><span>Profit withdrawable only after the client's own deposit</span></label></div>
        <h3>Client lifecycle</h3><div class="c-grid g3">${field("Dormant after (days without a deposit or trade)", inp("lifecycle.dormant_days", (s.lifecycle || {}).dormant_days || 30, 'type="number" min="7"'))}</div>
        <h3>Speed-to-lead reassignment</h3><div class="c-grid g3"><label class="c-switch"><input type="checkbox" name="sla_reassign.enabled" ${s.sla_reassign.enabled ? "checked" : ""}><span>Move uncalled new leads to an online colleague</span></label>${field("After (minutes)", inp("sla_reassign.minutes", s.sla_reassign.minutes, 'type="number" min="5"'))}${field("At most (times per lead)", inp("sla_reassign.max", s.sla_reassign.max, 'type="number" min="1" max="5"'))}</div>
        <h3>Recycle lost leads</h3><div class="c-grid g3"><label class="c-switch"><input type="checkbox" name="recycle.enabled" ${s.recycle.enabled ? "checked" : ""}><span>Reopen lost leads automatically for a different agent</span></label>${field("After (days lost)", inp("recycle.days", s.recycle.days, 'type="number" min="1"'))}${field("At most (times per lead)", inp("recycle.max", s.recycle.max, 'type="number" min="1" max="5"'))}</div>${field("Only these lost reasons", chips("recycle.reasons", s.lost_reasons, s.recycle.reasons || []))}
        <h3>Broadcasts (marketing)</h3><div class="c-grid g3"><label class="c-switch"><input type="checkbox" name="broadcast_approval" ${s.broadcast_approval ? "checked" : ""}><span>Marketing executives need a marketing manager's approval</span></label>${field("Send at most (messages per minute)", inp("broadcast_rate_per_min", s.broadcast_rate_per_min, 'type="number" min="0"'))}${field("One broadcast per client every (days)", inp("broadcast_cap_days", s.broadcast_cap_days, 'type="number" min="0"'))}</div>
        <h3>Automatic messages: daily limit</h3><div class="c-grid g3">${field("Automatic marketing emails per day", inp("auto_cap.email", (s.auto_cap || {}).email ?? 250, 'type="number" min="0"'))}${field("Automatic marketing WhatsApp messages per day", inp("auto_cap.whatsapp", (s.auto_cap || {}).whatsapp ?? 250, 'type="number" min="0"'))}</div><p class="muted" style="font-size:12.5px">Welcome, follow-up and re-engagement messages from automations. Over the limit they wait for the next day. Account, payment and KYC messages are never limited. 0 = no limit. Keep it below your email provider's daily allowance (e.g. Brevo free: 300).</p>
        <h3>Daily MIS email</h3><div class="c-grid g3"><label class="c-switch"><input type="checkbox" name="mis_email.enabled" ${s.mis_email.enabled ? "checked" : ""}><span>Email yesterday's summary every morning</span></label>${field("Send at (hour, company time)", inp("mis_email.hour", s.mis_email.hour, 'type="number" min="0" max="23"'))}${field("Recipients (one per line, up to 20)", `<textarea class="c-ta" name="mis_email.recipients" rows="3" placeholder="abselglobal@gmail.com&#10;manager@abselglobal.com">${esc((s.mis_email.recipients || []).join("\n"))}</textarea>`)}</div><p class="muted" style="font-size:12.5px;margin-top:-4px">${(s.mis_email.recipients || []).length ? "Goes to " + (s.mis_email.recipients || []).length + " address" + ((s.mis_email.recipients || []).length > 1 ? "es" : "") + ". " : ""}Add each address on its own line (commas also work). A wrong address is pointed out when you save.</p>${isAdmin() ? '<p><button type="button" class="c-btn sm" id="sMis">Send yesterday\'s summary now</button></p>' : ""}
        <h3>Sign-in security</h3>${field("Require two-step verification for", chips("require_2fa_roles", [["admin", "Admins"], ["manager", "Sales managers"], ["agent", "Sales agents"], ["marketing_manager", "Marketing managers"], ["marketing", "Marketing executives"], ["operations", "Operations"], ["compliance", "Compliance"]], s.require_2fa_roles || []))}<p class="muted" style="font-size:12.5px">People in these roles must set up an authenticator app at their next sign-in. Passwords need 10+ characters with letters and numbers. Accounts lock for 15 minutes after 5 wrong attempts.</p>
        <h3>Lost reasons</h3>${field("One per line", `<textarea class="c-ta" name="lost_reasons" rows="6">${esc((s.lost_reasons || []).join("\n"))}</textarea>`)}
        <p class="err-msg" style="color:var(--warn)" hidden></p><div class="c-row"><span class="sp"></span>${isAdmin() ? '<button class="c-btn pri" type="submit">Save settings</button>' : '<span class="muted">Only admins can change settings.</span>'}</div></form>
        <div class="c-card" style="max-width:900px"><h3>Email and WhatsApp connections</h3>
          ${ch.email && ch.email.simulated ? '<p class="muted">In this prototype, messages are simulated: they appear in each lead\'s timeline and in Messages, but nothing is sent.</p>' : `<dl class="c-dl"><dt>Email</dt><dd>${ch.email && ch.email.configured ? `<b style="color:var(--up)">Connected</b> via ${esc(ch.email.provider)} from ${esc(ch.email.from)}` : '<b style="color:var(--warn)">Not connected.</b> Set EMAIL_PROVIDER, EMAIL_FROM and the provider keys in the server .env file.'}</dd><dt>WhatsApp</dt><dd>${ch.whatsapp && ch.whatsapp.configured ? `<b style="color:var(--up)">Connected</b> · phone number ID ${esc(ch.whatsapp.phone_number_id)}${ch.whatsapp.webhook ? " · replies webhook on" : " · set WHATSAPP_VERIFY_TOKEN to receive replies"}` : '<b style="color:var(--warn)">Not connected.</b> Set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env. Webhook URL for replies: <span class="mono">https://your-domain/webhooks/whatsapp</span>'}</dd></dl><p class="muted" style="font-size:12.5px;margin-top:8px">Keys live in the server's .env file, never in the database, so they can't leak through the CRM.</p>`}</div>`;
      if (isAdmin()) page.insertAdjacentHTML("beforeend", `<div class="c-card" style="max-width:900px"><h3>Full backup</h3><p class="muted" style="margin-bottom:12px">Downloads every lead, call, note, message, user (with password hashes, not passwords) and setting as one file. Use it to move to a new server with <span class="mono">node tools/import-backup.js</span>. It contains client data, so store it securely.</p><button class="c-btn" id="sBackup">Download full backup</button></div>`);
      const bk = $("#sBackup"); if (bk) bk.addEventListener("click", async () => { try { const data = await API.call("exportAll"); await API.download("absel-crm-backup-" + C.todayStr() + ".json", JSON.stringify(data), "application/json"); toast("Backup downloaded"); } catch (e) { toast(e.message); } });
      const f = $("#sForm");
      const mb = $("#sMis"); if (mb) mb.addEventListener("click", async () => { if (API.mode === "prototype") return toast("The daily email is sent by the live server."); try { const x = await API.call("sendMisNow"); toast(`Sent to ${x.sent} recipient(s)`); } catch (err) { toast(err.message); } });
      f.addEventListener("submit", async e => { e.preventDefault(); const v = readForm(f), er = $(".err-msg", f); er.hidden = true; v.lost_reasons = v.lost_reasons.split("\n").map(x => x.trim()).filter(Boolean); v.recycle = Object.assign({}, v.recycle, { reasons: (v.recycle && v.recycle.reasons) || [] }); v.require_2fa_roles = v.require_2fa_roles || []; try { await API.call("saveSettings", v); toast("Settings saved"); await C.updateBadges(); } catch (err) { er.textContent = err.message; er.hidden = false; } });
      if (!isAdmin()) $$("input,select,textarea", f).forEach(x => (x.disabled = true));
    },
  };
})();
