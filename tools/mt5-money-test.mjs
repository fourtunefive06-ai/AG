// MT5 money (balance / credit, in / out) from the back office, and client deposits / withdrawals posted in MT5 on approval:
// the real server over HTTP, against the MT5 Web API stand-in (tools/mt5-mock.js) and a throwaway SQLite database.
//   node tools/mt5-money-test.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mt5money-")), DB = path.join(tmp, "t.db");
const acc = l => mock.state.accounts.get(String(l)) || {};
const moneyCalls = () => mock.state.calls.filter(c => c.path === "/api/trade/balance");
let srv;
try {
  /* ---------- 1. the MT5 client on its own ---------- */
  const u0 = await mt5.createUser({ group: G, name: "Solo", leverage: 100, passMain: "Start-Pass1", passInvestor: "Invest-Pass2" });
  await assert.rejects(mt5.moneyOp(u0.login, { type: "bonus", amount: 5, comment: "X 1" }), /balance or credit/); passed++;
  await assert.rejects(mt5.moneyOp(u0.login, { type: "balance", amount: 5, comment: "" }), /comment/); passed++;
  await assert.rejects(mt5.moneyOp(u0.login, { type: "balance", amount: 0, comment: "X 1" }), /non-zero/); passed++;
  await assert.rejects(mt5.moneyOp(7200001, { type: "balance", amount: 5, comment: "X 1" }), e => e.range); passed++;
  ok(moneyCalls().length === 0, "bad type, missing comment, zero amount and a login outside our range are refused before anything is sent");
  await assert.rejects(mt5.moneyOp(u0.login, { type: "balance", amount: -1, comment: "WD T1" }), /Not enough money/); passed++;
  ok(moneyCalls().at(-1).query.check_margin === "1", "money going out is sent with check_margin, so MT5 refuses it without free margin");

  const logins = []; for (const n of [1, 2, 3, 4]) logins.push(String((await mt5.createUser({ group: G, name: "Amina " + n, leverage: 100, passMain: "Start-Pass" + n, passInvestor: "Invest-Pass" + n })).login));
  {
    const { openStore } = require("../lib/store-sqlite.js"), { createCRM } = require("../lib/core.js"), crypto = require("crypto");
    const store = openStore(DB, path.join(ROOT, "db", "schema.sql"));
    const hash = p => { const salt = crypto.randomBytes(16), R = 210000; return `pbkdf2$sha256$${R}$${salt.toString("base64")}$${crypto.pbkdf2Sync(String(p), salt, R, 32, "sha256").toString("base64")}`; };
    const crm = createCRM({ store, hashPassword: hash, verifyPassword: () => true, random: n => new Uint8Array(crypto.randomBytes(n)), mt5Mode: () => "api" });
    store.transaction(() => {
      crm.ensureDefaults();
      for (const [username, role] of [["fatima", "operations"], ["boss", "admin"], ["boss2", "admin"], ["dana", "agent"]]) crm.saveUser(crm.SYSTEM, { name: username, username, role, password: "Staff-pass-2026x", email: username + "@example.test", must_change_password: false });
      const reg = crm.portalRegister({ first_name: "Amina", last_name: "Okoro", email: "amina@example.com", dial_code: "+234", phone: "8012345678", country: "Nigeria", password: "Client-pass-2026", terms: true });
      crm.portalVerifyEmail(reg.verify_token);
      logins.forEach((l, i) => store.put("accounts", { id: "ACC" + (i + 1), client_id: reg.client.id, kind: "live", type: "ecn", type_name: "ECN", status: "open", login: l, server: "AbselMarkets-Live", leverage: 100, currency: "USD", created_at: new Date().toISOString() }));
      const now = new Date().toISOString(), pay = (id, type, acc, amount, reference) => store.put("payments", { id, type, client_id: reg.client.id, account_id: acc, amount, reference, status: "pending", method: "bank", method_name: "Bank transfer", created_at: now });
      pay("P1", "deposit", "ACC3", 300, "D-AAA111"); pay("P2", "withdrawal", "ACC3", 120, "W-BBB222"); pay("P3", "withdrawal", "ACC3", 5000, "W-CCC333"); pay("P4", "deposit", "ACC4", 50, "D-DDD444");
      // IB payouts (Dec 23): to an MT5 account they are credited by the system; to a bank they are not
      const ib = (id, acc, amount, reference, method, status) => store.put("payments", { id, type: "ib_payout", client_id: reg.client.id, account_id: acc, amount, reference, status, method, method_name: method === "mt5" ? "To my MT5 account" : "Bank transfer", payout_details: method === "mt5" ? "" : "IBAN X", ib: { partner_id: "none", code: "TEST1", lines: 0 }, created_at: now });
      ib("P5", "ACC2", 40, "I-EEE555", "mt5", "pending"); ib("P6", "ACC2", 25, "I-FFF666", "mt5", "approved"); ib("P7", null, 30, "I-GGG777", "bank", "pending");
    });
    if (store.close) store.close();
  }
  const env = Object.assign({}, process.env, mock.env, { MT5_MODE: "api", PORT: "4796", SESSION_SECRET: "s".repeat(48), DB_FILE: DB, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Strong-test-98765", CRM_PATH: "desk", DATABASE_URL: "", NODE_ENV: "test", MT5_SYNC_SECONDS: "3600" });
  srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  if (!/running on/.test(log)) console.error(log.slice(-1500));
  ok(/running on/.test(log), "server started");
  const staff = async username => {
    const r0 = await fetch("http://127.0.0.1:4796/api/crm/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm" }, body: JSON.stringify({ username, password: "Staff-pass-2026x" }) });
    const ck = (r0.headers.get("set-cookie") || "").split(";")[0];
    return async (method, ...args) => { const r = await fetch("http://127.0.0.1:4796/api/crm/rpc", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm", cookie: ck }, body: JSON.stringify({ method, args }) }); const j = await r.json(); return { status: r.status, body: j, r: j.result }; };
  };
  const agent = await staff("dana"), ops = await staff("fatima"), admin = await staff("boss"), admin2 = await staff("boss2");
  const ask = (who, d) => who("mt5MoneyRequest", Object.assign({ account_id: "ACC1", type: "balance", direction: "in", amount: 100, reason: "Compensation for slippage" }, d));
  // every manual operation: request → emailed code → confirm (the test server has no email, so it hands the code back)
  const req = async (who, d) => { const r0 = await ask(who, d); if (r0.status !== 200) return r0; return who("mt5MoneyConfirmOtp", r0.r.money.id, r0.r.dev_code); };
  // balance in/out needs two different admins (Dec 23): the code, then admin approvals until it is sent
  const full = async (who, d) => { let r = await req(who, d); for (const adm of [admin, admin2]) { if (!(r.r && r.r.waiting)) break; const r2 = await adm("mt5MoneyApprove", r.r.money.id); if (r2.status === 200) r = r2; } return r; };

  /* ---------- 2. switched off by default; only an admin switches it on ---------- */
  let r = await req(ops, {});
  ok(r.status !== 200 && /switched off/.test(r.body.error) && moneyCalls().length === 1, "off by default: nothing can be posted");
  r = await ops("saveSettings", { mt5: { money_enabled: true } });
  ok(r.status === 403, "operations can't switch it on");
  r = await admin("saveSettings", { mt5: { money_enabled: true } });
  ok(r.status === 200, "an admin switches MT5 money posting on");

  /* ---------- 3. manual operations ---------- */
  r = await req(agent, {});
  ok(r.status === 403 && moneyCalls().length === 1, "a sales agent can't move money");
  r = await req(ops, { reason: "no" });
  ok(r.status === 422 && /reason/.test(r.body.error), "a reason is required");
  r = await req(ops, { amount: -5 });
  ok(r.status === 422, "the amount must be positive (direction is chosen separately)");
  // the email code
  const calls0 = moneyCalls().length;
  r = await ask(ops, { amount: 33, reason: "Code test one" });
  ok(r.status === 200 && r.r.needs_code && r.r.money.status === "awaiting_otp" && /^\d{6}$/.test(r.r.dev_code) && r.r.sent_to && !r.r.money.otp_hash && moneyCalls().length === calls0, "a manual operation first emails a 6-digit code; nothing is sent to MT5 yet and the code isn't in the answer's record");
  const c1 = r.r, wrong = c1.dev_code === "000000" ? "111111" : "000000";
  r = await admin("mt5MoneyConfirmOtp", c1.money.id, c1.dev_code);
  ok(r.status === 403 && moneyCalls().length === calls0, "only the person who entered it can enter the code");
  r = await ops("mt5MoneyConfirmOtp", c1.money.id, wrong);
  ok(r.status === 422 && /4 tries left/.test(r.body.error), "a wrong code is refused (tries counted)");
  r = await ops("mt5MoneyResendOtp", c1.money.id);
  ok(r.status === 422 && /less than a minute/.test(r.body.error), "a new code at most once a minute");
  for (let i = 0; i < 4; i++) r = await ops("mt5MoneyConfirmOtp", c1.money.id, wrong);
  ok(/cancelled/.test(r.body.error) && moneyCalls().length === calls0 && acc(logins[0]).Balance === 0, "5 wrong codes cancel it; nothing was sent");
  r = await ops("mt5MoneyConfirmOtp", c1.money.id, c1.dev_code);
  ok(r.status === 422 && acc(logins[0]).Balance === 0, "the right code after the cancel does nothing");
  r = await req(ops, {});
  ok(r.status === 200 && r.r.waiting && r.r.money.status === "awaiting_approval" && r.r.money.admins_needed === 2 && acc(logins[0]).Balance === 0, "operations: $100 balance in → after the code it waits for two admins, nothing sent");
  const b1 = r.r.money.id;
  r = await admin("mt5MoneyApprove", b1);
  ok(r.status === 200 && r.r.waiting && r.r.money.admins_so_far === 1 && acc(logins[0]).Balance === 0, "first admin approves: still waiting, nothing sent");
  r = await admin("mt5MoneyApprove", b1);
  ok(r.status !== 200 && acc(logins[0]).Balance === 0, "the same admin can't approve twice");
  r = await admin2("mt5MoneyApprove", b1);
  ok(r.status === 200 && r.r.ok && r.r.money.status === "done" && r.r.money.ticket && acc(logins[0]).Balance === 100, "second admin approves → posted in MT5 with the deal ticket");
  ok(/^ADJ MO/.test(moneyCalls().at(-1).query.comment) && moneyCalls().at(-1).query.type === "2", "sent as a balance deal (type 2) with a unique ADJ comment");
  r = await ask(ops, {});
  ok(r.status === 422 && /Yes, this is a second one/.test(r.body.error) && acc(logins[0]).Balance === 100, "the same operation twice within 2 minutes is stopped as a likely double click");
  r = await full(ops, { confirm_repeat: true });
  ok(r.status === 200 && acc(logins[0]).Balance === 200, "…and goes through when the person confirms it is a second one");
  r = await req(ops, { type: "credit", amount: 50, tell_client: true });
  ok(r.r.ok && acc(logins[0]).Credit === 50 && acc(logins[0]).Balance === 200 && moneyCalls().at(-1).query.type === "3" && /^CREDIT MO/.test(moneyCalls().at(-1).query.comment), "credit in: type 3, the balance isn't touched");
  r = await req(ops, { type: "credit", direction: "out", amount: 20 });
  ok(r.r.ok && acc(logins[0]).Credit === 30, "credit out");
  r = await full(ops, { direction: "out", amount: 400 });
  ok(r.status === 200 && r.r.ok === false && /Not enough money/.test(r.r.error) && r.r.money.status === "failed" && acc(logins[0]).Balance === 200, "balance out above the free margin: MT5 refuses, shown as failed, nothing moved");

  // above the limit: a second admin must approve
  const before = moneyCalls().length;
  r = await req(ops, { amount: 750 });
  ok(r.r.waiting && r.r.money.status === "awaiting_approval" && moneyCalls().length === before, "$750 (over $500): waits for a second approval, nothing sent");
  const big = r.r.money.id;
  r = await ops("mt5MoneyApprove", big);
  ok(r.status === 403, "operations can't give the second approval");
  r = await admin("mt5MoneyApprove", big);
  ok(r.status === 200 && r.r.waiting && acc(logins[0]).Balance === 200, "one admin approves: still waiting for a second admin");
  r = await admin2("mt5MoneyApprove", big);
  ok(r.status === 200 && r.r.ok && acc(logins[0]).Balance === 950, "a second, different admin approves → posted in MT5");
  r = await admin2("mt5MoneyApprove", big);
  ok(r.status !== 200 && acc(logins[0]).Balance === 950, "approving again does nothing");
  r = await req(admin, { amount: 600, reason: "Manual adjustment test" });
  ok(r.r.waiting && r.r.money.status === "awaiting_approval", "above $500: after the code it waits for a second admin");
  const own = r.r.money.id;
  r = await admin("mt5MoneyApprove", own);
  ok(r.status !== 200 && /Another admin/.test(r.body.error), "an admin can't approve their own operation");
  r = await ops("mt5MoneyReject", own, "Not agreed");
  ok(r.status === 200 && r.r.status === "rejected" && acc(logins[0]).Balance === 950, "a waiting operation can be rejected, nothing sent");

  // the answer is lost after MT5 applied it: found by its comment, never sent twice
  await set({ fail: { path: "/api/trade/balance", mode: "drop", times: 1 } });
  r = await full(ops, { account_id: "ACC2", amount: 40, reason: "Lost answer test" });
  ok(r.r.ok && r.r.money.status === "done" && r.r.money.ticket && acc(logins[1]).Balance === 40, "MT5 applied it but the answer was lost: the deal is found by its comment and recorded as done");
  // MT5 errors out without applying: a clear failure; retry looks first and sends once
  await set({ fail: { path: "/api/trade/balance", mode: "error", retcode: "10 Server busy", times: 1 } });
  r = await full(ops, { account_id: "ACC2", amount: 15, reason: "Busy server test" });
  ok(r.r.ok === false && r.r.money.status === "failed" && acc(logins[1]).Balance === 40, "MT5 busy: failed, nothing moved");
  const n0 = moneyCalls().length;
  r = await ops("mt5MoneyRetry", r.r.money.id);
  ok(r.r.ok && r.r.status === "done" && acc(logins[1]).Balance === 55 && moneyCalls().length === n0 + 1, "retry: looks for the deal first, then sends exactly once");

  /* ---------- 4. client requests ---------- */
  r = await ops("decidePayment", "P1", "complete", { amount: 300, reference: "BANK-778" });
  ok(r.status === 200 && r.r.status === "completed" && r.r.mt5_posted && acc(logins[2]).Balance === 300 && moneyCalls().at(-1).query.comment === "DEP D-AAA111", "deposit Complete → credited in MT5 with “DEP <reference>” and completed with the deal");
  ok(/MT5 deal #\d+ · BANK-778/.test(r.r.ext_reference), "the request records the MT5 deal and the bank reference");
  r = await ops("decidePayment", "P2", "approve");
  ok(r.status === 200 && r.r.status === "approved" && r.r.mt5_posted && r.r.mt5_debited && acc(logins[2]).Balance === 180 && moneyCalls().at(-1).query.comment === "WD W-BBB222", "withdrawal final approval → debited in MT5 with “WD <reference>” (check_margin)");
  r = await ops("decidePayment", "P2", "complete", { mt5_ticket: r.r.mt5.tickets.join(","), reference: "SWIFT-55" });
  ok(r.status === 200 && r.r.status === "completed" && acc(logins[2]).Balance === 180, "Complete after paying the client: matched to the debit, not debited again");
  r = await ops("decidePayment", "P3", "approve");
  ok(r.r.status === "first_approved" && acc(logins[2]).Balance === 180, "big withdrawal: first approval doesn't debit");
  r = await admin("decidePayment", "P3", "approve");
  ok(r.r.status === "approved" && r.r.mt5_posted === false && /Not enough money/.test(r.r.mt5_error) && acc(logins[2]).Balance === 180, "second approval: MT5 refuses (not enough free margin), the client's money stays, the reason is shown");
  // a deposit that operations already credited by hand in MT5 Manager is not credited again
  await set({ manager: [{ login: logins[3], amount: 50, comment: "DEP D-DDD444" }] });
  await admin("mt5SyncNow").catch(() => {});
  const n1 = moneyCalls().length;
  r = await ops("decidePayment", "P4", "complete", { amount: 50, reference: "BANK-1" });
  ok(moneyCalls().length === n1 && acc(logins[3]).Balance === 50, "a deposit already credited in MT5 Manager is not credited again");

  // IB payouts to an MT5 account: the final approval credits it and the payout is paid
  const b2 = acc(logins[1]).Balance;
  r = await ops("decidePayment", "P5", "approve");
  ok(r.status === 200 && r.r.status === "completed" && r.r.mt5_posted && acc(logins[1]).Balance === b2 + 40 && moneyCalls().at(-1).query.comment === "IB I-EEE555" && Number(moneyCalls().at(-1).query.balance) === 40, "IB payout to MT5: approval credits it in MT5 with “IB <reference>” and marks it paid");
  ok(/MT5 deal #\d+/.test(r.r.ext_reference), "the payout records the MT5 deal");
  r = await ops("decidePayment", "P5", "complete", {});
  ok(r.status !== 200 && acc(logins[1]).Balance === b2 + 40, "a paid IB payout can't be credited twice");
  r = await ops("decidePayment", "P6", "complete", {});
  ok(r.status === 200 && r.r.status === "completed" && r.r.mt5_posted && acc(logins[1]).Balance === b2 + 65 && moneyCalls().at(-1).query.comment === "IB I-FFF666", "an IB payout approved before this change: Credit in MT5 credits it and marks it paid");
  const n2 = moneyCalls().length;
  r = await ops("decidePayment", "P7", "approve");
  ok(r.status === 200 && r.r.status === "approved" && !r.r.mt5_posted && moneyCalls().length === n2, "IB payout by bank: approval sends nothing to MT5 (paid by hand as before)");

  /* ---------- 5. record ---------- */
  r = await ops("listMoneyOps", {});
  ok(r.r.enabled && r.r.second_over === 500 && r.r.rows.length >= 10 && r.r.rows.every(o => o.by_name && o.label), "operations see every money operation with who, what and status");
  r = await agent("listMoneyOps", {});
  ok(r.status === 403, "sales agents don't");
  srv.kill(); srv = null; await new Promise(r => setTimeout(r, 300));
  const { openStore } = require("../lib/store-sqlite.js"), st = openStore(DB, path.join(ROOT, "db", "schema.sql"));
  const ev = st.all("logins").map(g => g.event);
  ok(ev.includes("mt5_money_otp_ok") && ev.includes("mt5_money_otp_failed"), "codes confirmed and failed are in the security log");
  ok(!JSON.stringify(st.all("mt5_ops")).includes(c1.dev_code) || st.all("mt5_ops").every(o => !o.otp_hash || o.otp_hash.length === 64), "only a hash of the code is kept");
  ok(ev.includes("mt5_money_on") && ev.includes("mt5_money_posted") && ev.includes("mt5_money_approved") && ev.includes("mt5_money_rejected") && ev.includes("mt5_money_failed"), "switching on, posts, approvals, rejections and failures are in the security log");
  ok(st.all("activities").some(x => /Credit given of \$50 on \d+ posted in MT5 \(deal #\d+/.test((x.data || {}).label || "")), "each posting is in the client's timeline with the deal");
  ok(st.all("messages").some(m => /Credit added to your account/.test(m.subject || "")), "“tell the client” sends an email");
  if (st.close) st.close();
} finally {
  if (srv) srv.kill();
  await mock.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`✔ MT5 money: ${passed} checks passed (off by default, admin switch, roles, reason, email code (6 digits, only the person who entered it, 5 tries, resend limit), double-click guard, balance and credit in/out, second approval above $500, lost answers never resent, deposits and withdrawals posted on approval, audit trail)`);
