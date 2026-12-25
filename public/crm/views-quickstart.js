/* Absel CRM — Marketing › Quick Start page: the one-page sign-up at abselglobal.com/start (on/off, waiting time, which
   joining bonus it offers, who gets the "customer is waiting" email, tracking IDs) and a link builder for campaigns and partners. */
(function () {
  "use strict";
  const C = window.CRM, API = C.API;
  const { esc, $, $$, toast } = C;
  const slug = v => String(v || "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  C.views.quickstart = {
    title: "Quick Start page",
    async render(page, r, alive) {
      const d = await API.call("qsSettings"); if (!alive()) return;
      const s = d.cfg, t = s.tracking || {}, base = d.site_url + "/start", edit = ["admin", "marketing_manager"].includes(C.state.user.role);
      const camp = d.campaigns.find(c => c.id === d.in_use);
      page.innerHTML = `<div style="display:grid;gap:18px;max-width:1040px">
        <section class="c-card"><h3>The page <a class="c-btn sm" href="${esc(base)}" target="_blank" rel="noopener" style="margin-left:8px">Open ${esc(base.replace(/^https?:\/\//, ""))}</a></h3>
          <p class="muted" style="font-size:13.5px;line-height:1.55">One page for ads and partner links: details → 6-digit code by email (WhatsApp when Meta approves) → account type and password → ID photo + selfie → the KYC team approves while the customer waits → the live MT5 account opens with the joining bonus. The normal sign-up and KYC are unchanged.</p>
          <p style="margin-top:8px;font-size:13.5px">Bonus offered now: ${camp ? `<b>$${esc(camp.amount)}</b> · ${esc(camp.name)}` : '<b style="color:var(--warn)">none</b> (no joining bonus campaign is running, so the page shows no bonus)'}</p></section>
        <section class="c-card"><h3>Links with tracking</h3>
          <div class="c-grid">${C.field("Source (utm_source)", `<select class="c-in" id="lSrc">${[["google", "Google Ads"], ["facebook", "Meta (Facebook / Instagram)"], ["tiktok", "TikTok"], ["youtube", "YouTube"], ["telegram", "Telegram"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["sms", "SMS"], ["influencer", "Influencer"]].map(o => `<option value="${o[0]}">${o[1]}</option>`).join("")}</select>`)}
            ${C.field("Medium (utm_medium)", `<select class="c-in" id="lMed"><option>cpc</option><option>paid_social</option><option>social</option><option>video</option><option>email</option><option>referral</option></select>`)}
            ${C.field("Campaign (utm_campaign)", `<input class="c-in" id="lCamp" placeholder="e.g. diwali-forex">`)}${C.field("Ad / creative (utm_content, optional)", `<input class="c-in" id="lCont" placeholder="e.g. gold-reel-1">`)}</div>
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><input class="c-in mono" id="lOut" readonly style="flex:1;min-width:280px"><button class="c-btn pri" id="lCopy" type="button">Copy link</button></div>
          <p class="muted" style="font-size:12.5px;margin-top:8px">Google and Meta add their click IDs (gclid, fbclid) by themselves; the page keeps them with the UTM tags for 90 days and they land on the lead.</p>
          <div style="border-top:1px solid var(--line);margin-top:14px;padding-top:12px;font-size:13.5px;line-height:1.6"><b>Partner (IB) links</b><br>
            Every partner's link now opens this page: <span class="mono">${esc(d.site_url)}/r/CODE</span> · with a channel: <span class="mono">${esc(d.site_url)}/r/CODE/telegram</span> (links already shared keep working).<br>
            Clicks are counted, the visitor sees only that partner's account types and is linked to the partner for good. Recruit links (<span class="mono">?join=partner</span>) still open the website's partner section.</div></section>
        <form id="qsF" class="c-card" novalidate style="display:grid;gap:14px"><h3>Settings</h3>
          <label class="c-switch"><input type="checkbox" name="enabled" ${s.enabled !== false ? "checked" : ""} ${edit ? "" : "disabled"}><span>Quick Start page is on</span></label>
          <div class="c-grid">${C.field("Waiting screen (seconds)", `<input class="c-in" type="number" min="20" max="300" name="wait_seconds" value="${esc(s.wait_seconds)}" ${edit ? "" : "disabled"}>`)}
            ${C.field("Joining bonus shown and approved", `<select class="c-in" name="campaign_id" ${edit ? "" : "disabled"}><option value="">Any running joining bonus campaign</option>${d.campaigns.map(c => `<option value="${esc(c.id)}" ${c.id === s.campaign_id ? "selected" : ""}>${esc(c.name)} · $${esc(c.amount)} · ${esc(c.running ? "running" : c.status)}</option>`).join("")}</select>`)}</div>
          ${C.field("Email when a customer is waiting for the ID check (comma-separated)", `<input class="c-in" name="alert_emails" value="${esc(s.alert_emails.join(", "))}" placeholder="kyc@abselglobal.com, ops@abselglobal.com" ${edit ? "" : "disabled"}>`)}
          <div><b style="font-size:13px">Numbers on the page (next to the bonus)</b><div class="c-grid" style="margin-top:6px">${[0, 1, 2].map(i => { const h = s.highlights[i] || {}; return C.field("Box " + (i + 1), `<div style="display:flex;gap:6px"><input class="c-in" name="hv${i}" value="${esc(h.v || "")}" placeholder="0.2" style="width:90px" ${edit ? "" : "disabled"}><input class="c-in" name="ht${i}" value="${esc(h.t || "")}" placeholder="Pips from, on ECN" ${edit ? "" : "disabled"}></div>`); }).join("")}</div>
            <p class="muted" style="font-size:12px;margin-top:4px">Marketing text. Spreads aren't stored in MT5 groups, so keep these in line with the website. The page shows the bonus plus the first two boxes.</p></div>
          <div><b style="font-size:13px">Tracking on this page (optional)</b><div class="c-grid" style="margin-top:6px">
            ${C.field("Google Tag Manager", `<input class="c-in mono" name="gtm" value="${esc(t.gtm)}" placeholder="GTM-XXXXXXX" ${edit ? "" : "disabled"}>`)}${C.field("Google Analytics 4", `<input class="c-in mono" name="ga4" value="${esc(t.ga4)}" placeholder="G-XXXXXXXXXX" ${edit ? "" : "disabled"}>`)}
            ${C.field("Meta pixel", `<input class="c-in mono" name="meta" value="${esc(t.meta)}" placeholder="numbers only" ${edit ? "" : "disabled"}>`)}${C.field("TikTok pixel", `<input class="c-in mono" name="tiktok" value="${esc(t.tiktok)}" placeholder="CXXXXXXXXXXXXXXX" ${edit ? "" : "disabled"}>`)}</div>
            <p class="muted" style="font-size:12px;margin-top:4px">Events sent: qs_start (Meta: Lead), qs_code_verified, qs_account_created (Meta: CompleteRegistration), qs_kyc_submitted, qs_account_opened. All go to the dataLayer for Google Tag Manager.</p></div>
          ${edit ? '<div><button class="c-btn pri" type="submit">Save Quick Start settings</button></div>' : '<p class="muted">Only an admin or the marketing manager can change these.</p>'}</form></div>`;
      const out = $("#lOut", page);
      const build = () => { const q = new URLSearchParams({ utm_source: $("#lSrc", page).value, utm_medium: $("#lMed", page).value }); const c = slug($("#lCamp", page).value), ct = slug($("#lCont", page).value); if (c) q.set("utm_campaign", c); if (ct) q.set("utm_content", ct); out.value = base + "?" + q.toString(); };
      ["#lSrc", "#lMed", "#lCamp", "#lCont"].forEach(id => { $(id, page).addEventListener("input", build); $(id, page).addEventListener("change", build); });
      $("#lSrc", page).addEventListener("change", () => { const m = { google: "cpc", facebook: "paid_social", tiktok: "paid_social", youtube: "video", email: "email", influencer: "referral" }[$("#lSrc", page).value] || "social"; $("#lMed", page).value = m; build(); });
      build();
      $("#lCopy", page).addEventListener("click", () => { if (!slug($("#lCamp", page).value)) return toast("Add a campaign name first"); navigator.clipboard.writeText(out.value).then(() => toast("Link copied"), () => { out.select(); }); });
      const f = $("#qsF", page);
      f.addEventListener("submit", async e => { e.preventDefault(); const q = n => f.elements[n];
        try { await API.call("saveQsSettings", { enabled: q("enabled").checked, wait_seconds: q("wait_seconds").value, campaign_id: q("campaign_id").value, alert_emails: q("alert_emails").value,
          highlights: [0, 1, 2].map(i => ({ v: q("hv" + i).value, t: q("ht" + i).value })), tracking: { gtm: q("gtm").value, ga4: q("ga4").value, meta: q("meta").value, tiktok: q("tiktok").value } });
          toast("Quick Start settings saved"); C.render(); } catch (err) { toast(err.message); } });
    },
  };
})();
