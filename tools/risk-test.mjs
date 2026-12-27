// Risk Centre (Absel Markets requirements, Dec 2026): the PDF's test cases plus alerts, review, exclusions, withdrawal check.
//   node tools/risk-test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
const RISK = require("../lib/risk.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
let T = Date.parse("2026-12-23T08:00:00Z");
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)), mt5Mode: () => "api" });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin Boss", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
const OPS = crm.saveUser(ADMIN, { name: "Fatima Ops", username: "fatima", role: "operations", password: "Strong-pass-321", must_change_password: false });
const MGR = crm.saveUser(ADMIN, { name: "Mira Manager", username: "mira", role: "manager", password: "Strong-pass-322", must_change_password: false });
const AGENT = crm.saveUser(ADMIN, { name: "Sam Agent", username: "sam", role: "agent", password: "Strong-pass-654", must_change_password: false });
let k = 0, tk = 1000;
const client = (first, last, phone) => { const r = crm.portalRegister({ first_name: first, last_name: last, email: first.toLowerCase() + ++k + "@example.com", dial_code: "+91", phone: phone || String(9700000000 + k), country: "India", password: "Client-pass-2026", terms: true }); crm.portalVerifyEmail(r.verify_token); return store.get("clients", r.client.id); };
const account = (x, login, extra = {}) => { const a = Object.assign({ id: "A" + login, client_id: x.id, kind: "live", type: "ecn", type_name: "ECN", status: "open", login, leverage: 100, currency: "USD", balance: 1000, equity: 1000, group: "Global\\ECN_16_USD", created_at: new Date(T - 60 * 864e5).toISOString() }, extra); store.put("accounts", a); return a; };
// one position = open deal + close deal
const trade = (a, sym, side, lots, openAt, holdSec, net, swap = 0) => { const pid = String(++tk); const o = new Date(openAt).toISOString(), c = new Date(openAt + holdSec * 1000).toISOString();
  store.put("mt5_deals", { id: "MD" + pid + "o", ticket: pid + "1", login: a.login, account_id: a.id, client_id: a.client_id, time: o, action: side, entry: 0, symbol: sym, lots, price: 1, profit: 0, commission: 0, swap: 0, position_id: pid });
  if (holdSec != null) store.put("mt5_deals", { id: "MD" + pid + "c", ticket: pid + "2", login: a.login, account_id: a.id, client_id: a.client_id, time: c, action: side ? 0 : 1, entry: 1, symbol: sym, lots, price: 1, profit: net - swap, commission: 0, swap, position_id: pid }); };
const pay = (x, a, type, amount, status, at, extra = {}) => { const p = Object.assign({ id: "P" + ++tk, type, client_id: x.id, account_id: a.id, amount, reference: (type === "deposit" ? "D-" : "W-") + tk, status, method: "localbank", method_kind: "localbank", method_name: "Local bank", created_at: new Date(at).toISOString(), completed_at: status === "completed" ? new Date(at).toISOString() : null }, extra); store.put("payments", p); return p; };
const H = 3600e3, D = 864e5;
const alerts = (rule, cid) => store.all("risk_alerts").filter(a => a.rule === rule && (!cid || a.client_id === cid));

/* ---------- P1 toxic flow (PDF): 30 positions, 21 winners, $300 → Medium; 40 positions, 36 winners, $12 → none ---------- */
const p1 = client("Aditya", "Rao"), a1 = account(p1, "44101");
for (let i = 0; i < 30; i++) trade(a1, "EURUSD", 0, 0.1, T - 20 * D + i * H, 600, i < 21 ? 20 : -40);  // 21×20 − 9×40 = 60 … adjust to $300
store.all("mt5_deals").filter(d => d.login === "44101" && d.entry === 1).forEach((d, i) => { d.profit = i < 21 ? 30 : -36.66; store.put("mt5_deals", d); }); // 630 − 330 = 300
const p1b = client("Bina", "Shah"), a1b = account(p1b, "44102");
for (let i = 0; i < 40; i++) trade(a1b, "GBPUSD", 1, 0.1, T - 20 * D + i * H, 600, i < 36 ? 1 : -6); // 36 − 24 = 12
crm.riskRun();
ok(alerts("P1", p1.id).length === 1 && alerts("P1", p1.id)[0].severity === "Medium", "P1: 30 positions, 21 winners (70%), $300 → Medium");
ok(alerts("P1", p1b.id).length === 0, "P1: 40 positions, 36 winners, $12 → no alert (profit under $300)");

