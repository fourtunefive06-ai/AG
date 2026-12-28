// Ops phone app: the feed, the checks computed from real data, and the server-side gate before every approval (Dec 28).
//   node tools/ops-app-test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
let T = Date.parse("2026-12-28T08:00:00Z");
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)), mt5Mode: () => "api" });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin One", username: "admin1", role: "admin", password: "Strong-pass-123", must_change_password: false });
const ADMIN2 = crm.saveUser(ADMIN, { name: "Admin Two", username: "admin2", role: "admin", password: "Strong-pass-124", must_change_password: false });
const OPS = crm.saveUser(ADMIN, { name: "Omar Ops", username: "omar", role: "operations", password: "Strong-pass-321", must_change_password: false });
const AGENT = crm.saveUser(ADMIN, { name: "Sam Agent", username: "sam", role: "agent", password: "Strong-pass-654", must_change_password: false });
const MM = crm.saveUser(ADMIN, { name: "Mia Mkt", username: "mia", role: "marketing_manager", password: "Strong-pass-655", must_change_password: false });
let k = 0, tk = 5000; const iso = t => new Date(t).toISOString(), D = 864e5;
const client = (first, last, o = {}) => { const r = crm.portalRegister({ first_name: first, last_name: last, email: (o.email || first.toLowerCase() + ++k + "@example.com"), dial_code: "+91", phone: o.phone || String(9800000000 + ++k), country: o.country || "India", password: "Client-pass-2026", terms: true });
  crm.portalVerifyEmail(r.verify_token); const x = store.get("clients", r.client.id); Object.assign(x, { dob: o.dob || "1990-05-01", address: "12 MG Road", city: "Pune" }, o.kyc ? { kyc: { status: o.kyc, submitted_at: iso(T - 3600e3) } } : {}); store.put("clients", x); return x; };
const doc = (x, kind) => store.put("files", { id: "F" + ++tk, client_id: x.id, kind, name: kind + ".jpg", type: "image/jpeg", size: 10, data: "data:image/jpeg;base64,AA==", review: "pending", created_at: iso(T) });
const account = (x, login, e = {}) => { const a = Object.assign({ id: "A" + login, client_id: x.id, lead_id: x.lead_id, kind: "live", type: "ecn", type_name: "ECN", status: "open", login, leverage: 100, currency: "USD", balance: 1000, equity: 1000, margin_free: 1000, created_at: iso(T - 20 * D), opened_at: iso(T - 2 * D) }, e); store.put("accounts", a); return a; };
const pay = (x, a, type, amount, status, at, e = {}) => { const p = Object.assign({ id: "P" + ++tk, type, client_id: x.id, account_id: a.id, amount, reference: (type === "deposit" ? "D-" : "W-") + tk, status, method: "localbank", method_kind: "localbank", method_name: "Local bank", created_at: iso(at), completed_at: status === "completed" ? iso(at) : null }, e); store.put("payments", p); return p; };
const item = (u, kind, id) => crm.opsItem(u, kind, id), check = (it, id) => (it.checks || []).find(c => c.id === id) || {};

