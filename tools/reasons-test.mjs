// Reasons for rejecting withdrawals/deposits, declining accounts and blocking clients (Dec 29), and bonus credit removal on risk rejections.
//   node tools/reasons-test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
let T = Date.parse("2026-12-29T08:00:00Z");
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)), mt5Mode: () => "api" });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin One", username: "admin1", role: "admin", password: "Strong-pass-123", must_change_password: false });
const OPS = crm.saveUser(ADMIN, { name: "Omar Ops", username: "omar", role: "operations", password: "Strong-pass-321", must_change_password: false });
const AGENT = crm.saveUser(ADMIN, { name: "Sam Agent", username: "sam", role: "agent", password: "Strong-pass-654", must_change_password: false });
const MM = crm.saveUser(ADMIN, { name: "Mia Mkt", username: "mia", role: "marketing_manager", password: "Strong-pass-655", must_change_password: false });
let k = 0, tk = 100; const iso = t => new Date(t).toISOString();
const client = (first, last) => { const r = crm.portalRegister({ first_name: first, last_name: last, email: first.toLowerCase() + ++k + "@example.com", dial_code: "+91", phone: String(9800000000 + ++k), country: "India", password: "Client-pass-2026", terms: true });
  crm.portalVerifyEmail(r.verify_token); const x = store.get("clients", r.client.id); x.kyc = { status: "approved" }; store.put("clients", x); return x; };
const account = (x, login, credit) => store.put("accounts", { id: "A" + login, client_id: x.id, lead_id: x.lead_id, kind: "live", type: "ecn", type_name: "ECN", status: "open", login, leverage: 100, currency: "USD", credit, created_at: iso(T) });
const wd = (x, a, amount) => store.put("payments", { id: "P" + ++tk, type: "withdrawal", client_id: x.id, account_id: a.id, lead_id: x.lead_id, amount, reference: "W-" + tk, status: "pending", method: "upi", created_at: iso(T), approvals: [] });
const mails = (x, tpl) => store.all("messages").filter(m => m.lead_id === x.lead_id && m.template_id === tpl);

const camp = crm.saveBonusCampaign(MM, { kind: "joining", name: "Welcome $100", amount: 100, status: "active", require_kyc: true, starts_on: "2026-12-01" });
const x = client("Ravi", "Kumar"), a = account(x, "50001", 100);
store.put("mt5_ops", { id: "MOB1", kind: "money", account_id: a.id, client_id: x.id, login: a.login, type: "credit", direction: "in", amount: 100, campaign_id: camp.id, status: "done", created_at: iso(T - 864e5), finished_at: iso(T - 864e5) });

/* ---------- the list, risk-matched first ---------- */
let p = wd(x, a, 250);
let list = crm.reasonCatalog(OPS, "payment", null, p.id).reasons;
ok(list.length >= 10 && list.every(r => !r.id.startsWith("dp_")), "withdrawal: only withdrawal reasons");
ok(list[0].related.length === 0, "no risk on the client: catalogue order");
store.put("risk_alerts", { id: "RA1", client_id: x.id, rule: "B1", severity: "High", status: "new", created_at: iso(T) });
list = crm.reasonCatalog(OPS, "payment", null, p.id).reasons;
ok(list[0].id === "jb_multi" && list[0].related.includes("B1") && list[0].forfeit, "bonus-abuse alert open → bonus-risk reason first, marked to remove the bonus");
p.risk = { results: [{ rule: "M4", status: "alert" }] }; store.put("payments", p);
list = crm.reasonCatalog(OPS, "payment", null, p.id).reasons;
ok(list.find(r => r.id === "wd_third_party").related.includes("M4") && list.findIndex(r => r.id === "wd_third_party") < list.findIndex(r => r.id === "wd_margin"), "the withdrawal's own risk results count too");
ok(crm.opsItem(OPS, "withdrawal", p.id).reason_list[0].related.length, "ops app gets the same list, risk-matched first");
throws(() => crm.reasonCatalog(AGENT, "payment", null, p.id), /./, "sales can't see the reject list");

