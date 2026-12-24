/* Absel CRM — client chat (Dec 24): the Chat inbox (waiting, mine, all) and Settings › Client chat.
   A chat is answered by the AI first (when on); a person takes it: the client's sales owner first, then the support team. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, money, fDT, ago, toast, confirmBox, isAdmin } = C;
  const meta = () => C.state.meta;
  const LANG = { en: "English", hi: "Hindi", hinglish: "Hinglish", other: "" };
  const ST = { ai: ["With the AI", "var(--muted)"], new: ["New", "var(--warn)"], waiting: ["Waiting", "var(--warn)"], open: ["With staff", "var(--cta)"], closed: ["Closed", "var(--muted)"] };
  const pill = s => { const [l, c] = ST[s] || [s, "var(--muted)"]; return `<span class="c-pill" style="--c:${c}">${esc(l)}</span>`; };
  const mmss = s => s == null ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const tag = r => r.status === "waiting" ? (r.routed === "owner" ? `Waiting · with ${esc((r.owner_name || "owner").split(" ")[0])} ${mmss(r.owner_seconds_left)}` : "Waiting · support queue") : r.status === "open" ? (r.mine ? "Mine" : "With " + esc((r.assigned_name || "").split(" ")[0])) : r.status === "ai" ? (r.rating === 1 ? "Solved by AI" : "With the AI") : "Closed";
  const tagColor = r => r.status === "waiting" ? (r.routed === "owner" ? "var(--warn)" : "var(--down)") : r.status === "open" ? "var(--cta)" : r.rating === 1 ? "var(--up)" : "var(--muted)";
  const QUICK = [["Payout timing", "UPI payouts go out during working hours (10 AM to 7 PM IST, Monday to Friday). You will get the UTR by email as soon as it is paid."],
    ["Re-upload KYC", "Please upload a clear photo of the full document in Profile › Documents. I will check it as soon as it arrives."],
    ["Checking now", "Thanks for waiting, I am checking this for you now."], ["Anything else?", "Is there anything else I can help you with?"]];
  const st = { sel: null, tab: "waiting", timer: null, draft: {} };

  C.views.chat = {
    title: "Chat inbox", nav: "chat",
    async render(page, r, alive) {
      st.tab = r.params.tab || st.tab || "waiting"; if (r.params.id) st.sel = r.params.id;
      if (!(meta().chat || {}).enabled) { page.innerHTML = `<div class="c-card"><div class="c-empty"><b>Client chat is switched off</b>${isAdmin() ? `Turn it on in <a href="${C.href("chatsettings")}">Settings › Client chat</a>.` : "An admin can turn it on in Settings."}</div></div>`; return; }
      page.innerHTML = `<style>
        .ch-wrap{display:grid;grid-template-columns:320px minmax(0,1fr) 290px;gap:0;background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden;height:calc(100vh - 140px);min-height:520px}
        .ch-list{border-right:1px solid var(--line);display:flex;flex-direction:column;min-height:0}.ch-tabs{display:flex;gap:4px;padding:10px;border-bottom:1px solid var(--line)}
        .ch-tabs button{flex:1;border:0;border-radius:8px;padding:8px 6px;font:600 13px var(--f-body);background:transparent;color:var(--muted);cursor:pointer}.ch-tabs button.on{background:var(--cta-soft);color:var(--cta)}
        .ch-items{overflow-y:auto;flex:1}.ch-it{display:grid;gap:4px;width:100%;text-align:left;border:0;border-bottom:1px solid var(--line);background:var(--surface);padding:12px 14px;cursor:pointer;font-family:var(--f-body);color:var(--fg)}
        .ch-it.on{background:var(--cta-soft)}.ch-it .t{display:flex;justify-content:space-between;gap:8px}.ch-it .l{font-size:13px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .ch-it .g{justify-self:start;font-size:11.5px;font-weight:700;border-radius:6px;padding:2px 7px;color:var(--c);background:color-mix(in srgb,var(--c) 13%,transparent)}
        .ch-conv{display:flex;flex-direction:column;min-width:0;min-height:0}.ch-head{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
        .ch-sum{margin:12px 16px 0;border:1px solid color-mix(in srgb,var(--warn) 35%,transparent);background:var(--warn-soft);border-radius:10px;padding:9px 12px;font-size:13px}
        .ch-msgs{flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:9px;background:var(--bg)}
        .ch-m{max-width:68%;display:grid;gap:3px}.ch-m .w{font-size:11.5px;font-weight:600;color:var(--muted)}.ch-m p{margin:0;padding:9px 12px;border-radius:14px 14px 14px 4px;background:var(--surface);border:1px solid var(--line);white-space:pre-line;overflow-wrap:anywhere;font-size:14px;line-height:1.5}
        .ch-m.us{align-self:flex-end;justify-items:end}.ch-m.us p{background:var(--brand);color:#fff;border-color:transparent;border-radius:14px 14px 4px 14px}.ch-m.ai p{background:color-mix(in srgb,var(--muted) 85%,#000);color:#fff;border-color:transparent;border-radius:14px 14px 4px 14px}
        .ch-m.sys{align-self:center;max-width:90%}.ch-m.sys p{background:color-mix(in srgb,var(--cta) 8%,var(--surface));border:0;border-radius:10px;font-size:12.5px;text-align:center}
        .ch-foot{border-top:1px solid var(--line);padding:10px 16px 14px;display:grid;gap:8px}.ch-q{display:flex;gap:6px;flex-wrap:wrap}
        .ch-side{border-left:1px solid var(--line);padding:16px;overflow-y:auto;display:grid;gap:14px;align-content:start;font-size:13px}.ch-side h4{font-size:11.5px;letter-spacing:.05em;color:var(--muted);margin:0 0 4px}
        .ch-kv{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--line)}.ch-kv span:first-child{color:var(--muted)}
        @media (max-width:1180px){.ch-wrap{grid-template-columns:280px minmax(0,1fr)}.ch-side{display:none}}
        @media (max-width:760px){.ch-wrap{grid-template-columns:1fr;height:auto}.ch-list{max-height:260px}.ch-msgs{min-height:320px}.ch-m{max-width:86%}}
      </style>
      <div class="ch-wrap"><section class="ch-list" aria-label="Chats"><div class="ch-tabs" role="tablist">${[["waiting", "Waiting"], ["mine", "Mine"], ["all", "All"]].map(([k, l]) => `<button role="tab" type="button" data-tab="${k}" class="${st.tab === k ? "on" : ""}" aria-selected="${st.tab === k}">${l}</button>`).join("")}</div><div class="ch-items" id="chItems"><div class="c-empty">Loading…</div></div></section>
        <section class="ch-conv" id="chConv"><div class="c-empty" style="margin:auto"><b>Pick a chat</b>Waiting chats come first. New ones also show in your notifications.</div></section>
        <aside class="ch-side" id="chSide"></aside></div>`;
      $$("[data-tab]", page).forEach(b => b.addEventListener("click", () => { st.tab = b.dataset.tab; C.go("chat", { tab: st.tab }); }));
      await this.loadList(page, alive); if (st.sel) await this.open(page, st.sel, alive, true);
      const tick = async () => { if (!alive() || !document.body.contains(page)) return; try { await this.loadList(page, alive); if (st.sel && !$(".c-modal")) await this.open(page, st.sel, alive, false); } catch (e) { /* next time */ } st.timer = setTimeout(tick, 4000); };
      clearTimeout(st.timer); st.timer = setTimeout(tick, 4000);
    },
    async loadList(page, alive) {
      const rows = await API.call("listChats", { tab: st.tab }); if (!alive()) return;
      const box = $("#chItems", page); if (!box) return;
      box.innerHTML = rows.length ? rows.map(r => `<button type="button" class="ch-it ${r.id === st.sel ? "on" : ""}" data-id="${esc(r.id)}"><span class="t"><b>${esc(r.name)}${r.unread && (r.mine || r.status === "waiting") ? ` <span class="c-pill" style="--c:var(--cta)">${r.unread}</span>` : ""}</b><small class="muted">${esc(ago(r.last_at))}</small></span><span class="l">${esc(r.last || r.summary || "")}</span><span class="g" style="--c:${tagColor(r)}">${tag(r)}</span></button>`).join("")
        : `<div class="c-empty"><b>${st.tab === "waiting" ? "No one is waiting" : st.tab === "mine" ? "No open chats with you" : "No chats yet"}</b>${st.tab === "waiting" ? "New chats appear here and in your notifications." : ""}</div>`;
      $$(".ch-it", box).forEach(b => b.addEventListener("click", () => { st.sel = b.dataset.id; $$(".ch-it", box).forEach(x => x.classList.toggle("on", x === b)); this.open(page, st.sel, alive, true); }));
    },
    async open(page, id, alive, first) {
      let ch; try { ch = await API.call("getChat", id); } catch (e) { if (first) toast(e.message); st.sel = null; return; }
      if (!alive()) return;
      const conv = $("#chConv", page), side = $("#chSide", page); if (!conv) return;
      const ta = $("#chReply", conv), keep = ta ? ta.value : (st.draft[id] || ""), focused = ta && document.activeElement === ta;
      const ms0 = $(".ch-msgs", conv), atBottom = !ms0 || ms0.scrollHeight - ms0.scrollTop - ms0.clientHeight < 60, sig = ch.messages.length + ":" + ch.status + ":" + ch.assigned_name;
      if (!first && conv.dataset.sig === sig && conv.dataset.id === id) return; // nothing new: leave the reply box alone
      conv.dataset.sig = sig; conv.dataset.id = id;
      const cls = m => m.who === "client" ? "" : m.who === "system" ? "sys" : m.who === "ai" ? "ai us" : "us";
      const from = m => m.who === "client" ? ch.name : m.who === "ai" ? "Absel Assistant (AI)" : m.who === "staff" ? (m.mine ? "You" : m.by_name) : "";
      conv.innerHTML = `<div class="ch-head"><div style="flex:1;min-width:0"><b style="font-size:15px">${esc(ch.name)}</b> ${pill(ch.status)} ${ch.lang && LANG[ch.lang] ? `<span class="muted" style="font-size:12.5px">· ${LANG[ch.lang]}</span>` : ""}
          <div class="muted" style="font-size:12.5px">${ch.status === "waiting" ? (ch.routed === "owner" ? `With ${esc(ch.owner_name || "the sales owner")} first · ${mmss(ch.owner_seconds_left)} left, then the support queue` : "In the support queue since " + esc(fDT(ch.waiting_since))) : ch.status === "open" ? (ch.mine ? "You are handling this chat" : "Handled by " + esc(ch.assigned_name)) : ch.status === "ai" ? "The AI is answering" : "Closed"}</div></div>
          ${ch.can_take ? `<button class="c-btn pri" type="button" id="chTake">${ch.status === "open" ? "Take over" : "Take this chat"}</button>` : ""}
          ${ch.can_reply && (meta().chat || {}).ai_on !== false ? `<button class="c-btn" type="button" id="chBack">Hand back to AI</button>` : ""}
          ${ch.status !== "closed" && (ch.mine || C.isMgr()) ? `<button class="c-btn" type="button" id="chClose">Close chat</button>` : ""}</div>
        ${ch.summary ? `<div class="ch-sum"><b>AI summary:</b> ${esc(ch.summary)}</div>` : ""}
        <div class="ch-msgs" aria-live="polite">${ch.messages.map(m => `<div class="ch-m ${cls(m)}">${from(m) ? `<span class="w">${esc(from(m))} · ${esc(fDT(m.at))}</span>` : ""}<p>${esc(m.text)}</p></div>`).join("")}</div>
        <div class="ch-foot">${ch.can_reply ? `<div class="ch-q">${QUICK.map(([l], i) => `<button class="c-btn sm" type="button" data-q="${i}">${esc(l)}</button>`).join("")}</div>` : ""}
          <form id="chForm" style="display:flex;gap:8px"><textarea class="c-ta" id="chReply" rows="2" maxlength="2000" style="flex:1" placeholder="${ch.can_reply ? "Reply to " + esc(ch.name.split(" ")[0]) + " (Enter sends, Shift+Enter for a new line)" : ch.can_take ? "Take the chat to reply" : "Only the person handling it can reply"}" ${ch.can_reply ? "" : "disabled"}></textarea><button class="c-btn pri" type="submit" ${ch.can_reply ? "" : "disabled"}>Send</button></form></div>`;
      const ms = $(".ch-msgs", conv); if (first || atBottom) ms.scrollTop = ms.scrollHeight;
      const t = $("#chReply", conv); t.value = ch.can_reply ? keep : ""; if (focused || (first && ch.can_reply)) t.focus();
      t.addEventListener("input", () => { st.draft[id] = t.value; });
      const send = async () => { const v = t.value.trim(); if (!v) return; t.disabled = true; try { await API.call("chatReply", id, v); st.draft[id] = ""; t.value = ""; await this.open(page, id, alive, true); this.loadList(page, alive); } catch (e) { toast(e.message); t.disabled = false; } };
      t.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
      $("#chForm", conv).addEventListener("submit", e => { e.preventDefault(); send(); });
      $$("[data-q]", conv).forEach(b => b.addEventListener("click", () => { t.value = QUICK[+b.dataset.q][1]; st.draft[id] = t.value; t.focus(); }));
      const act = (sel, fn, msg) => { const b = $(sel, conv); if (b) b.addEventListener("click", async () => { try { if (msg && !(await confirmBox(msg[0], msg[1], msg[2], false))) return; await API.call(fn, id); if (fn === "chatTake" && st.tab === "waiting") { st.tab = "mine"; $$("[data-tab]", page).forEach(b => { b.classList.toggle("on", b.dataset.tab === "mine"); b.setAttribute("aria-selected", b.dataset.tab === "mine"); }); } await this.open(page, id, alive, true); this.loadList(page, alive); C.drawBadges && C.drawBadges(); } catch (e) { toast(e.message); } }); };
      act("#chTake", "chatTake", ch.status === "open" ? ["Take over this chat?", `${ch.assigned_name} is handling it now. The client will see that you took over.`, "Take over"] : null);
      act("#chBack", "chatHandBack", ["Hand back to the AI?", "The AI answers the next messages. The client can still ask for a person.", "Hand back"]);
      act("#chClose", "chatClose", ["Close this chat?", "The client sees it was closed. A new message from them starts a new chat.", "Close chat"]);
      const c = ch.client, kyc = { none: "Not uploaded", pending: "To review", approved: "Approved", rejected: "Rejected", resubmit: "New documents asked" };
      side.innerHTML = `<div><b style="font-size:15px">${esc(ch.name)}</b><div class="muted">${esc(ch.email)}${c.reference ? " · " + esc(c.reference) : ""}</div><div class="muted">Sales owner: <b style="color:var(--fg)">${esc(ch.owner_name || "none")}</b></div></div>
        <div><h4>ACCOUNTS</h4>${c.accounts.length ? c.accounts.map(a => `<div class="ch-kv"><span>${esc(a.login)} · ${esc(a.type || a.kind)}</span><span>${a.balance != null ? money(a.balance) : ""}</span></div>`).join("") : '<div class="muted">No open accounts</div>'}<div class="ch-kv"><span>KYC</span><span>${esc(kyc[c.kyc] || c.kyc)}</span></div></div>
        <div><h4>LATEST MONEY</h4>${c.payments.length ? c.payments.map(p => `<div class="ch-kv"><span>${esc(p.reference)} · ${esc(p.method || p.type)}</span><span>${p.type === "deposit" ? "" : "−"}${money(p.amount)} · ${esc(p.status.replace(/_/g, " "))}</span></div>`).join("") : '<div class="muted">No requests yet</div>'}</div>
        <div style="display:grid;gap:6px"><a href="${C.href("client/" + c.id)}">Open client page</a>${c.lead_id ? `<a href="${C.href("lead/" + c.lead_id)}">Open lead</a>` : ""}</div>
        <p class="muted" style="font-size:12px">You see the same records the AI used. The client never sees this panel.</p>`;
    },
    refresh() { /* the page polls by itself */ },
  };

  /* ---------------------------------------------------------------- Settings › Client chat */
  const DAYS = [["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"]];
  const sw = (name, on, label) => `<label class="c-switch"><input type="checkbox" name="${name}" ${on ? "checked" : ""}><span>${esc(label)}</span></label>`;
  C.views.chatsettings = {
    title: "Client chat",
    async render(page, r, alive) {
      const s = await API.call("chatSettings"); if (!alive()) return;
      page.innerHTML = `<form id="csF" novalidate style="display:grid;gap:18px">
        <div class="c-card" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><div style="flex:1;min-width:240px"><b>Client chat for signed-in clients</b><div class="muted" style="font-size:13px">${s.enabled ? "On: clients see “Chat with us” in the client area." : "Off: clients don't see the chat."} Team now: <b>${s.now.open ? "open" : "closed" + (s.now.next_open_label ? ", opens " + esc(s.now.next_open_label) + " IST" : "")}</b></div></div>${sw("enabled", s.enabled, "Chat switched on")}<button class="c-btn pri" type="submit">Save chat settings</button></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:18px;align-items:start">
          <div style="display:grid;gap:18px">
            <section class="c-card"><h3>Support hours (India time, IST)</h3>
              <div style="display:grid;grid-template-columns:110px 70px 1fr 1fr;gap:8px 12px;align-items:center;font-size:13.5px"><span class="muted">Day</span><span class="muted">Open</span><span class="muted">From</span><span class="muted">To</span>
                ${DAYS.map(([k, l]) => { const d = s.days[k]; return `<span>${l}</span><input type="checkbox" name="d_${k}_open" ${d.open ? "checked" : ""} aria-label="${l} open"><input class="c-in" type="time" name="d_${k}_from" value="${esc(d.from)}" aria-label="${l} from"><input class="c-in" type="time" name="d_${k}_to" value="${esc(d.to)}" aria-label="${l} to">`; }).join("")}</div>
              <label style="display:grid;gap:6px;margin-top:14px"><span class="muted" style="font-size:12.5px;font-weight:600">Holidays: team closed all day (one date per line, YYYY-MM-DD)</span><textarea class="c-ta" name="holidays" rows="3">${esc(s.holidays.join("\n"))}</textarea></label></section>
            <section class="c-card"><h3>Who answers</h3><div style="display:grid;gap:10px">
              <label class="c-switch"><input type="radio" name="route" value="owner_first" ${s.route !== "support" ? "checked" : ""}><span>The client's own sales owner first, then the support team</span></label>
              <label class="c-switch"><input type="radio" name="route" value="support" ${s.route === "support" ? "checked" : ""}><span>Support team only</span></label>
              <label style="display:flex;align-items:center;gap:10px;font-size:13.5px">Sales owner has <input class="c-in" type="number" min="1" max="60" name="owner_minutes" value="${esc(s.owner_minutes)}" style="width:72px"> minutes to take it, then it goes to the support queue</label>
              <div><div class="muted" style="font-size:12.5px;font-weight:600;margin-bottom:6px">Support team (they see the support queue)</div><div style="display:flex;gap:8px;flex-wrap:wrap">${s.staff.map(u => `<label class="c-chip"><input type="checkbox" name="team" value="${esc(u.id)}" ${s.team.includes(u.id) ? "checked" : ""}> ${esc(u.name)} <small class="muted">${esc(u.role)}</small></label>`).join("")}</div></div>
              ${sw("alert_sound", s.alert_sound, "Play a sound in the back office when a chat starts waiting")}</div></section>
            <section class="c-card"><h3>Messages to the client</h3><div style="display:grid;gap:12px">
              <label style="display:grid;gap:6px"><span class="muted" style="font-size:12.5px;font-weight:600">Welcome ({first_name} is filled in)</span><textarea class="c-ta" name="welcome" rows="2">${esc(s.welcome)}</textarea></label>
              <label style="display:grid;gap:6px"><span class="muted" style="font-size:12.5px;font-weight:600">When the team is offline ({owner_name}, {next_open})</span><textarea class="c-ta" name="offline_msg" rows="3">${esc(s.offline_msg)}</textarea></label>
              ${sw("email_on_reply", s.email_on_reply, "Email the client when staff reply and they're not in the chat (at most every 30 minutes)")}</div></section>
          </div>
          <section class="c-card"><h3>AI assistant <span class="c-pill" style="--c:${s.ai.enabled && s.ai_key_set ? "var(--up)" : "var(--warn)"}">${!s.ai.enabled ? "Off: people only" : s.ai_key_set ? "On · " + (s.ai.provider === "claude" ? "Claude" : "Gemini") : "No key: people only"}</span></h3><div style="display:grid;gap:14px">
            ${sw("ai_enabled", s.ai.enabled, "The AI answers first, any time of day (off: every chat goes to a person)")}
            <div style="display:grid;gap:10px">${[["gemini", "Google Gemini", "Free tier available. On the free tier Google may use chats to improve its products and people may read them."], ["claude", "Claude (Anthropic)", "Paid per use. Chats are not used to train models."]].map(([k, l, note]) => { const ks = (s.ai_keys || {})[k] || {}; return `<div style="border:1px solid ${s.ai.provider === k ? "var(--cta)" : "var(--line)"};border-radius:10px;padding:12px;display:grid;gap:8px">
                <label class="c-switch"><input type="radio" name="provider" value="${k}" ${s.ai.provider === k ? "checked" : ""}><span>Use ${l}</span></label><div class="muted" style="font-size:12.5px">${note}</div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="c-pill" style="--c:${ks.set ? "var(--up)" : "var(--muted)"}">${ks.set ? `Key set ····${esc(ks.last4)}${ks.from === "env" ? " (server environment)" : ""}` : "No key"}</span>
                  ${ks.from === "env" ? "" : `<button class="c-btn sm" type="button" data-key="${k}">${ks.set ? "Replace key" : "Add key"}</button>${ks.set ? `<button class="c-btn sm" type="button" data-unkey="${k}">Remove</button>` : ""}`}</div>
                <label style="display:flex;gap:8px;align-items:center;font-size:12.5px"><span class="muted">Model</span><input class="c-in mono" name="model_${k}" value="${esc(s.ai["model_" + k])}" style="max-width:260px"></label></div>`; }).join("")}
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="c-btn" type="button" id="csTest">Test the selected AI</button><span class="muted" id="csTestOut" style="font-size:12.5px">Save first if you changed the provider or model.</span></div></div>
            <div><div class="muted" style="font-size:12.5px;font-weight:600;margin-bottom:6px">Languages (it replies in the client's language)</div><div style="display:flex;gap:14px;flex-wrap:wrap">${[["en", "English"], ["hi", "Hindi"], ["hinglish", "Hinglish"]].map(([k, l]) => `<label class="c-switch"><input type="checkbox" name="langs" value="${k}" ${s.ai.langs.includes(k) ? "checked" : ""}><span>${l}</span></label>`).join("")}</div></div>
            <div><div class="muted" style="font-size:12.5px;font-weight:600;margin-bottom:6px">The AI may read the client's own (read only)</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">${[["deposits", "Deposits"], ["withdrawals", "Withdrawals and transfers"], ["kyc", "KYC status and reason"], ["accounts", "Trading accounts"], ["bonuses", "Bonuses"], ["ib", "IB commission and payouts"]].map(([k, l]) => sw("may_" + k, s.ai.may[k], l)).join("")}</div></div>
            <div><div class="muted" style="font-size:12.5px;font-weight:600;margin-bottom:6px">Hand over to a person when</div><div style="display:grid;gap:8px">${[["asks", "The client asks for a person"], ["complaint", "Complaint, dispute or angry tone"], ["money", "Money missing or wrong amount"], ["unsure", "The AI isn't sure of the answer"]].map(([k, l]) => sw("ho_" + k, s.ai.handover[k], l)).join("")}</div></div>
            <div class="muted" style="font-size:12.5px;background:var(--bg);border-radius:8px;padding:9px 11px">Always on: no trading advice or signals, never moves money or changes accounts, never asks for passwords, codes or card numbers. If the AI fails, the chat goes to a person.</div>
            <label style="display:grid;gap:6px"><span class="muted" style="font-size:12.5px;font-weight:600">Extra knowledge for the AI: FAQs, rules, timings (the AI uses only this and the client's records)</span><textarea class="c-ta" name="knowledge" rows="10" maxlength="6000">${esc(s.ai.knowledge)}</textarea></label>
          </div></section>
        </div></form>`;
      const f = $("#csF", page);
      f.addEventListener("submit", async e => {
        e.preventDefault();
        const q = n => f.elements[n], all = n => $$(`[name="${n}"]:checked`, f).map(x => x.value);
        const p = { enabled: q("enabled").checked, route: (f.querySelector("[name=route]:checked") || {}).value, owner_minutes: q("owner_minutes").value, team: all("team"), alert_sound: q("alert_sound").checked, email_on_reply: q("email_on_reply").checked,
          days: Object.fromEntries(DAYS.map(([k]) => [k, { open: q(`d_${k}_open`).checked, from: q(`d_${k}_from`).value, to: q(`d_${k}_to`).value }])), holidays: q("holidays").value.split(/[\s,]+/).filter(Boolean),
          welcome: q("welcome").value, offline_msg: q("offline_msg").value,
          ai: { enabled: q("ai_enabled").checked, provider: (f.querySelector("[name=provider]:checked") || {}).value, model_gemini: q("model_gemini").value, model_claude: q("model_claude").value, langs: all("langs"), knowledge: q("knowledge").value, may: Object.fromEntries(["deposits", "withdrawals", "kyc", "accounts", "bonuses", "ib"].map(k => [k, q("may_" + k).checked])), handover: Object.fromEntries(["asks", "complaint", "money", "unsure"].map(k => [k, q("ho_" + k).checked])) } };
        try { await API.call("saveChatSettings", p); toast("Chat settings saved"); C.render(); } catch (err) { toast(err.message); }
      });
      // AI keys: typed by an admin, checked with the provider, stored encrypted, never shown again
      $$("[data-key]", f).forEach(b => b.addEventListener("click", () => { const k = b.dataset.key, name = k === "claude" ? "Claude" : "Gemini";
        C.modal({ title: `${name} API key`, submit: "Check and save", body: `<p class="muted" style="font-size:13px">${k === "claude" ? "Create it at platform.claude.com → API keys." : "Create it at aistudio.google.com → Get API key."} Paste the whole key. We check it with ${name}, store it encrypted and never show it again.</p>${C.field("API key", '<input class="c-in mono" name="key" type="password" autocomplete="off" spellcheck="false" required>')}`,
          onSubmit: async v => { const r = await API.call("saveAiKey", k, v.key); toast(r.test && r.test.ok ? `${name} key saved and working` : `${name} key saved. Check the model name: ${r.test ? r.test.error : ""}`); C.render(); } }); }));
      $$("[data-unkey]", f).forEach(b => b.addEventListener("click", async () => { const k = b.dataset.unkey; if (!(await confirmBox("Remove this key?", "If this is the provider in use, chats go to people until a key is added again.", "Remove key"))) return; try { await API.call("removeAiKey", k); toast("Key removed"); C.render(); } catch (e) { toast(e.message); } }));
      const tb = $("#csTest", f); tb.addEventListener("click", async () => { const out = $("#csTestOut", f); out.textContent = "Testing…"; try { const r = await API.call("testAi"); out.innerHTML = r.ok ? `<b style="color:var(--up)">Working</b> · ${esc(r.provider === "claude" ? "Claude" : "Gemini")} ${esc(r.model)} answered in ${(r.ms / 1000).toFixed(1)} s` : `<b style="color:var(--down)">Not working:</b> ${esc(r.error)}`; } catch (e) { out.textContent = e.message; } });
    },
  };

  // A short sound when the number of waiting chats goes up (if switched on in chat settings)
  let lastWaiting = null;
  C.chatAlert = m => {
    const n = (m.chat || {}).waiting || 0;
    if (lastWaiting != null && n > lastWaiting && (m.chat || {}).sound) {
      try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(0.0001, a.currentTime); g.gain.exponentialRampToValueAtTime(0.2, a.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.35); o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + 0.4); } catch (e) { /* no sound */ }
    }
    lastWaiting = n;
  };
})();
