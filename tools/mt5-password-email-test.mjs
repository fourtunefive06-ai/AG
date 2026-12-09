// The MT5 password in the "account opened" email: put in only at sending (never in the message log), removed after sending,
// and switchable. Real server over HTTP, a small fake SMTP server, the MT5 stand-in and a throwaway SQLite database.
//   node tools/mt5-password-email-test.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pwmail-")), DB = path.join(tmp, "t.db");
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
await new Promise(r => smtp.listen(2526, "127.0.0.1", r));
const waitMail = async re => { for (let i = 0; i < 80; i++) { const m = mails.find(x => re.test(x)); if (m) return m; await new Promise(r => setTimeout(r, 100)); } return null; };
let srv;
try {


  const logins = [];
  {
    const { openStore } = require("../lib/store-sqlite.js"), { createCRM } = require("../lib/core.js"), crypto = require("crypto");
    const store = openStore(DB, path.join(ROOT, "db", "schema.sql"));
    const hash = p => { const salt = crypto.randomBytes(16), R = 210000; return `pbkdf2$sha256$${R}$${salt.toString("base64")}$${crypto.pbkdf2Sync(String(p), salt, R, 32, "sha256").toString("base64")}`; };
    const crm = createCRM({ store, hashPassword: hash, verifyPassword: () => true, random: n => new Uint8Array(crypto.randomBytes(n)), mt5Mode: () => "api" });
    store.transaction(() => {
      crm.ensureDefaults();
      for (const [username, role] of [["fatima", "operations"], ["boss", "admin"]]) crm.saveUser(crm.SYSTEM, { name: username, username, role, password: "Staff-pass-2026x", email: username + "@example.test", must_change_password: false });
      const mk = n => { const reg = crm.portalRegister({ first_name: "Client" + n, last_name: "Test", email: `pw${n}@example.com`, dial_code: "+234", phone: "80200000" + n, country: "Nigeria", password: "Client-pass-2026", terms: true }); crm.portalVerifyEmail(reg.verify_token);
        const x = store.get("clients", reg.client.id); x.kyc = Object.assign({}, x.kyc, { status: "approved" }); store.put("clients", x); return x.id; };
      const now = new Date().toISOString(), req = (id, cid) => store.put("accounts", { id, client_id: cid, kind: "live", type: "ecn", type_name: "ECN", status: "requested", leverage: 100, currency: "USD", created_at: now });
      req("R1", mk(1)); req("R2", mk(2)); req("R3", mk(3)); req("R4", mk(4)); req("R5", mk(5)); req("R6", mk(6));
    });
    if (store.close) store.close();
  }
  const env = Object.assign({}, process.env, mock.env, { MT5_MODE: "api", PORT: "4798", SESSION_SECRET: "s".repeat(48), DB_FILE: DB, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Strong-test-98765", CRM_PATH: "desk", DATABASE_URL: "", NODE_ENV: "test", MT5_SYNC_SECONDS: "3600",
    EMAIL_PROVIDER: "smtp", SMTP_HOST: "127.0.0.1", SMTP_PORT: "2526", SMTP_SECURE: "false", EMAIL_FROM: "accounts@example.test" });
  srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  ok(/running on/.test(log), "server started");
  const staff = async username => {
    const r0 = await fetch("http://127.0.0.1:4798/api/crm/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm" }, body: JSON.stringify({ username, password: "Staff-pass-2026x" }) });
    const ck = (r0.headers.get("set-cookie") || "").split(";")[0];
    return async (method, ...args) => { const r = await fetch("http://127.0.0.1:4798/api/crm/rpc", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm", cookie: ck }, body: JSON.stringify({ method, args }) }); const j = await r.json(); return { status: r.status, body: j, r: j.result }; };
  };
  const ops = await staff("fatima"), admin = await staff("boss");

  // 1. operations opens an account by hand with the password from MT5 Manager; MT5 checks it first
  const set = body => fetch(mock.url + "/_set", { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
  const m3 = await mt5.createUser({ login: 7050003, group: G, name: "Manual three", leverage: 100, passMain: "Manual-Pass3", passInvestor: "Invest-Pass3" });
  const m1 = await mt5.createUser({ login: 7050001, group: G, name: "Manual one", leverage: 100, passMain: "Manual-Pass1", passInvestor: "Invest-Pass1" });
  let r = await ops("openAccount", "R1", { login: String(m1.login), password: "manual-pass1" });
  ok(r.status === 422 && /isn't the main password/.test(r.body.error) && !mails.some(x => /pw1@example/.test(x)), "a mistyped password (wrong capital) is refused before anything is emailed");
  r = await ops("openAccount", "R1", { login: String(m1.login), password: "Manual-Pass1" });
  ok(r.status === 200 && !("pw_mail" in r.r), "account opened; the answer never carries the password");
  let mail = await waitMail(/pw1@example\.com/);
  ok(mail && new RegExp("MT5 login: " + m1.login).test(mail) && /MT5 password: Manual-Pass1/.test(mail), "the account-opened email has login, server and the MT5 password");
  ok(mail && /You can also see your password once in the client area/.test(mail), "…and says it can also be seen once in the client area");
  // 2. automatic creation in MT5: the generated password goes in the email
  const s0 = (await admin("getSettings")).r;
  await admin("saveSettings", { mt5: { account_creation_enabled: true }, portal: { account_types: s0.portal.account_types.map(t => Object.assign({}, t, t.id === "ecn" ? { mt5_group: G } : {})) } });
  r = await ops("mt5CreateAccount", "R2");
  ok(r.status === 200 && r.r.ok, "account created in MT5 automatically");
  mail = await waitMail(/pw2@example\.com/);
  const gen = mail && (mail.match(/MT5 password: (\S+)/) || [])[1];
  ok(r.r.account.pw_verified === true, "the first password is checked in MT5 right after creating the account");
  ok(gen && gen.length >= 8 && mock.state.pw.get(String(r.r.account.login)) && mock.state.pw.get(String(r.r.account.login)).main === gen, "the email has the generated password, the same one MT5 has");
  // 2b. MT5 didn't take the password given with the new account: found by the check, set again, and the email has the working one
  await set({ ignoreAddPw: true });
  r = await ops("mt5CreateAccount", "R4");
  ok(r.status === 200 && r.r.ok && r.r.account.pw_verified === true && r.r.account.pw_fixed === true, "MT5 ignored the first password: the check catches it and it is set again (verified)");
  mail = await waitMail(/pw4@example\.com/);
  const gen4 = mail && (mail.match(/MT5 password: (\S+)/) || [])[1];
  ok(gen4 && mock.state.pw.get(String(r.r.account.login)).main === gen4, "…so the emailed password is the one MT5 really has");
  // 2c. and if MT5 also refuses the password command: no password is emailed, operations is told
  await set({ noPwRight: true });
  r = await ops("mt5CreateAccount", "R5");
  ok(r.status === 200 && r.r.ok && r.r.account.pw_verified === false && !r.r.account.has_password, "if it can't be fixed, the account is open but no password is given");
  mail = await waitMail(/pw5@example\.com/);
  ok(mail && !/MT5 password: /.test(mail), "…and the email doesn't contain a wrong password");
  await set({ ignoreAddPw: false, noPwRight: false });
  r = await ops("mt5CreateAccount", "R6");
  ok(r.r.account.pw_verified === true && !r.r.account.pw_fixed, "normally the first password is simply confirmed in MT5");
  // 3. switched off: no password in the email
  r = await admin("saveSettings", { portal: { email_mt5_password: false } });
  ok(r.status === 200, "an admin switches it off");
  await ops("openAccount", "R3", { login: String(m3.login), password: "Manual-Pass3" });
  mail = await waitMail(/pw3@example\.com/);
  ok(mail && new RegExp("MT5 login: " + m3.login).test(mail) && !/Manual-Pass3/.test(mail) && !/MT5 password:/.test(mail), "switched off: the email has the login but no password");
  srv.kill(); srv = null; await new Promise(r => setTimeout(r, 300));
  const { openStore } = require("../lib/store-sqlite.js"), st = openStore(DB, path.join(ROOT, "db", "schema.sql"));
  const msgs = st.all("messages"), accs = st.all("accounts"), acts = JSON.stringify(st.all("activities"));
  ok(!JSON.stringify(msgs).includes("Manual-Pass1") && !JSON.stringify(msgs).includes(gen) && msgs.some(m => /MT5 password: •+ \(hidden in the log\)/.test(m.body)), "the message log only has •••••••• — never the password");
  ok(!acts.includes("Manual-Pass1") && !acts.includes(gen), "nor the timeline");
  ok(accs.every(a => !a.pw_mail), "the copy kept for the email is deleted once it's sent");
  ok(accs.find(a => a.id === "R1").pw_once === "Manual-Pass1" && accs.find(a => a.id === "R1").pw_verified === true, "the client area can still show it once (checked in MT5)");
  ok(!log.includes("Manual-Pass1") && !log.includes(gen), "the server log never has it");
  if (st.close) st.close();
} finally {
  if (srv) srv.kill();
  smtp.close(); await mock.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`✔ MT5 password email: ${passed} checks passed (first password checked in MT5 and set again if MT5 ignored it, typed password checked before opening, manual and automatic accounts, only put in at sending, not in the message log, timeline or server log, deleted after sending, switch off)`);