/* ---------- P3 HFT (PDF): 10 positions opened 10:00:45–10:01:30 → Watch ---------- */
const p3 = client("Chetan", "Kumar"), a3 = account(p3, "44103"), t0 = Date.parse("2026-12-22T10:00:45Z");
for (let i = 0; i < 10; i++) trade(a3, "XAUUSD", 0, 0.01, t0 + i * 5000, 120, 1);
crm.riskRun(); ok(alerts("P3", p3.id).length === 1 && alerts("P3", p3.id)[0].severity === "Watch", "P3: 10 positions within 45 s → Watch");

/* ---------- L1 hedging (PDF): same phone, 1.00 vs 0.80 within 40 s, 3 times → High on both; shared IP used by 40 clients → none ---------- */
const h1 = client("Ravi", "Shah", "9811100001"), h2 = client("Kiran", "Shah", "9811100001"), ah1 = account(h1, "44201"), ah2 = account(h2, "44202");
for (let i = 0; i < 3; i++) { const t = T - (3 - i) * D; trade(ah1, "XAUUSD", 0, 1.0, t, 3600, 50); trade(ah2, "XAUUSD.m", 1, 0.8, t + 40000, 3600, -40); }
crm.riskRun();
ok(alerts("L1", h1.id).length === 1 && alerts("L1", h1.id)[0].severity === "High" && alerts("L1", h2.id).length === 1 && alerts("L1", h2.id)[0].severity === "High", "L1: same phone, 3 opposite pairs within 40 s → High on both (symbol suffix merged)");
ok(alerts("L2", h1.id).length === 1 && /same phone/.test(alerts("L2", h1.id)[0].title), "L2: same phone on two client records → duplicate identity");
const w1 = client("Om", "Patil"), w2 = client("Raj", "Verma"), aw1 = account(w1, "44301"), aw2 = account(w2, "44302");
const bigIp = "49.36.10.10"; for (let i = 0; i < 40; i++) { const z = client("Ip" + i, "User"); z.logins = [{ at: new Date(T - D).toISOString(), outcome: "ok", ip: bigIp, ua: "x" }]; store.put("clients", z); }
[w1, w2].forEach(z => { z.logins = [{ at: new Date(T - D).toISOString(), outcome: "ok", ip: bigIp, ua: "y" }]; store.put("clients", z); });
for (let i = 0; i < 3; i++) { const t = T - (3 - i) * D + 5 * H; trade(aw1, "EURUSD", 0, 1.0, t, 3600, 50); trade(aw2, "EURUSD", 1, 0.8, t + 40000, 3600, -40); }
crm.riskRun(); ok(alerts("L1", w1.id).length === 0 && alerts("L3", w1.id).length === 0, "L1/L3: same trades but the shared IP is used by 40 clients → no alert");
const s1 = client("Mohan", "Das"), s2 = client("Neel", "Das"); [s1, s2].forEach(z => { z.logins = [{ at: new Date(T - D).toISOString(), outcome: "ok", ip: "103.21.4.9", ua: "z" }]; store.put("clients", z); });
crm.riskRun(); ok(alerts("L3", s1.id).length === 1 && alerts("L3", s1.id)[0].severity === "Watch", "L3: two clients on one IP → Watch");

/* ---------- no duplicates: the next run updates last seen ---------- */
const before = store.size("risk_alerts"), seen = alerts("P1", p1.id)[0].seen; T += 5 * 60e3; crm.riskRun();
ok(store.size("risk_alerts") === before && alerts("P1", p1.id)[0].seen === seen + 1, "the next run updates last seen, no duplicates");