/* ---------- joining bonus: profit is withdrawable; reject only for risk activity ---------- */
const jb = client("Vikram", "Joshi"), ja = account(jb, "50010", 100);
store.put("mt5_ops", { id: "MOBJ", kind: "money", account_id: ja.id, client_id: jb.id, login: ja.login, type: "credit", direction: "in", amount: 100, campaign_id: camp.id, status: "done", created_at: iso(T - 864e5), finished_at: iso(T - 864e5) });
let jw = wd(jb, ja, 35); list = crm.reasonCatalog(OPS, "payment", null, jw.id).reasons;
ok(!list.some(r => /deposit needed|wd_refund_method|wd_no_trading/.test(r.id + r.label)), "no deposit: nothing says 'deposit first' or 'back to the deposit method'");
ok(list.filter(r => r.group === "Joining bonus: risk found").length === 7 && !list.some(r => ["wd_toxic", "wd_scalping", "wd_bonus_terms"].includes(r.id)), "bonus client: the seven bonus-risk reasons replace the general abuse ones");
store.put("risk_alerts", { id: "RAJ", client_id: jb.id, rule: "R5", severity: "High", status: "new", created_at: iso(T) });
list = crm.reasonCatalog(OPS, "payment", null, jw.id).reasons;
ok(list[0].id === "jb_oversize" && list[0].related.includes("R5") && list[0].forfeit && list[0].profit, "martingale alert → 'Oversized, all-in or martingale trading with the bonus' first");
const before = store.all("notifications").length;
crm.decidePayment(OPS, jw.id, "reject", { reason_id: "jb_oversize" });
jw = store.get("payments", jw.id);
ok(/oversized or all-in trading/.test(jw.reject_reason) && store.get("mt5_ops", jw.bonus_forfeit_op).amount === 100, "rejected with the risk text; bonus credit removed");
ok(store.all("notifications").slice(before).some(z => /cancel the profit made with the bonus/.test(z.text || z.message || "")), "ops and admins reminded to cancel the bonus profit (balance needs two admins)");
const nb = client("Plain", "Client"), na = account(nb, "50011", 0);
const plain = crm.reasonCatalog(OPS, "payment", null, wd(nb, na, 10).id).reasons;
ok(!plain.some(r => r.group === "Joining bonus: risk found") && plain.some(r => r.id === "wd_toxic"), "client without a bonus: general reasons, no bonus ones");

/* ---------- reject with a reason: professional text, bonus credit removed (bonus only) ---------- */
throws(() => crm.decidePayment(OPS, p.id, "reject", { reason_id: "nope" }), /Choose a reason/, "unknown reason refused");
crm.decidePayment(OPS, p.id, "reject", { reason_id: "jb_multi", note: "Linked to account 50002." });
p = store.get("payments", p.id);
ok(p.status === "rejected" && p.reject_reason_id === "jb_multi" && /more than one account or identity/.test(p.reject_reason) && /50002/.test(p.reject_reason), "rejected with the professional text plus the extra line");
const m = mails(x, "tpl_portal_declined").pop(); ok(m && /more than one account/.test(m.body), "client emailed the same text");
const off = store.get("mt5_ops", p.bonus_forfeit_op);
ok(off && off.type === "credit" && off.direction === "out" && off.amount === 100 && off.forfeit && off.from[0].op_id === "MOB1", "bonus credit $100 queued for removal (credit out, not balance)");
ok(!store.all("mt5_ops").some(o => o.type === "balance" && o.direction === "out" && o.wd_payment_id === p.id), "real balance is never touched");

