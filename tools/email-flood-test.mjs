// Bulk imports and the email provider: imports send nothing unless asked, a daily cap for automatic marketing messages,
// account/payment/KYC messages first, and email pauses (instead of failing) when the provider is blocked or at its limit.
// Memory store and local fake SMTP servers only: nothing is sent anywhere and no real database is touched.
//   node tools/email-flood-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
const { createSendQueue } = require("../lib/send-queue.js");
const { classifyEmailError } = require("../lib/channels.js");
const { openStore } = require("../lib/store-sqlite.js");
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; };
function world(now = Date.parse("2026-12-01T10:00:00Z")) {
  const store = createMemoryStore(); store.transaction = fn => fn(); let clock = now; const queued = [];
  const crm = createCRM({ store, now: () => new Date(clock), hashPassword: p => "h:" + p, verifyPassword: (p, h) => h === "h:" + p, hashToken: t => "t:" + t, random: n => new Uint8Array(n).map((_, i) => (i * 37 + 11) % 256), onQueue: m => queued.push(m), mt5Mode: () => "manual", unsubscribeUrl: l => "https://abselglobal.com/unsubscribe?t=" + l.id });
  crm.ensureDefaults();
  const admin = Object.assign({ role: "admin" }, crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin1", password: "Zebra-Mango-7741", role: "admin", email: "admin@example.test", accepts_leads: false }));
  crm.saveUser(crm.SYSTEM, { name: "Dana Agent", username: "agent1", password: "Zebra-Mango-7741", role: "agent", email: "dana@example.test", accepts_leads: true });
  const s = store.get("settings", "main"); s.quiet = { enabled: false, start: "21:00", end: "09:00" }; store.put("settings", s);
  const drain = () => { for (let i = 0; i < 100; i++) { const pend = store.all("jobs").filter(j => j.status === "pending" && Date.parse(j.run_at) <= clock).length; if (!pend) break; crm.tick(); } };
  return { store, crm, admin, queued, step: ms => { clock += ms; }, drain };
}
let seq = 0;
const row = () => { seq++; return { first_name: "Amina", last_name: "Bello" + seq, email: `amina${seq}@example.test`, dial_code: "+234", phone: "80100" + String(10000 + seq), country: "Nigeria", city: "Lagos" }; };
const welcome = w => w.store.all("messages").filter(m => m.template_id === "tpl_welcome_email");

/* ---------- 1. imports send nothing by default ---------- */
{
  const w = world();
  const res = w.crm.importLeads(w.admin, Array.from({ length: 40 }, row));
  ok(res.created === 40 && res.messages === false, "40 leads imported, messages off");
  w.step(5 * 60e3); w.drain();
  ok(welcome(w).length === 0 && w.store.all("messages").filter(m => m.channel === "whatsapp").length === 0, "no welcome email or WhatsApp intro for imported leads");
  const jobs = w.store.all("jobs").filter(j => j.rule_id === "auto_welcome");
  ok(jobs.length === 40 && jobs.every(j => j.status === "done" && /not sent: imported lead/.test(j.result)), "the welcome automation still runs and records why nothing was sent");
  const l = w.store.all("leads")[0]; w.crm.addNote(w.admin, l.id, "called");
  ok(w.store.all("leads").filter(x => x.duplicate_of).length === 0, "no false duplicates within the import");

  const w2 = world();
  w2.crm.importLeads(w2.admin, Array.from({ length: 10 }, row), { send_messages: true });
  w2.step(5 * 60e3); w2.drain();
  ok(welcome(w2).length === 0, "imports never send the welcome email, even if asked through the API");

  // a normal website lead still gets its welcome
  const w3 = world(); w3.crm.createLead(w3.crm.SYSTEM, row(), { source: "web" }); w3.drain();
  ok(welcome(w3).length === 1, "website leads still get the welcome email");

  // duplicates inside one import, and against existing leads, are still detected (same as before)
  const w4 = world(); const a = row(); w4.crm.createLead(w4.crm.SYSTEM, a, { source: "web" });
  const b = row(), dupEmail = Object.assign(row(), { email: a.email }), dupPhone = Object.assign(row(), { phone: b.phone });
  w4.crm.importLeads(w4.admin, [b, dupEmail, dupPhone], { existing: "repeat" });
  const by = e => w4.store.all("leads").find(x => x.email === e);
  ok(by(dupEmail.email.toLowerCase()) && w4.store.all("leads").filter(x => x.duplicate_of).length === 2, "repeat mode: duplicates by email and by phone still flagged during import");
  const w5 = world(); const c5 = row(); w5.crm.createLead(w5.crm.SYSTEM, c5, { source: "web" });
  const r5 = w5.crm.importLeads(w5.admin, [Object.assign(row(), { email: c5.email })]);
  ok(r5.created === 0 && r5.existing === 1 && w5.store.all("leads").length === 1, "default: an existing lead is updated, not duplicated");
  ok(new Set(w4.store.all("leads").map(x => x.reference)).size === w4.store.all("leads").length, "references stay unique");
}

/* ---------- 1b. older imports: pending jobs and already-queued welcome messages are stopped too ---------- */
{
  const w = world();
  // an import made before this rule: leads with source "import", welcome jobs scheduled normally
  const old = Array.from({ length: 6 }, row).map(r => w.crm.createLead(w.crm.SYSTEM, r, { source: "import" }));
  w.drain();
  ok(welcome(w).length === 0 && w.store.all("jobs").filter(j => j.rule_id === "auto_welcome").every(j => /not sent: imported lead/.test(j.result)), "pending welcome jobs for older imports send nothing");
  // a welcome email already queued for an imported lead (queued before the update)
  const l = old[0]; w.store.put("messages", { id: "MQ1", lead_id: l.id, channel: "email", direction: "out", rule_id: "auto_welcome", template_id: "tpl_welcome_email", category: "marketing", to: l.email, subject: "Hi", body: "Hi", status: "queued", error: "", created_at: new Date().toISOString() });
  ok(w.crm.skipQueuedImportWelcome("MQ1") === true && w.store.get("messages", "MQ1").status === "skipped" && /Imported lead/.test(w.store.get("messages", "MQ1").error), "an already-queued welcome email for an imported lead is skipped at send time");
  const web = w.crm.createLead(w.crm.SYSTEM, row(), { source: "web" });
  w.store.put("messages", { id: "MQ2", lead_id: web.id, channel: "email", direction: "out", rule_id: "auto_welcome", template_id: "tpl_welcome_email", category: "marketing", to: web.email, subject: "Hi", body: "Hi", status: "queued", error: "", created_at: new Date().toISOString() });
  ok(w.crm.skipQueuedImportWelcome("MQ2") === false && w.store.get("messages", "MQ2").status === "queued", "a website lead's welcome email is still sent");
  w.store.put("messages", { id: "MQ3", lead_id: l.id, channel: "email", direction: "out", rule_id: null, template_id: "tpl_portal_kyc_ok", category: "transactional", to: l.email, subject: "Hi", body: "Hi", status: "queued", error: "", created_at: new Date().toISOString() });
  ok(w.crm.skipQueuedImportWelcome("MQ3") === false, "other emails to imported leads (account, KYC) still go");
}

/* ---------- 2. daily cap for automatic marketing messages ---------- */
{
  const w = world();
  const s = w.store.get("settings", "main"); ok(s.auto_cap && s.auto_cap.email === 250 && s.auto_cap.whatsapp === 250, "default cap 250 a day per channel");
  w.crm.saveSettings(w.admin, { auto_cap: { email: 5, whatsapp: "3" } });
  ok(w.store.get("settings", "main").auto_cap.email === 5 && w.store.get("settings", "main").auto_cap.whatsapp === 3, "cap saved from settings");
  for (let i = 0; i < 12; i++) w.crm.createLead(w.crm.SYSTEM, row(), { source: "web" });
  w.drain();
  ok(welcome(w).length === 5, "only 5 welcome emails today");
  const waiting = w.store.all("jobs").filter(j => j.rule_id === "auto_welcome" && j.status === "pending");
  ok(waiting.length === 7 && waiting.every(j => /Waiting for tomorrow: today's limit of 5 automatic emails/.test(j.result) && j.run_at === "2026-12-01T20:00:00.000Z"), "the other 7 wait for tomorrow (company midnight, Dubai) with a clear reason");
  w.step(24 * 3600e3); w.drain();
  ok(welcome(w).length === 10, "next day: 5 more");
  w.step(24 * 3600e3); w.drain();
  ok(welcome(w).length === 12 && w.store.all("jobs").filter(j => j.rule_id === "auto_welcome").every(j => j.status === "done"), "day three: the rest; nothing lost");

  // transactional automations are never capped
  const t = w.store.get("templates", "tpl_welcome_email"); ok(t.category === "marketing", "welcome email is marketing");
  w.crm.saveSettings(w.admin, { auto_cap: { email: 0, whatsapp: 0 } });
  for (let i = 0; i < 8; i++) w.crm.createLead(w.crm.SYSTEM, row(), { source: "web" });
  w.drain(); ok(welcome(w).length === 20, "0 = no limit");
}

/* ---------- 3. send queue: urgent first, pause per channel ---------- */
{
  let t = 1000; const q = createSendQueue({ now: () => t });
  const ch = { a: "email", b: "email", c: "email", d: "whatsapp" };
  q.push({ id: "a", category: "marketing" }); q.push({ id: "b", category: "marketing" }); q.push({ id: "c", category: "transactional" }); q.push({ id: "d", category: "marketing" });
  ok(!q.push({ id: "a", category: "marketing" }), "the same message isn't queued twice");
  ok(q.next(id => ch[id]) === "c", "transactional email goes first");
  ok(!q.isUrgent({ category: "transactional", broadcast_id: "B1" }), "broadcasts are never urgent");
  q.pause("email", 60000, "limit");
  ok(q.next(id => ch[id]) === "d" && q.next(id => ch[id]) === null, "while email is paused WhatsApp still goes, emails wait");
  ok(q.size() === 2 && q.pausedInfo().email.reason === "limit", "emails still queued; pause visible");
  t += 61000; ok(q.next(id => ch[id]) === "a", "after the pause, emails resume in order");
  q.push({ id: "b2", category: "marketing" }); q.push({ id: "a", category: "marketing" }, true);
  ok(q.next(() => "email") === "a", "a message put back goes to the front of its lane");
}

/* ---------- 4. readable provider errors ---------- */
{
  const smtp = { provider: "smtp", smtp: { host: "smtp-relay.brevo.com", port: 587 } };
  const k = (e, c = smtp) => classifyEmailError(e, c);
  const b = k(Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }));
  ok(b.kind === "blocked" && /Render's free plan, block SMTP ports/.test(b.message) && /EMAIL_PROVIDER=brevo/.test(b.message), "blocked SMTP port explained with the fix");
  ok(k(Object.assign(new Error("no answer from x"), { connect: true })).kind === "blocked", "silent port counts as blocked");
  ok(k(Object.assign(new Error("SMTP 421: 4.7.0 Daily sending limit exceeded"), { smtpCode: 421 })).kind === "limit", "SMTP limit");
  ok(k(Object.assign(new Error("HTTP 429: too many"), { status: 429 }), { provider: "brevo" }).kind === "limit", "HTTP 429 limit");
  ok(k(Object.assign(new Error("SMTP 550: Your account is suspended"), { smtpCode: 550 })).kind === "account", "suspended account");
  ok(k(Object.assign(new Error("HTTP 401: Key not found"), { status: 401 }), { provider: "brevo" }).kind === "account", "bad API key");
  ok(!k(Object.assign(new Error("SMTP 550: 5.1.1 Recipient address rejected: blocked"), { smtpCode: 550 })).kind, "a refused recipient doesn't pause everything");
  ok(!k(Object.assign(new Error("HTTP 400: invalid email"), { status: 400 }), { provider: "brevo" }).kind, "a bad address is just that message");
}

/* ---------- 5. real server: priority, pause on limit, pause on blocked port ---------- */
function fakeSmtp(script) { // script(sessionNo) → "ok" | "limit"
  const got = []; let n = 0;
  const srv = net.createServer(sock => {
    const no = ++n, mode = script(no); let rcpt = "", data = false, buf = "";
    sock.write("220 fake ESMTP\r\n");
    sock.on("data", d => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === ".") { data = false; got.push(rcpt); sock.write("250 queued\r\n"); } continue; }
        if (/^EHLO/i.test(line)) sock.write("250-fake\r\n250 OK\r\n");
        else if (/^MAIL FROM/i.test(line)) sock.write(mode === "limit" ? "421 4.7.0 Daily sending limit exceeded\r\n" : "250 OK\r\n");
        else if (/^RCPT TO:<(.*)>/i.test(line)) { rcpt = line.match(/<(.*)>/)[1]; sock.write("250 OK\r\n"); }
        else if (/^DATA/i.test(line)) { data = true; sock.write("354 go\r\n"); }
        else if (/^QUIT/i.test(line)) { sock.write("221 bye\r\n"); sock.end(); }
        else sock.write("250 OK\r\n");
      }
    });
    sock.on("error", () => {});
  });
  return new Promise(r => srv.listen(0, "127.0.0.1", () => r({ srv, port: srv.address().port, got })));
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "flood-test-"));
function seedDb(file) {
  const store = openStore(file, path.join(ROOT, "db", "schema.sql"));
  const at = i => new Date(Date.now() - (100 - i) * 1000).toISOString();
  const m = (id, to, category, i) => ({ id, lead_id: "L-none", channel: "email", direction: "out", template_id: null, rule_id: category === "marketing" ? "auto_welcome" : null, user_id: "system", to, subject: "S " + id, body: "Hi", category, status: "queued", error: "", provider_id: "", created_at: at(i), sent_at: null, broadcast_id: null });
  store.transaction(() => { store.put("messages", m("M1", "old1@example.test", "marketing", 1)); store.put("messages", m("M2", "old2@example.test", "marketing", 2)); store.put("messages", m("M3", "deposit@example.test", "transactional", 3)); });
  if (store.close) store.close();
}
function readDb(file) { const s = openStore(file, path.join(ROOT, "db", "schema.sql")); const out = ["M1", "M2", "M3"].map(id => s.get("messages", id)); if (s.close) s.close(); return out; }
function start(port, smtpPort, db) {
  const env = Object.assign({}, process.env, { PORT: String(port), SESSION_SECRET: "x".repeat(40), DB_FILE: db, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "Flood-test-12345", CRM_PATH: "desk", DATABASE_URL: "", APP_ENV: "",
    EMAIL_PROVIDER: "smtp", EMAIL_FROM: "no-reply@example.test", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtpPort), SMTP_SECURE: "false", SMTP_USER: "", SMTP_PASS: "" });
  delete env.WHATSAPP_TOKEN;
  const p = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
  const until = (re, ms = 20000) => new Promise((res, rej) => { const t0 = Date.now(); const iv = setInterval(() => { if (re.test(out)) { clearInterval(iv); res(); } else if (p.exitCode !== null || Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout waiting for " + re + "\n" + out)); } }, 100); });
  const stop = () => new Promise(r => { p.on("exit", r); p.kill("SIGTERM"); });
  return { until, stop, log: () => out };
}
{
  // limit: first email (the transactional one) goes, then the provider says "daily limit"
  const fake = await fakeSmtp(no => no === 1 ? "ok" : "limit");
  const db = path.join(tmp, "limit.db"); seedDb(db);
  const S = start(4731, fake.port, db);
  try { await S.until(/Email paused for 60 min/); } finally { await S.stop(); fake.srv.close(); }
  ok(fake.got[0] === "deposit@example.test", "the deposit email went first although it was queued last");
  const [m1, m2, m3] = readDb(db);
  ok(m3.status === "sent", "transactional email sent");
  ok(m1.status === "queued" && m2.status === "queued" && /sending limit was reached/.test(m1.error), "on the provider's limit the other emails stay queued with a clear reason (not failed)");
}
{
  // blocked port: nothing listening
  const closed = await new Promise(r => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const db = path.join(tmp, "blocked.db"); seedDb(db);
  const S = start(4732, closed, db);
  try { await S.until(/Email paused for 15 min/); } finally { await S.stop(); }
  const [m1, m2, m3] = readDb(db);
  ok([m1, m2, m3].every(m => m.status === "queued"), "SMTP unreachable: every email stays queued");
  ok(/Couldn't reach the SMTP server 127\.0\.0\.1/.test(m3.error) && /EMAIL_PROVIDER=brevo/.test(m3.error), "the message log says why and how to fix it");
  ok(/Couldn't reach the SMTP server/.test(S.log()), "and so does the server log");
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`✔ Email flood protection: ${passed} checks passed (imports never send welcome messages, daily cap, urgent first, pause on limit / blocked port, readable errors)`);
