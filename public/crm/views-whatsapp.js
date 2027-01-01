/* Absel CRM — Settings › WhatsApp (Interakt): the API key, what may be sent (off / one-time codes only / all approved
   templates), the OTP template, and a test code. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, toast, confirmBox } = C;
  const sw = (name, on, label) => `<label class="c-switch"><input type="checkbox" name="${name}" ${on ? "checked" : ""}><span>${esc(label)}</span></label>`;
  C.views.whatsappsettings = {
    title: "WhatsApp",
    async render(page, r, alive) {
      const s = await API.call("waSettings"); if (!alive()) return;
      const k = s.key || {};
      page.innerHTML = `<form id="waF" novalidate style="display:grid;gap:18px;max-width:980px">
        <section class="c-card"><h3>Interakt connection <span class="c-pill" style="--c:${k.set ? "var(--up)" : "var(--warn)"}">${k.set ? "Connected · key ····" + esc(k.last4) + (k.from === "env" ? " (server environment)" : "") : "Not connected"}</span></h3>
          <p class="muted" style="font-size:13px;margin-bottom:10px">Copy the API key from Interakt → Settings → Developer settings. It is stored encrypted and never shown again.</p>
          ${k.from === "env" ? "" : `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="c-btn" type="button" id="waKey">${k.set ? "Replace API key" : "Add API key"}</button>${k.set ? '<button class="c-btn" type="button" id="waUnkey">Remove key</button>' : ""}</div>`}</section>
        <section class="c-card" id="waHooks"><h3>Delivery reports and failure alerts</h3>
          <p class="muted" style="font-size:13px">Interakt and the email provider can accept a message and fail to deliver it later (no approved display name, plan limit, number not on WhatsApp, bounced email). With these addresses saved in the provider, failures are marked on the message and admin + operations get an alert: bell, a red banner here and an email to admins.</p>
          <div id="waHookRows" class="muted" style="font-size:13px">Loading…</div></section>
        <section class="c-card"><h3>What WhatsApp may send</h3><div style="display:grid;gap:10px">
          ${[["off", "Off", "Nothing is sent by WhatsApp."], ["otp_only", "One-time codes only", "Only verification codes go out. Every other WhatsApp message (welcome, missed call, demo, deposit, broadcasts) is skipped and logged as skipped."], ["utility", "One-time codes + service messages (recommended now)", "Codes plus the service messages linked below (KYC approved, account opened, deposit approved…). Marketing messages, intros and broadcasts are skipped."], ["all", "All approved templates", "Automations and broadcasts send too, but only templates approved in Interakt (each WhatsApp template needs its Interakt code name)."]].map(([v, l, d]) => `<label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="radio" name="mode" value="${v}" ${s.mode === v ? "checked" : ""} style="margin-top:4px"><span><b>${l}</b><br><span class="muted" style="font-size:12.5px">${d}</span></span></label>`).join("")}</div></section>
        <section class="c-card" id="waUtil"><h3>Service messages (Utility templates)</h3><p class="muted" style="font-size:13px">Link each message to its approved Interakt template: the code name exactly as in Interakt, the language, and the values in the order of {{1}}, {{2}}, {{3}}… in the approved text. Switch it on and it goes out automatically on that event.</p><div id="waUtilRows" class="muted">Loading…</div></section>
        <section class="c-card"><h3>One-time code (OTP) template</h3><div style="display:grid;gap:12px">
          <div class="c-grid">${C.field("Template code name in Interakt", `<input class="c-in mono" name="otp_template" value="${esc(s.otp_template)}" placeholder="e.g. absel_verify_code">`)}${C.field("Language code", `<input class="c-in mono" name="otp_lang" value="${esc(s.otp_lang)}" placeholder="en">`)}</div>
          ${sw("otp_copy_button", s.otp_copy_button, "The template has a “Copy code” button")}
          ${sw("phone_otp", s.phone_otp, "Clients confirm their mobile number with a WhatsApp code (Dashboard and Profile)")}
          <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:12px">${C.field("Test: country code", '<input class="c-in" id="tDial" value="+91" style="width:80px">')}${C.field("Mobile number", '<input class="c-in" id="tPhone" inputmode="numeric" style="width:180px">')}<button class="c-btn" type="button" id="waTest">Send a test code</button><span class="muted" id="waTestOut" style="font-size:12.5px">Save first if you changed the template.</span></div></div></section>
        <section class="c-card"><h3>How to create the OTP template in Interakt</h3><div style="font-size:13.5px;line-height:1.6;display:grid;gap:6px">
          <div>Interakt → Templates → New → Category <b>Authentication</b> → Language <b>English</b> → Code name e.g. <span class="mono">absel_verify_code</span>.</div>
          <div>Body (WhatsApp writes it for Authentication templates): <span class="mono">*{{1}}* is your verification code. For your security, do not share this code.</span></div>
          <div>Tick <b>Add expiry time</b> → 10 minutes. Button: <b>Copy code</b>. No links, no logo, no marketing words. Submit, wait for <b>Approved</b>, then type the code name above.</div></div></section>
        <div><button class="c-btn pri" type="submit">Save WhatsApp settings</button></div></form>`;
      const f = $("#waF", page);
      API.call("providerHooks").then(h => { const box = $("#waHookRows", page); if (!box || !alive()) return; box.className = "";
        const row = (title, path, how) => `<div style="border:1px solid var(--line);border-radius:10px;padding:12px;margin-top:10px;display:grid;gap:8px"><b>${title}</b>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="c-in mono" readonly value="${esc(location.origin + path)}" style="flex:1;min-width:260px;font-size:12px"><button class="c-btn sm" type="button" data-copy="${esc(location.origin + path)}">Copy</button></div>
          <div style="font-size:13px;line-height:1.5">${how}</div></div>`;
        box.innerHTML = row("WhatsApp (Interakt) webhook", h.interakt, "Interakt → Settings → Developer settings → <b>Webhook URL</b>: paste this address and save. Keep the message status events on (sent, delivered, read, <b>failed</b>).")
          + row("Email (Resend) webhook", h.resend, "Resend → Webhooks → <b>Add endpoint</b>: paste this address and tick <b>email.bounced</b>, <b>email.failed</b> and <b>email.delivered</b>.")
          + '<p class="muted" style="font-size:12.5px;margin-top:8px">Keep these addresses private: anyone with one could send fake delivery reports.</p>';
        $$("[data-copy]", box).forEach(b => b.addEventListener("click", () => { navigator.clipboard.writeText(b.dataset.copy).then(() => toast("Copied"), () => toast("Select the address and copy it")); }));
      }).catch(e => { const box = $("#waHookRows", page); if (box) box.textContent = e.message; });
      // Service (utility) templates: link and switch on, one row each
      const VALS = { first_name: "first name", last_name: "last name", full_name: "full name", agent_name: "account manager", login: "MT5 login", server: "MT5 server", account_type: "account type", account: "account", amount: "amount", method: "method", reference: "reference", reason: "reason", retry_url: "retry link", login_url: "client area link", company: "company", leverage: "leverage", deposit_amount: "deposit amount" };
      const loadUtil = async () => { const box = $("#waUtilRows", page); let rows; try { rows = await API.call("waUtilityList"); } catch (e) { box.textContent = e.message; return; } if (!alive()) return;
        box.className = ""; box.innerHTML = rows.map(t => { const auto = t.automations.map(a => a.name).join(", ") || "Sent from the lead page only"; const on = t.active && !!t.wa_template_name && t.automations.some(a => a.active);
          return `<div class="waU" data-id="${esc(t.id)}" style="border:1px solid var(--line);border-radius:10px;padding:12px;margin-top:10px;display:grid;gap:8px">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>${esc(t.name.replace(/ \(WhatsApp\)$/, ""))}</b><span class="c-pill plain" style="--c:${on ? "var(--up)" : "var(--muted)"}">${on ? "On" : "Off"}</span><span class="muted" style="font-size:12px">When: ${esc(auto)}</span></div>
            <div class="c-grid">${C.field("Interakt code name", `<input class="c-in mono" name="n" value="${esc(t.wa_template_name)}" placeholder="e.g. kyc_approved">`)}${C.field("Language", `<input class="c-in mono" name="l" value="${esc(t.wa_language)}" style="width:90px">`)}${C.field("Values in order ({{1}}, {{2}}…)", `<input class="c-in mono" name="p" value="${esc(t.params.join(", "))}" placeholder="first_name, login">`)}</div>
            ${C.field("Approved text (for your reference; Interakt sends its own approved copy)", `<textarea class="c-in" name="b" rows="2">${esc(t.body)}</textarea>`)}
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><label class="c-switch"><input type="checkbox" name="o" ${on ? "checked" : ""}><span>Send automatically</span></label><button class="c-btn sm pri" type="button" data-save>Save</button><button class="c-btn sm" type="button" data-test>Send a test</button><span class="muted" style="font-size:12px">Values you can use: ${Object.keys(VALS).join(", ")}</span></div></div>`; }).join("") || "No service templates.";
        $$(".waU [data-save]", box).forEach(b => b.addEventListener("click", async () => { const row = b.closest(".waU"), q = n => row.querySelector(`[name=${n}]`);
          try { await API.call("saveWaUtility", row.dataset.id, { wa_template_name: q("n").value, wa_language: q("l").value, params: q("p").value.split(/[,\s]+/).filter(Boolean), body: q("b").value, on: q("o").checked }); toast("Saved"); loadUtil(); } catch (e) { toast(e.message); } })); };
      $("#waUtilRows", page).addEventListener("click", e => { const b = e.target.closest("[data-test]"); if (!b) return; const row = b.closest(".waU");
        C.modal({ title: "Send a test WhatsApp", body: `<p class="muted" style="font-size:13px;margin:0 0 8px">Sends this approved template once, with sample values (first name "Test", amount $100, login 12345678…). Save first if you changed it.</p><div class="c-grid">${C.field("Country code", '<input class="c-in" name="dial" value="+971" style="width:90px">')}${C.field("Mobile number", '<input class="c-in" name="phone" inputmode="numeric">')}</div>`, submit: "Send",
          onSubmit: async v => { const r = await API.call("testWaUtility", row.dataset.id, v.dial, v.phone); toast("Sent to " + r.to + " · check the phone"); } }); });
      loadUtil();
      f.addEventListener("submit", async e => { e.preventDefault();
        const q = n => f.elements[n];
        try { await API.call("saveWaSettings", { mode: (f.querySelector("[name=mode]:checked") || {}).value, otp_template: q("otp_template").value, otp_lang: q("otp_lang").value, otp_copy_button: q("otp_copy_button").checked, phone_otp: q("phone_otp").checked }); toast("WhatsApp settings saved"); C.render(); } catch (err) { toast(err.message); } });
      const kb = $("#waKey", f); if (kb) kb.addEventListener("click", () => C.modal({ title: "Interakt API key", submit: "Save key", body: `<p class="muted" style="font-size:13px">Interakt → Settings → Developer settings → copy the API key. Paste the whole key.</p>${C.field("API key", '<input class="c-in mono" name="key" type="password" autocomplete="off" spellcheck="false" required>')}`,
        onSubmit: async v => { await API.call("saveWaKey", v.key); toast("Interakt key saved"); C.render(); } }));
      const ub = $("#waUnkey", f); if (ub) ub.addEventListener("click", async () => { if (!(await confirmBox("Remove the Interakt key?", "WhatsApp stops sending until a key is added again.", "Remove key"))) return; try { await API.call("removeWaKey"); toast("Key removed"); C.render(); } catch (e) { toast(e.message); } });
      $("#waTest", f).addEventListener("click", async () => { const out = $("#waTestOut", f); out.textContent = "Sending…"; try { const r = await API.call("testWaOtp", $("#tDial", f).value, $("#tPhone", f).value); out.innerHTML = `<b style="color:var(--up)">Sent</b> · the WhatsApp should show code <span class="mono">${esc(r.code)}</span>`; } catch (e) { out.innerHTML = `<b style="color:var(--down)">${esc(e.message)}</b>`; } });
    },
  };
})();
