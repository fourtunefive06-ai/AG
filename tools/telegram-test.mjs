// Telegram bot: join request → welcome within the 5-minute window → Start → /tg link → Quick Start lead linked,
// follow-ups by CRM stage (quiet hours, limits, Stop, blocked), broadcasts by segment; then the real server against a
// stand-in Telegram (token check, webhook secret, campaign invite links, click redirect, pinned post, blocked users).
//   node tools/telegram-test.mjs
import { createRequire } from "node:module";
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createCRM, createMemoryStore } = require("../lib/core.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };

/* ===================== core ===================== */
let T = Date.parse("2026-12-28T06:00:00Z"); // 11:30 IST
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)), mt5Mode: () => "api" });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
const MM = crm.saveUser(ADMIN, { name: "Mia", username: "mia", role: "marketing_manager", password: "Strong-pass-124", must_change_password: false });
const AG = crm.saveUser(ADMIN, { name: "Sam", username: "sam", role: "agent", password: "Strong-pass-125", must_change_password: false });
const s = store.all("settings")[0]; s.site_url = "https://abselglobal.com"; s.tz_offset_min = 330; store.put("settings", s);
throws(() => crm.tgCampaignPrepare(MM, { name: "Ads India" }), /Connect the bot/, "campaign link needs the bot and channel first");
crm.saveTgSettings(ADMIN, { channel: "https://t.me/abselglobal" }); ok(crm.tgCfg().channel === "@abselglobal", "channel link saved as @username");
crm.tgSetBot(ADMIN, { bot_id: 999, bot_username: "absel_test_bot", bot_name: "Forex Bonus Club", channel_id: -100123, channel_title: "Forex Bonus Club" });
const prep = crm.tgCampaignPrepare(MM, { name: "Telegram Ads India" });
ok(prep.action.method === "createChatInviteLink" && prep.action.params.creates_join_request === true && prep.action.params.chat_id === -100123, "campaign link is a 'request to join' invite link on the channel");
crm.tgCampaignLinked(MM, prep.campaign, "https://t.me/+abcDEF123");
throws(() => crm.tgCampaignPrepare(MM, { name: "Telegram Ads India" }), /already exists/, "no two campaigns with the same name");
throws(() => crm.tgView(AG), /marketing and admins/, "sales agents can't see the Telegram section");

