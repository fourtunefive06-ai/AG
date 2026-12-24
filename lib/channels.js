/**
 * Outbound channels: email (SMTP, SendGrid, Brevo, Resend) and WhatsApp: through Interakt (API key from the server's
 * settings, encrypted, or INTERAKT_API_KEY) or directly through the WhatsApp Cloud API (Meta, from .env).
 */
"use strict";
const net = require("net");
const tls = require("tls");
const crypto = require("crypto");
const os = require("os");

const env = k => (process.env[k] || "").trim();

function emailConfig() {
  const provider = env("EMAIL_PROVIDER").toLowerCase();
  const from = env("EMAIL_FROM"), fromName = env("EMAIL_FROM_NAME") || "Absel Global";
  if (!provider || !from) return null;
  return { provider, from, fromName, replyTo: env("EMAIL_REPLY_TO"), apiKey: env("EMAIL_API_KEY"),
    smtp: { host: env("SMTP_HOST"), port: Number(env("SMTP_PORT") || 587), user: env("SMTP_USER"), pass: env("SMTP_PASS"), secure: env("SMTP_SECURE") === "true" || Number(env("SMTP_PORT")) === 465 } };
}
function whatsappConfig() {
  const token = env("WHATSAPP_TOKEN"), phoneId = env("WHATSAPP_PHONE_NUMBER_ID");
  if (!token || !phoneId) return null;
  return { token, phoneId, version: env("WHATSAPP_API_VERSION") || "v21.0", verifyToken: env("WHATSAPP_VERIFY_TOKEN"), appSecret: env("WHATSAPP_APP_SECRET") };
}
// Interakt: the server hands the key over (from its encrypted settings record), else the environment
let interaktKeyFn = () => "";
const interaktKey = () => env("INTERAKT_API_KEY") || interaktKeyFn() || "";
function status() {
  const e = emailConfig(), w = whatsappConfig(), ik = interaktKey();
  return {
    email: e ? { configured: true, provider: e.provider, from: e.from } : { configured: false },
    whatsapp: ik ? { configured: true, provider: "interakt" } : w ? { configured: true, provider: "meta", phone_number_id: w.phoneId.replace(/.(?=.{4})/g, "•"), webhook: !!w.verifyToken } : { configured: false },
  };
}