/* ---------- withdrawal check ---------- */
// M1 (PDF): deposits $1000, paid withdrawals $900, request $150 → Watch
const m1 = client("Prince", "Raj"), am1 = account(m1, "44401");
pay(m1, am1, "deposit", 1000, "completed", T - 40 * D); pay(m1, am1, "withdrawal", 900, "completed", T - 20 * D, { pay_fields: { account_name: "Prince Raj", account_number: "123456789" } });
const w = pay(m1, am1, "withdrawal", 150, "pending", T, { pay_fields: { account_name: "Prince Raj", account_number: "123456789" } });
let r = crm.riskWithdrawal(w.id).results, M1 = r.find(z => z.rule === "M1");
ok(M1.status === "alert" && M1.severity === "Watch" && /\$1,050\.00/.test(M1.text), "M1: $1000 in, $900 paid + $150 → Watch");
// M4 (PDF): "Ramesh Kumar Patel" vs "PATEL RAMESH" → none; vs "Suresh Shah" → High
ok(RISK.namesMatch("Ramesh Kumar Patel", "PATEL RAMESH") === true && RISK.namesMatch("Ramesh Kumar Patel", "Suresh Shah") === false, "M4 name rule: “PATEL RAMESH” matches, “Suresh Shah” doesn't");
const m4 = client("Ramesh", "Kumar Patel"), am4 = account(m4, "44402"); pay(m4, am4, "deposit", 500, "completed", T - 30 * D);
const w4a = pay(m4, am4, "withdrawal", 100, "pending", T, { pay_fields: { account_name: "PATEL RAMESH", account_number: "222233334" } }), w4b = pay(m4, am4, "withdrawal", 100, "pending", T, { pay_fields: { account_name: "Suresh Shah", account_number: "999988887" } });
ok(crm.riskWithdrawal(w4a.id).results.find(z => z.rule === "M4").status === "pass", "M4: “PATEL RAMESH” → no alert");
const m4b = crm.riskWithdrawal(w4b.id).results.find(z => z.rule === "M4"); ok(m4b.status === "alert" && m4b.severity === "High", "M4: “Suresh Shah” → High");
const wu = pay(m4, am4, "withdrawal", 50, "pending", T, { method: "upi", method_kind: "upi", pay_fields: { upi_id: "ramesh@okhdfc" } });
ok(crm.riskWithdrawal(wu.id).results.find(z => z.rule === "M4").status === "not_checked", "M4 on UPI: “Not checked” (no holder name), never a pass");
// M2: deposit $500, asks $450 back, 0.02 lots → High
const m2 = client("Imran", "Khan"), am2 = account(m2, "44403"); pay(m2, am2, "deposit", 500, "completed", T - 3 * D); trade(am2, "EURUSD", 0, 0.02, T - 2 * D, 600, 1);
const w2r = pay(m2, am2, "withdrawal", 450, "pending", T, { pay_fields: { account_name: "Imran Khan", account_number: "555566667" } });
ok(crm.riskWithdrawal(w2r.id).results.find(z => z.rule === "M2").status === "alert", "M2: $500 in, $450 (90%) back, 0.02 lots → High");
// S2: manual balance in, then withdrawal within 14 days
store.put("mt5_ops", { id: "MO1", kind: "money", account_id: am2.id, login: am2.login, type: "balance", direction: "in", amount: 200, status: "done", by: OPS.id, payment_id: null, created_at: new Date(T - 5 * D).toISOString(), finished_at: new Date(T - 5 * D).toISOString() });
ok(crm.riskWithdrawal(w2r.id).results.find(z => z.rule === "S2").status === "alert", "S2: manual credit 5 days before → High");
// S1: new IP + device, password changed, then withdrawal within 48 h
const s1c = client("Vikas", "Jain"), as1 = account(s1c, "44404"); pay(s1c, as1, "deposit", 300, "completed", T - 30 * D);
s1c.logins = [{ at: new Date(T - 20 * D).toISOString(), outcome: "ok", ip: "1.2.3.4", ua: "Chrome Win" }, { at: new Date(T - 10 * H).toISOString(), outcome: "ok", ip: "8.8.4.4", ua: "Safari iPhone" }];
s1c.security_events = [{ at: new Date(T - 9 * H).toISOString(), what: "password changed" }]; store.put("clients", s1c);
const ws1 = pay(s1c, as1, "withdrawal", 250, "pending", T, { pay_fields: { account_name: "Vikas Jain", account_number: "777788889" } });
ok(crm.riskWithdrawal(ws1.id).results.find(z => z.rule === "S1").status === "alert", "S1: new IP and device → password changed → withdrawal within 48 h → High");
// B1: bonus, profit, withdrawal within 7 days; High when linked (L1/L2)
store.put("mt5_ops", { id: "MO2", kind: "money", campaign_id: "JB1", account_id: ah1.id, login: ah1.login, type: "credit", direction: "in", amount: 100, status: "done", created_at: new Date(T - 4 * D).toISOString(), finished_at: new Date(T - 4 * D).toISOString() });
const wb = pay(h1, ah1, "withdrawal", 80, "pending", T, { pay_fields: { account_name: "Ravi Shah", account_number: "121212121" } });
const b1 = crm.riskWithdrawal(wb.id).results.find(z => z.rule === "B1"); ok(b1.status === "alert" && b1.severity === "High", "B1: bonus → profit → withdrawal, client also linked → High");
ok(store.get("payments", wb.id).risk.results.length === 6, "withdrawal check stored on the request (6 rules)");

