// IB plans built on MT5 groups (Dec 23): only Global\ groups; the number in the name is the max rebate per lot in total;
// plan = account type → group with $/lot per symbol group and a master override; IB-specific rates; sub-IB rate + master
// override ≤ master's rate; IB clients see only the plan's account types and open in the plan's group; rebate by the
// account's real MT5 group. A plan without groups works exactly as before.
//   node tools/ib-groups-test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
let T = Date.parse("2026-12-01T10:00:00Z");
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), mt5Mode: () => "api", hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)) });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
const OPS = crm.saveUser(ADMIN, { name: "Fatima", username: "fatima", role: "operations", password: "Strong-pass-456", must_change_password: false });
const PT = crm.saveUser(ADMIN, { name: "Lina", username: "lina", role: "partnerships", password: "Strong-pass-789", must_change_password: false });
crm.saveSettings(ADMIN, { mt5: { account_creation_enabled: true }, portal: { account_types: crm.getSettings().portal.account_types.map(t => Object.assign({}, t, { mt5_group: t.id === "stp" ? "Global\\STP_0_USD" : t.id === "ecn" ? "Global\\ECN_RAW_USD" : "" })) } });
const PNG = "data:image/png;base64,iVBORw0KGgo=";
let k = 0;
const client = (first, ib) => { const r = crm.portalRegister({ first_name: first, last_name: "Test", email: first.toLowerCase() + "@example.com", dial_code: "+91", phone: String(9800000000 + ++k), country: "India", password: "Client-pass-2026", terms: true, ib: ib || "" }, { ip: "10.2.0." + k });
  const C = { id: r.client.id }; crm.portalVerifyEmail(r.verify_token); crm.portalUploadKyc(C, { kind: "kyc_id", data: PNG }); crm.portalUploadKyc(C, { kind: "kyc_address", data: PNG }); crm.decideKyc(ADMIN, C.id, "approved"); return C; };

/* ---------- MT5 groups ---------- */
throws(() => crm.saveMt5Group(ADMIN, { name: "real\\other\\ECN", type: "ecn" }), /start with Global/, "only Global\\ groups");
throws(() => crm.saveMt5Group(OPS, { name: "Global\\ECN_16_USD", type: "ecn" }), /Only an admin/, "only an admin changes groups");
const imp = crm.importMt5Groups(OPS, [{ group: "Global\\STP_20_USD" }, { group: "Global\\ECN_16_USD" }, { group: "real\\someone\\ECN" }, { group: "Global\\CENT_10_USD" }, { group: "Global\\VIP_USD" }, { group: "demo\\Global\\STP" }, { group: "Global\\STP_0_USD" }]);
ok(imp.added === 5 && imp.skipped === 2, "loading from MT5 adds only Global\\ groups");
let G = crm.listMt5Groups(ADMIN);
ok(G.find(g => g.name === "Global\\ECN_16_USD").cap === 16 && G.find(g => g.name === "Global\\STP_0_USD").cap === 0 && G.find(g => g.name === "Global\\VIP_USD").cap === null, "max rebate read from the name (16, 0, none)");
ok(G.find(g => g.name === "Global\\ECN_16_USD").type === "ecn" && G.find(g => g.name === "Global\\STP_0_USD").direct.includes("STP"), "account type guessed; direct use shown from account types");
throws(() => crm.saveMt5Group(ADMIN, { name: "Global\\VIP_USD", type: "ecn", ib: true }), /no number/, "a group with no number needs its max before IB use");
ok(crm.saveMt5Group(ADMIN, { name: "Global\\VIP_USD", type: "ecn", ib: true, cap: 12 }).cap === 12, "…and works once the max is set");
crm.saveMt5Group(ADMIN, { name: "Global\\VIP_USD", type: "ecn", ib: false, cap: 12 });
["Global\\STP_20_USD", "Global\\ECN_16_USD", "Global\\CENT_10_USD"].forEach(name => crm.saveMt5Group(ADMIN, { name, type: name.includes("STP") ? "stp" : name.includes("ECN") ? "ecn" : "cent", ib: true, label: name.split("\\").pop() }));

