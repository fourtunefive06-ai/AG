/* Absel CRM — Operations back office for the Absel Global client area:
   KYC review, account opening, client money (deposits, withdrawals, transfers), clients, balance import, client-area settings. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, num, money, fDate, fDT, ago, isAdmin, isSales, toast, modal, confirmBox, field, inp, sel } = C;
  const meta = () => C.state.meta;
  const { isOps, isKyc } = C;
  /* MT5 password from the back office. MT5 API on: changed IN MT5 (then confirmed by MT5), optionally shown to the client once.
     MT5 API off: the old "record only" (change it in MT5 Manager first). */
  /* Reject / decline / block with a reason from the list (reasons matching the client's open risk alerts first).
     The client gets the reason's professional text (+ an optional line); "Other" lets ops write their own. */
  C.reasonModal = async (kind, ids, o) => {
    let list = [];
    try { list = (await API.call("reasonCatalog", kind, ids.clientId || null, ids.paymentId || null)).reasons || []; } catch (e) { /* free text only */ }
    const rel = list.filter(r => r.related.length), groups = [...new Set(list.filter(r => !r.related.length).map(r => r.group))];
    const opt = r => `<option value="${esc(r.id)}">${esc(r.label)}${r.related.length ? " · matches risk " + esc(r.related.join(", ")) : ""}</option>`;
    const select = `<select class="c-sel" name="reason_id" id="rsSel"><option value="">Choose a reason…</option>${rel.length ? `<optgroup label="Matches the risk found on this client">${rel.map(opt).join("")}</optgroup>` : ""}${groups.map(g => `<optgroup label="${esc(g)}">${list.filter(r => !r.related.length && r.group === g).map(opt).join("")}</optgroup>`).join("")}<option value="__other">Other: write my own</option></select>`;
    modal({ title: o.title, submit: o.submit, danger: true,
      body: `${field(o.label || "Reason", select)}<div id="rsPrev" class="muted" style="font-size:13px;background:var(--bg2,#F4F6FA);border-radius:8px;padding:10px;margin-top:8px;display:none"></div>
        <div id="rsNote" style="display:none;margin-top:8px">${field("Add a line for the client (optional)", '<textarea class="c-ta" name="note" rows="2"></textarea>')}</div>
        <div id="rsOwn" style="display:none;margin-top:8px">${field(o.ownLabel || "Reason (the client sees this)", '<textarea class="c-ta" name="reason" rows="3"></textarea>')}</div>
        ${o.internal ? `<div style="margin-top:8px">${field("Internal note (only staff see it)", inp("internal", ""))}</div>` : ""}`,
      onOpen: el => { const s = $("#rsSel", el); s.addEventListener("change", () => { const r = list.find(z => z.id === s.value), own = s.value === "__other";
        $("#rsPrev", el).style.display = r ? "block" : "none"; $("#rsNote", el).style.display = r ? "block" : "none"; $("#rsOwn", el).style.display = own ? "block" : "none";
        if (r) $("#rsPrev", el).innerHTML = `<b>The client will read:</b> ${esc(r.text)}${r.forfeit ? '<br><b style="color:var(--down)">The bonus credit on this account will be removed (bonus credit only, never real money).</b>' : ""}${r.profit ? '<br><b style="color:var(--down)">Then the balance is set to the client\'s own funds (0 if they never deposited): bonus profit out, or a negative balance back to 0. Two admins approve it in MT5 money.</b>' : ""}`; }); if (rel.length) { s.value = rel[0].id; s.dispatchEvent(new Event("change")); } },
      onSubmit: async v => {
        if (!v.reason_id) throw new Error("Choose a reason");
        const own = v.reason_id === "__other"; if (own && !String(v.reason || "").trim()) throw new Error("Write the reason");
        await o.onSubmit(own ? { reason: v.reason.trim(), internal: v.internal } : { reason_id: v.reason_id, note: (v.note || "").trim(), internal: v.internal });
      } });
  };
  // MT5 money: balance or credit, in or out. Balance always needs two admins; credit above the limit a second admin.
  C.mt5MoneyModal = (id, login, done) => {
    const lim = (meta().mt5 || {}).money_second_over || 500;
    modal({ title: "Balance / credit · " + login, submit: "Send to MT5",
      body: `<div class="c-grid">${field("What", sel("type", [["balance", "Balance (client's money, withdrawable)"], ["credit", "Credit (bonus, not withdrawable)"]], "balance"))}${field("Direction", sel("direction", [["in", "In: add to the account"], ["out", "Out: remove from the account"]], "in"))}
        ${field("Amount (USD)", inp("amount", "", 'type="number" step="0.01" min="0.01" max="1000000" required'))}${field("Reason (kept in the audit log)", inp("reason", "", 'required minlength="5" placeholder="e.g. Compensation for slippage on ticket 123456"'), "full")}
        <label class="full" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="tell_client" value="1"> Email the client about it</label>
        <label class="full" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="confirm_repeat" value="1"> Yes, this is a second one (only if you just sent the same amount)</label></div>
        <p class="muted" style="font-size:12px">A confirmation code with these details is emailed to the admin email first. After the code: <b>balance in or out always needs two different admins</b> (you count if you are an admin); credit up to ${money(lim)} is posted straight away, above ${money(lim)} another admin approves first. Approvals are in Client money → MT5 money. Money out is refused by MT5 if the free margin isn't enough.</p>`,
      onSubmit: async v => {
        const amt = Number(v.amount); if (!(amt > 0)) throw new Error("Enter the amount.");
        const word = `${v.direction === "in" ? "Add" : "Remove"} ${money(amt)} ${v.type === "credit" ? "credit" : "balance"} ${v.direction === "in" ? "to" : "from"} ${login}`;
        if (!(await confirmBox("Check before sending", `${word}?\n\nReason: ${v.reason}${v.type === "balance" ? "\n\nBalance in or out: it waits until two different admins have approved it." : amt > lim ? "\n\nAbove " + money(lim) + ": it waits for a second admin's approval." : "\n\nThis is sent to MT5 now."}`, "Yes, send", false))) throw new Error("Not sent.");
        const r0 = await API.call("mt5MoneyRequest", { account_id: id, type: v.type, direction: v.direction, amount: amt, reason: v.reason, tell_client: !!v.tell_client, confirm_repeat: !!v.confirm_repeat });
        setTimeout(() => C.mt5OtpModal(r0, done), 50);
      } });
  };
  // Step 2: the emailed code. Nothing is sent to MT5 before it is entered.
  C.mt5OtpModal = (r0, done) => {
    const o = r0.money;
    modal({ title: "Enter the confirmation code", submit: "Confirm and send to MT5",
      body: `<p>A 6-digit code with the details of this operation was emailed to <b>${esc(r0.sent_to || "the MT5 money email")}</b>. It is valid for 10 minutes.</p>
        <p class="muted">${esc(o.label)} ${money(o.amount)} on <span class="mono">${esc(o.login)}</span> · ${esc(o.reason)}</p>
        ${r0.dev_code ? `<p class="muted">Test server without email: the code is <b class="mono">${esc(r0.dev_code)}</b></p>` : ""}
        ${field("Code", inp("code", "", 'inputmode="numeric" autocomplete="one-time-code" maxlength="7" required style="font-size:20px;letter-spacing:4px"'))}
        <p style="font-size:12px"><a href="#" id="otpAgain">Send a new code</a></p>`,
      onOpen: () => { const a = document.getElementById("otpAgain"); if (a) a.addEventListener("click", async e => { e.preventDefault(); try { const x = await API.call("mt5MoneyResendOtp", o.id); toast("New code sent to " + x.sent_to + (x.dev_code ? " (" + x.dev_code + ")" : "")); } catch (err) { toast(err.message); } }); },
      onSubmit: async v => {
        const r = await API.call("mt5MoneyConfirmOtp", o.id, v.code);
        if (r.waiting) toast("Code confirmed. Waiting for admin approval in MT5 money"); else if (r.ok) toast(`Done in MT5 (deal #${r.money.ticket || "?"})`); else if (r.unknown) toast("MT5 didn't confirm. Use Check MT5 again in Client money → MT5 money"); else throw new Error("MT5 refused: " + (r.error || "unknown error"));
        done();
      } });
  };
  C.mt5MoneyList = async (page, alive) => {
    const d = await API.call("listMoneyOps", {}); if (!alive()) return;
    const me = C.state.user, admin = me.role === "admin", ST = { queued: ["info", "sending"], manual: ["warn", "do in MT5 Manager"], awaiting_otp: ["warn", "waiting for the email code"], expired: ["", "code not entered"], awaiting_approval: ["warn", "needs admin approval"], sending: ["info", "sending"], done: ["good", "done"], failed: ["bad", "failed"], unknown: ["warn", "not confirmed"], rejected: ["", "not approved"] };
    const act = o => {
      if (o.status === "manual") return `<button class="c-btn sm pri" data-mhand="${esc(o.id)}" title="MT5 money posting is off: do it in MT5 Manager, then confirm here">Done in MT5 Manager</button>`;
      if (o.status === "awaiting_otp") return o.by === me.id ? `<button class="c-btn sm pri" data-motp="${esc(o.id)}">Enter code</button>` : '<span class="muted" style="font-size:12px">waiting for the code</span>';
      if (o.status === "awaiting_approval") return `${!o.payment_id ? `<button class="c-btn sm danger" data-mrej="${esc(o.id)}">Reject</button> ` : ""}${admin && !(o.approvals || []).some(z => z.by === me.id) ? `<button class="c-btn sm pri" data-mok="${esc(o.id)}">${o.admins_needed && o.admins_needed - o.admins_so_far > 1 ? "Approve (1st of 2)" : "Approve and send"}</button>` : '<span class="muted" style="font-size:12px">waiting for another admin</span>'}${o.admins_needed ? `<small class="muted" style="display:block">admin approvals: ${o.admins_so_far} of ${o.admins_needed}</small>` : ""}`;
      if (o.status === "failed") return `<button class="c-btn sm" data-mretry="${esc(o.id)}">Retry</button>`;
      if (o.status === "unknown" || o.status === "sending") return `<button class="c-btn sm pri" data-mretry="${esc(o.id)}">Check MT5 again</button>`;
      return "";
    };
    page.querySelector("#mt5m").innerHTML = `${d.enabled ? `<div class="c-banner">Balance and credit, in and out, are sent to MT5 from here. Balance in or out always needs two different admins; credit above ${money(d.second_over)} needs another admin. Each operation has a unique MT5 comment, so a lost answer is resolved by finding the deal, never by sending twice.</div>` : `<div class="c-banner">MT5 money posting is off (Client area settings → MT5). Money moves in MT5 Manager.</div>`}
      <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:1000px"><thead><tr><th>When</th><th>Client / account</th><th>Operation</th><th class="r">Amount</th><th>Reason</th><th>Status</th><th></th></tr></thead><tbody>
      ${d.rows.map(o => `<tr><td class="mono">${fDT(o.created_at)}<small>${esc(o.by_name)}</small></td><td>${o.client ? `<a href="${C.href("client/" + o.client.id)}"><b>${esc(o.client.name)}</b></a>` : ""}<small class="mono">${esc(o.login)}</small></td>
        <td>${esc(o.label)}<small class="mono">${esc(o.comment)}</small></td><td class="num"><b>${o.direction === "out" ? "−" : ""}${money(o.amount)}</b></td><td>${esc(o.reason || "")}${o.reject_reason ? `<small>Not approved: ${esc(o.reject_reason)}</small>` : ""}</td>
        <td><span class="c-tag ${ST[o.status] ? ST[o.status][0] : ""}">${esc(ST[o.status] ? ST[o.status][1] : o.status)}</span>${o.ticket ? `<small class="mono">deal #${esc(o.ticket)}</small>` : ""}${(o.approvals || []).map(z => `<small>✓ ${esc(z.name)}</small>`).join("")}${o.error && o.status !== "done" ? `<small>${esc(o.error)}</small>` : ""}</td>
        <td class="r" style="white-space:nowrap">${isOps() ? act(o) : ""}</td></tr>`).join("")}</tbody></table></div>${d.rows.length ? "" : '<div class="c-empty"><b>No MT5 money operations yet</b></div>'}</div>`;
    const again = () => C.render();
    $$("[data-mok]").forEach(b => b.addEventListener("click", async () => { const o = d.rows.find(x => x.id === b.dataset.mok);
      const last = !(o.admins_needed && o.admins_needed - o.admins_so_far > 1);
      if (!(await confirmBox("Admin approval", `${o.label} ${money(o.amount)} on ${o.login}${o.client ? " (" + o.client.name + ")" : ""}\nEntered by ${o.by_name}. Reason: ${o.reason}${o.admins_needed ? `\nAdmin approvals so far: ${o.admins_so_far} of ${o.admins_needed}` : ""}\n\n${last ? "Approving sends it to MT5 now." : "After your approval, one more admin must approve before anything is sent."}`, last ? "Approve and send" : "Approve", false))) return;
      try { const r = await API.call("mt5MoneyApprove", o.id); toast(r.waiting ? "Approved. One more admin must approve before it is sent to MT5" : r.ok ? `Approved and done in MT5 (deal #${r.money.ticket || "?"})` : r.unknown ? "MT5 didn't confirm. Use Check MT5 again" : "MT5 refused: " + r.error); } catch (e) { toast(e.message); } again(); }));
    $$("[data-mhand]").forEach(b => b.addEventListener("click", () => { const o = d.rows.find(x => x.id === b.dataset.mhand); modal({ title: "Done in MT5 Manager", submit: "Confirm",
      body: `<p>${esc(o.label)}: ${o.direction === "out" ? "−" : ""}${money(o.amount)} credit on <span class="mono">${esc(o.login)}</span></p><p class="muted">${esc(o.reason)}</p>${field("Note (optional, e.g. MT5 deal number)", inp("note", ""), "full")}`,
      onSubmit: async v => { await API.call("mt5MoneyManualDone", o.id, v.note); toast("Marked done"); again(); } }); }));
    $$("[data-motp]").forEach(b => b.addEventListener("click", () => { const o = d.rows.find(x => x.id === b.dataset.motp); C.mt5OtpModal({ money: o, sent_to: o.otp_to }, again); }));
    $$("[data-mrej]").forEach(b => b.addEventListener("click", () => modal({ title: "Don't approve", body: field("Reason", inp("reason", "", "required"), "full"), submit: "Reject",
      onSubmit: async v => { await API.call("mt5MoneyReject", b.dataset.mrej, v.reason); toast("Rejected. Nothing was sent"); again(); } })));
    $$("[data-mretry]").forEach(b => b.addEventListener("click", async () => { b.disabled = true;
      try { const r = await API.call("mt5MoneyRetry", b.dataset.mretry); toast(r.ok ? `Done in MT5 (deal #${r.ticket || "?"})` : r.checked_none ? "Checked: nothing was posted in MT5. You can retry" : r.unknown ? "MT5 still didn't confirm. Try again in a minute" : "MT5 refused: " + (r.error || "")); } catch (e) { toast(e.message); } again(); }));
  };
  // Release an MT5 login opened by mistake (e.g. a duplicate) and keep it for the next client
  C.releaseLoginModal = (d, done) => modal({ title: "Release MT5 login " + d.login, submit: "Release and keep as spare", danger: true,
    body: `<p>Use this when the account was opened by mistake, for example twice for the same request. MT5 must show it <b>empty</b>: no balance, credit or open trades.</p>
      <ul style="font-size:13px;margin:0 0 12px;padding-left:18px"><li>Its passwords are changed to ones nobody knows, so it can't be used.</li><li>In MT5 it is renamed “Spare login”.</li>${d.account_id ? "<li>The client no longer sees it in the client area.</li>" : ""}<li>The next live account you approve gets this login instead of a new one.</li></ul>
      ${field("Reason", inp("reason", "", 'required minlength="5" placeholder="e.g. Duplicate of 44006 (approved twice)"'), "full")}`,
    onSubmit: async v => { await API.call("mt5ReleaseLogin", { account_id: d.account_id || null, login: d.login, reason: v.reason }); toast(`Login ${d.login} kept as a spare for the next client`); done(); } });
  C.mt5PwModal = (id, login, done) => {
    const api = (meta().mt5 || {}).mode === "api";
    if (!api) return modal({ title: "Record a new MT5 password", body: `<p class="muted">The MT5 Web API is off, so this does <b>not</b> change MT5. Change the password in MT5 Manager first, then record it here so the client can see it once.</p>${field("New password", inp("password", genPw(), 'class="c-in mono" autocomplete="off"'))}`, submit: "Record only",
      onSubmit: async v => { await API.call("setAccountPassword", id, v.password); toast("Recorded. The client can view it once"); done(); } });
    modal({ title: "Change MT5 password" + (login ? " · " + login : ""),
      body: `<p class="muted">This changes the password <b>in MT5 now</b>. The client's old password stops working immediately. MT5 then confirms the new one before anything is saved.</p>
        ${field("New MT5 password", inp("password", genPw(), 'class="c-in mono" autocomplete="off" maxlength="16"'))}<p class="muted" style="font-size:12.5px;margin-top:-6px">8 to 16 characters, with upper- and lower-case letters and a number. A strong one is suggested; you can type your own.</p>
        <label class="c-switch"><input type="checkbox" name="show_client" checked><span>Let the client see it once in the client area</span></label>
        <p class="muted" style="font-size:12.5px">Untick to give it to the client yourself (e.g. on a call). Either way the client gets a security email, and the change is in their timeline.</p>`,
      submit: "Change in MT5",
      onSubmit: async v => { const r = await API.call("mt5ChangePassword", id, v.password, { show_client: !!v.show_client }); toast(r.verified ? "Changed in MT5 and confirmed" : "Changed in MT5"); done(); } });
  };
  const mt5acc = () => { const m = meta().mt5 || {}; return m.mode === "api" && !!m.account_creation_enabled; }; // MT5 account creation switched on
  // Sends an MT5 account action (create, leverage) and explains the outcome in plain words. Money is never moved in MT5 from here.
  async function runMt5(method, args, okMsg) {
    const r = await API.call(method, ...args);
    if (r.ok) { toast(okMsg(r)); return r; }
    if (r.found === false) { toast("Checked: it isn't in MT5. No account was created, so you can try again."); return r; }
    throw new Error(r.unknown ? "MT5 didn't confirm in time. Nothing will be sent again until “Check MT5 again” has looked in MT5." : (r.error || "MT5 refused the operation."));
  }
  // Operations moves money in MT5 Manager with our reference in the comment; the sync finds the balance deal.
  const DONE_WORD = { deposit: "Seen in MT5", withdrawal: "Debit seen in MT5", transfer_out: "Debit seen in MT5", transfer_in: "Credit seen in MT5", ib_payout: "Seen in MT5", bonus: "Seen in MT5" };
  C.mt5Seen = m => {
    if (!m) return "";
    const leg = l => l.state === "match" ? `<small style="color:var(--up)">✓ ${esc(DONE_WORD[l.leg] || "Seen in MT5")} · deal #${esc(l.ticket)} · ${money(Math.abs(l.amount))} · ${fDT(l.deals[0].time)}</small>`
      : l.deals.length ? `<small style="color:var(--down)">⚠ ${esc(l.warn)}</small>` : `<small style="color:${l.state === "late" ? "var(--down)" : "var(--muted)"}">${l.state === "late" ? "⚠ " + esc(l.warn) : `Not in MT5 yet · comment <span class="mono">${esc(l.comment)}</span>`}</small>`;
    return m.legs.map(leg).join("") + m.warn.filter(w => !m.legs.some(l => l.warn === w)).map(w => `<small style="color:var(--down)">⚠ ${esc(w)}</small>`).join("");
  };
  C.mt5Done = d => !d ? "" : d.matched ? `<small style="color:var(--up)">✓ Seen in MT5 · deal #${esc((d.tickets || [d.ticket]).join(", #"))} · confirmed by ${esc(d.by_name || "")}</small>` : `<small style="color:var(--warn)">Confirmed without an MT5 match by ${esc(d.by_name || "")}: ${esc(d.reason)}</small>`;
  const hrs = h => h == null ? "—" : h < 1 ? Math.round(h * 60) + " min" : h < 48 ? Math.round(h * 10) / 10 + " h" : Math.round(h / 24) + " d";
  const late = (h, lim) => h != null && h > lim ? "c-wait late" : "";
  const KYC = { none: ["Not uploaded", "var(--muted)"], pending: ["To review", "var(--warn)"], approved: ["Approved", "var(--up)"], rejected: ["Rejected", "var(--down)"], resubmit: ["New documents asked", "var(--down)"] };
  const kycPill = s => { const [l, c] = KYC[s || "none"] || KYC.none; return `<span class="c-pill plain" style="--c:${c}">${esc(l)}</span>`; };
  const txUrl = g => !g || !g.txid ? "" : /^T/.test(g.address || "") || /trc|tron/i.test(g.network || "") ? "https://tronscan.org/#/transaction/" + g.txid : /^0x/.test(g.address || "") ? "https://etherscan.io/tx/" + g.txid : "";
  const gwCell = p => { const g = p.gateway; if (!g) return ""; const u = txUrl(g);
    return `<small><span class="c-tag info">${esc(g.provider.toUpperCase())}</span> ${esc({ creating: "starting", waiting: "waiting for payment", partial: "partly paid", paid: "paid", expired: "expired", review: "needs decision", error: "error" }[g.status] || g.status)}${Number(g.paid) > 0 ? " · received " + (g.paid_local ? esc(g.currency) + " " + esc(g.paid_local) + " = $" + esc(g.paid) + (g.net_local ? " (after fees " + esc(g.net_local) + ")" : "") : esc(g.paid) + " " + esc(g.currency || "")) : ""}${g.returned === "success" && !(Number(g.paid) > 0) ? " · client returned from a successful payment" : ""}${g.risk != null ? " · AML risk " + esc(g.risk) + "%" : ""}</small>${g.txid ? `<small class="mono">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(g.txid.slice(0, 18))}…</a>` : esc(g.txid.slice(0, 18)) + "…"}</small>` : ""}${g.review ? `<small style="color:var(--warn)">${esc(g.review)}</small>` : ""}${g.error ? `<small style="color:var(--down)">${esc(g.error)}</small>` : ""}`; };
  const PST = { paid: ["Paid, credit MT5", "var(--cta)"], pending: ["Waiting", "var(--warn)"], first_approved: ["1 of 2 approvals", "var(--warn)"], approved: ["Approved, to pay", "var(--cta)"], completed: ["Completed", "var(--up)"], rejected: ["Rejected", "var(--down)"], cancelled: ["Cancelled by client", "var(--muted)"], requested: ["To open", "var(--warn)"], open: ["Open", "var(--up)"], closed: ["Closed", "var(--muted)"] };
  const pPill = s => { const [l, c] = PST[s] || [s, "var(--muted)"]; return `<span class="c-pill plain" style="--c:${c}">${esc(l)}</span>`; };
  const KIND = id => (meta().kyc_kinds.find(k => k.id === id) || { label: id.replace("_", " ") }).label.split(" (")[0];
  C.openClientFile = async id => {
    try {
      const f = await API.call("getClientFile", id);
      if (f.type === "application/pdf") { const bin = atob(f.data.split(",")[1]), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); window.open(URL.createObjectURL(new Blob([u8], { type: "application/pdf" })), "_blank"); return; }
      modal({ title: f.name, wide: true, body: `<img src="${esc(f.data)}" alt="${esc(f.name)}" style="max-width:100%;border-radius:8px;display:block;margin:0 auto">` });
    } catch (e) { toast(e.message); }
  };
  // 12 characters, always with upper case, lower case and a digit (MT5's password rule)
  const genPw = () => { const U = "ABCDEFGHJKLMNPQRSTUVWXYZ", L = "abcdefghijkmnpqrstuvwxyz", D = "23456789", A = U + L + D, r = crypto.getRandomValues(new Uint8Array(12)), pick = (set, b) => set[b % set.length];
    const c = [pick(U, r[0]), pick(L, r[1]), pick(D, r[2])].concat([...r.slice(3, 11)].map(b => pick(A, b))); for (let i = c.length - 1; i > 0; i--) { const j = r[11] % (i + 1); [c[i], c[j]] = [c[j], c[i]]; } return c.slice(0, 5).join("") + "-" + c.slice(5).join(""); };
  const seg = (route, tabs, cur, params = {}) => `<div class="c-seg">${tabs.map(([k, l, n]) => `<button data-seg="${k}" class="${cur === k ? "on" : ""}">${esc(l)}${n ? ` <b class="mono">${n}</b>` : ""}</button>`).join("")}</div>`;
  const wireSeg = (route, key, params = {}) => $$("[data-seg]").forEach(b => b.addEventListener("click", () => C.go(route, Object.assign({}, params, { [key]: b.dataset.seg }))));
  const kpi = (label, val, sub, cls = "", href = "") => `<${href ? "a" : "div"} class="c-kpi ${cls}" ${href ? `href="${C.href(href)}" style="text-decoration:none"` : ""}><span>${esc(label)}</span><b>${val}</b><small>${sub || ""}</small></${href ? "a" : "div"}>`;

  /* ------------------------------------------------------------ overview */
  C.views.ops = {
    title: "Operations desk",
    async render(page, r, alive) {
      const d = await API.call("opsOverview"); if (!alive()) return;
      const q = d.queues, m = d.money;
      page.innerHTML = `<div class="c-banner">Everything clients ask for in the Absel Global client area lands here. Do the step at Absel Markets (back-office or MT5 Manager), then record it so the client sees it at once.</div>
        <div class="c-kpis">
          ${kpi("Documents to review", num(q.kyc), q.kyc ? "oldest " + hrs(q.kyc_oldest_h) : "all clear", q.kyc_oldest_h > 8 ? "alert" : "", "kyc")}
          ${isOps() ? kpi("Accounts to open", num(q.accounts), q.accounts ? "oldest " + hrs(q.accounts_oldest_h) : "all clear", q.accounts_oldest_h > 8 ? "alert" : "", "openacc") : ""}
          ${isOps() ? kpi("Deposits to confirm", num(q.deposits), q.deposits ? "oldest " + hrs(q.deposits_oldest_h) : "all clear", q.deposits_oldest_h > 4 ? "alert" : "", "money?type=deposit") : ""}
          ${isOps() ? kpi("Withdrawals", num(q.withdrawals), `${money(m.pending_wd)} waiting${q.second_approval ? " · " + q.second_approval + " need a 2nd approval" : ""}`, q.withdrawals_oldest_h > 24 ? "alert" : "", "money?type=withdrawal") : ""}
          ${isOps() ? kpi("Transfers", num(q.transfers), "between client accounts", "", "money?type=transfer") : ""}
        </div>
        <div class="c-kpis">
          ${kpi("Deposits today", money(m.dep_today), "this month " + money(m.dep_month), "good")}${kpi("Withdrawals today", money(m.wd_today), "this month " + money(m.wd_month))}
          ${kpi("Net this month", money(m.dep_month - m.wd_month), "deposits − withdrawals")}
          ${kpi("Clients", num(d.clients.total), `${d.clients.today} new today · ${d.clients.verified} verified · ${d.clients.funded} funded`, "", "clients")}
          ${kpi("MT5 accounts", num(d.accounts.live), d.accounts.demo + " demo")}
        </div>
        ${isOps() && d.mt5 && d.mt5.mode === "api" ? `<div class="c-card c-row"><div><b>MT5 sync</b> ${d.mt5.failing_since ? '<span class="c-pill plain" style="--c:var(--down)">Failing</span>' : '<span class="c-pill plain" style="--c:var(--up)">Running</span>'}<p class="muted" style="font-size:13px">${d.mt5.last_ok_at ? "Balances, trades and open positions read from MT5 " + ago(d.mt5.last_ok_at) + "." : "Not synced yet."}${d.mt5.last_error ? " Last error: " + esc(d.mt5.last_error) : ""}${d.mt5.unlinked ? ` <a href="${C.href("mt5unlinked")}">${num(d.mt5.unlinked)} MT5 accounts to link</a>.` : ""}</p>
          <p style="font-size:13px;margin-top:4px">${[d.mt5.seen ? `<a href="${C.href("money?type=all")}">${num(d.mt5.seen)} seen in MT5, waiting for your confirm</a>` : "", d.mt5.mismatch ? `<span style="color:var(--down)">${num(d.mt5.mismatch)} with a different amount or account in MT5</span>` : "", d.mt5.late ? `<span style="color:var(--down)">${num(d.mt5.late)} not in MT5 after ${esc((meta().mt5 || {}).match_after_hours || 2)} h</span>` : "", d.mt5.unknown_refs ? `<a href="${C.href("mt5recon")}" style="color:var(--down)">${num(d.mt5.unknown_refs)} MT5 deals with a reference we don't know</a>` : "", d.mt5.accounts_failed ? `<a href="${C.href("openacc")}" style="color:var(--down)">${num(d.mt5.accounts_failed)} accounts MT5 didn't create</a>` : ""].filter(Boolean).join(" · ") || '<span class="muted">Money moves in MT5 Manager; nothing waiting to match.</span>'}</p></div><span class="sp"></span><a class="c-btn" href="${C.href("mt5recon")}">MT5 reconciliation</a></div>` : ""}
        ${isOps() && !(d.mt5 && d.mt5.mode === "api") ? `<div class="c-card c-row"><div><b>Balances</b><p class="muted" style="font-size:13px">${d.last_balance_import ? "Last import " + fDT(d.last_balance_import) + " (" + ago(d.last_balance_import) + ")" : "Not imported yet."} Import the daily balance report from Absel Markets so clients see up-to-date balances.</p></div><span class="sp"></span><a class="c-btn pri" href="${C.href("balances")}">Import balances</a></div>` : ""}`;
    },
    refresh(page, r, alive) { return this.render(page, r, alive); },
  };

  /* ------------------------------------------------------------ KYC */
  C.views.kyc = {
    title: "KYC review",
    async render(page, r, alive) {
      const st = r.params.status || "pending", rows = await API.call("listKyc", { status: st }); if (!alive()) return;
      page.innerHTML = `${seg("kyc", [["pending", "To review"], ["resubmit", "Waiting for new documents"], ["rejected", "Rejected"], ["approved", "Approved"], ["none", "Not uploaded"]], st)}
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:980px"><thead><tr><th>Client</th><th>Country</th><th>Documents</th><th>Waiting</th><th>Sales owner</th><th></th></tr></thead><tbody>
        ${rows.map(x => `<tr><td><a href="${C.href("client/" + x.id)}"><b>${esc(x.name)}</b></a>${x.quick ? C.qsTag(x.quick) + (x.quick.kyc_sent_at && x.kyc.status === "pending" ? `<small style="color:var(--down);font-weight:700">Waiting on screen since ${C.ago(x.quick.kyc_sent_at)} · approve opens ${esc(x.quick.type_name)} 1:${esc(x.quick.leverage)}</small>` : "") : ""}<small>${esc(x.email)} · ${esc(x.dial_code)} ${esc(x.phone)}</small>${x.dob ? `<small>Born ${esc(x.dob)}${x.nationality ? " · " + esc(x.nationality) : ""}</small>` : ""}</td><td>${C.ctry(x.country)}<small>${esc([x.address, x.city].filter(Boolean).join(", "))}</small></td>
          <td>${x.docs.length ? x.docs.map(dc => `<button class="c-btn sm" data-doc="${esc(dc.id)}" title="${esc(dc.name)}">${esc(KIND(dc.kind))}${dc.review === "rejected" ? " ✕" : dc.review === "approved" ? " ✓" : ""}</button>`).join(" ") : '<span class="muted">none</span>'}${x.kyc.reason ? `<small>${esc(x.kyc.reason)}</small>` : ""}</td>
          <td><span class="${late(x.waiting_h, 8)}">${x.waiting_h != null ? hrs(x.waiting_h) : "—"}</span></td><td>${esc(x.owner_name)}</td>
          <td class="r" style="white-space:nowrap">${st !== "approved" && x.docs.length ? `<button class="c-btn sm" data-fix="${esc(x.id)}">Ask for new</button> <button class="c-btn sm danger" data-rej="${esc(x.id)}">Reject</button> <button class="c-btn sm good" data-ok="${esc(x.id)}">Approve</button>` : ""}</td></tr>`).join("")}
        </tbody></table></div>${rows.length ? "" : '<div class="c-empty"><b>Nothing here</b></div>'}</div>
        <p class="muted" style="font-size:12.5px">Check the ID is valid and readable, the name matches, the address proof is under 3 months old, and the selfie matches the ID. Approving moves the lead to “KYC verified” and emails the client. Send the KYC pack to Absel Markets as your agreement requires.</p>`;
      wireSeg("kyc", "status");
      $$("[data-doc]").forEach(b => b.addEventListener("click", () => C.openClientFile(b.dataset.doc)));
      const done = () => C.render();
      $$("[data-ok]").forEach(b => b.addEventListener("click", async () => { const x = rows.find(y => y.id === b.dataset.ok); if (!(await confirmBox("Approve documents", `Approve ${x.name}'s identity and address?`, "Approve", false))) return; try { await API.call("decideKyc", x.id, "approved"); toast("Approved. The client and sales owner were told"); done(); } catch (e) { toast(e.message); } }));
      const reasonModal = (id, decision) => modal({ title: decision === "rejected" ? "Reject documents" : "Ask for new documents", body: field("What's wrong? The client sees this.", sel("preset", ["", "The photo is blurry or cut off", "The proof of address is older than 3 months", "The name doesn't match the ID", "The ID has expired", "Upload the back of your ID card"], "", 'id="kP"') + '<textarea class="c-ta" name="reason" id="kR" rows="3" style="margin-top:8px"></textarea>'), submit: decision === "rejected" ? "Reject" : "Send", danger: decision === "rejected", onOpen: el => $("#kP", el).addEventListener("change", e => { $("#kR", el).value = e.target.value; }), onSubmit: async v => { await API.call("decideKyc", id, decision, v.reason); toast("Sent to the client"); done(); } });
      $$("[data-fix]").forEach(b => b.addEventListener("click", () => reasonModal(b.dataset.fix, "resubmit")));
      $$("[data-rej]").forEach(b => b.addEventListener("click", () => reasonModal(b.dataset.rej, "rejected")));
    },
    refresh(page, r, alive) { return this.render(page, r, alive); },
  };

  /* ------------------------------------------------------------ account opening */
  C.views.openacc = {
    title: "Account opening",
    async render(page, r, alive) {
      const st = r.params.status || "requested", rows = await API.call("listAccountRequests", { status: st, q: r.params.q || "" }); if (!alive()) return;
      page.innerHTML = `<div class="c-row">${seg("openacc", [["requested", "To open"], ["open", "Open"], ["rejected", "Declined"], ["closed", "Closed"]], st)}<span class="sp"></span><input class="c-in" style="width:240px" type="search" id="aQ" placeholder="Search name, email or MT5 login" value="${esc(r.params.q || "")}"></div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:980px"><thead><tr><th>Requested</th><th>Client</th><th>KYC</th><th>Account</th><th>MT5 login</th><th>${st === "requested" ? "Waiting" : "Opened by"}</th><th></th></tr></thead><tbody>
        ${rows.map(a => `<tr><td>${fDT(a.created_at)}</td><td>${a.client ? `<a href="${C.href("client/" + a.client.id)}"><b>${esc(a.client.name)}</b></a><small>${esc(a.client.email)} · ${C.ctry(a.client.country)}</small>` : "—"}</td><td>${kycPill(a.client && a.client.kyc)}</td>
          <td><b>${esc(a.type_name)}</b> <span class="c-tag ${a.kind === "live" ? "info" : ""}">${a.kind.toUpperCase()}</span><small>1:${esc(a.leverage)} · ${esc(a.currency)}${a.kind === "demo" && a.balance > 0 ? " · $" + num(a.balance) + " practice" : ""}</small>${a.duplicate ? `<small style="color:var(--down)">⚠ Possible duplicate: ${esc(a.duplicate)}</small>` : ""}${a.spare_next ? `<small class="muted">Spare login ${esc(a.spare_next)} goes to the next approval</small>` : ""}</td>
          <td class="mono">${esc(a.login || "—")}<small>${esc(a.server || "")}${a.group ? " · " + esc(a.group) : ""}</small></td>
          <td>${st === "requested" ? `<span class="${late(a.waiting_h, 8)}">${hrs(a.waiting_h)}</span>` : esc(a.opened_by_name)}${a.status === "creating" ? `<small style="color:var(--warn)">Being opened in MT5…${a.approved_at ? " since " + fDT(a.approved_at) : ""}</small>` : ""}${a.mt5_created ? "<small>created in MT5</small>" : ""}${a.mt5_created && a.kind === "demo" ? (a.demo_funded ? `<small class="muted">Practice balance $${Number(a.demo_funded).toLocaleString("en-US")} added</small>` : a.demo_balance ? `<small style="color:var(--warn)">$${Number(a.demo_balance).toLocaleString("en-US")} not added: add it in MT5 Manager</small>` : '<small class="muted">Fund demo in MT5 Manager if needed</small>') : ""}${a.reject_reason ? `<small>${esc(a.reject_reason)}</small>` : ""}${a.mt5_error ? `<small style="color:var(--down)">${esc(a.mt5_error)}${a.mt5_error_at ? " · " + fDT(a.mt5_error_at) : ""}</small>` : ""}</td>
          <td class="r" style="white-space:nowrap">${a.status === "creating" && isOps() ? (Date.now() - Date.parse(a.approved_at || a.created_at) > 120e3 ? `<button class="c-btn sm pri" data-chk="${esc(a.id)}">Check MT5 again</button>` : '<span class="muted" style="font-size:12px">being opened…</span>')
            : st === "requested" && isOps() && mt5acc() ? `<button class="c-btn sm" data-dec="${esc(a.id)}">Decline</button> ${a.mt5_error ? `<button class="c-btn sm ghost" data-open="${esc(a.id)}" title="Only if MT5 keeps failing: open it in MT5 Manager and type the details">Record manually</button> ` : ""}<button class="c-btn sm pri" data-create="${esc(a.id)}">${a.mt5_error ? "Retry" : "Approve"}</button>`
            : st === "requested" && isOps() ? `<button class="c-btn sm" data-dec="${esc(a.id)}">Decline</button> <button class="c-btn sm pri" data-open="${esc(a.id)}">Record as opened</button>` : st === "open" && isOps() ? `<button class="c-btn sm" data-pw="${esc(a.id)}" data-login="${esc(a.login || "")}">Change password</button>${mt5acc() && a.login ? ` <button class="c-btn sm ghost" data-rel="${esc(a.id)}" data-login="${esc(a.login)}" title="Opened by mistake (e.g. a duplicate): keep the login for the next client">Release login</button>` : ""}` : ""}</td></tr>`).join("")}
        </tbody></table></div>${rows.length ? "" : '<div class="c-empty"><b>Nothing here</b></div>'}</div>`;
      wireSeg("openacc", "status");
      $("#aQ").addEventListener("input", C.debounce(e => C.go("openacc", { status: st, q: e.target.value.trim() }), 400));
      const done = () => C.render(), find = id => rows.find(x => x.id === id);
      $$("[data-open]").forEach(b => b.addEventListener("click", () => {
        const a = find(b.dataset.open), lev = (meta().portal.account_types.find(t => t.id === a.type) || {}).leverages || [a.leverage];
        modal({ title: `Record ${a.kind} account for ${a.client ? a.client.name : ""}`, wide: true, submit: "Save and notify client",
          body: `<p class="muted">First create the account at Absel Markets (MT5 Manager): ${esc(a.type_name)}, 1:${esc(a.leverage)}, ${esc(a.currency)}${a.kind === "demo" ? ", practice balance $" + num(a.balance) : ""}. Then enter the details here.</p>
            ${a.client && a.client.kyc !== "approved" && a.kind === "live" ? '<div class="c-banner warn">KYC is not approved for this client.</div>' : ""}
            <div class="c-grid">${field("MT5 login", inp("login", "", 'inputmode="numeric" autocomplete="off"'))}${field("Server", inp("server", meta().portal.default_server || "", 'placeholder="e.g. AbselGlobal-Live"'))}${field("Group (internal)", inp("group", ""))}${field("Leverage", sel("leverage", lev.map(x => [x, "1:" + x]), a.leverage))}
            ${field("First password (shown once to the client)", `<div class="c-row" style="flex-wrap:nowrap">${inp("password", genPw(), 'autocomplete="off" class="c-in mono"')}<button type="button" class="c-btn sm" id="gp">New</button></div>`, "full")}</div>
            <p class="muted" style="font-size:12.5px">The client sees the password once in the client area, then it's deleted. It isn't stored anywhere you can read it again, and it is not emailed.</p>`,
          onOpen: el => $("#gp", el).addEventListener("click", () => { $("[name=password]", el).value = genPw(); }),
          onSubmit: async v => { await API.call("openAccount", a.id, v); toast("Saved. The client was emailed"); done(); } });
      }));
      $$("[data-rel]").forEach(b => b.addEventListener("click", () => C.releaseLoginModal({ account_id: b.dataset.rel, login: b.dataset.login }, done)));
      $$("[data-create]").forEach(b => b.addEventListener("click", async () => {
        if (b.disabled) return; // one approval per click: the button stays off until the answer
        const a = find(b.dataset.create), t = meta().portal.account_types.find(z => z.id === a.type) || {}, g = a.kind === "live" && a.ib_group ? a.ib_group : a.kind === "demo" ? t.mt5_demo_group : t.mt5_group;
        if (a.duplicate && !(await confirmBox("Possible duplicate", `${a.client ? a.client.name : "This client"}: ${a.duplicate}.\n\nOnly continue if the client really asked for a second ${a.type_name} account. Otherwise decline this request.`, "Yes, open a second account", true))) return;
        if (!(await confirmBox("Approve account request", `${a.spare_next ? "Spare login " + a.spare_next + " will be reused. " : ""}Approve and create a ${a.kind} ${a.type_name} account (1:${a.leverage}) for ${a.client ? a.client.name : "the client"} in MT5 group ${g || "(not set)"}? The login, server, group, leverage and passwords are filled in automatically by the MT5 Web API. The account starts with a zero balance (our system never funds it). The client sees the login and a one-time password at once and gets the account email.`, "Create in MT5", false))) return;
        $$("[data-create]").forEach(x => { x.disabled = true; }); b.textContent = "Opening in MT5…";
        try { await runMt5("mt5CreateAccount", [a.id, { confirm_duplicate: !!a.duplicate }], r => "Created in MT5: login " + ((r.account || {}).login || "")); } catch (e) { toast(e.message); }
        done();
      }));
      $$("[data-chk]").forEach(b => b.addEventListener("click", async () => { try { await runMt5("mt5Check", [b.dataset.chk], r => "Found in MT5: login " + ((r.account || {}).login || "") + ". Set a new password for the client"); } catch (e) { toast(e.message); } done(); }));
      $$("[data-dec]").forEach(b => b.addEventListener("click", () => { const a = (rows || []).find(z => z.id === b.dataset.dec) || {}; C.reasonModal("account", { clientId: a.client_id }, { title: "Decline account request", submit: "Decline", label: "Why", onSubmit: async r => { await API.call("rejectAccount", b.dataset.dec, r.reason_id ? r : r.reason); toast("Declined. The client was told why"); done(); } }); }));
      $$("[data-pw]").forEach(b => b.addEventListener("click", () => C.mt5PwModal(b.dataset.pw, b.dataset.login || "", done)));
    },
    refresh(page, r, alive) { if (!document.querySelector(".c-modal")) return this.render(page, r, alive); },
  };

  /* ------------------------------------------------------------ client money */
  const PF_LABEL = { upi_id: "UPI ID", utr: "UTR", name: "Name", phone: "Mobile", city: "City", pincode: "Pincode", bank_name: "Bank", ifsc: "IFSC", account_name: "Account name", account_number: "Account no", paid_from: "From", handed_by: "Handed over by", receipt_no: "Receipt", date: "Date" };
  C.views.money = {
    title: "Client money",
    async render(page, r, alive) {
      const type = r.params.type || "deposit", st = r.params.status || "open", posts = !!(meta().mt5 || {}).money;
      if (type === "mt5money") { page.innerHTML = `<div class="c-row">${seg("money", [["deposit", "Deposits"], ["withdrawal", "Withdrawals"], ["transfer", "Transfers"], ["ib_payout", "IB payouts"], ["all", "All"], ["mt5money", "MT5 money"]], type, {})}</div><div id="mt5m"></div>`;
        wireSeg("money", "type", {}); return C.mt5MoneyList(page, alive); }
      const rows = await API.call("listPayments", { type: type === "all" ? "" : type, status: st }); if (!alive()) return;
      const lim = meta().portal.second_approval_over, me = C.state.user.id, api = (meta().mt5 || {}).mode === "api";
      // api mode: operations moves the money in MT5 Manager with our reference; the sync shows the matching deal here
      const postDep = p => posts && p.type === "deposit" && !(p.mt5_match && p.mt5_match.seen);
      const postIb = p => posts && p.type === "ib_payout" && p.method === "mt5" && !(p.mt5_match && p.mt5_match.seen); // IB payout to MT5: credited by the system
      const viaMt5 = p => api && !!p.mt5_match && !postDep(p) && !postIb(p) && !p.mt5_debited, comments = m => m.legs.map(l => l.comment).join(" and ");
      const CONFIRM = { deposit: "Confirm deposit", withdrawal: "Mark paid", transfer: "Confirm transfer", ib_payout: "Confirm payout" };
      const act = p => {
        if (!isOps()) return "";
        if (!["pending", "first_approved", "approved", "paid"].includes(p.status)) return "";
        const rej = `<button class="c-btn sm danger" data-rej="${esc(p.id)}">Reject</button>`, needsApproval = p.type === "withdrawal" || p.type === "ib_payout";
        if (needsApproval && p.status !== "approved") { // withdrawals and partner payouts: one approval, two over the limit
          const mine = (p.approvals || []).some(z => z.by === me);
          return `${rej} ${mine ? '<span class="muted" style="font-size:12px">waiting for a colleague</span>' : `<button class="c-btn sm pri" data-ok="${esc(p.id)}">${p.status === "first_approved" ? "2nd approval" : "Approve"}</button>`}`;
        }
        if (p.gateway && p.status === "pending" && !(Number(p.gateway.paid) > 0)) return `${rej} <span class="muted" style="font-size:12px">waiting for the client to pay</span>`;
        if (p.posting) return '<span class="muted" style="font-size:12px">being posted in MT5 (see MT5 money)</span>';
        if (p.mt5_debited) return `<button class="c-btn sm good" data-done="${esc(p.id)}">Mark paid</button>`;
        if (postDep(p)) return `${rej} <button class="c-btn sm good" data-done="${esc(p.id)}">Credit in MT5</button>`;
        if (postIb(p)) return `${rej} <button class="c-btn sm good" data-done="${esc(p.id)}">${p.mt5_post_error ? "Try the MT5 credit again" : "Credit in MT5"}</button>`;
        if (viaMt5(p)) return p.mt5_match.ok ? `${rej} <button class="c-btn sm good" data-done="${esc(p.id)}">${CONFIRM[p.type]}</button>`
          : `${rej} <button class="c-btn sm ghost" data-done="${esc(p.id)}" title="No matching MT5 deal yet: you'll be asked why">${CONFIRM[p.type]}</button><small class="muted">no MT5 match yet</small>`;
        if (needsApproval) return `${rej} <button class="c-btn sm good" data-done="${esc(p.id)}">Mark paid</button>`;
        return `${rej} <button class="c-btn sm good" data-done="${esc(p.id)}">${p.status === "paid" ? "Credited in MT5" : p.type === "deposit" ? "Confirm received" : "Mark done"}</button>`;
      };
      const margin = p => p.margin_free != null ? `\n\nFree margin in MT5: ${money(p.margin_free)} (equity ${money(p.equity)}${p.positions_open ? ", " + p.positions_open + " open positions" : ""}, read ${ago(p.mt5_seen_at)}). For information: check it covers the amount before debiting in MT5 Manager.` : "";
      page.innerHTML = `<div class="c-row">${seg("money", [["deposit", "Deposits"], ["withdrawal", "Withdrawals"], ["transfer", "Transfers"], ["ib_payout", "IB payouts"], ["all", "All"], ["mt5money", "MT5 money"]], type, {})}<span class="sp"></span><div class="c-seg">${[["open", "To do"], ["completed", "Completed"], ["rejected", "Rejected"], ["cancelled", "Cancelled"]].map(([k, l]) => `<button data-st="${k}" class="${st === k ? "on" : ""}">${l}</button>`).join("")}</div></div>
        ${api && st === "open" && posts ? `<div class="c-banner">MT5 money posting is on. Confirming a deposit credits it in MT5 (comment <span class="mono">DEP &lt;reference&gt;</span>); the final approval of a withdrawal debits it in MT5 (<span class="mono">WD &lt;reference&gt;</span>), then you pay the client and mark it paid. An IB payout to an MT5 account is credited on its final approval (<span class="mono">IB &lt;reference&gt;</span>) and marked paid. A request already done in MT5 Manager is matched, not posted again.</div>` : ""}
        ${api && st === "open" && !posts ? `<div class="c-banner">Money moves in MT5 Manager, never from here. Use the comment shown on each request (for example <span class="mono">DEP D-H920NU</span>); the MT5 sync then shows “Seen in MT5” and you confirm with one click.</div>` : ""}
        ${type === "withdrawal" && st === "open" ? `<div class="c-banner">Withdrawals over ${money(lim)} need two different people to approve. Check: KYC approved, same name, paid back to the deposit method, enough free margin at Absel Markets, no bonus money included.</div>` : ""}
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:1100px"><thead><tr><th>Requested</th><th>Client</th><th>Type</th><th>Account</th><th>Method / details</th><th class="r">Amount</th><th>Status / action</th></tr></thead><tbody>
        ${rows.map(p => `<tr><td class="mono">${fDT(p.created_at)}<small>${esc(p.reference)}${p.waiting_h != null ? ` · <span class="${late(p.waiting_h, p.type === "deposit" ? 4 : 24)}">${hrs(p.waiting_h)}</span>` : ""}</small></td>
          <td>${p.client ? `<a href="${C.href("client/" + p.client.id)}"><b>${esc(p.client.name)}</b></a><small>${esc(p.client.email)}</small>${p.client.kyc !== "approved" ? `<small>${kycPill(p.client.kyc)}</small>` : ""}` : "—"}</td>
          <td>${p.type === "ib_payout" ? "partner payout" + (p.ib ? `<small class="mono">${esc(p.ib.code)}</small>` : "") : esc(p.type)}${p.first_deposit ? ' <span class="c-tag info">FIRST</span>' : ""}${p.risk && p.risk.results.some(z => z.status === "alert") ? ` <span class="c-tag" style="background:${p.risk.results.some(z => z.status === "alert" && z.severity === "High") ? "#B3132A" : "#8A5200"};color:#fff" title="${esc(p.risk.results.filter(z => z.status === "alert").map(z => z.rule + " " + z.name).join(", "))}">RISK ${p.risk.results.filter(z => z.status === "alert").map(z => z.rule).join(" ")}</span>` : ""}${p.chargeback ? ' <span class="c-tag">CHARGEBACK</span>' : ""}</td>
          <td class="mono">${esc(p.account)}${p.to_account ? " → " + esc(p.to_account) : ""}${p.balance_at ? `<small>bal ${money(p.balance)} · ${ago(p.balance_at)}</small>` : ""}${p.type === "withdrawal" && p.margin_free != null && st === "open" ? `<small>free margin ${money(p.margin_free)}</small>` : ""}</td>
          <td>${esc(p.method_name || "—")}${gwCell(p)}${p.pay_fields ? `<div class="c-pf">${Object.entries(p.pay_fields).filter(([k]) => k !== "account_number2").map(([k, v]) => `<small><span class="muted">${esc(PF_LABEL[k] || k)}:</span> <b class="mono">${esc(v)}</b> <button type="button" class="c-cp" data-copy="${esc(v)}" title="Copy">⧉</button></small>`).join("")}</div>`
            : p.payout_details ? `<small class="mono" style="white-space:pre-wrap">${esc(p.payout_details)}</small>` : ""}${p.paid_fields ? `<small style="color:var(--up)">Paid: ${esc(Object.entries(p.paid_fields).map(([k, v]) => (PF_LABEL[k] || k) + " " + v).join(" · "))}</small>` : ""}${(p.pay_fields ? p.client_note : p.note) ? `<small>${p.pay_fields ? '<span class="muted">Client note:</span> ' : ""}${esc(p.pay_fields ? p.client_note : p.note)}</small>` : ""}${p.proof_file_id ? `<div style="margin-top:6px"><button class="c-btn sm" data-proof="${esc(p.proof_file_id)}">${p.method_kind === "upi" ? "View payment screenshot" : "View receipt"}</button></div>` : ""}</td>
          <td class="num"><b>${money(p.amount)}</b>${p.fx ? `<small>₹${Number(p.fx.local_amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })} @ ${p.fx.rate}</small>` : ""}${p.amount_requested && p.amount_requested !== p.amount ? `<small>asked ${money(p.amount_requested)}</small>` : ""}${p.needs_two ? "<small>needs 2 approvals</small>" : ""}</td>
          <td class="c-pay-st" style="min-width:210px;max-width:250px">${pPill(p.status)}${p.mt5_debited ? `<small class="good">debited in MT5 · deal #${esc(p.mt5_debited.ticket || "?")}</small>` : ""}${p.mt5_post_error ? `<small class="bad">MT5: ${esc(p.mt5_post_error)}</small>` : ""}${C.mt5Seen(p.mt5_match)}${C.mt5Done(p.mt5_done)}${(p.approvals_named || []).map(z => `<small>✓ ${esc(z.name)}</small>`).join("")}${p.ext_reference ? `<small class="mono">${esc(p.ext_reference)}</small>` : ""}${p.reject_reason ? `<small>${esc(p.reject_reason)}</small>` : ""}${p.completed_by_name ? `<small>${esc(p.completed_by_name)} · ${fDT(p.completed_at)}</small>` : ""}${act(p) ? `<div class="c-acts">${act(p)}</div>` : ""}</td></tr>`).join("")}
        </tbody></table></div>${rows.length ? "" : `<div class="c-empty"><b>${st === "open" ? "Nothing to do" : "Nothing here"}</b></div>`}
        ${rows.length ? `<div class="c-foot"><span>${rows.length} requests · ${money(rows.reduce((s, p) => s + p.amount, 0))}</span><button class="c-btn sm" id="mCsv">Export CSV</button></div>` : ""}</div>`;
      wireSeg("money", "type", { status: st });
      $$("[data-st]").forEach(b => b.addEventListener("click", () => C.go("money", { type, status: b.dataset.st })));
      const csv = $("#mCsv"); if (csv) csv.addEventListener("click", () => C.downloadCsv("absel-client-money", ["Requested", "Reference", "Client", "Email", "Type", "Account", "To account", "Method", "Amount", "Status", "Bank / back-office ref", "Completed"], rows.map(p => [p.created_at, p.reference, p.client ? p.client.name : "", p.client ? p.client.email : "", p.type, p.account, p.to_account, p.method_name || "", p.amount, p.status, p.ext_reference, p.completed_at || ""])));
      $$("[data-proof]").forEach(b => b.addEventListener("click", () => C.openClientFile(b.dataset.proof)));
      $$("[data-copy]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); navigator.clipboard.writeText(b.dataset.copy).then(() => toast("Copied: " + b.dataset.copy), () => toast("Couldn't copy")); }));
      const done = () => C.render(), find = id => rows.find(x => x.id === id);
      $$("[data-ok]").forEach(b => b.addEventListener("click", async () => {
        const p = find(b.dataset.ok);
        const rk = C.riskBeforeApprove ? await C.riskBeforeApprove(p) : { ok: true }; if (!rk.ok) return; // Risk Centre: the withdrawal check first
        const extraRisk = rk.risk_reason ? { risk_reason: rk.risk_reason } : {};
        const finalOne = !(p.amount > lim) || p.status === "first_approved", debits = posts && p.type === "withdrawal" && finalOne && !(p.mt5_match && p.mt5_match.seen);
        if (debits) return modal({ title: "Approve withdrawal", submit: "Approve and debit in MT5",
          body: `<p>${esc(p.client.name)} · ${esc(p.reference)} · account <b class="mono">${esc(p.account)}</b> · <b>${money(p.amount)}</b> by ${esc(p.method_name)}</p><p class="muted" style="white-space:pre-wrap">${esc(p.payout_details || "")}${esc(margin(p))}</p>${mt5Way("withdrawal", p)}`,
          onOpen: el => wireWay(el),
          onSubmit: async v => { const x = await API.call("decidePayment", p.id, "approve", Object.assign(v.way === "hand" ? { mt5_deal: v.mt5_deal } : {}, extraRisk));
            if (x.mt5_error) { toast(`Approved, but MT5 didn't debit it: ${x.mt5_error}`); done(); return; }
            toast(x.mt5_posted ? `Approved and debited in MT5 (deal #${(x.mt5_debited || {}).ticket || "?"}). Pay the client, then mark it paid` : x.mt5_debited ? `Approved. Linked to MT5 deal #${x.mt5_debited.ticket}. Pay the client, then mark it paid` : "Approved"); done(); } });
        if (!(await confirmBox(p.type === "ib_payout" ? "Approve partner payout" : "Approve withdrawal", `Approve ${money(p.amount)} to ${p.client.name} by ${p.method_name}?\n\n${p.payout_details}${p.type === "withdrawal" ? margin(p) : ""}${debits ? `\n\nThis approval debits ${money(p.amount)} from ${p.account} in MT5 now (comment WD ${p.reference}).` : ""}${postIb(p) && finalOne ? `\n\nThis approval credits ${money(p.amount)} to ${p.account} in MT5 now (comment IB ${p.reference}) and marks the payout paid.` : ""}`, "Approve", false))) return;
        try { const x = await API.call("decidePayment", p.id, "approve", extraRisk); if (x.mt5_error) { toast(`Approved, but MT5 didn't ${p.type === "ib_payout" ? "credit" : "debit"} it: ${x.mt5_error}`); done(); return; } if (x.mt5_unknown) { toast("Approved, but MT5 didn't confirm. Use Check MT5 again in MT5 money"); done(); return; } if (x.mt5_posted) { toast(p.type === "ib_payout" ? `Approved and credited in MT5 (${x.ext_reference || "deal done"}). The partner was emailed` : `Approved and debited in MT5 (deal #${(x.mt5_debited || {}).ticket || "?"}). Pay the client, then mark it paid`); done(); return; } toast(x.status !== "approved" ? "Approved once. A colleague must approve too" : api && p.type === "withdrawal" ? `Approved. Debit it in MT5 Manager with comment WD ${p.reference}, pay the client, then mark it paid` : api && p.method === "mt5" ? `Approved. Credit it in MT5 Manager with comment IB ${p.reference}, then confirm it here` : "Approved. Send the payment, then mark it paid"); done(); } catch (e) { toast(e.message); }
      }));
      // UPI / Local bank / Offline payouts: the method's own proof (UTR, transfer date, handed over by…) instead of one reference box
      const paidList = p => p.type === "withdrawal" ? ((meta().paid_fields || {})[p.method_kind] || null) : null;
      const paidBox = p => { const pl = paidList(p); if (!pl) return ""; const up = (p.method_kind === "upi" && (meta().portal || {}).methods ? ((meta().portal.methods.find(m => m.id === p.method) || {}).upi_id || "") : "");
        return `<div class="c-grid full" style="padding:0">${pl.map(f => field(f.label + (f.req ? "" : " (optional)"), inp("paid_" + f.k, f.date ? new Date().toISOString().slice(0, 10) : f.k === "paid_from" ? up : f.k === "handed_by" ? C.state.user.name : "", `${f.req ? "required" : ""} ${f.date ? 'type="date"' : ""} ${f.ph ? `placeholder="${esc(f.ph)}"` : ""} ${f.inputmode ? `inputmode="${esc(f.inputmode)}"` : ""} ${f.re && !f.date ? `pattern="${esc(f.re.replace(/^\^|\$$/g, ""))}"` : ""} ${f.upper ? 'style="text-transform:uppercase"' : ""}`))).join("")}</div>`; };
      // posting on: the system credits / debits MT5, or operations already did it in MT5 Manager and gives the deal number (checked)
      const mt5Way = (kind, p) => { const dep = kind === "deposit", cm = (dep ? "DEP " : "WD ") + p.reference;
        return `<div class="c-way"><label><input type="radio" name="way" value="auto" checked> <span><b>${dep ? "Credit in MT5 now" : "Debit in MT5 now"}</b><small class="muted">The system ${dep ? "credits" : "debits"} ${money(p.amount)} ${dep ? "to" : "from"} ${esc(p.account)} with comment <span class="mono">${esc(cm)}</span>.</small></span></label>
          <label><input type="radio" name="way" value="hand"> <span><b>Already ${dep ? "credited" : "debited"} in MT5 Manager</b><small class="muted">Enter the MT5 deal number. The system checks it: same account, ${dep ? "a credit" : "a debit"}, same amount, not used before. Nothing more is sent to MT5.</small></span></label>
          <div data-deal hidden>${field("MT5 deal number (ticket)", inp("mt5_deal", "", 'inputmode="numeric" placeholder="e.g. 1234567"'))}</div></div>`; };
      const wireWay = el => { const box = $("[data-deal]", el); if (!box) return; const sub = $('button[type="submit"]', el), base = sub ? sub.textContent : "";
        $$('input[name="way"]', el).forEach(r => r.addEventListener("change", () => { const hand = $('input[name="way"]:checked', el).value === "hand"; box.hidden = !hand; const i = $('[name="mt5_deal"]', box); i.required = hand; if (hand) i.focus();
          if (sub) sub.textContent = hand ? base.replace(/(Approve) and (debit|credit) in MT5|Credit in MT5/, (m0, a1) => a1 ? "Approve and link the deal" : "Link the deal and confirm") : base; })); };
      // the deposit as the client sent it, for checking before confirming: method, amount (and ₹), every detail with copy, note, screenshot
      const sentBox = p => `<div class="c-sent"><p class="c-sent-h">What the client sent</p><div class="c-sent-g"><div>
          <small><span class="muted">Method:</span> <b>${esc(p.method_name || "—")}</b></small>
          <small><span class="muted">Amount:</span> <b>${money(p.amount)}</b>${p.fx ? ` · ₹${Number(p.fx.local_amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })} @ ${esc(p.fx.rate)}` : ""}</small>
          ${p.pay_fields ? Object.entries(p.pay_fields).filter(([k]) => k !== "account_number2").map(([k, v]) => `<small><span class="muted">${esc(PF_LABEL[k] || k)}:</span> <b class="mono">${esc(v)}</b> <button type="button" class="c-cp" data-copy="${esc(v)}" title="Copy">⧉</button></small>`).join("") : ""}
          ${(p.pay_fields ? p.client_note : p.note) ? `<small><span class="muted">Client note:</span> ${esc(p.pay_fields ? p.client_note : p.note)}</small>` : ""}
          <small><span class="muted">Requested:</span> ${fDT(p.created_at)}</small>
          ${p.proof_file_id ? "" : `<small class="muted">No receipt uploaded</small>`}</div>
          ${p.proof_file_id ? `<div data-thumb="${esc(p.proof_file_id)}" class="c-thumb"><small class="muted">Loading ${p.method_kind === "upi" ? "payment screenshot" : "receipt"}…</small></div>` : ""}</div>
          <p class="muted" style="font-size:12px;margin:8px 0 0">Check the money reached our account with the same amount${p.pay_fields && p.pay_fields.utr ? " and UTR" : ""} before confirming.</p></div>`;
      const wireSent = el => {
        $$("[data-copy]", el).forEach(b => b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); navigator.clipboard.writeText(b.dataset.copy).then(() => toast("Copied: " + b.dataset.copy), () => toast("Couldn't copy")); }));
        const t = $("[data-thumb]", el); if (!t) return;
        API.call("getClientFile", t.dataset.thumb).then(f => {
          if (f.type === "application/pdf") { t.innerHTML = `<button type="button" class="c-btn sm">Open receipt (PDF)</button>`; $("button", t).addEventListener("click", () => C.openClientFile(t.dataset.thumb)); return; }
          t.innerHTML = `<img src="${esc(f.data)}" alt="${esc(f.name)}" title="Click to enlarge"><small class="muted">Click to enlarge</small>`; $("img", t).addEventListener("click", () => C.openClientFile(t.dataset.thumb));
        }).catch(e => { t.innerHTML = `<small class="bad">${esc(e.message)}</small>`; });
      };
      const withPaid = (p, v) => { if (!paidList(p)) return v; const paid = {}; Object.keys(v).filter(k => k.startsWith("paid_")).forEach(k => { paid[k.slice(5)] = v[k]; delete v[k]; }); return Object.assign(v, { paid }); };
      $$("[data-done]").forEach(b => b.addEventListener("click", async () => {
        const p = find(b.dataset.done), m = viaMt5(p) ? p.mt5_match : null, seen = !!(m && m.ok), tickets = seen ? m.tickets.join(",") : "";
        if (postIb(p)) { // approved IB payout to MT5: the system credits it, then it is paid
          if (!(await confirmBox("Credit partner payout in MT5", `${p.client.name} · ${p.reference}\n\nCredit ${money(p.amount)} to ${p.account} in MT5 now (comment IB ${p.reference})? The payout is then marked paid and the partner is emailed.`, "Credit in MT5", false))) return;
          try { const x = await API.call("decidePayment", p.id, "complete", {}); if (x.mt5_error) toast("MT5 didn't credit it: " + x.mt5_error); else if (x.mt5_unknown) toast("MT5 didn't confirm. Use Check MT5 again in MT5 money"); else toast(`Credited in MT5 (${x.ext_reference || "done"}). The partner was emailed`); done(); } catch (e) { toast(e.message); }
          return;
        }
        if (postDep(p) || p.mt5_debited) return modal({ title: p.mt5_debited ? "Mark withdrawal paid" : "Confirm deposit", submit: p.mt5_debited ? "Save and notify client" : "Credit in MT5",
          body: `<p>${esc(p.client.name)} · ${esc(p.reference)} · account <b class="mono">${esc(p.account)}</b></p>${p.type === "deposit" ? sentBox(p) : ""}${p.mt5_debited ? `<p class="muted">${p.mt5_debited.by_hand ? "Debited by hand in MT5 Manager" : "Already debited in MT5"} (deal #${esc(p.mt5_debited.ticket || "?")}). Pay the client, then enter the payout reference.</p>` : mt5Way("deposit", p)}
            <div class="c-grid">${!p.mt5_debited ? field("Amount received (USD)", inp("amount", p.gateway && Number(p.gateway.paid) > 0 ? p.gateway.paid : p.amount, 'type="number" step="0.01" min="0.01"')) : ""}${field(p.mt5_debited ? "Payout reference (bank or USDT)" : "Bank / PSP / back-office reference", inp("reference", "", "required"))}${field("Note (optional)", inp("note", ""), "full")}</div>`.replace(paidList(p) ? /<label[^>]*>(?:(?!<\/label>)[\s\S])*name="reference"[\s\S]*?<\/label>/ : /$^/, paidBox(p)),
          wide: p.type === "deposit" && !!p.proof_file_id, onOpen: el => { wireSent(el); wireWay(el); },
          onSubmit: async v => { if (v.way !== "hand") delete v.mt5_deal; delete v.way; const x = await API.call("decidePayment", p.id, "complete", Object.assign(withPaid(p, v), p.mt5_debited ? { mt5_ticket: p.mt5_debited.ticket } : {}));
            if (x.mt5_error) { done(); throw new Error("MT5 didn't credit it: " + x.mt5_error); } if (x.mt5_unknown) { toast("MT5 didn't confirm. Use Check MT5 again in MT5 money"); done(); return; }
            toast(x.mt5_posted ? `Credited in MT5 (${x.ext_reference || ""}). The client was emailed` : "Done. The client was emailed"); done(); } });
        // one click: the deal is in MT5, on the right account, for the right amount (withdrawals still need the payout reference)
        if (seen && p.type !== "withdrawal") {
          if (!(await confirmBox(CONFIRM[p.type], `${p.client.name} · ${p.reference}\nSeen in MT5: deal #${m.tickets.join(", #")} · ${money(p.type === "transfer" ? p.amount : Math.abs(m.legs[0].amount))}.${p.first_deposit ? "\n\nThis is the client's first deposit; it counts as a verified FTD for the sales agent." : ""}\n\nConfirm it? The client is emailed.`, "Confirm", false))) return;
          try { await API.call("decidePayment", p.id, "complete", { mt5_ticket: tickets }); toast("Confirmed. The client was emailed"); done(); } catch (e) { toast(e.message); }
          return;
        }
        modal({ title: m ? (seen ? "Mark withdrawal paid" : "Confirm without an MT5 match") : p.type === "ib_payout" ? "Mark partner payout paid" : p.type === "deposit" ? "Confirm deposit received" : p.type === "withdrawal" ? "Mark withdrawal paid" : "Mark transfer done", submit: "Save and notify client",
          body: `<p>${esc(p.client.name)} · ${esc(p.reference)} · account <b class="mono">${esc(p.account)}</b>${p.to_account ? " → <b class=\"mono\">" + esc(p.to_account) + "</b>" : ""}</p>
            ${p.type === "deposit" ? sentBox(p) : ""}
            ${m ? `<p class="muted">Done in MT5 Manager with the comment <span class="mono">${esc(comments(m))}</span>.${p.type === "withdrawal" ? " Pay the client (bank or USDT), then enter the payout reference." : ""}</p><div style="display:grid;gap:2px;margin:6px 0">${C.mt5Seen(m)}</div>`
              : `<p class="muted">${p.type === "ib_payout" ? (p.method === "mt5" ? "Credit the partner's MT5 account in MT5 Manager (comment IB " + esc(p.reference) + "), then enter the deal number." : "Send the payment to the details above, then enter the payment reference.") + " The commission lines in this payout become paid." : p.gateway && Number(p.gateway.paid) > 0 ? `${esc(p.gateway.provider.toUpperCase())} confirmed ${esc(p.gateway.paid)} ${esc(p.gateway.currency || "")} received. Credit MT5 at Absel Markets first.` : p.type === "deposit" ? "Check the money arrived in Absel Markets' account and credit it in MT5 first." : p.type === "withdrawal" ? "Send the payment from Absel Markets and debit MT5 first." : "Move the balance in MT5 first."}${p.first_deposit ? " <b>This is the client's first deposit; it counts as a verified FTD for the sales agent.</b>" : ""}</p>`}
            ${m && !seen && ["deposit", "withdrawal"].includes(p.type) ? field("MT5 deal number (ticket) from MT5 Manager", inp("mt5_deal", "", 'inputmode="numeric" placeholder="e.g. 1234567"'), "full") + `<p class="muted" style="font-size:12px;margin:-4px 0 8px">The system checks the deal: this client's MT5 account, ${p.type === "deposit" ? "a credit" : "a debit"}, the same amount, not used before. With a valid deal number no reason is needed.</p>` : ""}
            ${m && !seen ? field(["deposit", "withdrawal"].includes(p.type) ? "Or: why confirm without an MT5 deal? (logged)" : "Why confirm without a matching MT5 deal? (logged)", '<textarea class="c-ta" name="no_match_reason" rows="2" placeholder="e.g. MT5 deal not visible yet; credited by hand"></textarea>', "full") : ""}
            <div class="c-grid">${!seen ? field(p.type === "deposit" ? "Amount received (USD)" : "Amount (USD)", inp("amount", p.gateway && Number(p.gateway.paid) > 0 ? p.gateway.paid : p.amount, 'type="number" step="0.01" min="0.01"')) : ""}${p.type !== "transfer" ? field(p.type === "deposit" ? "Bank / PSP / back-office reference" : "Payment reference", inp("reference", p.gateway ? p.gateway.txid || p.gateway.ext_id || "" : p.pay_fields && p.pay_fields.utr ? "UTR " + p.pay_fields.utr : "")) : ""}${field("Internal note (optional)", inp("note", ""), "full")}</div>`.replace(paidList(p) ? /<label[^>]*>(?:(?!<\/label>)[\s\S])*name="reference"[\s\S]*?<\/label>/ : /$^/, paidBox(p)),
          wide: p.type === "deposit" && !!p.proof_file_id, onOpen: el => wireSent(el),
          onSubmit: async v => { if (!v.mt5_deal) delete v.mt5_deal; await API.call("decidePayment", p.id, "complete", Object.assign(withPaid(p, v), seen ? { mt5_ticket: tickets } : {})); toast("Done. The client was emailed"); done(); } });
      }));
      $$("[data-rej]").forEach(b => b.addEventListener("click", () => C.reasonModal("payment", { paymentId: b.dataset.rej }, { title: "Reject request", submit: "Reject", label: "Why", onSubmit: async r => { await API.call("decidePayment", b.dataset.rej, "reject", r.reason_id ? { reason_id: r.reason_id, note: r.note } : { reason: r.reason }); toast("Rejected. The client was told why"); done(); } })));
    },
    refresh(page, r, alive) { if (!document.querySelector(".c-modal")) return this.render(page, r, alive); },
  };

  /* ------------------------------------------------------------ clients */
  C.views.clients = {
    title: "Clients",
    async render(page, r, alive) {
      const p = r.params, rows = await API.call("listClients", { q: p.q || "", kyc: p.kyc || "", funded: p.funded || "" }); if (!alive()) return;
      page.innerHTML = `<div class="c-filters"><input class="c-in grow" type="search" id="cQ" value="${esc(p.q || "")}" placeholder="Search name, email, phone or MT5 login">${sel("kyc", [["", "Any KYC status"], ["none", "Not uploaded"], ["pending", "To review"], ["approved", "Approved"], ["resubmit", "New documents asked"], ["rejected", "Rejected"]], p.kyc || "", 'id="cK" aria-label="KYC"')}${sel("funded", [["", "Funded or not"], ["yes", "Has deposited"], ["no", "Not deposited yet"]], p.funded || "", 'id="cF" aria-label="Funded"')}</div>
        <div class="c-tbox"><div class="c-scroll"><table class="c-table" style="min-width:1000px"><thead><tr><th>Registered</th><th>Client</th><th>Country</th><th>KYC</th><th class="r">Live accounts</th><th class="r">Deposited</th><th class="r">Balance</th><th>Sales owner</th><th>Last sign-in</th></tr></thead><tbody>
        ${rows.map(x => `<tr class="click" data-id="${esc(x.id)}"><td>${fDate(x.created_at)}</td><td><b>${esc(x.name)}</b>${x.status === "blocked" ? ' <span class="c-tag">BLOCKED</span>' : ""}${!x.email_verified_at ? ' <span class="c-tag">EMAIL NOT CONFIRMED</span>' : ""}${C.qsTag(x.quick)}${x.risk ? ` <span class="c-tag" style="background:${x.risk.level === "High" ? "#B3132A" : x.risk.level === "Medium" ? "#8A5200" : "#1D3558"};color:#fff">RISK ${esc(x.risk.level.toUpperCase())}</span>` : ""}<small>${esc(x.email)}</small></td><td>${C.ctry(x.country)}</td><td>${kycPill(x.kyc.status)}</td><td class="num">${x.accounts_open}</td><td class="num">${money(x.deposits)}</td><td class="num">${money(x.balance)}</td><td>${esc(x.owner_name)}<small>${esc(x.reference)}</small></td><td>${x.last_login_at ? ago(x.last_login_at) : "—"}</td></tr>`).join("")}
        </tbody></table></div>${rows.length ? "" : '<div class="c-empty"><b>No clients match</b></div>'}</div>`;
      const go = patch => C.go("clients", Object.assign({}, p, patch));
      $("#cQ").addEventListener("input", C.debounce(e => go({ q: e.target.value.trim() }), 350));
      $("#cK").addEventListener("change", e => go({ kyc: e.target.value })); $("#cF").addEventListener("change", e => go({ funded: e.target.value }));
      $$("tr.click").forEach(tr => tr.addEventListener("click", () => C.go("client/" + tr.dataset.id)));
    },
  };
  C.views.client = {
    title: "Client", nav: "clients",
    async render(page, r, alive) {
      const d = await API.call("getClient", r.id); if (!alive()) return;
      const x = d.client; C.setTitle(x.name);
      page.innerHTML = `<div class="c-card c-row" style="align-items:flex-start"><div><h2 style="font-size:22px">${esc(x.name)} ${x.status === "blocked" ? '<span class="c-tag">BLOCKED</span>' : ""}</h2><p class="muted">${esc(x.email)} · ${esc(x.dial_code)} ${esc(x.phone)} · ${C.ctry(x.country)} · registered ${fDT(x.created_at)}</p>${C.isRestricted(x.country) ? `<div class="c-banner warn" style="margin-top:8px;font-size:13px"><b>Restricted country: ${esc(x.country)}.</b> Absel Global does not accept clients resident here. Reject the KYC and don't open live accounts.</div>` : ""}
          <p style="margin-top:6px">${kycPill(x.kyc.status)} ${x.email_verified_at ? '<span class="c-pill plain" style="--c:var(--up)">Email confirmed</span>' : '<span class="c-pill plain">Email not confirmed</span>'} ${x.totp_enabled ? '<span class="c-pill plain" style="--c:var(--up)">2-step login on</span>' : ""} ${x.ib ? `<span class="c-pill plain" style="--c:var(--cta)">IB client · ${esc(x.ib.code)}</span>` : ""}${x.quick ? `<span class="c-pill plain" style="--c:#D7263D">Quick Start · ${esc(x.quick.type_name)} 1:${esc(x.quick.leverage)}</span>` : ""}${x.risk ? `<a class="c-pill plain" style="--c:${x.risk.level === "High" ? "#B3132A" : x.risk.level === "Medium" ? "#8A5200" : "#1D3558"};text-decoration:none" href="${C.href("risk", { q: x.email, status: "open" })}" title="Open risk alerts">Risk ${esc(x.risk.level)} · ${x.risk.open} alert${x.risk.open > 1 ? "s" : ""}</a>` : ""} ${x.is_partner ? `<span class="c-pill plain" style="--c:var(--cta)">Partner ${esc(x.is_partner)}</span>` : ""}</p>${C.verifyBox(d.verify, x.id)}</div><span class="sp"></span>
          <div class="c-row">${x.lead_id ? `<a class="c-btn" href="${C.href("lead/" + x.lead_id)}">Sales lead ${esc(x.reference)}</a>` : ""}${d.can_ops ? `<button class="c-btn" id="sameT" type="button">Allow one more account</button>` : ""}${d.can_ops ? `<button class="c-btn ${x.status === "blocked" ? "" : "danger"}" id="blk">${x.status === "blocked" ? "Unblock" : "Block client area"}</button>` : ""}</div></div>
        <div class="c-cols c2">
          <div class="c-card"><h3>Profile</h3><dl class="c-dl"><dt>Date of birth</dt><dd>${esc(x.dob || "—")}</dd><dt>Nationality</dt><dd>${esc(x.nationality || "—")}</dd><dt>Address</dt><dd>${esc([x.address, x.city, x.postcode].filter(Boolean).join(", ") || "—")}</dd><dt>Sales owner</dt><dd>${esc(x.owner_name || "—")}</dd><dt>Deposited</dt><dd class="mono">${money(x.deposits)}</dd><dt>Referral code</dt><dd class="mono">${esc(x.ref_code)}</dd></dl></div>
          <div class="c-card"><h3>Documents ${kycPill(x.kyc.status)}</h3>${d.docs.length ? d.docs.map(f => `<div class="c-qitem"><div><b>${esc(KIND(f.kind))}</b><small>${esc(f.name)} · ${Math.round(f.size / 1024)} KB · ${fDT(f.created_at)} · ${esc(f.review || "")}</small></div><div class="acts">${d.can_kyc ? `<button class="c-btn sm" data-doc="${esc(f.id)}">Open</button>` : ""}</div></div>`).join("") : '<p class="muted">Nothing uploaded yet.</p>'}${x.kyc.reason ? `<p class="muted" style="font-size:13px;margin-top:8px">Last note: ${esc(x.kyc.reason)}</p>` : ""}${d.can_kyc && x.kyc.status === "pending" ? `<p style="margin-top:10px"><a class="c-btn sm pri" href="${C.href("kyc")}">Review in KYC queue</a></p>` : ""}</div>
        </div>
        <div class="c-card"><h3>Trading accounts</h3>${d.accounts.length ? `<div class="c-scroll"><table class="c-table" style="min-width:640px"><thead><tr><th>Account</th><th>MT5 login</th><th>Status</th><th class="r">Balance</th><th></th></tr></thead><tbody>${d.accounts.map(a => `<tr><td><b>${esc(a.type_name)}</b> <span class="c-tag ${a.kind === "live" ? "info" : ""}">${a.kind.toUpperCase()}</span><small>1:${esc(a.leverage)} · ${esc(a.currency)}</small></td><td class="mono">${esc(a.login || "—")}<small>${esc(a.server)}${a.group ? " · " + esc(a.group) : a.ib_group ? " · opens in " + esc(a.ib_group) : ""}</small>${a.ib_rebate ? `<small>${a.ib_rebate.ok === true ? `<span class="c-tag" style="--c:var(--up)">IB REBATE · ${esc(a.ib_rebate.code)}</span>` : a.ib_rebate.ok === false ? `<span class="c-tag" style="--c:var(--warn)">NO IB REBATE</span> not in an IB group of ${esc(a.ib_rebate.plan)}` : `<span class="c-tag">IB ${esc(a.ib_rebate.code)}</span> ${esc(a.ib_rebate.why)}`}</small>` : ""}</td><td>${pPill(a.status)}${a.has_password ? "<small>first password not viewed yet</small>" : ""}</td><td class="num">${a.balance_at || a.kind === "demo" ? money(a.balance) : "—"}${Number(a.credit) > 0 ? `<small><b>credit ${money(a.credit)}</b></small>` : ""}${a.balance_at ? `<small>${ago(a.balance_at)}</small>` : ""}${a.margin_free != null ? `<small>free margin ${money(a.margin_free)}${a.positions_open ? " · " + a.positions_open + " open" : ""}</small>` : ""}</td><td class="r">${d.can_ops && a.status === "open" ? `${a.kind === "live" ? `<button class="c-btn sm" data-lev="${esc(a.id)}">Leverage</button> ` : ""}${a.status === "open" && a.login && (meta().mt5 || {}).mode === "api" ? `<button class="c-btn sm ghost" data-relacc="${esc(a.id)}" data-login="${esc(a.login)}" title="Opened by mistake: keep the login for the next client">Release login</button> ` : ""}${a.kind === "live" && (meta().mt5 || {}).money && a.login ? `<button class="c-btn sm pri" data-money="${esc(a.id)}" data-login="${esc(a.login)}">Balance / credit</button> ` : `<button class="c-btn sm" data-bal="${esc(a.id)}">Set balance</button> `} <button class="c-btn sm" data-pw="${esc(a.id)}" data-login="${esc(a.login || "")}">Change password</button> <button class="c-btn sm" data-close="${esc(a.id)}">Close</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No accounts.</p>'}</div>
        <div class="c-card"><h3>Money requests</h3>${d.payments.length ? `<div class="c-scroll"><table class="c-table" style="min-width:640px"><thead><tr><th>Date</th><th>Type</th><th>Account</th><th>Method</th><th class="r">Amount</th><th>Status</th></tr></thead><tbody>${d.payments.map(p => `<tr><td>${fDT(p.created_at)}<small class="mono">${esc(p.reference)}</small></td><td>${esc(p.type)}</td><td class="mono">${esc(p.account)}${p.to_account ? " → " + esc(p.to_account) : ""}</td><td>${esc(p.method_name || "—")}</td><td class="num">${money(p.amount)}</td><td>${pPill(p.status)}${p.ext_reference ? `<small class="mono">${esc(p.ext_reference)}</small>` : ""}${p.chargeback ? `<small style="color:var(--down)">Chargeback: ${esc(p.chargeback.reason)}</small>` : d.can_ops && p.type === "deposit" && p.status === "completed" ? ` <button class="c-btn sm ghost" data-cb="${esc(p.id)}">Chargeback</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">None.</p>'}</div>
        ${d.logins.length ? `<div class="c-card"><h3>Sign-in history</h3>${d.logins.slice(0, 10).map(g => `<p style="font-size:13px">${fDT(g.at)} · ${esc(g.outcome.replace("_", " "))} · <span class="mono">${esc(g.ip)}</span></p>`).join("")}</div>` : ""}`;
      $$("[data-doc]").forEach(b => b.addEventListener("click", () => C.openClientFile(b.dataset.doc)));
      const done = () => C.render();
      const st = $("#sameT"); if (st) st.addEventListener("click", () => { const types = (meta().portal.account_types || []), have = new Set((d.accounts || []).filter(a => a.kind === "live" && ["requested", "creating", "open", "active"].includes(a.status)).map(a => a.type)), ok = new Set(x.allow_same_type || []);
        modal({ title: "Allow one more account of the same type", body: `<p class="muted" style="font-size:13px;margin:0 0 8px">Clients can have one live account per type (one STP, one ECN…). Pick the type this client may open once more. It's used up when they request it.</p>` + field("Account type", sel("type", types.map(t => [t.id, t.name + (have.has(t.id) ? " · has one" : "") + (ok.has(t.id) ? " · already allowed" : "")]))), submit: "Allow",
          onSubmit: async v => { await API.call("allowSameTypeAccount", x.id, v.type, true); toast("Allowed. The client can now request one more"); done(); } }); });
      const blk = $("#blk"); if (blk) blk.addEventListener("click", () => x.status === "blocked" ? API.call("setClientStatus", x.id, "active").then(() => { toast("Unblocked"); done(); }, e => toast(e.message)) : C.reasonModal("block", { clientId: x.id }, { title: "Block client area", submit: "Block", label: "Why", ownLabel: "Reason (internal only: the client gets no email)", internal: true, onSubmit: async r => { await API.call("setClientStatus", x.id, "blocked", r.reason_id ? r : (r.reason + (r.internal ? " · " + r.internal : ""))); toast(r.reason_id ? "Blocked. The client is signed out and was emailed" : "Blocked. The client is signed out"); done(); } }));
      $$("[data-bal]").forEach(b => b.addEventListener("click", () => { const a = d.accounts.find(y => y.id === b.dataset.bal); modal({ title: "Set balance for " + a.login, body: `<div class="c-grid">${field("Balance (USD)", inp("balance", a.balance, 'type="number" step="0.01"'))}${field("Equity (optional)", inp("equity", a.equity == null ? "" : a.equity, 'type="number" step="0.01"'))}</div><p class="muted" style="font-size:12.5px">Copy it from MT5 Manager. For many accounts, use Balance import.</p>`, onSubmit: async v => { const p = { balance: v.balance }; if (v.equity !== "") p.equity = v.equity; await API.call("updateAccount", a.id, p); toast("Updated"); done(); } }); }));
      $$("[data-cb]").forEach(b => b.addEventListener("click", () => modal({ title: "Record a chargeback", body: `<p class="muted">For a deposit the bank or card scheme reversed. A partner CPA paid on this first deposit is reversed too.</p>${field("Reason", inp("reason", ""))}`, submit: "Record chargeback", danger: true, onSubmit: async v => { await API.call("markChargeback", b.dataset.cb, v.reason); toast("Recorded"); done(); } })));
      $$("[data-lev]").forEach(b => b.addEventListener("click", () => { const a = d.accounts.find(y => y.id === b.dataset.lev), t = meta().portal.account_types.find(z => z.id === a.type) || {};
        modal({ title: "Change leverage on " + a.login, body: `<p class="muted">${mt5acc() ? "Changed in MT5 now and logged." : "Change it in MT5 Manager first, then record it here."} Allowed for ${esc(a.type_name)}: ${(t.leverages || []).map(v => "1:" + v).join(", ")}.</p>${field("Leverage", sel("leverage", (t.leverages || []).map(v => [v, "1:" + v]), a.leverage))}`, submit: mt5acc() ? "Change in MT5" : "Record",
          onSubmit: async v => { const r = await API.call("mt5Leverage", a.id, Number(v.leverage)); if (r.ok === false) throw new Error(r.error || "MT5 refused the change."); toast("Leverage changed"); done(); } }); }));
      $$("[data-pw]").forEach(b => b.addEventListener("click", () => C.mt5PwModal(b.dataset.pw, (d.accounts.find(y => y.id === b.dataset.pw) || {}).login || "", done)));
      $$("[data-money]").forEach(b => b.addEventListener("click", () => C.mt5MoneyModal(b.dataset.money, b.dataset.login, done)));
      $$("[data-relacc]").forEach(b => b.addEventListener("click", () => C.releaseLoginModal({ account_id: b.dataset.relacc, login: b.dataset.login }, done)));
      $$("[data-close]").forEach(b => b.addEventListener("click", async () => { if (!(await confirmBox("Close account", "Mark this account as closed? Close it at Absel Markets too.", "Close"))) return; try { await API.call("updateAccount", b.dataset.close, { status: "closed" }); toast("Closed"); done(); } catch (e) { toast(e.message); } }));
    },
  };

  /* ------------------------------------------------------------ balance import */
  function parseCsv(text) {
    const lines = text.replace(/\r/g, "").split("\n").filter(l => l.trim()); if (!lines.length) return [];
    const split = l => { const out = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if ((ch === "," || ch === ";" || ch === "\t") && !q) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map(s => s.trim()); };
    const head = split(lines[0]).map(h => h.toLowerCase());
    const iL = head.findIndex(h => /login|account/.test(h)), iB = head.findIndex(h => /^balance/.test(h)), iE = head.findIndex(h => /equity/.test(h)), iV = head.findIndex(h => /lots|volume/.test(h)), iT = head.findIndex(h => /last.?trade/.test(h));
    if (iL < 0 || iB < 0) throw new Error("The file needs columns named Login and Balance (Equity is optional).");
    return lines.slice(1).map(split).map(c => ({ login: c[iL], balance: String(c[iB]).replace(/[^\d.-]/g, ""), equity: iE >= 0 ? String(c[iE]).replace(/[^\d.-]/g, "") : "", lots: iV >= 0 ? String(c[iV]).replace(/[^\d.]/g, "") : "", last_trade: iT >= 0 ? c[iT] : "" })).filter(x => x.login && x.balance !== "");
  }
  C.views.balances = {
    title: "Trading data import",
    render(page) {
      page.innerHTML = `${(meta().mt5 || {}).mode === "api" ? '<div class="c-banner" style="max-width:760px">MT5 is connected: balances, trades and open positions are read from MT5 automatically. Use this import only if the MT5 connection is down.</div>' : ""}<div class="c-card" style="display:grid;gap:12px;max-width:760px"><h3>Import the daily trading report from Absel Markets</h3>
        <p class="muted">Export the accounts report from MT5 Manager or the back-office as CSV. Required columns: <b>Login</b> and <b>Balance</b>. Optional: <b>Equity</b>, <b>Lots</b> (total traded) and <b>Last trade</b> (date). Clients see the dated balances in the client area, withdrawals above the balance are blocked, and trading activity marks clients as active traders (or dormant).</p>
        <input class="c-in" type="file" id="bf" accept=".csv,text/csv,text/plain"><div id="bp"></div></div><div id="br"></div>`;
      $("#bf").addEventListener("change", async e => {
        const f = e.target.files[0]; if (!f) return;
        try {
          const rows = parseCsv(await f.text());
          $("#bp").innerHTML = `<p><b>${rows.length}</b> accounts found. First: ${rows.slice(0, 3).map(x => `<span class="mono">${esc(x.login)}</span> ${money(x.balance)}`).join(" · ")}</p><button class="c-btn pri" id="bgo">Import ${rows.length} balances</button>`;
          $("#bgo").addEventListener("click", async () => { try { const res = await API.call("importBalances", rows); $("#br").innerHTML = `<div class="c-card"><h3>Imported</h3><p>${res.updated} accounts updated${res.trading ? `, ${res.trading} with trading activity` : ""}.${res.unknown.length ? ` ${res.unknown.length} logins are not linked to a client (other Absel Markets clients or typos): <span class="mono">${res.unknown.slice(0, 30).map(esc).join(", ")}</span>` : ""}</p>${res.changed.length ? `<h3 style="margin-top:10px">Changed since last time <small>${res.changed.length}</small></h3><table class="c-table"><thead><tr><th>Login</th><th class="r">Before</th><th class="r">Now</th></tr></thead><tbody>${res.changed.slice(0, 50).map(c => `<tr><td class="mono">${esc(c.login)}</td><td class="num">${money(c.before)}</td><td class="num">${money(c.after)}</td></tr>`).join("")}</tbody></table>` : ""}</div>`; $("#bp").innerHTML = ""; toast("Balances imported"); } catch (err) { toast(err.message); } });
        } catch (err) { $("#bp").innerHTML = `<div class="c-banner warn">${esc(err.message)}</div>`; }
      });
    },
  };


  /* Offer banners on the client Home (Jan 2): admins add, order, target and schedule them; clients can hide one. */
  const BN_STYLES = [["navy", "Navy"], ["blue", "Blue"], ["red", "Red"], ["gold", "Gold"], ["green", "Green"]];
  const BN_COL = { navy: ["#14213D", "#FFFFFF"], blue: ["#1F4FB8", "#FFFFFF"], red: ["#C21F34", "#FFFFFF"], gold: ["#F2E6C9", "#14213D"], green: ["#0F6B45", "#FFFFFF"] };
  const BN_AUD = [["all", "Everyone"], ["not_verified", "Not verified yet"], ["verified_not_funded", "Verified, no deposit yet"], ["not_funded", "No deposit yet"], ["funded", "Has deposited"], ["not_partner", "Not a partner"]];
  const BN_LINKS = [["#deposit", "Deposit page"], ["#accounts/new", "Open an account"], ["#accounts/new?kind=demo", "Free demo"], ["#documents", "Documents"], ["#partner", "Partner programme"], ["#support", "Help"]];
  const BN_TPL = [
    { title: "[X]% bonus on your first deposit", text: "Up to $[MAX] extra to trade with. Terms apply.", cta: "Deposit now", link: "#deposit", style: "navy", audience: "not_funded" },
    { title: "Invite friends, earn on every trade", text: "Your own link. Commission paid to MT5, bank or USDT.", cta: "Become a partner", link: "#partner", style: "blue", audience: "not_partner" },
    { title: "New to trading? Practise free", text: "A $10,000 demo with the same conditions as a real account.", cta: "Open a demo", link: "#accounts/new?kind=demo", style: "gold", audience: "not_funded" },
    { title: "Get your $100 joining bonus", text: "Verify your ID to receive it. Terms apply.", cta: "Verify now", link: "#documents", style: "red", audience: "not_verified" }];
  async function bannersEditor(page) {
    const box = document.createElement("div"); box.className = "c-card"; box.style.cssText = "display:grid;gap:14px;max-width:980px;margin-top:16px"; page.appendChild(box);
    let list; try { list = await API.call("bannersView"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    const row = (b, i) => { const [bg, fg] = BN_COL[b.style] || BN_COL.navy, custom = b.link && !BN_LINKS.some(l => l[0] === b.link);
      return `<div class="c-card" data-b="${esc(b.id || "")}" style="padding:12px;display:grid;gap:10px">
        <div class="c-row" style="gap:8px;align-items:center"><b style="flex:1">Banner ${i + 1}</b><label class="c-switch"><input type="checkbox" name="enabled" ${b.enabled !== false ? "checked" : ""}><span>Shown</span></label>
          <button type="button" class="c-btn sm" data-up ${i ? "" : "disabled"} aria-label="Move up">↑</button><button type="button" class="c-btn sm" data-down aria-label="Move down">↓</button><button type="button" class="c-btn sm" data-bdel>Delete</button></div>
        <div data-prev style="border-radius:16px;padding:14px 16px;display:flex;gap:12px;align-items:center;background:${bg};color:${fg}">${b.image ? `<img src="${esc(b.image)}" alt="" style="width:64px;height:48px;object-fit:cover;border-radius:10px">` : ""}<div style="flex:1"><b data-pt>${esc(b.title || "Title")}</b><div data-px style="font-size:13px;opacity:.85">${esc(b.text || "")}</div></div>${b.cta ? `<span data-pc style="background:rgba(255,255,255,.9);color:#14213D;border-radius:18px;padding:6px 12px;font-weight:700;font-size:13px">${esc(b.cta)}</span>` : ""}</div>
        <div class="c-grid">${field("Title (up to 80 characters)", inp("title", b.title, 'maxlength="80"'))}${field("Text (up to 180)", inp("text", b.text || "", 'maxlength="180"'))}${field("Button text (optional)", inp("cta", b.cta || "", 'maxlength="30"'))}
          ${field("Button opens", sel("linksel", BN_LINKS.concat([["custom", "Another link (https://…)"], ["", "No link"]]), custom ? "custom" : (b.link || "")))}${field("Link", inp("link", b.link || "", 'placeholder="https://…"' + (custom ? "" : " hidden")))}
          ${field("Colour", sel("style", BN_STYLES, b.style || "navy"))}${field("Who sees it", sel("audience", BN_AUD, b.audience || "all"))}${field("From (optional)", inp("starts", b.starts || "", 'type="date"'))}${field("Until (optional)", inp("ends", b.ends || "", 'type="date"'))}
          <label class="c-field"><span>Picture (optional, PNG/JPG/WebP under 200 KB)</span><input class="c-in" type="file" accept="image/png,image/jpeg,image/webp" data-bimg><input type="hidden" name="image" value="${esc(b.image || "")}"></label>${b.image ? '<div><button type="button" class="c-btn sm" data-bnoimg>Remove picture</button></div>' : ""}</div></div>`; };
    const draw = () => {
      box.innerHTML = `<h3>Offer banners on the client Home <small class="muted" style="font-weight:500">phone and computer</small></h3>
        <p class="muted" style="font-size:12.5px;margin-top:-6px">Shown in this order on the client's Home page, one at a time with dots. Clients can hide a banner. Use "Who sees it" to show an offer only to the right people, and dates for time-limited offers. Check amounts and terms with compliance before switching a banner on.</p>
        <div data-list style="display:grid;gap:10px">${list.length ? list.map(row).join("") : '<p class="muted">No banners yet.</p>'}</div>
        <div class="c-row" style="gap:8px;flex-wrap:wrap"><button type="button" class="c-btn sm" data-badd>Add a banner</button>${BN_TPL.map((t, i) => `<button type="button" class="c-btn sm" data-btpl="${i}">+ ${esc(t.title.replace("[X]%", "%").replace("$[MAX]", ""))}</button>`).join("")}</div>
        <p class="err-msg" hidden></p><div><button type="button" class="c-btn pri" data-bsave>Save banners</button></div>`;
      wire();
    };
    const collect = () => $$("[data-b]", box).map(el => { const g = n => el.querySelector(`[name=${n}]`); const ls = g("linksel").value;
      return { id: el.dataset.b, title: g("title").value, text: g("text").value, cta: g("cta").value, link: ls === "custom" ? g("link").value.trim() : ls, style: g("style").value, audience: g("audience").value, starts: g("starts").value, ends: g("ends").value, enabled: g("enabled").checked, image: g("image").value }; });
    function wire() {
      $$("[data-b]", box).forEach((el, i) => {
        const g = n => el.querySelector(`[name=${n}]`), prev = () => { const [bg, fg] = BN_COL[g("style").value] || BN_COL.navy, pv = el.querySelector("[data-prev]"); pv.style.background = bg; pv.style.color = fg; pv.querySelector("[data-pt]").textContent = g("title").value || "Title"; pv.querySelector("[data-px]").textContent = g("text").value; };
        ["title", "text", "style"].forEach(n => g(n).addEventListener("input", prev));
        const lk = () => { const cu = g("linksel").value === "custom"; g("link").hidden = !cu; g("link").closest("label").hidden = !cu; return cu; }; lk(); g("linksel").addEventListener("change", () => { if (lk()) g("link").focus(); });
        el.querySelector("[data-bdel]").onclick = () => { list = collect(); list.splice(i, 1); draw(); };
        el.querySelector("[data-up]").onclick = () => { list = collect(); if (i) { [list[i - 1], list[i]] = [list[i], list[i - 1]]; } draw(); };
        el.querySelector("[data-down]").onclick = () => { list = collect(); if (i < list.length - 1) { [list[i + 1], list[i]] = [list[i], list[i + 1]]; } draw(); };
        const nb = el.querySelector("[data-bnoimg]"); if (nb) nb.onclick = () => { list = collect(); list[i].image = ""; draw(); };
        el.querySelector("[data-bimg]").addEventListener("change", e => { const f = e.target.files[0]; if (!f) return; if (f.size > 200000) { toast("The picture must be under 200 KB"); e.target.value = ""; return; }
          const rd = new FileReader(); rd.onload = () => { list = collect(); list[i].image = String(rd.result); draw(); }; rd.readAsDataURL(f); });
      });
      $("[data-badd]", box).onclick = () => { list = collect(); if (list.length >= 10) return toast("Up to 10 banners"); list.push({ title: "", style: "navy", audience: "all", enabled: false }); draw(); };
      $$("[data-btpl]", box).forEach(b => b.onclick = () => { list = collect(); if (list.length >= 10) return toast("Up to 10 banners"); list.push(Object.assign({ enabled: false }, BN_TPL[+b.dataset.btpl])); draw(); toast("Added, switched off. Fill in the real amounts, then switch it on and save."); });
      $("[data-bsave]", box).onclick = async e => { const er = $(".err-msg", box); er.hidden = true; e.target.disabled = true;
        try { list = await API.call("saveBanners", collect()); toast("Banners saved"); draw(); } catch (err) { er.textContent = err.message; er.hidden = false; } finally { if (e.target.isConnected) e.target.disabled = false; } };
    }
    draw();
  }

  /* ------------------------------------------------------------ client-area settings (admin) */
  C.views.portalsettings = {
    title: "Client area settings",
    async render(page, r, alive) {
      const [s, m5] = await Promise.all([API.call("getSettings"), API.call("mt5Status").catch(() => null)]); if (!alive()) return;
      const p = s.portal || {}, api = m5 && m5.mode === "api", em = s.email || {};
      const tRow = (t, i) => `<div class="c-grid g3 c-card" data-t style="padding:12px;gap:8px">${field("Name", inp("name", t.name))}${field("Code", inp("id", t.id))}${field("Min. first deposit ($)", inp("min_deposit", t.min_deposit, 'type="number" min="0"'))}${field("Description", inp("desc", t.desc || ""), "full")}${field("Leverages", inp("leverages", (t.leverages || []).join(", ")))}${field("Currencies", inp("currencies", (t.currencies || []).join(", ")))}${field("MT5 group (live)", inp("mt5_group", t.mt5_group || "", 'placeholder="e.g. real\absel-global\ecn" class="c-in mono"'))}${field("MT5 group (demo)", inp("mt5_demo_group", t.mt5_demo_group || "", 'class="c-in mono"'))}<div class="c-row" style="align-items:end"><button type="button" class="c-btn sm danger" data-del>Remove</button></div></div>`;
      const mRow = m => `<div class="c-grid g3 c-card" data-m style="padding:12px;gap:8px">${field("Name", inp("name", m.name))}${field("Code", inp("id", m.id))}${field("Type", sel("kind", [["bank", "Bank"], ["card", "Card"], ["crypto", "Crypto"], ["ewallet", "E-wallet"], ["upi", "UPI"], ["offline", "Offline (cash)"], ["localbank", "Local bank transfer (India)"], ["other", "Other"]], m.kind))}${field("Client sees amounts in", sel("currency", [["USD", "USD only"], ["INR", "USD + INR (converted)"]], m.currency || "USD"))}${field("Min ($)", inp("min", m.min, 'type="number" min="0"'))}${field("Max ($, 0 = none)", inp("max", m.max || 0, 'type="number" min="0"'))}${field("Time to arrive", inp("eta", m.eta || ""))}
        <div class="full c-grid" data-upi style="padding:0" ${m.kind === "upi" ? "" : "hidden"}>${field("Our UPI ID (clients pay to this)", inp("upi_id", m.upi_id || "", 'placeholder="abselglobal@okhdfc"'))}<label class="c-field"><span>UPI QR code (PNG or JPG, under 400 KB)</span><input class="c-in" type="file" accept="image/png,image/jpeg,image/webp" data-qrfile><input type="hidden" name="qr" value="${esc(m.qr || "")}"></label>${m.qr ? `<img src="${esc(m.qr)}" alt="QR" style="width:90px;border-radius:6px;border:1px solid var(--line)" data-qrimg>` : '<img alt="" style="width:90px;display:none" data-qrimg>'}</div>
        ${field("Payment instructions shown to the client (bank details, wallet address…)", `<textarea class="c-ta" name="instructions" rows="4">${esc(m.instructions || "")}</textarea>`, "full")}${field("Secure payment link (https, optional)", inp("link", m.link || "", 'placeholder="https://"'), "full")}
        ${field("Confirmed automatically by", sel("gateway", [["", "Operations (manual)"], ["b2binpay", "B2BINPAY (crypto)"], ["cyrafa", "CyrafaPay (cards)"]], m.gateway || ""))}${field("B2BINPAY wallet ID", inp("gateway_wallet", m.gateway_wallet || "", 'placeholder="from Find wallet IDs"'))}
        <label class="c-switch"><input type="checkbox" name="deposit" ${m.deposit !== false ? "checked" : ""}><span>Deposits</span></label><label class="c-switch"><input type="checkbox" name="withdraw" ${m.withdraw !== false ? "checked" : ""}><span>Withdrawals</span></label><label class="c-switch"><input type="checkbox" name="enabled" ${m.enabled !== false ? "checked" : ""}><span>Shown to clients</span></label><div class="c-row" style="align-items:end"><button type="button" class="c-btn sm danger" data-del>Remove</button></div></div>`;
      const cy = (s.integrations || {}).cyrafa;
      const bz = (s.integrations || {}).b2binpay;
      page.innerHTML = `${m5 ? C.mt5Card(m5) : ""}${bz ? `<div class="c-card c-row" style="max-width:980px"><div><b>B2BINPAY (crypto payments)</b> ${bz.configured ? `<span class="c-pill plain" style="--c:var(--up)">Connected${bz.sandbox ? " · sandbox" : ""}</span>` : '<span class="c-pill plain">Not set up</span>'}<p class="muted" style="font-size:12.5px;overflow-wrap:anywhere">${bz.configured ? `Callback URL to register at B2BINPAY: <span class="mono">${esc(s.integrations.b2binpay_callback)}</span>${bz.callback_secret ? "" : " · add B2BINPAY_CALLBACK_SECRET to .env"}` : "Add B2BINPAY_API_KEY, B2BINPAY_API_SECRET and B2BINPAY_CALLBACK_SECRET to .env, restart, then choose B2BINPAY on the USDT payment method below."}</p></div><span class="sp"></span>${bz.configured ? '<button type="button" class="c-btn" id="bzW">Find wallet IDs</button>' : ""}</div>` : ""}
${cy ? `<div class="c-card" style="max-width:980px"><b>CyrafaPay (Visa / Mastercard)</b> ${cy.configured ? `<span class="c-pill plain" style="--c:var(--up)">Connected${cy.test ? " · test" : ""}</span>` : '<span class="c-pill plain">Not set up</span>'}<p class="muted" style="font-size:12.5px;overflow-wrap:anywhere">${cy.configured ? `Charged in ${esc(cy.currency)} at ${esc(cy.rate)} per $1. Webhook URL to give Cyrafa: <span class="mono">${esc(s.integrations.cyrafa_callback)}</span>${cy.webhook_secret ? "" : " · add CYRAFA_PARTNER_SECRET to .env"}` : "Add CYRAFA_PARTNER_ID, CYRAFA_MERCHANT_ID and CYRAFA_PARTNER_SECRET to .env, restart, then choose CyrafaPay on the card payment method below."}</p></div>` : ""}
      <form id="pf" class="c-card" style="display:grid;gap:16px;max-width:980px" novalidate>
        <h3>Brand and legal</h3><div class="c-grid">${field("Brand shown to clients", inp("brand", p.brand))}${field("Support email", inp("support_email", p.support_email || "", 'type="email"'))}${field("Legal line (footer of every page)", `<textarea class="c-ta" name="legal_line" rows="3">${esc(p.legal_line)}</textarea>`, "full")}${field("Risk warning", `<textarea class="c-ta" name="risk_warning" rows="3">${esc(p.risk_warning)}</textarea>`, "full")}</div>
        <p class="muted" style="font-size:12.5px">Have compliance approve these two texts. The licensed company has to be named on the client agreement, the legal line and bank payment details.</p>
        <h3>Rules</h3><div class="c-grid g3"><label class="c-switch"><input type="checkbox" name="enabled" ${p.enabled ? "checked" : ""}><span>Registration open</span></label><label class="c-switch"><input type="checkbox" name="require_kyc_for_live" ${p.require_kyc_for_live ? "checked" : ""}><span>KYC approved before a live account</span></label><label class="c-switch"><input type="checkbox" name="email_mt5_password" ${p.email_mt5_password !== false ? "checked" : ""}><span>Send the MT5 password in the “account opened” email</span></label>${field("Two approvals for withdrawals over ($)", inp("second_approval_over", p.second_approval_over, 'type="number" min="0"'))}${field("Default MT5 server", inp("default_server", p.default_server || "", 'placeholder="e.g. AbselGlobal-Live"'))}</div>
        ${api ? `<h3>MT5</h3><label class="c-switch"><input type="checkbox" name="mt5_accounts" ${m5.account_creation_enabled ? "checked" : ""}><span>Create accounts in MT5 automatically when approved (and change leverage in MT5)</span></label><label class="c-switch"><input type="checkbox" name="mt5_money" ${m5.money_enabled ? "checked" : ""}><span>Post money in MT5: balance and credit from the back office, deposits when confirmed, withdrawals at final approval</span></label><div class="c-row" style="gap:12px;flex-wrap:wrap"><label class="c-field" style="max-width:320px"><span>Second admin approval above (USD, manual balance / credit)</span><input class="c-in" type="number" min="0" step="1" name="mt5_money_over" value="${esc(m5.money_second_over != null ? m5.money_second_over : 500)}"></label><label class="c-field" style="min-width:320px"><span>Email for the confirmation codes (admin). Empty = the person who enters it</span><input class="c-in" type="email" name="mt5_money_otp" value="${esc(m5.money_otp_email || "")}" placeholder="admin@abselglobal.com"></label></div>
          <h3 style="margin-top:14px">Demo accounts from the lead page</h3><p class="muted" style="font-size:12.5px;margin:-4px 0 6px">Sales create demos in MT5 with logins ${esc((meta().mt5 || {}).demo_from || 51110001)}–${esc((meta().mt5 || {}).demo_to || 51111000)}. A demo with no MT5 login or trade for the set number of days is freed: history deleted, passwords changed, and the login goes to the next person. List: MT5 → Unlinked accounts → Sales demos.</p>
          <div class="c-row" style="gap:12px;flex-wrap:wrap"><label class="c-field" style="min-width:300px"><span>MT5 demo group (exact name)</span><input class="c-in mono" name="mt5_demo_group" value="${esc(m5.demo_group || "")}" placeholder="demo\\absel-global\\standard"></label>
          <label class="c-field" style="min-width:220px"><span>Demo server name shown to clients</span><input class="c-in" name="mt5_demo_server" value="${esc(m5.demo_server || "AbselMarkets-Demo")}"></label>
          <label class="c-field" style="max-width:200px"><span>Free a demo after (days without use)</span><input class="c-in" type="number" min="1" max="90" name="mt5_demo_days" value="${esc(m5.demo_inactive_days || 7)}"></label></div>
          <h3 style="margin-top:14px">Demo accounts from the client area</h3><p class="muted" style="font-size:12.5px;margin:-4px 0 6px">The client picks a practice balance and leverage from these lists. Created in the account type's demo group with a login from the demo series, named “Demo - client name”, and released after the same number of days without use.</p>
          <div class="c-row" style="gap:12px;flex-wrap:wrap"><label class="c-field" style="min-width:260px"><span>Practice balances ($, comma separated)</span><input class="c-in mono" name="cd_balances" value="${esc(((m5.client_demo || {}).balances || [1000, 3000, 5000, 10000]).join(", "))}"></label>
          <label class="c-field" style="max-width:170px"><span>Maximum balance ($)</span><input class="c-in" type="number" min="100" name="cd_max" value="${esc((m5.client_demo || {}).max || 10000)}"></label>
          <label class="c-field" style="min-width:260px"><span>Leverages (comma separated)</span><input class="c-in mono" name="cd_levs" value="${esc(((m5.client_demo || {}).leverages || [50, 100, 200, 500, 1000, 2000]).join(", "))}"></label>
          <label class="c-field" style="max-width:170px"><span>Default leverage</span><input class="c-in" type="number" min="1" name="cd_levdef" value="${esc((m5.client_demo || {}).leverage_default || 500)}"></label></div><label class="c-switch"><input type="checkbox" name="mt5_auto_demo" ${m5.auto_demo ? "checked" : ""}><span>Approve demo accounts automatically (created in the demo group as soon as the client asks)</span></label><p class="muted" style="font-size:12.5px">Off: operations opens accounts in MT5 Manager and records them here. Money never moves in MT5 from our system: operations credits and debits in MT5 Manager with our reference in the comment, and the sync matches it.</p><div class="c-grid g3">${field("Warn when nothing is in MT5 after (hours)", inp("mt5_match_hours", m5.match_after_hours || 2, 'type="number" min="0.25" max="168" step="0.25"'))}</div>` : ""}
        <h3>Account types <button type="button" class="c-btn sm" id="addT">Add</button></h3><p class="muted" style="font-size:12.5px;margin-top:-8px">MT5 groups come only from here (never from clients). Copy the group names exactly as in MT5, e.g. <span class="mono">real\absel-global\ecn</span>.</p><div id="types" style="display:grid;gap:10px">${(p.account_types || []).map(tRow).join("")}</div>
        <h3>Payment methods <button type="button" class="c-btn sm" id="addM">Add</button></h3><div id="methods" style="display:grid;gap:10px">${(p.methods || []).map(mRow).join("")}</div>
        <h3 style="margin-top:14px">USD → INR rate <small>for methods set to “USD + INR”</small></h3>
        <p class="muted" style="font-size:12.5px;margin:-4px 0 6px">${(() => { const f = p.fx || {}; return f.auto_inr ? `Market rate now: <b>1 USD = ₹${esc(f.auto_inr)}</b> (${esc(f.auto_source || "")}, ${ago(f.auto_at)}). Refreshed every hour.` : "The market rate is read every hour once this is live."; })()} Google doesn't share its rate with other systems; this feed follows the same mid-market rate.</p>
        <div class="c-row" style="gap:12px;flex-wrap:wrap;align-items:end">${field("Rate used", sel("fx_mode", [["auto", "Market rate (hourly)"], ["manual", "Manual rate"]], (p.fx || {}).mode || "auto"))}${field("Manual rate (₹ for 1 USD)", inp("fx_manual", (p.fx || {}).manual_inr || "", 'type="number" step="0.01" min="0"'))}
          ${field("Deposit margin %", inp("fx_dep", (p.fx || {}).deposit_margin || 0, 'type="number" step="0.1" min="0" max="10" title="Clients pay this much more in INR"'))}${field("Withdrawal margin %", inp("fx_wd", (p.fx || {}).withdraw_margin || 0, 'type="number" step="0.1" min="0" max="10" title="Clients receive this much less in INR"'))}<button type="button" class="c-btn sm" id="fxNow">Refresh rate now</button></div>
        <h3>Email branding <button type="button" class="c-btn sm" id="emTest">Send test email to me</button></h3><p class="muted" style="font-size:12.5px;margin-top:-8px">The header and footer of every client email. Leave a field empty to use the default. Have compliance approve the legal line and risk warning.</p>
        <div class="c-grid">${field("Custom logo URL (optional, hosted https PNG or JPG, about 320 px wide; not SVG). Leave empty to use the Absel Global logo: white lettering on a dark header, dark lettering on a light one.", inp("email_logo_url", s.email_logo_url || "", 'placeholder="Automatic"'), "full")}${field("Header colour", inp("em_header_color", em.header_color || "", 'placeholder="#162040"'))}${field("Button colour", inp("em_button_color", em.button_color || "", 'placeholder="#2F6BFF"'))}
        ${field("Help line ({{whatsapp_number}} is filled in)", inp("em_help_line", em.help_line || "", 'placeholder="Need help? Reply to this email or WhatsApp {{whatsapp_number}}"'), "full")}${field("Legal line", `<textarea class="c-ta" name="em_legal_line" rows="2" placeholder="Absel Global is a trading name of Absel Markets, licensed by the Financial Services Commission of Mauritius (GB25205423). Client funds are held in segregated accounts.">${esc(em.legal_line || "")}</textarea>`, "full")}${field("Risk warning", `<textarea class="c-ta" name="em_risk_warning" rows="2" placeholder="CFDs are leveraged products and carry a high risk of losing money.">${esc(em.risk_warning || "")}</textarea>`, "full")}${field("Company address", inp("em_address", em.address || ""), "full")}${field("Website", inp("em_website", em.website || "", 'placeholder="' + esc(s.site_url || "") + '"'))}${["facebook", "instagram", "linkedin", "x", "youtube"].map(k => field((k === "x" ? "X" : k[0].toUpperCase() + k.slice(1)) + " link (optional)", inp("em_s_" + k, (em.social || {})[k] || ""))).join("")}</div>
        <h3>MetaTrader 5 download links</h3><div class="c-grid">${["windows", "ios", "android", "web"].map(k => field(k === "ios" ? "iPhone" : k[0].toUpperCase() + k.slice(1), inp("pl_" + k, (p.platform_links || {})[k] || ""))).join("")}</div>
        <p class="err-msg" hidden></p><div><button class="c-btn pri" type="submit">Save client area settings</button></div></form>`;
      const bw = $("#bzW"); if (bw) bw.addEventListener("click", async () => { try { const w = await API.call("gatewayWallets"); modal({ title: "B2BINPAY wallets", wide: true, body: w.length ? `<table class="c-table"><thead><tr><th>Wallet ID</th><th>Name</th><th>Type</th><th class="r">Balance</th></tr></thead><tbody>${w.map(x => `<tr><td class="mono"><b>${esc(x.id)}</b></td><td>${esc(x.label)}</td><td>${x.type === 1 ? "Merchant" : x.type === 2 ? "Enterprise" : esc(x.type)}</td><td class="num">${esc(x.balance)}</td></tr>`).join("")}</tbody></table><p class="muted" style="font-size:12.5px">Use a Merchant wallet for USDT deposits: it gives each deposit its own payment page, amount and time limit.</p>` : "<p>No wallets found.</p>" }); } catch (e) { toast(e.message); } });
      bannersEditor(page);
      C.wireMt5Card(page);
      $("#emTest").addEventListener("click", async () => { try { const x = await API.call("sendTestEmail"); toast("Test email sent to " + x.to + ". Save first if you changed anything."); } catch (err) { toast(err.message); } });
      if (api) C.mt5GroupCheck(page);
      const wireDel = () => $$("[data-del]").forEach(b => { b.onclick = () => b.closest("[data-t],[data-m]").remove(); });
      wireDel();
      $("#addT").addEventListener("click", () => { $("#types").insertAdjacentHTML("beforeend", tRow({ name: "", id: "", min_deposit: 100, leverages: [100], currencies: ["USD"], mt5_group: "", mt5_demo_group: "" })); wireDel(); });
      const wireM = () => $$("[data-m]").forEach(el => { if (el.dataset.w) return; el.dataset.w = "1";
        const k = el.querySelector("[name=kind]"), up = el.querySelector("[data-upi]"); k.addEventListener("change", () => { up.hidden = k.value !== "upi"; if (["upi", "offline", "localbank"].includes(k.value)) el.querySelector("[name=currency]").value = "INR"; });
        const qf = el.querySelector("[data-qrfile]"); qf.addEventListener("change", () => { const f = qf.files[0]; if (!f) return; if (f.size > 400000) { toast("The QR image must be under 400 KB"); qf.value = ""; return; }
          const r = new FileReader(); r.onload = () => { el.querySelector("[name=qr]").value = r.result; const im = el.querySelector("[data-qrimg]"); im.src = r.result; im.style.display = ""; }; r.readAsDataURL(f); }); });
      wireM();
      $("#addM").addEventListener("click", () => { $("#methods").insertAdjacentHTML("beforeend", mRow({ name: "", id: "", kind: "other", min: 50 })); wireDel(); wireM(); });
      const rd = el => Object.fromEntries($$("[name]", el).filter(i => i.type !== "file").map(i => [i.name, i.type === "checkbox" ? i.checked : i.value]));
      { const b = $("#fxNow"); if (b) b.addEventListener("click", async () => { b.disabled = true; try { const r = await API.call("refreshFxNow"); toast("1 USD = ₹" + r.auto_inr); C.render(); } catch (e) { toast(e.message); b.disabled = false; } }); }
      $("#pf").addEventListener("submit", async e => {
        e.preventDefault(); const f = e.target, er = $(".err-msg", f); er.hidden = true;
        const top = {}; ["brand", "support_email", "legal_line", "risk_warning", "second_approval_over", "default_server"].forEach(k => top[k] = f.elements[k].value); top.enabled = f.elements.enabled.checked; top.require_kyc_for_live = f.elements.require_kyc_for_live.checked; top.email_mt5_password = f.elements.email_mt5_password.checked;
        top.account_types = $$("[data-t]", f).map(rd); top.methods = $$("[data-m]", f).map(rd);
        top.fx = { mode: f.elements.fx_mode.value, manual_inr: f.elements.fx_manual.value, deposit_margin: f.elements.fx_dep.value, withdraw_margin: f.elements.fx_wd.value };
        top.platform_links = Object.fromEntries(["windows", "ios", "android", "web"].map(k => [k, f.elements["pl_" + k].value]));
        const extra = f.elements.mt5_accounts ? { mt5: { account_creation_enabled: f.elements.mt5_accounts.checked, auto_demo: f.elements.mt5_auto_demo.checked, match_after_hours: f.elements.mt5_match_hours.value, money_enabled: f.elements.mt5_money.checked, money_second_over: f.elements.mt5_money_over.value, money_otp_email: f.elements.mt5_money_otp.value, demo_group: f.elements.mt5_demo_group.value, demo_server: f.elements.mt5_demo_server.value, demo_inactive_days: f.elements.mt5_demo_days.value, client_demo: { balances: f.elements.cd_balances.value, max: f.elements.cd_max.value, leverages: f.elements.cd_levs.value, leverage_default: f.elements.cd_levdef.value } } } : {};
        if (extra.mt5 && extra.mt5.account_creation_enabled && !m5.account_creation_enabled && !(await C.confirmBox("Switch on MT5 account creation", "From now on, operations' approval creates the MT5 account (with a zero balance) and demo accounts are created straight away. Check the MT5 groups and the login range first. Money still never moves in MT5 from our system.", "Switch on"))) return;
        const v = k => f.elements["em_" + k].value;
        extra.email_logo_url = f.elements.email_logo_url.value;
        extra.email = { header_color: v("header_color"), button_color: v("button_color"), help_line: v("help_line"), legal_line: v("legal_line"), risk_warning: v("risk_warning"), address: v("address"), website: v("website"), social: Object.fromEntries(["facebook", "instagram", "linkedin", "x", "youtube"].map(k => [k, v("s_" + k)])) };
        try { await API.call("saveSettings", Object.assign({ portal: top }, extra)); toast("Saved"); await C.updateBadges(); C.render(); } catch (err) { er.textContent = err.message; er.hidden = false; }
      });
    },
  };

  /* --------------------------------------------- email verification (staff) */
  // Resend the verification link (admin, operations, sales managers, the client's own agent) or mark it verified (admin only)
  C.verifyBox = (v, id) => {
    if (!v || !id) return "";
    if (v.verified) return v.by ? `<small class="muted" style="display:block">Email verified by ${esc(v.by)} without the link${v.note ? ": " + esc(v.note) : ""} · ${fDT(v.at)}</small>` : "";
    if (!v.can_resend && !v.can_mark) return "";
    return `<div class="c-row" style="gap:8px;margin-top:6px;flex-wrap:wrap">${v.can_resend ? `<button type="button" class="c-btn sm" data-vresend="${esc(id)}">Resend verification email</button>` : ""}${v.can_mark ? `<button type="button" class="c-btn sm" data-vmark="${esc(id)}">Mark email as verified</button>` : ""}${v.sent_at ? `<small class="muted">Last link sent ${ago(v.sent_at)}</small>` : ""}</div>`;
  };
  document.addEventListener("click", async e => {
    const rs = e.target.closest("[data-vresend]"), mk = e.target.closest("[data-vmark]");
    if (rs) {
      rs.disabled = true;
      try { const r = await API.call("resendVerifyEmail", rs.dataset.vresend); toast("Verification email sent to " + r.email); C.render(); }
      catch (err) { toast(err.message); rs.disabled = false; }
    } else if (mk) {
      modal({ title: "Mark email as verified", body: `<p class="muted">Use this only when you're sure the address belongs to the client, e.g. confirmed on a call. The client won't need to click the link. Your name and reason are recorded on the client and in the lead timeline.</p>${field("Reason", inp("reason", "", 'placeholder="Confirmed by phone with the client"'))}`, submit: "Mark as verified",
        onSubmit: async v => { await API.call("markEmailVerified", mk.dataset.vmark, v.reason); toast("Email marked as verified"); C.render(); } });
    }
  });

  /* ------------------------------------------------------------ lead page card */
  C.portalCard = d => {
    const p = d.portal; if (!p) return "";
    return `<div class="c-card"><h3>Client area ${C.isKyc() ? `<a class="c-btn sm" href="${C.href("client/" + p.client_id)}">Open</a>` : ""}</h3>
      <dl class="c-dl"><dt>Registered</dt><dd>${fDT(p.created_at)}${p.email_verified ? "" : " · email not confirmed"}${C.verifyBox(p.verify, p.client_id)}</dd><dt>Documents</dt><dd>${kycPill(p.kyc)}${p.kyc_reason ? `<small class="muted" style="display:block">${esc(p.kyc_reason)}</small>` : ""}</dd><dt>Last sign-in</dt><dd>${p.last_login_at ? ago(p.last_login_at) : "never"}</dd><dt>Deposited</dt><dd class="mono">${money(p.deposited)}${p.withdrawn ? " · withdrawn " + money(p.withdrawn) : ""}</dd></dl>
      ${p.accounts.length ? p.accounts.map(a => `<div class="c-qitem"><div><b>${esc(a.type_name)}</b> <span class="c-tag ${a.kind === "live" ? "info" : ""}">${a.kind.toUpperCase()}</span> ${pPill(a.status)}<small class="mono">${esc(a.login || "")}${a.balance_at ? " · " + money(a.balance) + " · " + ago(a.balance_at) : ""}</small></div></div>`).join("") : ""}
      ${p.open_requests.length ? `<p style="font-size:13px;margin-top:8px"><b>In progress:</b> ${p.open_requests.map(o => `${esc(o.type)} ${money(o.amount)} (${esc((PST[o.status] || [o.status])[0])})`).join(", ")}</p>` : ""}</div>`;
  };
})();
