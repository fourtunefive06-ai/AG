// UPI, Offline and Local bank transfer (fields, checks, on/off), USD → INR, withdrawals marked in MT5 (WD <ref> UPI/IMPS/CASH)
// with the UTR when paid, and the editable bonus email templates. In-process against the MT5 Web API stand-in.
//   node tools/india-pay-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
const require = createRequire(import.meta.url);
const { startMock } = require("./mt5-mock.js");

const mock = await startMock({ from: 7000000, to: 7099999 });
for (const k of Object.keys(process.env)) if (k.startsWith("MT5_")) delete process.env[k];
Object.assign(process.env, mock.env, { MT5_TIMEOUT_MS: "1500" });
const mt5 = require("../lib/mt5.js");
const { execute } = require("../lib/mt5-actions.js");
const { createCRM, createMemoryStore } = require("../lib/core.js");
const G = "real\\absel-global\\ecn";
let passed = 0; const ok = (c, m) => { assert(c, m); passed++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
try {
  const store = createMemoryStore(); store.transaction = fn => fn();
  const crm = createCRM({ store, mt5Mode: () => "api", hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: n => new Uint8Array(require("crypto").randomBytes(n)) });
  const ctx = { mt5, crm, store };
  crm.ensureDefaults();
  const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
  const OPS = crm.saveUser(ADMIN, { name: "Fatima", username: "fatima", role: "operations", password: "Strong-pass-456", must_change_password: false });
  const MM = crm.saveUser(ADMIN, { name: "Mia", username: "mia", role: "marketing_manager", password: "Strong-pass-789", must_change_password: false });

  /* ---------- setup and upgrade ---------- */
  let st = crm.getSettings();
  const ids = st.portal.methods.map(m => m.id);
  ok(["upi", "offline", "localbank"].every(i => ids.includes(i)) && st.portal.methods.filter(m => ["upi", "offline", "localbank"].includes(m.id)).every(m => m.enabled === false), "UPI, Offline and Local bank transfer are added, switched off");
  ok(st.portal.methods.find(m => m.id === "localbank").deposit === false && st.portal.methods.find(m => m.id === "upi").deposit === true, "Local bank transfer is for withdrawals only");
  ["tpl_bonus_joining", "tpl_bonus_ftd", "tpl_bonus_deposit", "tpl_bonus_back"].forEach(id => ok(store.get("templates", id), "template " + id + " exists"));
  ok(store.get("templates", "tpl_bonus_back").active === false && store.get("templates", "tpl_bonus_ftd").active === true, "the take-back email is off by default, the others on");
  // an existing system (defaults version 7, own methods) gets the new ones without anything else changing
  { const s0 = createMemoryStore(); s0.transaction = fn => fn(); const c0 = createCRM({ store: s0 }); c0.ensureDefaults(); const s = s0.get("settings", "main") || s0.all("settings")[0];
    s.defaults_version = 7; s.portal.methods = [{ id: "bank", name: "Our bank", kind: "bank", deposit: true, withdraw: true, min: 200 }]; ["tpl_bonus_ftd"].forEach(id => s0.remove("templates", id)); s0.put("settings", s);
    c0.ensureDefaults(); const m2 = c0.getSettings().portal.methods;
    ok(m2.length === 4 && m2[0].name === "Our bank" && m2[0].min === 200 && m2.slice(1).every(m => m.enabled === false) && s0.get("templates", "tpl_bonus_ftd"), "upgrade: existing methods untouched, the three new ones added switched off, templates added"); }

  // switch them on, our UPI ID and a manual rate (market rate comes from the server)
  const methods = st.portal.methods.map(m => ["upi", "offline", "localbank"].includes(m.id) ? Object.assign({}, m, { enabled: true }, m.id === "upi" ? { upi_id: "abselglobal@okhdfc" } : {}) : m);
  throws(() => crm.saveSettings(ADMIN, { portal: { methods: methods.map(m => m.id === "upi" ? Object.assign({}, m, { upi_id: "not a upi" }) : m) } }), /isn't a UPI ID/, "a wrong UPI ID is refused in settings");
  crm.saveSettings(ADMIN, { portal: { methods, fx: { mode: "auto", deposit_margin: 1, withdraw_margin: 1 } }, mt5: { account_creation_enabled: true, money_enabled: true } });
  ok(crm.fxInr() === null, "no rate yet: nothing to convert");
  crm.setFxAuto(85.5, "test feed");
  const r = crm.fxInr();
  ok(r.base === 85.5 && r.deposit === 86.36 && r.withdraw === 84.65, "market rate with a 1% margin: client pays ₹86.36, receives ₹84.65 per USD");
  crm.saveSettings(ADMIN, { portal: { fx: { mode: "manual", manual_inr: 84, deposit_margin: 0, withdraw_margin: 0 } } });
  ok(crm.fxInr().deposit === 84 && crm.fxInr().source === "manual", "a manual rate overrides the market rate");
  throws(() => crm.saveSettings(ADMIN, { portal: { fx: { mode: "manual", manual_inr: 0 } } }), /manual rate/, "manual mode needs a rate");
  crm.saveSettings(ADMIN, { portal: { fx: { mode: "auto", deposit_margin: 0, withdraw_margin: 0 } }, account_types: undefined });
  crm.saveSettings(ADMIN, { portal: { account_types: crm.getSettings().portal.account_types.map(t => t.id === "ecn" ? Object.assign({}, t, { mt5_group: G }) : t) } });

  /* ---------- a client ---------- */
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  const reg = crm.portalRegister({ first_name: "Arjun", last_name: "Mehta", email: "arjun@example.com", dial_code: "+91", phone: "9876543210", country: "India", password: "Client-pass-2026", terms: true });
  const C = { id: reg.client.id }; crm.portalVerifyEmail(reg.verify_token);
  crm.portalUploadKyc(C, { kind: "kyc_id", data: PNG }); crm.portalUploadKyc(C, { kind: "kyc_address", data: PNG }); crm.decideKyc(ADMIN, C.id, "approved");
  const q = crm.portalRequestAccount(C, { type: "ecn" }); await execute(ctx, crm.mt5AccountCreate(OPS, q.id).op);
  const acc = store.get("accounts", q.id), A = () => mock.state.accounts.get(String(acc.login)) || {};
  const me = crm.portalMe(C);
  ok(me.config.methods.some(m => m.id === "upi" && m.upi_id === "abselglobal@okhdfc") && me.config.method_fields.localbank.withdraw.some(f => f.k === "ifsc") && me.config.fx.deposit === 85.5, "the client area gets the methods, their fields and the rate");

  /* ---------- deposits ---------- */
  throws(() => crm.portalDeposit(C, { account_id: acc.id, method: "upi", amount: 100, fields: { upi_id: "arjun" } }), /UPI ID you paid from: “arjun” doesn't look right/, "UPI deposit: a wrong UPI ID is pointed out");
  throws(() => crm.portalDeposit(C, { account_id: acc.id, method: "upi", amount: 100, fields: { upi_id: "arjun@okicici", utr: "123" } }), /UTR/, "…and a wrong UTR");
  throws(() => crm.portalDeposit(C, { account_id: acc.id, method: "upi", amount: 100, fields: { upi_id: "arjun@okicici" } }), /Enter UTR \/ transaction ID/, "…the UTR / transaction ID is required");
  throws(() => crm.portalDeposit(C, { account_id: acc.id, method: "upi", amount: 100, fields: { upi_id: "arjun@okicici", utr: "412345678901" } }), /screenshot/, "…and the payment screenshot");
  const d1 = crm.portalDeposit(C, { account_id: acc.id, method: "upi", amount: 100, fields: { upi_id: "arjun@okicici", utr: "412345678901" }, proof: { name: "upi.png", data: PNG } });
  ok(d1.fx && d1.fx.local_amount === 8550 && d1.fx.rate === 85.5 && store.get("payments", d1.id).pay_fields.upi_id === "arjun@okicici" && store.get("payments", d1.id).proof_file_id, "UPI deposit $100 = ₹8,550, with the UPI ID, UTR and screenshot saved");
  throws(() => crm.portalDeposit(C, { account_id: acc.id, method: "offline", amount: 100, fields: { name: "Arjun Mehta", phone: "12345", city: "Pune", pincode: "411001" } }), /Mobile number/, "Offline deposit: the mobile number is checked");
  throws(() => crm.portalDeposit(C, { account_id: acc.id, method: "offline", amount: 100, fields: { name: "Arjun Mehta", phone: "9876543210", city: "Pune", pincode: "4110" } }), /Pincode/, "…and the pincode");
  const d2 = crm.portalDeposit(C, { account_id: acc.id, method: "offline", amount: 200, fields: { name: "Arjun Mehta", phone: "98765 43210", city: "Pune", pincode: "411001" } });
  ok(/Mobile number: 9876543210/.test(store.get("payments", d2.id).note) && store.get("payments", d2.id).pay_fields.pincode === "411001", "Offline deposit saved with name, number, city and pincode");
  throws(() => crm.portalDeposit(C, { account_id: acc.id, method: "localbank", amount: 100 }), /payment method/, "Local bank transfer isn't offered for deposits");
  // completing a UPI deposit works as before (credited in MT5 with DEP <ref>)
  let rr = crm.decidePayment(OPS, d1.id, "complete", { amount: 100, reference: "412345678901" }); await execute(ctx, rr.op);
  ok(store.get("payments", d1.id).status === "completed" && A().Balance === 100, "UPI deposit completed and credited in MT5 as before");
  rr = crm.decidePayment(OPS, d2.id, "complete", { amount: 200, reference: "CASH-77" }); await execute(ctx, rr.op);
  ok(A().Balance === 300, "Offline deposit completed");

  /* ---------- withdrawals ---------- */
  throws(() => crm.portalWithdraw(C, { account_id: acc.id, method: "localbank", amount: 50, fields: { bank_name: "HDFC Bank", ifsc: "HDFC123", account_name: "Arjun Mehta", account_number: "50100123456789", account_number2: "50100123456789" } }), /IFSC code/, "Local bank: a wrong IFSC is pointed out");
  throws(() => crm.portalWithdraw(C, { account_id: acc.id, method: "localbank", amount: 50, fields: { bank_name: "HDFC Bank", ifsc: "hdfc0001234", account_name: "Arjun Mehta", account_number: "50100123456789", account_number2: "50100123456780" } }), /don't match/, "…and account numbers that don't match");
  const w1 = crm.portalWithdraw(C, { account_id: acc.id, method: "localbank", amount: 50, fields: { bank_name: "HDFC Bank", ifsc: "hdfc0001234", account_name: "Arjun Mehta", account_number: "5010 0123 4567 89", account_number2: "50100123456789" } });
  const pw1 = store.get("payments", w1.id);
  ok(pw1.pay_fields.ifsc === "HDFC0001234" && !pw1.pay_fields.account_number2 && pw1.fx.local_amount === 4275 && /IFSC code: HDFC0001234/.test(pw1.payout_details), "Local bank withdrawal: IFSC in capitals, ₹4,275, details saved (no duplicate account number)");
  ok(crm.portalMe(C).config.last_payout.localbank.ifsc === "HDFC0001234", "the details are filled in next time");
  // approval debits MT5 with the method marked
  rr = crm.decidePayment(OPS, w1.id, "approve"); await execute(ctx, rr.op);
  const deal = mock.state.deals.filter(d => String(d.Login) === String(acc.login)).pop();
  ok(A().Balance === 250 && deal.Comment === `WD ${w1.reference} IMPS` && deal.Profit === -50, `approval debits MT5 as a withdrawal marked “WD ${w1.reference} IMPS”`);
  // marking paid needs the UTR and date
  throws(() => crm.decidePayment(OPS, w1.id, "complete", { reference: "anything", mt5_ticket: store.get("payments", w1.id).mt5_debited.ticket }), /UTR/, "Mark paid without the UTR is refused");
  throws(() => crm.decidePayment(OPS, w1.id, "complete", { paid: { utr: "HDFCN5", date: "2099-01-01" }, mt5_ticket: store.get("payments", w1.id).mt5_debited.ticket }), /future/, "a future transfer date is refused");
  crm.decidePayment(OPS, w1.id, "complete", { paid: { utr: "hdfcn52634789", date: "2026-12-22" }, mt5_ticket: store.get("payments", w1.id).mt5_debited.ticket });
  const pw1b = store.get("payments", w1.id);
  ok(pw1b.status === "completed" && pw1b.paid_fields.utr === "HDFCN52634789" && /HDFCN52634789/.test(pw1b.ext_reference || "") && A().Balance === 250, "paid with UTR HDFCN52634789: completed, not debited twice");
  ok(store.all("messages").some(m => /Withdrawal sent/.test(m.subject || "") && /HDFCN52634789/.test(m.body || "")), "the client's “withdrawal paid” email includes the UTR");
  // UPI and cash withdrawals
  const w2 = crm.portalWithdraw(C, { account_id: acc.id, method: "upi", amount: 20, fields: { upi_id: "arjun@okicici" } });
  rr = crm.decidePayment(OPS, w2.id, "approve"); await execute(ctx, rr.op);
  ok(mock.state.deals.filter(d => String(d.Login) === String(acc.login)).pop().Comment === `WD ${w2.reference} UPI`, "UPI withdrawal marked “WD … UPI” in MT5");
  throws(() => crm.decidePayment(OPS, w2.id, "complete", { paid: { utr: "12345" } }), /UTR number/, "the UPI UTR must be 12 digits");
  crm.decidePayment(OPS, w2.id, "complete", { paid: { utr: "512345678901", paid_from: "abselglobal@okhdfc" }, mt5_ticket: store.get("payments", w2.id).mt5_debited.ticket });
  ok(store.get("payments", w2.id).status === "completed", "UPI withdrawal paid");
  const w3 = crm.portalWithdraw(C, { account_id: acc.id, method: "offline", amount: 60, fields: { name: "Arjun Mehta", phone: "9876543210", city: "Pune", pincode: "411001" } });
  rr = crm.decidePayment(OPS, w3.id, "approve"); await execute(ctx, rr.op);
  ok(mock.state.deals.filter(d => String(d.Login) === String(acc.login)).pop().Comment === `WD ${w3.reference} CASH`, "Offline withdrawal marked “WD … CASH”");
  crm.decidePayment(OPS, w3.id, "complete", { paid: { handed_by: "Fatima", receipt_no: "R-1001" }, mt5_ticket: store.get("payments", w3.id).mt5_debited.ticket });
  ok(store.get("payments", w3.id).paid_fields.handed_by === "Fatima", "cash payout recorded with who handed it over");
  // a method switched off disappears for clients; existing requests stay
  crm.saveSettings(ADMIN, { portal: { methods: crm.getSettings().portal.methods.map(m => m.id === "upi" ? Object.assign({}, m, { enabled: false }) : m) } });
  ok(!crm.portalMe(C).config.methods.some(m => m.id === "upi") && store.get("payments", w2.id), "a switched-off method disappears from the client area; old requests stay");
  throws(() => crm.portalWithdraw(C, { account_id: acc.id, method: "upi", amount: 5, fields: { upi_id: "arjun@okicici" } }), /Choose how you want to be paid/, "…and can't be used");
  // other methods unchanged
  const w4 = crm.portalWithdraw(C, { account_id: acc.id, method: "bank", amount: 5, details: "Arjun Mehta, HDFC, 5010…" });
  ok(store.get("payments", w4.id).payout_details && !store.get("payments", w4.id).pay_fields && !store.get("payments", w4.id).fx, "Bank wire works as before");

  /* ---------- bonus templates ---------- */
  const t = store.get("templates", "tpl_bonus_ftd"); t.subject = "🎉 {{first_name}}, your {{percent}}% bonus of {{amount}} is here"; store.put("templates", t);
  crm.saveBonusCampaign(MM, { kind: "ftd", name: "100% welcome", percent: 100, max_per_deposit: 1000, status: "active", require_kyc: true });
  const reg2 = crm.portalRegister({ first_name: "Priya", last_name: "Rao", email: "priya@example.com", dial_code: "+91", phone: "9876500000", country: "India", password: "Client-pass-2026", terms: true });
  const C2 = { id: reg2.client.id }; crm.portalVerifyEmail(reg2.verify_token);
  crm.portalUploadKyc(C2, { kind: "kyc_id", data: PNG }); crm.portalUploadKyc(C2, { kind: "kyc_address", data: PNG }); crm.decideKyc(ADMIN, C2.id, "approved");
  const q2 = crm.portalRequestAccount(C2, { type: "ecn" }); await execute(ctx, crm.mt5AccountCreate(OPS, q2.id).op);
  const dd = crm.portalDeposit(C2, { account_id: q2.id, method: "offline", amount: 300, fields: { name: "Priya Rao", phone: "9876500000", city: "Mumbai", pincode: "400001" } });
  rr = crm.decidePayment(OPS, dd.id, "complete", { amount: 300, reference: "CASH-1" }); await execute(ctx, rr.op);
  { const tw = store.get("templates", "tpl_wa_ftd_bonus"); tw.wa_template_name = "ftd_credit"; store.put("templates", tw); const aw = store.get("automations", "auto_wa_ftd_bonus"); aw.active = true; store.put("automations", aw); }
  const ap = crm.approveBonusClaims(MM, crm.listBonusClaims(MM, { status: "eligible" }).map(o => o.id)); for (const op of ap.ops) await execute(ctx, op);
  crm.tick(); const wam = store.all("messages").find(m => m.template_id === "tpl_wa_ftd_bonus");
  ok(wam && wam.wa_template.name === "ftd_credit" && wam.wa_template.params.join("|") === "Priya|$300|" + store.get("accounts", q2.id).login + "|$300", "first deposit bonus WhatsApp: name, bonus, MT5 login and deposit filled in");
  const mail = store.all("messages").find(m => m.to === "priya@example.com" && /bonus/.test(m.subject || ""));
  ok(mail && mail.subject === "🎉 Priya, your 100% bonus of $300 is here" && /first deposit of \$300/.test(mail.body), "the FTD bonus email uses the edited template with its variables");
  // take-back email off by default, on when switched on
  const ww = crm.portalWithdraw(C2, { account_id: q2.id, method: "offline", amount: 100, fields: { name: "Priya Rao", phone: "9876500000", city: "Mumbai", pincode: "400001" } });
  rr = crm.decidePayment(OPS, ww.id, "approve"); await execute(ctx, rr.op); for (const op of crm.takeQueuedMoney()) await execute(ctx, op);
  ok(store.all("mt5_ops").some(o => o.bonus_back && o.status === "done") && !store.all("messages").some(m => m.to === "priya@example.com" && /Bonus credit adjusted/.test(m.subject || "")), "bonus taken back on withdrawal; no email while that template is off");
  const tb = store.get("templates", "tpl_bonus_back"); tb.active = true; store.put("templates", tb);
  const ww2 = crm.portalWithdraw(C2, { account_id: q2.id, method: "offline", amount: 60, fields: { name: "Priya Rao", phone: "9876500000", city: "Mumbai", pincode: "400001" } });
  rr = crm.decidePayment(OPS, ww2.id, "approve"); await execute(ctx, rr.op); for (const op of crm.takeQueuedMoney()) await execute(ctx, op);
  ok(store.all("messages").some(m => m.to === "priya@example.com" && /Bonus credit adjusted/.test(m.subject || "") && new RegExp(ww2.reference).test(m.body)), "switched on, the take-back email is sent with the withdrawal reference");
} finally { await mock.close(); }
console.log(`✔ UPI / Offline / Local bank + bonus emails: ${passed} checks passed (methods off until switched on, fields checked, USD→INR with margins, MT5 marking WD … UPI/IMPS/CASH, UTR when paid, templates)`);
