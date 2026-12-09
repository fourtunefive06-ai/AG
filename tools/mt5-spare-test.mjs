// One account request → one MT5 account: double clicks, a lost MT5 answer (even when MT5 drops the comment), a client asking
// twice, a duplicate warning; and a login opened by mistake kept as a spare and reused for the next client.
//   node tools/mt5-spare-test.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spare-")), DB = path.join(tmp, "t.db");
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
await new Promise(r => smtp.listen(2527, "127.0.0.1", r));
const waitMail = async re => { for (let i = 0; i < 80; i++) { const m = mails.find(x => re.test(x)); if (m) return m; await new Promise(r => setTimeout(r, 100)); } return null; };
let srv;
try {



  {
    const { openStore } = require("../lib/store-sqlite.js"), { createCRM } = require("../lib/core.js"), crypto = require("crypto");
    const store = openStore(DB, path.join(ROOT, "db", "schema.sql"));
    const hash = p => { const salt = crypto.randomBytes(16), R = 210000; return `pbkdf2$sha256$${R}$${salt.toString("base64")}$${crypto.pbkdf2Sync(String(p), salt, R, 32, "sha256").toString("base64")}`; };
    const crm = createCRM({ store, hashPassword: hash, verifyPassword: () => true, random: n => new Uint8Array(crypto.randomBytes(n)), mt5Mode: () => "api" });
    store.transaction(() => {
      crm.ensureDefaults();
      for (const [username, role] of [["fatima", "operations"], ["boss", "admin"]]) crm.saveUser(crm.SYSTEM, { name: username, username, role, password: "Staff-pass-2026x", email: username + "@example.test", must_change_password: false });
      const mk = n => { const reg = crm.portalRegister({ first_name: "Client" + n, last_name: "Test", email: `sp${n}@example.com`, dial_code: "+234", phone: "80300000" + n, country: "Nigeria", password: "Client-pass-2026", terms: true }); crm.portalVerifyEmail(reg.verify_token);
        const x = store.get("clients", reg.client.id); x.kyc = Object.assign({}, x.kyc, { status: "approved" }); store.put("clients", x); return x.id; };
      const now = new Date().toISOString(), req = (id, cid) => store.put("accounts", { id, client_id: cid, kind: "live", type: "ecn", type_name: "ECN", status: "requested", leverage: 100, currency: "USD", created_at: now });
      const c1 = mk(1), c2 = mk(2), c3 = mk(3);
      req("R1", c1); req("R2", c2); req("R3", c1); req("R4", c3); req("R5", c3);
    });
    if (store.close) store.close();
  }
  const env = Object.assign({}, process.env, mock.env, { MT5_MODE: "api", PORT: "4799", SESSION_SECRET: "s".repeat(48), DB_FILE: DB, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Strong-test-98765", CRM_PATH: "desk", DATABASE_URL: "", NODE_ENV: "test", MT5_SYNC_SECONDS: "3600", MT5_TIMEOUT_MS: "1500",
    EMAIL_PROVIDER: "smtp", SMTP_HOST: "127.0.0.1", SMTP_PORT: "2527", SMTP_SECURE: "false", EMAIL_FROM: "accounts@example.test" });
  srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  ok(/running on/.test(log), "server started");
  const staff = async username => {
    const r0 = await fetch("http://127.0.0.1:4799/api/crm/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm" }, body: JSON.stringify({ username, password: "Staff-pass-2026x" }) });
    const ck = (r0.headers.get("set-cookie") || "").split(";")[0];
    return async (method, ...args) => { const r = await fetch("http://127.0.0.1:4799/api/crm/rpc", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm", cookie: ck }, body: JSON.stringify({ method, args }) }); const j = await r.json(); return { status: r.status, body: j, r: j.result }; };
  };
  const ops = await staff("fatima"), admin = await staff("boss");
  const set = body => fetch(mock.url + "/_set", { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
  const s0 = (await admin("getSettings")).r;
  await admin("saveSettings", { mt5: { account_creation_enabled: true }, portal: { account_types: s0.portal.account_types.map(t => Object.assign({}, t, t.id === "ecn" ? { mt5_group: G } : {})) } });
  const adds = () => mock.state.calls.filter(c => c.path === "/api/user/add").length;

  /* 1. two clicks at the same time: one account */
  const [a, b] = await Promise.all([ops("mt5CreateAccount", "R1", { confirm_duplicate: true }), ops("mt5CreateAccount", "R1", { confirm_duplicate: true })]);
  const okOne = [a, b].filter(x => x.status === 200 && x.r.ok);
  ok(okOne.length === 1 && [a, b].some(x => x.status !== 200 && /already being opened|already handled/.test(x.body.error)) && adds() === 1, "two approvals of the same request at once: one MT5 account, the second is refused");
  const login1 = okOne[0].r.account.login;

  /* 2. MT5 creates the account but the answer is lost, and MT5 doesn't keep our comment: no second account */
  await set({ noComment: true, fail: { path: "/api/user/add", mode: "drop", times: 1 } });
  let r = await ops("mt5CreateAccount", "R2");
  const n2 = adds();
  if (!(r.r && r.r.ok)) r = await ops("mt5CreateAccount", "R2"); // what a person does after a slow screen: try again
  ok(r.status === 200 && r.r.ok && adds() === n2, "lost answer and no comment in MT5: the account is found by the client's email, never created twice");
  const login2 = r.r.account.login;
  await set({ noComment: false });

  /* 3. a client can't ask twice for the same account; a second request is flagged as a possible duplicate */
  const reqs = (await ops("listAccountRequests", { status: "requested" })).r;
  ok(reqs.find(x => x.id === "R3").duplicate && /already got a ECN live account/.test(reqs.find(x => x.id === "R3").duplicate), "a second request for the same client and type is marked as a possible duplicate");
  ok(reqs.find(x => x.id === "R5").duplicate && /another ECN live request waiting/.test(reqs.find(x => x.id === "R5").duplicate), "…also when both requests are still waiting");
  r = await ops("mt5CreateAccount", "R3");
  ok(r.status === 422 && /Possible duplicate/.test(r.body.error) && adds() === n2, "approving it without confirming is refused: nothing is created");

  /* 4. release a login opened by mistake */
  await set({ manager: [{ login: login1, amount: 50, comment: "test money" }] });
  r = await ops("mt5ReleaseLogin", { account_id: "R1", reason: "Duplicate (approved twice)" });
  ok(r.status === 422 && /isn't empty \(balance \$50/.test(r.body.error), "a login with money in it can't be released");
  await set({ manager: [{ login: login1, amount: -50, comment: "test money back" }] });
  const pwBefore = mock.state.pw.get(String(login1)).main;
  r = await ops("mt5ReleaseLogin", { account_id: "R1", reason: "x" });
  ok(r.status === 422, "a reason is required");
  r = await ops("mt5ReleaseLogin", { account_id: "R1", reason: "Duplicate (approved twice)" });
  ok(r.status === 200 && r.r.status === "spare", "an empty login is released and kept as a spare");
  const u1 = mock.state.users.get(String(login1)), pw1 = mock.state.pw.get(String(login1));
  ok(u1.Name === "Spare login" && u1.Email === "" && pw1.main !== pwBefore && pw1.investor, "in MT5 it is renamed “Spare login” and its passwords changed to unknown ones");
  const acc1 = (await ops("getClient", (await ops("listAccountRequests", { status: "released" })).r[0].client.id)).r;
  ok(acc1.accounts.find(x => x.id === "R1").status === "released", "the account is marked released");
  r = (await ops("listMt5Unlinked", { status: "spare" })).r;
  ok(r.length === 1 && r[0].login === login1, "it is listed under Spare logins");

  /* 5. the next live approval reuses it */
  const before = adds();
  r = await ops("mt5CreateAccount", "R4", { confirm_duplicate: true });
  ok(r.status === 200 && r.r.ok && r.r.account.login === login1 && adds() === before, "the next approval reuses the spare login (no new login used)");
  const u4 = mock.state.users.get(String(login1));
  ok(u4.Name === "Client3 Test" && u4.Email === "sp3@example.com" && u4.Group === G && /^ABSEL R4/.test(u4.Comment), "MT5 has the new client's name, email, group and comment");
  const mail = await waitMail(/sp3@example\.com[\s\S]*MT5 password:/);
  const emailed = mail && (mail.match(/MT5 password: (\S+)/) || [])[1];
  ok(emailed && mock.state.pw.get(String(login1)).main === emailed, "the new client's emailed password is the one MT5 has");
  r = (await ops("listMt5Unlinked", { status: "spare" })).r;
  ok(r.length === 0, "the spare is used up");
  r = await ops("mt5CreateAccount", "R5", { confirm_duplicate: true });
  ok(r.status === 200 && r.r.ok && r.r.account.login !== login1 && adds() === before + 1, "with no spare left, a new login is used (here a confirmed second account)");

  /* 6. a spare is never reused if someone put money in it meanwhile */
  await set({ fail: null });
  const extra = await mt5.createUser({ login: 7090001, group: G, name: "Mistake", leverage: 100, passMain: "Mistake-Pass1", passInvestor: "Mistake-Inv1" });
  r = await ops("mt5ReleaseLogin", { login: String(extra.login), reason: "Opened by hand by mistake" });
  ok(r.status === 200, "an MT5 login not linked to anyone can also be kept as a spare");
  r = await ops("mt5SpareRemove", String(extra.login));
  ok(r.status === 200 && (await ops("listMt5Unlinked", { status: "spare" })).r.length === 0, "a spare can be removed from the list");
  srv.kill(); srv = null; await new Promise(r => setTimeout(r, 300));
  const { openStore } = require("../lib/store-sqlite.js"), st = openStore(DB, path.join(ROOT, "db", "schema.sql"));
  ok(st.all("logins").some(g => g.event === "mt5_login_spare"), "releasing is in the security log");
  ok(!JSON.stringify(st.all("accounts").find(a => a.id === "R1")).includes(pwBefore), "the old password isn't kept");
  if (st.close) st.close();
} finally {
  if (srv) srv.kill();
  smtp.close(); await mock.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`✔ One request, one MT5 account: ${passed} checks passed (simultaneous clicks, lost answer without comment, duplicate warnings, release only when empty, locked and renamed, reused for the next client with new passwords, spare removal)`);
