/* UAT (test system) safeguards. Active only when APP_ENV=uat; with APP_ENV unset or "production" nothing here changes behaviour.
   - start-up refuses settings that could touch live systems: the live database, live card or crypto payment URLs, the live MT5 server
   - every HTML page shows an orange "UAT · test system" bar
   - every response carries X-Robots-Tag: noindex, and /robots.txt disallows everything */
"use strict";

const isUat = (env = process.env) => /^(uat|staging|test)$/i.test(String(env.APP_ENV || "").trim());
const hostOf = url => { try { return new URL(String(url)).hostname.toLowerCase(); } catch (e) { return ""; } };
const list = s => String(s || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);

// Returns the problems that must stop a UAT start (empty list = OK). Pure: takes the env and the gateways' status.
function uatProblems(env = process.env, { cyrafaTest = true, b2bSandbox = true } = {}) {
  const v = k => String(env[k] || "").trim(), out = [];
  if (v("DATABASE_URL")) {
    // Neon's pooled and direct hosts differ only by "-pooler" in the first label: treat them as the same database
    const norm = h => h.replace(/^([^.]+?)-pooler\./, "$1.");
    const host = norm(hostOf(v("DATABASE_URL"))), blocked = list(v("BLOCKED_DB_HOSTS")).map(b => norm(hostOf(b.includes("://") ? b : "x://" + b) || b));
    if (!blocked.length) out.push("Set BLOCKED_DB_HOSTS to the LIVE database host (e.g. ep-xxx.aws.neon.tech) so UAT can never connect to it.");
    else if (blocked.some(b => host === b || host.endsWith("." + b))) out.push(`DATABASE_URL points at a blocked (live) database host (${host.replace(/^([^.]{6})[^.]*/, "$1…")}). Use the separate UAT database.`);
  }
  if (!cyrafaTest) out.push("CYRAFA_API_URL is a live Cyrafa URL. UAT must use the QA URL.");
  if (!b2bSandbox) out.push("B2BINPAY_API_URL is the live B2BINPAY URL. UAT must use https://v3.api-sandbox.b2binpay.com.");
  if (/^api$/i.test(v("MT5_MODE"))) {
    const allowed = list(v("UAT_MT5_SERVERS")), srv = v("MT5_SERVER").toLowerCase().replace(/:\d+$/, "");
    if (!allowed.includes(srv)) out.push("MT5_MODE=api in UAT needs the MT5 server listed in UAT_MT5_SERVERS (a demo/test server only). Use MT5_MODE=manual otherwise.");
  }
  return out;
}

// 26 px bar; the back office and client area's full-height sticky panels move down by the same amount so nothing is cut off
const BANNER = '<style>.uat-bar{position:sticky;top:0;z-index:2147483647;box-sizing:border-box;height:26px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:#F97316;color:#fff;font:600 12px/26px system-ui,-apple-system,Segoe UI,sans-serif;text-align:center;padding:0 12px;letter-spacing:.02em}'
  + '.c-rail,.c-sub,.side{top:26px!important;height:calc(100vh - 26px)!important}.c-top,.top{top:26px!important}</style>'
  + '<div class="uat-bar" role="note">UAT · test system · not for real clients or real money</div>';
// Puts the bar straight after <body …>; a page without a body tag is returned unchanged.
function injectBanner(html) { return String(html).replace(/<body\b[^>]*>/i, m => m + BANNER); }

const ROBOTS = "User-agent: *\nDisallow: /\n";

module.exports = { isUat, uatProblems, injectBanner, BANNER, ROBOTS };
