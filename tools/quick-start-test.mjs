// Quick Start page (abselglobal.com/start): details → email code → account → ID + selfie → KYC approval opens the MT5
// account and approves the joining bonus. Real server over HTTP, MT5 stand-in, throwaway SQLite database.
//   node tools/quick-start-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { startMock } = require("./mt5-mock.js");
let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; };
const mock = await startMock({ from: 7000000, to: 7099999 });
for (const k of Object.keys(process.env)) if (k.startsWith("MT5_")) delete process.env[k];
const G = "real\\absel-global\\ecn";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qs-")), DB = path.join(tmp, "t.db"), PORT = 4793, B = "http://127.0.0.1:" + PORT;
let srv;
try {
  {
    const { openStore } = require("../lib/store-sqlite.js"), { createCRM } = require("../lib/core.js"), crypto = require("crypto");
    const store = openStore(DB, path.join(ROOT, "db", "schema.sql"));
    const hash = p => { const salt = crypto.randomBytes(16), R = 1000; return `pbkdf2$sha256$${R}$${salt.toString("base64")}$${crypto.pbkdf2Sync(String(p), salt, R, 32, "sha256").toString("base64")}`; };
    const crm = createCRM({ store, hashPassword: hash, verifyPassword: () => true, random: n => new Uint8Array(crypto.randomBytes(n)), mt5Mode: () => "api" });
    store.transaction(() => {
      crm.ensureDefaults();
      for (const [username, role] of [["fatima", "operations"], ["mia", "marketing_manager"], ["cara", "compliance"]]) crm.saveUser(crm.SYSTEM, { name: username, username, role, password: "Staff-pass-2026x", email: username + "@example.test", must_change_password: false });
      const s = store.get("settings", "main") || crm.getSettings(); const all = crm.getSettings();
      const S = store.all("settings")[0]; S.portal = Object.assign({}, S.portal, { account_types: all.portal.account_types.map(t => Object.assign({}, t, t.id === "ecn" ? { mt5_group: G } : {})) }); S.mt5 = Object.assign({}, S.mt5, { account_creation_enabled: true, money_enabled: true });
      S.bonus_campaigns = [{ id: "JB1", kind: "joining", name: "Welcome $100", amount: 100, status: "active", starts_on: "2020-01-01", ends_on: "", expiry_mode: "never", require_kyc: true, tell_client: true, max_claims: 0, created_at: new Date().toISOString() }];
      store.put("settings", S);
      // WhatsApp service message for the joining bonus: linked and on (messages are logged; the test has no Interakt key)
      const tw = store.get("templates", "tpl_wa_joining_bonus"); tw.wa_template_name = "joining_credit"; store.put("templates", tw);
      const aw = store.get("automations", "auto_wa_joining_bonus"); aw.active = true; store.put("automations", aw);
      // someone already registered: Quick Start must send them to log in
      crm.portalRegister({ first_name: "Old", last_name: "Client", email: "old@example.com", dial_code: "+91", phone: "9800000001", country: "India", password: "Client-pass-2026", terms: true });
    });
    if (store.close) store.close();
  }
  const env = Object.assign({}, process.env, mock.env, { MT5_MODE: "api", PORT: String(PORT), SESSION_SECRET: "s".repeat(48), DB_FILE: DB, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Strong-test-98765", CRM_PATH: "desk", DATABASE_URL: "", NODE_ENV: "test", MT5_SYNC_SECONDS: "3600" });
  srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  ok(/running on/.test(log), "server started");
  let cookie = "";
  const qs = async (p, body, extra = {}) => { const r = await fetch(B + "/api/portal/qs/" + p, body === undefined ? { headers: { cookie } } : { method: "POST", headers: Object.assign({ "content-type": "application/json", "x-requested-with": "absel-qs", cookie }, extra), body: JSON.stringify(body) }); const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0]; return Object.assign({ status: r.status }, await r.json()); };
  const staff = async username => {
    const r0 = await fetch(B + "/api/crm/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm" }, body: JSON.stringify({ username, password: "Staff-pass-2026x" }) });
    const ck = (r0.headers.get("set-cookie") || "").split(";")[0];
    return async (method, ...args) => { const r = await fetch(B + "/api/crm/rpc", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "absel-crm", cookie: ck }, body: JSON.stringify({ method, args }) }); const j = await r.json(); if (!j.ok) throw new Error(j.error); return j.result; };
  };
  const ops = await staff("fatima"), mia = await staff("mia");

  /* ---------- page and config ---------- */
  const page = await fetch(B + "/start"); ok(page.status === 200 && /Quick ID check|Send my code/.test(await page.text()), "/start serves the page");
  let c = await qs("config"); ok(c.ok && c.result.bonus && c.result.bonus.amount === 100 && c.result.types.map(t => t.id).join() === "ecn" && c.result.channels.email && !c.result.channels.whatsapp, "config: $100 bonus from the running campaign, only types with an MT5 group, email codes (WhatsApp not ready)");
  ok((await qs("start", {}, { "x-requested-with": "x" })).status === 403, "CSRF header required");

  /* ---------- step 1: details ---------- */
  let r = await qs("start", { first_name: "Old", last_name: "Client", email: "old@example.com", country: "India", dial_code: "+91", phone: "9800000002", terms: true });
  ok(r.status === 422 && r.fields.email === "Already registered" && /Log in/.test(r.error), "an existing client is sent to log in");
  r = await qs("start", { first_name: "Rahul", last_name: "Mehta", email: "rahul@example.com", country: "India", dial_code: "+91", phone: "9820144107", terms: false });
  ok(r.status === 422 && r.fields.terms, "terms must be accepted");
  r = await qs("start", { first_name: "Rahul", last_name: "Mehta", email: "rahul@example.com", country: "India", dial_code: "+91", phone: "9820144107", terms: true, utm_source: "google", utm_medium: "cpc", utm_campaign: "diwali-forex", gclid: "abc123", landing: B + "/start?utm_source=google" });
  ok(r.ok && r.result.token && r.result.channel === "email" && /r•••l@example.com/.test(r.result.sent_to) && /^\d{6}$/.test(r.result.dev_code), "code sent by email (shown on the test server only)");
  const token = r.result.token, codeOk = r.result.dev_code;
  r = await qs("resend", { token }); ok(!r.ok && /wait/.test(r.error), "a new code waits 45 seconds");

  /* ---------- step 2: code ---------- */
  r = await qs("verify", { token, code: codeOk === "000000" ? "111111" : "000000" }); ok(r.status === 422 && /isn't right/.test(r.error), "wrong code refused");
  r = await qs("create", { token, type: "ecn", leverage: 500, password: "Strong-Trade-2026x" }); ok(r.status === 422 && /Confirm your code/.test(r.error), "no account before the code is confirmed");
  r = await qs("verify", { token, code: codeOk }); ok(r.ok && r.result.channel === "email", "right code confirms the email");

  /* ---------- step 3: account ---------- */
  r = await qs("create", { token, type: "stp", leverage: 500, password: "Strong-Trade-2026x" }); ok(r.status === 422, "a type without a group isn't offered");
  r = await qs("create", { token, type: "ecn", leverage: 3000, password: "Strong-Trade-2026x" }); ok(r.status === 422 && r.fields.leverage, "leverage must be one of the type's");
  r = await qs("create", { token, type: "ecn", leverage: 500, password: "Strong-Trade-2026x" }); ok(r.ok && cookie, "client-area login created and signed in ");
  r = await qs("create", { token, type: "ecn", leverage: 500, password: "Strong-Trade-2026x" }); ok(r.status === 422 && /already created/.test(r.error), "the same sign-up can't create two logins");
  let st = await qs("status"); ok(st.result.email_verified && !st.result.phone_verified && st.result.kyc === "none", "email verified by the code; mobile left for later");
  const leads = await ops("listLeads", { q: "rahul@example.com" }), lead = leads.rows[0];
  ok(lead && lead.qs && lead.qs.step === "account" && lead.utm_source === "google" && lead.utm_campaign === "diwali-forex", "lead shows Quick Start, the step reached and the campaign");
  const full = await ops("getLead", lead.id); ok((full.lead || full).gclid === "abc123" && ((full.lead || full).tags || []).includes("Quick Start"), "click ID and Quick Start tag kept on the lead");

  /* ---------- step 4: ID + selfie ---------- */
  r = await qs("submit", {}); ok(r.status === 422 && /ID and a selfie/.test(r.error), "can't send without the photos");
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  ok((await qs("upload", { kind: "kyc_address", data: PNG })).status === 422, "only ID and selfie photos on this page");
  ok((await qs("upload", { kind: "kyc_id", data: PNG })).ok && (await qs("upload", { kind: "kyc_selfie", data: PNG })).ok, "ID and selfie uploaded");
  r = await qs("submit", {}); ok(r.ok && r.result.kyc === "pending" && r.result.wait_seconds === 60, "sent for the quick check; 60-second wait");
  const kycList = await ops("listKyc", { status: "pending" }); ok(kycList[0] && kycList[0].quick && kycList[0].email === "rahul@example.com", "KYC review lists the Quick Start customer first, marked");

  /* ---------- approval opens the account and approves the bonus ---------- */
  await ops("decideKyc", kycList[0].id, "approved");
  for (let i = 0; i < 50; i++) { st = await qs("status"); if (st.result.account && st.result.account.status === "open" && st.result.bonus && st.result.bonus.status === "credited") break; await new Promise(z => setTimeout(z, 150)); }
  ok(st.result.account && st.result.account.status === "open" && /^70\d{5}$/.test(st.result.account.login) && st.result.account.leverage === 500, "approval opens the live MT5 account with the chosen leverage");
  ok(mock.state.users.get(st.result.account.login).Group === G, "…in the account type's group");
  ok(st.result.bonus && st.result.bonus.amount === 100 && st.result.bonus.status === "credited", "joining bonus approved by the KYC approver and credited");
  { let gl, w; for (let i = 0; i < 40 && !w; i++) { gl = await ops("getLead", lead.id); w = (gl.messages || []).find(m => m.template_id === "tpl_wa_joining_bonus"); if (!w) await new Promise(z => setTimeout(z, 1000)); } // automations run every 30 s
    ok(w && w.wa_template && w.wa_template.name === "joining_credit" && w.wa_template.params.join("|") === "Rahul|$100|" + st.result.account.login, "joining bonus WhatsApp: name, amount and MT5 login filled in"); }
  r = await qs("password", {}); ok(r.ok && r.result.password && r.result.login === st.result.account.login, "MT5 password shown once on screen");
  r = await qs("password", {}); ok(r.status === 422, "…and only once");

  /* ---------- partner link ---------- */
  const j = await fetch(B + "/join/NOSUCH1", { redirect: "manual" }); ok(j.status === 302 && j.headers.get("location") === "/start", "/join/CODE goes to the Quick Start page (unknown code: no partner)");
  const rr = await fetch(B + "/r/NOSUCH1", { redirect: "manual" }); ok(rr.status === 302 && rr.headers.get("location") === "/start", "partner links /r/CODE now open the Quick Start page too");
  const rj = await fetch(B + "/r/NOSUCH1?join=partner", { redirect: "manual" }); ok(rj.status === 302 && rj.headers.get("location") === "/#partners", "recruit links still open the website's partner section");

  /* ---------- settings ---------- */
  const v = await mia("qsSettings"); ok(v.in_use === "JB1" && v.campaigns.length === 1, "settings show the bonus in use");
  await assert.rejects(mia("saveQsSettings", { tracking: { meta: "abc" } }), /Meta pixel/); passed++;
  const sv = await mia("saveQsSettings", { enabled: true, wait_seconds: 90, alert_emails: "kyc@example.com, bad", tracking: { gtm: "GTM-ABC1234", meta: "123456789012" } });
  ok(sv.cfg.wait_seconds === 90 && sv.cfg.alert_emails.join() === "kyc@example.com" && sv.cfg.tracking.gtm === "GTM-ABC1234", "settings saved (bad email dropped)");
  c = await qs("config"); ok(c.result.wait_seconds === 90 && c.result.tracking.meta === "123456789012", "the page gets the new wait time and tracking IDs");
  await assert.rejects(ops("saveQsSettings", { enabled: false }), /admin or the marketing manager/); passed++;
  console.log(`✔ Quick Start: ${passed} checks passed`);
} catch (e) { console.error(e); process.exitCode = 1; }
finally { if (srv) srv.kill(); await mock.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
