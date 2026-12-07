// Client changes their own MT5 password from the client area: the real server, signed in over HTTP, against the
// MT5 Web API stand-in (tools/mt5-mock.js) and a throwaway SQLite database. Nothing real is touched.
//   node tools/mt5-password-test.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mt5pw-")), DB = path.join(tmp, "t.db");
let srv;
try {
  /* ---------- 1. the MT5 client on its own ---------- */
  const u = await mt5.createUser({ group: G, name: "Amina Okoro", leverage: 100, email: "amina@example.com", passMain: "Start-Pass1", passInvestor: "Invest-Pass2" });
  const pwOf = l => mock.state.pw.get(String(l));
  const r1 = await mt5.changePassword(u.login, "Brand-New9", "main");
  ok(pwOf(u.login).main === "Brand-New9" && pwOf(u.login).investor === "Invest-Pass2" && r1.verified === true && r1.command === "user/change_password", "main password changed in MT5 and confirmed with the check command; investor untouched");
  await set({ pwStyle: "b" });
  const r2 = await mt5.changePassword(u.login, "Other-Name7", "main");
  ok(pwOf(u.login).main === "Other-Name7" && r2.command === "user/password/change" && r2.verified === true, "a server that names the command /api/user/password/change also works");
  await set({ pwStyle: "none" });
  await assert.rejects(mt5.changePassword(u.login, "Never-Set5"), e => e.status === 404); passed++;
  ok(pwOf(u.login).main === "Other-Name7", "a server without the command: clear failure, nothing changed");
  await set({ pwStyle: "a", noPwRight: true });
  await assert.rejects(mt5.changePassword(u.login, "No-Right55"), /Not enough permissions/); passed++;
  await set({ noPwRight: false });
  await assert.rejects(mt5.changePassword(7200001, "Outside-Range1"), e => e.range); passed++;
  await assert.rejects(mt5.changePassword(u.login, "Whatever-1", "api"), /main or investor/); passed++;
  ok(!mock.state.calls.some(c => /trade|balance|credit|deposit/i.test(c.path)), "no money or trading command was ever sent");

  /* ---------- 2. through the real server and the client area ---------- */
  // a client with an open MT5 account, prepared in the database before the server starts
  {
    const { openStore } = require("../lib/store-sqlite.js"), { createCRM } = require("../lib/core.js"), crypto = require("crypto");
    const store = openStore(DB, path.join(ROOT, "db", "schema.sql"));
    const hash = p => { const salt = crypto.randomBytes(16), R = 210000; return `pbkdf2$sha256$${R}$${salt.toString("base64")}$${crypto.pbkdf2Sync(String(p), salt, R, 32, "sha256").toString("base64")}`; }; // same format as server.js
    const crm = createCRM({ store, hashPassword: hash, verifyPassword: () => true, random: n => new Uint8Array(crypto.randomBytes(n)), mt5Mode: () => "api" });
    store.transaction(() => {
      crm.ensureDefaults();
      const reg = crm.portalRegister({ first_name: "Amina", last_name: "Okoro", email: "amina@example.com", dial_code: "+234", phone: "8012345678", country: "Nigeria", password: "Client-pass-2026", terms: true });
      crm.portalVerifyEmail(reg.verify_token);
      store.put("accounts", { id: "ACC1", client_id: reg.client.id, kind: "live", type: "ecn", type_name: "ECN", status: "open", login: String(u.login), server: "AbselMarkets-Live", leverage: 100, currency: "USD", pw_once: "Old-first-pw1", created_at: new Date().toISOString() });
    });
    if (store.close) store.close();
  }
  await set({ pwStyle: "a" });
  const env = Object.assign({}, process.env, mock.env, { MT5_MODE: "api", PORT: "4795", SESSION_SECRET: "s".repeat(48), DB_FILE: DB, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Strong-test-98765", CRM_PATH: "desk", DATABASE_URL: "", NODE_ENV: "test", MT5_SYNC_SECONDS: "3600" });
  srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  if (!/running on/.test(log)) console.error(log.slice(-1500));
  ok(/running on/.test(log), "server started");
  const base = "http://127.0.0.1:4795/api/portal/";
  let cookie = "";
  const call = async (p, body) => { const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-portal", cookie }, body: JSON.stringify(body) }); const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0]; return { status: r.status, body: await r.json() }; };
  const login = await call("login", { email: "amina@example.com", password: "Client-pass-2026" });
  ok(login.status === 200 && cookie, "client signed in to the client area");
  const me = await call("rpc", { method: "me", args: [] });
  ok(me.body.result.config.mt5_api === true, "client area knows MT5 is connected (the button shows)");
  const change = (body) => call("rpc", { method: "changeMt5Password", args: ["ACC1", body] });

  let r = await change({ current: "wrong", password: "Client-Mt5-1", confirm: "Client-Mt5-1" });
  ok(r.status === 422 && /client-area password is wrong/.test(r.body.error) && pwOf(u.login).main === "Other-Name7", "wrong client-area password: refused, MT5 untouched");
  r = await change({ current: "Client-pass-2026", password: "short1A", confirm: "short1A" });
  ok(r.status === 422 && /8 to 16/.test(r.body.error), "too short: refused before MT5");
  r = await change({ current: "Client-pass-2026", password: "nouppercase1", confirm: "nouppercase1" });
  ok(r.status === 422 && /upper- and lower-case/.test(r.body.error), "too simple: refused before MT5");
  r = await change({ current: "Client-pass-2026", password: "Client-Mt5-1", confirm: "Client-Mt5-2" });
  ok(r.status === 422 && /don't match/.test(r.body.error), "the two new passwords must match");
  const before = mock.state.calls.length;
  r = await change({ current: "Client-pass-2026", password: "Client-Mt5-1", confirm: "Client-Mt5-1" });
  ok(r.status === 200 && r.body.result.verified === true, "changed: the client is told it's confirmed by MT5");
  ok(pwOf(u.login).main === "Client-Mt5-1", "the new password is now the MT5 password (the client can log in to MT5 with it)");
  ok(mock.state.calls.slice(before).some(c => c.path === "/api/user/check_password"), "the server asked MT5 to confirm the new password");
  r = await change({ current: "Client-pass-2026", password: "Client-Mt5-9", confirm: "Client-Mt5-9" });
  ok(r.status === 422 && /Wait a minute/.test(r.body.error) && pwOf(u.login).main === "Client-Mt5-1", "a second change within a minute is refused");
  srv.kill(); await new Promise(res => srv.on("exit", res)); srv = null;

  // the record: first password removed, timeline, security email; no password stored anywhere
  const { openStore } = require("../lib/store-sqlite.js"), st = openStore(DB, path.join(ROOT, "db", "schema.sql"));
  const a = st.get("accounts", "ACC1"), all = JSON.stringify([...st.all("accounts"), ...st.all("activities"), ...st.all("messages"), ...st.all("clients")]);
  ok(a.pw_once === null && a.mt5_pw_changed_at && a.pw_changes.length === 1, "the old one-time password is cleared; the change is recorded");
  ok(st.all("activities").some(x => /Changed the MT5 password for 7\d+ in the client area \(confirmed by MT5\)/.test((x.data || {}).label || "")), "the change is in the client's timeline");
  const mail = st.all("messages").find(m => m.subject === "Your MT5 password was changed");
  ok(mail && mail.category === "transactional" && mail.to === "amina@example.com" && /If it wasn't you/.test(mail.body), "a security email goes to the client");
  ok(!all.includes("Client-Mt5-1"), "the new MT5 password is not stored or logged by our system");
  ok(!/Client-Mt5-1/.test(log), "and not written to the server log");
  if (st.close) st.close();
} finally {
  if (srv) srv.kill();
  await mock.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`✔ Client MT5 password change: ${passed} checks passed (changed in MT5 and confirmed, both command names, refusals, no money commands, record + security email, password never stored)`);
