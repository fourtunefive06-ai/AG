/* Absel CRM — Telegram bot.
   Marketing › Telegram: campaign "request to join" links, the funnel per campaign, people, messages, broadcasts, pinned post.
   Settings › Telegram: the bot token (stored encrypted, never shown again), the channel, and a connection check. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, toast, confirmBox } = C;
  const STAGE = { joined: ["Joined channel", "#5A6782"], started: ["Pressed Start", "#1D3558"], clicked: ["Opened the link", "#1D3558"], started_signup: ["Started sign-up", "#8A5200"], registered: ["Registered", "#8A5200"], kyc: ["ID approved", "#137A47"], funded: ["Deposited", "#137A47"] };
  const MSG_LABEL = { welcome: ["Welcome", "Sent at once when someone asks to join through a campaign link (Telegram allows 5 minutes). Button: into the bot."], start: ["After Start", "When they press Start in the bot. Button: open account."],
    remind1: ["Reminder 1", "Not registered 2 hours after Start or the last click."], remind2: ["Reminder 2", "Still not registered about a day later."], kyc: ["ID nudge", "Registered, ID not sent, 3 hours later. Button: client area."],
    deposit: ["Deposit help", "ID approved, no deposit after 24 hours. Button: client area."], reply: ["Answer to a message", "When someone writes to the bot."], stop: ["After /stop", "Confirms they get no more messages."], pinned: ["Pinned channel post", "Posted and pinned in the channel by the button below."] };
  const pct = (a, b) => b ? Math.round(a * 100 / b) + "%" : "–";
  const dt = v => v ? new Date(v).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "–";
  const copyBtn = v => v ? `<button class="c-btn sm" type="button" data-copy="${esc(v)}">Copy</button>` : "";
  const bindCopy = root => $$("[data-copy]", root).forEach(b => b.addEventListener("click", async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast("Copied"); } catch (e) { toast("Select and copy it by hand"); } }));

  C.views.telegram = {
    title: "Telegram",
    async render(page, r, alive) {
      const v = await API.call("tgView"); if (!alive()) return;
      const tab = (r && r.params && r.params.tab) || "campaigns", c = v.cfg, t = v.total;
      const tabs = [["campaigns", "Campaigns & links"], ["people", "People · " + v.people.length], ["messages", "Messages"], ["broadcast", "Broadcast"]];
      const notReady = !c.bot_username || !c.channel_id;
      page.innerHTML = `<div style="display:grid;gap:16px;max-width:1180px">
        ${notReady ? `<div class="c-card" style="border-color:var(--warn)"><b>Connect the bot first.</b> An admin adds the bot token and the channel in <a href="${C.href("tgsettings")}">Settings › Telegram</a>.</div>` : ""}
        <div class="c-card"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center"><div><h3 style="margin:0">${esc(c.channel_title || c.channel || "Channel")} ${c.bot_username ? `<span class="muted" style="font-weight:400">· bot @${esc(c.bot_username)}</span>` : ""}</h3>
          <div class="muted" style="font-size:13px">People reachable by the bot: <b>${t.reachable}</b> (pressed Start, not stopped or blocked). Follow-ups ${c.followups ? "on" : "off"}${v.quiet_now ? " · quiet hours now (nothing is sent)" : ""}.</div></div>
          ${v.can_edit && !notReady ? '<button class="c-btn" id="tgPin" type="button">Post & pin the "Start the bot" message</button>' : ""}</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin-top:12px">${[["Joined (request)", t.joined], ["Pressed Start", t.started], ["Opened link", t.clicked], ["Registered", t.registered], ["ID approved", t.kyc], ["Deposited", t.funded]].map(([l, n], i, a) => `<div style="border:1px solid var(--line);border-radius:10px;padding:10px"><div class="muted" style="font-size:12px">${l}</div><b style="font-size:22px">${n}</b>${i ? `<span class="muted" style="font-size:12px"> · ${pct(n, a[i - 1][1])}</span>` : ""}</div>`).join("")}</div></div>
        <div class="c-seg">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${esc(l)}</button>`).join("")}</div>
        <div id="tgBody"></div></div>`;
      $$("[data-tab]", page).forEach(b => b.addEventListener("click", () => C.go("telegram", { tab: b.dataset.tab })));
      const pin = $("#tgPin", page); if (pin) pin.addEventListener("click", async () => { if (!(await confirmBox("Post and pin in the channel?", "The 'Pinned channel post' message (Messages tab) goes to the channel with a button into the bot, and is pinned without a notification.", "Post & pin"))) return; try { await API.call("tgPin"); toast("Posted and pinned"); } catch (e) { toast(e.message); } });
      const body = $("#tgBody", page);

      if (tab === "campaigns") {
        body.innerHTML = `<div class="c-card"><h3>Campaign links</h3><p class="muted" style="font-size:13px">Use one link per ad campaign. It is a <b>request to join</b> link: the bot welcomes the person at once, then lets them in. Leads from it carry <span class="mono">utm_source=telegram</span> and the campaign name, so they also show in Marketing overview and Campaigns &amp; spend.</p>
          ${v.can_edit && !notReady ? `<form id="tgNew" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin:10px 0">${C.field("Campaign name", '<input class="c-in" name="name" placeholder="e.g. TG Ads India Dec" required style="min-width:240px">')}${C.field("Partner code (optional)", '<input class="c-in mono" name="ib" placeholder="e.g. X6XKFFE" style="width:150px">')}<button class="c-btn pri" type="submit">Create link</button></form>` : ""}
          <div class="c-scroll"><table class="c-table"><thead><tr><th>Campaign</th><th>Link for the ad</th><th class="r">Joined</th><th class="r">Start</th><th class="r">Opened</th><th class="r">Registered</th><th class="r">ID ok</th><th class="r">Deposited</th><th></th></tr></thead><tbody>
          ${v.campaigns.map(cp => `<tr><td><b>${esc(cp.name)}</b><small class="mono">${esc(cp.slug)}${cp.ib ? " · partner " + esc(cp.ib) : ""}</small></td>
            <td>${cp.invite_link ? `<span class="mono" style="font-size:12.5px">${esc(cp.invite_link)}</span> ${copyBtn(cp.invite_link)}` : `<span class="muted">${cp.slug === "channel" ? "public channel / pinned post" : cp.slug === "direct" ? "bot opened directly" : "–"}</span>`}${cp.bot_link ? `<small>Bot link: <span class="mono">${esc(cp.bot_link)}</span> ${copyBtn(cp.bot_link)}</small>` : ""}</td>
            <td class="num">${cp.joined}</td><td class="num">${cp.started}</td><td class="num">${cp.clicked}</td><td class="num">${cp.registered}</td><td class="num">${cp.kyc}</td><td class="num"><b>${cp.funded}</b></td>
            <td>${cp.id && v.can_edit ? `<button class="c-btn sm" data-revoke="${esc(cp.id)}" type="button">Stop link</button>` : ""}</td></tr>`).join("") || '<tr><td colspan="9" class="muted">No campaigns yet.</td></tr>'}</tbody></table></div></div>`;
        bindCopy(body);
        const f = $("#tgNew", body); if (f) f.addEventListener("submit", async ev => { ev.preventDefault(); const d = Object.fromEntries(new FormData(f)); try { await API.call("tgCampaignCreate", d); toast("Link created: use it in the ad"); C.render(); } catch (e) { toast(e.message); } });
        $$("[data-revoke]", body).forEach(b => b.addEventListener("click", async () => { if (!(await confirmBox("Stop this link?", "People can no longer join through it. Ads using it stop working.", "Stop link"))) return; try { await API.call("tgCampaignRevoke", b.dataset.revoke); C.render(); } catch (e) { toast(e.message); } }));
      }

      if (tab === "people") {
        body.innerHTML = `<div class="c-card"><div class="c-scroll"><table class="c-table"><thead><tr><th>Person</th><th>Campaign</th><th>Where they are</th><th>Joined / Start</th><th>Lead</th><th class="r">Follow-ups</th><th>Last message to us</th></tr></thead><tbody>
          ${v.people.map(p => { const [l, col] = STAGE[p.stage] || [p.stage, "#5A6782"]; return `<tr><td><b>${esc(p.name || "–")}</b><small>${p.username ? "@" + esc(p.username) : ""}${p.phone ? " · " + esc(p.phone) : ""}</small></td><td class="mono" style="font-size:12.5px">${esc(p.campaign)}</td>
            <td><span class="c-pill plain" style="--c:${col}">${esc(l)}</span>${p.stopped ? ' <span class="c-pill plain" style="--c:var(--muted)">Stopped</span>' : ""}${p.blocked ? ' <span class="c-pill plain" style="--c:var(--down)">Blocked the bot</span>' : ""}</td>
            <td style="font-size:12.5px">${dt(p.joined_at)}<small>${p.started_at ? "Start " + dt(p.started_at) : "no Start yet"}</small></td><td>${p.lead ? `<a href="${C.href("lead/" + p.lead.id)}">${esc(p.lead.reference)}</a><small>${esc(p.lead.name)}</small>` : '<span class="muted">–</span>'}</td>
            <td class="num">${p.followups}</td><td style="font-size:12.5px;max-width:260px">${esc(p.last_text || "")}</td></tr>`; }).join("") || '<tr><td colspan="7" class="muted">Nobody yet. People appear when they join through a campaign link or press Start in the bot.</td></tr>'}</tbody></table></div>
          <p class="muted" style="font-size:12.5px;margin-top:8px">Telegram doesn't let bots see channel subscribers who joined without a request or never pressed Start, so they aren't listed. The pinned post brings them into the bot.</p></div>`;
      }

      if (tab === "messages") {
        body.innerHTML = `<form id="tgMsgs" class="c-card" style="display:grid;gap:14px"><h3 style="margin:0">Messages the bot sends</h3>
          <div class="muted" style="font-size:13px">Use <span class="mono">{first_name}</span> for the person's name. Keep the bonus terms line. Follow-ups: at most ${esc(c.max_followups)} per person, never two within 2 hours, never in quiet hours (${esc(c.quiet_from)}:00–${esc(c.quiet_to)}:00 company time), never after /stop or after they deposit.</div>
          <label class="c-switch"><input type="checkbox" name="followups" ${c.followups ? "checked" : ""} ${v.can_edit ? "" : "disabled"}><span>Send the follow-ups (reminders, ID nudge, deposit help)</span></label>
          ${v.messages.map(m => `<div style="border:1px solid var(--line);border-radius:10px;padding:12px;display:grid;gap:6px"><div><b>${esc(MSG_LABEL[m.key][0])}</b> <span class="muted" style="font-size:12.5px">${esc(MSG_LABEL[m.key][1])}</span></div>
            <textarea class="c-in" name="m_${m.key}" rows="${Math.min(8, m.text.split("\n").length + 1)}" ${v.can_edit ? "" : "readonly"}>${esc(m.text)}</textarea>${m.button ? `<div class="muted" style="font-size:12.5px">Button: <b>${esc(m.button)}</b></div>` : ""}</div>`).join("")}
          ${v.can_edit ? '<div><button class="c-btn pri" type="submit">Save messages</button></div>' : ""}</form>`;
        const f = $("#tgMsgs", body); f.addEventListener("submit", async ev => { ev.preventDefault(); const msgs = {}; v.messages.forEach(m => msgs[m.key] = f.querySelector(`[name=m_${m.key}]`).value);
          try { await API.call("saveTgSettings", { msgs, followups: f.querySelector("[name=followups]").checked }); toast("Saved"); } catch (e) { toast(e.message); } });
      }

      if (tab === "broadcast") {
        const SEG = { all: "Everyone who pressed Start", not_registered: "Started, not registered yet", no_kyc: "Registered, ID not approved", no_deposit: "ID approved, no deposit yet", funded: "Deposited" };
        body.innerHTML = `<form id="tgB" class="c-card" style="display:grid;gap:12px;max-width:720px"><h3 style="margin:0">Broadcast to bot subscribers</h3>
          <p class="muted" style="font-size:13px">Only people who pressed Start and didn't stop or block the bot. For everyone in the channel, post in the channel itself.</p>
          <div class="c-grid">${C.field("Who", `<select class="c-in" name="segment">${Object.entries(SEG).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select>`)}${C.field("Campaign", `<select class="c-in" name="campaign"><option value="">All campaigns</option>${v.campaigns.map(cp => `<option value="${esc(cp.slug)}">${esc(cp.name)}</option>`).join("")}</select>`)}</div>
          ${C.field("Message", '<textarea class="c-in" name="text" rows="5" placeholder="Hi {first_name}, …"></textarea>')}
          ${C.field("Button", '<select class="c-in" name="button"><option value="account">Open my account (their own link)</option><option value="portal">Open client area</option><option value="">No button</option></select>')}
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="c-btn" type="button" id="tgPrev">Count people</button><button class="c-btn pri" type="submit" ${v.can_edit ? "" : "disabled"}>Send</button><span id="tgOut" class="muted"></span></div></form>`;
        const f = $("#tgB", body), d = () => Object.fromEntries(new FormData(f));
        $("#tgPrev", body).addEventListener("click", async () => { try { const r = await API.call("tgBroadcast", Object.assign(d(), { preview: true })); $("#tgOut", body).textContent = `${r.count} people · ${r.segment}`; } catch (e) { toast(e.message); } });
        f.addEventListener("submit", async ev => { ev.preventDefault(); try { const p = await API.call("tgBroadcast", Object.assign(d(), { preview: true }));
          if (!(await confirmBox(`Send to ${p.count} people?`, "It goes out now, about 20 messages a second. It can't be taken back.", "Send"))) return;
          const r = await API.call("tgBroadcast", d()); toast(`Sending to ${r.count} people`); f.reset(); } catch (e) { toast(e.message); } });
      }
    },
  };

  C.views.tgsettings = {
    title: "Telegram",
    async render(page, r, alive) {
      page.innerHTML = '<p class="muted">Checking the bot with Telegram…</p>';
      let s; try { s = await API.call("tgStatus"); } catch (e) { page.innerHTML = `<p>${esc(e.message)}</p>`; return; } if (!alive()) return;
      page.innerHTML = `<div style="display:grid;gap:16px;max-width:900px">
        <section class="c-card"><h3>Bot <span class="c-pill" style="--c:${s.connected ? "var(--up)" : "var(--warn)"}">${s.connected ? "Connected" + (s.bot ? " · @" + esc(s.bot.username) : "") + " · token ····" + esc(s.last4) + (s.from === "env" ? " (server environment)" : "") : "Not connected"}</span></h3>
          <p class="muted" style="font-size:13px">In Telegram open <b>@BotFather</b> → /mybots → your bot → <b>API Token</b> → copy it, then paste it here. It is stored encrypted and never shown again. Nobody else needs it.</p>
          ${s.from === "env" ? "" : `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="c-btn ${s.connected ? "" : "pri"}" type="button" id="tgTok">${s.connected ? "Replace token" : "Add bot token"}</button>${s.connected ? '<button class="c-btn" type="button" id="tgRe">Reconnect</button><button class="c-btn" type="button" id="tgDel">Remove token</button>' : ""}</div>`}
          ${s.warning ? `<div class="c-banner" style="margin-top:10px">${esc(s.warning)}</div>` : ""}</section>
        <section class="c-card"><h3>Channel</h3><form id="tgCh" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">${C.field("Channel @username or link", `<input class="c-in" name="channel" value="${esc(s.channel)}" placeholder="@abselglobal" style="min-width:260px">`)}<button class="c-btn" type="submit">Save channel</button></form>
          <p class="muted" style="font-size:13px;margin-top:8px">In the channel: Administrators → add the bot → turn on <b>Add Subscribers</b> (needed for campaign links and join requests) and <b>Post messages</b> (for the pinned post). Leave <b>Add New Admins</b> off.</p></section>
        <section class="c-card"><h3>Check</h3>${s.checks.length ? s.checks.map(c => `<div style="display:flex;gap:8px;align-items:flex-start;padding:4px 0"><span class="c-pill plain" style="--c:${c.ok ? "var(--up)" : "var(--down)"}">${c.ok ? "OK" : "Fix"}</span><span>${esc(c.label)}${c.detail ? `<small class="muted" style="display:block">${esc(c.detail)}</small>` : ""}</span></div>`).join("") : '<p class="muted">Add the token to run the check.</p>'}
          <p style="margin-top:10px"><a href="${C.href("telegram")}">Marketing › Telegram</a>: campaign links, people, messages and broadcasts.</p></section></div>`;
      const tok = $("#tgTok", page); if (tok) tok.addEventListener("click", () => C.modal({ title: "Telegram bot token", submit: "Save token", body: `<p class="muted" style="font-size:13px">@BotFather → /mybots → your bot → API Token. Paste the whole token (numbers, a colon, then letters).</p>${C.field("Bot token", '<input class="c-in mono" name="token" type="password" autocomplete="off" spellcheck="false" required>')}`,
        onSubmit: async v => { const r2 = await API.call("saveTgToken", v.token); toast(r2.warning ? "Saved. " + r2.warning : "Bot connected"); C.render(); } }));
      const re = $("#tgRe", page); if (re) re.addEventListener("click", async () => { try { await API.call("tgReconnect"); toast("Reconnected"); C.render(); } catch (e) { toast(e.message); } });
      const del = $("#tgDel", page); if (del) del.addEventListener("click", async () => { if (!(await confirmBox("Remove the bot token?", "The bot stops answering, welcoming and sending follow-ups until a token is added again.", "Remove token"))) return; try { await API.call("removeTgToken"); C.render(); } catch (e) { toast(e.message); } });
      $("#tgCh", page).addEventListener("submit", async ev => { ev.preventDefault(); try { await API.call("saveTgChannel", new FormData(ev.target).get("channel")); toast("Channel saved"); C.render(); } catch (e) { toast(e.message); } });
    },
  };
})();
