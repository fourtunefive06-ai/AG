// Operations can approve partner applications and set their plan / master / recruiting / rebates (1 Jan 2027);
// commission money (month close, line changes, adjustments) stays with the partnerships team.
//   node tools/partner-ops-test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date("2027-01-01T10:00:00Z"), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)) });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
const PT = crm.saveUser(ADMIN, { name: "Lina", username: "lina", role: "partnerships", password: "Strong-pass-789", must_change_password: false });
const OPS = crm.saveUser(ADMIN, { name: "Fatima", username: "fatima", role: "operations", password: "Strong-pass-456", must_change_password: false });
const SALES = crm.saveUser(ADMIN, { name: "Sam", username: "sam", role: "agent", password: "Strong-pass-321", must_change_password: false });
const PNG = "data:image/png;base64,iVBORw0KGgo="; let k = 0;
const client = first => { const r = crm.portalRegister({ first_name: first, last_name: "Test", email: first.toLowerCase() + "@example.com", dial_code: "+91", phone: String(9700000000 + ++k), country: "India", password: "Client-pass-2026", terms: true }, { ip: "10.4.0." + k });
  const C = { id: r.client.id }; crm.portalVerifyEmail(r.verify_token); crm.portalUploadKyc(C, { kind: "kyc_id", data: PNG }); crm.portalUploadKyc(C, { kind: "kyc_address", data: PNG }); crm.decideKyc(ADMIN, C.id, "approved"); return C; };
const plan = crm.saveIbPlan(PT, { name: "Std", rates: [{ account_type: "*", symbol_group: "forex", per_lot: 5 }], override_per_lot: [] });
const plan2 = crm.saveIbPlan(PT, { name: "Gold", rates: [{ account_type: "*", symbol_group: "forex", per_lot: 7 }], override_per_lot: [] });
const apply = first => { const C = client(first); crm.portalIbApply(C, { promotion: "Telegram channel", expected_clients: 10, accept: true }, { ip: "10.9.1." + k }); return store.all("partners").find(p => p.client_id === C.id); };

ok(crm.listPartners(OPS, {}).length >= 0 && crm.listIbPlans(OPS).length >= 2, "operations see partners and plans");
const a = apply("Rahul"), b = apply("Priya");
ok(crm.meta(OPS).ib.applications === 2, "operations see both applications on the badge");
throws(() => crm.decidePartner(SALES, a.id, { decision: "approve", plan_id: plan.id }), /partnerships team or operations/, "sales can't approve");
const r = crm.decidePartner(OPS, a.id, { decision: "approve", plan_id: plan.id, can_recruit: false });
ok(r.status === "approved" && store.get("partners", a.id).approved_by === OPS.id, "operations approved the partner");
crm.decidePartner(OPS, b.id, { decision: "reject", reason: "Not enough information" });
ok(store.get("partners", b.id).status === "rejected", "operations rejected an application");
crm.updatePartner(OPS, a.id, { can_recruit: true, reason: "Good partner" });
ok(store.get("partners", a.id).can_recruit === true, "operations gave recruit permission (sub-IBs)");
crm.updatePartner(OPS, a.id, { plan_id: plan2.id, reason: "Upgrade" });
ok(store.get("partners", a.id).plan_id === plan2.id, "operations changed the commission plan");
const g = crm.getPartner(OPS, a.id); ok(g.can_edit === true && g.can_money === false, "ops can edit the partner but not commission money");
ok(crm.getPartner(PT, a.id).can_money === true, "partnerships keep commission money");
throws(() => crm.saveIbPlan(OPS, { name: "X", rates: [], override_per_lot: [] }), /partnerships/, "plans stay with partnerships");
console.log(`✔ Partner approval by operations: ${n} checks passed`);
