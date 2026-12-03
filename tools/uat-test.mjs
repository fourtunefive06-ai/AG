// UAT safeguards: start-up checks, banner, noindex — and no change at all when APP_ENV is not uat.
// Run: node tools/uat-test.mjs
import { createRequire } from "module";
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const require = createRequire(import.meta.url);
const uat = require("../lib/uat.js");
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let n = 0;
const ok = (c, msg) => { if (!c) { console.error("✖ " + msg); process.exit(1); } n++; };

// --- pure checks
ok(uat.isUat({ APP_ENV: "uat" }) && uat.isUat({ APP_ENV: "UAT" }) && uat.isUat({ APP_ENV: "staging" }), "APP_ENV=uat/staging is UAT");
ok(!uat.isUat({}) && !uat.isUat({ APP_ENV: "production" }), "unset/production is not UAT");
const LIVE = "postgresql://u:p@ep-live-123-pooler.eu-central-1.aws.neon.tech/neondb";
ok(uat.uatProblems({ DATABASE_URL: LIVE }).some(p => /BLOCKED_DB_HOSTS/.test(p)), "database without BLOCKED_DB_HOSTS refused");
ok(uat.uatProblems({ DATABASE_URL: LIVE, BLOCKED_DB_HOSTS: "ep-live-123.eu-central-1.aws.neon.tech" }).some(p => /blocked \(live\)/.test(p)), "pooled URL of the blocked direct host refused");
ok(uat.uatProblems({ DATABASE_URL: LIVE, BLOCKED_DB_HOSTS: "postgresql://x:y@ep-live-123-pooler.eu-central-1.aws.neon.tech/db" }).length === 1, "blocked host given as a full URL works");
ok(uat.uatProblems({ DATABASE_URL: "postgresql://u:p@ep-uat-9.eu-central-1.aws.neon.tech/db", BLOCKED_DB_HOSTS: "ep-live-123.eu-central-1.aws.neon.tech" }).length === 0, "separate UAT database allowed");
ok(uat.uatProblems({}).length === 0, "SQLite (no DATABASE_URL) allowed");
ok(uat.uatProblems({}, { cyrafaTest: false }).some(p => /Cyrafa/.test(p)), "live Cyrafa refused");
ok(uat.uatProblems({}, { b2bSandbox: false }).some(p => /B2BINPAY/.test(p)), "live B2BINPAY refused");
ok(uat.uatProblems({ MT5_MODE: "api", MT5_SERVER: "live.mt5:443" }).some(p => /MT5/.test(p)), "MT5 api without allow-list refused");
ok(uat.uatProblems({ MT5_MODE: "api", MT5_SERVER: "demo.mt5:443", UAT_MT5_SERVERS: "demo.mt5" }).length === 0, "listed demo MT5 server allowed");
ok(uat.uatProblems({ MT5_MODE: "manual", MT5_SERVER: "live.mt5:443" }).length === 0, "MT5 manual allowed");
ok(uat.injectBanner('<html><body class="x"><p>hi</p></body></html>') === '<html><body class="x">' + uat.BANNER + "<p>hi</p></body></html>", "banner after <body>");
ok(uat.injectBanner("no body") === "no body", "page without body unchanged");

// --- real server, SQLite in a temp folder
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uat-test-"));
function start(extra, port) {
  const env = Object.assign({}, process.env, { PORT: String(port), SESSION_SECRET: "x".repeat(40), DB_FILE: path.join(tmp, port + ".db"), ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Uat-test-12345", CRM_PATH: "desk", DATABASE_URL: "", APP_ENV: "" }, extra);
  for (const k of ["EMAIL_PROVIDER", "WHATSAPP_TOKEN", "B2BINPAY_API_URL", "CYRAFA_API_URL", "MT5_MODE"]) if (!(k in extra)) delete env[k];
  const p = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
  return { p, log: () => out, ready: () => new Promise((res, rej) => { const t0 = Date.now(); const iv = setInterval(() => { if (/running on/.test(out)) { clearInterval(iv); res(); } else if (p.exitCode !== null || Date.now() - t0 > 30000) { clearInterval(iv); rej(new Error(out)); } }, 100); }), exited: () => new Promise(res => p.exitCode !== null ? res(p.exitCode) : p.on("exit", res)) };
}
const get = async (port, p) => { const r = await fetch(`http://127.0.0.1:${port}${p}`); return { r, t: await r.text() }; };

const U = start({ APP_ENV: "uat" }, 4711);
try {
  await U.ready();
  ok(/UAT mode/.test(U.log()) && /\[UAT/.test(U.log()), "UAT start logged");
  for (const p of ["/", "/portal/", "/desk/"]) {
    const { r, t } = await get(4711, p);
    ok(r.status === 200 && t.includes("UAT · test system"), "banner on " + p);
    ok(/noindex/.test(r.headers.get("x-robots-tag") || ""), "noindex on " + p);
    ok(Number(r.headers.get("content-length")) === Buffer.byteLength(t), "content-length correct on " + p);
  }
  const js = await get(4711, "/portal/portal.js");
  ok(!js.t.includes("UAT · test system") && /noindex/.test(js.r.headers.get("x-robots-tag") || ""), "scripts untouched, still noindex");
  const rb = await get(4711, "/robots.txt");
  ok(rb.r.status === 200 && /Disallow: \//.test(rb.t), "robots.txt disallows all");
} finally { U.p.kill(); }

const P = start({}, 4712);
try {
  await P.ready();
  const { r, t } = await get(4712, "/");
  ok(!t.includes("UAT · test system") && !r.headers.get("x-robots-tag"), "production: no banner, no extra noindex on the website");
  ok(t === fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8"), "production: website served byte for byte");
  ok((await get(4712, "/robots.txt")).r.status === 404, "production: robots.txt unchanged (none)");
} finally { P.p.kill(); }

const B = start({ APP_ENV: "uat", B2BINPAY_API_URL: "https://sv.v3.api.b2binpay.com" }, 4713);
ok(await B.exited() === 1 && /UAT safety check failed/.test(B.log()) && /B2BINPAY/.test(B.log()), "UAT with live B2BINPAY refuses to start");
const D = start({ APP_ENV: "uat", DATABASE_URL: "postgresql://u:p@ep-live-1-pooler.x.aws.neon.tech/db", BLOCKED_DB_HOSTS: "ep-live-1.x.aws.neon.tech" }, 4714);
ok(await D.exited() === 1 && /blocked \(live\)/.test(D.log()), "UAT with the live database refuses to start before connecting");
ok(!/Database not ready/.test(D.log()), "no connection attempt to the blocked database");

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`✔ UAT safeguards: ${n} checks passed (start-up refuses live DB/payments/MT5, banner, noindex, production unchanged)`);