/* ------------------------------------------------------------------ email */
const encWord = s => /^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + Buffer.from(s, "utf8").toString("base64") + "?=";
function mime(cfg, to, subject, text, html) {
  const id = `<${crypto.randomBytes(12).toString("hex")}@${cfg.from.split("@")[1] || "localhost"}>`;
  const b64 = s => Buffer.from(s, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  const part = crypto.randomBytes(12).toString("hex");
  const head = [
    `From: ${encWord(cfg.fromName)} <${cfg.from}>`, `To: <${to}>`, `Subject: ${encWord(subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: ${id}`,
    cfg.replyTo ? `Reply-To: <${cfg.replyTo}>` : null, "MIME-Version: 1.0", ...(html ? [`Content-Type: multipart/alternative; boundary="${part}"`] : ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64"]),
  ].filter(Boolean).join("\r\n");
  const piece = (type, s) => `--${part}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(s)}\r\n`;
  const body = html ? piece("text/plain", text) + piece("text/html", html) + `--${part}--` : b64(text);
  return { id, data: head + "\r\n\r\n" + body + "\r\n" };
}

function smtpSend(cfg, to, subject, text, html) {
  const s = cfg.smtp;
  if (!s.host) return Promise.reject(new Error("SMTP_HOST is not set"));
  return new Promise((resolve, reject) => {
    let sock = s.secure ? tls.connect({ host: s.host, port: s.port, servername: s.host }) : net.connect({ host: s.host, port: s.port });
    let buf = "", waiter = null, done = false, stage = "connect"; // connect → session: a stall before the greeting means the port is blocked or the host is wrong
    const fail = e => { if (done) return; done = true; try { sock.destroy(); } catch {} const err = e instanceof Error ? e : new Error(String(e)); if (stage === "connect" && !err.smtpCode) err.connect = true; reject(err); };
    const timer = setTimeout(() => fail(new Error(stage === "connect" ? `no answer from ${s.host}:${s.port}` : "SMTP timeout")), 30000);
    const onData = d => { buf += d.toString("utf8"); const m = buf.match(/(^|\r\n)(\d{3}) [^\r\n]*\r\n$/); if (m && waiter) { const w = waiter; waiter = null; const text = buf; buf = ""; w(Number(m[2]), text); } };
    const attach = so => { so.on("data", onData); so.on("error", fail); };
    attach(sock);
    const read = () => new Promise(r => { waiter = (code, text) => r({ code, text }); });
    const cmd = async (line, expect) => { sock.write(line + "\r\n"); const r = await read(); if (!expect.includes(r.code)) throw Object.assign(new Error(`SMTP ${r.code}: ${r.text.trim().slice(0, 200)}`), { smtpCode: r.code }); return r; };
    (async () => {
      let r = await read(); stage = "session"; if (r.code !== 220) throw Object.assign(new Error("SMTP greeting " + r.code + ": " + r.text.trim().slice(0, 200)), { smtpCode: r.code });
      const host = os.hostname() || "localhost";
      r = await cmd("EHLO " + host, [250]);
      if (!s.secure && /STARTTLS/i.test(r.text)) {
        await cmd("STARTTLS", [220]);
        sock.removeListener("data", onData);
        sock = tls.connect({ socket: sock, servername: s.host }); attach(sock);
        await new Promise((ok, ko) => { sock.once("secureConnect", ok); sock.once("error", ko); });
        r = await cmd("EHLO " + host, [250]);
      }
      if (s.user) {
        await cmd("AUTH LOGIN", [334]);
        await cmd(Buffer.from(s.user).toString("base64"), [334]);
        await cmd(Buffer.from(s.pass).toString("base64"), [235]);
      }
      await cmd(`MAIL FROM:<${cfg.from}>`, [250]);
      await cmd(`RCPT TO:<${to}>`, [250, 251]);
      await cmd("DATA", [354]);
      const m = mime(cfg, to, subject, text, html);
      await cmd(m.data.replace(/\r\n\./g, "\r\n..") + "\r\n.", [250]);
      sock.write("QUIT\r\n");
      clearTimeout(timer); done = true; sock.end(); resolve({ provider_id: m.id });
    })().catch(e => { clearTimeout(timer); fail(e); });
  });
}

async function http(url, body, headers) {
  const r = await fetch(url, { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers), body: JSON.stringify(body) });
  const txt = await r.text(); let json = null; try { json = JSON.parse(txt); } catch {}
  if (!r.ok) { const e = new Error(`HTTP ${r.status}: ${(json && (json.message || (json.error && (json.error.message || json.error)) || JSON.stringify(json.errors || ""))) || txt.slice(0, 200)}`); e.retry = r.status >= 500 || r.status === 429; e.status = r.status; throw e; }
  return { json, headers: r.headers };
}

/* Turns a provider error into one the team can act on, and says how to handle it:
   kind "blocked": SMTP port unreachable (hosts such as Render's free plan block 25/465/587) → pause email, keep messages queued
   kind "limit":   the provider's sending limit / rate limit → pause email, keep messages queued
   kind "account": the provider refuses the sender account (suspended, not verified) → pause email, keep messages queued
   anything else: as before (retry on 5xx/429, otherwise failed) */
function classifyEmailError(e, cfg) {
  const msg = String(e && e.message || e), code = Number(e && e.smtpCode) || 0, st = Number(e && e.status) || 0;
  const NET = ["ETIMEDOUT", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "EAI_AGAIN"];
  if (cfg && cfg.provider === "smtp" && (e.connect || NET.includes(e && e.code))) {
    e.kind = "blocked";
    e.message = `Couldn't reach the SMTP server ${cfg.smtp.host}:${cfg.smtp.port} (${msg}). Many hosts, including Render's free plan, block SMTP ports 25, 465 and 587: switch to EMAIL_PROVIDER=brevo, resend or sendgrid (sends over HTTPS), or use a paid instance.`;
  } else if (st === 401 || st === 403 || /(account|sender|domain|api key|key)\b.{0,40}(suspend|deactivat|disabled|blocked|not (yet )?(activated|verified|allowed|validated))|(suspend|deactivat|disabled|blocked)\b.{0,40}(account|sender|domain)|unauthori[sz]ed sender/i.test(msg)) {
    e.kind = "account";
    e.message = "The email provider refused the sender account (suspended, or the sender/domain isn't verified). Check the provider's dashboard. Provider said: " + msg;
  } else if (st === 429 || [421, 450, 451, 452, 454].includes(code) || /limit|quota|exceed|too many|credits|daily/i.test(msg)) {
    e.kind = "limit";
    e.message = "The email provider's sending limit was reached; emails wait and are retried automatically. Provider said: " + msg;
  }
  return e;
}

// html is optional: with it the message goes out as multipart/alternative (plain text and HTML)
async function sendEmail(to, subject, text, html) {
  const cfg = emailConfig();
  try { return await sendEmail0(cfg, to, subject, text, html); }
  catch (e) { throw e.notConfigured ? e : classifyEmailError(e, cfg); }
}
async function sendEmail0(cfg, to, subject, text, html) {
  if (!cfg) { const e = new Error("Email is not configured (set EMAIL_PROVIDER and EMAIL_FROM in .env)"); e.notConfigured = true; throw e; }
  if (cfg.provider === "smtp") return smtpSend(cfg, to, subject, text, html);
  if (cfg.provider === "sendgrid") {
    const r = await http("https://api.sendgrid.com/v3/mail/send", { personalizations: [{ to: [{ email: to }] }], from: { email: cfg.from, name: cfg.fromName }, reply_to: cfg.replyTo ? { email: cfg.replyTo } : undefined, subject, content: [{ type: "text/plain", value: text }].concat(html ? [{ type: "text/html", value: html }] : []) }, { Authorization: "Bearer " + cfg.apiKey });
    return { provider_id: r.headers.get("x-message-id") || "" };
  }
  if (cfg.provider === "brevo") {
    const r = await http("https://api.brevo.com/v3/smtp/email", { sender: { email: cfg.from, name: cfg.fromName }, to: [{ email: to }], replyTo: cfg.replyTo ? { email: cfg.replyTo } : undefined, subject, textContent: text, htmlContent: html || undefined }, { "api-key": cfg.apiKey });
    return { provider_id: (r.json && r.json.messageId) || "" };
  }
  if (cfg.provider === "resend") {
    const r = await http("https://api.resend.com/emails", { from: `${cfg.fromName} <${cfg.from}>`, to: [to], reply_to: cfg.replyTo || undefined, subject, text, html: html || undefined }, { Authorization: "Bearer " + cfg.apiKey });
    return { provider_id: (r.json && r.json.id) || "" };
  }
  throw new Error("Unknown EMAIL_PROVIDER: " + cfg.provider);
}

/* --------------------------------------------------------------- whatsapp */
// Parameters must match the template approved in Meta exactly: image header link, text header values, body values, dynamic URL buttons
function waComponents(t) {
  const out = [], h = t.header || {}, text = v => ({ type: "text", text: String(v || "-") });
  if (h.type === "image" && h.image_url) out.push({ type: "header", parameters: [{ type: "image", image: { link: h.image_url } }] });
  else if (h.type === "text" && h.params && h.params.length) out.push({ type: "header", parameters: h.params.map(text) });
  if (t.params && t.params.length) out.push({ type: "body", parameters: t.params.map(text) });
  (t.buttons || []).forEach((b, i) => { if (b.type === "url" && b.param) out.push({ type: "button", sub_type: "url", index: String(i), parameters: [text(b.param)] }); });
  return out;
}
/* Interakt (https://api.interakt.ai/v1/public/message/): Basic auth with the API key; country code and number separately;
   templates by their Interakt code name, values in order. The template must be approved in Interakt first. */
const INTERAKT_URL = () => (env("INTERAKT_BASE_URL") || "https://api.interakt.ai").replace(/\/+$/, "") + "/v1/public/message/";
function splitPhone(dial, phone, full) {
  let cc = String(dial || "").replace(/\D/g, ""), num = String(phone || "").replace(/\D/g, "");
  if (!cc && full) { const f = String(full).replace(/\D/g, ""); const known = ["91", "92", "971", "966", "974", "968", "965", "973", "254", "234", "233", "27", "255", "256", "44", "1", "61", "880", "94", "977", "60", "62", "65", "63", "66", "84"]; cc = known.sort((a, b) => b.length - a.length).find(k => f.startsWith(k)) || f.slice(0, 2); num = f.slice(cc.length); }
  return { countryCode: "+" + cc, phoneNumber: num.replace(/^0+/, "") };
}
async function interaktSend(to, template, callbackData) {
  const key = interaktKey(); if (!key) { const e = new Error("WhatsApp (Interakt) is not connected: add the API key in Settings › WhatsApp"); e.notConfigured = true; throw e; }
  const body = Object.assign({ type: "Template", template }, to, callbackData ? { callbackData: String(callbackData).slice(0, 512) } : {});
  let r;
  try { r = await http(INTERAKT_URL(), body, { Authorization: "Basic " + key }); }
  catch (e) { if (/HTTP 401|HTTP 403/.test(e.message)) e.message = "Interakt refused the API key (" + e.message + "). Check the key in Settings › WhatsApp."; else if (/HTTP 4\d\d/.test(e.message)) e.message = `Interakt refused template "${template.name}": ${e.message}. Check the code name, language and that it is approved.`; throw e; }
  if (r.json && r.json.result === false) throw new Error("Interakt: " + (r.json.message || "message refused"));
  return { provider_id: (r.json && r.json.id) || "" };
}
// One-time code by WhatsApp (Authentication template: body {{1}} = code, copy-code button = the code). The code is not logged.
function sendWhatsAppOtp({ dial_code, phone, code, template, lang, copy_button }) {
  const t = { name: template, languageCode: lang || "en", bodyValues: [String(code)] };
  if (copy_button !== false) t.buttonValues = { "0": [String(code)] };
  return interaktSend(splitPhone(dial_code, phone), t, "otp");
}
async function sendWhatsApp(msg) {
  if (interaktKey()) { // through Interakt: only approved templates can be sent
    if (!(msg.wa_template && msg.wa_template.name)) { const e = new Error("Interakt sends approved templates only: add the template's Interakt code name to this WhatsApp template"); e.notConfigured = true; throw e; }
    const w = msg.wa_template, h = w.header || {}, t = { name: w.name, languageCode: w.language || "en", bodyValues: (w.params || []).map(v => String(v == null || v === "" ? "-" : v)) };
    if (h.type === "image" && h.image_url) t.headerValues = [h.image_url]; else if (h.type === "text" && h.params && h.params.length) t.headerValues = h.params.map(String);
    const bv = {}; (w.buttons || []).forEach((b, i) => { if (b.type === "url" && b.param) bv[String(i)] = [String(b.param)]; }); if (Object.keys(bv).length) t.buttonValues = bv;
    return interaktSend(splitPhone(msg.dial_code, msg.phone, msg.to), t, msg.id || "");
  }
  const cfg = whatsappConfig();
  if (!cfg) { const e = new Error("WhatsApp is not configured (set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env)"); e.notConfigured = true; throw e; }
  const to = String(msg.to).replace(/\D/g, "");
  const body = msg.wa_template && msg.wa_template.name
    ? { messaging_product: "whatsapp", to, type: "template", template: { name: msg.wa_template.name, language: { code: msg.wa_template.language || "en" }, components: waComponents(msg.wa_template) } }
    : { messaging_product: "whatsapp", to, type: "text", text: { body: msg.body, preview_url: true } };
  let r;
  try { r = await http(`https://graph.facebook.com/${cfg.version}/${cfg.phoneId}/messages`, body, { Authorization: "Bearer " + cfg.token }); }
  catch (e) { if (msg.wa_template && msg.wa_template.name && /HTTP 4\d\d/.test(e.message) && /template|parameter|component|132\d{3}/i.test(e.message)) e.message = `Meta refused template "${msg.wa_template.name}": its header, body or buttons don't match the approved version. ${e.message}`; throw e; }
  return { provider_id: (r.json && r.json.messages && r.json.messages[0] && r.json.messages[0].id) || "" };
}
function verifyWebhookSignature(raw, header) {
  const secret = env("WHATSAPP_APP_SECRET"); if (!secret) return false;
  if (!header || !header.startsWith("sha256=")) return false;
  const a = Buffer.from(crypto.createHmac("sha256", secret).update(raw).digest("hex")), b = Buffer.from(header.slice(7));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { classifyEmailError, sendEmail, sendWhatsApp, sendWhatsAppOtp, splitPhone, waComponents, mime, status, whatsappConfig, verifyWebhookSignature, setInteraktKey: fn => { interaktKeyFn = typeof fn === "function" ? fn : () => ""; } };
