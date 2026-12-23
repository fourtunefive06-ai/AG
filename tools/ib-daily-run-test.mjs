// Daily IB commission run (Dec 23): commission is worked out once a day at 03:00 India time (after market close), not after
// every sync; staff can run it by hand; each run is recorded; trades are never counted twice.
//   node tools/ib-daily-run-test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
let T = Date.parse("2026-12-23T15:00:00Z");   // 20:30 IST
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)) });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
const PT = crm.saveUser(ADMIN, { name: "Lina", username: "lina", role: "partnerships", password: "Strong-pass-789", must_change_password: false });
const SALES = crm.saveUser(ADMIN, { name: "Sam", username: "sam", role: "agent", password: "Strong-pass-321", must_change_password: false });
const PNG = "data:image/png;base64,iVBORw0KGgo="; let k = 0;
const client = (first, ib) => { const r = crm.portalRegister({ first_name: first, last_name: "Test", email: first.toLowerCase() + "@example.com", dial_code: "+91", phone: String(9700000000 + ++k), country: "India", password: "Client-pass-2026", terms: true, ib: ib || "" }, { ip: "10.4.0." + k });
  const C = { id: r.client.id }; crm.portalVerifyEmail(r.verify_token); crm.portalUploadKyc(C, { kind: "kyc_id", data: PNG }); crm.portalUploadKyc(C, { kind: "kyc_address", data: PNG }); crm.decideKyc(ADMIN, C.id, "approved"); return C; };
const plan = crm.saveIbPlan(PT, { name: "Std", rates: [{ account_type: "*", symbol_group: "forex", per_lot: 5 }], override_per_lot: [] });
const rC = client("Rahul"); crm.portalIbApply(rC, { promotion: "Telegram channel", expected_clients: 10, accept: true }, { ip: "10.9.1.1" });
const rahul = store.all("partners").find(p => p.client_id === rC.id); crm.decidePartner(PT, rahul.id, { decision: "approve", plan_id: plan.id });
const aC = client("Arjun", store.get("partners", rahul.id).code);
store.put("accounts", { id: "A1", client_id: aC.id, kind: "live", type: "ecn", status: "open", login: "7200001", leverage: 100, currency: "USD", balance: 0, created_at: new Date(T).toISOString() });
let tk = 100; const deal = lots => { const t = new Date(T).toISOString(); store.put("mt5_deals", { id: "D" + ++tk, ticket: String(tk), login: "7200001", account_id: "A1", client_id: aC.id, action: 0, entry: 1, symbol: "EURUSD", lots, time: t, position_id: "P" + tk }); };

const i0 = crm.ibRunInfo(PT);
ok(i0.mode === "daily" && i0.time_ist === "03:00", "default: once a day at 03:00 India time");
ok(i0.due === true, "first start: today's 03:00 run hasn't happened yet, so it is due");
crm.ibRun(crm.SYSTEM, "schedule");
let i1 = crm.ibRunInfo(PT);
ok(!i1.due && i1.next_at === "2026-12-23T21:30:00.000Z", "after it, the next run is 03:00 IST tomorrow (21:30 UTC)");
deal(2); crm.tick();
ok(store.all("commissions").length === 0 && crm.ibRunInfo(PT).pending_trades === 1, "a trade during the day: no commission yet, shown as waiting");
T = Date.parse("2026-12-23T21:29:00Z"); crm.tick(); ok(!crm.ibRunDue(), "02:59 IST: not due");
T = Date.parse("2026-12-23T21:30:30Z"); ok(crm.ibRunDue(), "03:00 IST: due");
const r1 = crm.ibRun(crm.SYSTEM, "schedule");
ok(r1.deals === 1 && r1.lines === 1 && r1.amount === 10 && store.all("commissions")[0].amount === 10, "the 03:00 run turns the day's trade into commission ($5 × 2 lots)");
ok(!crm.ibRunDue() && crm.ibRunInfo(PT).last.trigger === "schedule", "done for today; recorded as the daily run");
deal(1);
throws(() => crm.ibRun(SALES, "manual"), /partnerships/, "only the partnerships team can run it by hand");
const r2 = crm.ibRun(PT, "manual");
ok(r2.lines === 1 && r2.by_name === "Lina" && store.all("commissions").length === 2, "Run now: the new trade is counted straight away");
ok(!crm.ibRunDue(), "a run by hand doesn't use up or move the daily run");
const r3 = crm.ibRun(PT, "manual");
ok(r3.deals === 0 && r3.lines === 0 && store.all("commissions").length === 2, "running again counts nothing twice");
ok(crm.ibRunInfo(PT).runs.length === 4 && crm.ibRunInfo(PT).runs[0].trigger === "manual", "every run is kept in the history");
T = Date.parse("2026-12-24T21:31:00Z"); ok(crm.ibRunDue(), "next day 03:00 IST: due again");
crm.saveIbSettings(PT, { run_time: "04:30" }); T = Date.parse("2026-12-24T22:59:00Z");
ok(crm.ibRunInfo(PT).time_ist === "04:30" && crm.ibRunDue(), "run time can be changed (04:30 IST = 23:00 UTC)");
throws(() => crm.saveIbSettings(PT, { run_time: "25:00" }), /HH:MM/, "a wrong time is refused");
crm.saveIbSettings(PT, { run_mode: "live" }); ok(!crm.ibRunDue() && crm.ibRunInfo(PT).next_at === null, "continuous mode: no daily run");
console.log(`✔ IB daily commission run: ${n} checks passed`);