/* ---------- KYC ---------- */
const kGood = client("Sneha", "Patel", { kyc: "pending" }); doc(kGood, "kyc_id"); doc(kGood, "kyc_address");
const kKid = client("Young", "Kumar", { kyc: "pending", dob: "2012-01-01" }); doc(kKid, "kyc_id"); doc(kKid, "kyc_address");
const kNoId = client("Nodoc", "Shah", { kyc: "pending" }); doc(kNoId, "kyc_address");
const kDup = client("Dup", "One", { kyc: "pending", phone: "9811122233" }); doc(kDup, "kyc_id"); doc(kDup, "kyc_address"); client("Dup", "Two", { phone: "9811122233" });
let f = crm.opsFeed(OPS);
ok(f.items.filter(i => i.kind === "kyc").length === 4 && f.counts.kyc === 4, "feed: the 4 KYC files waiting");
let it = item(OPS, "kyc", kGood.id);
ok(check(it, "doc_id").status === "pass" && check(it, "age").status === "pass" && check(it, "identity").status === "pass" && check(it, "photo").status === "manual", "KYC: documents, age and identity computed; the photo is a manual check");
throws(() => crm.opsGate(OPS, "kyc", kGood.id, "approved", {}), /Tick what you checked/, "KYC: approving needs the manual checks ticked");
ok(crm.opsGate(OPS, "kyc", kGood.id, "approved", { manual_ok: true }).checked, "KYC: all clear + ticked → allowed");
throws(() => crm.opsGate(OPS, "kyc", kKid.id, "approved", { manual_ok: true, override: "looks fine to me" }), /Can't approve: Client is 18 or older/, "KYC: under 18 is a hard stop, no override");
throws(() => crm.opsGate(OPS, "kyc", kNoId.id, "approved", { manual_ok: true, override: "client says later" }), /ID document uploaded/, "KYC: no ID document is a hard stop");
it = item(OPS, "kyc", kDup.id); ok(check(it, "identity").status === "fail" && /Dup Two/.test(check(it, "identity").detail), "KYC: same phone as another client is shown by name");
throws(() => crm.opsGate(OPS, "kyc", kDup.id, "approved", { manual_ok: true }), /Write why you approve anyway/, "KYC: a duplicate needs a written reason");
ok(crm.opsGate(OPS, "kyc", kDup.id, "approved", { manual_ok: true, override: "Brothers share one phone, checked by call" }).soft.includes("identity"), "KYC: approved anyway with a reason (logged)");
ok(store.all("logins").some(e => e.event === "ops_override" && /Brothers share one phone/.test(e.detail || "")), "override written to the security log with the reason");
ok(crm.opsGate(OPS, "kyc", kKid.id, "rejected", { reason: "Under 18" }).checked === false, "rejecting needs no checks");

/* ---------- account opening ---------- */
const aNoKyc = client("Neha", "Joshi", { kyc: "pending" }), aOk = client("Karan", "Desai", { kyc: "approved" });
store.put("accounts", { id: "RQ1", client_id: aNoKyc.id, kind: "live", type: "ecn", type_name: "ECN", status: "requested", leverage: 100, currency: "USD", created_at: iso(T) });
store.put("accounts", { id: "RQ2", client_id: aOk.id, kind: "live", type: "ecn", type_name: "ECN", status: "requested", leverage: 100, currency: "USD", created_at: iso(T) });
it = item(OPS, "account", "RQ1"); ok(check(it, "kyc").status === "fail" && check(it, "kyc").hard, "account: live without approved KYC is a hard stop");
throws(() => crm.opsGate(OPS, "account", "RQ1", "approve", { override: "client in a hurry" }), /KYC approved/, "account: no override for KYC");
it = item(OPS, "account", "RQ2"); ok(check(it, "kyc").status === "pass", "account: KYC approved shown from the client record");

/* ---------- joining bonus claim ---------- */
const camp = crm.saveBonusCampaign(MM, { kind: "joining", name: "Welcome $30", amount: 30, status: "active", require_kyc: true, starts_on: "2026-12-01" });
const bOk = client("Meera", "Iyer", { kyc: "approved" }), bNoKyc = client("Rohit", "Verma", { kyc: "pending" });
const accB = account(bOk, "44590"), accB2 = account(bNoKyc, "44611");
const claim = (x, a, amount = 30, e = {}) => { const o = Object.assign({ id: "MO" + ++tk, kind: "money", account_id: a.id, client_id: x.id, login: a.login, type: "credit", direction: "in", amount, campaign_id: camp.id, status: "eligible", approvals: [], created_at: iso(T) }, e); store.put("mt5_ops", o); return o; };
const c1 = claim(bOk, accB), c2 = claim(bNoKyc, accB2), c3 = claim(bOk, accB, 300);
it = item(MM, "bonus", c1.id); ok(["campaign", "account", "kyc", "once", "amount", "opened", "identity"].every(id => check(it, id).status === "pass"), "joining bonus: campaign running, account open, KYC approved, first claim, right amount, opened in the campaign, no duplicate");
ok(check(item(OPS, "bonus", c2.id), "kyc").status === "fail", "joining bonus: KYC pending shown as failed (not 'approved')");
throws(() => crm.opsGate(OPS, "bonus", c2.id, "approve", { override: "will do KYC later" }), /KYC approved/, "joining bonus: KYC not approved is a hard stop");
throws(() => crm.opsGate(OPS, "bonus", c3.id, "approve", {}), /campaign amount|First claim/, "joining bonus: wrong amount / second claim for the same client is a hard stop");
const bPend = pay(bOk, accB, "withdrawal", 20, "pending", T - 3600e3, { pay_fields: { account_name: "Meera Iyer", account_number: "1234567890" } });
it = item(OPS, "bonus", c1.id); ok(check(it, "no_wd").status === "warn", "joining bonus: a withdrawal request is flagged");

/* ---------- Quick Start instant bonus: only when clean ---------- */
const qClean = client("Nisha", "Verma", { kyc: "approved" }), aq1 = account(qClean, "44801");
const qDupA = client("Dev", "Kumar", { kyc: "approved", phone: "9822233344" }), aq2 = account(qDupA, "44802"); client("Dev", "Other", { phone: "9822233344" });
const k1 = claim(qClean, aq1), k2 = claim(qDupA, aq2);
const split = crm.qsBonusSplit(OPS, [k1.id, k2.id]);
ok(split.clean.join() === k1.id && split.held.length === 1 && split.held[0].id === k2.id && /same phone or email/i.test(store.get("mt5_ops", k2.id).held_reason), "Quick Start: clean bonus goes at once; same-phone bonus is held with the reason");
ok(item(OPS, "bonus", k2.id).facts.some(([k]) => /Held/.test(k)), "held reason shown in the ops app");
/* ---------- FTD bonus: chargeback and amount ---------- */
const ftd = crm.saveBonusCampaign(MM, { kind: "ftd", name: "FTD 50%", percent: 50, max_per_deposit: 500, status: "active", require_kyc: true, starts_on: "2026-12-01" });
const fx = client("Asha", "Rao", { kyc: "approved" }), afx = account(fx, "44700"), dep = pay(fx, afx, "deposit", 200, "completed", T - D);
const fc = { id: "MO" + ++tk, kind: "money", account_id: afx.id, client_id: fx.id, login: afx.login, type: "credit", direction: "in", amount: 100, campaign_id: ftd.id, dep_payment_id: dep.id, deposit_amount: 200, percent: 50, status: "eligible", approvals: [], created_at: iso(T) };
store.put("mt5_ops", fc);
it = item(OPS, "bonus", fc.id); ok(check(it, "deposit").status === "pass" && check(it, "amount").status === "pass" && check(it, "first").status === "pass", "FTD bonus: deposit completed, 50% of $200 = $100, first deposit");
dep.chargeback = { at: iso(T), reason: "Bank reversal" }; store.put("payments", dep);
throws(() => crm.opsGate(OPS, "bonus", fc.id, "approve", { override: "x".repeat(10) }), /charged back/, "FTD bonus: a charged-back deposit is a hard stop");

/* ---------- withdrawal: M4 payout to another person ---------- */
const wx = client("Imran", "Khan", { kyc: "approved" }), awx = account(wx, "44024", { margin_free: 400 }); pay(wx, awx, "deposit", 500, "completed", T - 3 * D);
const wd = pay(wx, awx, "withdrawal", 450, "pending", T - 600e3, { pay_fields: { bank_name: "HDFC", ifsc: "HDFC0001234", account_name: "Suresh Shah", account_number: "123456789012" } });
crm.riskWithdrawal(wd.id);
it = item(OPS, "withdrawal", wd.id);
ok(check(it, "risk_M4").status === "fail" && check(it, "funds").status === "fail" && it.urgent, "withdrawal: M4 name mismatch and not enough free money shown, marked urgent");
throws(() => crm.opsGate(OPS, "withdrawal", wd.id, "approve", {}), /Write why you approve anyway/, "withdrawal with a High alert needs a written reason");
store.put("payments", Object.assign(store.get("payments", wd.id), { approvals: [{ by: OPS.id, at: iso(T) }], status: "first_approved" }));
ok(!crm.opsFeed(OPS).items.some(i => i.id === wd.id), "withdrawal I already approved leaves my feed (needs a second person)");

/* ---------- deposit: duplicate UTR ---------- */
const dx = client("Priya", "Shah", { kyc: "approved" }), adx = account(dx, "44577");
pay(dx, adx, "deposit", 100, "completed", T - 5 * D, { method: "upi", method_name: "UPI", pay_fields: { upi_id: "priya@okhdfc", utr: "412345678901" } });
const dd = pay(dx, adx, "deposit", 100, "pending", T - 300e3, { method: "upi", method_name: "UPI", pay_fields: { upi_id: "priya@okhdfc", utr: "412345678901" } });
it = item(OPS, "deposit", dd.id); ok(check(it, "ref_unique").status === "fail" && check(it, "ref_unique").hard && check(it, "received").status === "manual", "deposit: UTR already used on a completed deposit is a hard stop; money received is a manual check");
throws(() => crm.opsGate(OPS, "deposit", dd.id, "complete", { manual_ok: true, override: "client paid twice" }), /not used on another deposit/, "deposit: duplicate UTR can't be confirmed");

/* ---------- manual money: second admin only ---------- */
const mx = client("Lata", "Iyer", { kyc: "approved" }), amx = account(mx, "44501");
store.put("mt5_ops", { id: "MOM1", kind: "money", account_id: amx.id, login: amx.login, type: "balance", direction: "in", amount: 250, reason: "Refund of wrong fee", status: "awaiting_approval", by: ADMIN.id, approvals: [{ by: ADMIN.id, at: iso(T), role: "admin" }], created_at: iso(T) });
ok(!crm.opsFeed(OPS).items.some(i => i.kind === "money"), "manual money: not in operations' feed (admins only)");
throws(() => crm.opsGate(ADMIN, "money", "MOM1", "approve", {}), /didn't enter or approve/, "manual money: the admin who entered it can't approve it");
ok(crm.opsGate(ADMIN2, "money", "MOM1", "approve", {}).checked, "manual money: another admin can");

/* ---------- risk, roles, ping ---------- */
crm.riskRun();
throws(() => crm.opsFeed(AGENT), /ops app is for/, "sales agents can't use the ops app");
const ping = crm.opsPing(OPS); ok(ping.urgent.some(i => i.kind === "risk") && !ping.urgent.some(i => i.kind === "kyc"), "ping: High risk alerts ring, KYC is in the quiet count");
ok(typeof ping.total === "number" && ping.counts && Array.isArray(ping.urgent), "ping: counts, total and urgent list");
ok(crm.opsFeed(OPS).items.every(i => i.checks === undefined && (i.summary === null || typeof i.summary.fail === "number")), "feed sends a summary per item, not the whole check list");

/* ---------- $100 sales bonus: KYC must be the real approval ---------- */
const lx = client("Vikram", "Singh", { kyc: "pending" }), lead = store.get("leads", lx.lead_id);
lead.stage = "kyc"; lead.checklist = Object.assign({}, lead.checklist, { kyc_approved: { at: iso(T), by: AGENT.id } }); store.put("leads", lead);
const s = store.get("settings", "app") || store.all("settings")[0]; s.bonus = Object.assign({}, s.bonus, { enabled: true, require_kyc: true }); store.put("settings", s);
let el = crm.bonusEligibility(ADMIN, lead.id); ok(el.checks.find(c => c.id === "kyc").ok === false, "$100 bonus: lead moved to 'KYC verified' by sales but client KYC pending → not eligible");
lx.kyc = { status: "approved" }; store.put("clients", lx);
el = crm.bonusEligibility(ADMIN, lead.id); ok(el.checks.find(c => c.id === "kyc").ok === true, "$100 bonus: client KYC approved → eligible");
/* ---------- groups, MT5 logins, transfers ---------- */
const feed = crm.opsFeed(OPS).items;
ok(feed.filter(i => i.kind === "risk").every(i => ["High", "Medium", "Watch"].includes(i.group) && i.client) && feed.some(i => i.kind === "risk" && i.login === "44024") && feed.some(i => i.kind === "risk" && i.client === "Dev Kumar" && i.login === "44802"), "risk rows carry severity group, client name and MT5 login (from the alert or the client's live account)");
ok(feed.filter(i => i.kind === "bonus").every(i => ["joining", "ftd", "redeposit"].includes(i.group) && i.login), "bonus rows carry their bonus type and MT5 login");
ok(feed.filter(i => i.kind === "withdrawal" || i.kind === "deposit").every(i => i.group === i.kind && i.login), "money rows carry their type and MT5 login");
const tx = client("Tara", "Menon", { kyc: "approved" }), ta = account(tx, "55101"), tb = account(tx, "55102");
const tp = pay(tx, ta, "transfer", 120, "pending", T - 3600e3, { to_account_id: tb.id, reference: "T-77" });
let ti = crm.opsFeed(OPS).items.find(i => i.kind === "transfer" && i.id === tp.id);
ok(ti && ti.group === "transfer" && ti.login === "55101 → 55102", "transfer shows in Money with both MT5 logins");
it = item(OPS, "transfer", tp.id); ok(it.what && /MT5 Manager/.test(it.what) && it.actions.some(a => a.id === "complete"), "transfer detail explains what to do and offers Mark done");
throws(() => crm.opsGate(OPS, "transfer", tp.id, "complete", {}), /./, "transfer: can't mark done without the MT5 check or a reason");
ok(crm.opsGate(OPS, "transfer", tp.id, "reject", { reason: "Client cancelled" }), "transfer: reject passes the gate with a reason");
console.log(`✔ Ops app: ${n} checks passed`);
