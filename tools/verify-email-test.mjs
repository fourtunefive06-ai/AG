// Staff email verification: resend the link (admin, operations, sales managers, the client's own agent) and
// mark it verified without the link (admin only). Memory store only: nothing is sent and no database is touched.
//   node tools/verify-email-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");

let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; };
const throws = (fn, re, m) => { try { fn(); } catch (e) { ok(re.test(e.message), m + " (got: " + e.message + ")"); return; } assert.fail(m + ": no error"); };

const store = createMemoryStore(); store.transaction = fn => fn(); let clock = Date.parse("2026-12-03T08:00:00Z");
const crm = createCRM({ store, now: () => new Date(clock), hashPassword: p => "h:" + p, verifyPassword: (p, h) => h === "h:" + p, hashToken: t => "t:" + t, random: n => new Uint8Array(n).map(() => Math.floor(Math.random() * 256)), onQueue: () => {}, mt5Mode: () => "manual", unsubscribeUrl: () => "" });
crm.ensureDefaults();
const mk = (role, name, extra = {}) => Object.assign({ role }, crm.saveUser(crm.SYSTEM, Object.assign({ name, username: name.toLowerCase().replace(/\W/g, ""), password: "Zebra-Mango-7741", role, email: name.toLowerCase().replace(/\W/g, "") + "@example.test", accepts_leads: role === "agent" }, extra)));
const admin = mk("admin", "Admin One"), ops = mk("operations", "Ops One"), mgr = mk("manager", "Sales Manager"), comp = mk("compliance", "Compliance One"), mkt = mk("marketing", "Marketing One");
const dana = mk("agent", "Dana Agent"), omar = mk("agent", "Omar Agent", { accepts_leads: false });
let seq = 0;
function register() {
  seq++; const r = crm.portalRegister({ first_name: "Chidi", last_name: "Obi" + seq, email: `client${seq}@example.test`, dial_code: "+234", phone: "80200" + String(10000 + seq), country: "Nigeria", password: "Kiwi-Lantern-8352", terms: true }, { ip: "203.0.113." + seq });
  const x = store.get("clients", r.client.id), l = store.get("leads", x.lead_id); l.owner_id = dana.id; store.put("leads", l);
  return { id: x.id, lead: l, token: r.verify_token };
}

/* ---------- resend: who may ---------- */
{
  const c = register();
  for (const [u, name] of [[admin, "admin"], [ops, "operations"], [mgr, "sales manager"], [dana, "the client's own agent"]]) {
    clock += 3 * 60e3; const r = crm.staffResendVerify(u, c.id);
    ok(r.email === store.get("clients", c.id).email && r.verify_token, name + " can resend the verification email");
  }
  clock += 3 * 60e3;
  throws(() => crm.staffResendVerify(omar, c.id), /client's own agent/, "another agent can't");
  throws(() => crm.staffResendVerify(comp, c.id), /client's own agent/, "compliance can't");
  throws(() => crm.staffResendVerify(mkt, c.id), /client's own agent/, "marketing can't");
  const acts = store.all("activities").filter(a => a.lead_id === c.lead.id && /Verification email sent again by/.test(a.data.label || ""));
  ok(acts.length === 4 && acts.some(a => /Dana Agent/.test(a.data.label)), "each resend is in the lead timeline with who sent it");
}

/* ---------- resend: new link works, old one doesn't; limits ---------- */
{
  const c = register();
  const r = crm.staffResendVerify(admin, c.id);
  throws(() => crm.portalVerifyEmail(c.token), /expired/, "the earlier link stops working");
  throws(() => crm.staffResendVerify(admin, c.id), /seconds ago\. Wait 2 minutes/, "not twice within 2 minutes");
  for (let i = 0; i < 4; i++) { clock += 3 * 60e3; crm.staffResendVerify(ops, c.id); }
  clock += 3 * 60e3; throws(() => crm.staffResendVerify(ops, c.id), /5 verification emails were already sent today/, "at most 5 a day");
  clock += 24 * 3600e3; ok(crm.staffResendVerify(ops, c.id).verify_token, "next day it works again");
  clock += 3 * 60e3; const newest = crm.staffResendVerify(admin, c.id);
  ok(crm.portalVerifyEmail(newest.verify_token).ok, "the newest link verifies the email");
  ok(!!store.get("clients", c.id).email_verified_at, "verified");
  clock += 3 * 60e3; throws(() => crm.staffResendVerify(admin, c.id), /already verified/, "no resend once verified");
}

/* ---------- mark verified: admin only, with a reason ---------- */
{
  const c = register();
  throws(() => crm.staffVerifyEmail(ops, c.id, "Confirmed by phone"), /Only an admin/, "operations can't mark it verified");
  throws(() => crm.staffVerifyEmail(mgr, c.id, "Confirmed by phone"), /Only an admin/, "a sales manager can't");
  throws(() => crm.staffVerifyEmail(dana, c.id, "Confirmed by phone"), /Only an admin/, "an agent can't");
  throws(() => crm.staffVerifyEmail(admin, c.id, ""), /why you're verifying/, "a reason is required");
  throws(() => crm.portalRequestAccount({ id: c.id }, { type: "stp", kind: "demo" }), /Verify your email first/, "before: the client can't request an account");
  const r = crm.staffVerifyEmail(admin, c.id, "Confirmed by phone with the client");
  const x = store.get("clients", c.id);
  ok(r.ok && x.email_verified_at && x.email_verified_by === admin.id && x.email_verified_note === "Confirmed by phone with the client" && !x.verify_hash, "verified, with who and why; pending link cancelled");
  throws(() => crm.portalVerifyEmail(c.token), /expired/, "the old link no longer applies");
  ok(store.all("activities").some(a => a.lead_id === c.lead.id && /Email marked as verified by Admin One without the link: Confirmed by phone/.test(a.data.label || "")), "recorded in the lead timeline");
  ok(store.all("logins").some(g => g.event === "client_email_verified_by_admin" && g.by === admin.id && g.username === x.email), "recorded in the security log");
  ok(crm.portalRequestAccount({ id: c.id }, { type: "stp", kind: "demo" }), "after: the client can request an account");
  throws(() => crm.staffVerifyEmail(admin, c.id, "again please"), /already verified/, "can't verify twice");
}

/* ---------- what each screen offers ---------- */
{
  const c = register();
  const v = u => crm.getClient(u, c.id).verify;
  ok(v(admin).can_resend && v(admin).can_mark, "admin: both buttons");
  ok(v(ops).can_resend && !v(ops).can_mark, "operations: resend only");
  const lead = u => crm.getLead(u, c.lead.id).portal.verify;
  ok(lead(dana).can_resend && !lead(dana).can_mark, "own agent on the lead page: resend only");
  ok(lead(mgr).can_resend && !lead(mgr).can_mark, "sales manager on the lead page: resend only");
  crm.staffVerifyEmail(admin, c.id, "Confirmed on a call");
  const after = lead(dana); ok(after.verified && !after.can_resend && !after.can_mark && after.by === "Admin One" && after.note === "Confirmed on a call", "after verifying: no buttons, shows who verified it and why");
}
console.log(`✔ Staff email verification: ${passed} checks passed (resend: admin, operations, managers, own agent; 2-minute and 5-a-day limits; admin-only verify with reason, timeline and security log)`);
