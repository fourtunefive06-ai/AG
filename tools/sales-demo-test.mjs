// Sales demo accounts: created in MT5 from the lead page (logins 51110001–51111000), freed after N days without use
// (history deleted, passwords changed) and reused for the next person. Real server, MT5 stand-in, throwaway SQLite.
//   node tools/sales-demo-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { startMock } = require("./mt5-mock.js");
let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; };

const mock = await startMock({ from: 7000000, to: 7099999 });
const set = body => fetch(mock.url + "/_set", { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
for (const k of Object.keys(process.env)) if (k.startsWith("MT5_")) delete process.env[k];
Object.assign(process.env, mock.env, { MT5_TIMEOUT_MS: "1500" });
const mt5 = require("../lib/mt5.js");
const G = "real\\absel-global\\ecn";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sdemo-")), DB = path.join(tmp, "t.db");
const acc = l => mock.state.accounts.get(String(l)) || {};
const moneyCalls = () => mock.state.calls.filter(c => c.path === "/api/trade/balance");
// fake SMTP server: keeps every message, decoded
const net = require("net"), mails = [];
const smtp = net.createServer(sock => {
  let data = false, buf = ""; sock.write("220 fake\r\n");
  sock.on("data", d => { buf += d.toString();
    for (;;) {
      if (data) { const i = buf.indexOf("\r\n.\r\n"); if (i < 0) return; const raw = buf.slice(0, i); buf = buf.slice(i + 5); data = false;
        const dec = raw.replace(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g, (m, b) => Buffer.from(b.replace(/\r\n/g, ""), "base64").toString("utf8")); mails.push(dec); sock.write("250 ok\r\n"); continue; }
      const i = buf.indexOf("\r\n"); if (i < 0) return; const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^DATA/i.test(line)) { data = true; sock.write("354 go\r\n"); } else if (/^QUIT/i.test(line)) { sock.end("221 bye\r\n"); } else sock.write("250 ok\r\n");
    }
  });
});
await new Promise(r => smtp.listen(2528, "127.0.0.1", r));
const waitMail = async re => { for (let i = 0; i < 80; i++) { const m = mails.find(x => re.test(x)); if (m) return m; await new Promise(r => setTimeout(r, 100)); } return null; };
let srv;
try {




  const mkdb = fn => { const { openStore } = require("../lib/store-sqlite.js"), store = openStore(DB, path.join(ROOT, "db", "schema.sql")); try { store.transaction(() => fn(store)); } finally { if (store.close) store.close(); } };
  const { createCRM } = require("../lib/core.js"), crypto = require("crypto");
  mkdb(store => {
    const hash = p => { const salt = crypto.randomBytes(16), R = 210000; return `pbkdf2$sha256$${R}$${salt.toString("base64")}$${crypto.pbkdf2Sync(String(p), salt, R, 32, "sha256").toString("base64")}`; };
    const crm = createCRM({ store, hashPassword: hash, verifyPassword: () => true, random: n => new Uint8Array(crypto.randomBytes(n)), mt5Mode: () => "api" });
    crm.ensureDefaults();
    for (const [username, role] of [["dana", "agent"], ["boss", "admin"], ["fatima", "operations"]]) crm.saveUser(crm.SYSTEM, { name: username, username, role, password: "Staff-pass-2026x", email: username + "@example.test", must_change_password: false });
    const dana = store.all("users").find(u => u.username === "dana"), boss = store.all("users").find(u => u.username === "boss");
    for (const [first, ph] of [["Kwame", "241234567"], ["Sara", "501234567"], ["Ali", "551234567"], ["Noor", "561234567"]]) { const l = crm.addLead(boss, { first_name: first, last_name: "Test", email: first.toLowerCase() + "@example.com", dial_code: "+233", phone: ph, country: "Ghana" }, { owner_id: dana.id }); const L = store.get("leads", l.id); L.owner_id = dana.id; L.id0 = first; store.put("leads", L); }
  });
  const env = Object.assign({}, process.env, mock.env, { MT5_MODE: "api", PORT: "4802", SESSION_SECRET: "s".repeat(48), DB_FILE: DB, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Strong-test-98765", CRM_PATH: "desk", DATABASE_URL: "", NODE_ENV: "test", MT5_SYNC_SECONDS: "3600", MT5_TIMEOUT_MS: "1500",
    EMAIL_PROVIDER: "smtp", SMTP_HOST: "127.0.0.1", SMTP_PORT: "2528", SMTP_SECURE: "false", EMAIL_FROM: "accounts@example.test" });
  let log = "";
  const start = async () => { srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] }); log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
    for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100)); };
  const stop = async () => { srv.kill(); srv = null; await new Promise(r => setTimeout(r, 400)); };
  await start(); ok(/running on/.test(log), "server started");
  const staff = async username => {
    const r0 = await fetch("http://127.0.0.1:4802/api/crm/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm" }, body: JSON.stringify({ username, password: "Staff-pass-2026x" }) });
    const ck = (r0.headers.get("set-cookie") || "").split(";")[0];
    return async (method, ...args) => { const r = await fetch("http://127.0.0.1:4802/api/crm/rpc", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm", cookie: ck }, body: JSON.stringify({ method, args }) }); const j = await r.json(); return { status: r.status, body: j, r: j.result }; };
  };
  const set = body => fetch(mock.url + "/_set", { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
  let agent = await staff("dana"), admin = await staff("boss");
  const leads = (await agent("listLeads", { owner: "me", stage: "" })).r.rows, lid = n => leads.find(x => x.first_name === n).id;
  const DG = "demo\\absel-global\\ecn", U = l => mock.state.users.get(String(l)) || {}, A = l => mock.state.accounts.get(String(l)) || {}, D = l => mock.state.deals.filter(x => String(x.Login) === String(l));

  let r = await agent("createSalesDemo", lid("Kwame"), { name: "Kwame Test", amount: 10000 });
  ok(r.status === 422 && /No MT5 demo group/.test(r.body.error), "without a demo group set, it says what to do");
  await admin("saveSettings", { mt5: { demo_group: DG, demo_server: "AbselMarkets-Demo" } });

  // 1. create
  r = await agent("createSalesDemo", lid("Kwame"), { name: "Kwame Practice", amount: 25000, leverage: 500 });
  ok(r.status === 200 && r.r.login === "51110001" && r.r.password && r.r.server === "AbselMarkets-Demo", "an agent creates a demo from the lead page: first login of the series, password returned once");
  ok(U("51110001").Group === DG && U("51110001").Name === "Kwame Practice" && U("51110001").Leverage === 500 && A("51110001").Balance === 25000, "MT5: demo group, the chosen name, 1:500, $25,000 practice money");
  ok(mock.state.pw.get("51110001").main === r.r.password, "the password shown is the one MT5 has");
  ok(D("51110001").some(x => x.Action === 2 && x.Comment === "DEMO START"), "practice money as a DEMO START balance deal");
  let lead = (await agent("getLead", lid("Kwame"))).r.lead;
  ok(lead.demo.login === "51110001" && lead.demo.sales_demo && lead.demo.amount === 25000 && !JSON.stringify(lead).includes(r.r.password), "the lead shows the demo (never the password)");
  r = await agent("createSalesDemo", lid("Kwame"), { name: "Kwame Again", amount: 100 });
  ok(r.status === 422 && /already has demo 51110001/.test(r.body.error), "a second demo for the same lead needs “Give another one”");

  // 2. a login already used in MT5 by someone else is skipped
  await set({ users: [{ Login: 51110002, Group: DG, Name: "Somebody else", Leverage: 100 }] });
  r = await agent("createSalesDemo", lid("Sara"), { name: "Sara Test", amount: 5000 });
  ok(r.status === 200 && r.r.login === "51110003" && U("51110002").Name === "Somebody else", "a login that already exists in MT5 is skipped, never touched");

  // 3. a manager without rights on the series: clear message, no login burned
  await set({ noDemo: true });
  r = await agent("createSalesDemo", lid("Ali"), { name: "Ali Test", amount: 5000 });
  ok(r.status === 422 && /isn't allowed to create or change accounts in the demo series 51110001–51111000/.test(r.body.error), "if the MT5 manager has no rights on 51110001–51111000, it says so clearly");
  await set({ noDemo: false });
  r = await agent("createSalesDemo", lid("Ali"), { name: "Ali Test", amount: 5000 });
  ok(r.status === 200 && r.r.login === "51110004", "…and once allowed, the same login is used (none wasted)");

  // 4. trading on the demo, then 8 days without use → freed
  await set({ deals: [{ Deal: 990001, Login: 51110001, Time: Math.floor(Date.now() / 1000) - 9 * 86400, TimeMsc: (Date.now() - 9 * 864e5), Action: 0, Entry: 0, Symbol: "XAUUSD", Volume: 10000, Profit: 0 }],
    positions: [{ Position: 880001, Login: 51110001, Symbol: "EURUSD", Volume: 10000, Action: 0, PriceOpen: 1.1, Profit: 12 }] });
  await stop();
  mkdb(store => { const old = new Date(Date.now() - 8 * 864e5).toISOString(); store.all("mt5_unlinked").filter(z => z.pool === "demo" && ["51110001", "51110003"].includes(z.login)).forEach(z => { z.given_at = old; z.checked_at = null; store.put("mt5_unlinked", z); }); });
  await set({ lastAccess: { "51110003": Math.floor(Date.now() / 1000) - 3600 } }); // Sara logged in an hour ago
  await start(); agent = await staff("dana"); admin = await staff("boss");
  r = await admin("demoCheckNow");
  const row = l => r.r.rows.find(z => z.login === l);
  ok(row("51110001").status === "free" && row("51110003").status === "given", "after 8 days: the unused demo is freed, the one used an hour ago is kept");
  ok(D("51110001").length === 0 && A("51110001").Balance === 0 && !mock.state.positions.some(p => p.Login === 51110001), "freed: every deal and open position deleted, balance 0");
  ok(U("51110001").Name === "Free demo" && mock.state.pw.get("51110001").main !== lead.demo.password && mock.state.pw.get("51110001").main, "renamed “Free demo”, passwords changed so the old user can't log in");
  lead = (await agent("getLead", lid("Kwame"))).r.lead;
  ok(lead.demo.expired_at, "the lead shows the demo was freed");

  // 5. the next demo reuses the freed login, fresh
  r = await agent("createSalesDemo", lid("Noor"), { name: "Noor Practice", amount: 50000, leverage: 200 });
  ok(r.status === 200 && r.r.login === "51110001" && r.r.reused, "the next demo reuses the freed login 51110001");
  ok(U("51110001").Name === "Noor Practice" && U("51110001").Leverage === 200 && A("51110001").Balance === 50000 && D("51110001").length === 1, "fresh for Noor: new name, leverage, $50,000 and only the new DEMO START deal");
  ok(mock.state.pw.get("51110001").main === r.r.password, "Noor's password works");
  r = (await admin("listSalesDemos")).r;
  ok(r.counts.given === 3 && r.rows.find(z => z.login === "51110002").status === "taken" && r.rows.find(z => z.login === "51110001").uses === 2, "Sales demos list: 3 in use, 51110002 marked not ours, 51110001 used twice");

  // 6. "Free now" and the lock
  r = await agent("demoFreeNow", "51110004");
  ok(r.status === 403, "agents can't free a demo by hand");
  r = await admin("demoFreeNow", "51110004");
  ok(r.status === 200 && r.r.status === "free", "a manager can free one by hand");
  await stop();
  const mt = require("../lib/mt5.js");
  ok(!mt.inDemoRange("7000500") && mt.inDemoRange("51110500"), "the reset only ever applies to the demo series");
  const { openStore } = require("../lib/store-sqlite.js"), st = openStore(DB, path.join(ROOT, "db", "schema.sql"));
  ok(!JSON.stringify(st.all("leads")).includes(mock.state.pw.get("51110001").main) && !JSON.stringify(st.all("mt5_ops")).includes(mock.state.pw.get("51110001").main), "demo passwords are never stored");
  ok(st.all("activities").some(a => a.type === "demo" && /Demo account created in MT5: 51110001/.test((a.data || {}).label || "")), "the lead's timeline records each demo (the “demo given” automation then emails login and server)");
  if (st.close) st.close();
} finally {
  if (srv) srv.kill();
  smtp.close(); await mock.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`✔ Sales demos: ${passed} checks passed (create from the lead page in 51110001–51111000, chosen name and practice money, password once, logins in use skipped, clear message without manager rights, freed after N days without use with history deleted, reused fresh)`);
