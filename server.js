/**
 * Absel Global — website + lead API + Absel CRM
 * Zero dependencies: Node.js 22.13+ (built-in http, crypto and node:sqlite).
 *
 *   cp .env.example .env    (edit it)
 *   node server.js
 */
"use strict";
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const ROOT = __dirname;
try { process.loadEnvFile(path.join(ROOT, ".env")); } catch { /* optional */ }

const { createCRM, CrmError } = require("./lib/core.js");
const { openStore } = require("./lib/store-sqlite.js");
const { openStorePg } = require("./lib/store-pg.js");
const channels = require("./lib/channels.js");
const b2b = require("./lib/b2binpay.js");
const cyrafa = require("./lib/cyrafa.js");
const mt5 = require("./lib/mt5.js");
const tg = require("./lib/telegram.js"); // Telegram bot: channel join requests, follow-ups, broadcasts (Marketing › Telegram)
const ai = require("./lib/ai.js"); // client chat assistant: Gemini or Claude, chosen in Settings › Client chat
/* AI keys: from the environment (GEMINI_API_KEY / ANTHROPIC_API_KEY), else saved by an admin in Settings › Client chat.
   Saved keys are encrypted (AES-256-GCM, key derived from SESSION_SECRET) in their own record, never in the settings
   document, and are never sent back to any browser: the page only learns whether a key is set and its last 4 characters. */
const AI_ENV = { gemini: "GEMINI_API_KEY", claude: "ANTHROPIC_API_KEY" };
const aiKeyCipher = () => crypto.createHash("sha256").update("ai-keys:" + (process.env.SESSION_SECRET || "")).digest();
function aiKeyEnc(plain) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", aiKeyCipher(), iv), e = Buffer.concat([c.update(String(plain), "utf8"), c.final()]); return [iv, c.getAuthTag(), e].map(b => b.toString("base64")).join("."); }
function aiKeyDec(blob) { try { const [iv, tag, e] = String(blob || "").split(".").map(x => Buffer.from(x, "base64")); const d = crypto.createDecipheriv("aes-256-gcm", aiKeyCipher(), iv); d.setAuthTag(tag); return Buffer.concat([d.update(e), d.final()]).toString("utf8"); } catch (err) { return ""; } }
const aiKeyRec = () => store.get("mt5_state", "ai_keys") || { id: "ai_keys" };
function aiKey(provider) { const e = (process.env[AI_ENV[provider]] || "").trim(); if (e) return { key: e, from: "env" }; const k = aiKeyDec(aiKeyRec()[provider]); return k ? { key: k, from: "settings" } : { key: "", from: "" }; }
// WhatsApp through Interakt: the API key is saved by an admin (encrypted, own record) or set as INTERAKT_API_KEY
const waKeyRec = () => store.get("mt5_state", "wa_keys") || { id: "wa_keys" };
// Telegram bot token: typed by an admin in Settings › Telegram, stored encrypted, never returned (or TELEGRAM_BOT_TOKEN)
const tgKeyRec = () => store.get("mt5_state", "tg_keys") || { id: "tg_keys" };
const tgToken = () => (process.env.TELEGRAM_BOT_TOKEN || "").trim() || aiKeyDec(tgKeyRec().token) || "";
const waKey = () => { const e = (process.env.INTERAKT_API_KEY || "").trim(); if (e) return { key: e, from: "env" }; const k = aiKeyDec(waKeyRec().interakt); return k ? { key: k, from: "settings" } : { key: "", from: "" }; };
function aiOpts() { const p = crm.chatAiProvider(); return Object.assign(p, { key: aiKey(p.provider).key }); }
const aiInfo = () => Object.fromEntries(Object.keys(AI_ENV).map(p => { const k = aiKey(p); return [p, { set: !!k.key, from: k.from, last4: k.key ? k.key.slice(-4) : "", env_name: AI_ENV[p] }]; }));
const { runSync: mt5RunSync } = require("./lib/mt5-sync.js");
const { renderEmail, configOf } = require("./lib/email-layout.js");
const mt5Actions = require("./lib/mt5-actions.js");

/* ------------------------------------------------------------------ config */
const PORT = Number(process.env.PORT || 3000);
const DB_FILE = path.resolve(ROOT, process.env.DB_FILE || "db/crm.db");
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const SESSION_HOURS = Number(process.env.SESSION_HOURS || 12);
const IS_PROD = process.env.NODE_ENV === "production";
const TRUST_PROXY = Number(process.env.TRUST_PROXY || 0) > 0;
const CRM_PATH = "/" + (process.env.CRM_PATH || "crm").replace(/^\/+|\/+$/g, "");
const RESTRICTED = new Set(require("./public/countries.js").restricted); // website and sign-up accept them; the back office highlights them for rejection

if (SESSION_SECRET.length < 32) { console.error("✖ Set SESSION_SECRET in .env (at least 32 random characters)."); process.exit(1); }

/* --------------------------------------------------------------- passwords */
// PBKDF2-SHA256, 310,000 rounds (OWASP). Same format the browser prototype writes, so accounts move between them.
const PBKDF2_ROUNDS = 310000;
function hashPassword(p) { const salt = crypto.randomBytes(16); const h = crypto.pbkdf2Sync(String(p), salt, PBKDF2_ROUNDS, 32, "sha256"); return `pbkdf2$sha256$${PBKDF2_ROUNDS}$${salt.toString("base64")}$${h.toString("base64")}`; }
function verifyPassword(p, stored) {
  const parts = String(stored || "").split("$");
  try {
    if (parts[0] === "pbkdf2" && parts[1] === "sha256") {
      const want = Buffer.from(parts[4], "base64"), got = crypto.pbkdf2Sync(String(p), Buffer.from(parts[3], "base64"), Number(parts[2]), want.length, "sha256");
      return want.length === got.length && crypto.timingSafeEqual(want, got);
    }
    if (parts[0] === "scrypt") { // older demo databases
      const want = Buffer.from(parts[2], "base64"), got = crypto.scryptSync(String(p), Buffer.from(parts[1], "base64"), want.length, { N: 16384, r: 8, p: 1 });
      return crypto.timingSafeEqual(want, got);
    }
  } catch (e) { return false; }
  return false;
}
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString("hex")); // keeps "unknown user" as slow as "wrong password"

/* ------------------------------------------------------------- CRM + queue */
// The database: Postgres (Neon) when DATABASE_URL is set, otherwise the SQLite file. Opened in boot() below.
let store, crm;
const { createSendQueue } = require("./lib/send-queue.js");
const sendQueue = createSendQueue(); // account/payment/KYC messages first; email pauses (not fails) when the provider is blocked or at its limit
// One-click unsubscribe links in marketing emails: /unsubscribe?t=<lead id>.<signature>
const unsubToken = id => Buffer.from(id).toString("base64url") + "." + crypto.createHmac("sha256", SESSION_SECRET).update("unsub:" + id).digest("base64url").slice(0, 22);
async function openDatabase() {
  const schemaFile = path.join(ROOT, "db", "schema.sql");
  if (!env("DATABASE_URL")) return openStore(DB_FILE, schemaFile);
  return openStorePg(env("DATABASE_URL"), { schemaFile, schema: env("DATABASE_SCHEMA") || env("DB_SCHEMA") || "public", journal: path.resolve(ROOT, env("DATABASE_JOURNAL") || "db/pg-journal.jsonl") });
}
// A Neon database that was asleep can take a while to answer the first time: try a few times before giving up.
async function openDatabaseRetry() {
  for (let i = 1; ; i++) {
    try { return await openDatabase(); }
    catch (e) { if (!env("DATABASE_URL") || i >= 4) throw e; console.error(`Database not ready (${e.message}), trying again in ${5 * i} s…`); await new Promise(r => setTimeout(r, 5000 * i)); }
  }
}
async function boot() {
  try { store = await openDatabaseRetry(); }
  catch (e) { console.error("✖ Couldn't open the database: " + e.message + (env("DATABASE_URL") ? "\n  Check DATABASE_URL in .env (run: node tools/pg-check.js)." : "")); process.exit(1); }
  crm = createCRM({ store, hashPassword, verifyPassword, random: n => new Uint8Array(crypto.randomBytes(n)), onQueue: m => sendQueue.push(m), mt5Mode: () => mt5.cfg().mode,
    hashToken: t => crypto.createHash("sha256").update(String(t)).digest("hex"),
    unsubscribeUrl: l => (crm.getSettings().site_url || "") + "/unsubscribe?t=" + unsubToken(l.id) });
  store.transaction(() => crm.ensureDefaults());
  crm.setAiReady(() => ai.configured(aiOpts()), aiInfo);
  channels.setInteraktKey(() => waKey().key); crm.setWaReady(() => !!waKey().key);

  // First start: create the admin from .env
  if (!store.all("users").some(u => u.role === "admin")) {
    const u = (process.env.ADMIN_USERNAME || "").trim(), p = process.env.ADMIN_PASSWORD || "";
    if (!u || p.length < 10) { console.error("✖ First start: set ADMIN_USERNAME and ADMIN_PASSWORD (10+ characters, letters and numbers) in .env to create the admin login."); process.exit(1); }
    try { store.transaction(() => crm.saveUser(crm.SYSTEM, { name: process.env.ADMIN_NAME || "Administrator", username: u, password: p, role: "admin", email: process.env.ADMIN_EMAIL || "", accepts_leads: false, must_change_password: true })); }
    catch (e) { console.error("✖ " + e.message); process.exit(1); }
    console.log(`✔ Admin user "${u}" created. It must choose a new password at first sign-in. Remove ADMIN_PASSWORD from .env now.`);
  }
  // STANDBY=1: a copy for testing a new server. Nothing runs by itself and nothing is sent (no emails, WhatsApp,
  // Telegram, MT5 sync or scheduled jobs), so it can't double anything the live server does.
  // AI onboarding check (Hostinger build): runs in standby too, where it can only suggest (never approves, sends or touches MT5)
  if (AIKYC_ON) { setInterval(() => aiKycTick(), Number(process.env.AIKYC_EVERY_MS) || 20000).unref(); setTimeout(() => aiKycTick(), 15000).unref(); }
  if (STANDBY) { console.log("⏸ STANDBY: background jobs and sending are off (test copy)."); return listen(); }
  // Re-queue anything left unsent by a previous run
  store.all("messages").filter(m => m.status === "queued").sort((a, b) => a.created_at.localeCompare(b.created_at)).forEach(m => sendQueue.push(m));

  setInterval(() => { try { store.transaction(() => crm.tick()); } catch (e) { console.error("automation tick:", e); } drainQueue(); mailChannelAlerts(); ibDaily("schedule").catch(e => console.error("IB commission run:", e.message)); dailyMis().catch(e => console.error("MIS email:", e.message)); drainMoney(); if (Date.now() - lastFx > 3600e3) { lastFx = Date.now(); refreshFx().catch(() => {}); } if (Date.now() - lastBonusExpiry > 600e3) { lastBonusExpiry = Date.now(); try { if (store.transaction(() => crm.expireBonuses()).length) drainMoney(); } catch (e) { console.error("Bonus expiry:", e.message); } } if (Date.now() - lastDemoSweep > 3600e3) { lastDemoSweep = Date.now(); demoSweep().catch(e => console.error("Demo sweep:", e.message)); } }, 30000).unref();
  setTimeout(() => { store.transaction(() => crm.tick()); drainQueue(); }, 3000).unref();
  setInterval(() => tgTick(), Number(process.env.TG_EVERY_MS) || 300000).unref(); // Telegram follow-ups every 5 minutes
  setInterval(() => riskTick(), Number(process.env.RISK_EVERY_MS) || 120000).unref(); setTimeout(() => riskTick(), 20000).unref(); // Risk Centre every 2 minutes
  startTimers();
  startMt5();
  listen();
}
// Postgres: finish sending saved changes before the process stops
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => { if (store && store.flush) { const ok = await store.flush(10000); if (!ok) console.error("✖ Some changes weren't sent to the database yet; they're kept in the journal and sent at the next start."); } process.exit(0); });

// Every email goes out in the branded layout, as plain text and HTML together
function sendBranded(to, msg) { const subject = msg.subject || "(no subject)", r = renderEmail(Object.assign({}, msg, { subject }), crm.getSettings()); return channels.sendEmail(to, subject, r.text, r.html); }
let sending = false, resumeTimer = null;
const PAUSE_MIN = { limit: 60, account: 60, blocked: 15 }; // how long email waits after the provider refuses
const STANDBY = process.env.STANDBY === "1";
async function drainQueue() {
  if (STANDBY) return;
  if (sending) return; sending = true;
  try {
    for (;;) {
      const id = sendQueue.next(x => { const q = store.get("messages", x); return q && q.channel; });
      if (!id) break;
      const m = store.get("messages", id);
      if (!m || m.status !== "queued") continue;
      if (store.transaction(() => crm.skipQueuedImportWelcome(m.id))) continue; // imported leads: no welcome / intro
      try {
        if (m.channel === "whatsapp") { const g = crm.waMayGo(m); if (!g.ok) { store.transaction(() => crm.markMessage(m.id, "skipped", { error: g.why })); continue; } }
        const lw = m.channel === "whatsapp" && m.lead_id ? store.get("leads", m.lead_id) : null;
        const r = m.channel === "email" ? await sendBranded(m.to, crm.pwMailFor(m)) : await channels.sendWhatsApp(lw ? Object.assign({}, m, { dial_code: lw.dial_code, phone: lw.phone }) : m);
        store.transaction(() => { crm.markMessage(m.id, "sent", { provider_id: r.provider_id }); crm.pwMailDone(m.id); });
      } catch (e) {
        m.attempts = (m.attempts || 0) + 1;
        if (e.notConfigured) store.transaction(() => { crm.markMessage(m.id, "skipped", { error: e.message }); crm.pwMailDone(m.id); });
        else if (e.kind && PAUSE_MIN[e.kind] && m.attempts < 8) {
          // Provider blocked / at its limit: keep this and every other email queued, pause email, try again later
          m.error = String(e.message).slice(0, 300); store.transaction(() => { store.put("messages", m); crm.channelAlert(m.channel, "Sending paused: " + m.error, m.id); }); sendQueue.push(m, true);
          const mins = PAUSE_MIN[e.kind], until = sendQueue.pause(m.channel, mins * 60000, m.error);
          console.error(`Email paused for ${mins} min (${sendQueue.counts().urgent + sendQueue.counts().normal} waiting): ${m.error}`);
          clearTimeout(resumeTimer); resumeTimer = setTimeout(drainQueue, Math.max(1000, until - Date.now() + 1000)); if (resumeTimer.unref) resumeTimer.unref();
        }
        else if (e.retry && m.attempts < 4) { store.put("messages", m); setTimeout(() => { sendQueue.push(m); drainQueue(); }, 60000 * m.attempts); }
        else store.transaction(() => { crm.markMessage(m.id, "failed", { error: e.message }); crm.pwMailDone(m.id); });
      }
    }
  } finally { sending = false; }
}

/* ------------------------------------------------------- daily MIS email */
async function sendMis(day, to) {
  const m = crm.misSummary(day);
  const mail = crm.systemEmail("tpl_sys_digest", { digest: m.text, date: day, leads: m.leads, ftds: m.ftds });
  for (const r of to) await sendBranded(r, mail);
  return { sent: to.length, subject: m.subject, day };
}
async function dailyMis() {
  const s = crm.getSettings(), cfg = s.mis_email || {};
  if (!cfg.enabled || !(cfg.recipients || []).length || !channels.status().email.configured) return;
  const now = new Date(Date.now() + (Number(s.tz_offset_min) || 0) * 60000), today = now.toISOString().slice(0, 10);
  if (now.getUTCHours() < (cfg.hour || 0) || s.mis_last_sent === today) return;
  store.transaction(() => { const st = store.get("settings", "main"); st.mis_last_sent = today; store.put("settings", st); });
  const y = new Date(now.getTime() - 864e5).toISOString().slice(0, 10);
  await sendMis(y, cfg.recipients);
  console.log("✔ Daily MIS email sent for", y);
}

/* ----------------------------------------------------------------- helpers */
const clean = (v, max = 200) => (v == null ? "" : String(v)).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
function clientIp(req) {
  if (TRUST_PROXY) { const cf = req.headers["cf-connecting-ip"]; if (cf) return clean(cf, 64); const x = req.headers["x-forwarded-for"]; if (x) return clean(String(x).split(",")[0], 64); }
  return clean(req.socket.remoteAddress, 64);
}
function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (v.reset < n) hits.delete(k); }, windowMs).unref();
  return key => { const n = Date.now(), h = hits.get(key) || { n: 0, reset: n + windowMs }; if (h.reset < n) { h.n = 0; h.reset = n + windowMs; } h.n++; hits.set(key, h); return h.n <= max; };
}
const leadLimit = limiter(8, 15 * 60e3), loginLimit = limiter(60, 15 * 60e3), hookLimit = limiter(600, 15 * 60e3);
const env = k => (process.env[k] || "").trim();
const safeEq = (a, b) => { a = Buffer.from(String(a || "")); b = Buffer.from(String(b || "")); return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b); };

const sign = d => crypto.createHmac("sha256", SESSION_SECRET).update(d).digest("base64url");
// Session cookie: user id . session version . expiry . HMAC. Changing a password, deactivating an account
// or "Sign out everywhere" bumps the version, which ends every existing session for that user.
function makeToken(uid, ver) { const body = Buffer.from(uid).toString("base64url") + "." + (ver || 0) + "." + (Date.now() + SESSION_HOURS * 3600e3); return body + "." + sign(body); }
function sessionUser(req) {
  const m = (req.headers.cookie || "").split(/;\s*/).find(c => c.startsWith("ag_crm="));
  const p = (m ? decodeURIComponent(m.slice(7)) : "").split("."); if (p.length !== 4) return null;
  const a = Buffer.from(sign(p[0] + "." + p[1] + "." + p[2])), b = Buffer.from(p[3]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b) || Number(p[2]) < Date.now()) return null;
  const u = store.get("users", Buffer.from(p[0], "base64url").toString());
  if (!u || u.active === false || Number(p[1]) !== (u.session_ver || 0)) return null;
  return { id: u.id, name: u.name, role: u.role, email: u.email, phone: u.phone, username: u.username, accepts_leads: u.accepts_leads !== false };
}
const cookie = (v, age) => `ag_crm=${encodeURIComponent(v)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${IS_PROD ? "; Secure" : ""}`;

