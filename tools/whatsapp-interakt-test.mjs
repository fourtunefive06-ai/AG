// WhatsApp through Interakt (Dec 24): settings and mode (off / one-time codes only / all), the phone check by WhatsApp code
// (hash only, expiry, tries, resend limits), and the exact request sent to Interakt (stand-in server).
//   node tools/whatsapp-interakt-test.mjs
import { createRequire } from "node:module";
import http from "node:http";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
let T = Date.parse("2026-12-24T06:00:00Z");
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)) });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
const OPS = crm.saveUser(ADMIN, { name: "Fatima", username: "fatima", role: "operations", password: "Strong-pass-456", must_change_password: false });
const r = crm.portalRegister({ first_name: "Sagar", last_name: "Patel", email: "sagar@example.com", dial_code: "+91", phone: "9812345678", country: "India", password: "Client-pass-2026", terms: true });
crm.portalVerifyEmail(r.verify_token); const C = { id: r.client.id };

/* settings and mode */
ok(crm.waMode() === "otp_only", "default: WhatsApp sends one-time codes only");
throws(() => crm.saveWaSettings(OPS, { mode: "all" }), /Only admins/, "only admins change WhatsApp settings");
throws(() => crm.saveWaSettings(ADMIN, { otp_template: "Absel OTP!" }), /code name/, "template code name: small letters, numbers, _");
ok(crm.portalMe(C).config.phone_otp === false, "no key and no template yet: no WhatsApp code offered to clients");
throws(() => crm.portalPhoneOtpStart(C), /isn't available/, "can't ask for a code yet");
crm.saveWaSettings(ADMIN, { otp_template: "absel_verify_code", otp_lang: "en" });
ok(crm.portalMe(C).config.phone_otp === false, "template set but no key: still not offered");
crm.setWaReady(true);
ok(crm.portalMe(C).config.phone_otp === true, "key + template: clients can confirm their mobile by WhatsApp");

/* phone check */
let o = crm.portalPhoneOtpStart(C);
ok(/^\d{6}$/.test(o.code) && o.dial_code === "+91" && o.phone === "9812345678" && o.template === "absel_verify_code" && o.masked === "+91 ••••678", "a 6-digit code for +91 9812345678 with the OTP template");
const stored = JSON.stringify(store.get("clients", C.id));
ok(!stored.includes(o.code) && store.get("clients", C.id).phone_otp.hash, "only a hash of the code is stored");
ok(!JSON.stringify(store.all("messages")).includes(o.code) && !JSON.stringify(store.all("activities")).includes(o.code), "the code is in no message log or activity");
throws(() => crm.portalPhoneOtpStart(C), /wait \d+ seconds/, "a new code only after 60 seconds");
throws(() => crm.portalPhoneOtpVerify(C, "000000" === o.code ? "111111" : "000000"), /isn't right/, "wrong code refused");
T += 11 * 60000; throws(() => crm.portalPhoneOtpVerify(C, o.code), /expired/, "after 10 minutes the code has expired");
o = crm.portalPhoneOtpStart(C);
for (let i = 0; i < 5; i++) { try { crm.portalPhoneOtpVerify(C, o.code === "123456" ? "654321" : "123456"); } catch (e) {} }
throws(() => crm.portalPhoneOtpVerify(C, o.code), /Too many wrong tries/, "5 wrong tries: even the right code needs a new one");
T += 61000; o = crm.portalPhoneOtpStart(C);
const pc = crm.portalPhoneOtpVerify(C, o.code);
ok(pc.phone_verified_at && !store.get("clients", C.id).phone_otp, "right code: mobile confirmed, code removed");
ok(store.all("activities").some(a => a.data.label === "Mobile number confirmed by WhatsApp code"), "the client's timeline shows it (without the code)");
throws(() => crm.portalPhoneOtpStart(C), /already confirmed/, "no more codes once confirmed");
// sending limits
const r2 = crm.portalRegister({ first_name: "Ravi", last_name: "Shah", email: "ravi@example.com", dial_code: "+91", phone: "9822222222", country: "India", password: "Client-pass-2026", terms: true }), C2 = { id: r2.client.id };
for (let i = 0; i < 5; i++) { crm.portalPhoneOtpStart(C2); T += 61000; }
throws(() => crm.portalPhoneOtpStart(C2), /Too many codes/, "at most 5 codes an hour");
crm.portalPhoneOtpFailed(C2); ok(store.get("clients", C2.id).phone_otp.sent.length === 4 && !store.get("clients", C2.id).phone_otp.hash, "a code that couldn't be sent doesn't count and can't be used");
crm.saveWaSettings(ADMIN, { mode: "off" }); ok(crm.waMode() === "off" && crm.portalMe(C2).config.phone_otp === false, "mode off: no codes either");
crm.saveWaSettings(ADMIN, { mode: "otp_only" });
/* utility mode: service templates go, marketing is skipped */
crm.saveWaSettings(ADMIN, { mode: "utility" }); ok(crm.waMode() === "utility", "mode: codes + service messages");
ok(crm.waMayGo({ template_id: "tpl_wa_kyc_ok" }).ok && !crm.waMayGo({ template_id: "tpl_wa_intro" }).ok && /marketing/.test(crm.waMayGo({ template_id: "tpl_wa_intro" }).why), "utility mode: KYC approved goes, an intro (marketing) is skipped");
const U = crm.waUtilityList(ADMIN); ok(U.some(t => t.id === "tpl_wa_joining_bonus" && t.params.join() === "first_name,amount,login" && t.automations.some(z => z.id === "auto_wa_joining_bonus" && !z.active)), "joining bonus WhatsApp is listed, off until linked");
ok(["tpl_wa_ftd_bonus", "tpl_wa_deposit_bonus"].every(id => U.some(t => t.id === id && t.params.join() === "first_name,amount,login,deposit_amount" && t.automations.length === 1)), "first deposit and deposit bonus WhatsApp listed too"); ok(U.some(t => t.id === "tpl_wa_kyc_ok" && t.automations.length) && U.every(t => t.id !== "tpl_wa_intro"), "the list shows service templates and the automations that send them");
throws(() => crm.saveWaUtility(ADMIN, "tpl_wa_kyc_ok", { wa_template_name: "KYC Approved!", on: true }), /code name/, "code name checked");
throws(() => crm.saveWaUtility(ADMIN, "tpl_wa_kyc_ok", { wa_template_name: "kyc_approved", params: ["first_name", "password"], on: true }), /Unknown value/, "only known values");
throws(() => crm.saveWaUtility(ADMIN, "tpl_wa_intro", { wa_template_name: "x" }), /service/, "marketing templates can't be linked here");
const U2 = crm.saveWaUtility(ADMIN, "tpl_wa_kyc_ok", { wa_template_name: "kyc_approved", wa_language: "en", params: ["first_name"], on: true }).find(t => t.id === "tpl_wa_kyc_ok");
ok(U2.wa_template_name === "kyc_approved" && U2.params.join() === "first_name" && U2.automations.every(a => a.active), "linked and switched on: its automation runs");
crm.saveWaUtility(ADMIN, "tpl_wa_kyc_ok", { wa_template_name: "kyc_approved", params: ["first_name"], on: false });
ok(crm.waUtilityList(ADMIN).find(t => t.id === "tpl_wa_kyc_ok").automations.every(a => !a.active), "switched off: its automation stops");
crm.saveWaSettings(ADMIN, { mode: "otp_only" });

/* the request sent to Interakt */
const seen = [];
const srv = http.createServer((req, res) => { let b = ""; req.on("data", d => b += d); req.on("end", () => { seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b) }); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ result: true, message: "Message created successfully", id: "msg-1" })); }); });
await new Promise(res => srv.listen(4898, "127.0.0.1", res));
process.env.INTERAKT_BASE_URL = "http://127.0.0.1:4898"; process.env.INTERAKT_API_KEY = "test_interakt_key_0123456789";
const channels = require("../lib/channels.js");
ok(channels.status().whatsapp.provider === "interakt", "with an Interakt key, WhatsApp goes through Interakt");
let out = await channels.sendWhatsAppOtp({ dial_code: "+91", phone: "09812345678", code: "482913", template: "absel_verify_code", lang: "en" });
const q = seen[0];
ok(q.url === "/v1/public/message/" && q.auth === "Basic test_interakt_key_0123456789", "POST /v1/public/message/ with Basic <API key>");
ok(q.body.countryCode === "+91" && q.body.phoneNumber === "9812345678" && q.body.type === "Template" && q.body.callbackData === "otp", "country code and number separately (no leading 0), type Template");
ok(q.body.template.name === "absel_verify_code" && q.body.template.languageCode === "en" && q.body.template.bodyValues[0] === "482913" && q.body.template.buttonValues["0"][0] === "482913", "template code name, language, code in the body and the copy-code button");
ok(out.provider_id === "msg-1", "Interakt's message id is kept");
await channels.sendWhatsApp({ id: "M1", to: "+254712345678", wa_template: { name: "deposit_received", language: "en", params: ["Amina", "$500"], buttons: [{ type: "url", param: "D-123" }] } });
ok(seen[1].body.countryCode === "+254" && seen[1].body.phoneNumber === "712345678" && seen[1].body.template.bodyValues.join() === "Amina,$500" && seen[1].body.template.buttonValues["0"][0] === "D-123", "automation templates: values in order, dynamic URL button, number split");
let er = null; try { await channels.sendWhatsApp({ id: "M2", to: "+919812345678", body: "free text" }); } catch (e) { er = e; }
ok(er && er.notConfigured && /approved templates only/.test(er.message) && seen.length === 2, "free text is never sent through Interakt (templates only)");
srv.close();
console.log(`✔ WhatsApp / Interakt: ${n} checks passed`);
