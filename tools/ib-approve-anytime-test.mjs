// IB commission can be approved any time (Dec 23): no month-end wait.
//   node tools/ib-approve-anytime-test.mjs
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

deal(2); crm.ibRun(crm.SYSTEM, "schedule");
const l = store.all("commissions"); ok(l.length === 1 && l[0].status === "pending" && l[0].period === "2026-12", "the run makes a pending line for this month");
const rv = crm.ibMonthReview(PT, {}); ok(rv.period === "2026-12" && rv.closable && rv.rows[0].pending_amount === 10, "Month close opens on this month and it can be approved");
throws(() => crm.ibApprovePeriod(SALES, rahul.id, "2026-12"), /partnerships/, "only partnerships approves");
throws(() => crm.ibApprovePeriod(PT, rahul.id, "2027-01"), /this month or an earlier/, "a future month is refused");
const ap = crm.ibApprovePeriod(PT, rahul.id, "2026-12"); ok(ap.approved === 1 && ap.amount === 10, "this month's commission approved the same day");
ok(store.all("commissions")[0].status === "approved", "line is approved, so it counts toward the payout");
deal(1); T += 864e5; crm.ibRun(crm.SYSTEM, "schedule");
ok(store.all("commissions").filter(x => x.status === "pending").length === 1, "next day's new commission is pending again, the approved one stays approved");
console.log(`✔ ${n} checks passed`);