const SEC = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "SAMEORIGIN", ...(IS_PROD ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}) };
function send(res, status, body, headers = {}) {
  if (res.sending) return; res.sending = true;
  const str = typeof body === "string";
  const write = () => {
    res.writeHead(status, { ...SEC, "Content-Type": str ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
    res.end(str ? body : JSON.stringify(body));
  };
  // Postgres: answer only after this request's changes are in the database (the server's disk may not survive a restart).
  // After 10 s the answer goes anyway; the changes stay queued and in the journal.
  return store && store.kind === "postgres" && store.status().pending ? store.flush(10000).then(write) : write();
}
function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(Object.assign(new Error("Request too large"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks))); req.on("error", reject);
  });
}
async function readJson(req, limit) { const raw = await readBody(req, limit); if (!raw.length) return {}; try { return JSON.parse(raw.toString("utf8")); } catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); } }

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };
const PUBLIC = path.join(ROOT, "public");
function serveFile(req, res, file, extra = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "Not found");
    res.writeHead(200, { ...SEC, "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Content-Length": st.size, "Cache-Control": file.endsWith(".html") ? "no-cache" : "public, max-age=3600", ...extra });
    if (req.method === "HEAD") return res.end(); fs.createReadStream(file).pipe(res);
  });
}
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === CRM_PATH) return send(res, 301, "", { Location: CRM_PATH + "/" });
  if (rel.startsWith(CRM_PATH + "/")) {
    const sub = rel.slice(CRM_PATH.length + 1) || "index.html";
    if (sub === "core.js") return send(res, 404, "Not found");
    const file = path.normalize(path.join(PUBLIC, "crm", sub));
    if (!file.startsWith(path.join(PUBLIC, "crm") + path.sep)) return send(res, 403, "Forbidden");
    return serveFile(req, res, file, { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; media-src https: data: blob:; frame-src blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
  }
  if (rel.startsWith("/crm/")) return send(res, 404, "Not found"); // hide the default path when CRM_PATH is customised
  // Ops phone app (Dec 28): the phone screens at a neutral address, so the app never carries the back office's path
  if (rel === "/ops") return send(res, 301, "", { Location: "/ops/" });
  if (rel === "/ops/app.json") return opsAppInfo().then(i => send(res, 200, JSON.stringify(i), { "Content-Type": "application/json", "Cache-Control": "no-store" }));
  if (rel === "/ops/download") return opsAppInfo().then(i => i.url ? send(res, 302, "", { Location: i.url, "Cache-Control": "no-store" }) : send(res, 404, "The app isn't published yet."));
  if (rel === "/ops/" || rel === "/ops/api.js") return serveFile(req, res, path.join(PUBLIC, "crm", rel === "/ops/" ? "m.html" : "api.js"), { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
  if (rel === "/portal") return send(res, 301, "", { Location: "/portal/" });
  if (rel === "/partners" || rel === "/partners/") return send(res, 301, "", { Location: "/#partners" });
  if (rel === "/start" || rel === "/start/") return serveFile(req, res, path.join(PUBLIC, "start.html"), { "Cache-Control": "no-cache" });
  if (rel.startsWith("/portal/")) {
    const file = path.normalize(path.join(PUBLIC, rel.endsWith("/") ? rel + "index.html" : rel));
    if (!file.startsWith(path.join(PUBLIC, "portal") + path.sep)) return send(res, 403, "Forbidden");
    return serveFile(req, res, file, { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; frame-src blob: data:; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
  }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, "Forbidden");
  serveFile(req, res, file);
}

/* -------------------------------------------------------------------- RPC */
// Every CRM screen calls one of these. Permissions are enforced inside the core.
const RPC = {
  meta: u => Object.assign(crm.meta(u), { channels: channels.status(), send_queue: Object.assign(sendQueue.counts(), { paused: sendQueue.pausedInfo() }), mode: "server", telephony: { mode: env("TELEPHONY_CLICK_URL") ? "click" : "tel" } }),
  queue: u => crm.queue(u),
  channelAlerts: u => crm.channelAlerts(u), resolveChannelAlert: (u, key) => crm.resolveChannelAlert(u, key),
  academy: u => { const list = academyCatalog(); return { episodes: list.map(e => Object.assign({}, e, { quiz: e.quiz.map(q => ({ q: q[0], options: q[1], answer: q[2], why: q[3] })) })), me: crm.academyMine(u), ready: list.filter(e => e.has_video).length, planned: list.length }; },
  academySave: (u, no, d) => crm.academySave(u, no, d),
  academyTeam: u => crm.academyTeam(u, academyCatalog().filter(e => e.has_video).length),
  providerHooks: u => { if (u.role !== "admin") throw new CrmError("Only admins can see this.", 403); return { interakt: HOOK_PATHS.interakt + hookToken("interakt"), resend: HOOK_PATHS.resend + hookToken("resend") }; },
  listLeads: (u, f) => crm.listLeads(u, f), getLead: (u, id) => crm.getLead(u, id), addLead: (u, d) => crm.addLead(u, d),
  reopenNotInterested: (u, id) => crm.reopenNotInterested(u, id), updateLead: (u, id, p) => crm.updateLead(u, id, p), changeStage: (u, id, s, o) => crm.changeStage(u, id, s, o),
  assignLeads: (u, ids, owner) => crm.assignLeads(u, ids, owner), reassignPool: u => crm.reassignPool(u), bulkStage: (u, ids, s, o) => crm.bulkStage(u, ids, s, o), deleteLeads: (u, ids) => crm.deleteLeads(u, ids),
  logCall: (u, id, c) => crm.logCall(u, id, c), addNote: (u, id, t) => crm.addNote(u, id, t),
  createTask: (u, id, t) => crm.createTask(u, id, t), completeTask: (u, id, o) => crm.completeTask(u, id, o), rescheduleTask: (u, id, d) => crm.rescheduleTask(u, id, d), dueReminders: u => crm.dueReminders(u), reminderAction: (u, id, a, m) => crm.reminderAction(u, id, a, m), listTasks: (u, f) => crm.listTasks(u, f),
  sendMessage: (u, id, p) => crm.sendMessage(u, id, p), listMessages: (u, f) => crm.listMessages(u, f),
  report: (u, t, f) => crm.report(u, t, f),
  listUsers: u => crm.listUsers(u), saveUser: (u, p) => crm.saveUser(u, p), setAvailability: (u, a) => crm.setAvailability(u, a),
  listRules: u => crm.listRules(u), saveRule: (u, r) => crm.saveRule(u, r), deleteRule: (u, id) => crm.deleteRule(u, id),
  previewEmail: (u, t) => { const p = crm.previewTemplate(u, t), s = crm.getSettings(), file = configOf(s).logo_file, r = renderEmail(p, s, file ? { logo_src: "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "public", "assets", file)).toString("base64") } : {}); return { subject: p.subject, text: r.text, html: r.html }; },
  listTemplates: u => crm.listTemplates(u), saveTemplate: (u, t) => crm.saveTemplate(u, t), deleteTemplate: (u, id) => crm.deleteTemplate(u, id),
  listAutomations: u => crm.listAutomations(u), saveAutomation: (u, a) => crm.saveAutomation(u, a), deleteAutomation: (u, id) => crm.deleteAutomation(u, id),
  listNotifications: u => crm.listNotifications(u), markRead: (u, ids) => crm.markRead(u, ids),
  bannersView: u => crm.bannersView(u), saveBanners: (u, l) => crm.saveBanners(u, l),
  getSettings: u => Object.assign(crm.getSettings(), { channels: channels.status(), integrations: integrations() }), saveSettings: (u, p) => crm.saveSettings(u, p),
  importLeads: (u, rows, o) => crm.importLeads(u, rows, o), listBatches: u => crm.listBatches(u), bulkReassign: (u, p) => crm.bulkReassign(u, p), findLeadsByList: (u, t) => crm.findLeadsByList(u, t), mergeAllDuplicates: (u, o) => crm.mergeAllDuplicates(u, o), exportLeads: (u, f) => crm.exportLeads(u, f),
  adminUserAction: (u, id, action) => crm.adminUserAction(u, id, action), listLogins: (u, f) => crm.listLogins(u, f),
  totpBegin: u => crm.totpBegin(u), totpEnable: (u, code) => crm.totpEnable(u, code), totpDisable: (u, code) => crm.totpDisable(u, code),
  exportAll: u => crm.exportAll(u),
  // sales
  submitDeposit: (u, id, d) => crm.submitDeposit(u, id, d), verifyDeposit: (u, id, ok, why) => crm.verifyDeposit(u, id, ok, why), listDeposits: (u, f) => crm.listDeposits(u, f),
  uploadFile: (u, id, f) => crm.uploadFile(u, id, f), getFile: (u, id) => crm.getFile(u, id),
  setChecklist: (u, id, k, d, v) => crm.setChecklist(u, id, k, d, v), listPipeline: (u, f) => crm.listPipeline(u, f), targets: (u, f) => crm.targets(u, f),
  listDnc: u => crm.listDnc(u), addDnc: (u, p) => crm.addDnc(u, p), removeDnc: (u, id) => crm.removeDnc(u, id), listOptOuts: u => crm.listOptOuts(u),
  duplicateGroups: u => crm.duplicateGroups(u), mergeLeads: (u, keep, ids) => crm.mergeLeads(u, keep, ids), listRecycle: u => crm.listRecycle(u), recycleLeads: (u, ids) => crm.recycleLeads(u, ids),
  listConversations: (u, f) => crm.listConversations(u, f), getConversation: (u, id) => crm.getConversation(u, id),
  listCallsForReview: (u, f) => crm.listCallsForReview(u, f), saveReview: (u, p) => crm.saveReview(u, p), listReviews: (u, f) => crm.listReviews(u, f), ackReview: (u, id) => crm.ackReview(u, id),
  setBreak: (u, r) => crm.setBreak(u, r), liveBoard: u => crm.liveBoard(u), setTarget: (u, id, n, a) => crm.setTarget(u, id, n, a),
  // marketing
  listCampaigns: u => crm.listCampaigns(u), saveCampaign: (u, c) => crm.saveCampaign(u, c), deleteCampaign: (u, id) => crm.deleteCampaign(u, id),
  addSpend: (u, p) => crm.addSpend(u, p), importSpend: (u, rows) => crm.importSpend(u, rows), deleteSpend: (u, id) => crm.deleteSpend(u, id), listSpend: (u, id) => crm.listSpend(u, id),
  previewSegment: (u, g, ch) => crm.previewSegment(u, g, ch), saveBroadcast: (u, b) => crm.saveBroadcast(u, b), submitBroadcast: (u, id) => crm.submitBroadcast(u, id),
  // optional journey: demo and company-funded account
  setDemo: (u, id, act, d) => crm.setDemo(u, id, act, d), bonusEligibility: (u, id) => crm.bonusEligibility(u, id), requestBonus: (u, id, p) => crm.requestBonus(u, id, p),
  decideBonus: (u, id, ok, p) => crm.decideBonus(u, id, ok, p), updateBonus: (u, id, p) => crm.updateBonus(u, id, p), requestBonusWithdrawal: (u, id, a) => crm.requestBonusWithdrawal(u, id, a),
  decideBonusWithdrawal: (u, id, wid, ok, why) => crm.decideBonusWithdrawal(u, id, wid, ok, why), cancelBonus: (u, id, why) => crm.cancelBonus(u, id, why), listBonuses: (u, f) => crm.listBonuses(u, f),
  // operations back office (client area)
  listLifecycle: (u, f) => crm.listLifecycle(u, f), markTradingStarted: (u, id) => crm.markTradingStarted(u, id), listTradingAccounts: (u, f) => crm.listTradingAccounts(u, f),
  opsOverview: u => crm.opsOverview(u), listClients: (u, f) => crm.listClients(u, f), getClient: (u, id) => crm.getClient(u, id), markEmailVerified: (u, id, reason) => crm.staffVerifyEmail(u, id, reason), getClientFile: (u, id) => crm.getClientFile(u, id),
  setClientStatus: (u, id, st, why) => crm.setClientStatus(u, id, st, why), listKyc: (u, f) => crm.listKyc(u, f), decideKyc: (u, id, d, why) => crm.decideKyc(u, id, d, why),
  listAccountRequests: (u, f) => crm.listAccountRequests(u, f), rejectAccount: (u, id, why) => crm.rejectAccount(u, id, why),
  setAccountPassword: (u, id, pw) => crm.setAccountPassword(u, id, pw), updateAccount: (u, id, d) => crm.updateAccount(u, id, d),
  listPayments: (u, f) => crm.listPayments(u, f), importBalances: (u, rows) => crm.importBalances(u, rows),
  // MT5 Web API
  mt5Status: u => Object.assign(crm.mt5Status(u), { api: mt5.status(), syncing: mt5Syncing }), listMt5Unlinked: (u, f) => crm.listMt5Unlinked(u, f), mt5LinkAccount: (u, id, d) => crm.mt5LinkAccount(u, id, d),
  mt5IgnoreUnlinked: (u, id, why) => crm.mt5IgnoreUnlinked(u, id, why), mt5Reconcile: (u, f) => crm.mt5Reconcile(u, f), listMt5Ops: (u, f) => crm.listMt5Ops(u, f),
  // IB / partner programme
  listIbPlans: u => crm.listIbPlans(u), saveIbPlan: (u, p) => crm.saveIbPlan(u, p), ibRunInfo: u => Object.assign(crm.ibRunInfo(u), { cron_link: (process.env.CRON_KEY || "").length >= 24 }), listMt5Groups: u => crm.listMt5Groups(u), saveMt5Group: (u, g) => crm.saveMt5Group(u, g), removeMt5Group: (u, n) => crm.removeMt5Group(u, n), savePartnerRates: (u, id, r, why) => crm.savePartnerRates(u, id, r, why), ibSettings: u => crm.ibSettings(u), saveIbSettings: (u, q) => crm.saveIbSettings(u, q), ibPlanPreview: (u, id, sym, lots, type, mp) => crm.ibPlanPreview(u, id, sym, lots, type, mp),
  listPartners: (u, f) => crm.listPartners(u, f), getPartner: (u, id) => crm.getPartner(u, id), reviewPartnerDocs: (u, id, ok, note) => crm.reviewPartnerDocs(u, id, ok, note),
  decidePartner: (u, id, d) => crm.decidePartner(u, id, d), updatePartner: (u, id, d) => crm.updatePartner(u, id, d), ibReassignClient: (u, cid, pid, why) => crm.ibReassignClient(u, cid, pid, why),
  markChargeback: (u, id, why) => crm.markChargeback(u, id, why), ibMonthReview: (u, f) => crm.ibMonthReview(u, f), ibApprovePeriod: (u, id, p) => crm.ibApprovePeriod(u, id, p),
  ibLineAction: (u, id, a, why) => crm.ibLineAction(u, id, a, why), ibAdjust: (u, id, amt, why, p) => crm.ibAdjust(u, id, amt, why, p), ibReport: (u, f) => crm.ibReport(u, f),
  uploadIbMaterial: (u, f) => crm.uploadIbMaterial(u, f), listIbMaterials: u => crm.listIbMaterials(u), deleteIbMaterial: (u, id) => crm.deleteIbMaterial(u, id),
  // Client chat: inbox, replies and settings
  listChats: (u, f) => crm.listChats(u, f || {}), getChat: (u, id) => crm.getChat(u, id), chatTake: (u, id) => crm.chatTake(u, id), chatReply: (u, id, t) => crm.chatReply(u, id, t),
  chatHandBack: (u, id) => crm.chatHandBack(u, id), chatClose: (u, id) => crm.chatClose(u, id), chatSettings: u => crm.chatSettingsView(u), saveChatSettings: (u, p) => crm.saveChatSettings(u, p || {}),
  approveBroadcast: (u, id, ok, why) => crm.approveBroadcast(u, id, ok, why), cancelBroadcast: (u, id) => crm.cancelBroadcast(u, id), listBroadcasts: u => crm.listBroadcasts(u), getBroadcast: (u, id) => crm.getBroadcast(u, id),
};
// Actions that call out to other systems (async, outside the database transaction)
const ASYNC_RPC = {
  // Ops phone app (Dec 28): the feed, one item, and actions. Every approval runs the checks again first (crm.opsGate),
  // then goes through the same handler as the back office, so the rules and the logs are the same.
  opsFeed: u => crm.opsFeed(u), opsPing: u => crm.opsPing(u), reasonCatalog: (u, kind, cid, pid) => crm.reasonCatalog(u, kind, cid, pid), allowSameTypeAccount: (u, cid, type, on) => crm.allowSameTypeAccount(u, cid, type, on), aiKycView: (u, f) => crm.aiKycView(u, f), saveAiKycSettings: (u, d) => crm.saveAiKycSettings(u, d), aiKycRecheck: (u, id, note) => crm.aiKycRecheck(u, id, note), opsApp: () => opsAppInfo(), opsItem: (u, kind, id) => crm.opsItem(u, kind, id),
  async opsAct(u, kind, id, action, d) {
    d = d && typeof d === "object" ? d : {};
    const g = store.transaction(() => crm.opsGate(u, kind, id, String(action || ""), d));
    const via = "Ops app" + (g.override ? " · approved with: " + g.override : "");
    if (kind === "chat" && action === "reply") return store.transaction(() => { const ch = store.get("chats", id); if (!ch || ch.assigned_to !== u.id || ch.status !== "open") crm.chatTake(u, id); return crm.chatReply(u, id, d.text); });
    if (kind === "chat" && action === "handback") return store.transaction(() => crm.chatHandBack(u, id));
    if (kind === "kyc" && ["approved", "rejected", "resubmit"].includes(action)) return ASYNC_RPC.decideKyc(u, id, action, d.reason || "");
    if (kind === "account" && action === "approve") return ASYNC_RPC.mt5CreateAccount(u, id, { confirm_duplicate: !!g.override });
    if (kind === "account" && action === "reject") return store.transaction(() => crm.rejectAccount(u, id, d.reason_id ? { reason_id: d.reason_id, note: d.note } : d.reason));
    if (kind === "risk" && ["confirm", "dismiss"].includes(action)) return ASYNC_RPC.reviewRisk(u, id, { action, note: d.note, then: d.then || "" });
    if (kind === "bonus" && action === "approve") { const r = await ASYNC_RPC.approveBonusClaims(u, [id]); if (r.skipped && r.skipped.length) throw new CrmError("Not approved: " + r.skipped[0].why + "."); if (r.failed.length) throw new CrmError("MT5 didn't take the credit: " + r.failed[0].error); return r; }
    if (kind === "bonus" && action === "reject") return store.transaction(() => crm.rejectBonusClaim(u, id, d.reason));
    if (kind === "withdrawal" && action === "recheck") { const p = store.get("payments", id); return store.transaction(() => crm.aiKycRecheck(u, p.client_id, "Re-checked in the ops app")); }
    if (kind === "withdrawal" && action === "approve") return ASYNC_RPC.decidePayment(u, id, "approve", { risk_reason: g.override || "" });
    if (kind === "transfer" && action === "complete") return ASYNC_RPC.decidePayment(u, id, "complete", { mt5_ticket: d.mt5_ticket || "", no_match_reason: d.mt5_ticket ? "" : (g.override || ""), note: via });
    if ((kind === "withdrawal" || kind === "deposit" || kind === "transfer") && action === "reject") return ASYNC_RPC.decidePayment(u, id, "reject", { reason: d.reason, reason_id: d.reason_id, note: d.reason_id ? d.note : "" });
    if (kind === "deposit" && action === "complete") return ASYNC_RPC.decidePayment(u, id, "complete", { amount: d.amount, reference: d.reference, note: via });
    if (kind === "money" && action === "approve") return ASYNC_RPC.mt5MoneyApprove(u, id);
    if (kind === "money" && action === "reject") return store.transaction(() => crm.mt5MoneyReject(u, id, d.reason));
    throw new CrmError("Unknown action.");
  },
  // The phone waits here until something is added or handled (or ~25 s pass), so alerts arrive within seconds.
  async aiKycStatus(u) {
    if (!["admin", "operations", "compliance"].includes(u.role)) throw new CrmError("Not allowed.", 403);
    const face = await fetch((process.env.FACE_URL || "http://127.0.0.1:8091") + "/health", { signal: AbortSignal.timeout(3000) }).then(r => r.ok).catch(() => false);
    const o = aiOpts();
    return { on: AIKYC_ON, standby: STANDBY, ai: { provider: o.provider, ready: !!o.key, model: process.env.AIKYC_MODEL || AIKYC.VISION_MODEL[o.provider === "claude" ? "claude" : "gemini"] }, face, lists: AILISTS.listsStatus() };
  },
  async opsWait(u, sig, ms) {
    const until = Date.now() + Math.min(Math.max(Number(ms) || 25000, 1000), 28000);
    for (;;) { const r = crm.opsPing(u); if (!sig || r.sig !== sig || Date.now() >= until) return r; await new Promise(z => setTimeout(z, 1500)); }
  },
  // Telegram bot (Marketing › Telegram, Settings › Telegram)
  tgView: u => crm.tgView(u), saveTgSettings: (u, d) => store.transaction(() => crm.saveTgSettings(u, d || {})),
  async tgStatus(u) { if (u.role !== "admin" && u.role !== "marketing_manager") throw new CrmError("Not allowed.", 403); return tgStatus(u); },
  async saveTgToken(u, token) {
    if (u.role !== "admin") throw new CrmError("Only admins can change the Telegram bot token.", 403);
    const k = String(token || "").trim(); if (!/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(k)) throw new CrmError("That doesn't look like a bot token. Copy the whole token from @BotFather (numbers, a colon, then letters).", 422, { token: "Check it" });
    await tg.call(k, "getMe").catch(e => { throw new CrmError("Telegram didn't accept this token: " + e.message + ". Nothing was saved.", 422, { token: "Not accepted" }); });
    store.transaction(() => { const r = tgKeyRec(); r.token = aiKeyEnc(k); r.token_at = new Date().toISOString(); r.token_by = u.id; r.secret = crypto.randomBytes(24).toString("hex"); store.put("mt5_state", r); crm.logChatKey(u, "telegram", "saved"); });
    try { return await tgConnect(u); } catch (e) { return Object.assign(await tgStatus(u), { warning: e.message }); }
  },
  async removeTgToken(u) {
    if (u.role !== "admin") throw new CrmError("Only admins can change the Telegram bot token.", 403);
    const t = tgToken(); if (t) await tg.call(t, "deleteWebhook").catch(() => {});
    store.transaction(() => { const r = tgKeyRec(); delete r.token; delete r.secret; store.put("mt5_state", r); crm.logChatKey(u, "telegram", "removed"); crm.tgSetBot(u, { bot_id: null, bot_username: "" }); });
    return tgStatus(u);
  },
  async saveTgChannel(u, channel) { store.transaction(() => crm.saveTgSettings(u, { channel })); return tgStatus(u); },
  async tgReconnect(u) { if (u.role !== "admin") throw new CrmError("Only admins can do this.", 403); return tgConnect(u); },
  async tgCampaignCreate(u, d) {
    const p = store.transaction(() => crm.tgCampaignPrepare(u, d || {}));
    const link = await tg.call(tgToken(), p.action.method, p.action.params).catch(e => { throw new CrmError("Telegram didn't create the link: " + e.message); });
    store.transaction(() => crm.tgCampaignLinked(u, p.campaign, link.invite_link)); return crm.tgView(u);
  },
  async tgCampaignRevoke(u, id) { const r = store.transaction(() => crm.tgCampaignRevoke(u, id)); if (r.action) await tg.call(tgToken(), r.action.method, r.action.params).catch(e => console.error("Telegram revoke:", e.message)); return crm.tgView(u); },
  async tgBroadcast(u, d) {
    const r = store.transaction(() => crm.tgBroadcast(u, d || {})); if (!r.actions) return r;
    tgRun(r.actions).then(x => console.log(`Telegram broadcast: ${x.ok} sent, ${x.failed} failed`)); // sent in the background, ~20 a second
    return { count: r.count, sending: true };
  },
  async tgPin(u) {
    const a = store.transaction(() => crm.tgPinPrepare(u)), t = tgToken();
    const msg = await tg.call(t, a.method, a.params).catch(e => { throw new CrmError("Telegram didn't post it: " + e.message); });
    await tg.call(t, "pinChatMessage", { chat_id: a.params.chat_id, message_id: msg.message_id, disable_notification: true }).catch(e => { throw new CrmError("Posted, but not pinned: " + e.message); });
    return { ok: true, message_id: msg.message_id };
  },
  // Risk Centre
  listRisk: (u, f) => crm.listRisk(u, f), getRiskAlert: (u, id) => crm.getRiskAlert(u, id), clientRisk: (u, id) => crm.clientRisk(u, id), riskTrial: u => crm.riskTrial(u),
  async reviewRisk(u, id, d) { const r = store.transaction(() => crm.reviewRisk(u, id, d)); drainQueue(); return r; },
  riskWithdrawal: (u, id) => store.transaction(() => crm.riskWithdrawalView(u, id)),
  riskSettings: u => crm.riskSettingsView(u), saveRiskSettings: (u, d) => store.transaction(() => crm.saveRiskSettings(u, d)),
  async riskRunNow(u) { if (!crm.canRisk(u)) throw new CrmError("Not allowed.", 403); await riskTick(); return crm.listRisk(u, {}); },
  // KYC decision; a Quick Start customer's account then opens in MT5 with the joining bonus (in the background)
  async decideKyc(u, id, d, why) { const r = store.transaction(() => crm.decideKyc(u, id, d, why)); if (d === "approved") qsOpenAfterKyc(u, id).catch(e => console.error("Quick Start:", e.message)); return r; },
  qsSettings: u => crm.qsSettingsView(u), saveQsSettings: (u, d) => store.transaction(() => crm.saveQsSettings(u, d)),
  // Staff: send the client a new email-verification link (admin, operations, sales managers; agents for their own clients)
  async resendVerifyEmail(u, clientId) {
    const r = store.transaction(() => crm.staffResendVerify(u, clientId));
    const dev = await sendClientLink("verify", r.email, r.first_name, r.verify_token, true);
    return { ok: true, email: r.email, dev_link: dev || undefined };
  },
  // WhatsApp (Interakt): settings, the API key (encrypted, never returned) and a test code
  waUtilityList: u => crm.waUtilityList(u),
  // link a service template to its approved Interakt template (code name, language, variables in order) and switch it on
  saveWaUtility(u, id, d) { if (u.role !== "admin") throw new CrmError("Only admins can change WhatsApp templates.", 403); return store.transaction(() => crm.saveWaUtility(u, id, d || {})); },
  waSettings(u) { const k = waKey(); return Object.assign(crm.waSettingsView(u), { key: { set: !!k.key, from: k.from, last4: k.key ? k.key.slice(-4) : "" }, provider: channels.status().whatsapp }); },
  saveWaSettings(u, p) { crm.saveWaSettings(u, p || {}); return RPC_WA.waSettings(u); },
  saveWaKey(u, key) {
    if (u.role !== "admin") throw new CrmError("Only admins can change the WhatsApp key.", 403);
    const k = String(key || "").trim(); if (!/^[A-Za-z0-9_\-.=+/]{20,400}$/.test(k)) throw new CrmError("That doesn't look like an Interakt API key. Copy the whole key from Interakt → Settings → Developer settings.", 422, { key: "Paste the whole key" });
    store.transaction(() => { const r = waKeyRec(); r.interakt = aiKeyEnc(k); r.interakt_at = new Date().toISOString(); r.interakt_by = u.id; store.put("mt5_state", r); crm.logChatKey(u, "interakt", "saved"); });
    return RPC_WA.waSettings(u);
  },
  removeWaKey(u) { if (u.role !== "admin") throw new CrmError("Only admins can change the WhatsApp key.", 403); store.transaction(() => { const r = waKeyRec(); delete r.interakt; store.put("mt5_state", r); crm.logChatKey(u, "interakt", "removed"); }); return RPC_WA.waSettings(u); },
  async testWaUtility(u, id, dial, phone) {
    if (u.role !== "admin") throw new CrmError("Only admins can send a test.", 403);
    if (!waKey().key) throw new CrmError("Add the Interakt API key first.");
    if (!/^\+?\d{1,4}$/.test(String(dial || "").trim()) || String(phone || "").replace(/\D/g, "").length < 6) throw new CrmError("Enter the country code (e.g. +971) and the mobile number.");
    const w = crm.waUtilityTestPayload(u, id), to = channels.splitPhone(dial, phone);
    try { await channels.sendWhatsApp({ id: "test-" + Date.now(), wa_template: w, dial_code: to.countryCode, phone: to.phoneNumber, to: to.countryCode + to.phoneNumber }); }
    catch (e) { throw new CrmError("Not sent: " + e.message); }
    return { ok: true, to: to.countryCode + " " + to.phoneNumber, template: w.name };
  },
  async testWaOtp(u, dial, phone) {
    if (u.role !== "admin") throw new CrmError("Only admins can send a test code.", 403);
    const c = crm.waSettingsView(u); if (!waKey().key) throw new CrmError("Add the Interakt API key first."); if (!c.otp_template) throw new CrmError("Enter the OTP template's code name first.");
    if (!/^\+?\d{1,4}$/.test(String(dial || "").trim()) || String(phone || "").replace(/\D/g, "").length < 6) throw new CrmError("Enter the country code (e.g. +91) and the mobile number.");
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    try { await channels.sendWhatsAppOtp({ dial_code: dial, phone, code, template: c.otp_template, lang: c.otp_lang, copy_button: c.otp_copy_button }); }
    catch (e) { throw new CrmError("Not sent: " + e.message); }
    return { ok: true, code };
  },
  // Client chat AI keys (admins only). The key is typed by the admin; it is stored encrypted and never returned.
  async saveAiKey(u, provider, key) {
    if (u.role !== "admin") throw new CrmError("Only admins can change AI keys.", 403);
    if (!AI_ENV[provider]) throw new CrmError("Unknown AI provider.");
    const k = String(key || "").trim(); if (!/^[A-Za-z0-9_\-.]{20,300}$/.test(k)) throw new CrmError("That doesn't look like an API key. Copy the whole key and paste it again.", 422, { key: "Paste the whole key" });
    const t = await ai.test({ provider, key: k, model: provider === crm.chatAiProvider().provider ? crm.chatAiProvider().model : ai.DEFAULT_MODEL[provider] });
    if (!t.ok && !/model|not found|404/i.test(t.error || "")) throw new CrmError("The key didn't work: " + t.error + ". Nothing was saved.", 422, { key: "Key refused" });
    store.transaction(() => { const r = aiKeyRec(); r[provider] = aiKeyEnc(k); r[provider + "_at"] = new Date().toISOString(); r[provider + "_by"] = u.id; store.put("mt5_state", r); crm.logChatKey(u, provider, "saved"); });
    return { keys: aiInfo(), test: t };
  },
  removeAiKey(u, provider) {
    if (u.role !== "admin") throw new CrmError("Only admins can change AI keys.", 403);
    if (!AI_ENV[provider]) throw new CrmError("Unknown AI provider.");
    store.transaction(() => { const r = aiKeyRec(); delete r[provider]; store.put("mt5_state", r); crm.logChatKey(u, provider, "removed"); });
    return { keys: aiInfo() };
  },
  async testAi(u) { if (u.role !== "admin") throw new CrmError("Only admins can test the AI.", 403); const o = aiOpts(); return Object.assign(await ai.test(o), { provider: o.provider, model: o.model }); },
  // Lists the B2BINPAY wallets so the admin can pick the wallet ID for a payment method
  async gatewayWallets(u) { if (u.role !== "admin") throw new CrmError("Only admins can see payment gateway wallets.", 403); return b2b.wallets(); },
  async dial(u, leadId) {
    const info = store.transaction(() => crm.dialInfo(u, leadId)), url = env("TELEPHONY_CLICK_URL");
    if (!url) return { mode: "tel", number: info.number };
    if (!info.extension) throw new CrmError("Ask an admin to add your phone extension in Team before using click-to-call.");
    const fill = t => t.replace(/\{extension\}/g, encodeURIComponent(info.extension)).replace(/\{number\}/g, encodeURIComponent(info.number)).replace(/\{number_digits\}/g, info.number.replace(/\D/g, ""));
    const method = (env("TELEPHONY_CLICK_METHOD") || "GET").toUpperCase(), headers = env("TELEPHONY_AUTH_HEADER") ? { Authorization: env("TELEPHONY_AUTH_HEADER") } : {};
    let r;
    try { r = await fetch(fill(url), { method, headers: method === "POST" ? Object.assign({ "Content-Type": "application/json" }, headers) : headers, body: method === "POST" ? fill(env("TELEPHONY_CLICK_BODY") || '{"extension":"{extension}","number":"{number}"}') : undefined, signal: AbortSignal.timeout(10000) }); }
    catch (e) { throw new CrmError("The phone system didn't answer. Dial manually for now."); }
    if (!r.ok) throw new CrmError("The phone system refused the call (" + r.status + "). Dial manually for now.");
    return { mode: "click", number: info.number, extension: info.extension };
  },
  // MT5 account actions (api mode with MT5 account creation switched on): the core prepares the action, here it is sent to MT5
  // and the result recorded. A failure leaves a visible error. Our system never moves money in MT5: deposits, withdrawals,
  // transfers, bonuses and partner payouts are done in MT5 Manager and only matched here (decidePayment / decideBonus).
  async mt5CreateAccount(u, id, o) { const r = store.transaction(() => crm.mt5AccountCreate(u, id, o)); return mt5Run(r.op, r.account, "account", u); },
  // Keep an MT5 login (e.g. a duplicate) as a spare for the next client: MT5 must show it empty; it is then locked with
  // passwords nobody knows and renamed "Spare login" until the next live account approval reuses it.
  listSpareLogins: u => crm.listSpareLogins(u),
  mt5SpareRemove: (u, login) => store.transaction(() => crm.mt5SpareRemove(u, login)),
  async mt5ReleaseLogin(u, d) {
    const p = store.transaction(() => crm.mt5SparePrepare(u, d));
    const chk = await mt5.emptyCheck(p.login);
    if (!chk.empty) throw new CrmError(`MT5 account ${p.login} isn't empty (${chk.problems.join(", ")}). Empty it in MT5 Manager first; nothing was changed.`);
    const rnd = () => mt5Actions.strongPassword(12);
    await mt5.changePassword(p.login, rnd(), "main"); await mt5.changePassword(p.login, rnd(), "investor");
    await mt5.updateUser(p.login, { name: "Spare login", email: "", phone: "", comment: "ABSEL SPARE" });
    const usr = await mt5.getUser(p.login).catch(() => ({}));
    const z = store.transaction(() => crm.mt5SpareDone(u, p, { group: usr.group }));
    mt5LogFlush(u); return z;
  },
  // Operations/admin: change a client's MT5 password in MT5 (change, then confirm with MT5, then record). Never stored unless shown to the client once.
  async mt5ChangePassword(u, id, password, o = {}) {
    const prep = store.transaction(() => crm.staffMt5PasswordPrepare(u, id, password));
    if (mt5.cfg().mode !== "api" || !mt5.configured()) throw new CrmError("The MT5 Web API is off (MT5_MODE=manual): change it in MT5 Manager, then use Record only.", 409);
    let r;
    try { const out = await mt5.changePassword(prep.login, String(password), "main"); r = { ok: true, verified: out.verified }; console.log(`MT5 password changed by ${u.username || u.id} for ${prep.login} (${out.command}${out.verified ? ", confirmed" : ""})`); }
    catch (e) { r = { ok: false, error: e.message }; console.error(`✖ MT5 password change by ${u.username || u.id} for ${prep.login} failed: ${e.message}`); }
    mt5LogFlush(u);
    return store.transaction(() => crm.staffMt5PasswordDone(u, id, r, password, { show_client: !!o.show_client }));
  },
  async mt5Leverage(u, id, lev) { const r = store.transaction(() => crm.mt5Leverage(u, id, lev)); return mt5Run(r.op, r.account, "account", u); },
  // Client deposits (Complete) and withdrawals (final approval) are posted in MT5 when MT5 money posting is on
  async decidePayment(u, id, a, d) {
    const r = store.transaction(() => crm.decidePayment(u, id, a, d)); if (!r || !r.op) { drainMoney(); return r; }
    const out = await mt5Run(r.op, r.payment, "payment", u); drainMoney();
    return Object.assign({}, out.payment, { mt5_posted: !!out.ok, mt5_error: out.error || null, mt5_unknown: !!out.unknown });
  },
  // Sales demo: created in MT5 from the lead page; the password is returned once to the person who created it
  async createSalesDemo(u, leadId, d) {
    if (mt5.cfg().mode !== "api" || !mt5.configured()) throw new CrmError("MT5 isn't connected.");
    const op = store.transaction(() => crm.salesDemoPrepare(u, leadId, d));
    const res = await runSalesDemo(op, u);
    const out = store.transaction(() => crm.salesDemoDone(op.id, res)); mt5LogFlush(u, op.id); drainQueue();
    if (!out.ok) throw new CrmError("The demo wasn't created: " + out.error);
    return Object.assign(out, { password: res.password, investor: res.investor, pw_verified: res.pw_verified, reused: !!op.reuse });
  },
  listSalesDemos: u => crm.listSalesDemos(u),
  async refreshFxNow(u) { if (u.role !== "admin" && u.role !== "operations") throw new CrmError("Only operations or an admin can do this.", 403); try { await refreshFx(); } catch (e) { throw new CrmError("Couldn't read the market rate: " + e.message + ". The last rate is kept; you can set a manual rate."); } return crm.getSettings().portal.fx; },
  async demoFreeNow(u, login) { store.transaction(() => crm.demoFreeNow(u, login)); await freeDemo(String(login)); return crm.listSalesDemos(u).rows.find(z => z.login === String(login)); },
  async demoCheckNow(u) { crm.listSalesDemos(u); if (!["admin", "operations", "manager"].includes(u.role)) throw new CrmError("Only managers or operations can do this.", 403); await demoSweep(); return crm.listSalesDemos(u); },
  mt5MoneyManualDone: (u, id, note) => store.transaction(() => crm.mt5MoneyManualDone(u, id, note)),
  // MT5 money: manual balance / credit, in / out, with a second admin approval above the limit
  listMoneyOps: (u, f) => crm.listMoneyOps(u, f),
  // Manual operations: the 6-digit code is emailed (with the details) to the MT5 money email; nothing goes to MT5 before it is entered
  // Opening an account by hand: when MT5 is connected, the password operations typed is checked in MT5 first,
  // so the client is never emailed a password MT5 doesn't accept.
  async openAccount(u, id, d = {}) {
    const login = String(d.login || "").replace(/\D/g, ""), pw = String(d.password || "");
    if (mt5.cfg().mode === "api" && login && pw && mt5.inRange(login)) {
      let ok = null; try { ok = await mt5.checkPassword(login, pw); } catch (e) { ok = null; }
      if (ok === false) throw new CrmError(`MT5 says this isn't the main password of ${login}. Copy it again from MT5 Manager (check capitals and symbols), or leave it empty and use Change password after opening.`, 422, { password: "Not accepted by MT5" });
      d = Object.assign({}, d, { pw_checked: ok });
    }
    return store.transaction(() => crm.openAccount(u, id, d));
  },
  async mt5MoneyRequest(u, d) { const r = store.transaction(() => crm.mt5MoneyRequest(u, d)); const dev = await sendMoneyOtp(r.otp); return { ok: true, needs_code: true, sent_to: maskEmail(r.otp.to), dev_code: dev || undefined, money: r.money }; },
  async mt5MoneyResendOtp(u, id) { const r = store.transaction(() => crm.mt5MoneyResendOtp(u, id)); const dev = await sendMoneyOtp(r.otp); return { ok: true, sent_to: maskEmail(r.otp.to), dev_code: dev || undefined }; },
  async mt5MoneyConfirmOtp(u, id, code) { const r = store.transaction(() => crm.mt5MoneyConfirmOtp(u, id, code)); if (!r.op) return { ok: true, waiting: true, money: r.money }; const out = await mt5Run(r.op, r.money, "money", u); return { ok: out.ok, unknown: out.unknown, error: out.error, money: out.money }; },
  async mt5MoneyApprove(u, id) { const r = store.transaction(() => crm.mt5MoneyApprove(u, id)); if (!r.op) return { ok: true, waiting: true, money: r.money }; const out = await mt5Run(r.op, r.money, "money", u); return { ok: out.ok, unknown: out.unknown, error: out.error, money: out.money }; },
  // Joining bonus campaigns: approving claims posts the credit in MT5, one after another
  listBonusCampaigns: u => crm.listBonusCampaigns(u), listBonusClaims: (u, f) => crm.listBonusClaims(u, f),
  saveBonusCampaign: (u, d) => store.transaction(() => crm.saveBonusCampaign(u, d)), scanBonusCampaign: (u, id) => store.transaction(() => crm.scanBonusCampaign(u, id)),
  rejectBonusClaim: (u, id, why) => store.transaction(() => crm.rejectBonusClaim(u, id, why)),
  async approveBonusClaims(u, ids) {
    const r = store.transaction(() => crm.approveBonusClaims(u, ids)), res = { done: 0, failed: [], unknown: 0, skipped: r.skipped };
    for (const op of r.ops) { try { const out = await mt5Run(op, null, "money", u); if (out.ok) res.done++; else if (out.unknown) res.unknown++; else res.failed.push({ login: op.login, error: out.error }); } catch (e) { res.failed.push({ login: op.login, error: e.message }); } }
    return res;
  },
  mt5MoneyReject: (u, id, why) => store.transaction(() => crm.mt5MoneyReject(u, id, why)),
  async mt5MoneyRetry(u, id) { const op = store.transaction(() => crm.mt5MoneyRetry(u, id)); const out = await mt5Run(op, null, "money", u); const o = store.get("mt5_ops", id);
    return { ok: out.ok, unknown: !!(o && o.status === "unknown"), checked_none: out.found === false, error: out.error, status: o && o.status, ticket: o && o.ticket }; },
  async mt5Check(u, id) { const op = store.transaction(() => crm.mt5OpToCheck(u, id)); return mt5Run(op, null, "account", u); },
  // Operations: read MT5 now instead of waiting for the timer
  // Settings card: does each MT5 group in Client area settings exist? (group/get, cached for a minute)
  async mt5GroupCheck(u) {
    const st = crm.mt5Status(u); if (mt5.cfg().mode !== "api" || !mt5.configured()) return { at: null, groups: [] };
    if (mt5GroupCache && Date.now() - mt5GroupCache.ms < 60000) return mt5GroupCache;
    const groups = [];
    for (const g of st.groups) { try { await mt5.getGroup(g.group); groups.push(Object.assign({}, g, { exists: true })); } catch (e) { groups.push(Object.assign({}, g, { exists: false, error: /13 |not found/i.test(e.message) ? "Not found in MT5" : e.message })); } }
    mt5LogFlush(u); mt5GroupCache = { ms: Date.now(), at: new Date().toISOString(), groups }; return mt5GroupCache;
  },
  // Every MT5 group this manager can see, with how many accounts each has (in our login range and outside it). Read only.
  async mt5ListGroups(u) {
    const st = crm.mt5Status(u); if (!["admin", "operations"].includes(u.role)) throw new CrmError("Only operations or an admin can do this.", 403);
    if (mt5.cfg().mode !== "api" || !mt5.configured()) throw new CrmError("MT5 isn't connected.");
    const used = new Map(st.groups.map(g => [g.group, g]));
    let r; try { r = await mt5.listGroups(); } catch (e) { mt5LogFlush(u); throw new CrmError("MT5 didn't list the groups: " + e.message); }
    for (const g of r.groups) { try { const l = await mt5.listLogins(g.group); g.accounts_ours = l.logins.length; g.accounts_other = l.outside.length; } catch (e) { g.accounts_error = e.message; }
      g.cent = /USC|cent/i.test(g.currency) || /cent|\bc\b|_c$|usc/i.test(g.group); const z = st.groups.filter(y => y.group === g.group); g.used_by = z.map(y => y.type + " (" + y.kind + ")").join(", "); }
    mt5LogFlush(u); return { at: new Date().toISOString(), total: r.total, groups: r.groups };
  },
  // Partners → "Run now": read the latest deals from MT5 and work out commission straight away
  async ibRunNow(u) {
    if (!["admin", "partnerships"].includes(u.role)) throw new CrmError("Only the partnerships team can run the commission calculation.", 403);
    return await ibDaily("manual", u);
  },
  // Settings → MT5 groups → "Load groups from MT5": only Global\ groups are added
  async mt5GroupsLoad(u) {
    if (!["admin", "operations"].includes(u.role)) throw new CrmError("Only an admin or operations can load groups.", 403);
    if (mt5.cfg().mode !== "api" || !mt5.configured()) throw new CrmError("MT5 isn't connected. Add groups by name instead.");
    let r; try { r = await mt5.listGroups(); } catch (e) { mt5LogFlush(u); throw new CrmError("MT5 didn't list the groups: " + e.message); }
    mt5LogFlush(u); return store.transaction(() => crm.importMt5Groups(u, r.groups));
  },
  async mt5SyncNow(u) {
    crm.mt5Status(u); if (!["admin", "operations"].includes(u.role)) throw new CrmError("Only operations can do this.", 403);
    if (mt5.cfg().mode !== "api") throw new CrmError("MT5 is in manual mode (MT5_MODE=manual in .env).");
    try { const r = await mt5Sync(u); drainQueue(); return r; } catch (e) { throw new CrmError("MT5 sync failed: " + e.message); }
  },
  async sendTestEmail(u) {
    if (u.role !== "admin") throw new CrmError("Only admins can do this.", 403);
    if (!channels.status().email.configured) throw new CrmError("Connect an email provider first (EMAIL_PROVIDER in .env).");
    const me = store.get("users", u.id), to = me && me.email; if (!to) throw new CrmError("Add your email address to your user first.");
    await sendBranded(to, crm.previewTemplate(u, { subject: "Test email from {{company}}", preheader: "This is how your emails look.", category: "marketing", body: "Hi {{first_name}},\n\nThis is a test of the branded email layout, with sample data:\n• logo and header colour\n• button colour\n• footer text\n\n{{button:Open the client area|{{login_url}}}}\n\nThe {{company}} team" }));
    return { to };
  },
  async sendMisNow(u) {
    if (u.role !== "admin") throw new CrmError("Only admins can do this.", 403);
    const cfg = crm.getSettings().mis_email || {};
    if (!channels.status().email.configured) throw new CrmError("Connect an email provider first (EMAIL_PROVIDER in .env).");
    if (!(cfg.recipients || []).length) throw new CrmError("Add at least one recipient and save settings first.");
    const s = crm.getSettings(), y = new Date(Date.now() + (Number(s.tz_offset_min) || 0) * 60000 - 864e5).toISOString().slice(0, 10);
    return sendMis(y, cfg.recipients);
  },
};
function integrations() {
  return {
    lead_api: !!env("LEAD_API_KEY"), meta_leads: !!(env("META_VERIFY_TOKEN") && env("META_PAGE_TOKEN")), google_leads: !!env("GOOGLE_LEAD_KEY"),
    telephony_click: !!env("TELEPHONY_CLICK_URL"), telephony_webhook: !!env("TELEPHONY_WEBHOOK_TOKEN"),
    b2binpay: b2b.status(), b2binpay_callback: siteUrl() + "/webhooks/payments/b2binpay",
    cyrafa: cyrafa.status(), cyrafa_callback: siteUrl() + "/webhooks/payments/cyrafa",
    mt5: mt5.status(), database: store.status ? store.status() : { kind: "sqlite", file: path.basename(DB_FILE) },
  };
}

async function rpc(req, res) {
  if (req.headers["x-requested-with"] !== "absel-crm") return send(res, 403, { ok: false, error: "Forbidden" }); // CSRF guard
  const u = sessionUser(req);
  if (!u) return send(res, 401, { ok: false, error: "Please sign in." });
  const b = await readJson(req);
  const fn = RPC[b.method], afn = ASYNC_RPC[b.method];
  if (!fn && !afn) return send(res, 404, { ok: false, error: "Unknown action" });
  const g = crm.gate(u); // forced password change / required two-step setup come first
  if (g && !["meta", "totpBegin", "totpEnable"].includes(b.method)) return send(res, 403, { ok: false, error: g === "change_password" ? "Change your password first." : "Set up two-step verification first.", gate: g });
  store.transaction(() => crm.heartbeat(u)); // attendance: online time
  try {
    const args = Array.isArray(b.args) ? b.args : [];
    const result = afn ? await afn(u, ...args) : store.transaction(() => fn(u, ...args));
    drainQueue();
    send(res, 200, { ok: true, result });
  } catch (e) {
    if (e instanceof CrmError) return send(res, e.code === 404 ? 404 : e.code === 403 ? 403 : 422, { ok: false, error: e.message, fields: e.fields });
    throw e;
  }
}

/* ------------------------------------------------------- client area (portal) */
// Clients sign in with their email. Separate cookie (only sent to /api/portal) and a separate signing prefix,
// so a client session can never be used against the CRM.
const PORTAL_HOURS = Number(process.env.PORTAL_SESSION_HOURS || 8);
const signP = d => sign("client:" + d);
function makeClientToken(id, ver) { const body = Buffer.from(id).toString("base64url") + "." + (ver || 0) + "." + (Date.now() + PORTAL_HOURS * 3600e3); return body + "." + signP(body); }
function sessionClient(req) {
  const m = (req.headers.cookie || "").split(/;\s*/).find(c => c.startsWith("ag_client="));
  const p = (m ? decodeURIComponent(m.slice(10)) : "").split("."); if (p.length !== 4) return null;
  const a = Buffer.from(signP(p[0] + "." + p[1] + "." + p[2])), b = Buffer.from(p[3]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b) || Number(p[2]) < Date.now()) return null;
  const x = store.get("clients", Buffer.from(p[0], "base64url").toString());
  if (!x || x.status !== "active" || Number(p[1]) !== (x.session_ver || 0)) return null;
  return { id: x.id };
}
const clientCookie = (v, age) => `ag_client=${encodeURIComponent(v)}; Path=/api/portal; HttpOnly; SameSite=Strict; Max-Age=${age}${IS_PROD ? "; Secure" : ""}`;
const regLimit = limiter(6, 60 * 60e3), forgotLimit = limiter(6, 60 * 60e3);
const siteUrl = () => (crm.getSettings().site_url || "").replace(/\/+$/, "") || "http://localhost:" + PORT;
const brand = () => ((crm.getSettings().portal || {}).brand) || "Absel Global";
// Verification and reset links are emailed directly and never stored in the message log
// strict: throw when the email can't be sent (staff actions show the reason); otherwise only log it
const maskEmail = e => String(e || "").replace(/^(.)(.*)(.@.*)$/, (m, a, b, c) => a + "•".repeat(Math.min(6, b.length)) + c);
// The MT5 money code. The code is never logged in production; in development (no email set up) it is returned so it can be typed in.
async function sendMoneyOtp(m) {
  try { await sendBranded(m.to, { subject: m.subject, preheader: m.preheader, body: m.body, category: "transactional", audience: "staff" }); return null; }
  catch (e) { if (!IS_PROD) return m.code; console.error("MT5 money code email failed:", e.message); throw new CrmError("The confirmation code couldn't be emailed: " + e.message + ". Nothing was sent to MT5.", 502); }
}
async function sendClientLink(kind, to, firstName, token, strict = false) {
  const link = siteUrl() + "/portal/#" + kind + "?t=" + encodeURIComponent(token);
  const mail = crm.systemEmail(kind === "verify" ? "tpl_sys_verify" : "tpl_sys_reset", { first_name: firstName, company: brand(), [kind === "verify" ? "verify_url" : "reset_url"]: link });
  try { await sendBranded(to, mail); return null; }
  catch (e) {
    if (!IS_PROD) { console.log(`  [dev] ${kind} link for ${to}: ${link}`); return link; }
    console.error("Client email failed:", e.message);
    if (strict) throw new CrmError("The email couldn't be sent: " + e.message, 502);
    return null;
  }
}
const PORTAL_RPC = {
  me: c => { const m = crm.portalMe(c); if (m.config.methods.some(x => x.gateway === "cyrafa")) { const st = cyrafa.status(); m.config.card = { currency: st.currency, rate: st.rate }; } return m; },
  gatewayReturn: (c, id, r) => crm.portalGatewayReturn(c, id, r), updateProfile: (c, p) => crm.portalUpdateProfile(c, p), uploadProblem: (c, d) => crm.portalUploadProblem(c, d), submitKyc: c => crm.portalSubmitKyc(c), uploadKyc: (c, f) => crm.portalUploadKyc(c, f), getFile: (c, id) => crm.portalGetFile(c, id),
  requestAccount: (c, p) => crm.portalRequestAccount(c, p), revealPassword: (c, id) => crm.portalRevealPassword(c, id),
  deposit: (c, d) => crm.portalDeposit(c, d), withdraw: (c, d) => crm.portalWithdraw(c, d), transfer: (c, d) => crm.portalTransfer(c, d), cancel: (c, id) => crm.portalCancel(c, id), track: (c, ev) => crm.portalTrack(c, ev), history: (c, f) => crm.portalHistory(c, f),
  totpBegin: c => crm.portalTotpBegin(c), totpEnable: (c, code) => crm.portalTotpEnable(c, code), totpDisable: (c, code) => crm.portalTotpDisable(c, code),
  // Partner section (clients are masked)
  ibMe: c => crm.portalIbMe(c), ibApply: (c, d, meta) => crm.portalIbApply(c, d, meta), ibDashboard: (c, f) => crm.portalIbDashboard(c, f || {}), ibClients: (c, f) => crm.portalIbClients(c, f || {}),
  ibSubs: (c, f) => crm.portalIbSubs(c, f || {}), ibCommissions: (c, f) => crm.portalIbCommissions(c, f || {}), ibPayout: (c, d) => crm.portalIbPayout(c, d || {}), ibPayouts: c => crm.portalIbPayouts(c),
  ibMaterials: c => crm.portalIbMaterials(c), ibMaterialFile: (c, id) => crm.portalIbMaterialFile(c, id),
  // Client chat (the AI answer for chatSend is fetched in portal() below, outside the transaction)
  phoneOtpVerify: (c, code) => crm.portalPhoneOtpVerify(c, code),
  chat: c => crm.portalChat(c), chatUnread: c => crm.portalChatUnread(c), chatTeam: c => crm.portalChatTeam(c), chatRate: (c, up) => crm.portalChatRate(c, up), chatSend: (c, t) => crm.portalChatSend(c, t),
};
const RPC_WA = { waSettings: (...a) => ASYNC_RPC.waSettings(...a) };
// One AI answer at a time per chat: a second message waits for the first answer, then is answered with the whole conversation
const aiChains = new Map();
function chatAi(chatId) {
  const run = async () => {
    const ctx = store.transaction(() => crm.chatAiContext(chatId)); if (!ctx) return null;
    if (!ctx.messages.length || ctx.messages[ctx.messages.length - 1].role !== "user") return null; // already answered
    const out = await ai.answer(ctx, aiOpts());
    if (out.error) console.error(`✖ Chat AI (${chatId}): ${out.error}`);
    const r = store.transaction(() => crm.chatAiReply(chatId, out.error ? { error: out.error } : out)); drainQueue(); return r;
  };
  const p = (aiChains.get(chatId) || Promise.resolve()).catch(() => {}).then(run);
  aiChains.set(chatId, p); p.finally(() => { if (aiChains.get(chatId) === p) aiChains.delete(chatId); }).catch(() => {});
  return p;
}
const portalErr = (res, e) => { if (e instanceof CrmError) return send(res, e.code === 401 ? 401 : e.code === 404 ? 404 : e.code === 403 ? 403 : 422, { ok: false, error: e.message, fields: e.fields }); throw e; };
async function portal(req, res, p) {
  if (req.headers["x-requested-with"] !== "absel-portal") return send(res, 403, { ok: false, error: "Forbidden" }); // CSRF guard
  const ip = clientIp(req), meta = { ip, ua: clean(req.headers["user-agent"], 200) };
  try {
    if (p === "register") {
      if (!regLimit(ip)) return send(res, 429, { ok: false, error: "Too many sign-ups from this network. Try again later." });
      const b = await readJson(req, 20480);
      if (b.website) return send(res, 200, { ok: true }); // honeypot
      const r = store.transaction(() => crm.portalRegister(b, meta)); drainQueue();
      const dev = await sendClientLink("verify", r.client.email, r.client.first_name, r.verify_token);
      return send(res, 201, { ok: true, dev_link: dev || undefined }, { "Set-Cookie": clientCookie(makeClientToken(r.client.id, 0), PORTAL_HOURS * 3600) });
    }
    if (p === "login") {
      if (!loginLimit(ip)) return send(res, 429, { ok: false, error: "Too many attempts from this network. Try again in 15 minutes." });
      const b = await readJson(req, 4096), email = clean(b.email, 160).toLowerCase(), password = String(b.password || "").slice(0, 200), code = clean(b.code, 10);
      const generic = () => send(res, 401, { ok: false, error: "Wrong email or password." });
      const { client } = crm.portalAuthLookup(email);
      if (!client) { verifyPassword(password, DUMMY_HASH); return generic(); }
      if (client.locked) { const mins = Math.max(1, Math.ceil((Date.parse(client.locked_until) - Date.now()) / 60000)); return send(res, 423, { ok: false, error: `Too many wrong attempts. Try again in ${mins} min or reset your password.` }); }
      if (!client.active) { verifyPassword(password, DUMMY_HASH); return send(res, 403, { ok: false, error: "This account is suspended. Contact support." }); }
      if (!verifyPassword(password, client.password_hash)) { store.transaction(() => crm.portalAuthResult(email, "bad_password", meta)); return generic(); }
      if (client.totp_enabled) {
        if (!code) return send(res, 200, { ok: false, need_code: true });
        if (!crm.portalTotpCheck(client.id, code)) { store.transaction(() => crm.portalAuthResult(email, "bad_code", meta)); return send(res, 401, { ok: false, need_code: true, error: "That code is wrong or expired." }); }
      }
      const r = store.transaction(() => crm.portalAuthResult(email, "ok", meta));
      return send(res, 200, { ok: true }, { "Set-Cookie": clientCookie(makeClientToken(r.id, r.session_ver), PORTAL_HOURS * 3600) });
    }
    if (p === "logout") return send(res, 200, { ok: true }, { "Set-Cookie": clientCookie("", 0) });
    if (p === "verify") { const b = await readJson(req, 2048); store.transaction(() => crm.portalVerifyEmail(b.token)); return send(res, 200, { ok: true }); }
    if (p === "forgot") {
      if (!forgotLimit(ip)) return send(res, 429, { ok: false, error: "Too many requests. Try again later." });
      const b = await readJson(req, 2048), r = store.transaction(() => crm.portalForgot(clean(b.email, 160)));
      const dev = r ? await sendClientLink("reset", r.email, r.first_name, r.reset_token) : null;
      return send(res, 200, { ok: true, dev_link: dev || undefined }); // same answer whether or not the email exists
    }
    if (p === "reset") {
      if (!loginLimit(ip)) return send(res, 429, { ok: false, error: "Too many attempts. Try again later." });
      const b = await readJson(req, 4096); store.transaction(() => crm.portalReset(b.token, String(b.password || ""))); return send(res, 200, { ok: true });
    }
    const c = sessionClient(req);
    if (!c) return send(res, 401, { ok: false, error: "Please sign in." }, { "Set-Cookie": clientCookie("", 0) });
    if (p === "resend") { const r = store.transaction(() => crm.portalResendVerify(c)); const dev = await sendClientLink("verify", r.email, r.first_name, r.verify_token); return send(res, 200, { ok: true, dev_link: dev || undefined }); }
    if (p === "password") {
      if (!loginLimit(ip)) return send(res, 429, { ok: false, error: "Too many attempts. Try again later." });
      const b = await readJson(req, 4096), x = store.get("clients", c.id);
      if (!verifyPassword(String(b.current || ""), x.password_hash)) return send(res, 422, { ok: false, error: "Your current password is wrong.", fields: { current: "Wrong password" } });
      const r = store.transaction(() => crm.portalSetPassword(c, String(b.password || ""), null));
      return send(res, 200, { ok: true }, { "Set-Cookie": clientCookie(makeClientToken(c.id, r.session_ver), PORTAL_HOURS * 3600) });
    }
    if (p === "rpc") {
      const b = await readJson(req, 9 * 1024 * 1024), fn = PORTAL_RPC[b.method];
      // The client changes their own MT5 password: checks, then MT5 (change, then confirm), then the record and the email
      if (b.method === "changeMt5Password") {
        const [accountId, d] = Array.isArray(b.args) ? b.args : [];
        const prep = store.transaction(() => crm.portalMt5PasswordPrepare(c, accountId, d || {}));
        let r;
        if (mt5.cfg().mode !== "api" || !mt5.configured()) r = { ok: false, error: "MT5 Web API not configured (MT5_MODE=manual)" };
        else {
          try { const out = await mt5.changePassword(prep.login, String(d.password), "main"); r = { ok: true, verified: out.verified }; console.log(`MT5 password changed by the client for ${prep.login} (${out.command}${out.verified ? ", confirmed" : ", no check command on this server"})`); }
          catch (e) {
            const rc = String(e.message || "");
            r = { ok: false, error: rc, network: !!(e.network || e.timeout), unverified: !!e.unverified, invalid: /Invalid parameters|password/i.test(rc) && !/permission|access denied|not found|unexpected answer/i.test(rc) && !e.unverified };
            console.error(`✖ MT5 password change for ${prep.login} failed: ${rc}`);
          }
        }
        const result = store.transaction(() => crm.portalMt5PasswordDone(c, accountId, r)); drainQueue();
        return send(res, 200, { ok: true, result });
      }
      // Phone check: the code is made by the core (only its hash is kept), sent by WhatsApp here, and never logged or returned
      if (b.method === "phoneOtpSend") {
        const r = store.transaction(() => crm.portalPhoneOtpStart(c));
        try { await channels.sendWhatsAppOtp(r); }
        catch (e) { store.transaction(() => crm.portalPhoneOtpFailed(c)); console.error("WhatsApp code not sent:", e.message); return send(res, 422, { ok: false, error: "We couldn't send the WhatsApp code right now. Please try again in a few minutes." }); }
        return send(res, 200, { ok: true, result: { sent_to: r.masked } });
      }
      if (!fn) return send(res, 404, { ok: false, error: "Unknown action" });
      const args = Array.isArray(b.args) ? b.args.slice(0, 4) : []; if (b.method === "ibApply") args[1] = meta; // the agreement records the IP it was accepted from
      let result = store.transaction(() => fn(c, ...args)); drainQueue();
      if (b.method === "deposit" && result.gateway && result.gateway.status === "creating") result = await startGatewayPayment(result);
      if (b.method === "requestAccount") result = await autoDemo(result);
      if (b.method === "chatSend" && result.ask_ai) { const r2 = await chatAi(result.ask_ai); result = r2 || store.transaction(() => crm.portalChat(c)); }
      return send(res, 200, { ok: true, result });
    }
    return send(res, 404, { ok: false, error: "Not found" });
  } catch (e) { return portalErr(res, e); }
}

/* ----------------------------------------------------- payment gateways */
// The client's deposit request exists first; then we ask the provider for the invoice. If that fails the request is closed.
async function startGatewayPayment(pay) {
  try {
    const rec = store.get("payments", pay.id);
    if (pay.gateway.provider === "cyrafa") {
      const x = store.get("clients", rec.client_id), back = siteUrl() + "/portal/#cardresult?p=" + encodeURIComponent(rec.id);
      const info = await cyrafa.createSession({ paymentId: rec.id, reference: rec.reference, amountUsd: rec.amount, clientId: x.id, name: (x.first_name + " " + x.last_name).trim(), email: x.email,
        billing: { address1: x.address, city: x.city, country: x.country, postalCode: x.postcode || "" }, successUrl: back + "&r=success", cancelUrl: back + "&r=cancel", notifyUrl: siteUrl() + "/webhooks/payments/cyrafa" });
      return store.transaction(() => crm.gatewayAttach(pay.id, info));
    }
    if (pay.gateway.provider !== "b2binpay") throw new Error("Unknown payment provider");
    const info = await b2b.createDeposit({ walletId: rec.gateway.wallet, amount: rec.amount, trackingId: pay.id, label: pay.reference, callbackUrl: siteUrl() + "/webhooks/payments/b2binpay", redirectUrl: siteUrl() + "/portal/#history", buttonText: "Back to " + brand() });
    return store.transaction(() => crm.gatewayAttach(pay.id, info));
  } catch (e) {
    console.error("Payment gateway:", e.message);
    store.transaction(() => crm.gatewayFailed(pay.id, e.message));
    throw new CrmError(e.notConfigured ? "This payment method isn't switched on yet. Choose another method or contact support." : "The payment service didn't respond. Please try again in a minute or choose another method.");
  }
}
async function applyB2b(ref, info, transfer, txid) {
  // Trust the provider's API, not only the callback: re-read the deposit when we can
  let fresh = info; try { fresh = await b2b.getDeposit(info.ext_id); } catch (e) { console.error("B2BINPAY re-read failed:", e.message); }
  const st = b2b.stateOf(fresh, transfer);
  return store.transaction(() => crm.gatewayEvent(ref || fresh.tracking_id, { ext_id: fresh.ext_id, state: st.state, note: st.note, amount: Number(fresh.paid) || 0, txid: txid || "", transfer_status: transfer ? transfer.status : null, risk: transfer ? transfer.risk : null }));
}
async function b2bCallback(req, res) {
  if (!hookLimit("b2b:" + clientIp(req))) return send(res, 429, "Too many requests");
  const raw = await readBody(req, 512 * 1024); let body = null; try { body = JSON.parse(raw.toString("utf8")); } catch (e) { return send(res, 400, "Bad JSON"); }
  if (!b2b.verifyCallback(body)) { console.error("B2BINPAY callback: bad signature"); return send(res, 401, "Bad signature"); }
  const cb = b2b.parseCallback(body);
  try { const r = await applyB2b(cb.info.tracking_id, cb.info, cb.transfer, cb.txid); if (!r.ok) console.error("B2BINPAY callback for unknown payment", cb.info.ext_id); drainQueue(); }
  catch (e) { console.error("B2BINPAY callback:", e.message); return send(res, 500, ""); } // provider retries
  res.writeHead(200, SEC); res.end();
}
// Cyrafa card payments: one signed notification per payment, sent once (8-second timeout, no retries)
async function cyrafaWebhook(req, res) {
  if (!hookLimit("cy:" + clientIp(req))) return send(res, 429, "Too many requests");
  const raw = await readBody(req, 256 * 1024), v = cyrafa.verifyWebhook(raw, req.headers);
  if (!v.ok) { console.error("Cyrafa webhook refused:", v.why); return send(res, v.why === "bad signature" ? 401 : 400, { error: v.why }); }
  let body; try { body = JSON.parse(raw.toString("utf8")); } catch (e) { return send(res, 400, { error: "invalid json" }); }
  const ev = cyrafa.parseWebhook(body);
  if (!ev.state) return send(res, 200, "");
  try {
    const r = store.transaction(() => crm.gatewayEvent(ev.ref || ev.ext_id, { ext_id: ev.ext_id, state: ev.state, amount: ev.state === "paid" ? cyrafa.toUsd(ev.amount_local) : 0, amount_local: ev.amount_local, amount_after_fees: ev.amount_after_fees, txid: ev.txid, note: ev.note }));
    if (!r.ok) console.error("Cyrafa webhook for unknown payment", ev.ref, ev.ext_id);
    drainQueue();
  } catch (e) { console.error("Cyrafa webhook:", e.message); }
  res.writeHead(200, SEC); res.end();
}
/* ----------------------------------------------------------- MT5 Web API */
// Read-only sync every MT5_SYNC_SECONDS in api mode: balances, deals, open positions. One run at a time.
let mt5Syncing = false, mt5GroupCache = null;
// Every MT5 call goes to the mt5_ops log (command, parameters without secrets, retcode, who, when). Calls are collected
// here and written after each sync or action; the keep-alive pings go with the next sync.
let mt5Calls = [];
mt5.setLog(c => { if (mt5Calls.length < 2000) mt5Calls.push(c); });
function mt5LogFlush(by, opId) {
  const calls = mt5Calls; mt5Calls = [];
  if (calls.length) try { store.transaction(() => crm.mt5LogCalls(calls, by, opId)); } catch (e) { console.error("MT5 call log:", e.message); }
}
// Daily IB commission run (default 03:00 IST): read the latest deals from MT5 first, then work out commission.
// "schedule" runs only when due; "manual" (Run now button) and "cron" (outside cron service) run straight away.
let ibRunning = false;
async function ibDaily(trigger, by) {
  if (trigger === "schedule" && !crm.ibRunDue()) return null;
  if (ibRunning) { if (trigger === "schedule") return null; throw new CrmError("The commission run is already going. Try again in a minute."); }
  ibRunning = true;
  try {
    if (mt5.cfg().mode === "api" && mt5.configured()) { for (let i = 0; i < 20 && mt5Syncing; i++) await new Promise(r => setTimeout(r, 1500)); if (!mt5Syncing) await mt5Sync(by).catch(e => console.error("MT5 sync before the commission run:", e.message)); }
    const run = store.transaction(() => crm.ibRun(by || crm.SYSTEM, trigger === "schedule" && crm.ibRunDue() ? "schedule" : trigger === "cron" ? (crm.ibRunDue() ? "schedule" : "cron") : trigger));
    if (trigger !== "manual") console.log(`✔ IB commission run (${run.trigger}): ${run.deals} closed trades, ${run.lines} lines, $${run.amount}`);
    return run;
  } finally { ibRunning = false; }
}
// GET or POST /api/cron/ib-commission?key=CRON_KEY: for an outside cron service (e.g. cron-job.org at 03:00 IST). It also
// wakes the server if the host had put it to sleep. Off unless CRON_KEY is set.
async function cronIb(req, res, url) {
  const key = process.env.CRON_KEY || "", got = String(url.searchParams.get("key") || req.headers["x-cron-key"] || "");
  if (key.length < 24) return send(res, 404, { error: "Not found" });
  const a = Buffer.from(key), b = Buffer.from(got);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return send(res, 403, { error: "Wrong key" });
  try { const run = await ibDaily("cron"); return send(res, 200, { ok: true, run }); } catch (e) { return send(res, 409, { error: e.message }); }
}
async function mt5Sync(by) {
  if (mt5Syncing) throw new Error("A sync is already running");
  mt5Syncing = true; mt5LogFlush(null);
  try { return await mt5RunSync({ mt5, crm, store }); } finally { mt5Syncing = false; mt5LogFlush(by || null); }
}
/* ---------- sales demo accounts (MT5 login series 51110001–51111000) ---------- */
const isExists = e => /3004|already exist/i.test(e.message || "");
const isRangeErr = e => /^8 |access denied|not enough rights|no rights|outside/i.test(String(e.retcode != null ? e.retcode + " " : "") + (e.message || "")) || e.range;
async function runSalesDemo(op, by) {
  const main = mt5Actions.strongPassword(12); let inv = mt5Actions.strongPassword(11); while (inv === main) inv = mt5Actions.strongPassword(11);
  let created = false, login = op.login;
  try {
    if (op.reuse) {
      const w = await mt5.demoWipe(login); // fresh before the next person: positions, orders and deals deleted, balance 0
      await mt5.demoUpdate(login, { group: op.group, name: op.name, email: op.email, phone: op.phone, country: op.country, comment: op.comment, leverage: op.leverage });
      created = true;
      const verified = await mt5.demoPasswords(login, main, inv);
      const dep = await mt5.demoDeposit(login, op.amount, "DEMO START");
      return { ok: true, login, password: main, investor: inv, pw_verified: verified, ticket: dep.ticket, wiped: w };
    }
    for (let i = 0; i < 20; i++) {
      try { await mt5.demoCreate({ login, group: op.group, name: op.name, leverage: op.leverage, email: op.email, country: op.country, phone: op.phone, comment: op.comment, passMain: main, passInvestor: inv }); created = true; break; }
      catch (e) { if (!isExists(e)) throw e; login = store.transaction(() => crm.salesDemoSkip(op.id, login, "Already exists in MT5 (not ours)")); if (!login) throw new Error("No free login left in the demo series"); }
    }
    if (!created) throw new Error("20 logins in a row already exist in MT5. Check the demo series with Absel Markets.");
    const dep = await mt5.demoDeposit(login, op.amount, "DEMO START");
    let verified = await mt5.demoCheckPassword(login, main);
    if (verified === false) verified = await mt5.demoPasswords(login, main, inv); // MT5 didn't take the password given with the account: set it again
    return { ok: true, login, password: main, investor: inv, ticket: dep.ticket, pw_verified: verified };
  } catch (e) {
    const range = isRangeErr(e);
    return { ok: false, created, range, unknown: !!(e.timeout || e.network), login,
      error: range ? `MT5 refused login ${login}: the MT5 manager isn't allowed to create or change accounts in the demo series ${mt5.demoRange().from}–${mt5.demoRange().to} (MT5 said: ${e.message}). Ask Absel Markets to add this series to the manager's rights.` : e.message };
  }
}
async function demoSweep() {
  if (mt5.cfg().mode !== "api" || !mt5.configured()) return;
  const list = store.transaction(() => crm.demoToCheck());
  for (const c of list) {
    try { const act = await mt5.demoActivity(c.login, c.since); const r = store.transaction(() => crm.demoActivityResult(c.login, act)); if (r.free) await freeDemo(c.login); }
    catch (e) { console.error("Demo check " + c.login + ":", e.message); }
  }
  // demos an admin asked to free
  for (const z of store.all("mt5_unlinked").filter(x => x.pool === "demo" && x.status === "freeing")) await freeDemo(z.login);
}
async function freeDemo(login) {
  try {
    const wiped = await mt5.demoWipe(login);
    await mt5.demoPasswords(login, mt5Actions.strongPassword(12), mt5Actions.strongPassword(11)); // the old user can't log in any more
    await mt5.demoUpdate(login, { name: "Free demo", email: "", phone: "", comment: "ABSEL DEMO FREE" });
    store.transaction(() => crm.demoFreed(login, { ok: true, wiped }));
  } catch (e) { store.transaction(() => crm.demoFreed(login, { ok: false, error: e.message })); }
  mt5LogFlush(null);
}
let lastDemoSweep = 0;
// USD → INR for UPI / Offline / Local bank: refreshed at start and every hour; the last good rate is kept if a refresh fails
const fx = require("./lib/fx.js");
let lastBonusExpiry = 0, lastFx = 0;
async function refreshFx() { try { const r = process.env.FX_OFFLINE === "1" ? null : await fx.usdInr(); if (r) store.transaction(() => crm.setFxAuto(r.rate, r.source)); return r; } catch (e) { console.error("INR rate:", e.message); throw e; } }
// Bonus credit taken back after a withdrawal: queued by the core, sent here one by one (also every 30 seconds)
let moneyDraining = false;
async function drainMoney() {
  if (moneyDraining) return; moneyDraining = true;
  try { const ops = store.transaction(() => crm.takeQueuedMoney()); for (const op of ops) { try { await mt5Run(op, null, "money", crm.SYSTEM); } catch (e) { console.error("Bonus take-back:", e.message); } } }
  catch (e) { console.error("Money queue:", e.message); } finally { moneyDraining = false; }
}
async function mt5Run(op, before, key, by) {
  if (!op) return { ok: true, [key]: before };
  let r;
  try { r = await mt5Actions.execute({ mt5, crm, store }, op); }
  catch (e) { console.error("MT5 action:", e.message); throw new CrmError("Something went wrong while talking to MT5: " + e.message + ". Use “Check MT5 again” before retrying."); }
  finally { mt5LogFlush(by || null, op.op_id); drainQueue(); }
  const out = r || {}, err = out.op && out.op.status !== "done" ? out.op.error : null;
  return { ok: !!out.ok, found: out.checked ? false : undefined, error: err, unknown: !!(out.op && out.op.status === "unknown"), account: out.account, [key]: out[key] || before };
}
// Demo accounts are approved straight away (same function as the Approve button) when MT5 account creation and
// "Approve demo accounts automatically" are both on. Their starting balance is the MT5 demo group's own setting: our
// system never deposits into them.
async function autoDemo(acc) {
  if (!acc || acc.kind !== "demo" || mt5.cfg().mode !== "api" || !crm.mt5AutoDemo()) return acc;
  try { const r = store.transaction(() => crm.mt5AccountCreate(crm.SYSTEM, acc.id)); const out = await mt5Run(r.op, r.account, "account"); return out.account || acc; }
  catch (e) { console.error("Demo account in MT5:", e.message); return acc; }
}
function startMt5() {
  const c = mt5.cfg();
  if (c.mode !== "api") return;
  mt5.setAlert(msg => { try { store.transaction(() => crm.mt5Alert(msg)); } catch (e) { console.error("MT5 alert:", e.message); } });
  if (!mt5.configured()) { console.error("✖ MT5_MODE=api but MT5_SERVER, MT5_MANAGER_LOGIN or MT5_WEBAPI_PASSWORD is missing. Run: node tools/mt5-check.js"); return; }
  mt5.keepAlive();
  // requests left "Being opened" when the server last stopped: look for them in MT5 (by comment) before anything else
  setTimeout(async () => { for (const op of crm.mt5StuckCreations()) { try { await mt5Run(op, null, "account"); } catch (e) { console.error("MT5 check of", op.account_id, e.message); } } }, 8000).unref();
  const run = () => { if (!mt5Syncing) mt5Sync().then(() => drainQueue(), e => console.error("MT5 sync:", e.message)); };
  setTimeout(run, 5000).unref();
  setInterval(run, c.syncSeconds * 1000).unref();
}
function startTimers() {
  // Safety net for missed callbacks: every 10 minutes re-check open crypto payments
  setInterval(async () => {
    if (!b2b.configured()) return;
    for (const p of crm.gatewayPayments().filter(x => x.provider === "b2binpay").slice(0, 50)) {
      try { const info = await b2b.getDeposit(p.ext_id); await applyB2b(p.id, info, null, ""); } catch (e) { console.error("B2BINPAY check", p.ext_id, e.message); }
    }
    drainQueue();
  }, 10 * 60e3).unref();
}

/* ------------------------------------------------- partner (IB) referral links */
const clickLimit = limiter(30, 15 * 60e3), siteAccLimit = limiter(120, 15 * 60e3);
function referral(req, res, p, url, target) {
  const parts = p.split("/").filter(Boolean), code = clean(parts[1], 12).toUpperCase().replace(/[^A-Z0-9]/g, ""), campaign = clean(decodeURIComponent(parts[2] || ""), 60);
  const ip = clientIp(req), join = url.searchParams.get("join") === "partner";
  let r = { ok: false };
  if (code && clickLimit(ip)) { try { r = store.transaction(() => crm.ibClick(code, campaign, crypto.createHmac("sha256", SESSION_SECRET).update("ib:" + ip).digest("hex").slice(0, 32))); } catch (e) { console.error("IB click:", e.message); } }
  const q = new URLSearchParams(r.ok ? { ib: r.code, utm_source: "ib", utm_medium: "partner", utm_campaign: r.code + (r.campaign ? "-" + r.campaign : "") } : {});
  if (r.ok && join) q.set("join", "partner");
  if (!join) target = target || "/start"; // partner links open the Quick Start page; recruit links (join=partner) still open the website
  if (target) { ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach(k => { const v = url.searchParams.get(k); if (v && r.ok) q.set(k, clean(v, 120)); }); return send(res, 302, "", { Location: target + (q.toString() ? "?" + q : ""), "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }); }
  return send(res, 302, "", { Location: "/" + (q.toString() ? "?" + q : "") + (join ? "#partners" : ""), "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
}


/* ------------------------------------------------- Risk Centre: run the rules, send High alerts at once and the daily Medium summary */
let riskBusy = false;
// Telegram: send what the core decided; a refusal like "bot was blocked" marks the person so we stop messaging them
async function tgRun(actions) { const t = tgToken(); if (!t || !actions || !actions.length) return { ok: 0, failed: 0 }; return tg.sendAll(t, actions, (a, e) => { if (a.tg) store.transaction(() => crm.tgSendFailed(a.tg, e.message)); console.error(`Telegram ${a.method} (${a.kind || ""}): ${e.message}`); }); }
let tgBusy = false;
async function tgTick() { if (tgBusy || !tgToken()) return; tgBusy = true; try { const acts = store.transaction(() => crm.tgFollowups()); await tgRun(acts); } catch (e) { console.error("Telegram follow-ups:", e.message); } finally { tgBusy = false; } }
async function telegramHook(req, res) {
  const want = tgKeyRec().secret || "", got = String(req.headers["x-telegram-bot-api-secret-token"] || "");
  if (!want || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return send(res, 401, { ok: false });
  const up = await readJson(req, 256 * 1024);
  send(res, 200, { ok: true }); // answer Telegram at once; the welcome must go out within its 5-minute window
  try { const acts = store.transaction(() => crm.tgUpdate(up)); await tgRun(acts); } catch (e) { console.error("Telegram update:", e.message); }
}
// The Android ops app: newest build published on GitHub (releases "ops-app-v<version>-b<run>"), looked up at most every 10 minutes.
let opsAppCache = { at: 0, info: null };
async function opsAppInfo() {
  if (opsAppCache.info && Date.now() - opsAppCache.at < 600000) return opsAppCache.info;
  const repo = env("OPS_APP_REPO") || "fourtunefive06-ai/AG";
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=20`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "absel-crm" }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error("GitHub " + r.status);
    const rel = (await r.json()).find(x => /^ops-app-v/.test(x.tag_name) && (x.assets || []).some(a => /\.apk$/.test(a.name)));
    if (!rel) throw new Error("no build yet");
    const apk = rel.assets.find(a => /\.apk$/.test(a.name)), m = /^ops-app-v([\d.]+)-b(\d+)/.exec(rel.tag_name) || [];
    const code = /\(build (\d+)\)/.exec(rel.body || "");
    opsAppCache = { at: Date.now(), info: { ok: true, version: m[1] || "", build: Number(m[2]) || 0, code: code ? Number(code[1]) : 0, size_kb: Math.round(apk.size / 1024), published_at: rel.published_at, url: apk.browser_download_url, stable: /Signing: stable/.test(rel.body || "") } };
  } catch (e) { if (!opsAppCache.info) opsAppCache = { at: Date.now() - 540000, info: { ok: false, error: String(e.message || e) } }; }
  return opsAppCache.info;
}
async function tgStatus(u) {
  const t = tgToken(), c = crm.tgCfg(), out = { connected: !!t, from: process.env.TELEGRAM_BOT_TOKEN ? "env" : t ? "settings" : "", last4: t ? t.slice(-4) : "", bot: c.bot_username ? { username: c.bot_username, name: c.bot_name || "" } : null, channel: c.channel, channel_title: c.channel_title || "", checks: [] };
  if (!t) return out;
  const ck = (label, ok, detail) => out.checks.push({ label, ok, detail: detail || "" });
  try { const me = await tg.call(t, "getMe"); ck("Bot token works: @" + me.username, true); out.bot = { username: me.username, name: me.first_name };
    if (c.channel) { try { const ch = await tg.call(t, "getChat", { chat_id: c.channel }); const mem = await tg.call(t, "getChatMember", { chat_id: ch.id, user_id: me.id });
      ck(`Channel found: ${ch.title}`, true); ck("Bot is a channel admin", mem.status === "administrator"); ck("Bot can add subscribers (invite links, join requests)", !!mem.can_invite_users); ck("Bot can post messages (pinned post)", !!mem.can_post_messages);
      if (ch.id !== c.channel_id || ch.title !== c.channel_title || me.username !== c.bot_username) store.transaction(() => crm.tgSetBot(u, { bot_id: me.id, bot_username: me.username, bot_name: me.first_name, channel_id: ch.id, channel_title: ch.title }));
    } catch (e) { ck("Channel " + c.channel, false, e.message); } } else ck("Channel set", false, "Enter the channel's @username");
    const wh = await tg.call(t, "getWebhookInfo"); const want = siteUrl() + "/api/telegram/hook";
    ck("Telegram sends updates to this server", wh.url === want, wh.url === want ? (wh.pending_update_count ? wh.pending_update_count + " waiting" : "") : "Press Reconnect (" + (wh.url || "not set") + ")");
    if (wh.last_error_message && wh.last_error_date && Date.now() / 1000 - wh.last_error_date < 3600) ck("No delivery errors in the last hour", false, wh.last_error_message);
  } catch (e) { ck("Bot token works", false, e.message); }
  return out;
}
async function tgConnect(u) {
  const t = tgToken(); if (!t) throw new CrmError("Add the bot token first.");
  if (!/^https:\/\//.test(siteUrl())) throw new CrmError("Telegram needs the site address to start with https:// (Settings → Website address). On a test computer the bot can't receive updates.");
  const me = await tg.call(t, "getMe").catch(e => { throw new CrmError("Telegram didn't accept the token: " + e.message, 422, { token: "Not accepted" }); });
  const r = tgKeyRec(); if (!r.secret) { r.secret = crypto.randomBytes(24).toString("hex"); store.transaction(() => store.put("mt5_state", r)); }
  await tg.call(t, "setWebhook", { url: siteUrl() + "/api/telegram/hook", secret_token: r.secret, allowed_updates: ["message", "chat_join_request", "my_chat_member"], max_connections: 20 });
  await tg.call(t, "setMyCommands", { commands: [{ command: "start", description: "Get started / claim your bonus" }, { command: "stop", description: "Stop messages" }] }).catch(() => {});
  // Telegram Ads only promote bots with a description and an "about" text: fill them in when they're empty (never overwrite).
  const desc = await tg.call(t, "getMyDescription", {}).catch(() => ({}));
  if (!desc || !desc.description) await tg.call(t, "setMyDescription", { description: "Welcome to Forex Bonus Club by Absel Global.\n\nPress Start to:\n• Claim the $100 welcome bonus on a new live account\n• Open your trading account in a few minutes\n• Get market updates and offers\n• Talk to our support team\n\nTrading forex and gold carries a high risk of loss. Bonus terms apply." }).catch(() => {});
  const about = await tg.call(t, "getMyShortDescription", {}).catch(() => ({}));
  if (!about || !about.short_description) await tg.call(t, "setMyShortDescription", { short_description: "Absel Global: claim your $100 forex welcome bonus, open an account and get help from our team." }).catch(() => {});
  store.transaction(() => crm.tgSetBot(u, { bot_id: me.id, bot_username: me.username, bot_name: me.first_name }));
  return tgStatus(u);
}
async function riskTick() {
  if (riskBusy) return; riskBusy = true;
  try {
    store.transaction(() => crm.riskRun());
    const dg = store.transaction(() => crm.riskDigest()); const mails = crm.takeRiskMail(); if (dg) mails.push(dg);
    for (const m of mails) { const mail = crm.systemEmail("tpl_sys_risk", { subject: m.subject, details: m.lines.join("\n\n"), login_url: siteUrl() + CRM_PATH + "/#/risk" }); if (!mail) continue;
      for (const to of m.to) { try { await sendBranded(to, mail); } catch (e) { console.error("risk email:", e.message); } } }
  } catch (e) { console.error("risk run:", e.message); } finally { riskBusy = false; }
}

/* ------------------------------------------------- Quick Start page (abselglobal.com/start) */
// One page: details → code (email, or WhatsApp once approved) → account → ID + selfie → the team approves while the customer waits.
const qsLimit = limiter(10, 15 * 60e3), qsCodeLimit = limiter(20, 60 * 60e3);
async function qsSendCode(r) {
  if (r.channel === "whatsapp") { await channels.sendWhatsAppOtp({ dial_code: r.dial_code, phone: r.phone, code: r.code, template: r.wa.template, lang: r.wa.lang, copy_button: r.wa.copy_button }); return null; }
  const mail = crm.systemEmail("tpl_sys_qs_code", { first_name: r.first_name, code: r.code, company: brand() });
  try { await sendBranded(r.email, mail); return null; }
  catch (e) { if (!IS_PROD) { console.log(`  [dev] Quick Start code for ${r.email}: ${r.code}`); return r.code; } throw e; }
}
async function qsKycAlert(st) {
  const a = st && st.alert; if (!a || !a.emails.length) return;
  const mail = crm.systemEmail("tpl_sys_qs_kyc", { full_name: a.name, country: a.country, account_type: a.account, login_url: siteUrl() + CRM_PATH + "/#/kyc" });
  for (const to of a.emails) { try { await sendBranded(to, mail); } catch (e) { console.error("Quick Start KYC alert:", e.message); } }
}
// After a Quick Start customer's ID is approved: open the chosen account in MT5 and approve the joining bonus (same person)
async function qsOpenAfterKyc(u, clientId, o = {}) {
  const q = store.transaction(() => crm.qsAfterKyc(u, clientId)); if (!q || !q.open_now) return;
  try {
    const r = store.transaction(() => crm.mt5AccountCreate(u, q.account_id, { confirm_duplicate: true }));
    await mt5Run(r.op, r.account, "account", u);
    const ids0 = o.bonus === false ? [] : store.transaction(() => crm.qsBonusIds(u, clientId));
    const ids = ids0.length ? store.transaction(() => crm.qsBonusSplit(u, ids0)).clean : []; // any warning → the bonus waits for a person
    if (ids.length) { const b = store.transaction(() => crm.approveBonusClaims(u, ids)); for (const op of b.ops) { try { await mt5Run(op, null, "money", u); } catch (e) { console.error("Quick Start bonus:", e.message); } } }
  } catch (e) { console.error("Quick Start account:", e.message); }
}
/* ---------- AI onboarding check (Hostinger build). On only with AIKYC=1. The AI reads; our rules decide (lib/core.js). ---------- */
const AIKYC = require("./lib/aikyc.js"), AILISTS = require("./lib/aikyc-lists.js");
const AIKYC_ON = process.env.AIKYC === "1";
let aiKycBusy = false;
async function faceMatch(idImg, selfieImg) {
  if (!idImg || !selfieImg) return null;
  try {
    const r = await fetch((process.env.FACE_URL || "http://127.0.0.1:8091") + "/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: idImg.data, selfie: selfieImg.data }), signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => null); return j && j.ok ? j : null;
  } catch (e) { return null; }
}
async function aiKycOne(clientId) {
  const input = crm.aiKycInput(clientId); if (!input) return;
  const rev = store.transaction(() => crm.aiKycStart(clientId)), t0 = Date.now();
  try {
    const opts = aiOpts(); if (process.env.AIKYC_MODEL) opts.vision_model = process.env.AIKYC_MODEL;
    const img = l => input.images.find(i => i.label === l);
    const [ai, face] = await Promise.all([input.images.length ? AIKYC.readDocs(input.images.map(({ label, mime, data }) => ({ label, mime, data })), opts) : { error: "no documents" }, faceMatch(img("ID_FRONT"), img("SELFIE"))]);
    const res = ai.result || { error: ai.error };
    const name = res.id ? (res.id.full_name || [res.id.given_names, res.id.surname].filter(Boolean).join(" ")) : "";
    const x = store.get("clients", clientId) || {};
    const sanc = AILISTS.sanctions(name || `${x.first_name || ""} ${x.last_name || ""}`, (res.id && res.id.dob) || x.dob || null);
    const ip = AILISTS.ipInfo(input.signup_ip);
    const r = store.transaction(() => crm.aiKycEvaluate(rev.id, res.error ? res : res, face, ip, sanc, { model: ai.model || "", ms: Date.now() - t0 }));
    const plan = store.transaction(() => crm.aiKycPlan(r.id, STANDBY)), U = crm.aiKycUser();
    if (plan.act === "approve") {
      store.transaction(() => { crm.decideKyc(U, clientId, "approved", ""); crm.aiKycMarkApproved(r.id); });
      await qsOpenAfterKyc(U, clientId, { bonus: plan.bonus });
    } else if (plan.act === "redo") {
      store.transaction(() => { crm.decideKyc(U, clientId, "resubmit", r.redo_text || "Please upload clearer photos."); crm.aiKycMarkRedo(r.id); });
    }
    drainQueue();
    console.log(`AI check ${clientId}: ${r.decision}${plan.act ? " → " + plan.act : ""} (${Date.now() - t0} ms)`);
  } catch (e) {
    console.error("AI check failed:", e.message);
    try { store.transaction(() => crm.aiKycEvaluate(rev.id, { error: "internal: " + e.message.slice(0, 120) }, null, null, null, { ms: Date.now() - t0 })); } catch (e2) { /* keep going */ }
  }
}
async function aiKycTick() {
  if (!AIKYC_ON || aiKycBusy) return; aiKycBusy = true;
  try { for (const id of crm.aiKycQueue().slice(0, 3)) await aiKycOne(id); } catch (e) { console.error("AI check queue:", e.message); } finally { aiKycBusy = false; }
}
const aiKycKick = () => { if (AIKYC_ON) setTimeout(aiKycTick, 500); };
async function quickStart(req, res, p, url) {
  if (p === "config" && req.method === "GET") return send(res, 200, { ok: true, result: crm.qsConfig(url.searchParams.get("ib") || "") });
  if (p === "status" && req.method === "GET") { const c0 = sessionClient(req); if (!c0) return send(res, 401, { ok: false, error: "Please log in." }); try { return send(res, 200, { ok: true, result: crm.qsStatus(c0) }); } catch (e) { return portalErr(res, e); } }
  if (req.method !== "POST" || req.headers["x-requested-with"] !== "absel-qs") return send(res, 403, { ok: false, error: "Forbidden" }); // CSRF guard
  const ip = clientIp(req), meta = { ip, ua: clean(req.headers["user-agent"], 200) };
  try {
    if (p === "start" || p === "resend") {
      if (!qsCodeLimit(ip)) return send(res, 429, { ok: false, error: "Too many codes from this network. Try again later." });
      const b = await readJson(req, 20480);
      if (b.website) return send(res, 200, { ok: true, result: { token: "x", channel: "email", sent_to: "" } }); // honeypot
      const r = store.transaction(() => p === "start" ? crm.qsStart(b, meta) : crm.qsResend(b.token, b.channel)); drainQueue();
      let dev = null;
      try { dev = await qsSendCode(r); }
      catch (e) { store.transaction(() => crm.qsCodeFailed(r.token)); console.error("Quick Start code not sent:", e.message); return send(res, 422, { ok: false, error: r.channel === "whatsapp" ? "We couldn't send the WhatsApp code. Choose email instead." : "We couldn't send the email right now. Check the address or try again in a minute.", token: r.token }); }
      return send(res, 200, { ok: true, result: { token: r.token, channel: r.channel, sent_to: r.sent_to, dev_code: dev || undefined } });
    }
    if (p === "verify") { if (!qsLimit(ip)) return send(res, 429, { ok: false, error: "Too many attempts. Try again later." }); const b = await readJson(req, 4096); return send(res, 200, { ok: true, result: store.transaction(() => crm.qsVerify(b.token, b.code)) }); }
    if (p === "create") {
      if (!regLimit(ip)) return send(res, 429, { ok: false, error: "Too many sign-ups from this network. Try again later." });
      const b = await readJson(req, 8192), r = store.transaction(() => crm.qsCreate(b.token, b, meta)); drainQueue();
      return send(res, 200, { ok: true, result: { client: { first_name: r.client.first_name } } }, { "Set-Cookie": clientCookie(makeClientToken(r.client.id, 0), PORTAL_HOURS * 3600) });
    }
    const c = sessionClient(req);
    if (!c) return send(res, 401, { ok: false, error: "Please log in." });
    if (p === "upload") { const b = await readJson(req, 9 * 1024 * 1024); if (!["kyc_id", "kyc_id_back", "kyc_selfie"].includes(b.kind)) return send(res, 422, { ok: false, error: "Unknown photo." }); const r = store.transaction(() => crm.portalUploadKyc(c, b)); drainQueue(); return send(res, 200, { ok: true, result: { id: r.id, kind: r.kind } }); }
    if (p === "submit") { const r = store.transaction(() => crm.qsSubmitKyc(c)); drainQueue(); qsKycAlert(r); aiKycKick(); delete r.alert; return send(res, 200, { ok: true, result: r }); }
    if (p === "status") return send(res, 200, { ok: true, result: crm.qsStatus(c) });
    if (p === "password") { const st = crm.qsStatus(c); if (!st.account || !st.account.password_ready) return send(res, 422, { ok: false, error: "The password was already shown. It's also in your email." }); return send(res, 200, { ok: true, result: store.transaction(() => crm.portalRevealPassword(c, st.account.id)) }); }
    return send(res, 404, { ok: false, error: "Not found" });
  } catch (e) { return portalErr(res, e); }
}

/* ---------------------------------------------------------------- routes */
async function publicLead(req, res) {
  if (!leadLimit(clientIp(req))) return send(res, 429, { ok: false, error: "Too many requests. Please try again in a few minutes." });
  const b = await readJson(req, 20480);
  if (b.website) return send(res, 201, { ok: true, reference: "AG-" + crypto.randomBytes(3).toString("hex").toUpperCase() }); // honeypot
  if (b.consent !== true) return send(res, 422, { ok: false, errors: { consent: "Consent is required" } });
  delete b.sample; delete b.reference; delete b.tags;
  try {
    const l = store.transaction(() => crm.createLead(crm.SYSTEM, Object.assign({}, b, { ip: clientIp(req), user_agent: req.headers["user-agent"] }), { source: "web" }));
    drainQueue();
    send(res, 201, { ok: true, reference: l.reference });
  } catch (e) {
    if (e instanceof CrmError) return send(res, 422, { ok: false, errors: e.fields || {}, error: e.message });
    throw e;
  }
}

/* ------------------------------------------- provider delivery reports (Interakt, Resend) → alerts for admin + operations */
// Each provider gets a secret webhook address (derived from SESSION_SECRET); an admin pastes it into the provider's settings.
const hookToken = name => crypto.createHmac("sha256", "provider-hook:" + SESSION_SECRET).update(name).digest("base64url").slice(0, 32);
const HOOK_PATHS = { interakt: "/webhooks/interakt/", resend: "/webhooks/resend/" };
function interaktEvents(b) {
  const d = (b && b.data) || {}, m = d.message || d, type = String((b && b.type) || "").toLowerCase();
  const st = /fail/.test(type) ? "failed" : /read/.test(type) ? "read" : /deliver/.test(type) ? "delivered" : String(m.message_status || m.status || "").toLowerCase();
  const err = [m.channel_error_code, m.channel_failure_reason || m.failure_reason || m.error_message || (m.error && (m.error.message || m.error))].filter(Boolean).map(String).join(" - ");
  return [{ channel: "whatsapp", id: String(m.callback_data || m.callbackData || ""), provider_id: String(m.id || ""), status: st === "failed" || st === "delivered" || st === "read" ? st : "", error: err || (st === "failed" ? "WhatsApp did not deliver the message" : "") }];
}
function resendEvents(b) {
  const type = String((b && b.type) || ""), d = (b && b.data) || {};
  const st = type === "email.bounced" ? "failed" : type === "email.delivered" ? "delivered" : type === "email.failed" ? "failed" : "";
  const err = type === "email.bounced" ? "Bounced: " + String((d.bounce && (d.bounce.message || d.bounce.type)) || "the receiving server refused it") : type === "email.failed" ? String((d.failed && d.failed.reason) || "Email provider could not send it") : "";
  return [{ channel: "email", id: "", provider_id: String(d.email_id || ""), status: st, error: err }];
}
async function providerHook(req, res, name, token) {
  if (req.method !== "POST") return send(res, 405, "Method not allowed");
  if (!SESSION_SECRET || !safeEq(token, hookToken(name))) return send(res, 404, "Not found");
  if (!hookLimit(name + ":" + clientIp(req))) return send(res, 429, "Too many requests");
  const raw = await readBody(req, 256 * 1024); let b = {}; try { b = JSON.parse(raw.toString("utf8")); } catch { return send(res, 400, "Bad JSON"); }
  const evs = (name === "interakt" ? interaktEvents(b) : resendEvents(b)).filter(e => e.status);
  if (evs.length) store.transaction(() => evs.forEach(e => crm.providerStatus(e)));
  mailChannelAlerts();
  send(res, 200, "OK");
}
// New alerts also go by email to every active admin (and ADMIN_EMAIL); the bell and the banner cover operations
async function mailChannelAlerts() {
  const list = crm.takeChannelAlerts(); if (!list.length || STANDBY || !channels.status().email.configured) return;
  const to = [...new Set(store.all("users").filter(x => x.active !== false && x.role === "admin" && x.email).map(x => String(x.email).toLowerCase()).concat(env("ADMIN_EMAIL") ? [env("ADMIN_EMAIL").toLowerCase()] : []))];
  for (const a of list) for (const r of to) {
    try { await sendBranded(r, { subject: `Action needed: ${a.channel === "whatsapp" ? "WhatsApp" : "Email"} messages are failing`, body: `${a.text}\n\nFirst seen: ${a.first_at}\nTimes: ${a.count}\n\nOpen the back office to see the banner and mark it fixed once solved. Messages to clients are not arriving until this is fixed.` }); }
    catch (e) { console.error("Alert email:", e.message); }
  }
}

/* ------------------------------------------- Risk Academy videos inside the back office (signed-in staff only) */
// Videos arrive on the server from the encrypted `academy-media` branch (deploy/academy-sync.sh); titles and order from tools/academy/plan.json.
const ACADEMY_DIR = path.resolve(ROOT, env("ACADEMY_DIR") || (fs.existsSync("/var/lib/absel") ? "/var/lib/absel/academy" : "data/academy"));
let academyCache = { at: 0, val: null };
function academyCatalog() {
  if (academyCache.val && Date.now() - academyCache.at < 60000) return academyCache.val;
  let plan = { episodes: [] }, eps = {};
  try { plan = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/academy/plan.json"), "utf8")); } catch {}
  try { eps = JSON.parse(fs.readFileSync(path.join(ACADEMY_DIR, "episodes.json"), "utf8")).ready || {}; } catch {}
  const RULES = require("./lib/risk.js").RULES, pad = n => String(n).padStart(2, "0");
  const list = (plan.episodes || []).map(e => { const r = eps[String(e.no)] || {}, video = r.video || `ep${pad(e.no)}.mp4`, poster = r.poster || `ep${pad(e.no)}.jpg`;
    return { no: String(e.no), code: e.code || r.code || "", title_gu: e.gu || "", title_en: e.code ? (RULES[e.code] || {}).name || e.code : "Introduction to the Risk Centre", minutes: r.minutes || null, added: r.added || e.added || null,
      status: e.status, has_video: fs.existsSync(path.join(ACADEMY_DIR, video)), video, poster: fs.existsSync(path.join(ACADEMY_DIR, poster)) ? poster : "", quiz: Array.isArray(r.quiz) ? r.quiz : [] }; })
    .sort((a, b) => Number(a.no) - Number(b.no));
  academyCache = { at: Date.now(), val: list }; return list;
}
function academyMedia(req, res, name) {
  if (!sessionUser(req)) return send(res, 401, "Please sign in.");
  if (!/^ep\d{2,3}\.(mp4|jpg)$/.test(name)) return send(res, 404, "Not found");
  const file = path.join(ACADEMY_DIR, name);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "Not found");
    const type = name.endsWith(".mp4") ? "video/mp4" : "image/jpeg", h = { ...SEC, "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=86400", "X-Robots-Tag": "noindex" };
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
    if (m && (m[1] || m[2])) {
      let a = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2])), b = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      if (a > b || a >= st.size) return send(res, 416, "", { "Content-Range": `bytes */${st.size}` });
      res.writeHead(206, { ...h, "Content-Range": `bytes ${a}-${b}/${st.size}`, "Content-Length": b - a + 1 }); if (req.method === "HEAD") return res.end();
      return fs.createReadStream(file, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { ...h, "Content-Length": st.size }); if (req.method === "HEAD") return res.end(); fs.createReadStream(file).pipe(res);
  });
}

async function whatsappWebhook(req, res, url) {
  const verify = (process.env.WHATSAPP_VERIFY_TOKEN || "").trim();
  if (req.method === "GET") {
    if (verify && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === verify) return send(res, 200, clean(url.searchParams.get("hub.challenge"), 100));
    return send(res, 403, "Forbidden");
  }
  if (req.method !== "POST") return send(res, 405, "Method not allowed");
  const raw = await readBody(req, 1024 * 1024);
  const secret = (process.env.WHATSAPP_APP_SECRET || "").trim();
  if (!secret && IS_PROD) return send(res, 401, "Set WHATSAPP_APP_SECRET to accept webhooks");
  if (secret && !channels.verifyWebhookSignature(raw, req.headers["x-hub-signature-256"])) return send(res, 401, "Bad signature");
  let body = {}; try { body = JSON.parse(raw.toString("utf8")); } catch {}
  store.transaction(() => {
    for (const entry of body.entry || []) for (const ch of entry.changes || []) {
      const v = ch.value || {};
      const names = Object.fromEntries((v.contacts || []).map(c => [c.wa_id, c.profile && c.profile.name]));
      for (const m of v.messages || []) {
        const text = m.text ? m.text.body : m.button ? m.button.text : m.interactive ? JSON.stringify(m.interactive).slice(0, 300) : `[${m.type}]`;
        const name = String(names[m.from] || "").split(" ");
        crm.recordInbound({ phone: m.from, text, provider_id: m.id, name: name[0] || "", channel: "whatsapp" });
      }
      for (const s of v.statuses || []) crm.markMessage(null, s.status === "failed" ? "failed" : s.status, { provider_id: s.id, error: s.errors && s.errors[0] && s.errors[0].title });
    }
  });
  send(res, 200, "OK");
}

async function login(req, res) {
  const ip = clientIp(req), ua = clean(req.headers["user-agent"], 200), meta = { ip, ua };
  if (!loginLimit(ip)) return send(res, 429, { ok: false, error: "Too many attempts from this network. Try again in 15 minutes." });
  const b = await readJson(req, 4096);
  const username = clean(b.username, 60).toLowerCase(), password = String(b.password || "").slice(0, 200), code = clean(b.code, 10);
  const generic = () => send(res, 401, { ok: false, error: "Wrong username or password." });
  const { user } = crm.authLookup(username);
  if (!user) { verifyPassword(password, DUMMY_HASH); store.transaction(() => crm.authResult(username, "unknown", meta)); return generic(); }
  if (user.locked) { store.transaction(() => crm.authResult(username, "locked", meta)); const mins = Math.max(1, Math.ceil((Date.parse(user.locked_until) - Date.now()) / 60000)); return send(res, 423, { ok: false, error: `This account is locked after too many wrong attempts. Try again in ${mins} min or ask an admin to unlock it.` }); }
  if (!user.active) { verifyPassword(password, DUMMY_HASH); store.transaction(() => crm.authResult(username, "inactive", meta)); return generic(); }
  if (!user.password_hash || !verifyPassword(password, user.password_hash)) { store.transaction(() => crm.authResult(username, "bad_password", meta)); return generic(); }
  if (user.totp_enabled) {
    if (!code) return send(res, 200, { ok: false, need_code: true });
    if (!crm.totpCheck(user.id, code)) { store.transaction(() => crm.authResult(username, "bad_code", meta)); return send(res, 401, { ok: false, need_code: true, error: "That code is wrong or expired. Use the newest code in your authenticator app." }); }
  }
  const u = store.transaction(() => crm.authResult(username, "ok", meta));
  send(res, 200, { ok: true, user: u }, { "Set-Cookie": cookie(makeToken(u.id, u.session_ver), SESSION_HOURS * 3600) });
}
async function changePassword(req, res) {
  if (req.headers["x-requested-with"] !== "absel-crm") return send(res, 403, { ok: false, error: "Forbidden" });
  const u = sessionUser(req); if (!u) return send(res, 401, { ok: false, error: "Please sign in." });
  if (!loginLimit(clientIp(req))) return send(res, 429, { ok: false, error: "Too many attempts. Try again in 15 minutes." });
  const b = await readJson(req, 4096), x = store.get("users", u.id);
  if (!verifyPassword(String(b.current || ""), x.password_hash)) { store.transaction(() => crm.logSecurity(x, "password_change_failed", x, { ip: clientIp(req) })); return send(res, 422, { ok: false, error: "Your current password is wrong.", fields: { current: "Wrong password" } }); }
  try {
    const nu = store.transaction(() => crm.changeOwnPassword(u, String(b.password || "")));
    send(res, 200, { ok: true, user: nu }, { "Set-Cookie": cookie(makeToken(nu.id, nu.session_ver), SESSION_HOURS * 3600) }); // keep this browser signed in, end all others
  } catch (e) { if (e instanceof CrmError) return send(res, 422, { ok: false, error: e.message, fields: e.fields }); throw e; }
}

/* ------------------------------------------------- lead sources (ads, partners, Zapier) */
const RESTRICTED_MSG = "Absel Global does not accept clients from this country";
function intake(data, source, res) {
  if (RESTRICTED.has(clean(data.country, 80))) return send(res, 422, { ok: false, error: RESTRICTED_MSG });
  delete data.sample; delete data.reference;
  try {
    const l = store.transaction(() => crm.createLead(crm.SYSTEM, data, { source, requireEmail: false }));
    drainQueue(); return send(res, 201, { ok: true, reference: l.reference, duplicate: !!l.duplicate_of });
  } catch (e) { if (e instanceof CrmError) return send(res, 422, { ok: false, error: e.message, errors: e.fields || {} }); throw e; }
}
// Generic: Zapier, Make, partner sites, landing-page builders. Header X-Api-Key: LEAD_API_KEY
async function inboundLead(req, res) {
  const key = env("LEAD_API_KEY");
  if (!key || !safeEq(req.headers["x-api-key"], key)) return send(res, 401, { ok: false, error: "Bad or missing X-Api-Key" });
  if (!hookLimit("api:" + clientIp(req))) return send(res, 429, { ok: false, error: "Too many requests" });
  const b = await readJson(req, 20480);
  const name = String(b.full_name || b.name || "").trim().split(/\s+/);
  if (!b.dial_code && b.phone) Object.assign(b, splitPhone(b.phone));
  return intake(Object.assign({ first_name: b.first_name || name.shift() || "", last_name: b.last_name || name.join(" ") || "-", form: "api" }, b, { utm: Object.assign({ utm_source: b.utm_source || b.source || "api" }, b.utm || {}) }), "api", res);
}
// Phone split for numbers that arrive as one international string (+2348012345678)
function splitPhone(p) { const d = String(p || "").replace(/[^\d+]/g, ""); return d.startsWith("+") ? { dial_code: "+", phone: d.slice(1) } : { dial_code: "", phone: d }; }
// Meta (Facebook / Instagram) Lead Ads: subscribe the Page to the "leadgen" webhook field
async function metaLeads(req, res, url) {
  if (req.method === "GET") {
    const v = env("META_VERIFY_TOKEN");
    if (v && url.searchParams.get("hub.mode") === "subscribe" && safeEq(url.searchParams.get("hub.verify_token"), v)) return send(res, 200, clean(url.searchParams.get("hub.challenge"), 100));
    return send(res, 403, "Forbidden");
  }
  const raw = await readBody(req, 1024 * 1024), secret = env("META_APP_SECRET");
  if (secret) { const sig = String(req.headers["x-hub-signature-256"] || ""), want = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex"); if (!safeEq(sig, want)) return send(res, 401, "Bad signature"); }
  else if (IS_PROD) return send(res, 401, "Set META_APP_SECRET");
  let body = {}; try { body = JSON.parse(raw.toString("utf8")); } catch {}
  send(res, 200, "OK"); // answer Meta at once, then fetch the lead details
  const token = env("META_PAGE_TOKEN"); if (!token) return console.error("Meta lead received but META_PAGE_TOKEN is not set");
  for (const entry of body.entry || []) for (const ch of entry.changes || []) {
    if (ch.field !== "leadgen" || !ch.value || !ch.value.leadgen_id) continue;
    try {
      const r = await fetch(`https://graph.facebook.com/${env("META_API_VERSION") || "v21.0"}/${encodeURIComponent(ch.value.leadgen_id)}?fields=field_data,campaign_name,adset_name,ad_name,platform,created_time&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15000) });
      const d = await r.json(); if (!r.ok) throw new Error((d.error && d.error.message) || r.status);
      const f = Object.fromEntries((d.field_data || []).map(x => [String(x.name).toLowerCase(), (x.values || [])[0] || ""]));
      const full = String(f.full_name || "").trim().split(/\s+/), ph = splitPhone(f.phone_number || f.phone);
      const lead = { first_name: f.first_name || full.shift() || "Meta", last_name: f.last_name || full.join(" ") || "lead", email: f.email || "", dial_code: ph.dial_code, phone: ph.phone, country: f.country || env("META_DEFAULT_COUNTRY") || "Unknown", city: f.city || "", form: "meta-lead-ad",
        utm: { utm_source: d.platform === "ig" ? "instagram" : "facebook", utm_medium: "lead-ad", utm_campaign: d.campaign_name || "", utm_content: d.ad_name || "", utm_term: d.adset_name || "" } };
      if (RESTRICTED.has(lead.country)) continue;
      store.transaction(() => crm.createLead(crm.SYSTEM, lead, { source: "meta", requireEmail: false })); drainQueue();
    } catch (e) { console.error("Meta lead", ch.value.leadgen_id, e.message); }
  }
}
// Google Ads lead form extensions: webhook URL + key set in the lead form
async function googleLeads(req, res) {
  const b = await readJson(req, 65536), key = env("GOOGLE_LEAD_KEY");
  if (!key || !safeEq(b.google_key, key)) return send(res, 401, { ok: false, error: "Bad key" });
  const col = Object.fromEntries((b.user_column_data || []).map(c => [String(c.column_id).toUpperCase(), c.string_value || ""]));
  const full = String(col.FULL_NAME || "").trim().split(/\s+/), ph = splitPhone(col.PHONE_NUMBER);
  const lead = { first_name: col.FIRST_NAME || full.shift() || "Google", last_name: col.LAST_NAME || full.join(" ") || "lead", email: col.EMAIL || "", dial_code: ph.dial_code, phone: ph.phone, country: col.COUNTRY || env("GOOGLE_DEFAULT_COUNTRY") || "Unknown", city: col.CITY || "", form: "google-lead-form", gclid: b.gcl_id || "",
    tags: b.is_test ? ["Test"] : [], utm: { utm_source: "google", utm_medium: "lead-form", utm_campaign: b.campaign_name || (b.campaign_id ? "gads-" + b.campaign_id : ""), utm_content: b.creative_id ? String(b.creative_id) : "" } };
  return intake(lead, "google", res);
}
// Phone system call events (3CX, Asterisk, Twilio, Zadarma… via their webhook or a small script)
async function callWebhook(req, res, url) {
  const tok = env("TELEPHONY_WEBHOOK_TOKEN");
  if (!tok || !safeEq(req.headers["x-webhook-token"] || url.searchParams.get("token"), tok)) return send(res, 401, { ok: false, error: "Bad token" });
  if (!hookLimit("pbx:" + clientIp(req))) return send(res, 429, { ok: false, error: "Too many requests" });
  const b = await readJson(req, 65536);
  try { const r = store.transaction(() => crm.recordCallEvent(b)); return send(res, 200, r); }
  catch (e) { if (e instanceof CrmError) return send(res, 422, { ok: false, error: e.message }); throw e; }
}
// Email unsubscribe: GET shows a confirm button (mail scanners can't unsubscribe people), POST records it
async function unsubscribe(req, res, url) {
  const t = String(url.searchParams.get("t") || ""), [idPart, sig] = t.split(".");
  let id = ""; try { id = Buffer.from(idPart || "", "base64url").toString(); } catch {}
  const ok = id && sig && safeEq(unsubToken(id), t), l = ok ? store.get("leads", id) : null;
  const page = (title, msg, form) => send(res, 200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#F4F6FB;color:#162040;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}main{background:#fff;border-radius:14px;padding:32px;max-width:440px;box-shadow:0 8px 30px rgba(22,32,64,.08)}h1{font-size:22px;margin:0 0 10px}p{color:#55607F;line-height:1.5}button{background:#162040;color:#fff;border:0;border-radius:8px;padding:12px 20px;font-size:15px;cursor:pointer}</style></head><body><main><h1>${title}</h1><p>${msg}</p>${form || ""}</main></body></html>`, { "Content-Type": "text/html; charset=utf-8" });
  if (!l) return page("Link not valid", "This unsubscribe link is incomplete or has expired. Reply to any of our emails with “unsubscribe” and we'll remove you.");
  if (req.method === "POST") {
    store.transaction(() => crm.unsubscribeLead(l.id, "email", "unsubscribe link"));
    return page("You're unsubscribed", "You won't receive marketing emails from Absel Global any more. Your account specialist may still contact you about an open request.");
  }
  return page("Unsubscribe from Absel Global emails?", "Click below to stop marketing emails to this address.", `<form method="post"><button type="submit">Unsubscribe</button></form>`);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), p = url.pathname, m = req.method;
  try {
    if (p === "/api/leads" && m === "POST") return await publicLead(req, res);
    if (p === "/webhooks/whatsapp") return await whatsappWebhook(req, res, url);
    if (p.startsWith("/api/crm/academy/") && (m === "GET" || m === "HEAD")) return academyMedia(req, res, p.slice("/api/crm/academy/".length));
    if (p.startsWith(HOOK_PATHS.interakt)) return await providerHook(req, res, "interakt", p.slice(HOOK_PATHS.interakt.length));
    if (p.startsWith(HOOK_PATHS.resend)) return await providerHook(req, res, "resend", p.slice(HOOK_PATHS.resend.length));
    if (p === "/api/inbound/lead" && m === "POST") return await inboundLead(req, res);
    if (p === "/webhooks/meta-leads") return await metaLeads(req, res, url);
    if (p === "/webhooks/google-leads" && m === "POST") return await googleLeads(req, res);
    if (p === "/webhooks/calls" && m === "POST") return await callWebhook(req, res, url);
    if (p === "/webhooks/payments/b2binpay" && m === "POST") return await b2bCallback(req, res);
    if (p === "/webhooks/payments/cyrafa" && m === "POST") return await cyrafaWebhook(req, res);
    if (p === "/unsubscribe" && (m === "GET" || m === "POST")) return await unsubscribe(req, res, url);
    if (p === "/api/telegram/hook" && m === "POST") return await telegramHook(req, res);
    if (p === "/api/cron/ib-commission" && (m === "GET" || m === "POST")) return await cronIb(req, res, url);
    if (p.startsWith("/api/portal/qs/")) return await quickStart(req, res, p.slice(15), url); // under /api/portal so the client-area cookie comes with it
    if (p === "/api/site/accounts" && m === "GET") { let r = { ib: false, types: [] }; if (siteAccLimit(clientIp(req))) { try { r = crm.siteAccountTypes(url.searchParams.get("ib") || ""); } catch (e) { console.error("site accounts:", e.message); } } return send(res, 200, r, { "Cache-Control": "no-store" }); }
    if (p === "/site-config.js" && (m === "GET" || m === "HEAD")) { const js = "window.ABSEL_SITE=" + JSON.stringify(crm.siteConfig()).replace(/</g, "\\u003c") + ";"; res.writeHead(200, { ...SEC, "Content-Type": MIME[".js"], "Cache-Control": "no-cache" }); return res.end(m === "HEAD" ? undefined : js); }
    if (p === "/api/crm/login" && m === "POST") return await login(req, res);
    if (p === "/api/crm/password" && m === "POST") return await changePassword(req, res);
    if (p === "/api/crm/logout" && m === "POST") return send(res, 200, { ok: true }, { "Set-Cookie": cookie("", 0) });
    if (p === "/api/crm/rpc" && m === "POST") return await rpc(req, res);
    if (p.startsWith("/api/portal/banner/") && (m === "GET" || m === "HEAD")) { const im = crm.bannerImage(p.slice(19).replace(/[^A-Za-z0-9_-]/g, "")); if (!im) return send(res, 404, "Not found"); res.writeHead(200, { ...SEC, "Content-Type": im.type, "Content-Length": im.data.length, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" }); return res.end(m === "HEAD" ? undefined : im.data); }
    if (p.startsWith("/api/portal/") && m === "POST") return await portal(req, res, p.slice(12));
    if (p.startsWith("/api/")) return send(res, 404, { ok: false, error: "Not found" });
    if (/^\/r\/[A-Za-z0-9]{4,12}(\/[^/]{0,60})?\/?$/.test(p) && m === "GET") return referral(req, res, p, url);
    if (/^\/tg\/[a-z0-9]{6,16}$/.test(p) && m === "GET") { const r = store.transaction(() => crm.tgClick(p.slice(4))); return send(res, 302, "", { Location: r.url || "/start", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }); } // the bot's "Open my account" button
    if (/^\/join\/[A-Za-z0-9]{4,12}(\/[^/]{0,60})?\/?$/.test(p) && m === "GET") return referral(req, res, p, url, "/start"); // partner link to the Quick Start page
    if (m !== "GET" && m !== "HEAD") return send(res, 405, "Method not allowed");
    return serveStatic(req, res, p);
  } catch (e) {
    if (e.status) return send(res, e.status, { ok: false, error: e.message });
    console.error(e);
    if (!res.headersSent) send(res, 500, { ok: false, error: "Server error" });
  }
});

function listen() {
  // HOST=127.0.0.1 on our own server so only Caddy can reach the app; unset (all interfaces) on hosts like Render
  server.listen(PORT, process.env.HOST || undefined, () => {
    const c = channels.status(), db = store.status ? store.status() : null;
    console.log(`✔ Absel Global running on http://localhost:${PORT}`);
    console.log(`  CRM:        http://localhost:${PORT}${CRM_PATH}/`);
    console.log(`  Client area: http://localhost:${PORT}/portal/`);
    console.log(`  Database:   ${db ? `Postgres ${db.host} (schema ${db.schema})` : DB_FILE}`);
    console.log(`  Email:      ${c.email.configured ? c.email.provider + " (" + c.email.from + ")" : "not configured — messages are logged as skipped"}`);
    const m5 = mt5.status(); console.log(`  MT5:        ${m5.mode === "api" ? "Web API " + (m5.server || "(no server set)") + " · logins " + (m5.range.from || "?") + "–" + (m5.range.to || "?") + " · sync every " + m5.sync_seconds + "s" : "manual (operations works in MT5 Manager)"}`);
    console.log(`  WhatsApp:   ${c.whatsapp.configured ? "Cloud API connected" : "not configured — messages are logged as skipped"}`);
  });
}
boot();
