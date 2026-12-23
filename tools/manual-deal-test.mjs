// Done by hand in MT5 Manager: operations links the MT5 deal number to a deposit or withdrawal; the system checks it
import { createRequire } from "node:module"; const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, mt5Mode: () => "api", hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)) });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
const OPS = crm.saveUser(ADMIN, { name: "Fatima", username: "fatima", role: "operations", password: "Strong-pass-456", must_change_password: false });
const OPS2 = crm.saveUser(ADMIN, { name: "Omar", username: "omar", role: "operations", password: "Strong-pass-789", must_change_password: false });
crm.saveSettings(ADMIN, { mt5: { money_enabled: true } });
const reg = crm.portalRegister({ first_name: "Arjun", last_name: "Mehta", email: "arjun@example.com", dial_code: "+91", phone: "9876543210", country: "India", password: "Client-pass-2026", terms: true });
crm.portalVerifyEmail(reg.verify_token); const x = store.get("clients", reg.client.id); x.kyc = Object.assign({}, x.kyc, { status: "approved" }); store.put("clients", x);
const now = new Date().toISOString();
store.put("accounts", { id: "ACC1", client_id: x.id, kind: "live", type: "ecn", status: "open", login: "44001", leverage: 500, currency: "USD", balance: 1000, balance_at: now, created_at: now });
const deal = (ticket, login, profit, action = 2) => store.put("mt5_deals", { id: "X" + ticket, ticket, login, action, profit, time: now, comment: "" });
deal("9001", "44001", 200); deal("9002", "44002", 200); deal("9003", "44001", 150); deal("9004", "44001", 200, 0); deal("9005", "44001", -100); deal("9006", "44001", -100);
const C = { id: x.id };

// deposit $200, credited by hand in MT5 Manager
const d1 = crm.portalDeposit(C, { account_id: "ACC1", method: "bank", amount: 200 });
throws(() => crm.decidePayment(OPS, d1.id, "complete", { amount: 200, mt5_deal: "8888" }), /hasn't been read from MT5 yet/, "unknown deal number: not found yet");
throws(() => crm.decidePayment(OPS, d1.id, "complete", { amount: 200, mt5_deal: "9002" }), /on MT5 account 44002, not on 44001/, "a deal on another client's account is refused");
throws(() => crm.decidePayment(OPS, d1.id, "complete", { amount: 200, mt5_deal: "9003" }), /\$150 in MT5, but this deposit is \$200/, "a different amount is refused");
throws(() => crm.decidePayment(OPS, d1.id, "complete", { amount: 200, mt5_deal: "9004" }), /is a trade/, "a trade deal is refused");
throws(() => crm.decidePayment(OPS, d1.id, "complete", { amount: 200, mt5_deal: "9005" }), /is a debit; this deposit needs a credit/, "a debit can't confirm a deposit");
const r1 = crm.decidePayment(OPS, d1.id, "complete", { amount: 200, mt5_deal: "#9001", reference: "UTR 412345678901" });
const p1 = store.get("payments", d1.id);
ok(!r1.op && p1.status === "completed" && p1.mt5.by_hand && p1.mt5.tickets[0] === "9001" && /MT5 deal #9001 · UTR 412345678901/.test(p1.ext_reference), "valid deal: confirmed and linked, nothing posted to MT5");
const d2 = crm.portalDeposit(C, { account_id: "ACC1", method: "bank", amount: 200 });
throws(() => crm.decidePayment(OPS, d2.id, "complete", { amount: 200, mt5_deal: "9001" }), /already linked to/, "the same deal can't confirm two requests");
const r2 = crm.decidePayment(OPS, d2.id, "complete", { amount: 200, reference: "BANK-2" });
ok(r2.op && store.get("payments", d2.id).posting, "without a deal number, the system credits MT5 itself (posting on)");

// withdrawal $100, debited by hand in MT5 Manager at approval
const w1 = crm.portalWithdraw(C, { account_id: "ACC1", method: "bank", amount: 100, details: "HDFC 123" });
throws(() => crm.decidePayment(OPS, w1.id, "approve", { mt5_deal: "9001" }), /is a credit; this withdrawal needs a debit|already linked/, "a credit can't be a withdrawal debit");
ok(store.get("payments", w1.id).status === "pending" && !(store.get("payments", w1.id).approvals || []).length, "a refused deal number undoes the approval");
const a1 = crm.decidePayment(OPS, w1.id, "approve", { mt5_deal: "9005" });
const q1 = store.get("payments", w1.id);
ok(!a1.op && q1.status === "approved" && q1.mt5_debited.ticket === "9005" && q1.mt5_debited.by_hand, "valid debit deal: approved and linked, nothing posted to MT5");
const c1 = crm.decidePayment(OPS, w1.id, "complete", { reference: "NEFT-778", mt5_ticket: "9005" });
ok(store.get("payments", w1.id).status === "completed", "then marked paid as usual");
// posting off: the deal number replaces the reason
crm.saveSettings(ADMIN, { mt5: { money_enabled: false } });
const w2 = crm.portalWithdraw(C, { account_id: "ACC1", method: "bank", amount: 100, details: "HDFC 123" });
crm.decidePayment(OPS, w2.id, "approve");
throws(() => crm.decidePayment(OPS, w2.id, "complete", { reference: "NEFT-9" }), /Say why/, "posting off, no match, no deal number: a reason is asked");
crm.decidePayment(OPS, w2.id, "complete", { reference: "NEFT-9", mt5_deal: "9006" });
const q2 = store.get("payments", w2.id);
ok(q2.status === "completed" && q2.mt5.tickets[0] === "9006" && q2.mt5.by_hand, "posting off: a valid deal number confirms without a reason");
console.log(`✔ MT5 deal number by hand: ${n} checks passed`);