/* ---------- plans with groups ---------- */
const R = (fx, me, ix) => ({ forex: fx, metals: me, indices: ix, energy: ix, crypto: ix, other: 0 });
throws(() => crm.saveIbPlan(PT, { name: "Bad", groups: [{ group: "Global\\ECN_16_USD", rates: R(5, 18, 3), override: R(1, 1, 1) }] }), /metals: rebate \$18 is above the group's max \$16/, "rebate above the group max refused");
throws(() => crm.saveIbPlan(PT, { name: "Bad", groups: [{ group: "Global\\ECN_16_USD", rates: R(5, 10, 3), override: R(6, 1, 1) }] }), /override \$6 can't be more than the rebate \$5/, "override above the rebate refused");
throws(() => crm.saveIbPlan(PT, { name: "Bad", groups: [{ group: "Global\\STP_0_USD", rates: R(0, 0, 0) }] }), /isn't marked for IB plans/, "a direct-only group can't go in a plan");
throws(() => crm.saveIbPlan(PT, { name: "Bad", groups: [{ group: "Global\\ECN_16_USD", rates: R(1, 1, 1) }, { group: "Global\\VIP_USD", rates: R(1, 1, 1) }] }), /isn't marked for IB plans|same account type/, "one group per account type");
const silver = crm.saveIbPlan(PT, { name: "Silver", groups: [{ group: "Global\\STP_20_USD", rates: R(8, 10, 4), override: R(2, 2, 1) }, { group: "Global\\ECN_16_USD", rates: R(5, 10, 3), override: R(1, 2, 1) }, { group: "Global\\CENT_10_USD", rates: R(5, 6, 2), override: R(1, 1, 0.5) }] });
const bronze = crm.saveIbPlan(PT, { name: "Bronze", groups: [{ group: "Global\\STP_20_USD", rates: R(5, 8, 2), override: R(0, 0, 0) }, { group: "Global\\ECN_16_USD", rates: R(3, 5, 2), override: R(0, 0, 0) }] });
ok(silver.groups.length === 3 && crm.listMt5Groups(ADMIN).find(g => g.name === "Global\\ECN_16_USD").plans.join() === "Bronze,Silver", "plans saved; the groups tab shows which plans use each group");
throws(() => crm.saveMt5Group(ADMIN, { name: "Global\\ECN_16_USD", type: "ecn", ib: false }), /in an IB plan/, "a group in a plan can't be switched off for IBs");

/* ---------- the IB, their own rates ---------- */
const rC = client("Rahul"); crm.portalIbApply(rC, { promotion: "Telegram channel for traders", expected_clients: 20, accept: true }, { ip: "10.9.0.1" });
const rahul = store.all("partners").find(p => p.client_id === rC.id); crm.decidePartner(PT, rahul.id, { decision: "approve", plan_id: silver.id, can_recruit: true });
throws(() => crm.savePartnerRates(PT, rahul.id, { "Global\\ECN_16_USD": { forex: 17 } }), /forex: \$17 is above the group's max \$16/, "an IB-specific rate above the group max is refused");
crm.savePartnerRates(PT, rahul.id, { "Global\\STP_20_USD": { forex: 9 } }, "Agreed 9 on STP forex");
const rp = crm.getPartner(PT, rahul.id).rebates;
ok(rp.own["Global\\STP_20_USD"].forex === 9 && rp.groups.find(g => g.group === "Global\\STP_20_USD").limit.forex === 20, "own rate saved; limit shown = group max");
ok(store.get("partners", rahul.id).audit.some(a => a.action === "rates_changed"), "rate change audited");

/* ---------- sub-IB ---------- */
const pC = client("Priya"); crm.portalIbApply(pC, { promotion: "YouTube trading lessons", expected_clients: 5, accept: true }, { ip: "10.9.0.2" });
const priya = store.all("partners").find(p => p.client_id === pC.id);
throws(() => crm.decidePartner(PT, priya.id, { decision: "approve", plan_id: silver.id, parent_id: rahul.id }), /master's override \$2 = \$10, more than the master's \$9/, "sub-IB on the same plan as the master doesn't fit (8 + 2 > 9)");
crm.saveMt5Group(ADMIN, { name: "Global\\VIP_USD", type: "islamic", ib: true, cap: 12 });
const other = crm.saveIbPlan(PT, { name: "Other", groups: [{ group: "Global\\VIP_USD", rates: R(1, 1, 1) }] });
throws(() => crm.decidePartner(PT, priya.id, { decision: "approve", plan_id: other.id, parent_id: rahul.id }), /isn't in the master's plan/, "a sub-IB can't get a group the master doesn't have");
crm.decidePartner(PT, priya.id, { decision: "approve", plan_id: bronze.id, parent_id: rahul.id });
ok(store.get("partners", priya.id).status === "approved", "sub-IB approved on Bronze (fits under Rahul)");
throws(() => crm.savePartnerRates(PT, priya.id, { "Global\\STP_20_USD": { metals: 9 } }), /metals: \$9 \+ master's override \$2 = \$11, more than the master's \$10. Most allowed: \$8/, "sub-IB rate + override above the master's rate refused");
throws(() => crm.savePartnerRates(PT, rahul.id, { "Global\\STP_20_USD": { forex: 6 } }), /Sub-IB .*: .*forex/, "lowering the master below what a sub-IB needs is refused");
throws(() => crm.saveIbPlan(PT, Object.assign({}, silver, { groups: silver.groups.map(e => e.group === "Global\\ECN_16_USD" ? Object.assign({}, e, { override: R(3, 2, 1) }) : e) })), /Sub-IB/, "raising the master override so a sub-IB no longer fits is refused");

/* ---------- client of the IB: account types and group ---------- */
const aC = client("Arjun", store.get("partners", rahul.id).code);
const me = crm.portalMe(aC);
ok(me.config.account_types.map(t => t.id).sort().join() === "cent,ecn,stp", "an IB client sees only the plan's account types");
ok(crm.portalMe(client("Direct")).config.account_types.length === 4, "a client without an IB sees every account type");
throws(() => crm.portalRequestAccount(aC, { type: "islamic", leverage: 100 }), /isn't available/, "an account type outside the plan is refused");
const q = crm.portalRequestAccount(aC, { type: "stp", leverage: 100 });
ok(store.get("accounts", q.id).ib_group === "Global\\STP_20_USD", "the account is marked for the plan's group");
const op = crm.mt5AccountCreate(OPS, q.id).op;
ok(store.get("mt5_ops", op.op_id).group === "Global\\STP_20_USD", "…and MT5 creation uses that group (not the account type's direct group)");
const qd = crm.portalRequestAccount(client("Dina"), { type: "stp", leverage: 100 }), opd = crm.mt5AccountCreate(OPS, qd.id).op;
ok(store.get("mt5_ops", opd.op_id).group === "Global\\STP_0_USD", "a direct client still opens in the account type's group");

/* ---------- rebate by the account's real MT5 group ---------- */
const mkAcc = (C, login, group, type) => { const id = "ACC" + login; store.put("accounts", { id, client_id: C.id, kind: "live", type, type_name: type.toUpperCase(), status: "open", login: String(login), group, leverage: 100, currency: "USD", balance: 0, created_at: new Date(T).toISOString() }); return id; };
const a1 = mkAcc(aC, 7100001, "Global\\STP_20_USD", "stp"), a2 = mkAcc(aC, 7100002, "Global\\STP_0_USD", "stp");
const sC = client("Sunil", store.get("partners", priya.id).code), a3 = mkAcc(sC, 7100003, "Global\\ECN_16_USD", "ecn");
T += 3600e3; let tk = 9000;
const deal = (acc, login, client_id, sym, lots) => { const t = new Date(T).toISOString(); store.put("mt5_deals", { id: "D" + ++tk, ticket: String(tk), login: String(login), account_id: acc, client_id, action: 0, entry: 1, symbol: sym, lots, time: t, position_id: "P" + tk }); };
deal(a1, 7100001, aC.id, "EURUSD", 2); deal(a2, 7100002, aC.id, "EURUSD", 3); deal(a3, 7100003, sC.id, "XAUUSD", 1);
crm.ibProcessDeals();
const L = store.all("commissions");
const rA = L.filter(l => l.account_id === a1);
ok(rA.length === 1 && rA[0].partner_id === rahul.id && rA[0].rate === 9 && rA[0].amount === 18, "STP group in the plan: Rahul's own $9 × 2 lots = $18");
ok(!L.some(l => l.account_id === a2), "account in a non-IB group: no rebate");
const sub1 = L.filter(l => l.account_id === a3), lp = sub1.find(l => l.partner_id === priya.id), lr = sub1.find(l => l.partner_id === rahul.id);
ok(lp && lp.rate === 5 && lr && lr.rate === 2 && lr.level === 2, "sub-IB client on ECN metals: Priya $5 + Rahul's override $2 (≤ Rahul's $10, ≤ $16)");
ok(crm.getClient(OPS, aC.id).accounts.find(a => a.id === a2).ib_rebate.ok === false && crm.getClient(OPS, aC.id).accounts.find(a => a.id === a1).ib_rebate.ok === true, "staff see which accounts earn the rebate");
/* ---------- website: account types for a partner link / general visitors ---------- */
const sw = crm.siteAccountTypes(store.get("partners", rahul.id).code);
ok(sw.ib === true && sw.types.map(t => t.id).sort().join() === "cent,ecn,stp", "partner link: the website offers only the IB's plan types");
ok(crm.siteAccountTypes(store.get("partners", priya.id).code).types.map(t => t.id).sort().join() === "ecn,stp", "sub-IB link: only the sub-IB's plan types");
const sg = crm.siteAccountTypes("");
ok(sg.ib === false && sg.types.map(t => t.id).sort().join() === "ecn,stp", "general visitor: only live types that can be opened (with an MT5 group)");
ok(crm.siteAccountTypes("NOSUCH1").ib === false && crm.siteAccountTypes("NOSUCH1").types.length === 2, "unknown code: same as general");
ok(!("mt5_group" in sw.types[0]), "website list doesn't show MT5 group names");
console.log(`✔ IB plans on MT5 groups: ${n} checks passed`);
