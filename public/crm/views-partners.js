/* Absel CRM — IB / partner programme for the partnerships team: applications, partners, partner profile (hierarchy,
   clients, commission ledger, payouts, audit), commission plans, month close, IB report and materials. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, num, money, pct, fDate, fDT, ago, toast, modal, confirmBox, field, inp, sel } = C;
  const meta = () => C.state.meta;
  const isPS = () => C.isPartnerships() || C.isOps(); // operations can also approve partners and set their permissions
  const GROUPS = ["forex", "metals", "indices", "energy", "crypto", "other"];
  const GL = { forex: "Forex", metals: "Metals", indices: "Indices", energy: "Energy", crypto: "Crypto", other: "Other" };
  const PS = { applied: ["Application", "var(--warn)"], approved: ["Active", "var(--up)"], suspended: ["Suspended", "var(--down)"], rejected: ["Rejected", "var(--muted)"] };
  const LS = { pending: ["Pending", "var(--warn)"], held: ["Held", "var(--down)"], approved: ["Approved", "var(--cta)"], paid: ["Paid", "var(--up)"], reversed: ["Reversed", "var(--muted)"] };
  const pill = (map, s) => { const [l, c] = map[s] || [s, "var(--muted)"]; return `<span class="c-pill plain" style="--c:${c}">${esc(l)}</span>`; };
  const kpi = (label, val, sub, cls = "") => `<div class="c-kpi ${cls}"><span>${esc(label)}</span><b>${val}</b><small>${sub || ""}</small></div>`;
  const months = n => { const out = [], d = new Date(); d.setDate(15); for (let i = 0; i < n; i++) { out.push(d.toISOString().slice(0, 7)); d.setMonth(d.getMonth() - 1); } return out; };
  const masterOptions = (list, selfId) => [["", "No master (top level)"]].concat(list.filter(p => p.status === "approved" && !p.parent_id && p.id !== selfId).map(p => [p.id, p.code + " · " + p.name]));

  /* ------------------------------------------------------------ partners + applications */
  C.views.partners = {
    title: "Partners",
    async render(page, r, alive) {
      const p = r.params, st = p.status !== undefined ? p.status : (isPS() ? "" : "applied");
      const [rows, plans, all, run] = await Promise.all([API.call("listPartners", { status: st, q: p.q || "", plan_id: p.plan || "" }), isPS() ? API.call("listIbPlans") : [], isPS() ? API.call("listPartners", { status: "approved" }) : [], API.call("ibRunInfo").catch(() => null)]); if (!alive()) return;
      const apps = st === "applied";
      page.innerHTML = `${run ? runCard(run) : ""}<div class="c-filters"><div class="c-seg">${[["applied", "Applications"], ["approved", "Active"], ["suspended", "Suspended"], ["rejected", "Rejected"]].concat(isPS() ? [["", "All"]] : []).map(([k, l]) => `<button data-st="${k}" class="${st === k ? "on" : ""}">${l}</button>`).join("")}</div>
          <input class="c-in grow" type="search" id="pQ" value="${esc(p.q || "")}" placeholder="Search code, name, email or company">${isPS() ? sel("plan", [["", "All plans"]].concat(plans.map(x => [x.id, x.name])), p.plan || "", 'id="pP" aria-label="Plan"') : ""}</div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:1050px"><thead><tr>${apps ? "<th>Applied</th><th>Applicant</th><th>Promotion</th><th>Documents</th><th></th>" : "<th>Code</th><th>Partner</th><th>Status</th><th>Plan</th><th>Master</th><th class=\"r\">Clients</th><th class=\"r\">FTDs</th><th class=\"r\">Lots (month)</th><th class=\"r\">Commission (month)</th>"}</tr></thead><tbody>
        ${rows.map(x => apps ? `<tr><td>${fDT(x.application.applied_at || x.created_at)}</td><td><a href="${C.href("client/" + x.client_id)}"><b>${esc(x.name)}</b></a><small>${esc(x.email)} · ${esc(x.country)}</small><small>${x.kind === "company" ? "Company: " + esc((x.company || {}).name) + " · " + esc((x.company || {}).reg_no) : "Individual"}</small></td>
            <td style="max-width:320px"><small style="white-space:pre-wrap">${esc(x.application.promotion || "")}</small><small>${num(x.application.expected_clients || 0)} clients/month${x.application.website ? " · " + esc(x.application.website) : ""}</small></td>
            <td>${x.kind === "company" ? pill({ waiting: ["Waiting for upload", "var(--muted)"], pending: ["To review", "var(--warn)"], approved: ["Approved", "var(--up)"], rejected: ["Rejected", "var(--down)"] }, x.compliance.status) : '<span class="muted">not needed</span>'}</td>
            <td class="r" style="white-space:nowrap"><a class="c-btn sm" href="${C.href("partner/" + x.id)}">Open</a> ${isPS() ? `<button class="c-btn sm danger" data-rej="${esc(x.id)}">Reject</button> <button class="c-btn sm pri" data-ok="${esc(x.id)}">Approve</button>` : ""}</td></tr>`
          : `<tr class="click" data-id="${esc(x.id)}"><td class="mono"><b>${esc(x.code || "—")}</b></td><td><b>${esc(x.name)}</b><small>${x.kind === "company" ? esc((x.company || {}).name) : esc(x.country)}</small></td><td>${pill(PS, x.status)}</td><td>${esc(x.plan_name)}</td><td class="mono">${esc(x.parent_code || "—")}</td><td class="num">${num(x.clients)}</td><td class="num">${num(x.ftds)}</td><td class="num">${num(x.lots_month)}</td><td class="num">${money(x.commission_month)}</td></tr>`).join("")}
        </tbody></table></div>${rows.length ? "" : `<div class="c-empty"><b>${apps ? "No applications waiting" : "No partners here"}</b></div>`}</div>`;
      const go = patch => C.go("partners", Object.assign({}, p, patch));
      if (run) wireRunCard(run);
      $$("[data-st]").forEach(b => b.addEventListener("click", () => go({ status: b.dataset.st })));
      $("#pQ").addEventListener("input", C.debounce(e => go({ q: e.target.value.trim(), status: st }), 350));
      const pp = $("#pP"); if (pp) pp.addEventListener("change", e => go({ plan: e.target.value, status: st }));
      $$("tr.click").forEach(tr => tr.addEventListener("click", () => C.go("partner/" + tr.dataset.id)));
      $$("[data-ok]").forEach(b => b.addEventListener("click", () => approveModal(rows.find(x => x.id === b.dataset.ok), plans, all)));
      $$("[data-rej]").forEach(b => b.addEventListener("click", () => modal({ title: "Reject application", body: field("Reason (the applicant is told)", '<textarea class="c-ta" name="reason" rows="3"></textarea>'), submit: "Reject", danger: true, onSubmit: async v => { await API.call("decidePartner", b.dataset.rej, { decision: "reject", reason: v.reason }); toast("Rejected. The applicant was emailed"); C.updateBadges(); C.render(); } })));
    },
    refresh(page, r, alive) { if (!document.querySelector(".c-modal")) return this.render(page, r, alive); },
  };
  function approveModal(x, plans, all) {
    modal({ title: "Approve partner " + x.name, wide: true, submit: "Approve and send the code",
      body: `${x.kind === "company" && x.compliance.status !== "approved" ? '<div class="c-banner warn">Compliance hasn\'t approved the company documents yet.</div>' : ""}
        <div class="c-grid">${field("Commission plan", sel("plan_id", plans.filter(p => p.active !== false).map(p => [p.id, p.name]), (plans[0] || {}).id))}${field("Master IB (two levels)", sel("parent_id", masterOptions(all, x.id), x.parent_id || ""))}
        ${field("Partnerships manager", sel("manager_id", meta().users.filter(u => ["admin", "partnerships"].includes(u.role)).map(u => [u.id, u.name]), C.state.user.id))}<label class="c-switch"><input type="checkbox" name="can_recruit"><span>Can recruit sub-IBs</span></label>${field("Internal note", inp("note", ""), "full")}</div>
        <p class="muted" style="font-size:12.5px">Approving creates the partner code and emails the partner their link.</p>`,
      onSubmit: async v => { const r = await API.call("decidePartner", x.id, { decision: "approve", plan_id: v.plan_id, parent_id: v.parent_id, can_recruit: !!v.can_recruit, manager_id: v.manager_id, note: v.note }); toast("Approved: code " + r.code); C.updateBadges(); C.render(); } });
  }

  /* ------------------------------------------------------------ partner profile */
  C.views.partner = {
    title: "Partner", nav: "partners",
    async render(page, r, alive) {
      const f = r.params, [d, plans, all] = await Promise.all([API.call("getPartner", r.id), isPS() ? API.call("listIbPlans") : [], isPS() ? API.call("listPartners", { status: "approved" }) : []]); if (!alive()) return;
      const x = d.partner, b = d.balance; C.setTitle((x.code ? x.code + " · " : "") + x.name);
      let lines = d.lines; if (f.ls) lines = lines.filter(l => l.status === f.ls); if (f.per) lines = lines.filter(l => l.period === f.per); if (f.lvl) lines = lines.filter(l => String(l.level) === f.lvl);
      const periods = [...new Set(d.lines.map(l => l.period))].sort().reverse();
      page.innerHTML = `<div class="c-card c-row" style="align-items:flex-start;flex-wrap:wrap"><div><h2 style="font-size:22px">${esc(x.name)} ${x.code ? `<span class="c-tag info mono">${esc(x.code)}</span>` : ""} ${pill(PS, x.status)}</h2>
          <p class="muted">${x.kind === "company" ? "Company " + esc((x.company || {}).name) + " (" + esc((x.company || {}).reg_no) + ", " + esc((x.company || {}).country) + ") · " : ""}${esc(x.email)} · ${esc(x.country)} · plan <b>${esc(x.plan_name || "—")}</b>${x.manager_name ? " · manager " + esc(x.manager_name) : ""}${x.can_recruit ? " · can recruit sub-IBs" : ""}</p>
          ${d.links ? `<p class="mono" style="font-size:12.5px;margin-top:4px;overflow-wrap:anywhere">${esc(d.links.main)}${d.links.recruit ? " · recruit: " + esc(d.links.recruit) : ""}</p>` : ""}</div><span class="sp"></span>
          <div class="c-row">${`<a class="c-btn" href="${C.href("client/" + x.client_id)}">Client profile</a>`}${d.can_edit && x.status !== "applied" && x.status !== "rejected" ? `<button class="c-btn" id="pEdit">Edit</button>${d.can_money ? '<button class="c-btn" id="pAdj">Adjust</button>' : ""}<button class="c-btn ${x.status === "suspended" ? "" : "danger"}" id="pSus">${x.status === "suspended" ? "Reactivate" : "Suspend"}</button>` : ""}</div></div>
        ${x.status === "applied" && d.can_review_docs && x.kind === "company" ? `<div class="c-card c-row"><div><b>Company documents</b><p class="muted" style="font-size:13px">${d.docs.length ? d.docs.map(z => `<button class="c-btn sm" data-doc="${esc(z.id)}">${esc(z.name)}</button>`).join(" ") : "Nothing uploaded yet."}</p></div><span class="sp"></span>${d.docs.length ? '<button class="c-btn danger" id="dNo">Not OK</button><button class="c-btn good" id="dOk">Documents OK</button>' : ""}</div>` : ""}
        <div class="c-kpis">${kpi("Available to pay", money(b.available), "approved, not in a payout", "good")}${kpi("Pending review", money(b.pending), "can be approved now")}${kpi("Held", money(b.held), "short trades, own trading, reviews, CPA holdback", b.held ? "alert" : "")}${kpi("In payout", money(b.in_payout))}${kpi("Paid", money(b.paid))}</div>
        <div class="c-cols c2">
          <div class="c-card"><h3>Hierarchy</h3>${d.tree.master ? `<p>Master: <a href="${C.href("partner/" + d.tree.master.id)}"><b class="mono">${esc(d.tree.master.code)}</b> ${esc(d.tree.master.name)}</a></p>` : '<p class="muted">Top level (no master).</p>'}
            <div style="border-left:2px solid var(--line);margin:8px 0 0 6px;padding-left:12px"><p><b class="mono">${esc(x.code || "—")}</b> ${esc(x.name)} · ${num(x.clients)} clients</p>${d.tree.subs.map(s => `<p style="margin-left:14px">↳ <a href="${C.href("partner/" + s.id)}"><b class="mono">${esc(s.code)}</b> ${esc(s.name)}</a> · ${num(s.clients)} clients ${pill(PS, s.status)}</p>`).join("") || '<p class="muted" style="margin-left:14px">No sub-IBs.</p>'}</div>
            ${d.referred_by ? `<p class="muted" style="font-size:12.5px">Applied through the recruitment link of ${esc(d.referred_by)}.</p>` : ""}</div>
          <div class="c-card" style="overflow-wrap:anywhere"><h3>Application and agreement</h3><dl class="c-dl"><dt>Promotion</dt><dd style="white-space:pre-wrap">${esc(x.application.promotion || "—")}</dd><dt>Expected</dt><dd>${num(x.application.expected_clients || 0)} clients/month</dd><dt>Agreement</dt><dd>version ${esc((d.agreement || {}).version || "?")} · ${fDT((d.agreement || {}).accepted_at)} · <span class="mono">${esc((d.agreement || {}).ip || "")}</span></dd><dt>Payout to</dt><dd>${esc((d.payout || {}).method || "—")}</dd>${x.kind === "company" ? `<dt>Compliance</dt><dd>${esc(x.compliance.status || "")}${x.compliance.note ? " · " + esc(x.compliance.note) : ""}</dd>` : ""}</dl>
            ${d.can_edit ? `${field("Notes (internal)", `<textarea class="c-ta" id="pNotes" rows="3">${esc(d.notes)}</textarea>`)}<button class="c-btn sm" id="pNotesS" style="margin-top:6px">Save notes</button>` : ""}</div>
        </div>
        ${d.rebates ? rebateCard(d) : ""}
        <div class="c-card"><h3>Clients <small>${d.clients.length}</small></h3>${d.clients.length ? `<div class="c-scroll"><table class="c-table" style="min-width:900px"><thead><tr><th>Client</th><th>Country</th><th>KYC</th><th>Stage</th><th class="r">Deposited</th><th>Sales owner</th><th>Linked since</th><th></th></tr></thead><tbody>${d.clients.map(c => `<tr><td><a href="${C.href("client/" + c.id)}"><b>${esc(c.name)}</b></a><small>${esc(c.email)} · ${esc(c.dial_code)} ${esc(c.phone)}</small>${c.flagged ? '<small style="color:var(--down)">🚩 shares details with the partner</small>' : ""}</td><td>${esc(c.country)}</td><td>${esc(c.kyc.status)}</td><td>${esc(c.stage_ib)}</td><td class="num">${money(c.deposits)}</td><td>${esc(c.owner_name)}</td><td>${fDate(c.partner_locked_at)}</td><td class="r">${d.can_edit ? `<button class="c-btn sm" data-move="${esc(c.id)}">Reassign</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No referred clients yet.</p>'}</div>
        ${d.can_money ? `<div class="c-card"><h3>Commission ledger</h3><div class="c-filters">${sel("ls", [["", "Any status"], ["pending", "Pending"], ["held", "Held"], ["approved", "Approved"], ["paid", "Paid"], ["reversed", "Reversed"]], f.ls || "", 'id="fLs" aria-label="Status"')}${sel("per", [["", "Any month"]].concat(periods.map(m => [m, m])), f.per || "", 'id="fPer" aria-label="Month"')}${sel("lvl", [["", "Both levels"], ["1", "Level 1 (own clients)"], ["2", "Level 2 (override)"]], f.lvl || "", 'id="fLvl" aria-label="Level"')}<span style="flex:1"></span><button class="c-btn sm" id="lCsv">Export CSV</button></div>
          <div class="c-scroll"><table class="c-table" style="min-width:1050px"><thead><tr><th>Deal / date</th><th>Client</th><th>Kind</th><th>Symbol</th><th class="r">Lots</th><th class="r">Rate</th><th class="r">Amount</th><th>Month</th><th>Status</th><th></th></tr></thead><tbody>
          ${lines.slice(0, 500).map(l => `<tr><td class="mono">${l.deal_ticket ? "#" + esc(l.deal_ticket) : esc(l.id.slice(0, 10))}<small>${fDT(l.deal_time || l.created_at)}</small></td><td>${esc(l.client_name || "—")}</td><td>${esc(l.kind)}${l.level === 2 ? " · override" : ""}</td><td>${esc(l.symbol || "")}<small>${esc(l.symbol_group || "")}</small></td><td class="num">${l.lots || ""}</td><td class="num">${l.rate ? money(l.rate) : ""}</td><td class="num"><b>${money(l.amount)}</b></td><td>${esc(l.period)}</td>
            <td>${pill(LS, l.status)}${l.hold_reason ? `<small>${esc(l.hold_reason)}</small>` : ""}${l.reversed_reason ? `<small>${esc(l.reversed_reason)}</small>` : ""}${l.note ? `<small>${esc(l.note)}</small>` : ""}${l.payout_id ? "<small>in a payout</small>" : ""}</td>
            <td class="r" style="white-space:nowrap">${!l.payout_id && ["pending", "approved"].includes(l.status) ? `<button class="c-btn sm" data-la="hold" data-id="${esc(l.id)}">Hold</button> ` : ""}${l.status === "held" ? `<button class="c-btn sm good" data-la="release" data-id="${esc(l.id)}">Release</button> ` : ""}${l.status !== "reversed" && !l.payout_id ? `<button class="c-btn sm danger" data-la="reverse" data-id="${esc(l.id)}">Reverse</button>` : ""}</td></tr>`).join("")}
          </tbody></table></div>${lines.length ? "" : '<p class="muted">No lines.</p>'}</div>
        <div class="c-card"><h3>Payouts</h3>${d.payouts.length ? `<div class="c-scroll"><table class="c-table" style="min-width:560px"><thead><tr><th>Requested</th><th>Method</th><th class="r">Amount</th><th>Status</th></tr></thead><tbody>${d.payouts.map(p => `<tr><td>${fDT(p.created_at)}<small class="mono">${esc(p.reference)}</small></td><td>${esc(p.method_name)}${p.payout_details ? `<small class="mono">${esc(p.payout_details)}</small>` : ""}</td><td class="num">${money(p.amount)}</td><td>${esc(p.status)}${p.ext_reference ? `<small class="mono">${esc(p.ext_reference)}</small>` : ""}${p.reject_reason ? `<small>${esc(p.reject_reason)}</small>` : ""}</td></tr>`).join("")}</tbody></table></div><p style="margin-top:8px"><a class="c-btn sm" href="${C.href("money")}?type=ib_payout">Open in Deposits & withdrawals</a></p>` : '<p class="muted">No payouts yet.</p>'}</div>
        <div class="c-card" style="overflow-wrap:anywhere"><h3>Audit trail</h3>${d.audit.slice(0, 80).map(a => `<p style="font-size:13px">${fDT(a.at)} · <b>${esc(a.by_name)}</b> · ${esc(a.action.replace(/_/g, " "))}${a.after != null ? " → " + esc(typeof a.after === "object" ? JSON.stringify(a.after) : a.after) : ""}${a.note ? " · " + esc(a.note) : ""}</p>`).join("") || '<p class="muted">Nothing yet.</p>'}</div>` : ""}`;
      const go = patch => C.go("partner/" + r.id, Object.assign({}, f, patch)), done = () => C.render();
      [["fLs", "ls"], ["fPer", "per"], ["fLvl", "lvl"]].forEach(([id, k]) => { const el = $("#" + id); if (el) el.addEventListener("change", () => go({ [k]: el.value })); });
      $$("[data-doc]").forEach(bt => bt.addEventListener("click", () => C.openClientFile(bt.dataset.doc)));
      const dOk = $("#dOk"), dNo = $("#dNo");
      if (dOk) dOk.addEventListener("click", async () => { try { await API.call("reviewPartnerDocs", x.id, true, "Documents checked"); toast("Approved"); done(); } catch (e) { toast(e.message); } });
      if (dNo) dNo.addEventListener("click", () => modal({ title: "Company documents not OK", body: field("What's missing", inp("note", "")), submit: "Save", danger: true, onSubmit: async v => { await API.call("reviewPartnerDocs", x.id, false, v.note); toast("Saved"); done(); } }));
      const lc = $("#lCsv"); if (lc) lc.addEventListener("click", () => C.downloadCsv("absel-ib-ledger-" + (x.code || x.id), ["Line", "Deal", "Time", "Client", "Kind", "Level", "Symbol", "Group", "Lots", "Rate", "Amount", "Month", "Status", "Reason"], lines.map(l => [l.id, l.deal_ticket || "", l.deal_time || l.created_at, l.client_name, l.kind, l.level, l.symbol, l.symbol_group, l.lots, l.rate, l.amount, l.period, l.status, l.hold_reason || l.reversed_reason || l.note || ""])));
      $$("[data-la]").forEach(bt => bt.addEventListener("click", () => modal({ title: { hold: "Hold this line", release: "Release this line", reverse: "Reverse this line" }[bt.dataset.la], body: field("Reason (kept in the audit trail" + (bt.dataset.la === "hold" ? "; the partner sees it" : "") + ")", inp("reason", "")), submit: "Save", danger: bt.dataset.la === "reverse", onSubmit: async v => { await API.call("ibLineAction", bt.dataset.id, bt.dataset.la, v.reason); toast("Saved"); done(); } })));
      $$("[data-move]").forEach(bt => bt.addEventListener("click", () => modal({ title: "Reassign client to another partner", body: `${field("New partner", sel("partner_id", [["", "No partner (remove)"]].concat(all.filter(p => p.id !== x.id).map(p => [p.id, p.code + " · " + p.name])), ""))}${field("Reason (both partners are told, without client details)", inp("reason", ""))}`, submit: "Reassign", onSubmit: async v => { await API.call("ibReassignClient", bt.dataset.move, v.partner_id || null, v.reason); toast("Reassigned and logged"); done(); } })));
      const ns = $("#pNotesS"); if (ns) ns.addEventListener("click", async () => { try { await API.call("updatePartner", x.id, { notes: $("#pNotes").value }); toast("Saved"); } catch (e) { toast(e.message); } });
      wireRebates(d);
      const pe = $("#pEdit"); if (pe) pe.addEventListener("click", () => modal({ title: "Edit partner " + x.code, wide: true, submit: "Save",
        body: `<div class="c-grid">${field("Commission plan", sel("plan_id", plans.map(p => [p.id, p.name]), x.plan_id))}${field("Master IB", sel("parent_id", masterOptions(all, x.id), x.parent_id || ""))}${field("Partnerships manager", sel("manager_id", [["", "—"]].concat(meta().users.filter(u => ["admin", "partnerships"].includes(u.role)).map(u => [u.id, u.name])), x.manager_id || ""))}<label class="c-switch"><input type="checkbox" name="can_recruit" ${x.can_recruit ? "checked" : ""}><span>Can recruit sub-IBs</span></label>${field("Reason for the change (audit trail)", inp("reason", ""), "full")}</div>`,
        onSubmit: async v => { await API.call("updatePartner", x.id, { plan_id: v.plan_id, parent_id: v.parent_id || null, manager_id: v.manager_id || null, can_recruit: !!v.can_recruit, reason: v.reason }); toast("Saved"); done(); } }));
      const pa = $("#pAdj"); if (pa) pa.addEventListener("click", () => modal({ title: "Commission adjustment", body: `<div class="c-grid">${field("Amount (USD, negative to deduct)", inp("amount", "", 'type="number" step="0.01"'))}${field("Month", sel("period", months(6).map(m => [m, m]), months(2)[1]))}${field("Reason (the partner sees it as an adjustment)", inp("reason", ""), "full")}</div>`, submit: "Add adjustment", onSubmit: async v => { await API.call("ibAdjust", x.id, Number(v.amount), v.reason, v.period); toast("Adjustment added"); done(); } }));
      const ps = $("#pSus"); if (ps) ps.addEventListener("click", () => modal({ title: x.status === "suspended" ? "Reactivate partner" : "Suspend partner", body: `<p class="muted">${x.status === "suspended" ? "New clients and commission are added again." : "Stops new attribution and new commission lines. Approved commission can still be paid unless you hold it."}</p>${field("Reason", inp("reason", ""))}`, submit: x.status === "suspended" ? "Reactivate" : "Suspend", danger: x.status !== "suspended", onSubmit: async v => { await API.call("updatePartner", x.id, { status: x.status === "suspended" ? "approved" : "suspended", reason: v.reason }); toast("Saved"); done(); } }));
    },
  };

  /* ------------------------------------------------------------ commission plans, programme settings, materials */
  C.views.ibplans = {
    title: "Commission plans",
    async render(page, r, alive) {
      const [plans, s, mats] = await Promise.all([API.call("listIbPlans"), API.call("ibSettings"), API.call("listIbMaterials")]); if (!alive()) return;
      const rateCell = (p, g) => { const x = (p.rates || []).find(z => z.account_type === "*" && z.symbol_group === g); return x ? money(x.per_lot) : "—"; };
      page.innerHTML = `<div class="c-row"><span class="sp"></span><button class="c-btn pri" id="pNew">New plan</button></div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:900px"><thead><tr><th>Plan</th>${GROUPS.map(g => `<th class="r">${GL[g]}</th>`).join("")}<th>CPA</th><th>Rules</th><th class="r">Partners</th><th></th></tr></thead><tbody>
        ${plans.map(p => `<tr><td><b>${esc(p.name)}</b>${p.active === false ? ' <span class="c-tag">OFF</span>' : ""}${(p.groups || []).length ? `<small>MT5 groups: ${esc(p.groups.map(e => e.group.split("\\").pop()).join(", "))} (rates per group in the plan)</small>` : ""}<small>override: ${(p.override_per_lot || []).map(o => GL[o.symbol_group] + " " + money(o.per_lot)).join(", ") || "none"}</small></td>${GROUPS.map(g => `<td class="num">${rateCell(p, g)}</td>`).join("")}<td>${p.cpa && p.cpa.enabled ? `${money(p.cpa.amount)}<small>FTD ≥ ${money(p.cpa.min_deposit)}, ${p.cpa.min_lots} lots in ${p.cpa.within_days} d</small>` : "—"}</td><td><small>hold ≥ ${p.min_hold_seconds}s · holdback ${p.holdback_days} d</small></td><td class="num">${num(p.partners)}</td><td class="r"><button class="c-btn sm" data-edit="${esc(p.id)}">Edit</button></td></tr>`).join("")}
        </tbody></table></div></div>
        <div class="c-cols c2"><form class="c-card" id="ibS" style="display:grid;gap:12px" novalidate><h3>Programme settings</h3>
          <div class="c-grid"><label class="c-switch"><input type="checkbox" name="enabled" ${s.enabled ? "checked" : ""}><span>Applications open</span></label>${field("Minimum payout ($)", inp("payout_min", s.payout_min, 'type="number" min="1"'))}${field("Keep link clicks (days)", inp("click_days", s.click_days, 'type="number" min="30"'))}${field("Agreement version", inp("agreement_version", s.agreement_version))}
            ${field("Commission is calculated", sel("run_mode", [["daily", "Once a day (India time)"], ["live", "Continuously, after every MT5 sync"]], s.run_mode || "daily"))}${field("Daily run at (India time, HH:MM)", inp("run_time", s.run_time || "03:00", 'pattern="[0-2]?[0-9]:[0-5][0-9]" placeholder="03:00"'))}</div>
          ${field("Partner agreement (shown before applying; have compliance approve it)", `<textarea class="c-ta" name="agreement_text" rows="8">${esc(s.agreement_text)}</textarea>`)}
          <h3>Symbol groups <small>matched in order, first match wins; unmatched symbols are "Other"</small></h3>${(s.symbol_groups || []).map((g, i) => `<div class="c-row" data-sg>${sel("group", GROUPS.filter(x => x !== "other").map(x => [x, GL[x]]), g.group)}<input class="c-in mono" name="pattern" value="${esc(g.pattern)}" style="flex:1;min-width:0"></div>`).join("")}
          <p class="err-msg" hidden></p><div><button class="c-btn pri" type="submit">Save programme settings</button></div></form>
          <div class="c-card"><h3>Marketing materials <small>partners download these with their link</small></h3><input class="c-in" type="file" id="mUp" accept="image/*,application/pdf"><input class="c-in" id="mNote" placeholder="Description, e.g. 300×250 banner" style="margin-top:8px">
            <div style="margin-top:10px">${mats.map(m => `<div class="c-qitem"><div><b>${esc(m.name)}</b><small>${esc(m.note || m.type)} · ${Math.round(m.size / 1024)} KB · ${fDate(m.created_at)}</small></div><div class="acts"><button class="c-btn sm danger" data-mdel="${esc(m.id)}">Delete</button></div></div>`).join("") || '<p class="muted">None yet.</p>'}</div></div></div>`;
      const openPlan = async p => { let gs = []; try { gs = await API.call("listMt5Groups"); } catch (e) {} planEditor(p, plans, gs); };
      $("#pNew").addEventListener("click", () => openPlan(null));
      $$("[data-edit]").forEach(b => b.addEventListener("click", () => openPlan(plans.find(p => p.id === b.dataset.edit))));
      $("#ibS").addEventListener("submit", async e => { e.preventDefault(); const f = e.target, er = $(".err-msg", f); er.hidden = true;
        const q = { enabled: f.elements.enabled.checked, payout_min: f.elements.payout_min.value, click_days: f.elements.click_days.value, agreement_version: f.elements.agreement_version.value, agreement_text: f.elements.agreement_text.value, run_mode: f.elements.run_mode.value, run_time: f.elements.run_time.value, symbol_groups: $$("[data-sg]", f).map(row => ({ group: $("[name=group]", row).value, pattern: $("[name=pattern]", row).value })) };
        try { await API.call("saveIbSettings", q); toast("Saved"); C.render(); } catch (err) { er.textContent = err.message; er.hidden = false; } });
      $("#mUp").addEventListener("change", async e => { const file = e.target.files[0]; if (!file) return; if (file.size > 4.5e6) return toast("Keep it under 4 MB"); const data = await new Promise(res => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(file); }); try { await API.call("uploadIbMaterial", { name: file.name, note: $("#mNote").value, data }); toast("Uploaded"); C.render(); } catch (err) { toast(err.message); } });
      $$("[data-mdel]").forEach(b => b.addEventListener("click", async () => { if (!(await confirmBox("Delete material", "Partners won't see it any more.", "Delete"))) return; try { await API.call("deleteIbMaterial", b.dataset.mdel); C.render(); } catch (err) { toast(err.message); } }));
    },
  };
  // a plan's MT5 groups: one block per group with $ per lot (IB) and the master's override, checked against the group's max
  const pgBlock = (e, g) => `<div class="c-card" data-pg="${esc(e.group)}" data-cap="${g && g.cap != null ? g.cap : ""}" style="padding:12px;margin-top:10px">
      <div class="c-row" style="justify-content:space-between"><div><b>${esc(g ? g.type_name || g.label : "")}</b> <span class="mono muted">${esc(e.group)}</span></div><div class="c-row"><span class="c-tag">MAX ${g && g.cap != null ? money(g.cap) : "?"} / LOT</span><button type="button" class="c-btn sm danger" data-pgdel>Remove</button></div></div>
      <div class="c-scroll"><table class="c-table" style="min-width:640px;margin-top:6px"><thead><tr><th>Per lot ($)</th>${GROUPS.map(sg => `<th class="r">${GL[sg]}</th>`).join("")}</tr></thead><tbody>
        <tr><td>IB rebate</td>${GROUPS.map(sg => `<td class="r"><input class="c-in" style="width:76px;text-align:right" type="number" min="0" step="0.01" data-r="${sg}" value="${esc((e.rates || {})[sg] ?? 0)}"></td>`).join("")}</tr>
        <tr><td>Master override<small>on sub-IBs' clients</small></td>${GROUPS.map(sg => `<td class="r"><input class="c-in" style="width:76px;text-align:right" type="number" min="0" step="0.01" data-o="${sg}" value="${esc((e.override || {})[sg] ?? 0)}"></td>`).join("")}</tr></tbody></table></div>
      <p class="err-msg" data-pgerr hidden></p></div>`;
  function pgCheck(box) { const cap = box.dataset.cap === "" ? null : Number(box.dataset.cap), msgs = [];
    GROUPS.forEach(sg => { const ri = $(`[data-r="${sg}"]`, box), oi = $(`[data-o="${sg}"]`, box), r = Number(ri.value) || 0, o = Number(oi.value) || 0, rb = cap != null && r > cap, ob = o > r;
      ri.style.borderColor = rb ? "var(--down)" : ""; oi.style.borderColor = ob ? "var(--down)" : "";
      if (rb) msgs.push(`${GL[sg]}: $${r} is above the group's max $${cap}.`); if (ob) msgs.push(`${GL[sg]}: override $${o} is more than the rebate $${r}.`); });
    const er = $("[data-pgerr]", box); er.textContent = msgs.join(" "); er.hidden = !msgs.length; return msgs.length; }
  function planEditor(p, plans, allGroups) {
    allGroups = allGroups || []; const ibGroups = allGroups.filter(g => g.ib && g.kind === "live" && g.cap != null);
    p = p || { name: "", active: true, rates: GROUPS.map(g => ({ account_type: "*", symbol_group: g, per_lot: 0 })), override_per_lot: GROUPS.map(g => ({ symbol_group: g, per_lot: 0 })), cpa: { enabled: false, amount: 0, min_deposit: 200, min_lots: 1, within_days: 30 }, min_hold_seconds: 120, holdback_days: 30 };
    const types = meta().portal.account_types, extra = (p.rates || []).filter(z => z.account_type !== "*");
    const rv = (g, t = "*") => { const x = (p.rates || []).find(z => z.account_type === t && z.symbol_group === g); return x ? x.per_lot : ""; };
    const ov = g => { const x = (p.override_per_lot || []).find(z => z.symbol_group === g); return x ? x.per_lot : 0; };
    modal({ title: p.id ? "Edit plan " + p.name : "New commission plan", wide: true, submit: "Save plan",
      body: `<div class="c-grid">${field("Name", inp("name", p.name))}<label class="c-switch"><input type="checkbox" name="active" ${p.active !== false ? "checked" : ""}><span>Active (can be given to new partners)</span></label></div>
        <h3 style="margin-top:12px">MT5 groups in this plan</h3><p class="muted" style="font-size:12.5px;margin:0">With groups, this plan's IB clients see only these account types, their accounts open in these groups, and rebate is paid by the account's MT5 group using the numbers here. One group per account type. Without groups, the per-lot fields below are used as before.</p>
        <div id="pgList">${(p.groups || []).map(e => pgBlock(e, allGroups.find(g => g.name === e.group))).join("")}</div>
        <div class="c-row" style="margin-top:8px">${ibGroups.length ? `<select class="c-in" id="pgAddSel" style="max-width:360px"><option value="">Add a group…</option>${ibGroups.map(g => `<option value="${esc(g.name)}">${esc(g.name)} · ${esc(g.type_name || g.label)} · max ${money(g.cap)}</option>`).join("")}</select>` : '<span class="muted" style="font-size:12.5px">No groups are marked for IB plans yet (Settings → MT5 groups).</span>'}</div>
        <h3 style="margin-top:12px">Per lot ($), every account type <small>used only when the plan has no MT5 groups</small></h3><div class="c-grid g3">${GROUPS.map(g => field(GL[g], inp("r_" + g, rv(g), 'type="number" step="0.01" min="0"'))).join("")}</div>
        <details style="margin-top:8px"><summary class="muted" style="cursor:pointer">Different rate for one account type (${extra.length} set)</summary><div class="c-grid g3" style="margin-top:8px">${types.map(t => GROUPS.map(g => field(t.name + " · " + GL[g], inp("t_" + t.id + "_" + g, rv(g, t.id), 'type="number" step="0.01" min="0" placeholder="same as above"'))).join("")).join("")}</div></details>
        <h3 style="margin-top:12px">Master's override per lot ($) on its sub-IBs' clients</h3><div class="c-grid g3">${GROUPS.map(g => field(GL[g], inp("o_" + g, ov(g), 'type="number" step="0.01" min="0"'))).join("")}</div>
        <h3 style="margin-top:12px">CPA (per qualified first deposit)</h3><div class="c-grid g3"><label class="c-switch"><input type="checkbox" name="cpa_enabled" ${p.cpa && p.cpa.enabled ? "checked" : ""}><span>CPA on</span></label>${field("Amount ($)", inp("cpa_amount", (p.cpa || {}).amount || 0, 'type="number" min="0"'))}${field("Min. first deposit ($)", inp("cpa_min_deposit", (p.cpa || {}).min_deposit || 0, 'type="number" min="0"'))}${field("Min. lots", inp("cpa_min_lots", (p.cpa || {}).min_lots || 0, 'type="number" step="0.01" min="0"'))}${field("Within days of the deposit", inp("cpa_within_days", (p.cpa || {}).within_days || 30, 'type="number" min="1"'))}</div>
        <h3 style="margin-top:12px">Rules</h3><div class="c-grid g3">${field("Hold trades closed in under (seconds)", inp("min_hold_seconds", p.min_hold_seconds ?? 120, 'type="number" min="0"'))}${field("CPA holdback (days)", inp("holdback_days", p.holdback_days ?? 30, 'type="number" min="0"'))}</div>
        ${p.id ? `<div class="c-banner" id="prev" style="margin-top:12px">Preview: loading…</div>${field("Preview symbol", inp("pv_sym", "EURUSD", 'id="pvS"'))}` : ""}`,
      onOpen: el => {
        const list = $("#pgList", el), addSel = $("#pgAddSel", el);
        const wire = () => { $$("[data-pg]", el).forEach(b => { if (b.dataset.w) return; b.dataset.w = 1; $$("input", b).forEach(i => i.addEventListener("input", () => pgCheck(b))); $("[data-pgdel]", b).addEventListener("click", () => b.remove()); pgCheck(b); }); };
        if (addSel) addSel.addEventListener("change", () => { const g = allGroups.find(z => z.name === addSel.value); addSel.value = ""; if (!g) return;
          if ($$("[data-pg]", el).some(b => b.dataset.pg === g.name)) return toast("That group is already in the plan");
          if ($$("[data-pg]", el).some(b => (allGroups.find(z => z.name === b.dataset.pg) || {}).type === g.type)) return toast(`The plan already has a group for ${g.type_name || g.type}. One group per account type.`);
          list.insertAdjacentHTML("beforeend", pgBlock({ group: g.name, rates: {}, override: {} }, g)); wire(); });
        wire();
        const pv = async () => { const sym = ($("#pvS", el) || {}).value || "EURUSD"; try { const r = await API.call("ibPlanPreview", p.id, sym, 1, "*", null); $("#prev", el).textContent = `A 1-lot ${r.symbol} trade (${GL[r.symbol_group]}) pays ${money(r.ib)} to the IB and ${money(r.master)} to a master on this plan${r.cpa ? `; CPA ${money(r.cpa)}` : ""}. Saved values.`; } catch (e) { $("#prev", el).textContent = e.message; } }; if (p.id) { pv(); $("#pvS", el).addEventListener("input", C.debounce(pv, 300)); } },
      onSubmit: async (v, f) => {
        const blocks = $$("[data-pg]", f); if (blocks.map(pgCheck).some(Boolean)) throw new Error("Fix the numbers marked in red.");
        const groups = blocks.map(b => ({ group: b.dataset.pg, rates: Object.fromEntries(GROUPS.map(sg => [sg, Number($(`[data-r="${sg}"]`, b).value) || 0])), override: Object.fromEntries(GROUPS.map(sg => [sg, Number($(`[data-o="${sg}"]`, b).value) || 0])) }));
        const rates = GROUPS.filter(g => v["r_" + g] !== "").map(g => ({ account_type: "*", symbol_group: g, per_lot: Number(v["r_" + g]) || 0 }));
        types.forEach(t => GROUPS.forEach(g => { const val = v["t_" + t.id + "_" + g]; if (val !== "" && val != null) rates.push({ account_type: t.id, symbol_group: g, per_lot: Number(val) || 0 }); }));
        await API.call("saveIbPlan", { id: p.id, name: v.name, active: !!v.active, groups, rates, override_per_lot: GROUPS.map(g => ({ symbol_group: g, per_lot: Number(v["o_" + g]) || 0 })), cpa: { enabled: !!v.cpa_enabled, amount: v.cpa_amount, min_deposit: v.cpa_min_deposit, min_lots: v.cpa_min_lots, within_days: v.cpa_within_days }, min_hold_seconds: v.min_hold_seconds, holdback_days: v.holdback_days });
        toast("Plan saved"); C.render();
      } });
  }

  // Daily commission run: when it runs (India time), the last run, Run now, history
  const istTime = iso => iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST" : "—";
  const TRIG = { schedule: "Daily run", manual: "Run by hand", cron: "Cron link" };
  function runCard(i) { const l = i.last, ps = isPS();
    return `<div class="c-card" id="ibRun" style="margin-bottom:14px"><div class="c-row" style="justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px">
      <div><h3 style="margin:0">Commission calculation <small>${i.mode === "live" ? "continuous: after every MT5 sync" : `every day at ${esc(i.time_ist)} IST, after market close`}</small></h3>
        <div style="font-size:14px;margin-top:6px;line-height:22px">${i.mode === "live" ? "" : `<b>Next run:</b> ${istTime(i.next_at)}${i.due ? ' <span class="c-tag" style="--c:var(--warn)">DUE NOW</span>' : ""} · `}<b>Last run:</b> ${l ? `${istTime(l.at)} · ${esc(TRIG[l.trigger] || l.trigger)}${l.by ? " by " + esc(l.by_name) : ""} · ${num(l.deals)} closed trade${l.deals === 1 ? "" : "s"} → ${num(l.lines)} line${l.lines === 1 ? "" : "s"}, ${money(l.amount)}` : "not yet"}
        <br><span class="muted">${num(i.pending_trades)} closed trade${i.pending_trades === 1 ? "" : "s"} by IB clients waiting for the next run.</span></div></div>
      <div class="c-row">${i.runs.length ? '<button class="c-btn" id="ibRunHist">History</button>' : ""}${ps ? '<button class="c-btn pri" id="ibRunNow">Run now</button>' : ""}</div></div></div>`; }
  function wireRunCard(i) {
    const rn = $("#ibRunNow"); if (rn) rn.addEventListener("click", async () => {
      if (!(await confirmBox("Run commission now", "This reads the latest trades from MT5 and works out commission for every closed trade since the last run. Trades already done are never counted twice. The daily run still happens at " + i.time_ist + " IST.", "Run now", false))) return;
      rn.disabled = true; rn.textContent = "Running…";
      try { const r = await API.call("ibRunNow"); toast(`Done: ${r.deals} closed trades → ${r.lines} commission lines, ${money(r.amount)}`); C.render(); } catch (e) { toast(e.message); rn.disabled = false; rn.textContent = "Run now"; } });
    const hb = $("#ibRunHist"); if (hb) hb.addEventListener("click", () => modal({ title: "Commission runs", wide: true, submit: null,
      body: `<div class="c-scroll"><table class="c-table"><thead><tr><th>When (India time)</th><th>How</th><th class="r">Closed trades</th><th class="r">Lines</th><th class="r">Amount</th><th class="r">Took</th></tr></thead><tbody>${i.runs.map(r => `<tr><td>${istTime(r.at)}</td><td>${esc(TRIG[r.trigger] || r.trigger)}${r.by ? "<small>" + esc(r.by_name) + "</small>" : ""}</td><td class="num">${num(r.deals)}</td><td class="num">${num(r.lines)}</td><td class="num">${money(r.amount)}</td><td class="num">${(r.ms / 1000).toFixed(1)} s</td></tr>`).join("")}</tbody></table></div>
        ${i.cron_link ? '<p class="muted" style="font-size:12.5px">An outside cron service can also start it with the cron link (set up on the server).</p>' : ""}` }));
  }

  // the IB's own rebates per group (empty = the plan's number), with the limit for each cell: group max, or under a master the master's rate minus override
  function rebateCard(d) { const rb = d.rebates, edit = d.can_edit;
    return `<form class="c-card" id="rbF" novalidate><h3>Rebates for this IB <small>plan ${esc(rb.plan)}${rb.master ? ` · sub-IB of ${esc(rb.master.code)} (${esc(rb.master.plan)}): limited by the master's rates` : " · limited by each group's max"}</small></h3>
      ${rb.groups.map(g => `<div style="margin-top:10px"><div class="c-row"><b>${esc(g.type_name)}</b><span class="mono muted">${esc(g.group)}</span><span class="c-tag">MAX ${money(g.cap)} / LOT</span></div>
        <div class="c-scroll"><table class="c-table" style="min-width:640px"><thead><tr><th>$ per lot</th>${GROUPS.map(sg => `<th class="r">${GL[sg]}</th>`).join("")}</tr></thead><tbody><tr><td class="muted" style="font-size:12.5px">Empty = plan's number</td>
        ${GROUPS.map(sg => { const own = ((rb.own || {})[g.group] || {})[sg]; return `<td class="r"><input class="c-in" style="width:76px;text-align:right" type="number" min="0" step="0.01" data-rg="${esc(g.group)}" data-sg="${sg}" data-lim="${g.limit[sg]}" value="${own != null ? esc(own) : ""}" placeholder="${esc((g.plan_rates || {})[sg] ?? 0)}" ${edit ? "" : "disabled"}><small data-lm>max ${money(g.limit[sg])}</small></td>`; }).join("")}</tr></tbody></table></div></div>`).join("")}
      ${edit ? `<div class="c-row" style="margin-top:10px">${field("Reason (kept in the audit trail)", inp("reason", "", 'placeholder="e.g. agreed with the IB on 23 Dec"'))}<span class="sp"></span><button class="c-btn pri" type="submit">Save rebates</button></div><p class="err-msg" hidden></p>` : ""}</form>`; }
  function wireRebates(d) { const f = $("#rbF"); if (!f || !d.can_edit) return;
    const chk = i => { const v = i.value === "" ? Number(i.placeholder) || 0 : Number(i.value) || 0, lim = Number(i.dataset.lim), bad = v > lim + 1e-9; i.style.borderColor = bad ? "var(--down)" : i.value !== "" ? "var(--cta)" : ""; const m = i.nextElementSibling; if (m) m.style.color = bad ? "var(--down)" : ""; return bad; };
    const ins = $$("[data-rg]", f); ins.forEach(i => { i.addEventListener("input", () => chk(i)); chk(i); });
    f.addEventListener("submit", async e => { e.preventDefault(); const er = $(".err-msg", f); er.hidden = true;
      if (ins.map(chk).some(Boolean)) { er.textContent = "Some numbers are above their limit (marked in red)."; er.hidden = false; return; }
      const rates = {}; ins.forEach(i => { if (i.value === "") return; (rates[i.dataset.rg] = rates[i.dataset.rg] || {})[i.dataset.sg] = Number(i.value); });
      try { await API.call("savePartnerRates", d.partner.id, rates, f.elements.reason.value); toast("Rebates saved"); C.render(); } catch (err) { er.textContent = err.message; er.hidden = false; } }); }

  /* ------------------------------------------------------------ MT5 groups (Settings) */
  C.views.mt5groups = {
    title: "MT5 groups",
    async render(page, r, alive) {
      const rows = await API.call("listMt5Groups"); if (!alive()) return;
      const admin = C.state.user.role === "admin", ops = ["admin", "operations"].includes(C.state.user.role), types = meta().portal.account_types;
      const capCell = g => g.kind === "demo" ? '<span class="muted">No rebate</span>' : g.cap == null ? '<b style="color:var(--warn)">Set it</b><small>no number in the name</small>' : `<b>${money(g.cap)}</b><small>${g.cap_from === "set" ? "set here" : g.cap === 0 ? "no rebate" : "from the name"}</small>`;
      page.innerHTML = `<div class="c-banner">Only groups that start with <b class="mono">Global\\</b> are shown: those are ours. The number in a group's name is the most we pay per lot in total on that group (IB + master): <b class="mono">Global\\ECN_16_USD</b> → $16. Groups for direct clients are chosen on each account type in Client area settings.</div>
        <div class="c-row"><span class="sp"></span>${ops ? '<button class="c-btn" id="gLoad">Load groups from MT5</button>' : ""}${admin ? '<button class="c-btn pri" id="gAdd">Add a group</button>' : ""}</div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:980px"><thead><tr><th>MT5 group</th><th>Clients see</th><th>Account type</th><th>Kind</th><th>Direct clients</th><th>IB plans</th><th class="r">Max rebate / lot</th><th class="r">Accounts</th><th>In plans</th><th></th></tr></thead><tbody>
        ${rows.map(g => `<tr><td class="mono"><b>${esc(g.name)}</b></td><td>${esc(g.label || "")}</td><td>${esc(g.type_name || "—")}</td><td>${g.kind === "demo" ? '<span class="c-tag">DEMO</span>' : "Live"}</td>
          <td>${g.direct.length ? esc(g.direct.join(", ")) : '<span class="muted">—</span>'}</td><td>${g.ib ? '<span class="c-tag" style="--c:var(--up)">YES</span>' : '<span class="muted">No</span>'}</td>
          <td class="num">${capCell(g)}</td><td class="num">${num(g.accounts)}</td><td>${g.plans.length ? esc(g.plans.join(", ")) : '<span class="muted">—</span>'}</td>
          <td class="r">${admin ? `<button class="c-btn sm" data-g="${esc(g.name)}">Edit</button>` : ""}</td></tr>`).join("")}
        </tbody></table></div>${rows.length ? "" : `<div class="c-empty"><b>No groups yet</b>${ops ? "Load them from MT5, or add one by name." : ""}</div>`}</div>`;
      const edit = g => modal({ title: g ? "Edit group" : "Add a group", submit: "Save group",
        body: `<div class="c-grid">${field("MT5 group (exact name)", inp("name", g ? g.name : "Global\\", g ? "readonly" : 'placeholder="Global\\ECN_16_USD"'), "full")}
          ${field("Clients see it as", inp("label", g ? g.label : ""))}${field("Account type", sel("type", [["", "—"]].concat(types.map(t => [t.id, t.name])), g ? g.type : ""))}
          ${field("Kind", sel("kind", [["live", "Live"], ["demo", "Demo"]], g ? g.kind : "live"))}
          ${field("Max rebate per lot ($)", inp("cap", g && g.cap_from === "set" ? g.cap : "", `type="number" min="0" max="1000" step="0.01" placeholder="${g && g.cap_from === "name" ? "from the name: " + g.cap : "only if the name has no number"}"`))}
          <label class="c-switch full"><input type="checkbox" name="ib" ${g && g.ib ? "checked" : ""}><span>Can be used in IB plans</span></label></div>
          <p class="muted" style="font-size:12.5px">Leave "Max rebate" empty to read it from the name. Direct clients get the group set on their account type (Client area settings).</p>`,
        onSubmit: async v => { await API.call("saveMt5Group", { name: v.name, label: v.label, type: v.type, kind: v.kind, cap: v.cap, ib: !!v.ib }); toast("Group saved"); C.render(); },
        extra: g && !g.plans.length ? '<button type="button" class="c-btn danger" data-gdel>Remove</button>' : "",
        onOpen: el => { const d = $("[data-gdel]", el); if (d) d.addEventListener("click", async () => { if (!(await confirmBox("Remove group", `${g.name} will no longer be listed here. Nothing changes in MT5.`, "Remove"))) return; try { await API.call("removeMt5Group", g.name); toast("Removed"); C.render(); } catch (e) { toast(e.message); } }); } });
      $$("[data-g]").forEach(b => b.addEventListener("click", () => edit(rows.find(g => g.name === b.dataset.g))));
      const add = $("#gAdd"); if (add) add.addEventListener("click", () => edit(null));
      const ld = $("#gLoad"); if (ld) ld.addEventListener("click", async () => { ld.disabled = true; ld.textContent = "Loading…"; try { const x = await API.call("mt5GroupsLoad"); toast(`${x.added} new group${x.added === 1 ? "" : "s"} added${x.skipped ? `; ${x.skipped} not starting with Global\\ left out` : ""}`); C.render(); } catch (e) { toast(e.message); ld.disabled = false; ld.textContent = "Load groups from MT5"; } });
    },
  };

  /* ------------------------------------------------------------ month close */
  C.views.ibclose = {
    title: "Partner month close",
    async render(page, r, alive) {
      const d = await API.call("ibMonthReview", { period: r.params.period || "" }); if (!alive()) return;
      page.innerHTML = `<div class="c-row">${sel("period", months(13).map(m => [m, m]), d.period, 'id="mP" aria-label="Month"')}<span class="sp"></span></div>
        ${d.closable ? `<div class="c-banner">Commission is created every day at the 3 AM IST run and can be approved straight away. Check each partner's lines (open the profile to hold, release or adjust with a reason), then approve. Approved commission can be paid out; pending and held lines never are.</div>` : `<div class="c-banner warn">${esc(d.period)} hasn't started yet.</div>`}
        <div class="c-kpis">${kpi("Pending", money(d.totals.pending), "to approve")}${kpi("Held", money(d.totals.held), "not paid until released", d.totals.held ? "alert" : "")}${kpi("Approved or paid", money(d.totals.approved), "", "good")}</div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:860px"><thead><tr><th>Partner</th><th class="r">Lots</th><th class="r">Pending</th><th class="r">Held</th><th class="r">Approved / paid</th><th class="r">Reversed</th><th></th></tr></thead><tbody>
        ${d.rows.map(x => `<tr><td><a href="${C.href("partner/" + x.partner_id)}?per=${esc(d.period)}"><b class="mono">${esc(x.code || "—")}</b> ${esc(x.name)}</a>${x.status !== "approved" ? ` <span class="c-tag">${esc(x.status)}</span>` : ""}</td><td class="num">${num(x.lots)}</td><td class="num">${money(x.pending_amount)}<small>${x.pending} lines</small></td><td class="num">${money(x.held_amount)}<small>${x.held} lines</small></td><td class="num">${money(x.approved_amount)}</td><td class="num">${x.reversed}</td>
          <td class="r">${d.closable && x.pending ? `<button class="c-btn sm pri" data-ap="${esc(x.partner_id)}">Approve ${money(x.pending_amount)}</button>` : ""}</td></tr>`).join("")}
        </tbody></table></div>${d.rows.length ? "" : '<div class="c-empty"><b>No commission in this month</b></div>'}</div>`;
      $("#mP").addEventListener("change", e => C.go("ibclose", { period: e.target.value }));
      $$("[data-ap]").forEach(b => b.addEventListener("click", async () => { const x = d.rows.find(z => z.partner_id === b.dataset.ap); if (!(await confirmBox("Approve commission", `Approve ${money(x.pending_amount)} for ${x.code} (${x.pending} lines, ${d.period} and earlier)? The partner gets the statement email.`, "Approve", false))) return; try { const r2 = await API.call("ibApprovePeriod", x.partner_id, d.period); toast(`Approved ${r2.approved} lines · ${money(r2.amount)}`); C.render(); } catch (e) { toast(e.message); } }));
    },
  };

  /* ------------------------------------------------------------ IB report */
  C.views.ibreport = {
    title: "IB report",
    async render(page, r, alive) {
      const p = r.params, f = C.reportFilters(p), d = await API.call("ibReport", { from: f.from, to: f.to }); if (!alive()) return;
      const t = d.totals;
      page.innerHTML = C.rangeBar("ibreport", p, { agent: false, source: false, country: false }) + `
        <div class="c-kpis">${kpi("Link clicks", num(t.clicks))}${kpi("Sign-ups", num(t.signups), t.clicks ? pct(t.signups / t.clicks * 100) + " of clicks" : "")}${kpi("First deposits", num(t.ftd), t.signups ? pct(t.ftd / t.signups * 100) + " of sign-ups" : "", "good")}${kpi("Net deposits", money(t.net))}${kpi("Commission", money(t.commission), "paid " + money(t.paid) + (t.net > 0 ? " · " + pct(t.commission / t.net * 100) + " of net deposits" : ""))}</div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:1200px"><thead><tr><th>Partner</th><th class="r">Clicks</th><th class="r">Sign-ups</th><th class="r">FTDs</th><th class="r">Net deposits</th><th class="r">Lots</th><th class="r">Commission</th><th class="r">% of net dep.</th><th class="r">Cost per FTD</th><th>Top symbols</th></tr></thead><tbody>
        ${d.rows.map(x => `<tr><td><a href="${C.href("partner/" + x.id)}"><b class="mono">${esc(x.code)}</b> ${esc(x.name)}</a>${x.master ? `<small>under ${esc(x.master)}</small>` : ""}</td><td class="num">${num(x.clicks)}</td><td class="num">${num(x.signups)}${x.signup_rate != null ? `<small>${pct(x.signup_rate)}</small>` : ""}</td><td class="num">${num(x.ftd)}${x.ftd_rate != null ? `<small>${pct(x.ftd_rate)}</small>` : ""}</td><td class="num">${money(x.net)}<small>in ${money(x.deposits)} · out ${money(x.withdrawals)}</small></td><td class="num">${num(x.lots)}</td><td class="num">${money(x.commission)}<small>paid ${money(x.paid)}</small></td><td class="num">${x.commission_pct == null ? "—" : pct(x.commission_pct)}</td><td class="num">${x.cost_per_ftd == null ? "—" : money(x.cost_per_ftd)}</td><td>${x.top_symbols.map(s => esc(s.symbol) + " " + s.lots).join(", ")}</td></tr>`).join("")}
        </tbody></table></div>${d.rows.length ? "" : '<div class="c-empty"><b>No active partners</b></div>'}</div>`;
      C.wireRange("ibreport", p);
    },
  };
  // Operations: partner payouts are in Deposits & withdrawals
  C.views.ibpayouts = { title: "IB payouts", render() { C.go("money", { type: "ib_payout" }); } };
})();