// second account: credit in MT5 lower than the bonus (some lost) → only what is left
const y = client("Asha", "Rao"), b = account(y, "50002", 40);
store.put("mt5_ops", { id: "MOB2", kind: "money", account_id: b.id, client_id: y.id, login: b.login, type: "credit", direction: "in", amount: 100, campaign_id: camp.id, status: "done", created_at: iso(T - 864e5), finished_at: iso(T - 864e5) });
let q = wd(y, b, 80); crm.decidePayment(OPS, q.id, "reject", { reason_id: "jb_toxic" });
ok(store.get("mt5_ops", store.get("payments", q.id).bonus_forfeit_op).amount === 40, "never removes more credit than MT5 shows");
// a 'fix and request again' reason removes nothing
const z = client("Nina", "Das"), c3 = account(z, "50003", 100);
store.put("mt5_ops", { id: "MOB3", kind: "money", account_id: c3.id, client_id: z.id, login: c3.login, type: "credit", direction: "in", amount: 100, campaign_id: camp.id, status: "done", created_at: iso(T - 864e5), finished_at: iso(T - 864e5) });
q = wd(z, c3, 50); crm.decidePayment(OPS, q.id, "reject", { reason_id: "wd_margin" });
ok(!store.get("payments", q.id).bonus_forfeit_op && /free margin/.test(store.get("payments", q.id).reject_reason), "'not enough margin' keeps the bonus");
// free text still works
q = wd(z, c3, 20); crm.decidePayment(OPS, q.id, "reject", { reason: "Please call us first" });
ok(store.get("payments", q.id).reject_reason === "Please call us first" && !store.get("payments", q.id).bonus_forfeit_op, "'Other' free text still works, removes nothing");

/* ---------- account request declined ---------- */
store.put("accounts", { id: "RQ1", client_id: z.id, kind: "live", type: "cent", type_name: "Cent", status: "requested", leverage: 100, currency: "USD", created_at: iso(T) });
ok(crm.opsItem(OPS, "account", "RQ1").reason_list.some(r => r.id === "ac_cent_closed"), "account decline list includes 'Cent accounts not accepted'");
crm.rejectAccount(OPS, "RQ1", { reason_id: "ac_cent_closed" });
const ra = store.get("accounts", "RQ1"); ok(ra.status === "rejected" && ra.reject_reason_id === "ac_cent_closed" && /not opening Cent accounts/.test(ra.reject_reason), "account declined with the professional text");
store.put("accounts", { id: "RQ2", client_id: z.id, kind: "live", type: "stp", type_name: "STP", status: "requested", leverage: 100, currency: "USD", created_at: iso(T) });
crm.rejectAccount(OPS, "RQ2", { reason_id: "ac_same_type", note: "Your STP account is 50003." });
ok(/already have an active account of this type/.test(store.get("accounts", "RQ2").reject_reason) && /50003/.test(store.get("accounts", "RQ2").reject_reason), "'already has an STP account' + note");

/* ---------- block with a reason ---------- */
store.put("risk_alerts", { id: "RA2", client_id: y.id, rule: "L2", severity: "High", status: "new", created_at: iso(T) });
ok(crm.reasonCatalog(OPS, "block", y.id).reasons[0].id === "bl_multi", "block: duplicate-identity alert → 'Multiple accounts' first");
crm.setClientStatus(OPS, y.id, "blocked", { reason_id: "bl_multi", internal: "Same household as Ravi" });
const yb = store.get("clients", y.id);
ok(yb.status === "blocked" && yb.block_reason.id === "bl_multi", "client blocked with the reason kept");
ok(mails(y, "tpl_portal_restricted").some(mm => /more than one account is linked/.test(mm.body)), "client emailed the restriction text");
crm.setClientStatus(OPS, z.id, "blocked", "internal only");
ok(!mails(z, "tpl_portal_restricted").length, "block with a free-text internal reason: no email (as before)");
ok(store.get("templates", "tpl_portal_restricted"), "the restriction email template exists");

console.log(`✔ Reasons: ${n} checks passed`);