// join request through the campaign link → welcome (5-minute window) + approve
const from = { id: 777, first_name: "Ravi", last_name: "Mehta", username: "ravim", language_code: "en" };
let acts = crm.tgUpdate({ chat_join_request: { chat: { id: -100123, type: "channel" }, from, user_chat_id: 777, date: T / 1000, invite_link: { invite_link: "https://t.me/+abcDEF123" } } });
ok(acts[0].method === "sendMessage" && acts[0].params.chat_id === 777 && /Ravi/.test(acts[0].params.text) && acts[0].params.reply_markup.inline_keyboard[0][0].url === "https://t.me/absel_test_bot?start=telegram-ads-india", "join request: welcome to the person at once, with a button into the bot carrying the campaign");
ok(acts[1].method === "approveChatJoinRequest" && acts[1].params.user_id === 777, "then the request is approved (joining feels instant)");
ok(store.get("tg_users", "TG777").campaign === "telegram-ads-india", "person saved with the campaign of the link they used");
// /start
acts = crm.tgUpdate({ message: { message_id: 1, from, chat: { id: 777, type: "private" }, text: "/start telegram-ads-india" } });
const tu = store.get("tg_users", "TG777");
ok(tu.started_at && acts[0].params.reply_markup.inline_keyboard[0][0].url === "https://abselglobal.com/tg/" + tu.code, "Start: offer with the 'Open my account' link (/tg/<code>)");
ok(acts[1].params.reply_markup.keyboard[0][0].request_contact === true, "Start: optional 'share my number' button");
// click → Quick Start with the code
const click = crm.tgClick(tu.code);
ok(/\/start\?utm_source=telegram&utm_medium=bot&utm_campaign=telegram-ads-india&utm_content=tg-/.test(click.url) && store.get("tg_users", "TG777").clicks === 1, "click counted and sent to /start with UTM + code");
// follow-ups: nothing before 2 h
T += 3600e3; ok(crm.tgFollowups().length === 0, "no reminder within 2 hours");
T += 3600e3 + 60e3; acts = crm.tgFollowups(); ok(acts.length === 1 && acts[0].kind === "remind1", "not registered after 2 h → reminder 1");
T += 3600e3; ok(crm.tgFollowups().length === 0, "never two messages within 2 hours / reminder 2 waits 22 h");
// quiet hours: 23:00 IST
T = Date.parse("2026-12-28T17:30:00Z") + 22 * 3600e3 - 18 * 3600e3; // move into quiet time
const qT = Date.parse("2026-12-29T17:40:00Z"); T = qT; ok(crm.tgFollowups().length === 0, "quiet hours (21:00–09:00 company time): nothing sent");
T = Date.parse("2026-12-30T04:00:00Z"); acts = crm.tgFollowups(); ok(acts.length === 1 && acts[0].kind === "remind2", "next morning: reminder 2");
// registers through Quick Start with the code → linked, KYC nudge after 3 h
const reg = crm.portalRegister({ first_name: "Ravi", last_name: "Mehta", email: "ravi@example.com", dial_code: "+91", phone: "9876500011", country: "India", password: "Client-pass-2026", terms: true });
const lead = store.get("leads", store.get("clients", reg.client.id).lead_id); lead.utm_content = "tg-" + tu.code; lead.utm_source = "telegram"; store.put("leads", lead);
T += 3 * 3600e3 + 60e3; acts = crm.tgFollowups();
ok(store.get("tg_users", "TG777").lead_id === lead.id, "lead linked to the Telegram person by the code in the link");
ok(acts.length === 1 && acts[0].kind === "kyc" && acts[0].params.reply_markup.inline_keyboard[0][0].url === "https://abselglobal.com/portal/", "registered, no ID → ID nudge with the client-area button");
// KYC approved, no deposit for 24 h → deposit help (4th follow-up, the last allowed)
const x = store.get("clients", reg.client.id); x.kyc = { status: "approved", decided_at: new Date(T).toISOString() }; store.put("clients", x);
T += 25 * 3600e3; acts = crm.tgFollowups(); ok(acts.length === 1 && acts[0].kind === "deposit", "verified, no deposit after 24 h → deposit help");
T += 48 * 3600e3; ok(crm.tgFollowups().length === 0, "at most 4 follow-ups per person");
// Stop and blocked
const from2 = { id: 888, first_name: "Asha", username: "asha" };
crm.tgUpdate({ message: { message_id: 2, from: from2, chat: { id: 888, type: "private" }, text: "/start" } }); ok(store.get("tg_users", "TG888").campaign === "direct", "Start without a campaign → 'direct'");
acts = crm.tgUpdate({ message: { message_id: 3, from: from2, chat: { id: 888, type: "private" }, text: "/stop" } }); ok(store.get("tg_users", "TG888").stopped_at && acts[0].kind === "stop", "/stop: no more messages");
T += 5 * 3600e3; ok(!crm.tgFollowups().some(a => a.tg === "TG888"), "stopped person gets no follow-up");
crm.tgUpdate({ message: { message_id: 4, from: from2, chat: { id: 888, type: "private" }, text: "/start" } }); ok(!store.get("tg_users", "TG888").stopped_at, "/start again: back in");
crm.tgSendFailed("TG888", "Forbidden: bot was blocked by the user"); ok(store.get("tg_users", "TG888").blocked_at, "Telegram says blocked → marked, never messaged again");
// contact share links by phone
const from3 = { id: 999001, first_name: "Kiran" }; const reg3 = crm.portalRegister({ first_name: "Kiran", last_name: "Rao", email: "kiran@example.com", dial_code: "+91", phone: "9812345678", country: "India", password: "Client-pass-2026", terms: true });
crm.tgUpdate({ message: { message_id: 5, from: from3, chat: { id: 999001, type: "private" }, text: "/start" } });
crm.tgUpdate({ message: { message_id: 6, from: from3, chat: { id: 999001, type: "private" }, contact: { phone_number: "+919812345678", user_id: 999001 } } });
ok(store.get("tg_users", "TG999001").lead_id === store.get("clients", reg3.client.id).lead_id, "shared phone number links an existing lead");
// broadcast
throws(() => crm.tgBroadcast(AG, { segment: "all", text: "Hello everyone today" }), /Only an admin or the marketing manager/, "agents can't broadcast");
ok(crm.tgBroadcast(MM, { segment: "all", text: "Gold is moving today", preview: true }).count === 2, "preview: everyone reachable (not stopped, not blocked) = 2");
ok(crm.tgBroadcast(MM, { segment: "no_deposit", text: "Make your first deposit", preview: true }).count === 1, "segment 'verified, no deposit' = 1");
throws(() => crm.tgBroadcast(MM, { segment: "not_registered", text: "Hi {first_name}, your bonus waits" }), /Nobody in this group/, "'not registered' is empty: both reachable people registered");
const b = crm.tgBroadcast(MM, { segment: "all", text: "Hi {first_name}, gold is moving", button: "account" });
ok(b.count === 2 && b.actions.some(a => a.params.text === "Hi Ravi, gold is moving") && b.actions.every(a => /\/tg\//.test(a.params.reply_markup.inline_keyboard[0][0].url)), "broadcast personalised with the first name and each person's own account link");
const v = crm.tgView(MM); ok(v.campaigns.find(c => c.slug === "telegram-ads-india").joined === 1 && v.campaigns.find(c => c.slug === "telegram-ads-india").kyc === 1 && v.total.started === 3, "report per campaign: joined, started, KYC");
ok(v.people.every(p => !/\d{5}/.test(p.phone)), "phone numbers are masked in the list");

/* ===================== server + stand-in Telegram ===================== */
const calls = []; let blocked = new Set([4242]);
const mock = http.createServer((req, res) => { let b = ""; req.on("data", c => b += c); req.on("end", () => {
  const m = req.url.split("/").pop(), p = b ? JSON.parse(b) : {}; calls.push({ m, p, token: req.url.split("/")[1] });
  const R = { getMe: { id: 999, is_bot: true, first_name: "Forex Bonus Club", username: "absel_test_bot" }, getChat: { id: -100123, type: "channel", title: "Forex Bonus Club" },
    getChatMember: { status: "administrator", can_invite_users: true, can_post_messages: true }, setWebhook: true, setMyCommands: true, deleteWebhook: true, getMyDescription: { description: "" }, getMyShortDescription: { short_description: "" }, setMyDescription: true, setMyShortDescription: true,
    getWebhookInfo: { url: (calls.filter(c => c.m === "setWebhook").pop() || { p: {} }).p.url || "", pending_update_count: 0 }, createChatInviteLink: { invite_link: "https://t.me/+srv111" },
    approveChatJoinRequest: true, pinChatMessage: true, sendMessage: { message_id: 55 } };
  if (m === "sendMessage" && blocked.has(p.chat_id)) { res.writeHead(403); return res.end(JSON.stringify({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" })); }
  res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, result: R[m] === undefined ? true : R[m] })); }); });
await new Promise(r => mock.listen(0, r)); const MOCK = "http://127.0.0.1:" + mock.address().port;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tg-")), DB = path.join(tmp, "t.db"), PORT = 4900 + Math.floor(Math.random() * 90);
{ const { openStore } = require("../lib/store-sqlite.js"), st = openStore(DB, path.join(ROOT, "db", "schema.sql")), crypto = require("crypto");
  const hash = p => { const salt = crypto.randomBytes(16), R = 1000; return `pbkdf2$sha256$${R}$${salt.toString("base64")}$${crypto.pbkdf2Sync(String(p), salt, R, 32, "sha256").toString("base64")}`; };
  const c2 = createCRM({ store: st, hashPassword: hash, verifyPassword: () => true, random: k => new Uint8Array(crypto.randomBytes(k)) });
  st.transaction(() => { c2.ensureDefaults(); c2.saveUser(c2.SYSTEM, { name: "Boss", username: "boss2", role: "admin", password: "Strong-pass-2026x", must_change_password: false }); const ss = st.all("settings")[0]; ss.site_url = "https://abselglobal.test"; ss.telegram = { channel: "@abselglobal" }; st.put("settings", ss); });
  if (st.close) st.close(); }
const env = Object.assign({}, process.env, { DB_FILE: DB, PORT: String(PORT), DATABASE_URL: "", SESSION_SECRET: "x".repeat(48), TELEGRAM_API_BASE: MOCK, TG_EVERY_MS: "600000", RISK_EVERY_MS: "600000", ADMIN_USERNAME: "", ADMIN_PASSWORD: "" });
delete env.TELEGRAM_BOT_TOKEN;
const srv = spawn(process.execPath, [path.join(ROOT, "server.js")], { env, stdio: ["ignore", "pipe", "pipe"] }); let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
const B = "http://127.0.0.1:" + PORT;
try {
  for (let i = 0; i < 60; i++) { try { await fetch(B + "/"); break; } catch (e) { await new Promise(r => setTimeout(r, 250)); } }
  const lr = await fetch(B + "/api/crm/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "boss2", password: "Strong-pass-2026x" }) });
  const ck = (lr.headers.get("set-cookie") || "").split(";")[0];
  const rpc = async (method, ...args) => { const r = await fetch(B + "/api/crm/rpc", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "absel-crm", Cookie: ck }, body: JSON.stringify({ method, args }) }); return r.json(); };
  { // ops app: live wait + download info
    const w0 = await rpc("opsWait", "", 25000); ok(w0.ok && typeof w0.result.sig === "string" && w0.result.sig.length === 16, "opsWait answers at once without a signature");
    let t = Date.now(); const w1 = await rpc("opsWait", w0.result.sig, 2000); ok(w1.ok && Date.now() - t >= 1900 && w1.result.sig === w0.result.sig, "opsWait holds the call while nothing changes");
    t = Date.now(); const w2 = await rpc("opsWait", "different", 20000); ok(w2.ok && Date.now() - t < 1000, "opsWait answers at once when the phone's view is out of date");
    const ai = await fetch(B + "/ops/app.json"); const aj = await ai.json(); ok(ai.status === 200 && typeof aj.ok === "boolean", "app.json answers without sign-in");
    const pg = await (await fetch(B + "/ops/")).text(); ok(/Download the app/.test(pg) && /data-fix/.test(pg), "ops page has the download card and the permission card");
  }
  let r = await rpc("saveTgToken", "not-a-token"); ok(!r.ok && /doesn't look like a bot token/.test(r.error), "token format checked");
  const TOKEN = "1234567890:AAH" + "x".repeat(32);
  r = await rpc("saveTgToken", TOKEN); ok(r.ok && r.result.connected && r.result.checks.every(c => c.ok), "token saved: bot, channel, admin rights and webhook all green [" + JSON.stringify(r.result && r.result.checks.filter(c => !c.ok)) + "]");
  const wh = calls.filter(c => c.m === "setWebhook").pop(); ok(calls.some(c => c.m === "setMyDescription" && /\$100/.test(c.p.description)) && calls.some(c => c.m === "setMyShortDescription" && c.p.short_description.length <= 120), "bot description and about text filled in (Telegram Ads needs them)"); ok(wh.p.url === "https://abselglobal.test/api/telegram/hook" && wh.p.secret_token && wh.p.secret_token.length >= 32 && wh.p.allowed_updates.includes("chat_join_request"), "webhook set with a secret, join requests included");
  ok(!JSON.stringify(r.result).includes(TOKEN) && r.result.last4 === TOKEN.slice(-4), "the token is never returned, only its last 4 characters");
  const db = fs.readFileSync(DB); ok(!db.includes(Buffer.from(TOKEN)), "the token isn't stored in plain text");
  r = await rpc("tgCampaignCreate", { name: "Ads UAE" }); ok(r.ok && r.result.campaigns.find(c => c.slug === "ads-uae").invite_link === "https://t.me/+srv111", "campaign invite link created in Telegram and shown");
  const hook = (body, secret) => fetch(B + "/api/telegram/hook", { method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret || "" }, body: JSON.stringify(body) });
  ok((await hook({ update_id: 1 }, "wrong")).status === 401, "webhook without the right secret is refused");
  const before = calls.length;
  await hook({ update_id: 2, chat_join_request: { chat: { id: -100123, type: "channel" }, from: { id: 5151, first_name: "Neha" }, user_chat_id: 5151, date: 1, invite_link: { invite_link: "https://t.me/+srv111" } } }, wh.p.secret_token);
  await new Promise(r => setTimeout(r, 600));
  const after = calls.slice(before).map(c => c.m); ok(after[0] === "sendMessage" && after[1] === "approveChatJoinRequest", "join request: welcome sent, then approved");
  ok(calls.slice(before)[0].token === "bot" + TOKEN, "calls use the stored token");
  await hook({ update_id: 3, message: { message_id: 9, from: { id: 5151, first_name: "Neha" }, chat: { id: 5151, type: "private" }, text: "/start ads-uae" } }, wh.p.secret_token); await new Promise(r => setTimeout(r, 400));
  const startMsg = calls.filter(c => c.m === "sendMessage" && c.p.chat_id === 5151).pop(); const link = startMsg && calls.filter(c => c.m === "sendMessage" && c.p.chat_id === 5151 && c.p.reply_markup && c.p.reply_markup.inline_keyboard).pop().p.reply_markup.inline_keyboard[0][0].url;
  ok(/^https:\/\/abselglobal\.test\/tg\/[a-z0-9]{10}$/.test(link), "Start: account button points to /tg/<code>");
  const red = await fetch(B + new URL(link).pathname, { redirect: "manual" }); ok(red.status === 302 && /utm_campaign=ads-uae&utm_content=tg-/.test(red.headers.get("location")), "/tg/<code> redirects to Quick Start with UTM and code");
  // a blocked person
  await hook({ update_id: 4, message: { message_id: 10, from: { id: 4242, first_name: "Gone" }, chat: { id: 4242, type: "private" }, text: "/start" } }, wh.p.secret_token); await new Promise(r => setTimeout(r, 400));
  r = await rpc("tgView"); ok(r.result.people.find(p => p.name === "Gone").blocked, "Telegram's 'bot was blocked' marks the person as blocked");
  r = await rpc("tgPin"); ok(r.ok && calls.some(c => c.m === "pinChatMessage") && calls.filter(c => c.m === "sendMessage" && c.p.chat_id === -100123).pop().p.reply_markup.inline_keyboard[0][0].url === "https://t.me/absel_test_bot?start=channel", "pinned channel post with a button into the bot");
  r = await rpc("tgStatus"); ok(r.ok && r.result.checks.length >= 5, "status check runs");
  r = await rpc("removeTgToken"); ok(r.ok && !r.result.connected && calls.some(c => c.m === "deleteWebhook"), "token removed, webhook deleted");
} finally { srv.kill(); mock.close(); }
console.log(`✔ Telegram bot: ${n} checks passed`);