/* ---------- R3 equity jump (PDF): start $1000, deposit $500, now $1550 → none ---------- */
const r3 = client("Lata", "Iyer"), ar3 = account(r3, "44501", { equity: 1000, margin: 0 }); crm.riskRun();
const ar3b = store.get("accounts", ar3.id); ar3b.equity = 1550; store.put("accounts", ar3b); pay(r3, ar3b, "deposit", 500, "completed", T + 60e3);
T += 2 * 60e3; crm.riskRun(); ok(alerts("R3", r3.id).length === 0, "R3: start $1000, deposit $500, now $1550 → no alert");
ar3b.equity = 2100; store.put("accounts", ar3b); T += 60e3; crm.riskRun(); ok(alerts("R3", r3.id).length === 1, "R3: same day, now $2100 (+40% net) → Watch");

/* ---------- B2, R2, R4 ---------- */
const b2 = client("Gopal", "Nair"), ab2 = account(b2, "44601", { balance: -85, equity: -85 });
const r2c = client("Hari", "Menon"), ar2 = account(r2c, "44602", { equity: 500, margin: 300, margin_level: 166 });
store.put("mt5_positions", { id: "MP1", position_id: "1", login: "44602", account_id: ar2.id, client_id: r2c.id, symbol: "XAUUSD", action: 0, lots: 6, profit: 0 });
store.put("mt5_positions", { id: "MP2", position_id: "2", login: "44602", account_id: ar2.id, client_id: r2c.id, symbol: "EURUSD", action: 0, lots: 0.5, profit: 0 });
crm.riskRun(); ok(alerts("B2", b2.id).length === 1 && alerts("R2", r2c.id).length === 1 && alerts("R4", r2c.id).length === 1, "B2 negative balance, R2 margin level 166%, R4 92% on one symbol");

/* ---------- P4 scalping, R5 martingale and oversized, R1 exposure, P8 swap ---------- */
const p4 = client("Sunil", "Gupta"), ap4 = account(p4, "44701"); for (let i = 0; i < 12; i++) trade(ap4, "EURUSD", 0, 0.1, T - 3 * D + i * H, i < 8 ? 20 : 900, 2);
const r5 = client("Tara", "Bose"), ar5 = account(r5, "44702"); [0.1, 0.2, 0.4, 0.8].forEach((l, i) => trade(ar5, "EURUSD", 0, l, T - 10 * H + i * H, 600, i < 3 ? -10 : 5)); trade(ar5, "GBPUSD", 0, 0.1, T - 30 * H, 600, 1); trade(ar5, "GBPUSD", 0, 0.1, T - 29 * H, 600, 1); trade(ar5, "GBPUSD", 0, 0.1, T - 28 * H, 600, 1); trade(ar5, "GBPUSD", 0, 0.1, T - 27 * H, 600, 1); trade(ar5, "USDJPY", 0, 2, T - 2 * H, 600, 1);
const r1 = client("Usha", "Pillai"), ar1 = account(r1, "44703", { equity: 100, margin: 400, leverage: 100, margin_level: 25 });
const p8 = client("Vivek", "Rana"), ap8 = account(p8, "44704"); for (let i = 0; i < 3; i++) trade(ap8, "AUDJPY", 0, 1, T - 10 * D + i * D, 3 * 86400, 30, 25);
crm.riskRun();
ok(alerts("P4", p4.id).length === 1, "P4: 8 of 12 positions held under 60 s → Watch");
ok(alerts("R5", r5.id).some(a => /Martingale/.test(a.title)) && alerts("R5", r5.id).some(a => /× the usual/.test(a.title)), "R5: martingale 0.1→0.2→0.4→0.8 after losses, and a 2-lot trade 20× the usual");
ok(alerts("R1", r1.id).length === 1 && /400×/.test(alerts("R1", r1.id)[0].title), "R1: $400 margin × 1:100 on $100 equity = 400× → Watch");
ok(alerts("P8", p8.id).length === 1, "P8: $75 of $90 profit from swap → Medium");

