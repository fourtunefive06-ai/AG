// December 20 changes, end to end in-process against the MT5 Web API stand-in:
// follow-up reminders, Not interested bucket and comeback, default leverage 1:500, daily report recipients,
// FTD bonus (100% up to $1,000) and Deposit bonus (30% up to $1,000 per deposit) with credit taken back on withdrawal.
//   node tools/dec20-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
const require = createRequire(import.meta.url);
const { startMock } = require("./mt5-mock.js");

const mock = await startMock({ from: 7000000, to: 7099999 });
for (const k of Object.keys(process.env)) if (k.startsWith("MT5_")) delete process.env[k];
Object.assign(process.env, mock.env, { MT5_TIMEOUT_MS: "1500" });
const mt5 = require("../lib/mt5.js");
const { execute } = require("../lib/mt5-actions.js");
const { runSync } = require("../lib/mt5-sync.js");
const { createCRM, createMemoryStore } = require("../lib/core.js");
const set = body => fetch(mock.url + "/_set", { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
const G = "real\\absel-global\\ecn";
let passed = 0; const ok = (c, m) => { assert(c, m); passed++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? "" : " (no error)")); };
let T = Date.now();
try {
  const store = createMemoryStore(); store.transaction = fn => fn();
  const crm = createCRM({ store, now: () => new Date(T), mt5Mode: () => "api", hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: n => new Uint8Array(require("crypto").randomBytes(n)) });
  const ctx = { mt5, crm, store };
  crm.ensureDefaults();
  const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
  const OPS = crm.saveUser(ADMIN, { name: "Fatima", username: "fatima", role: "operations", password: "Strong-pass-456", must_change_password: false });
  const MM = crm.saveUser(ADMIN, { name: "Mia", username: "mia", role: "marketing_manager", password: "Strong-pass-789", must_change_password: false });
  const AG = crm.saveUser(ADMIN, { name: "Dana", username: "dana", role: "agent", password: "Strong-pass-321", must_change_password: false });
  const AG2 = crm.saveUser(ADMIN, { name: "Omar", username: "omar", role: "agent", password: "Strong-pass-654", must_change_password: false });

  /* ---------- 4. daily report recipients ---------- */
  crm.saveSettings(ADMIN, { mis_email: { enabled: true, hour: 8, recipients: "abselglobal@gmail.com\nops@abselglobal.com, Manager@AbselGlobal.com" } });
  ok(JSON.stringify(crm.getSettings().mis_email.recipients) === JSON.stringify(["abselglobal@gmail.com", "ops@abselglobal.com", "manager@abselglobal.com"]), "daily report: several addresses, one per line or comma separated");
  throws(() => crm.saveSettings(ADMIN, { mis_email: { enabled: true, hour: 8, recipients: "abselglobal@gmail.com\nops@abselglobal" } }), /not a valid email address: ops@abselglobal/, "a wrong address is pointed out, not silently dropped");
  ok(crm.getSettings().mis_email.recipients.length === 3, "…and nothing changed");

  /* ---------- 1. follow-up reminders ---------- */
  const lead = crm.addLead(ADMIN, { first_name: "Kwame", last_name: "Mensah", email: "kwame@example.com", dial_code: "+233", phone: "241234567", country: "Ghana" }, { owner_id: AG.id });
  const L = store.get("leads", lead.id); L.owner_id = AG.id; store.put("leads", L);
  const task = crm.createTask(AG, L.id, { type: "call", title: "Call back about ECN", due_at: new Date(T + 30 * 60000).toISOString(), note: "Asked about spreads" });
  ok(crm.dueReminders(AG).rows.length === 0, "no reminder 30 minutes before");
  T += 26 * 60000;
  let rem = crm.dueReminders(AG).rows;
  ok(rem.length === 1 && rem[0].lead.name === "Kwame Mensah" && rem[0].note === "Asked about spreads" && rem[0].lead.phone, "a reminder pops 4 minutes before, with the lead, phone and note");
  ok(crm.dueReminders(AG2).rows.length === 0 && crm.dueReminders(OPS).rows.length === 0, "only the agent who owns the follow-up gets it");
  crm.reminderAction(AG, task.id, "ack");
  ok(crm.dueReminders(AG).rows.length === 0, "“Got it” before the time hides it…");
  T += 5 * 60000;
  ok(crm.dueReminders(AG).rows.length === 1, "…and it pops again at the time");
  crm.reminderAction(AG, task.id, "snooze", 10);
  ok(crm.dueReminders(AG).rows.length === 0, "“Later” snoozes it");
  T += 11 * 60000;
  ok(crm.dueReminders(AG).rows.length === 1, "…and it comes back after 10 minutes");
  crm.reminderAction(AG, task.id, "ack");
  ok(crm.dueReminders(AG).rows.length === 0, "after the time, “Got it” stops it");
  crm.rescheduleTask(AG, task.id, new Date(T + 2 * 60000).toISOString());
  ok(crm.dueReminders(AG).rows.length === 1, "rescheduling gives a fresh reminder");
  crm.completeTask(AG, task.id, "done");
  ok(crm.dueReminders(AG).rows.length === 0, "a done follow-up never reminds");

  /* ---------- 2. Not interested bucket ---------- */
  crm.createTask(AG, L.id, { type: "call", title: "Follow up", due_at: new Date(T + 60000).toISOString() });
  crm.logCall(AG, L.id, { outcome: "not_interested", notes: "Not interested at all", next: { due_at: new Date(T + 864e5).toISOString(), title: "Try again" } });
  let l = store.get("leads", L.id);
  ok(l.stage === "lost" && l.ni && l.ni.owner_id === AG.id, "“Not interested” puts the lead in the Not interested bucket");
  ok(!store.all("tasks").some(t => t.lead_id === L.id && !t.done_at), "its follow-ups are closed and no new one is booked");
  ok(crm.queue(AG).dial.every(x => x.lead_id !== L.id) && crm.listTasks(AG, {}).every(t => t.lead_id !== L.id) && crm.dueReminders(AG).rows.length === 0, "it is out of the agent's work queue, follow-ups and reminders");
  ok(!crm.listLeads(AG, { owner: "me", stage: "open" }).rows.some(r => r.id === L.id) && !crm.listLeads(AG, { owner: "me", stage: "" }).rows.some(r => r.id === L.id), "out of the open list and of “All stages”");
  const bucket = crm.listLeads(AG, { owner: "me", stage: "ni" });
  ok(bucket.rows.some(r => r.id === L.id) && bucket.ni_count === 1, "listed under Not interested, with its count");
  ok(crm.listLeads(AG, { q: "kwame", stage: "" }).rows.some(r => r.id === L.id), "a search still finds it");
  // comes back: writes on WhatsApp
  crm.recordInbound({ phone: "+233241234567", text: "Not interested, stop calling", channel: "whatsapp" });
  ok(store.get("leads", L.id).ni, "a reply saying not interested again doesn't bring it back");
  crm.recordInbound({ phone: "+233241234567", text: "Hi, I want to open an account now", channel: "whatsapp" });
  l = store.get("leads", L.id);
  ok(!l.ni && l.stage === "contacted" && l.owner_id === AG.id && l.tags.includes("Came back") && l.ni_history.length === 1, "a real reply brings it back to the same agent, reopened and tagged “Came back”");
  ok(store.all("tasks").some(t => t.lead_id === L.id && !t.done_at && /Came back/.test(t.title)) && crm.dueReminders(AG).rows.some(r => r.lead.id === L.id), "with a “call now” follow-up that pops up as a reminder");
  ok(store.all("notifications").some(n => n.user_id === AG.id && /interested again/.test(n.text)), "and an alert to the agent");
  // a second time: not interested, then reopened by the agent
  crm.changeStage(AG, L.id, "lost", { lost_reason: "Not interested" });
  ok(store.get("leads", L.id).ni, "marking lost with reason “Not interested” also uses the bucket");
  crm.reopenNotInterested(AG, L.id);
  ok(!store.get("leads", L.id).ni && store.get("leads", L.id).stage !== "lost", "the agent can reopen it by hand");
  crm.changeStage(AG, L.id, "lost", { lost_reason: "Low budget" });
  ok(!store.get("leads", L.id).ni, "other lost reasons keep working as before");

  /* ---------- 3. default leverage 1:500 ---------- */
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  crm.saveSettings(ADMIN, { mt5: { account_creation_enabled: true, money_enabled: true }, portal: { second_approval_over: 5000, account_types: crm.getSettings().portal.account_types.map(t => t.id === "ecn" ? Object.assign({}, t, { mt5_group: G }) : t) } });
  let n = 0;
  const client = async first => {
    const r = crm.portalRegister({ first_name: first, last_name: "Client", email: first.toLowerCase() + "@example.com", dial_code: "+254", phone: String(722000000 + ++n), country: "Kenya", password: "Client-pass-2026", terms: true });
    const C = { id: r.client.id }; crm.portalVerifyEmail(r.verify_token);
    crm.portalUploadKyc(C, { kind: "kyc_id", data: PNG }); crm.portalUploadKyc(C, { kind: "kyc_address", data: PNG }); crm.decideKyc(ADMIN, C.id, "approved");
    const q = crm.portalRequestAccount(C, { type: "ecn" });
    await execute(ctx, crm.mt5AccountCreate(OPS, q.id).op);
    return { C, acc: store.get("accounts", q.id) };
  };
  const A = await client("Amina");
  ok(A.acc.leverage === 500 && A.acc.status === "open", "an account requested without choosing leverage gets 1:500");
  const isl = crm.portalRequestAccount(A.C, { type: "islamic" });
  ok(isl.leverage === 200, "a type without 1:500 gets its highest (Islamic: 1:200)");

  /* ---------- 5 + 6. FTD bonus and Deposit bonus ---------- */
  throws(() => crm.saveBonusCampaign(AG, { kind: "ftd", name: "x", percent: 100, max_per_deposit: 1000 }), /admin or the marketing manager/, "sales agents can't create bonus campaigns");
  const ftd = crm.saveBonusCampaign(MM, { kind: "ftd", name: "100% first deposit bonus", percent: 100, max_per_deposit: 1000, status: "active", require_kyc: true });
  const red = crm.saveBonusCampaign(MM, { kind: "redeposit", name: "30% reload bonus", percent: 30, max_per_deposit: 1000, status: "active", require_kyc: true });
  ok(ftd.kind === "ftd" && ftd.percent === 100 && red.kind === "redeposit" && red.percent === 30, "the marketing manager creates both campaigns");
  const acc = A.acc, bal = () => mock.state.accounts.get(String(acc.login)) || {};
  const deposit = async amount => {
    const p = crm.portalDeposit(A.C, { account_id: acc.id, method: "bank", amount });
    const r = crm.decidePayment(OPS, p.id, "complete", { amount, reference: "BANK-" + amount });
    if (r && r.op) await execute(ctx, r.op);
    return store.get("payments", p.id);
  };
  const approveAll = async () => { const r = crm.approveBonusClaims(MM, crm.listBonusClaims(MM, { status: "eligible" }).map(o => o.id)); for (const op of r.ops) await execute(ctx, op); return r; };
  const drain = async () => { for (const op of crm.takeQueuedMoney()) await execute(ctx, op); };
  const sync = async () => { T += 5 * 60000; await runSync(ctx); };

  // FTD: $1,000 → $1,000 credit after approval
  const d1 = await deposit(1000);
  ok(d1.status === "completed" && bal().Balance === 1000, "first deposit $1,000 credited in MT5");
  let cl = crm.listBonusClaims(MM, { status: "eligible" });
  ok(cl.length === 1 && cl[0].amount === 1000 && cl[0].campaign === "100% first deposit bonus" && /FTDBONUS/.test(cl[0].comment) && !bal().Credit, "FTD bonus $1,000 waits for approval (nothing credited yet)");
  await approveAll();
  ok(bal().Credit === 1000 && bal().Balance === 1000, "approved: $1,000 credit in MT5, balance unchanged");
  // FTD max: a different client's $2,500 first deposit gets at most $1,000
  const B = await client("Bilal");
  const pB = crm.portalDeposit(B.C, { account_id: B.acc.id, method: "bank", amount: 2500 }), rB = crm.decidePayment(OPS, pB.id, "complete", { amount: 2500, reference: "BANK-B" }); if (rB.op) await execute(ctx, rB.op);
  ok(crm.listBonusClaims(MM, { status: "eligible" })[0].amount === 1000, "FTD bonus is capped at $1,000");
  crm.rejectBonusClaim(MM, crm.listBonusClaims(MM, { status: "eligible" })[0].id, "Test client");
  // Deposit bonus: every later deposit, 30% up to $1,000
  await deposit(500);
  cl = crm.listBonusClaims(MM, { status: "eligible" });
  ok(cl.length === 1 && cl[0].amount === 150 && /DEPBONUS/.test(cl[0].comment) && cl[0].campaign === "30% reload bonus", "second deposit $500 → 30% = $150 Deposit bonus (not another FTD bonus)");
  await approveAll();
  await deposit(5000);
  cl = crm.listBonusClaims(MM, { status: "eligible" });
  ok(cl.length === 1 && cl[0].amount === 1000, "a $5,000 deposit → 30% capped at $1,000 per deposit");
  await approveAll();
  ok(bal().Credit === 2150 && bal().Balance === 6500, "MT5: $6,500 balance, $2,150 bonus credit");
  await sync();
  ok(store.get("accounts", acc.id).credit === 2150, "the back office reads the credit from MT5");

  // withdrawal of $700: $700 credit taken back
  const w1 = crm.portalWithdraw(A.C, { account_id: acc.id, method: "bank", amount: 700, details: "Bank KCB 123" });
  let r = crm.decidePayment(OPS, w1.id, "approve"); if (r.op) await execute(ctx, r.op);
  await drain();
  ok(bal().Balance === 5800 && bal().Credit === 1450, "withdrawal $700: balance −$700 and bonus credit −$700 in MT5");
  const back = store.all("mt5_ops").filter(o => o.bonus_back);
  ok(back.length === 1 && back[0].status === "done" && back[0].amount === 700 && /^BONUSBACK /.test(back[0].comment), "recorded as “Bonus taken back” with a BONUSBACK comment");
  r = crm.decidePayment(OPS, w1.id, "complete", { reference: "SWIFT-1", mt5_ticket: store.get("payments", w1.id).mt5_debited.ticket });
  await drain();
  ok(store.get("payments", w1.id).status === "completed" && bal().Credit === 1450 && store.all("mt5_ops").filter(o => o.bonus_back).length === 1, "completing the withdrawal doesn't take it back twice");
  // a withdrawal bigger than the bonus left takes back only what is left
  await sync();
  const w2 = crm.portalWithdraw(A.C, { account_id: acc.id, method: "bank", amount: 3000, details: "Bank KCB 123" });
  r = crm.decidePayment(OPS, w2.id, "approve"); if (r.op) await execute(ctx, r.op); await drain();
  // oldest first: FTD $300 left covers $300 → $300; next $2,700 × 30% → the $150 bonus all ($150 covers $500); next $2,200 × 30% = $660
  ok(bal().Credit === 340 && bal().Balance === 2800, "withdrawal $3,000: FTD $300 (100%) + $150 deposit bonus (30%) + $660 of the next (30%) = $1,110 taken back, balance only −$3,000");
  const b2 = store.all("mt5_ops").filter(o => o.bonus_back).pop();
  ok(b2.amount === 1110 && b2.from.length === 3 && b2.from.map(f => f.amount).join() === "300,150,660" && /FTD bonus \$300 \(100%\)/.test(b2.reason), "split per bonus, oldest first, with the reason written out");
  await sync();
  const w3 = crm.portalWithdraw(A.C, { account_id: acc.id, method: "bank", amount: 100, details: "Bank KCB 123" });
  r = crm.decidePayment(OPS, w3.id, "approve"); if (r.op) await execute(ctx, r.op); await drain();
  ok(bal().Credit === 310 && bal().Balance === 2700, "withdrawal $100 with only a 30% bonus left: $30 credit taken back");
  throws(() => crm.portalWithdraw(A.C, { account_id: acc.id, method: "bank", amount: 999999, details: "x" }), /available balance/, "credit can never be withdrawn: the limit is the balance");
  const camps = crm.listBonusCampaigns(MM).rows;
  ok(camps.find(c => c.id === ftd.id).taken_back === 1000 && camps.find(c => c.id === red.id).taken_back > 0, "campaigns show how much was taken back");

  // MT5 money posting off: the take-back waits for operations to do it in MT5 Manager
  crm.saveSettings(ADMIN, { mt5: { money_enabled: true } });
  await deposit(200); await approveAll(); await sync();
  crm.saveSettings(ADMIN, { mt5: { money_enabled: false } });
  const w4 = crm.portalWithdraw(A.C, { account_id: acc.id, method: "bank", amount: 50, details: "Bank KCB 123" });
  crm.decidePayment(OPS, w4.id, "approve");
  ok(!store.all("mt5_ops").some(o => o.bonus_back && o.wd_payment_id === w4.id), "posting off: nothing is taken back at approval (the money hasn't left yet)");
  crm.decidePayment(OPS, w4.id, "complete", { reference: "SWIFT-4", no_match_reason: "Debited in MT5 Manager, deal not synced yet" });
  const man = store.all("mt5_ops").find(o => o.bonus_back && o.wd_payment_id === w4.id);
  ok(man && man.status === "manual" && man.amount === 15 && crm.takeQueuedMoney().length === 0, "…when it is completed, a “do in MT5 Manager” take-back is listed, nothing sent");
  crm.mt5MoneyManualDone(OPS, man.id, "deal 123");
  ok(store.get("mt5_ops", man.id).status === "done", "operations marks it done");

  // Dec 23 rules, worked out on the plan (no MT5 needed): joining bonus all at once; FTD/deposit by %, down to $0, never real money
  {
    const J = await client("Joel"), jacc = J.acc;
    const join = crm.saveBonusCampaign(MM, { kind: "joining", name: "Welcome $500", amount: 500, status: "active" });
    const put = (camp, amt, pct, t) => store.put("mt5_ops", { id: "MOT" + t, kind: "money", account_id: jacc.id, client_id: jacc.client_id, login: jacc.login, campaign_id: camp.id, amount: amt, percent: pct, status: "done", created_at: "2026-12-0" + t + "T10:00:00Z", finished_at: "2026-12-0" + t + "T10:00:00Z" });
    put(join, 500, 0, 1);
    let plan = crm.bonusBackPlan(jacc.id, 80, null);
    ok(plan.length === 1 && plan[0].amount === 500 && plan[0].kind === "joining", "joining bonus only: a $80 withdrawal removes the whole $500");
    put(ftd, 1000, 100, 2); put(red, 150, 30, 3);
    plan = crm.bonusBackPlan(jacc.id, 400, null);
    ok(plan.map(f => f.kind + ":" + f.amount).join() === "joining:500,ftd:400", "joining + FTD: joining all, FTD $400 × 100%");
    ok(crm.bonusBackPlan(jacc.id, 400, 600).map(f => f.amount).join() === "500,100", "never more than the credit MT5 shows");
    store.put("mt5_ops", { id: "MOTB", kind: "money", bonus_back: true, account_id: jacc.id, status: "done", amount: 1200, from: [{ op_id: "MOT1", amount: 500 }, { op_id: "MOT2", amount: 700 }] });
    plan = crm.bonusBackPlan(jacc.id, 500, null);
    ok(plan.map(f => f.kind + ":" + f.amount).join() === "ftd:300,redeposit:60", "FTD $300 left covers $300; the other $200 × 30% = $60 from the deposit bonus");
    store.put("mt5_ops", { id: "MOTC", kind: "money", bonus_back: true, account_id: jacc.id, status: "done", amount: 450, from: [{ op_id: "MOT2", amount: 300 }, { op_id: "MOT3", amount: 150 }] });
    ok(crm.bonusBackPlan(jacc.id, 1000, null).length === 0, "all bonuses at $0: nothing more is taken");
  }

  // credit expiry per campaign: never by default; after N days; on a date
  {
    ok(ftd.expiry_mode === "never" || crm.listBonusCampaigns(MM).rows.find(c => c.id === ftd.id).expiry_mode === "never", "expiry is Never by default");
    throws(() => crm.saveBonusCampaign(MM, { kind: "joining", name: "Bad", amount: 10, expiry_mode: "days", expiry_days: 0 }), /how many days/, "days must be 1 or more");
    throws(() => crm.saveBonusCampaign(MM, { kind: "joining", name: "Bad", amount: 10, expiry_mode: "date" }), /date the credit expires/, "a date is needed");
    const K = await client("Kiran"), kacc = K.acc; store.put("accounts", Object.assign(store.get("accounts", kacc.id), { credit: 260 }));
    const j14 = crm.saveBonusCampaign(MM, { kind: "joining", name: "Welcome 14 days", amount: 200, status: "active", expiry_mode: "days", expiry_days: 14 });
    ok(/14 days after it is credited/.test(crm.listBonusCampaigns(MM).rows.find(c => c.id === j14.id).expiry_text), "the list shows when the credit expires");
    const t0 = new Date(T).toISOString();
    store.put("mt5_ops", { id: "MOK1", kind: "money", account_id: kacc.id, client_id: kacc.client_id, login: kacc.login, campaign_id: j14.id, amount: 200, status: "done", created_at: t0, finished_at: t0 });
    store.put("mt5_ops", { id: "MOK2", kind: "money", account_id: kacc.id, client_id: kacc.client_id, login: kacc.login, campaign_id: red.id, amount: 60, percent: 30, status: "done", created_at: t0, finished_at: t0 });
    ok(crm.expireBonuses().length === 0, "not expired yet: nothing happens");
    T += 15 * 864e5;
    let ex = crm.expireBonuses();
    ok(ex.length === 1 && ex[0].amount === 200 && ex[0].expiry && /^BONUSEXP /.test(ex[0].comment) && ex[0].from.length === 1 && ex[0].from[0].op_id === "MOK1", "after 14 days: the $200 joining credit is removed; the never-expiring deposit bonus stays");
    ok(crm.expireBonuses().length === 0, "while that removal is in progress, nothing is added twice");
    store.put("mt5_ops", Object.assign(store.get("mt5_ops", ex[0].id), { status: "done", finished_at: new Date(T).toISOString() }));
    ok(crm.expireBonuses().length === 0, "after it is done, nothing more to expire");
    // on a date, and MT5 shows less credit than the bonus left (lost in trading): only what MT5 has is removed
    const dd = crm.saveBonusCampaign(MM, { kind: "redeposit", name: "Xmas 30%", percent: 30, max_per_deposit: 1000, status: "active", expiry_mode: "date", expiry_date: new Date(T + 2 * 864e5).toISOString().slice(0, 10) });
    store.put("mt5_ops", { id: "MOK3", kind: "money", account_id: kacc.id, client_id: kacc.client_id, login: kacc.login, campaign_id: dd.id, amount: 300, percent: 30, status: "done", created_at: t0, finished_at: t0 });
    store.put("accounts", Object.assign(store.get("accounts", kacc.id), { credit: 100 }));
    ok(crm.expireBonuses().length === 0, "before the date: nothing");
    T += 3 * 864e5;
    ex = crm.expireBonuses();
    ok(ex.length === 1 && ex[0].amount === 100 && ex[0].from[0].op_id === "MOK3", "on the date: removes what is left, but never more than the $100 credit MT5 shows");
  }
} finally { await mock.close(); }
console.log(`✔ December 20: ${passed} checks passed (follow-up reminders, Not interested bucket and comeback, leverage 1:500, report recipients, FTD and Deposit bonus with take-back)`);
