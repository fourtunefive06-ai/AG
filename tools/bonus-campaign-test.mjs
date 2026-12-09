// Joining bonus campaigns: new live MT5 accounts become eligible, an approver credits them in MT5 (credit, no email code),
// and credit shows in the back office after the sync. Real server over HTTP, MT5 stand-in, throwaway SQLite database.
//   node tools/bonus-campaign-test.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jbonus-")), DB = path.join(tmp, "t.db");
const acc = l => mock.state.accounts.get(String(l)) || {};
const moneyCalls = () => mock.state.calls.filter(c => c.path === "/api/trade/balance");
let srv;
try {

  const logins = []; for (const n of [1, 2, 3, 4, 5]) logins.push(String((await mt5.createUser({ group: G, name: "Client " + n, leverage: 100, passMain: "Start-Pass" + n, passInvestor: "Invest-Pass" + n })).login));
  {
    const { openStore } = require("../lib/store-sqlite.js"), { createCRM } = require("../lib/core.js"), crypto = require("crypto");
    const store = openStore(DB, path.join(ROOT, "db", "schema.sql"));
    const hash = p => { const salt = crypto.randomBytes(16), R = 210000; return `pbkdf2$sha256$${R}$${salt.toString("base64")}$${crypto.pbkdf2Sync(String(p), salt, R, 32, "sha256").toString("base64")}`; };
    const crm = createCRM({ store, hashPassword: hash, verifyPassword: () => true, random: n => new Uint8Array(crypto.randomBytes(n)), mt5Mode: () => "api" });
    store.transaction(() => {
      crm.ensureDefaults();
      for (const [username, role] of [["fatima", "operations"], ["boss", "admin"], ["mia", "marketing_manager"], ["max", "marketing"], ["dana", "agent"]]) crm.saveUser(crm.SYSTEM, { name: username, username, role, password: "Staff-pass-2026x", email: username + "@example.test", must_change_password: false });
      const mk = (n, kyc) => { const reg = crm.portalRegister({ first_name: "Client", last_name: "N" + n, email: `c${n}@example.com`, dial_code: "+234", phone: "80100000" + n, country: "Nigeria", password: "Client-pass-2026", terms: true }); crm.portalVerifyEmail(reg.verify_token);
        const x = store.get("clients", reg.client.id); x.kyc = Object.assign({}, x.kyc, { status: kyc ? "approved" : "pending" }); store.put("clients", x); return x.id; };
      const c1 = mk(1, true), c2 = mk(2, true), c3 = mk(3, false), c4 = mk(4, true);
      const now = new Date().toISOString(), req = (id, cid, kind = "live") => store.put("accounts", { id, client_id: cid, kind, type: "ecn", type_name: "ECN", status: "requested", leverage: 100, currency: "USD", created_at: now });
      req("R1", c1); req("R2", c2); req("R3", c3); req("R4", c1); req("RD", c4, "demo");
      // opened before the campaign existed: found by "Find eligible accounts"
      store.put("accounts", { id: "OLD", client_id: c4, kind: "live", type: "ecn", type_name: "ECN", status: "open", login: logins[4], leverage: 100, currency: "USD", created_at: now, opened_at: now });
    });
    if (store.close) store.close();
  }
  const env = Object.assign({}, process.env, mock.env, { MT5_MODE: "api", PORT: "4797", SESSION_SECRET: "s".repeat(48), DB_FILE: DB, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Strong-test-98765", CRM_PATH: "desk", DATABASE_URL: "", NODE_ENV: "test", MT5_SYNC_SECONDS: "3600" });
  srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  ok(/running on/.test(log), "server started");
  const staff = async username => {
    const r0 = await fetch("http://127.0.0.1:4797/api/crm/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm" }, body: JSON.stringify({ username, password: "Staff-pass-2026x" }) });
    const ck = (r0.headers.get("set-cookie") || "").split(";")[0];
    return async (method, ...args) => { const r = await fetch("http://127.0.0.1:4797/api/crm/rpc", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm", cookie: ck }, body: JSON.stringify({ method, args }) }); const j = await r.json(); return { status: r.status, body: j, r: j.result }; };
  };
  const ops = await staff("fatima"), admin = await staff("boss"), mia = await staff("mia"), mkt = await staff("max"), agent = await staff("dana");

  /* ---------- campaigns ---------- */
  let r = await agent("saveBonusCampaign", { name: "Welcome", amount: 100, status: "active" });
  ok(r.status === 403, "a sales agent can't create a campaign");
  r = await mkt("saveBonusCampaign", { name: "Welcome", amount: 100, status: "active" });
  ok(r.status === 403, "a marketing executive can't either (marketing manager or admin only)");
  r = await mia("saveBonusCampaign", { name: "Welcome $100", amount: 5000, status: "active" });
  ok(r.status === 422, "the bonus is limited to $1,000");
  r = await mia("saveBonusCampaign", { name: "Welcome $100", amount: 100, status: "active", require_kyc: true, max_claims: 3 });
  ok(r.status === 200 && r.r.status === "active" && r.r.running, "the marketing manager creates an active $100 campaign");
  const camp = r.r.id;

  /* ---------- new accounts become eligible ---------- */
  for (const [id, login] of [["R1", logins[0]], ["R2", logins[1]], ["R3", logins[2]], ["R4", logins[3]]]) { r = await ops("openAccount", id, { login }); ok(r.status === 200, "account " + id + " opened"); }
  r = await ops("openAccount", "RD", { login: "7099990" });
  let cl = (await mia("listBonusClaims", { campaign_id: camp, status: "eligible" })).r;
  ok(cl.length === 3 && cl.every(o => o.amount === 100 && o.type === "credit" && /^JOINBONUS MO/.test(o.comment)), "each new live account is eligible for $100 credit (3: one per client, demo excluded)");
  ok(!cl.some(o => o.login === logins[3]), "the client's second live account gets no second bonus");
  ok(mock.state.calls.filter(c => c.path === "/api/trade/balance").length === 0, "nothing is credited before approval");
  r = await ops("scanBonusCampaign", camp);
  ok(r.r.added === 0 && r.r.campaign.claims.total === 3, "“Find eligible accounts” respects the maximum of 3");
  await mia("saveBonusCampaign", { id: camp, name: "Welcome $100", amount: 100, status: "active", require_kyc: true, max_claims: 0 });
  r = await ops("scanBonusCampaign", camp);
  ok(r.r.added === 1, "with no maximum it finds the live account opened before the campaign");

  /* ---------- approval ---------- */
  cl = (await ops("listBonusClaims", { campaign_id: camp, status: "eligible" })).r;
  r = await ops("approveBonusClaims", cl.map(o => o.id));
  ok(r.status === 422 && /switched off/.test(r.body.error), "with MT5 money posting off, approving is refused");
  await admin("saveSettings", { mt5: { money_enabled: true } });
  r = await agent("approveBonusClaims", cl.map(o => o.id));
  ok(r.status === 403, "a sales agent can't approve");
  r = await mia("approveBonusClaims", cl.map(o => o.id));
  ok(r.status === 200 && r.r.done === 3 && r.r.skipped.length === 1 && /KYC/.test(r.r.skipped[0].why), "the marketing manager approves all at once: 3 credited, the one without approved KYC is skipped");
  const bal = l => mock.state.accounts.get(String(l)) || {};
  ok(bal(logins[0]).Credit === 100 && bal(logins[1]).Credit === 100 && bal(logins[4]).Credit === 100 && !bal(logins[2]).Credit && !(bal(logins[0]).Balance > 0), "MT5 shows $100 credit on each (credit, not balance); none for the client without KYC");
  ok(mock.state.calls.filter(c => c.path === "/api/trade/balance").every(c => c.query.type === "3" && /^JOINBONUS /.test(c.query.comment)), "sent as credit deals (type 3) with JOINBONUS comments");
  ok(!mock.state.calls.some(c => /otp/.test(c.path)) && !log.includes("code"), "no email code needed for campaign approvals");
  r = await mia("approveBonusClaims", cl.map(o => o.id));
  ok(r.r.done === 0 && mock.state.calls.filter(c => c.path === "/api/trade/balance").length === 3, "approving again never credits twice");
  const left = (await ops("listBonusClaims", { campaign_id: camp, status: "eligible" })).r;
  r = await ops("rejectBonusClaim", left[0].id, "Duplicate person");
  ok(r.status === 200 && r.r.status === "rejected", "a claim can be rejected with a reason");
  r = (await mia("listBonusCampaigns")).r.rows[0];
  ok(r.claims.credited === 3 && r.credited_amount === 300 && r.claims.rejected === 1, "the campaign shows 3 credited ($300) and 1 rejected");

  /* ---------- credit shows in the back office ---------- */
  r = await admin("mt5SyncNow");
  r = await ops("listTradingAccounts", { credit: true });
  ok(r.r.with_credit === 3 && r.r.rows.length === 3 && r.r.rows.every(a => a.credit === 100) && r.r.totals.credit === 300, "after the MT5 sync, Trading accounts shows each account's credit, which clients have it and the total");
  // tab counts are the same whichever tab is open (they used to be 0 except on the open tab)
  const t0 = (await ops("listTradingAccounts", {})).r, t1 = (await ops("listTradingAccounts", { activity: "unfunded" })).r, t2 = (await ops("listTradingAccounts", { activity: "active" })).r, t3 = (await ops("listTradingAccounts", { credit: true })).r;
  const nUnf = t0.by_activity.find(x => x.k === "unfunded").n;
  ok(nUnf > 0 && JSON.stringify(t0.by_activity) === JSON.stringify(t1.by_activity) && JSON.stringify(t0.by_activity) === JSON.stringify(t2.by_activity) && JSON.stringify(t0.by_activity) === JSON.stringify(t3.by_activity), "Trading accounts: every tab shows its real count whichever tab is open");
  ok(t1.rows.length === nUnf && t2.rows.length === 0 && t0.all_count === t0.rows.length && t0.with_credit === t2.with_credit, "…and the list under each tab matches its count");
  // balance added straight in MT5 Manager (no deposit request here) makes the account funded; credit and company bonus don't
  ok(t0.rows.every(a => a.activity === "unfunded"), "accounts with only bonus credit are still unfunded");
  await fetch(mock.url + "/_set", { method: "POST", body: JSON.stringify({ manager: [{ login: logins[0], amount: 250, comment: "Deposit by bank" }, { login: logins[1], amount: 100, comment: "BONUS B123" }] }) });
  await admin("mt5SyncNow");
  const t4 = (await ops("listTradingAccounts", {})).r, a0 = t4.rows.find(a => a.login === logins[0]), a1 = t4.rows.find(a => a.login === logins[1]);
  ok(a0.activity === "not_trading" && a0.unrecorded && a0.mt5_in === 250, "$250 added in MT5 Manager: the account counts as funded, flagged “deposit not recorded”");
  ok(t4.unrecorded >= 1 && (await ops("listTradingAccounts", { unrecorded: true })).r.rows.some(a => a.login === logins[0]), "…and the “Deposit not recorded” filter lists it");
  ok(a1.mt5_in === 0 && !a1.unrecorded, "a company BONUS balance deal isn't counted as the client's deposit (the balance still shows)");
  srv.kill(); srv = null; await new Promise(r => setTimeout(r, 300));
  const { openStore } = require("../lib/store-sqlite.js"), st = openStore(DB, path.join(ROOT, "db", "schema.sql"));
  ok(st.all("messages").filter(m => /joining bonus is on account/.test(m.subject || "")).length === 3, "each client is emailed when the bonus is credited");
  ok(st.all("logins").some(g => g.event === "bonus_campaign_saved") && st.all("logins").some(g => g.event === "bonus_claims_approved"), "campaign changes and approvals are in the security log");
  if (st.close) st.close();
} finally {
  if (srv) srv.kill();
  await mock.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`✔ Joining bonus: ${passed} checks passed (who can create and approve, new live accounts eligible once per client, max claims, find existing accounts, bulk approve → MT5 credit without email code, KYC rule, never twice, reject, credit shown in the back office)`);