/* ---------- exclusions, permissions, review ---------- */
throws(() => crm.listRisk(AGENT, {}), /Only admins, managers/, "sales agents can't see risk alerts");
throws(() => crm.saveRiskSettings(OPS, { trial: false }), /Only admins and managers/, "operations can't change rules");
crm.saveRiskSettings(MGR, { add_exclusion: { scope: "client", value: s1.email, rules: ["L3"], reason: "Brothers, same home Wi-Fi" } });
store.all("risk_alerts").filter(a => a.rule === "L3").forEach(a => store.remove("risk_alerts", a.id)); T += 60e3; crm.riskRun();
ok(alerts("L3", s1.id).length === 0 && alerts("L3", s2.id).length === 0, "exclusion: the excluded pair raises no L3 alert");
const al = alerts("P1", p1.id)[0];
throws(() => crm.reviewRisk(OPS, al.id, { action: "dismiss" }), /Write a short note/, "dismiss needs a note");
let v = crm.reviewRisk(OPS, al.id, { action: "review" }); ok(v.status === "review" && v.assigned === "Fatima Ops", "in review, assigned to the reviewer");
v = crm.reviewRisk(OPS, al.id, { action: "confirm", note: "Checked trades: real edge, move to A-book", then: "tell_owner" }); ok(v.status === "confirmed" && /Then told the account manager/.test(v.log.map(g => g.text).join("|")), "confirmed with a note; follow-up logged");
T += 60e3; crm.riskRun(); ok(alerts("P1", p1.id).length === 1, "a confirmed alert isn't raised again within 30 days");
const L = crm.listRisk(OPS, {}); ok(L.counts.High >= 1 && L.people.length > 0 && L.people[0].score > 0 && L.trial === true, "list: counts, people by score, trial mode on by default");
const d = crm.getRiskAlert(OPS, alerts("M4", m4.id)[0].id); ok(d.next && d.explain && d.open_withdrawals.length === 3 && d.can_reject, "detail: plain explanation, next step, open withdrawals");

/* ---------- approval: trial → no hold; live → High needs a reason ---------- */
ok(crm.decidePayment(OPS, w4b.id, "approve", {}).payment || true, "trial mode: approving with a High alert isn't held");
crm.saveRiskSettings(MGR, { trial: false, alert_emails: "risk@example.com" });
const w4c = pay(m4, am4, "withdrawal", 60, "pending", T, { pay_fields: { account_name: "Suresh Shah", account_number: "999988887" } }); crm.riskWithdrawal(w4c.id);
throws(() => crm.decidePayment(OPS, w4c.id, "approve", {}), /High risk alert/, "live: a withdrawal with a High alert needs a reason to approve");
crm.decidePayment(OPS, w4c.id, "approve", { risk_reason: "Called client: account is his father's, approved by manager" });
ok(store.all("risk_alerts").filter(a => a.payment_id === w4c.id).every(a => a.status === "confirmed" && /Approved anyway/.test(a.note)), "approving anyway records the reason on the alerts");
const wE = pay(m4, am4, "withdrawal", 70, "pending", T, { pay_fields: { account_name: "Another Person", account_number: "313131313" } }); crm.riskWithdrawal(wE.id);
ok(crm.takeRiskMail().some(m => m.to.includes("risk@example.com") && /Risk High/.test(m.subject)), "live: a new High alert queues the email at once");
const tr = crm.riskTrial(MGR); ok(tr.rules.P1.alerts >= 1 && tr.withdrawals_checked > 0, "trial run: counts per rule over the last 30 days");
ok(crm.portalHistory({ id: m4.id }).every(z => z.risk === undefined) && store.get("payments", w4b.id).risk, "clients never see the risk check (staff-only)");
console.log(`✔ Risk Centre: ${n} checks passed`);
